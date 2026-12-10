import { beforeAll, afterAll, beforeEach, afterEach, test, expect, jest } from '@jest/globals';
import { createServer } from 'node:http';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { productSalesRuntimeModules } from '../../src/routes/product-sales.routes.js';
import { productSalesModels } from '../../src/models/product.model.js';
import { registerModules } from '../../src/routes/module-registry.js';
import { requestId, errorHandler } from '../../src/middlewares/http.js';
import { createProductCartService } from '../../src/services/product-sales/product-cart.service.js';
import { createProductOrderService } from '../../src/services/product-sales/product-order.service.js';
import { createScopedCursor } from '../../src/utils/scoped-cursor.js';
import { DEFAULT_STOCK_LOW_THRESHOLD as T } from '../../src/constants/stock-list-fields.js';

const oid = () => new mongoose.Types.ObjectId();
const actors = Object.fromEntries(['ADMIN', 'CUSTOMER', 'STAFF', 'PET_SITTER', 'SALE_STAFF'].map(role =>
  [role, { userId: String(oid()), state: 'ACTIVE', roles: [role] }]));
const ROOT = '/api/v1/admin/stock-adjustments';
const CURSOR_SECRET = 'synthetic-stock-adjustment-cursor-secret-012345';
const REASONS_BY_TYPE = {
  DECREASE: ['DAMAGED', 'LOST', 'INTERNAL_USE', 'RECEIPT_CORRECTION', 'ADJUSTMENT_CORRECTION'],
  INCREASE: ['RECEIPT_CORRECTION', 'ADJUSTMENT_CORRECTION']
};
let replica, connection, models, app, server, base, keySequence = 0;
const key = () => `synthetic-adjustment-${++keySequence}`;
const product = (code = 'SP-0001', over = {}) => models.Product.create({ code, name: `Synthetic ${code}`, category: 'FOOD', petType: 'DOG',
  sellingPrice: 1000, stockOnHand: 12, quantityHeld: 0, visible: true, version: 0, detailsVersion: 2, ...over });
const get = (path = ROOT, role = 'ADMIN') => request(base).get(path).set('x-test-role', role);
const save = (body, commandKey = key(), role = 'ADMIN', csrf = true) => {
  const req = request(base).post(ROOT).set('x-test-role', role).set('Origin', base);
  if (commandKey !== null) req.set('Idempotency-Key', commandKey);
  if (csrf) req.set('X-CSRF-Token', 'synthetic-csrf');
  return req.send(body);
};
const values = (p, over = {}) => ({ productId: p.id, type: 'DECREASE', quantity: 2, reason: 'DAMAGED', ...over });
const history = p => `/api/v1/admin/stock-levels/${p.id}/history`;
beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_stock_adjustment' }).asPromise();
  models = productSalesModels(connection);
  const sessionService = { authenticate: async req => {
    const actor = actors[req.get('x-test-role')];
    return actor ? { ...actor, expiresAt: Date.now() + 60000 } : null;
  }, verifyCsrf: async (_actor, token) => token === 'synthetic-csrf' };
  app = express(); app.use(express.json(), requestId);
  registerModules(app, productSalesRuntimeModules({ connection, sessionService, env: { PRODUCT_SALES_ENABLED: 'true' },
    config: { auth: { enabled: true, tokenSecret: CURSOR_SECRET,
      contactLookupSecret: 'synthetic-contact-lookup-secret-0123', contactEncryptionKey: 'synthetic-contact-encryption-key' } } }));
  app.use(errorHandler(() => {}));
  await Promise.all(Object.values(models).map(model => model.init()));
  server = createServer(app); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
}, 600000);
afterAll(async () => { await new Promise(resolve => server?.close(resolve) ?? resolve()); await connection?.close(); await replica?.stop(); }, 30000);
beforeEach(async () => {
  for (const model of Object.values(models)) await model.deleteMany({});
  await connection.db.collection('users').deleteMany({});
  await connection.db.collection('users').insertOne({ _id: new mongoose.Types.ObjectId(actors.ADMIN.userId), displayName: 'Synthetic Admin',
    roles: ['ADMIN'], state: 'ACTIVE', authEpoch: 0, synthetic: false });
});
afterEach(() => jest.restoreAllMocks());

