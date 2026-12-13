import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Types } from 'mongoose';
import { startMemoryMongo } from './support/memory-mongo.js';
import { productSalesModels } from '../../../src/models/product.model.js';
import { createProductOrderService } from '../../../src/services/product-sales/product-order.service.js';
import { createProductOrderPaymentSettler } from '../../../src/services/product-sales/product-order-payment.service.js';

// R51 · UC-63 View My Orders (cancel, confirm received), UC-67 Hand Over Pick-up Order (switch to cash).
// Expected results come from Report 3 (III.23.1, GBR-02, GBR-35, GBR-36, GBR-37, MSG155, MSG156, MSG167). payOS is never called.
const NOW = Date.parse('2026-12-12T03:00:00Z');
const oid = () => new Types.ObjectId();
const customer = { userId: String(oid()), roles: ['CUSTOMER'], state: 'ACTIVE' };
const stranger = { userId: String(oid()), roles: ['CUSTOMER'], state: 'ACTIVE' };
let db, models, service, number;

beforeAll(async () => {
  db = await startMemoryMongo('synthetic_r51_orders');
  models = productSalesModels(db.connection);
  service = createProductOrderService({ connection: db.connection, clock: () => NOW });
  await db.ready();
}, 600000);
afterAll(async () => { await db?.stop(); }, 30000);
beforeEach(async () => { number = 0; await db.clear(); });

// One order of 2 items held in stock: goods 250,000 VND, shipping fee 30,000 VND, total 280,000 VND.
async function order(over = {}) {
  const product = await models.Product.create({ code: `SP-${++number}`, name: 'Hạt giả lập', category: 'FOOD', petType: 'DOG', sellingPrice: 125000, stockOnHand: 10, quantityHeld: 2, visible: true });
  const _id = oid();
  await db.col(models.ProductOrder.collection.name).insertOne({ _id, code: `DH-${String(number).padStart(4, '0')}`, customerId: new Types.ObjectId(customer.userId), channel: 'ONLINE', receiveMethod: 'DELIVERY', paymentMethod: 'PREPAID',
    status: 'PLACED', paid: true, subtotal: 250000, shippingFee: 30000, total: 280000, version: 0, idempotencyKey: String(_id), payment: { providerReferences: [], receipts: [] },
    lines: [{ productId: product._id, productCode: product.code, productName: product.name, unitPrice: 125000, quantity: 2, lineTotal: 250000 }], createdAt: new Date(NOW - 600000), ...over });
  return { id: String(_id), productId: product._id };
}
const saved = ({ id }) => models.ProductOrder.findById(id).lean();
const stockOf = async ({ productId }) => { const row = await models.Product.findById(productId).lean(); return [row.stockOnHand, row.quantityHeld]; };

describe('SHOP-ORDER-02 cancel', () => {
  it('SHOP-ORDER-02-UTCID01 cancelling prepaid order refunds full total including shipping and releases held stock', async () => {
    const row = await order();
    await expect(service.cancel(customer, row.id)).resolves.toMatchObject({ status: 'CANCELLED' });
    expect(await saved(row)).toMatchObject({ status: 'CANCELLED', cancelledBy: 'CUSTOMER', refundMarked: true, refundAmountVnd: 280000 });
    expect(await stockOf(row)).toEqual([10, 0]);
  });
  it('SHOP-ORDER-02-UTCID02 cancelling unpaid COD order releases stock without marking refund', async () => {
    const row = await order({ paid: false, paymentMethod: 'COD' });
    await service.cancel(customer, row.id);
    expect((await saved(row)).refundMarked).not.toBe(true);
    expect(await stockOf(row)).toEqual([10, 0]);
  });
  it('SHOP-ORDER-02-UTCID03 rejects cancelling order already handed to carrier or ready for pickup', async () => {
    for (const over of [{ status: 'HANDED_TO_CARRIER' }, { status: 'READY', receiveMethod: 'PICKUP' }]) {
      await expect(service.cancel(customer, (await order(over)).id)).rejects.toMatchObject({ status: 409, code: 'ORDER_NOT_CANCELLABLE', message: 'This order can no longer be cancelled.' });
    }
  });
  it('SHOP-ORDER-02-UTCID04 another customer cannot cancel the order', async () => {
    const row = await order();
    await expect(service.cancel(stranger, row.id)).rejects.toMatchObject({ status: 403 });
    expect((await saved(row)).status).toBe('PLACED');
  });
  it('SHOP-ORDER-02-UTCID05 duplicate cancel submission releases stock and marks refund only once', async () => {
    const row = await order(), key = 'r51-cancel-order-0001';
    await service.cancel(customer, row.id, undefined, key);
    await expect(service.cancel(customer, row.id, undefined, key)).resolves.toMatchObject({ status: 'CANCELLED' });
    expect(await stockOf(row)).toEqual([10, 0]);
    expect((await saved(row)).version).toBe(1);
  });
});

