import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Types } from 'mongoose';
import { startMemoryMongo } from './support/memory-mongo.js';
import { provisionFinanceSources } from '../../../src/services/settlements/source-provisioning.js';
import { createUnitOfWork } from '../../../src/services/unit-of-work.service.js';
import { createCounterCheckout } from '../../../src/services/counter-booking/counter-checkout.service.js';
import { createCounterCashReconciliation } from '../../../src/services/counter-booking/counter-cash-reconciliation.service.js';

// R51 · Report 5.1 · UC-96 Book Service at Counter, JOB-03. Expected results: Report 3 UC-96, GBR-17/18/34/51/53.
// Prices, the booking writer, the appointment writer, the distance and payOS are test doubles: their own rules have
// their own cases. The basket is the example of GBR-51: 100,000 + 40,000 + 349,200 = 489,200 VND.
const NOW = Date.parse('2026-12-14T03:00:00Z'), MINUTE = 60000, TOTAL = 489200;
const oid = () => new Types.ObjectId();
const sale = { userId: String(oid()), state: 'ACTIVE', roles: ['SALE_STAFF'] };
const customerId = oid(), petId = oid(), addressId = oid(), bathId = oid(), careId = oid();
const POLICY = { responsibilityPolicyVersionId: 'booking-v1', responsibilityPolicyContentHash: 'a'.repeat(64) };
let db, counter, cash, uow, time, provider, pricing, book, quoteForCustomer;