test('IT-FE25-UC95-01 allows Admin to access and use Adjust Stock', async () => {
  const p = await product();
  await get(`${ROOT}/products`).expect(200);
  await get(`${ROOT}/products/${p.id}`).expect(200);
  await save(values(p)).expect(201);
  expect(await models.StockAdjustment.countDocuments()).toBe(1);
});

test('IT-FE25-UC95-02 selects a UC-57 product and shows its current stock information', async () => {
  const p = await product('SP-0001', { name: 'Synthetic Selected Product', stockOnHand: 12, quantityHeld: 3 });
  const listed = (await get(`${ROOT}/products`).query({ search: p.code }).expect(200)).body.data.items;
  expect(listed).toHaveLength(1);
  expect(listed[0]).toMatchObject({
    id: p.id, code: p.code, name: p.name, visible: true, stockOnHand: 12, quantityHeld: 3, available: 9, version: 0
  });
  expect((await get(`${ROOT}/products/${p.id}`).expect(200)).body.data)
    .toMatchObject({ id: p.id, code: p.code, name: p.name, stockOnHand: 12, quantityHeld: 3, available: 9, version: 0 });
});

test('IT-FE25-UC95-03 saves a valid increase and adds it to Stock on Hand with snapshots', async () => {
  const p = await product();
  const saved = (await save(values(p, {
    type: 'INCREASE',
    quantity: 3,
    reason: 'RECEIPT_CORRECTION',
    note: 'Kiểm kê bổ sung',
    referenceCode: 'PN-0001',
    expectedVersion: 0
  })).expect(201)).body.data;
  expect(saved).toMatchObject({
    code: 'DC-0001', productId: p.id, type: 'INCREASE', quantity: 3, quantityChange: 3,
    reason: 'RECEIPT_CORRECTION', note: 'Kiểm kê bổ sung', referenceCode: 'PN-0001',
    stockOnHandBefore: 12, stockOnHandAfter: 15, quantityHeldSnapshot: 0,
    recorderId: actors.ADMIN.userId, recorderName: 'Synthetic Admin'
  });
  expect(await models.Product.findById(p.id).lean()).toMatchObject({ stockOnHand: 15, quantityHeld: 0, version: 1, detailsVersion: 2 });
  expect(await models.StockAdjustment.countDocuments()).toBe(1);
});

test('IT-FE25-UC95-04 saves a valid decrease and subtracts it from Stock on Hand', async () => {
  const p = await product();
  const saved = (await save(values(p)).expect(201)).body.data;
  expect(saved).toMatchObject({ code: 'DC-0001', productId: p.id, productCode: p.code, productName: p.name,
    type: 'DECREASE', quantity: 2, quantityChange: -2, reason: 'DAMAGED', recorderId: actors.ADMIN.userId, recorderName: 'Synthetic Admin' });
  expect(saved.recordedAt).toEqual(expect.any(String));
  expect(saved.idempotencyKey).toBeUndefined(); expect(saved.requestFingerprint).toBeUndefined();
  expect(await models.Product.findById(p.id).lean()).toMatchObject({ stockOnHand: 10, quantityHeld: 0, version: 1, detailsVersion: 2 });
  expect(await models.StockAdjustment.countDocuments()).toBe(1);
});

test('IT-FE25-UC71-10 IT-FE25-UC95-08 shows stock after UC-95 increases and decreases it', async () => {
  const p = await product('SP-0001', { stockOnHand: 12, quantityHeld: 2 });
  await save(values(p, { type: 'INCREASE', quantity: 5, reason: 'ADJUSTMENT_CORRECTION' })).expect(201);
  await save(values(p, { type: 'DECREASE', quantity: 3 })).expect(201);
  const item = (await get('/api/v1/admin/stock-levels').query({ search: p.code }).expect(200)).body.data.items[0];
  expect(item).toMatchObject({ id: p.id, stockOnHand: 14, quantityHeld: 2, available: 12 });
});

test('IT-FE25-UC71-17 IT-FE25-UC95-09 shows the UC-95 adjustment in product stock history', async () => {
  const p = await product();
  const adjustment = (await save(values(p, { type: 'INCREASE', quantity: 3, reason: 'RECEIPT_CORRECTION' })).expect(201)).body.data;
  const historyData = (await get(history(p)).expect(200)).body.data;
  expect(historyData.product).toMatchObject({ id: p.id, code: p.code, name: p.name });
  const items = historyData.items;
  expect(items).toEqual([expect.objectContaining({
    kind: 'STOCK_ADJUSTMENT', referenceCode: adjustment.code, quantityChange: 3,
    reason: 'RECEIPT_CORRECTION', recorderName: 'Synthetic Admin', occurredAt: expect.any(String)
  })]);
});

