import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Types } from 'mongoose';
import { startMemoryMongo } from './support/memory-mongo.js';
import { productSalesModels } from '../../../src/models/product.model.js';
import { createBookingCheckoutService } from '../../../src/services/booking-proposals/booking-checkout.service.js';
import { expireUnpaidBooking } from '../../../src/services/booking-proposals/booking-payment-expiry.service.js';
import { createProductOrderPaymentService } from '../../../src/services/product-sales/product-order-payment.service.js';
import { createMongoPaymentWebhookRepository } from '../../../src/services/providers/payos/mongo-payment-webhook.repository.js';
import { createPayosPaymentWebhookService } from '../../../src/services/providers/payos/payment-webhook.service.js';
import { loadPayosConfig } from '../../../src/services/providers/payos/payos.provider.js';
import { createBookingFinanceSourceService } from '../../../src/services/settlements/booking-finance-source.service.js';
import { provisionFinanceSources } from '../../../src/services/settlements/source-provisioning.js';

// R51 · UC-49 Pay for Booking, UC-62 Place Product Order (payment part). Expected results come from
// Report 3 (GBR-12/18/36, JOB-03, API-02, MSG32/67). payOS is never called: results are synthetic values.
const NOW = Date.parse('2026-12-12T03:00:00Z');
const AMOUNT = 300000;
const oid = () => new Types.ObjectId();
const customer = { userId: String(oid()), roles: ['CUSTOMER'], state: 'ACTIVE' };
const stranger = { userId: String(oid()), roles: ['CUSTOMER'], state: 'ACTIVE' };
let db, now, checkout, orders, models, repository, number;
const ownerId = new Types.ObjectId(customer.userId);

beforeAll(async () => {
  db = await startMemoryMongo('synthetic_r51_payments');
  models = productSalesModels(db.connection);
  checkout = createBookingCheckoutService({ connection: db.connection, clock: () => now });
  orders = createProductOrderPaymentService({ connection: db.connection, clock: () => now, provider: null, webOrigin: 'http://127.0.0.1:5188' });
  repository = createMongoPaymentWebhookRepository({ connection: db.connection, finance: createBookingFinanceSourceService({ connection: db.connection, clock: () => now }) });
  await provisionFinanceSources(db.connection);
  await db.ready();
}, 600000);
afterAll(async () => { await db?.stop(); }, 30000);
beforeEach(async () => {
  now = NOW; number = 0;
  await db.clear();
  await db.col('users').insertMany([customer, stranger].map(actor => ({ _id: new Types.ObjectId(actor.userId), displayName: 'Khách giả lập', roles: ['CUSTOMER'], state: 'ACTIVE', synthetic: actor === customer })));
});

// One prepaid booking waiting for payment, with one visit and one payOS attempt.
async function unpaidBooking({ deadline = NOW + 900000, booking = {}, intent = {} } = {}) {
  const bookingId = oid(), visitId = oid(), intentId = oid();
  const document = { _id: bookingId, customerId: ownerId, state: 'AWAITING_PAYMENT', paymentState: 'UNPAID', paymentMode: 'PREPAY', version: 0, financeGuardVersion: 0,
    visitIds: [visitId], quoteId: oid(), paymentSnapshot: { amountVnd: AMOUNT, currency: 'VND' }, checkoutSnapshot: { policyVersion: 'PWC-CHECKOUT-2026-10-30-v1', paymentWindowMinutes: 15 },
    paymentDeadlineAt: new Date(deadline), createdAt: new Date(NOW - 600000), ...booking };
  const attempt = { _id: intentId, bookingId, provider: 'PAYOS', providerReference: '1234567890123', paymentLinkId: 'lien-ket-gia-lap', linkState: 'READY', checkoutUrl: 'https://pay.payos.vn/web/gia-lap',
    amountVnd: AMOUNT, currency: 'VND', state: 'PENDING', version: 0, expiresAt: new Date(deadline), createdAt: new Date(NOW - 600000), ...intent };
  await db.col('bookings').insertOne(document); await db.col('paymentintents').insertOne(attempt);
  await db.col('visits').insertOne({ _id: visitId, bookingId, state: 'SCHEDULED', version: 0, sequence: 1, startAt: new Date(NOW + 86400000), endAt: new Date(NOW + 90000000), location: 'HOME', snapshots: { serviceName: 'Dịch vụ giả lập', pets: [] } });
  return { bookingId, visitId, intentId, booking: document, intent: attempt };
}
const stateOf = async ({ bookingId, visitId, intentId }) => {
  const [booking, visit, intent] = await Promise.all([db.col('bookings').findOne({ _id: bookingId }), db.col('visits').findOne({ _id: visitId }), db.col('paymentintents').findOne({ _id: intentId })]);
  return [booking.state, booking.paymentState, visit.state, intent.state];
};

