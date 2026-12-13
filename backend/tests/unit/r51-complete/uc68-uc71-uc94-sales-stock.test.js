import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { Types } from 'mongoose';
import { startMemoryMongo } from './support/memory-mongo.js';
import { productSalesModels } from '../../../src/models/product.model.js';
import { userModel } from '../../../src/models/user.model.js';
import { identityModels } from '../../../src/models/identity.model.js';
import { createCounterSaleService } from '../../../src/services/product-sales/counter-sale.service.js';
import { toOrderView } from '../../../src/services/product-sales/product-order.service.js';
import { createSaleStaffDashboardService } from '../../../src/services/product-sales/sale-staff-dashboard.service.js';
import { createStockHistoryService } from '../../../src/services/product-sales/stock-history.service.js';
import { createStockListService } from '../../../src/services/product-sales/stock-list.service.js';
import { createStockLowFilters } from '../../../src/services/product-sales/stock-low-filter.js';
import { parseStockQuery } from '../../../src/validators/stock-list.validator.js';

// R51 · UC-62, UC-68 Sell at Counter, UC-71 View Stock, UC-94 Sale Staff Dashboard.
// Expected results come from Report 3 (II.16.1, III.23-25, GBR-35/36/38/42/50). Synthetic data only.
const NOW = Date.parse('2026-12-12T03:00:00Z');
const cursorSecret = 'synthetic-r51-stock-cursor-secret-0123';
const oid = () => new Types.ObjectId();
const saleStaff = { userId: String(oid()), roles: ['SALE_STAFF'], state: 'ACTIVE' };
const customer = { userId: String(oid()), roles: ['CUSTOMER'], state: 'ACTIVE' };
let db, models, sale, stock, history, dashboard, tier, sequence;
const key = () => `r51-counter-sale-${++sequence}`;
const product = (code, over = {}) => models.Product.create({ code, name: `Hạt giả lập ${code}`, category: 'FOOD', petType: 'DOG', sellingPrice: 125000,
  stockOnHand: 10, quantityHeld: 0, visible: true, ...over });

beforeAll(async () => {
  db = await startMemoryMongo('synthetic_r51_sales');
  models = productSalesModels(db.connection); userModel(db.connection); identityModels(db.connection);
  sale = createCounterSaleService({ connection: db.connection, clock: () => NOW, eligibility: { read: async customerId => customerId ? tier : { discountBps: 0, tierCode: null, tierPolicyVersion: null } } });
  stock = createStockListService({ connection: db.connection, cursorSecret, clock: () => NOW, lowStockThreshold: 5 });
  history = createStockHistoryService({ connection: db.connection, cursorSecret, clock: () => NOW });
  dashboard = createSaleStaffDashboardService({ connection: db.connection, clock: () => NOW, lowStockThreshold: 5 });
  await db.ready();
}, 600000);
afterAll(async () => { await db?.stop(); }, 30000);
beforeEach(async () => {
  sequence = 0; tier = { discountBps: 500, tierCode: 'SILVER', tierPolicyVersion: 1 };
  await db.clear();
  await db.col('users').insertMany([saleStaff, customer].map(actor => ({ _id: new Types.ObjectId(actor.userId), displayName: `Người dùng ${actor.roles[0]}`, roles: actor.roles, state: 'ACTIVE' })));
});

describe('COUNTER-SALE-01 create', () => {
  const create = (lines, over = {}, commandKey = key(), actor = saleStaff) => sale.create(actor, { lines: lines.map(([item, quantity]) => ({ productId: item.id, quantity })), ...over }, commandKey);
  const verifiedContact = () => db.col('contacts').insertOne({ userId: new Types.ObjectId(customer.userId), channel: 'PHONE', state: 'VERIFIED', lookupKey: 'khoa-gia-lap', canonicalCiphertext: 'x' });
  it('COUNTER-SALE-01-UTCID01 creates order for verified customer applying tier discount and holding stock', async () => {
    const item = await product('SP-0001'); await verifiedContact();
    await expect(create([[item, 2]], { customerId: customer.userId })).resolves.toMatchObject({ status: 'AWAITING_PAYMENT', subtotal: 250000, tierDiscount: 12500, total: 237500, customer: { id: customer.userId, tierCode: 'SILVER' } });
    expect(await models.Product.findById(item.id).lean()).toMatchObject({ stockOnHand: 10, quantityHeld: 2 });
  });
  it('COUNTER-SALE-01-UTCID02 walk-in sale without customer applies no tier discount', async () => {
    const item = await product('SP-0001');
    await expect(create([[item, 1]])).resolves.toMatchObject({ customer: null, tierDiscount: 0, total: 125000 });
  });
  it('COUNTER-SALE-01-UTCID03 accepts exact available quantity and rejects exceeding by 1', async () => {
    const item = await product('SP-0001', { stockOnHand: 10, quantityHeld: 3 });
    await expect(create([[item, 8]])).rejects.toMatchObject({ status: 409 });
    await expect(create([[item, 7]])).resolves.toMatchObject({ status: 'AWAITING_PAYMENT' });
    expect((await models.Product.findById(item.id).lean()).quantityHeld).toBe(10);
  });
  it('COUNTER-SALE-01-UTCID04 rolls back entire order and holds no stock if any product is short', async () => {
    const enough = await product('SP-0001'), short = await product('SP-0002', { stockOnHand: 1 });
    await expect(create([[enough, 2], [short, 2]])).rejects.toMatchObject({ status: 409 });
    expect((await models.Product.findById(enough.id).lean()).quantityHeld).toBe(0);
    expect(await models.ProductOrder.countDocuments()).toBe(0);
  });
  it('COUNTER-SALE-01-UTCID05 duplicate submit with same idempotency key creates only one order', async () => {
    const item = await product('SP-0001'), commandKey = key();
    const first = await create([[item, 2]], {}, commandKey), second = await create([[item, 2]], {}, commandKey);
    expect(second.id).toBe(first.id);
    expect((await models.Product.findById(item.id).lean()).quantityHeld).toBe(2);
  });
  it('COUNTER-SALE-01-UTCID06 customer cannot create counter sale order', async () => {
    const item = await product('SP-0001');
    await expect(create([[item, 1]], {}, key(), customer)).rejects.toMatchObject({ status: 403 });
  });
});