beforeAll(async () => {
  db = await startMemoryMongo('synthetic_r51_counter_checkout');
  await provisionFinanceSources(db.connection);
  for (const name of ['notifications', 'groomingappointments', 'refunds', 'pets', 'cases', 'employeescheduleevents']) await db.connection.db.createCollection(name).catch(() => {});
  provider = { createPaymentLink: jest.fn(), getPaymentLink: jest.fn(), cancelPaymentLink: jest.fn() };
  pricing = { basket: jest.fn() }; book = jest.fn(); quoteForCustomer = jest.fn();
  counter = createCounterCheckout({ connection: db.connection, clock: () => time, provider, webOrigin: 'http://localhost:5173', pricing, pickup: { quoteForCustomer },
    checkout: { confirm: async (_actor, { visits }, _key, { session, counter: receipt }) => {
      const _id = oid(), visitIds = visits.map(oid), paid = receipt.phase === 'PAID';
      await db.col('bookings').insertOne({ _id, customerId, createdChannel: 'COUNTER', counterCheckoutId: receipt.receiptId, code: 'BK-R51', visitIds, version: 0, financeGuardVersion: 0, paymentMode: 'PREPAY', paymentSnapshot: { amountVnd: 349200, currency: 'VND' },
        ...(paid ? { state: 'DISPATCH_PENDING', paymentState: 'PAID', paidAt: receipt.paidAt } : { state: 'AWAITING_PAYMENT', paymentState: 'UNPAID', paymentDeadlineAt: receipt.expiresAt }) }, { session });
      await db.col('visits').insertMany(visitIds.map((visitId, index) => ({ _id: visitId, bookingId: _id, customerId, sequence: index + 1, state: 'SCHEDULED', version: 0 })), { session });
      if (paid && receipt.recordReceipt) await db.col('payments').insertOne({ bookingId: _id, provider: receipt.method, providerEventId: receipt.receiptId, counterReceiptId: receipt.receiptId, state: 'VERIFIED', receiptMoney: { amountVnd: 349200, currency: 'VND' }, version: 0, storageContractVersion: 1 }, { session });
      return { id: String(_id), totalVnd: 349200 };
    } },
    grooming: { pricing: { price: async () => ({ subtotalVnd: 100000, tierDiscountVnd: 0, totalVnd: 100000 }) }, slots: {}, booking: { book } } });
  cash = createCounterCashReconciliation(db.connection); uow = createUnitOfWork(db.connection);
  await db.ready();
}, 600000);
afterAll(async () => { await db?.stop(); }, 30000);
beforeEach(async () => {
  await db.clear(); jest.resetAllMocks(); time = NOW;
  pricing.basket.mockResolvedValue({ quoteId: String(oid()), baseVnd: 360000, surchargeVnd: 0, discountVnd: 10800, subtotalVnd: 349200, tierDiscountVnd: 0, orderFeeVnd: 0, visitCount: 3 });
  quoteForCustomer.mockResolvedValue({ allowed: true, feeVnd: 40000, policyVersion: 1 });
  book.mockImplementation(async (_customer, input, _key, { session, counter: receipt }) => {
    const _id = oid(), paid = receipt.phase === 'PAID', totalVnd = input.expectedTotalVnd;
    await db.col('groomingappointments').insertOne({ _id, code: 'GRM-R51', customerId, createdChannel: 'COUNTER', counterCheckoutId: receipt.receiptId, counterPaymentState: paid ? 'PAID' : 'AWAITING_PAYMENT', status: 'BOOKED', version: 0, pricing: { totalVnd }, pets: [{ _id: oid(), petId, status: 'BOOKED' }] }, { session });
    return { id: String(_id), code: 'GRM-R51', pricing: { totalVnd } };
  });
  provider.createPaymentLink.mockImplementation(async ({ orderCode, amount }) => ({ orderCode, amount, currency: 'VND', checkoutUrl: 'https://pay.payos.vn/web/r51', paymentLinkId: 'lien-ket-r51', qrCode: '000201-ma-gia-lap' }));
  payos('EXPIRED');
  await db.col('users').insertMany([{ _id: new Types.ObjectId(sale.userId), displayName: 'Nhân viên bán hàng giả lập', roles: ['SALE_STAFF'], state: 'ACTIVE' }, { _id: customerId, displayName: 'Khách giả lập', roles: ['CUSTOMER'], state: 'ACTIVE' }]);
  await db.connection.models.Service.collection.insertMany([{ _id: bathId, code: 'tam-gia-lap', name: 'Tắm', presentation: { locations: ['FACILITY'], category: 'Vệ sinh', durationMinutes: 60 } }, { _id: careId, code: 'cham-soc-gia-lap', name: 'Chăm sóc tại nhà', presentation: { locations: ['HOME'], durationMinutes: 60 } }]);
  await db.connection.models.PricingPolicy.collection.insertOne({ serviceId: careId, version: 1, status: 'APPROVED', approvedAt: new Date(NOW - 1), effectiveAt: new Date(NOW - 1), billingMode: 'PER_VISIT', unitMinutes: 60 });
  await db.connection.models.PublicPolicyVersion.collection.insertOne({ slug: 'booking', versionId: 'booking-v1', status: 'APPROVED', title: 'Chính sách trách nhiệm', purpose: 'R51', effectiveAt: new Date(NOW - 1), expiresAt: null, approvedAt: new Date(NOW - 1), approvedBy: 'r51', sourceRef: 'r51', contentHash: 'a'.repeat(64), sections: [] });
});

// payOS answers for whatever order code the basket got.
function payos(providerStatus, amountPaid = 0) {
  provider.getPaymentLink.mockImplementation(async orderCode => ({ orderCode, amount: TOTAL, amountPaid, amountRemaining: TOTAL - amountPaid, providerStatus, paymentLinkId: 'lien-ket-r51', ...(amountPaid ? { paidTransaction: { reference: 'FT-R51', amountVnd: amountPaid } } : {}) }));
  provider.cancelPaymentLink.mockImplementation(async orderCode => ({ orderCode, amount: TOTAL, amountPaid: 0, amountRemaining: TOTAL, providerStatus: 'CANCELLED', paymentLinkId: 'lien-ket-r51' }));
}
const basket = (over = {}) => ({ customerId: String(customerId), date: '2026-12-15', slot: '10:00', paymentMethod: 'COUNTER_CASH', pickup: { enabled: true, addressId: String(addressId) },
  answers: [{ petId: String(petId), biteOrScratch: 'NO', skinCondition: 'NO' }],
  lines: [{ serviceId: String(bathId), petIds: [String(petId)], location: 'FACILITY' },
    { serviceId: String(careId), petIds: [String(petId)], location: 'HOME', addressId: String(addressId), visitCount: 3, starts: [16, 17, 18].map(day => `2026-12-${day}T02:00:00.000Z`) }], ...over });