describe('BOOK-PAY-01 simulatedPayment', () => {
  const pay = (row, actor = customer, key = 'r51-simulated-01') => checkout.simulatedPayment(actor, String(row.bookingId), key);
  it('BOOK-PAY-01-UTCID01 marks booking paid and moves to DISPATCH_PENDING with exact amount', async () => {
    const row = await unpaidBooking();
    await expect(pay(row)).resolves.toMatchObject({ state: 'DISPATCH_PENDING', paymentState: 'PAID', totalVnd: AMOUNT });
    expect(await db.col('payments').findOne({ bookingId: row.bookingId })).toMatchObject({ state: 'VERIFIED', receiptMoney: { amountVnd: AMOUNT } });
  });
  it('BOOK-PAY-01-UTCID02 repeated payment calls record only one verified payment', async () => {
    const row = await unpaidBooking(); await pay(row); await pay(row); await pay(row, customer, 'r51-simulated-02');
    expect(await db.col('payments').countDocuments({ bookingId: row.bookingId })).toBe(1);
  });
  it('BOOK-PAY-01-UTCID03 accepts payment 1 ms before deadline and expires at exact 15-minute mark', async () => {
    const late = await unpaidBooking({ intent: { providerReference: '1' } }); now = NOW + 900000;
    await expect(pay(late)).rejects.toMatchObject({ status: 409, code: 'BOOKING_PAYMENT_EXPIRED' });
    now -= 1;
    await expect(pay(late)).resolves.toMatchObject({ paymentState: 'PAID' });
  });
  it('BOOK-PAY-01-UTCID04 regular account cannot use simulated payment', async () => {
    const row = await unpaidBooking({ booking: { customerId: new Types.ObjectId(stranger.userId) } });
    await expect(pay(row, stranger)).rejects.toMatchObject({ status: 403 });
    expect((await stateOf(row))[1]).toBe('UNPAID');
  });
  it('BOOK-PAY-01-UTCID05 cannot pay for another customer booking', async () => {
    const row = await unpaidBooking({ booking: { customerId: oid() } });
    await expect(pay(row)).rejects.toMatchObject({ status: 404 });
  });
});

describe('BOOK-PAY-02 expireUnpaidBooking', () => {
  const expire = row => db.connection.transaction(session => expireUnpaidBooking({ connection: db.connection, current: row.booking, pendingIntentIds: [row.intentId], at: new Date(NOW), session }));
  it('BOOK-PAY-02-UTCID01 expired unpaid booking transitions to PAYMENT_EXPIRED, cancels visits, and notifies customer per MSG67', async () => {
    const row = await unpaidBooking({ deadline: NOW });
    await expect(expire(row)).resolves.toBe(true);
    expect(await stateOf(row)).toEqual(['PAYMENT_EXPIRED', 'UNPAID', 'CANCELLED', 'EXPIRED']);
    expect(await db.col('notifications').findOne({ recipientId: customer.userId })).toMatchObject({ message: expect.stringMatching(/chưa được thanh toán trong 15 phút nên không còn được giữ.*đặt lại/) });
  });
  it('BOOK-PAY-02-UTCID02 skips expiring booking that was already paid', async () => {
    const row = await unpaidBooking(); await db.col('bookings').updateOne({ _id: row.bookingId }, { $set: { state: 'DISPATCH_PENDING', paymentState: 'PAID' }, $inc: { version: 1 } });
    await expect(expire(row)).resolves.toBe(false);
    expect(await stateOf(row)).toEqual(['DISPATCH_PENDING', 'PAID', 'SCHEDULED', 'PENDING']);
  });
  it('BOOK-PAY-02-UTCID03 skips expiring booking if a visit is already assigned to a sitter', async () => {
    const row = await unpaidBooking(); await db.col('visits').updateOne({ _id: row.visitId }, { $set: { state: 'ASSIGNED' } });
    await expect(expire(row)).resolves.toBe(false);
    expect((await stateOf(row))[0]).toBe('AWAITING_PAYMENT');
  });
});