describe('ORDER-VIEW-01 toOrderView', () => {
  const order = (over = {}) => ({ _id: oid(), code: 'DH-0001', createdAt: new Date(NOW), receiveMethod: 'DELIVERY', paymentMethod: 'PREPAID', paid: true, status: 'HANDED_TO_CARRIER', handedToCarrierAt: new Date(NOW),
    lines: [{ productId: oid(), productCode: 'SP-0001', productName: 'Hạt', quantity: 3, sellingPriceWhenOrdered: 125000 }], subtotal: 375000, shippingFee: 20000, total: 395000, ...over });
  it('ORDER-VIEW-01-UTCID01 shows unit price at order time, line totals, and grand total', () => {
    expect(toOrderView(order())).toMatchObject({ lines: [{ unitPrice: 125000, quantity: 3, lineTotal: 375000 }], subtotal: 375000, shippingFee: 20000, total: 395000 });
  });
  it('ORDER-VIEW-01-UTCID02 delivery order auto-delivers exactly 7 days after carrier handover', () => {
    expect(toOrderView(order()).autoDeliverAt).toEqual(new Date('2026-12-19T03:00:00Z'));
  });
  it('ORDER-VIEW-01-UTCID03 pickup order has no auto-deliver date and nulls missing optional fields', () => {
    expect(toOrderView(order({ receiveMethod: 'PICKUP', status: 'READY' }))).toMatchObject({ autoDeliverAt: null, deliveryAddress: null, trackingCode: null, tierDiscount: 0 });
  });
});

const at = minutes => new Date(NOW - minutes * 60000);
let number = 0;
const receipt = (item, accepted, createdAt) => { number += 1; return models.GoodsReceipt.create({ code: `PN-${String(number).padStart(4, '0')}`, number, supplierId: oid(), supplierName: 'Nhà cung cấp giả lập', receivedOn: '2026-12-01',
  recorderId: oid(), recorderName: 'Quản trị giả lập', createdAt, lines: [{ productId: item._id, productCode: item.code, productName: item.name, quantityReceived: accepted, quantityAccepted: accepted, quantityRejected: 0 }],
  totalReceived: accepted, totalAccepted: accepted, totalRejected: 0, idempotencyKey: `r51-${number}`, requestFingerprint: 'x' }); };
const adjust = (item, type, quantity, createdAt) => db.col(models.StockAdjustment.collection.name).insertOne({ code: `DC-${++number}`, number, productId: item._id, productCode: item.code, productName: item.name, type, quantity, reason: 'DAMAGED',
  recorderName: 'Quản trị giả lập', stockOnHandBefore: 10, stockOnHandAfter: type === 'INCREASE' ? 10 + quantity : 10 - quantity, createdAt, idempotencyKey: `dc-${number}` });