test('IT-FE25-UC95-05 decreases by exactly Quantity Available', async () => {
  const p = await product('SP-0001', { stockOnHand: 9, quantityHeld: 1 });
  await save(values(p, { quantity: 8 })).expect(201);
  expect(await models.Product.findById(p.id).lean()).toMatchObject({ stockOnHand: 1, quantityHeld: 1, version: 1 });
  expect(await models.StockAdjustment.countDocuments()).toBe(1);
});

test('IT-FE25-UC95-06 refuses a decrease above Quantity Available without changing stock', async () => {
  const p = await product('SP-0001', { stockOnHand: 9, quantityHeld: 1 });
  const before = await models.Product.findById(p.id).lean();
  const response = await save(values(p, { quantity: 9 })).expect(409);
  expect(response.body.error).toMatchObject({ code: 'STOCK_ADJUSTMENT_EXCEEDS_AVAILABLE', available: 8 });
  expect(await models.Product.findById(p.id).lean()).toEqual(before);
  expect(await models.StockAdjustment.countDocuments()).toBe(0);
});

test('IT-FE25-UC95-07 rechecks changed Quantity Available when the form is saved', async () => {
  const p = await product('SP-0001', { stockOnHand: 9 });
  expect((await get(`${ROOT}/products/${p.id}`).expect(200)).body.data.available).toBe(9);
  await createProductCartService({ connection }).addLine(actors.CUSTOMER, { productId: p.id, quantity: 2 });
  await createProductOrderService({ connection }).place(actors.CUSTOMER,
    { receiveMethod: 'PICKUP', paymentMethod: 'PAY_AT_SHOP' }, 'synthetic-stale-form-order');
  const response = await save(values(p, { quantity: 8 })).expect(409);
  expect(response.body.error).toMatchObject({ code: 'STOCK_ADJUSTMENT_EXCEEDS_AVAILABLE', available: 7 });
  expect(await models.Product.findById(p.id).lean()).toMatchObject({ stockOnHand: 9, quantityHeld: 2 });
  expect(await models.StockAdjustment.countDocuments()).toBe(0);
});

test('IT-FE25-UC95-10 corrects UC-70 stock without changing the original Goods Receipt', async () => {
  const p = await product('SP-0001');
  const supplier = await models.Supplier.create({ name: 'Synthetic Receipt Supplier', nameKey: 'synthetic receipt supplier',
    email: 'supplier@example.test', productIds: [p.id] });
  const receipt = await request(base).post('/api/v1/admin/goods-receipts').set('x-test-role', 'ADMIN').set('Origin', base)
    .set('X-CSRF-Token', 'synthetic-csrf').set('Idempotency-Key', 'synthetic-uc95-receipt')
    .send({ supplierId: supplier.id, lines: [{ productId: p.id, quantityReceived: 5, quantityAccepted: 5 }] }).expect(201);
  const original = await models.GoodsReceipt.findById(receipt.body.data.id).lean();
  await save(values(p, { type: 'DECREASE', quantity: 1, reason: 'RECEIPT_CORRECTION' })).expect(201);
  expect(await models.Product.findById(p.id).lean()).toMatchObject({ stockOnHand: 16, quantityHeld: 0 });
  expect(await models.GoodsReceipt.findById(original._id).lean()).toEqual(original);
  expect(await models.StockAdjustment.countDocuments()).toBe(1);
});

test('IT-FE25-UC95-11 keeps UC-71 and UC-94 Low Stock counts consistent after an adjustment', async () => {
  const p = await product('SP-0001', { stockOnHand: T + 1 });
  await save(values(p, { quantity: 1 })).expect(201);
  const stock = (await get('/api/v1/admin/stock-levels').expect(200)).body.data;
  expect(stock.items[0]).toMatchObject({ id: p.id, available: T, status: 'LOW_STOCK' });
  expect(stock.counts.LOW_STOCK).toBe(1);
  const dashboard = (await get('/api/v1/dashboards/sale-staff', 'SALE_STAFF').expect(200)).body.data;
  expect(dashboard.counts.LOW_STOCK).toBe(stock.counts.LOW_STOCK);
  const lowStock = (await get('/api/v1/admin/stock-levels').query({ tab: 'LOW_STOCK' }).expect(200)).body.data;
  expect(lowStock.total).toBe(stock.counts.LOW_STOCK);
  expect(lowStock.items).toEqual([expect.objectContaining({ id: p.id, status: 'LOW_STOCK' })]);
});