const count = async name => db.col(name).countDocuments();
const nothingSaved = async () => expect(await Promise.all(['bookings', 'visits', 'groomingappointments', 'payments', 'paymentintents'].map(count))).toEqual([0, 0, 0, 0, 0]);
async function sell(method = 'COUNTER_CASH', over = {}, key = 'r51-counter-1') {
  const { previewId } = await counter.preview(sale, basket({ paymentMethod: method }));
  return counter.checkout(sale, { previewId, acceptResponsibilityPolicy: true, ...POLICY, ...over }, key);
}
const statuses = async () => {
  const booking = await db.col('bookings').findOne(), visits = await db.col('visits').distinct('state'), spa = await db.col('groomingappointments').findOne();
  return { booking: booking.state, visits, spa: spa.status, spaPayment: spa.counterPaymentState };
};
const PAID = { booking: 'DISPATCH_PENDING', visits: ['SCHEDULED'], spa: 'BOOKED', spaPayment: 'PAID' };
const WAITING = { booking: 'AWAITING_PAYMENT', visits: ['SCHEDULED'], spa: 'BOOKED', spaPayment: 'AWAITING_PAYMENT' };
async function transfer(over = {}) {
  const intent = await db.col('paymentintents').findOne();
  return { eventId: 'su-kien-r51', receipt: { receivedAt: new Date(time).toISOString(), providerCode: '00', currency: 'VND', amountVnd: TOTAL, providerOrderCode: intent.providerReference, providerTransactionReference: 'FT-R51', providerPaymentLinkId: 'lien-ket-r51', ...over },
    decision: { type: 'APPLY', intentId: String(intent._id), expectedIntentVersion: intent.version } };
}