describe('STOCK-HIST-01 page', () => {
  const page = (item, over = {}) => history.page({ actorId: saleStaff.userId, productId: item.id, limit: 20, ...over });
  it('STOCK-HIST-01-UTCID01 merges goods receipts and adjustments for one product newest first', async () => {
    const item = await product('SP-0001'), other = await product('SP-0002');
    await receipt(item, 12, at(30)); await adjust(item, 'DECREASE', 2, at(10)); await receipt(other, 5, at(5));
    const result = await page(item);
    expect(result.items.map(row => [row.kind, row.quantityChange])).toEqual([['STOCK_ADJUSTMENT', -2], ['GOODS_RECEIPT', 12]]);
    expect(result.items[0]).toMatchObject({ stockOnHandBefore: 10, stockOnHandAfter: 8, recorderName: 'Quản trị giả lập' });
  });
  it('STOCK-HIST-01-UTCID02 paginates same-timestamp entries at page boundary without skips or duplicates', async () => {
    const item = await product('SP-0001'); await receipt(item, 1, at(10)); await adjust(item, 'INCREASE', 2, at(10)); await receipt(item, 3, at(20));
    const first = await page(item, { limit: 1 }), second = await page(item, { limit: 1, cursor: first.nextCursor }), third = await page(item, { limit: 1, cursor: second.nextCursor });
    expect(new Set([first, second, third].map(result => result.items[0].id)).size).toBe(3);
    expect(third.nextCursor).toBeNull();
  });
  it('STOCK-HIST-01-UTCID03 rejects cursor issued for a different product', async () => {
    const item = await product('SP-0001'), other = await product('SP-0002'); await receipt(item, 1, at(10)); await receipt(item, 2, at(20));
    const { nextCursor } = await page(item, { limit: 1 });
    await expect(page(other, { limit: 1, cursor: nextCursor })).rejects.toMatchObject({ status: 422 });
  });
});

describe('STOCK-HIST-02 listGlobal', () => {
  const list = (over = {}) => history.listGlobal({ search: '', kind: 'ALL', page: 1, limit: 20, ...over });
  it('STOCK-HIST-02-UTCID01 lists movements across all products newest first with total count', async () => {
    const a = await product('SP-0001'), b = await product('SP-0002'); await receipt(a, 4, at(30)); await adjust(b, 'INCREASE', 3, at(10));
    const result = await list();
    expect(result.total).toBe(2);
    expect(result.items.map(row => [row.productCode, row.quantityChange])).toEqual([['SP-0002', 3], ['SP-0001', 4]]);
  });
  it('STOCK-HIST-02-UTCID02 filters ADJUSTMENT_DECREASE to only negative stock movements', async () => {
    const item = await product('SP-0001'); await receipt(item, 4, at(30)); await adjust(item, 'INCREASE', 3, at(20)); await adjust(item, 'DECREASE', 1, at(10));
    await expect(list({ kind: 'ADJUSTMENT_DECREASE' })).resolves.toMatchObject({ total: 1, items: [{ quantityChange: -1 }] });
  });
  it('STOCK-HIST-02-UTCID03 filters by Vietnam local day: includes 00:00 to 23:59:59.999 and excludes next day 00:00', async () => {
    const item = await product('SP-0001');
    for (const instant of ['2026-12-09T17:00:00Z', '2026-12-10T16:59:59.999Z', '2026-12-10T17:00:00Z']) await receipt(item, 1, new Date(instant));
    await expect(list({ from: '2026-12-10', to: '2026-12-10' })).resolves.toMatchObject({ total: 2 });
  });
  it('STOCK-HIST-02-UTCID04 escapes regex metacharacters in search and returns empty when unmatched', async () => {
    await receipt(await product('SP-0001'), 1, at(10));
    await expect(list({ search: '.*' })).resolves.toMatchObject({ total: 0, items: [] });
  });
});

describe('STOCK-LIST-01 list', () => {
  it('STOCK-LIST-01-UTCID01 computes available as stockOnHand minus quantityHeld and includes hidden products', async () => {
    await product('SP-0001', { stockOnHand: 12, quantityHeld: 3 }); await product('SP-0002', { visible: false });
    const result = await stock.list(saleStaff, {});
    expect(result).toMatchObject({ total: 2, limit: 20, lowStockThreshold: 5, items: [{ code: 'SP-0001', available: 9, status: 'IN_STOCK' }, { code: 'SP-0002', visible: false }] });
  });
  it('STOCK-LIST-01-UTCID02 classifies 6 as IN_STOCK, 5 and 1 as LOW_STOCK, and 0 as OUT_OF_STOCK', async () => {
    for (const [index, quantity] of [6, 5, 1, 0].entries()) await product(`SP-000${index + 1}`, { stockOnHand: quantity });
    expect((await stock.list(saleStaff, {})).items.map(row => row.status)).toEqual(['IN_STOCK', 'LOW_STOCK', 'LOW_STOCK', 'OUT_OF_STOCK']);
    expect((await stock.list(saleStaff, { tab: 'LOW_STOCK' })).total).toBe(3);
  });
  it('STOCK-LIST-01-UTCID03 customer cannot view stock list', async () => {
    await expect(stock.list(customer, {})).rejects.toMatchObject({ status: 403 });
  });
});