test('IT-FE25-UC95-12 stores multiple adjustments independently and lists newest history first', async () => {
  const p = await product();
  const saved = [];
  saved.push((await save(values(p, { type: 'INCREASE', quantity: 3, reason: 'RECEIPT_CORRECTION' })).expect(201)).body.data);
  saved.push((await save(values(p, { type: 'DECREASE', quantity: 2, reason: 'DAMAGED' })).expect(201)).body.data);
  saved.push((await save(values(p, { type: 'INCREASE', quantity: 1, reason: 'RECEIPT_CORRECTION' })).expect(201)).body.data);
  expect(await models.StockAdjustment.countDocuments()).toBe(3);
  const items = (await get(history(p)).expect(200)).body.data.items;
  expect(items.map(item => item.referenceCode)).toEqual(saved.map(item => item.code).reverse());
});

test('IT-FE25-UC95-13 keeps an old adjustment immutable and saves its correction separately', async () => {
  const p = await product();
  const first = (await save(values(p, { type: 'DECREASE', quantity: 2, reason: 'DAMAGED' })).expect(201)).body.data;
  const original = await models.StockAdjustment.findById(first.id).lean();
  const correction = (await save(values(p, { type: 'INCREASE', quantity: 1, reason: 'RECEIPT_CORRECTION' })).expect(201)).body.data;
  expect(correction.code).not.toBe(first.code);
  expect(await models.StockAdjustment.findById(first.id).lean()).toEqual(original);
  expect(await models.StockAdjustment.countDocuments()).toBe(2);
});

test('AC-34 guards all stock adjustment endpoints and requires CSRF for saves', async () => {
  const p = await product();
  for (const path of [ROOT, `${ROOT}/products`, `${ROOT}/products/${p.id}`]) {
    expect((await get(path, '')).status).toBe(401);
    for (const role of ['CUSTOMER', 'STAFF', 'PET_SITTER']) expect((await get(path, role)).status).toBe(403);
    expect((await get(path).expect(200)).headers['cache-control']).toBe('private, no-store');
  }
  expect((await save(values(p), key(), '')).status).toBe(401);
  for (const role of ['CUSTOMER', 'STAFF', 'PET_SITTER']) expect((await save(values(p), key(), role)).status).toBe(403);
  expect((await save(values(p), key(), 'ADMIN', false)).body.error.code).toBe('CSRF_REJECTED');
  expect((await save(values(p), null)).status).toBe(422);
  expect(await models.StockAdjustment.countDocuments()).toBe(0);
});

test('AC-33 D-266 validates positive integer quantity, mandatory type/reason, direction compatibility and caller-owned fields', async () => {
  const p = await product();
  for (const quantity of [undefined, 0, -1, 1.2, '2', 'abc', 100001]) {
    const res = await save(values(p, { quantity })).expect(422);
    expect(res.body.error.fields.quantity).toBe(quantity === 100001 ? 'TOO_LARGE' : 'INVALID');
  }
  for (const reason of ['DAMAGED', 'LOST', 'INTERNAL_USE']) {
    const mismatch = await save(values(p, { type: 'INCREASE', reason })).expect(422);
    expect(mismatch.body.error.fields.reason).toBe('INCOMPATIBLE_WITH_TYPE');
  }
  for (const changes of [{ type: undefined }, { type: 'OTHER' }, { reason: undefined }, { reason: '' }, { reason: 'OTHER' }, { code: 'DC-9999' }]) {
    await save(values(p, changes)).expect(422);
  }
  expect(await models.StockAdjustment.countDocuments()).toBe(0);
  expect(await models.ProductCounter.findById('STOCK_ADJUSTMENT').lean()).toBeNull();
  expect((await models.Product.findById(p.id).lean()).stockOnHand).toBe(12);
  for (const [type, reasons] of Object.entries(REASONS_BY_TYPE)) {
    for (const reason of reasons) await save(values(p, { type, reason, quantity: 1 })).expect(201);
  }
  expect(await models.StockAdjustment.countDocuments()).toBe(7);
});