describe('SHOP-ORDER-03 confirmReceived', () => {
  it('SHOP-ORDER-03-UTCID01 confirming receipt on COD order marks delivered and paid', async () => {
    const row = await order({ status: 'HANDED_TO_CARRIER', paymentMethod: 'COD', paid: false, handedToCarrierAt: new Date(NOW - 86400000) });
    await expect(service.confirmReceived(customer, row.id)).resolves.toMatchObject({ status: 'DELIVERED' });
    expect(await saved(row)).toMatchObject({ status: 'DELIVERED', deliveredBy: 'CUSTOMER', paid: true });
  });
  it('SHOP-ORDER-03-UTCID02 cannot confirm receipt while order is still PLACED', async () => {
    const row = await order();
    await expect(service.confirmReceived(customer, row.id)).rejects.toMatchObject({ status: 409 });
    expect((await saved(row)).status).toBe('PLACED');
  });
  it('SHOP-ORDER-03-UTCID03 another customer cannot confirm receipt', async () => {
    const row = await order({ status: 'HANDED_TO_CARRIER' });
    await expect(service.confirmReceived(stranger, row.id)).rejects.toMatchObject({ status: 403 });
  });
  it('SHOP-ORDER-03-UTCID04 re-confirming already delivered order preserves original delivery record', async () => {
    const deliveredAt = new Date(NOW - 3600000), row = await order({ status: 'DELIVERED', deliveredAt, deliveredBy: 'STAFF' });
    await expect(service.confirmReceived(customer, row.id)).resolves.toMatchObject({ status: 'DELIVERED' });
    expect(await saved(row)).toMatchObject({ deliveredBy: 'STAFF', deliveredAt, version: 0 });
  });
});

describe('ORDER-PAY-02 settleForPickupCash', () => {
  const link = (over = {}) => ({ orderCode: 1001, amount: 280000, amountPaid: 0, amountRemaining: 280000, providerStatus: 'PENDING', ...over });
  const pickup = { total: 280000, payment: { providerReferences: ['1001'] } };
  function settler({ current, closed }) {
    const provider = { getPaymentLink: jest.fn(async () => current), cancelPaymentLink: jest.fn(async () => closed) };
    const handleVerifiedPayment = jest.fn(async () => ({ status: 'PAYMENT_VERIFIED' }));
    return { provider, handleVerifiedPayment, settle: createProductOrderPaymentSettler({ provider, handleVerifiedPayment }).settleForPickupCash };
  }
  it('ORDER-PAY-02-UTCID01 cancels unpaid payOS link before allowing cash collection', async () => {
    const { settle, provider, handleVerifiedPayment } = settler({ current: link(), closed: link({ providerStatus: 'CANCELLED' }) });
    await expect(settle(pickup)).resolves.toBe('UNPAID');
    expect(provider.cancelPaymentLink).toHaveBeenCalledTimes(1);
    expect(handleVerifiedPayment).not.toHaveBeenCalled();
  });
  it('ORDER-PAY-02-UTCID02 records full payOS payment without collecting cash again', async () => {
    const { settle, handleVerifiedPayment } = settler({ current: link({ providerStatus: 'PAID', amountPaid: 280000, amountRemaining: 0 }) });
    await expect(settle(pickup)).resolves.toBe('PAID');
    expect(handleVerifiedPayment).toHaveBeenCalledWith(expect.objectContaining({ orderCode: 1001, amount: 280000 }));
  });
  it('ORDER-PAY-02-UTCID03 payOS paid amount short by 1 VND returns RECONCILE', async () => {
    const { settle, handleVerifiedPayment } = settler({ current: link({ providerStatus: 'PAID', amountPaid: 279999, amountRemaining: 1 }) });
    await expect(settle(pickup)).resolves.toBe('RECONCILE');
    expect(handleVerifiedPayment).not.toHaveBeenCalled();
  });
  it('ORDER-PAY-02-UTCID04 link amount mismatching order total returns RECONCILE', async () => {
    await expect(settler({ current: link({ amount: 250000 }) }).settle(pickup)).resolves.toBe('RECONCILE');
  });
});