describe('BOOK-PAY-03 settlePaidBooking', () => {
  const remote = (over = {}) => ({ orderCode: 1234567890123, providerStatus: 'PAID', amount: AMOUNT, amountPaid: AMOUNT, amountRemaining: 0, paymentLinkId: 'lien-ket-gia-lap', paidTransaction: { reference: 'GD-GIA-LAP-1', amountVnd: AMOUNT }, ...over });
  const settle = (row, value = remote(), at = NOW) => repository.settlePaidBooking({ booking: row.booking, intents: [row.intent], intent: row.intent, remote: value, at: new Date(at) });
  it('BOOK-PAY-03-UTCID01 settles paid booking at deadline: records one payment and enters DISPATCH_PENDING', async () => {
    const row = await unpaidBooking({ deadline: NOW });
    await expect(settle(row)).resolves.toBe(true);
    expect(await stateOf(row)).toEqual(['DISPATCH_PENDING', 'PAID', 'SCHEDULED', 'PAID']);
    expect(await db.col('payments').countDocuments({ bookingId: row.bookingId, state: 'VERIFIED' })).toBe(1);
  });
  it('BOOK-PAY-03-UTCID02 rejects settlement when payOS paid amount is short by 1 VND', async () => {
    const row = await unpaidBooking({ deadline: NOW });
    await expect(settle(row, remote({ amountPaid: AMOUNT - 1, amountRemaining: 1 }))).resolves.toBe(false);
    expect(await db.col('payments').countDocuments()).toBe(0);
  });
  it('BOOK-PAY-03-UTCID03 second settlement call does not create duplicate payment', async () => {
    const row = await unpaidBooking({ deadline: NOW }); await settle(row);
    await expect(settle(row)).resolves.toBe(false);
    expect(await db.col('payments').countDocuments()).toBe(1);
  });
  it('BOOK-PAY-03-UTCID04 does not reopen booking already in PAYMENT_EXPIRED', async () => {
    const row = await unpaidBooking({ deadline: NOW }); await db.col('bookings').updateOne({ _id: row.bookingId }, { $set: { state: 'PAYMENT_EXPIRED' } });
    await expect(settle(row)).resolves.toBe(false);
    expect((await stateOf(row))[0]).toBe('PAYMENT_EXPIRED');
  });
});