test('returns 409 STOCK_VERSION_CONFLICT when expectedVersion is stale while available stock suffices', async () => {
  const p = await product('SP-0001', { stockOnHand: 15, quantityHeld: 1, version: 2 });
  const conflict = await save(values(p, { type: 'DECREASE', quantity: 2, expectedVersion: 1 })).expect(409);
  expect(conflict.body.error).toMatchObject({
    code: 'STOCK_VERSION_CONFLICT',
    stockOnHand: 15,
    quantityHeld: 1,
    available: 14,
    version: 2
  });
  expect(await models.StockAdjustment.countDocuments()).toBe(0);
});

test('IT-FE25-UC95-14 preserves Quantity Held and the unfinished order after adjustment', async () => {
  const p = await product('SP-0001', { stockOnHand: 9 });
  await createProductCartService({ connection }).addLine(actors.CUSTOMER, { productId: p.id, quantity: 1 });
  await createProductOrderService({ connection }).place(actors.CUSTOMER, { receiveMethod: 'PICKUP', paymentMethod: 'PAY_AT_SHOP' }, 'synthetic-hold-order');
  const orderBefore = await models.ProductOrder.find().lean();
  const rejected = await save(values(p, { quantity: 9 })).expect(409);
  expect(rejected.body.error).toMatchObject({ code: 'STOCK_ADJUSTMENT_EXCEEDS_AVAILABLE', available: 8 });
  expect(await models.ProductCounter.findById('STOCK_ADJUSTMENT').lean()).toBeNull();
  await save(values(p, { quantity: 8 })).expect(201);
  expect(await models.Product.findById(p.id).lean()).toMatchObject({ stockOnHand: 1, quantityHeld: 1, version: 2, detailsVersion: 2 });
  expect(await models.ProductOrder.find().lean()).toEqual(orderBefore);
});

test('GBR-50 serializes concurrent decreases so only one can consume the available stock', async () => {
  const p = await product('SP-0001', { stockOnHand: 9, quantityHeld: 1 });
  const responses = await Promise.all([save(values(p, { quantity: 6 })), save(values(p, { quantity: 6 }))]);
  expect(responses.map(res => res.status).sort()).toEqual([201, 409]);
  expect(responses.find(res => res.status === 409).body.error.available).toBe(2);
  expect(await models.Product.findById(p.id).lean()).toMatchObject({ stockOnHand: 3, quantityHeld: 1, version: 1 });
  expect(await models.StockAdjustment.countDocuments()).toBe(1);
  expect((await models.ProductCounter.findById('STOCK_ADJUSTMENT').lean()).value).toBe(1);
});

test('GBR-50 serializes a decrease against a new order hold on the same product', async () => {
  const p=await product('SP-0001',{stockOnHand:9});
  await createProductCartService({connection}).addLine(actors.CUSTOMER,{productId:p.id,quantity:6});
  const order=request(base).post('/api/v1/product-orders').set('x-test-role','CUSTOMER').set('Origin',base)
    .set('X-CSRF-Token','synthetic-csrf').set('Idempotency-Key','synthetic-concurrent-order')
    .send({receiveMethod:'PICKUP',paymentMethod:'PAY_AT_SHOP'});
  const responses=await Promise.all([save(values(p,{quantity:6})),order]);
  expect(responses.map(res=>res.status).sort()).toEqual([201,409]);
  const current=await models.Product.findById(p.id).lean();
  expect(current.stockOnHand-current.quantityHeld).toBe(3);
  expect(current).toMatchObject({version:1,detailsVersion:2});
  expect(await models.StockAdjustment.countDocuments()+await models.ProductOrder.countDocuments()).toBe(1);
});