describe('COUNTER-BOOK-01 preview', () => {
  it('COUNTER-BOOK-01-UTCID01 basket with bath, pickup, and 3 home care visits shows exact breakdown totaling 489,200 VND', async () => {
    await expect(counter.preview(sale, basket())).resolves.toMatchObject({ subtotalVnd: 449200, tierDiscountVnd: 0, pickupFeeVnd: 40000, totalVnd: TOTAL, responsibilityPolicy: { versionId: 'booking-v1' } });
    await nothingSaved();
  });
  it('COUNTER-BOOK-01-UTCID02 pet sitter cannot preview counter booking', async () => {
    await expect(counter.preview({ ...sale, roles: ['PET_SITTER'] }, basket())).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
  });
  it('COUNTER-BOOK-01-UTCID03 rejects basket when address exceeds maximum pickup distance', async () => {
    quoteForCustomer.mockResolvedValue({ allowed: false, distanceKm: 12, maxKm: 10 });
    await expect(counter.preview(sale, basket())).rejects.toMatchObject({ status: 422, code: 'PICKUP_DISTANCE_EXCEEDED' });
    await nothingSaved();
  });
  it('COUNTER-BOOK-01-UTCID04 rejects preview when customer has unpaid grooming balance', async () => {
    await db.col('groomingappointments').insertOne({ customerId, status: 'NOT_PAID', handedBackAt: new Date(NOW - 1), pricing: { totalVnd: 100000 }, pets: [{ _id: oid(), petId, status: 'HANDED_BACK', priceVnd: 100000 }] });
    await expect(counter.preview(sale, basket())).rejects.toMatchObject({ status: 409, code: 'GROOMING_PAYMENT_OUTSTANDING' });
    expect(await count('bookings')).toBe(0);
  });
  it('COUNTER-BOOK-01-UTCID05 accepts shop slot exactly 2 hours ahead and rejects 1 hour ahead', async () => {
    await expect(counter.preview(sale, basket({ date: '2026-12-14', slot: '12:00' }))).resolves.toMatchObject({ totalVnd: TOTAL });
    await expect(counter.preview(sale, basket({ date: '2026-12-14', slot: '11:00' }))).rejects.toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });
  });
});
describe('COUNTER-BOOK-02 checkout', () => {
  it('COUNTER-BOOK-02-UTCID01 cash checkout creates grooming appointment and booking paid in full in one payment', async () => {
    await expect(sell()).resolves.toMatchObject({ status: 'PAID', paid: true, totalVnd: TOTAL, bookingAmountVnd: 349200, groomingAmountVnd: 140000 });
    expect(await statuses()).toEqual(PAID);
    expect(await db.col('payments').find().toArray()).toEqual([expect.objectContaining({ counterTotalVnd: TOTAL, groomingAmountVnd: 140000, state: 'VERIFIED' })]);
  });
  it('COUNTER-BOOK-02-UTCID02 VietQR checkout holds slot for 15 minutes with payOS QR awaiting payment', async () => {
    const result = await sell('COUNTER_VIETQR');
    expect(result).toMatchObject({ status: 'PENDING', paid: false, totalVnd: TOTAL, qrCode: '000201-ma-gia-lap', checkoutUrl: 'https://pay.payos.vn/web/r51' });
    expect(+new Date(result.expiresAt)).toBe(NOW + 15 * MINUTE);
    expect(await statuses()).toEqual(WAITING); expect(await count('payments')).toBe(0);
  });
  it('COUNTER-BOOK-02-UTCID03 aborts checkout without charging or saving if responsibility policy is not accepted', async () => {
    await expect(sell('COUNTER_CASH', { acceptResponsibilityPolicy: false })).rejects.toMatchObject({ status: 422, code: 'RESPONSIBILITY_POLICY_REQUIRED' });
    await nothingSaved();
  });
  it('COUNTER-BOOK-02-UTCID04 rolls back entire basket if any part fails to save', async () => {
    const { previewId } = await counter.preview(sale, basket());
    book.mockRejectedValue(Object.assign(new Error('synthetic full slot'), { status: 409, code: 'SLOT_FULL' }));
    await expect(counter.checkout(sale, { previewId, acceptResponsibilityPolicy: true, ...POLICY }, 'r51-counter-2')).rejects.toMatchObject({ code: 'SLOT_FULL' });
    await nothingSaved();
  });
  it('COUNTER-BOOK-02-UTCID05 duplicate checkout with same idempotency key saves and charges only once', async () => {
    const { previewId } = await counter.preview(sale, basket()), body = { previewId, acceptResponsibilityPolicy: true, ...POLICY };
    const first = await counter.checkout(sale, body, 'r51-counter-3');
    await expect(counter.checkout(sale, body, 'r51-counter-3')).resolves.toMatchObject({ receiptId: first.receiptId, status: 'PAID' });
    expect([await count('bookings'), await count('groomingappointments'), await count('payments')]).toEqual([1, 1, 1]);
  });
  it('COUNTER-BOOK-02-UTCID06 rejects checkout with QUOTE_CHANGED when price changes after preview', async () => {
    const { previewId } = await counter.preview(sale, basket());
    quoteForCustomer.mockResolvedValue({ allowed: true, feeVnd: 50000, policyVersion: 2 });
    await expect(counter.checkout(sale, { previewId, acceptResponsibilityPolicy: true, ...POLICY }, 'r51-counter-4')).rejects.toMatchObject({ status: 409, code: 'QUOTE_CHANGED' });
    await nothingSaved();
  });
});
describe('COUNTER-BOOK-03 cancel', () => {
  it('COUNTER-BOOK-03-UTCID01 switching to cash cancels payOS VietQR link and releases all held slots', async () => {
    const { receiptId } = await sell('COUNTER_VIETQR'); payos('PENDING');
    await expect(counter.cancel(sale, receiptId, { switchToCash: true })).resolves.toMatchObject({ status: 'CANCELLED' });
    expect(provider.cancelPaymentLink).toHaveBeenCalledTimes(1);
    expect(await statuses()).toEqual({ booking: 'CANCELLED', visits: ['CANCELLED'], spa: 'CANCELLED', spaPayment: 'CANCELLED' });
  });
  it('COUNTER-BOOK-03-UTCID02 allows switching to cash even when payOS times out during cancellation', async () => {
    const { receiptId } = await sell('COUNTER_VIETQR');
    provider.getPaymentLink.mockRejectedValue(Object.assign(new Error('synthetic timeout'), { status: 503, code: 'PAYOS_TIMEOUT' }));
    await expect(counter.cancel(sale, receiptId, { switchToCash: true })).resolves.toMatchObject({ status: 'CANCELLED', reconciliationRequired: true });
    await expect(sell('COUNTER_CASH', {}, 'r51-counter-cash')).resolves.toMatchObject({ status: 'PAID', totalVnd: TOTAL });
  });
  it('COUNTER-BOOK-03-UTCID03 blocks cancellation when customer has already paid via VietQR', async () => {
    const { receiptId } = await sell('COUNTER_VIETQR'); payos('PAID', TOTAL);
    await expect(counter.cancel(sale, receiptId)).rejects.toMatchObject({ status: 409, code: 'PAYMENT_RECONCILIATION_REQUIRED' });
    expect(await statuses()).toEqual(WAITING);
  });
});
describe('COUNTER-BOOK-04 recordPayment', () => {
  it('COUNTER-BOOK-04-UTCID01 full payOS payment marks both booking and grooming paid with one payment record', async () => {
    await sell('COUNTER_VIETQR');
    await expect(counter.recordPayment(await transfer())).resolves.toEqual({ status: 'APPLIED' });
    expect(await statuses()).toEqual(PAID);
    expect(await db.col('payments').find().toArray()).toEqual([expect.objectContaining({ state: 'VERIFIED', counterTotalVnd: TOTAL })]);
  });
  it('COUNTER-BOOK-04-UTCID02 duplicate payOS webhook returns DUPLICATE without recording second payment', async () => {
    await sell('COUNTER_VIETQR'); const event = await transfer(); await counter.recordPayment(event);
    await expect(counter.recordPayment(event)).resolves.toEqual({ status: 'DUPLICATE' });
    expect(await count('payments')).toBe(1);
  });
  it('COUNTER-BOOK-04-UTCID03 mismatched amount routes to reconciliation without confirming basket', async () => {
    await sell('COUNTER_VIETQR');
    await expect(counter.recordPayment(await transfer({ amountVnd: TOTAL - 1 }))).resolves.toMatchObject({ status: 'RECONCILIATION_REQUIRED' });
    expect(await statuses()).toEqual(WAITING);
  });
  it('COUNTER-BOOK-04-UTCID04 payment at 14m59s is still within 15-minute window', async () => {
    await sell('COUNTER_VIETQR'); time = NOW + 15 * MINUTE - 1000;
    await expect(counter.recordPayment(await transfer())).resolves.toEqual({ status: 'APPLIED' });
  });
});
describe('COUNTER-BOOK-05 expireBatch', () => {
  it('COUNTER-BOOK-05-UTCID01 past 15 minutes with payOS unpaid expires basket and cancels grooming for payment expiry', async () => {
    await sell('COUNTER_VIETQR'); time = NOW + 15 * MINUTE + 1000;
    await expect(counter.expireBatch()).resolves.toEqual({ expired: 1, deferred: 0, settled: 0 });
    expect(await statuses()).toEqual({ booking: 'PAYMENT_EXPIRED', visits: ['CANCELLED'], spa: 'CANCELLED', spaPayment: 'CANCELLED' });
    expect(await db.col('groomingappointments').findOne()).toMatchObject({ cancellation: { reason: 'Payment expired' }, pets: [{ status: 'CANCELLED_NO_CHARGE' }] });
  });
  it('COUNTER-BOOK-05-UTCID02 settles basket instead of expiring when payOS confirms paid', async () => {
    await sell('COUNTER_VIETQR'); time = NOW + 15 * MINUTE + 1000; payos('PAID', TOTAL);
    await expect(counter.expireBatch()).resolves.toEqual({ expired: 0, deferred: 0, settled: 1 });
    expect(await statuses()).toEqual(PAID); expect(await count('payments')).toBe(1);
  });
  it('COUNTER-BOOK-05-UTCID03 defers expiry and keeps basket awaiting payment when payOS is unreachable', async () => {
    await sell('COUNTER_VIETQR'); time = NOW + 15 * MINUTE + 1000; provider.getPaymentLink.mockRejectedValue(new Error('synthetic timeout'));
    await expect(counter.expireBatch()).resolves.toEqual({ expired: 0, deferred: 1, settled: 0 });
    expect(await statuses()).toEqual(WAITING);
  });
  it('COUNTER-BOOK-05-UTCID04 does not expire basket at 14m59s before deadline', async () => {
    await sell('COUNTER_VIETQR'); time = NOW + 15 * MINUTE - 1000;
    await expect(counter.expireBatch()).resolves.toEqual({ expired: 0, deferred: 0, settled: 0 });
    expect(await statuses()).toEqual(WAITING);
  });
});
describe('COUNTER-BOOK-06 settleLateWebhook', () => {
  it('COUNTER-BOOK-06-UTCID01 late paid webhook after 15 minutes settles waiting basket once', async () => {
    await sell('COUNTER_VIETQR'); time = NOW + 16 * MINUTE;
    await expect(counter.settleLateWebhook(await transfer())).resolves.toEqual({ status: 'APPLIED' });
    expect(await statuses()).toEqual(PAID); expect(await count('payments')).toBe(1);
  });
  it('COUNTER-BOOK-06-UTCID02 ignores late webhook with mismatched amount', async () => {
    await sell('COUNTER_VIETQR'); time = NOW + 16 * MINUTE;
    await expect(counter.settleLateWebhook(await transfer({ amountVnd: TOTAL - 1 }))).resolves.toBeNull();
    expect(await statuses()).toEqual(WAITING);
  });
  it('COUNTER-BOOK-06-UTCID03 treats exact 15-minute mark as late and 1 second before as not late', async () => {
    await sell('COUNTER_VIETQR'); time = NOW + 15 * MINUTE - 1000;
    await expect(counter.settleLateWebhook(await transfer())).resolves.toBeNull();
    time = NOW + 15 * MINUTE;
    await expect(counter.settleLateWebhook(await transfer())).resolves.toEqual({ status: 'APPLIED' });
  });
});
describe('COUNTER-CASH-01 recordTransfer', () => {
  const record = async (over = {}, eventId = 'su-kien-tre') => {
    const { receipt } = await transfer(over);
    return uow.run(async session => cash.recordTransfer(await db.col('paymentintents').findOne({}, { session }), eventId, receipt, new Date(time), session));
  };
  async function switched() {
    const { receiptId } = await sell('COUNTER_VIETQR');
    provider.getPaymentLink.mockRejectedValue(Object.assign(new Error('synthetic timeout'), { status: 503, code: 'PAYOS_TIMEOUT' }));
    await counter.cancel(sale, receiptId, { switchToCash: true });
  }
  const refunds = () => db.col('refunds').find().toArray();
  it('COUNTER-CASH-01-UTCID01 late VietQR after cash replacement records payment once and refunds full 489,200 VND', async () => {
    await switched(); await sell('COUNTER_CASH', {}, 'r51-counter-cash');
    await expect(record()).resolves.toEqual({ status: 'RECONCILIATION_REQUIRED', reason: 'COUNTER_CASH_REPLACED' });
    expect(await refunds()).toEqual([expect.objectContaining({ amountVnd: TOTAL, state: 'RECORDED', sourceType: 'PAYOS_LATE_PAYMENT' })]);
  });
  it('COUNTER-CASH-01-UTCID02 duplicate late transfer notification does not record or refund twice', async () => {
    await switched(); await sell('COUNTER_CASH', {}, 'r51-counter-cash'); await record();
    await expect(record({}, 'su-kien-tre-2')).resolves.toEqual({ status: 'DUPLICATE' });
    expect(await refunds()).toHaveLength(1); expect(await db.col('payments').countDocuments({ provider: 'PAYOS' })).toBe(1);
  });
  it('COUNTER-CASH-01-UTCID03 ignores transfer with payOS orderCode not matching basket', async () => {
    await switched();
    await expect(record({ providerOrderCode: '1' })).resolves.toBeNull();
    expect(await count('payments')).toBe(0);
  });
  it('COUNTER-CASH-01-UTCID04 late transfer at 15-minute expiry before cash collected records full refund', async () => {
    await switched(); time = NOW + 15 * MINUTE;
    await expect(record()).resolves.toMatchObject({ reason: 'COUNTER_CASH_EXPIRED' });
    expect(await refunds()).toEqual([expect.objectContaining({ amountVnd: TOTAL })]);
  });
});
