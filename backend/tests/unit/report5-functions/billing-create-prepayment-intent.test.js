// Một file chỉ gọi createPrepaymentIntent; xem giới hạn kiểm thử trong README.
import { test, expect, jest } from '@jest/globals';
import { createBillingService } from '../../../src/services/billing/billing.service.js';

const NOW = Date.parse('2026-11-12T03:00:00.000Z');
const HOUR = 3600000;
const OWNER = 'customer-srs-01';
const BOOKING = 'booking-srs-01';
function owned(record, query) {
  // Chỉ áp các điều kiện được truyền, không hard-code trả null cho ca khác chủ.
  return Object.entries(query).every(([key, value]) => {
    const field = key === 'actorId' ? 'ownerId' : key;
    return record[field] === value;
  });
}
function fixture() {
  const context = { ownerId: OWNER, bookingId: BOOKING, bookingState: 'CONFIRMED', version: 3,
    paymentTerms: { originalVisitCount: 1, paymentMode: 'POSTPAY', quoteVersion: 7,
      quoteSnapshotVersion: 'quote-srs-07', amountVnd: 300000, currency: 'VND', paymentState: 'UNPAID' } };
  const state = { context,
    eligibility: { state: 'READY', holdRefs: [], snapshotVersion: 'final-bill-srs-01',
      amountVnd: 300000, currency: 'VND', dueAt: new Date(NOW + 48 * HOUR) },
    intents: [], bills: [] };
  const bookings = {
    findOwnedPaymentContext: jest.fn(async query => owned(context, query) ? globalThis.structuredClone(context) : null),
    findOwnedVisitBillingContext: jest.fn(async query => owned(context, query) ? globalThis.structuredClone(context) : null),
  };
  const paymentIntents = { replayExistingIntent: jest.fn(async () => null),
    createOrReplayPending: jest.fn(async input => {
      const saved = { id: 'intent-srs-01', state: 'PENDING', ...globalThis.structuredClone(input) };
      state.intents.push(saved); return globalThis.structuredClone(saved);
    }) };
  const postpayEligibility = { resolve: jest.fn(async () => globalThis.structuredClone(state.eligibility)) };
  const bills = { replayExistingBill: jest.fn(async () => null), issueIfAbsent: jest.fn(async input => {
    const saved = { id: 'bill-srs-01', state: 'ISSUED', ...globalThis.structuredClone(input) };
    state.bills.push(saved); return globalThis.structuredClone(saved);
  }) };
  const createPrepaymentIntent = createBillingService({ bookings, paymentIntents, postpayEligibility, bills,
    clock: () => new Date(NOW) }).createPrepaymentIntent;
  const command = { actorId: OWNER, bookingId: BOOKING, expectedVersion: 3,
    idempotencyKey: 'srs-bill-command', quoteVersion: 7 };
  return { state, bookings, paymentIntents, postpayEligibility, bills, createPrepaymentIntent, command };
}

// R3 UC-25/49 and GBR-17/18: all online bookings are prepaid within 15 minutes.
function awaitingPayment(f, visits) {
  f.state.context.bookingState = 'AWAITING_PAYMENT';
  Object.assign(f.state.context.paymentTerms, {
    originalVisitCount: visits, paymentMode: 'PREPAY',
    paymentDeadlineAt: new Date(NOW + 15 * 60 * 1000)
  });
}
test('BILL-02-UTCID01 creates a 300000 VND pending intent for one visit', async () => {
  const f = fixture();
  awaitingPayment(f, 1);
  const actual = await f.createPrepaymentIntent(f.command);
  expect(actual).toMatchObject({ paymentMode: 'PREPAY', dispatchAllowed: false,
    intent: { state: 'PENDING', amountVnd: 300000, originalVisitCount: 1 } });
  expect(f.state.intents).toHaveLength(1);
  expect(f.state.bills).toEqual([]);
});
test('BILL-02-UTCID02 creates a single pending intent for two visits', async () => {
  const f = fixture();
  awaitingPayment(f, 2);
  expect(await f.createPrepaymentIntent(f.command)).toMatchObject({
    paymentMode: 'PREPAY', dispatchAllowed: false,
    intent: { state: 'PENDING', amountVnd: 300000, originalVisitCount: 2 } });
  expect(f.state.intents).toHaveLength(1);
  expect(f.state.bills).toEqual([]);
});
test('BILL-02-UTCID03 creates the pending intent within the 15-minute deadline', async () => {
  const f = fixture();
  awaitingPayment(f, 2);
  expect(await f.createPrepaymentIntent(f.command)).toMatchObject({
    paymentMode: 'PREPAY', dispatchAllowed: false,
    intent: { state: 'PENDING', amountVnd: 300000, expiresAt: new Date(NOW + 15 * 60 * 1000) } });
  expect(f.state.intents).toHaveLength(1);
  expect(f.state.bills).toEqual([]);
});

// SRS: I.4.4 — Customer chỉ thao tác booking/bill của mình; GBR-02; UC-49 actor.
test("BILL-02-UTCID04 [A] Customer khác không tạo được intent cho booking không thuộc mình", async () => {
  const f = fixture();
  f.command.actorId = 'customer-other';

  await expect(f.createPrepaymentIntent(f.command)).rejects.toMatchObject({ name: 'AppError', status: 404, code: 'RESOURCE_NOT_FOUND' });
  expect(f.bookings.findOwnedPaymentContext).toHaveBeenCalledWith({ actorId: 'customer-other', bookingId: BOOKING });
  expect(f.paymentIntents.createOrReplayPending).not.toHaveBeenCalled();
  expect(f.state.intents).toEqual([]);
});