test('stock decrease racing with paid pickup handover preserves sold, held and adjusted quantities', async () => {
  const item = await product('SP-0001', { stockOnHand: 9 });
  await createProductCartService({ connection }).addLine(actors.CUSTOMER, { productId: item.id, quantity: 1 });
  const order = await createProductOrderService({ connection }).place(actors.CUSTOMER,
    { receiveMethod: 'PICKUP', paymentMethod: 'PAY_AT_SHOP' }, 'synthetic-hold-handover');
  const orderAction = action => request(base).post('/api/v1/admin/product-orders/' + order.id + '/' + action)
    .set('Origin', base).set('X-CSRF-Token', 'synthetic-csrf').set('x-test-role', 'ADMIN').send({});
  await orderAction('mark-ready').expect(200);
  await orderAction('record-payment').expect(200);

  const command = values(item, { quantity: 8 });
  const commandKey = key();
  await Promise.all([save(command, commandKey).expect(201), orderAction('hand-to-customer').expect(200)]);
  await save(command, commandKey).expect(201);
  await orderAction('hand-to-customer').expect(409);

  expect(await models.Product.findById(item.id).lean()).toMatchObject({ stockOnHand: 0, quantityHeld: 0, version: 3 });
  expect(await models.ProductOrder.findById(order.id).lean()).toMatchObject({ status: 'PICKED_UP', paid: true });
  expect(await models.StockAdjustment.countDocuments({ productId: item._id, type: 'DECREASE', quantity: 8 })).toBe(1);
});

test('D-263 permits hidden products, excludes deleted from picker and blocks missing/deleted saves', async () => {
  const hidden = await product('SP-0001', { visible: false, name: 'Synthetic Hạt [Dog]' });
  const deleted = await product('SP-0002', { deletedAt: new Date() });
  const found = (await get(`${ROOT}/products`).query({ search: '[dog]' }).expect(200)).body.data;
  expect(found.items).toHaveLength(1);
  expect(found.items[0]).toMatchObject({ id: hidden.id, code: hidden.code, name: hidden.name, visible: false, stockOnHand: 12, quantityHeld: 0, available: 12 });
  expect((await get(`${ROOT}/products`).expect(200)).body.data.total).toBe(1);
  expect((await get(`${ROOT}/products/${hidden.id}`).expect(200)).body.data).toMatchObject({ stockOnHand: 12, quantityHeld: 0, available: 12 });
  for (const productId of [deleted.id, String(oid())]) {
    expect((await get(`${ROOT}/products/${productId}`)).status).toBe(404);
    expect((await save(values(hidden, { productId }))).body.error.code).toBe('PRODUCT_NOT_FOUND');
  }
  await save(values(hidden)).expect(201);
  await models.Product.updateOne({ _id: hidden.id }, { $set: { deletedAt: new Date() } });
  expect((await get().expect(200)).body.data.total).toBe(1);
  expect((await get(history(hidden))).status).toBe(404);
});