describe('STOCK-LOW-01 countSummary', () => {
  const count = threshold => createStockLowFilters(threshold).countSummary(models.Product);
  it('STOCK-LOW-01-UTCID01 counts each stock status including out-of-stock inside LOW_STOCK', async () => {
    for (const [index, quantity] of [6, 5, 0].entries()) await product(`SP-000${index + 1}`, { stockOnHand: quantity });
    await expect(count(5)).resolves.toEqual({ ALL: 3, LOW_STOCK: 2, IN_STOCK: 1, LOW_ONLY: 1, OUT_OF_STOCK: 1 });
  });
  it('STOCK-LOW-01-UTCID02 returns all zero counts when no products exist', async () => {
    await expect(count(5)).resolves.toEqual({ ALL: 0, LOW_STOCK: 0, IN_STOCK: 0, LOW_ONLY: 0, OUT_OF_STOCK: 0 });
  });
  it('STOCK-LOW-01-UTCID03 rejects negative threshold and counts only zero-stock at threshold 0', async () => {
    await product('SP-0001', { stockOnHand: 1 }); await product('SP-0002', { stockOnHand: 0 });
    expect(() => createStockLowFilters(-1)).toThrow(TypeError);
    await expect(count(0)).resolves.toMatchObject({ LOW_STOCK: 1, LOW_ONLY: 0, OUT_OF_STOCK: 1 });
  });
});

describe('STOCK-IN-01 parseStockQuery', () => {
  it('STOCK-IN-01-UTCID01 parses search, category, visibility, sort, tab, and page', () => {
    expect(parseStockQuery({ search: '  Hạt   cho chó ', category: 'FOOD', visible: 'false', sort: 'available_asc', tab: 'LOW_STOCK', page: '2' }))
      .toMatchObject({ search: 'Hạt cho chó', category: 'FOOD', visible: false, sort: 'available_asc', tab: 'LOW_STOCK', page: 2, limit: 20 });
  });
  it('STOCK-IN-01-UTCID02 rejects unknown tab, category, sort, or visibility value', () => {
    for (const query of [{ tab: 'KHAC' }, { category: 'TOY' }, { sort: 'price' }, { visible: 'yes' }]) expect(() => parseStockQuery(query)).toThrow(expect.objectContaining({ status: 422 }));
  });
  it('STOCK-IN-01-UTCID03 defaults to ALL, page 1, limit 20 and rejects page 0', () => {
    expect(parseStockQuery({})).toEqual({ page: 1, limit: 20, tab: 'ALL', search: '', sort: 'code_asc' });
    expect(() => parseStockQuery({ page: '0' })).toThrow(expect.objectContaining({ status: 422 }));
  });
});

describe('SALE-DASH-01 read', () => {
  const order = over => db.col(models.ProductOrder.collection.name).insertOne({ code: `DH-${++number}`, idempotencyKey: `dh-${number}`, receiveMethod: 'PICKUP', paymentMethod: 'PAY_AT_SHOP', paid: false, status: 'PLACED', createdAt: at(60), updatedAt: at(60), ...over });
  it('SALE-DASH-01-UTCID01 counts orders to prepare, awaiting pickup, returning, claims to check, and low stock', async () => {
    await order({}); await order({ status: 'READY', pickupDeadlineAt: at(-60) }); await order({ status: 'BEING_RETURNED', receiveMethod: 'DELIVERY' });
    await db.col(models.FaultyProductClaim.collection.name).insertOne({ code: 'KN-0001', status: 'WAITING_CHECK', createdAt: at(5) });
    await product('SP-0001', { stockOnHand: 5 }); await product('SP-0002', { stockOnHand: 6 });
    await expect(dashboard.read(saleStaff)).resolves.toMatchObject({ counts: { PREPARE: 1, AWAITING_PICKUP: 1, RETURNING: 1, LOW_STOCK: 1, CLAIMS_TO_CHECK: 1 }, lowStockItems: [{ code: 'SP-0001' }] });
  });
  it('SALE-DASH-01-UTCID02 excludes unpaid prepaid orders from PREPARE count', async () => {
    await order({ paymentMethod: 'PREPAID', paid: false }); await order({ paymentMethod: 'PREPAID', paid: true });
    expect((await dashboard.read(saleStaff)).counts.PREPARE).toBe(1);
  });
  it('SALE-DASH-01-UTCID03 pickup deadline equal to now is not overdue; 1 ms earlier is overdue', async () => {
    await order({ status: 'READY', pickupDeadlineAt: new Date(NOW) }); await order({ status: 'READY', pickupDeadlineAt: new Date(NOW - 1) });
    expect((await dashboard.read(saleStaff)).actionQueue.map(row => row.isOverdue)).toEqual([true, false]);
  });
  it('SALE-DASH-01-UTCID04 customer cannot open sale staff dashboard', async () => {
    await expect(dashboard.read(customer)).rejects.toMatchObject({ status: 403 });
  });
});