describe('BOOK-PAY-04 recordWebhookOutcome', () => {
  const service = () => createPayosPaymentWebhookService({ provider: { verifyWebhook: async body => body }, repository, clock: () => new Date(now) });
  const result = (over = {}) => ({ orderCode: 1234567890123, reference: 'GD-GIA-LAP-1', amount: AMOUNT, currency: 'VND', code: '00', paymentLinkId: 'lien-ket-gia-lap', ...over });
  it('BOOK-PAY-04-UTCID01 successful webhook marks booking paid with one verified payment', async () => {
    const row = await unpaidBooking();
    await expect(service().handleWebhook(result())).resolves.toEqual({ status: 'PAYMENT_VERIFIED' });
    expect(await stateOf(row)).toEqual(['DISPATCH_PENDING', 'PAID', 'SCHEDULED', 'PAID']);
  });
  it('BOOK-PAY-04-UTCID02 duplicate payOS webhook returns DUPLICATE and records once', async () => {
    await unpaidBooking(); await service().handleWebhook(result());
    await expect(service().handleWebhook(result())).resolves.toEqual({ status: 'DUPLICATE' });
    expect(await db.col('payments').countDocuments()).toBe(1);
  });
  it('BOOK-PAY-04-UTCID03 failed payment within 15 minutes keeps booking awaiting retry', async () => {
    const row = await unpaidBooking();
    await expect(service().handleWebhook(result({ code: '01' }))).resolves.toEqual({ status: 'PAYMENT_FAILED' });
    expect(await stateOf(row)).toEqual(['AWAITING_PAYMENT', 'UNPAID', 'SCHEDULED', 'FAILED']);
  });
  it('BOOK-PAY-04-UTCID04 payment arriving after expiry records full refund without reopening booking', async () => {
    const row = await unpaidBooking({ deadline: NOW - 1, booking: { state: 'PAYMENT_EXPIRED' }, intent: { state: 'EXPIRED' } });
    await expect(service().handleWebhook(result())).resolves.toMatchObject({ status: 'RECONCILIATION_REQUIRED' });
    expect(await db.col('refunds').findOne({ bookingId: row.bookingId })).toMatchObject({ amountVnd: AMOUNT, customerId: ownerId });
    expect((await stateOf(row))[0]).toBe('PAYMENT_EXPIRED');
  });
  it('BOOK-PAY-04-UTCID05 amount off by 1 VND routes to reconciliation without marking paid', async () => {
    const row = await unpaidBooking();
    await expect(service().handleWebhook(result({ amount: AMOUNT - 1 }))).resolves.toMatchObject({ status: 'RECONCILIATION_REQUIRED', reason: 'AMOUNT_MISMATCH' });
    expect((await stateOf(row))[1]).toBe('UNPAID');
  });
});

describe('BOOK-PAY-05 handleVerifiedPayment', () => {
  const run = async (data, intent, clock = NOW, outcome = { status: 'APPLIED' }) => {
    const fake = { findPaymentIntentByProviderReference: jest.fn(async () => intent), recordWebhookOutcome: jest.fn(async () => outcome) };
    const result = await createPayosPaymentWebhookService({ provider: { verifyWebhook: jest.fn() }, repository: fake, clock: () => new Date(clock) }).handleVerifiedPayment(data);
    return { result, decision: fake.recordWebhookOutcome.mock.calls[0][0].decision };
  };
  const data = { orderCode: 77, reference: 'GD-2', amount: AMOUNT, currency: 'VND', code: '00' };
  const pending = { id: 'i1', version: 0, state: 'PENDING', providerReference: '77', amountVnd: AMOUNT, currency: 'VND', expiresAt: new Date(NOW), bookingState: 'AWAITING_PAYMENT' };
  it('BOOK-PAY-05-UTCID01 processes verified payOS lookup like webhook and marks paid', async () => {
    await expect(run(data, pending, NOW - 1)).resolves.toMatchObject({ result: { status: 'PAYMENT_VERIFIED' }, decision: { type: 'MARK_PAID', intentId: 'i1' } });
  });
  it('BOOK-PAY-05-UTCID02 payment received at exact expiry routes to reconciliation', async () => {
    await expect(run(data, pending, NOW, { status: 'RECONCILIATION_REQUIRED', reason: 'INTENT_EXPIRED' })).resolves.toMatchObject({ result: { status: 'RECONCILIATION_REQUIRED' }, decision: { type: 'RECONCILE', reason: 'INTENT_EXPIRED' } });
  });
  it('BOOK-PAY-05-UTCID03 unknown payment reference routes to reconciliation', async () => {
    await expect(run(data, null, NOW, { status: 'RECONCILIATION_REQUIRED' })).resolves.toMatchObject({ result: { status: 'RECONCILIATION_REQUIRED', reason: 'UNKNOWN_REFERENCE' } });
  });
});