test('AC-33 replays identical sequential/concurrent commands, rejects changed content and never exposes replay keys', async () => {
  const p = await product(), commandKey = key();
  const responses = await Promise.all(Array.from({ length: 4 }, () => save(values(p), commandKey)));
  expect(responses.map(res => res.status)).toEqual([201, 201, 201, 201]);
  expect(new Set(responses.map(res => res.body.data.id)).size).toBe(1);
  const replayed = await save(values(p), commandKey).expect(201);
  expect(replayed.body.data).toEqual(responses[0].body.data);
  expect((await save(values(p, { reason: 'LOST' }), commandKey)).body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  expect(await models.Product.findById(p.id).lean()).toMatchObject({ stockOnHand: 10, version: 1 });
  await models.Product.updateOne({ _id: p.id }, { $set: { deletedAt: new Date() } });
  expect((await save(values(p), commandKey).expect(201)).body.data.id).toBe(replayed.body.data.id);
});

test('IT-FE25-UC95-15 rolls back stock and counter when the adjustment insert fails', async () => {
  const p = await product(), commandKey = key();
  jest.spyOn(models.StockAdjustment.collection, 'insertOne').mockRejectedValueOnce(new Error('Synthetic insert failure'));
  await save(values(p), commandKey).expect(500);
  expect(await models.Product.findById(p.id).lean()).toMatchObject({ stockOnHand: 12, version: 0 });
  expect(await models.ProductCounter.findById('STOCK_ADJUSTMENT').lean()).toBeNull();
  expect(await models.StockAdjustment.countDocuments()).toBe(0);
  expect((await save(values(p), commandKey).expect(201)).body.data.code).toBe('DC-0001');
  await models.ProductCounter.updateOne({ _id: 'STOCK_ADJUSTMENT' }, { $set: { value: 9998 } });
  expect((await save(values(p)).expect(201)).body.data.code).toBe('DC-9999');
  expect((await save(values(p)).expect(201)).body.data.code).toBe('DC-10000');
  for (const method of ['patch', 'put', 'delete']) await request(base)[method](`${ROOT}/DC-0001`).set('x-test-role', 'ADMIN').expect(404);
});

test('keeps technical stock capacity safe and paginates newest receipts, preserving product snapshots', async () => {
  const p = await product('SP-0001', { stockOnHand: Number.MAX_SAFE_INTEGER });
  const tooLarge = await save(values(p, { type: 'INCREASE', reason: 'ADJUSTMENT_CORRECTION', quantity: 1 })).expect(422);
  expect(tooLarge.body.error.fields.quantity).toBe('TOO_LARGE');
  await models.Product.updateOne({ _id: p.id }, { $set: { stockOnHand: 100 } });
  for (let i = 0; i < 21; i++) await save(values(p, { type: 'INCREASE', reason: 'ADJUSTMENT_CORRECTION', quantity: 1 })).expect(201);
  const page = (await get().expect(200)).body.data;
  expect([page.items.length, page.total, page.limit]).toEqual([20, 21, 20]);
  expect(page.items[0].code).toBe('DC-0021');
  expect((await get().query({ page: 2 }).expect(200)).body.data.items.map(item => item.code)).toEqual(['DC-0001']);
  expect((await get().query({ limit: 50 }).expect(200)).body.data.items).toHaveLength(21);
  for (const path of [ROOT, `${ROOT}/products`]) for (const query of [{ limit: 51 }, { page: 0 }, { unknown: 'x' }]) await get(path).query(query).expect(422);
  await get(`${ROOT}/products`).query({ search: 'x'.repeat(101) }).expect(422);
  await get(`${ROOT}/products/bad-id`).expect(422);
});

test('AC-33 merges both history sources without duplicates at identical timestamps and ObjectIds; accepts the old receipt cursor', async () => {
  const p = await product(), other = await product('SP-0002');
  const adjustment = (await save(values(p)).expect(201)).body.data;
  const sameId = new mongoose.Types.ObjectId(adjustment.id), time = new Date('2026-11-01T03:00:00Z');
  await models.StockAdjustment.collection.updateOne({ _id: sameId }, { $set: { createdAt: time } });
  await models.GoodsReceipt.create({ _id: sameId, code: 'PN-0001', number: 1, supplierId: oid(), supplierName: 'Synthetic supplier',
    receivedOn: '2026-10-31', recorderId: actors.ADMIN.userId, recorderName: 'Synthetic Admin', createdAt: time,
    lines: [{ productId: p.id, productCode: p.code, productName: p.name, quantityReceived: 1, quantityAccepted: 0, quantityRejected: 1, rejectReason: 'Synthetic' }],
    totalReceived: 1, totalAccepted: 0, totalRejected: 1, idempotencyKey: key(), requestFingerprint: 'synthetic' });
  const older = (await save(values(p, { type: 'INCREASE', reason: 'RECEIPT_CORRECTION' })).expect(201)).body.data;
  await models.StockAdjustment.collection.updateOne({ _id: new mongoose.Types.ObjectId(older.id) }, { $set: { createdAt: new Date('2026-10-30T03:00:00Z') } });
  await save(values(other)).expect(201);
  const items = []; let cursor;
  do {
    const page = (await get(history(p)).query({ limit: 1, ...(cursor ? { cursor } : {}) }).expect(200)).body.data;
    items.push(...page.items); cursor = page.nextCursor;
  } while (cursor);
  expect(items.map(item => [item.kind, item.referenceCode, item.quantityChange])).toEqual([
    ['STOCK_ADJUSTMENT', 'DC-0001', -2], ['GOODS_RECEIPT', 'PN-0001', 0], ['STOCK_ADJUSTMENT', 'DC-0002', 2]
  ]);
  expect(items[0]).toMatchObject({ reason: 'DAMAGED', recorderName: 'Synthetic Admin' });
  expect(items[0].supplierName).toBeUndefined(); expect(items[0].receivedOn).toBeUndefined();
  expect(items[1].receivedOn).toBe('2026-10-31');
  const oldCursor = createScopedCursor({ secret: CURSOR_SECRET, namespace: 'stock-receipt-history' }).encode(
    { id: String(sameId), createdAt: time.toISOString() }, { actor: actors.ADMIN.userId, product: p.id });
  const remaining = (await get(history(p)).query({ cursor: oldCursor }).expect(200)).body.data.items;
  expect(remaining.map(item => item.id)).toEqual([older.id]);
});