describe('PAYOS-CONF-01 loadPayosConfig', () => {
  const env = (over = {}) => ({ PAYOS_ENABLED: 'true', PAYOS_CLIENT_ID: 'ma-gia-lap', PAYOS_API_KEY: 'khoa-gia-lap', PAYOS_CHECKSUM_KEY: 'kiem-tra-gia-lap', ...over });
  it('PAYOS-CONF-01-UTCID01 enables payOS with complete config and returns null when disabled', () => {
    expect(loadPayosConfig(env())).toMatchObject({ clientId: 'ma-gia-lap', timeoutMs: expect.any(Number) });
    expect(loadPayosConfig({})).toBeNull();
  });
  it('PAYOS-CONF-01-UTCID02 missing secret reports missing env field without leaking other secrets', () => {
    let error; try { loadPayosConfig(env({ PAYOS_API_KEY: '' })); } catch (caught) { error = caught; }
    expect(error).toMatchObject({ status: 503, details: { fields: ['PAYOS_API_KEY'] } });
    expect(JSON.stringify(error) + error.message).not.toContain('kiem-tra-gia-lap');
  });
  it('PAYOS-CONF-01-UTCID03 accepts 100 ms timeout and rejects 99 ms', () => {
    expect(loadPayosConfig(env({ PAYOS_TIMEOUT_MS: '100' })).timeoutMs).toBe(100);
    expect(() => loadPayosConfig(env({ PAYOS_TIMEOUT_MS: '99' }))).toThrow(expect.objectContaining({ details: { fields: ['PAYOS_TIMEOUT_MS'] } }));
  });
});

describe('ORDER-PAY-01 confirmSimulatedPayment', () => {
  const order = async (over = {}) => {
    const _id = oid();
    await db.col(models.ProductOrder.collection.name).insertOne({ _id, code: `DH-${String(++number).padStart(4, '0')}`, customerId: ownerId, channel: 'ONLINE', receiveMethod: 'PICKUP', paymentMethod: 'PREPAID', status: 'PLACED', paid: false, total: 250000, version: 0,
      idempotencyKey: String(_id), lines: [], paymentDeadlineAt: new Date(NOW + 1), createdAt: new Date(NOW), ...over });
    return String(_id);
  };
  const pay = (id, actor = customer) => orders.confirmSimulatedPayment(actor, id);
  const saved = id => models.ProductOrder.findById(id).lean();
  it('ORDER-PAY-01-UTCID01 marks prepaid order paid with verified receipt matching total', async () => {
    const id = await order();
    await expect(pay(id)).resolves.toMatchObject({ code: 'DH-0001', paid: true, replayed: false });
    expect(await saved(id)).toMatchObject({ paid: true, status: 'PLACED', payment: { receipts: [{ amountVnd: 250000, state: 'VERIFIED' }] } });
  });
  it('ORDER-PAY-01-UTCID02 replayed payment returns replayed true with only one receipt', async () => {
    const id = await order(); await pay(id);
    await expect(pay(id)).resolves.toMatchObject({ paid: true, replayed: true });
    expect((await saved(id)).payment.receipts).toHaveLength(1);
  });
  it('ORDER-PAY-01-UTCID03 rejects payment at exact expiry deadline', async () => {
    const id = await order({ paymentDeadlineAt: new Date(NOW) });
    await expect(pay(id)).rejects.toMatchObject({ status: 409, code: 'ORDER_PAYMENT_EXPIRED' });
    expect((await saved(id)).paid).toBe(false);
  });
  it('ORDER-PAY-01-UTCID04 rejects prepayment for COD or cancelled order', async () => {
    for (const over of [{ paymentMethod: 'COD', receiveMethod: 'DELIVERY' }, { status: 'CANCELLED' }]) await expect(pay(await order(over))).rejects.toMatchObject({ status: 409 });
  });
  it('ORDER-PAY-01-UTCID05 rejects regular account and another customer order', async () => {
    await expect(pay(await order(), stranger)).rejects.toMatchObject({ status: 403 });
    await expect(pay(await order({ customerId: oid() }))).rejects.toMatchObject({ status: 404 });
  });
});
