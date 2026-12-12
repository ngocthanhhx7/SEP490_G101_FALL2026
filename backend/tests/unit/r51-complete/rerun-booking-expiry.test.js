import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Types } from 'mongoose';
import { startMemoryMongo } from './support/memory-mongo.js';
import { createBookingPaymentExpiryService } from '../../../src/services/booking-proposals/booking-payment-expiry.service.js';
import { provisionFinanceSources } from '../../../src/services/settlements/source-provisioning.js';

// R51 · Report 5.1 Round 2 of JOB-03 cases whose November test doubles no longer match the code.
// Expected results: Report 3 JOB-03, GBR-18, MSG67. payOS is a test double.
const NOW = Date.parse('2026-12-12T03:00:00Z'), MINUTE = 60000;
const oid = () => new Types.ObjectId();
let db, getPaymentLink, worker, bookingId, visitId;

beforeAll(async () => {
  db = await startMemoryMongo('synthetic_r51_rerun_expiry');
  await provisionFinanceSources(db.connection); await db.connection.db.createCollection('notifications');
  getPaymentLink = jest.fn();
  worker = createBookingPaymentExpiryService({ connection: db.connection, provider: { getPaymentLink }, clock: () => NOW });
  await db.ready();
}, 600000);
afterAll(async () => { await db?.stop(); }, 30000);
beforeEach(async () => { await db.clear(); getPaymentLink.mockReset(); });

// A booking created `elapsed` ms ago with a 15-minute payment deadline and one payOS attempt per status.
async function unpaid(elapsed, statuses = ['EXPIRED']) {
  bookingId = oid(); visitId = oid(); const deadline = new Date(NOW - elapsed + 15 * MINUTE), customerId = oid();
  await db.col('users').insertOne({ _id: customerId, displayName: 'Khách giả lập', roles: ['CUSTOMER'], state: 'ACTIVE' });
  await db.col('bookings').insertOne({ _id: bookingId, customerId, state: 'AWAITING_PAYMENT', paymentState: 'UNPAID', paymentMode: 'PREPAY', version: 0, financeGuardVersion: 0, visitIds: [visitId], paymentSnapshot: { amountVnd: 85000, currency: 'VND' }, paymentDeadlineAt: deadline });
  await db.col('visits').insertOne({ _id: visitId, bookingId, customerId, state: 'SCHEDULED', version: 0, startAt: new Date(NOW + 86400000), endAt: new Date(NOW + 90000000) });
  await db.col('paymentintents').insertMany(statuses.map((_, index) => ({ bookingId, provider: 'PAYOS', providerReference: String(900000 + index), amountVnd: 85000, currency: 'VND', state: 'PENDING', linkState: 'READY', linkRequestedAt: new Date(NOW), paymentLinkId: `lien-ket-${index}`, version: 0, expiresAt: deadline, createdAt: new Date(NOW - elapsed + index) })));
  getPaymentLink.mockImplementation(async code => ({ orderCode: code, amount: 85000, amountPaid: 0, providerStatus: statuses[code - 900000] }));
}
const states = async () => [(await db.col('bookings').findOne({ _id: bookingId })).state, (await db.col('visits').findOne({ _id: visitId })).state];
const notices = () => db.col('notifications').countDocuments({ 'metadata.bookingId': String(bookingId) });

describe('JOB-03 createBookingPaymentExpiryService.runBatch', () => {
  it('JOB-03-JEST-0004 all payment attempts ended unpaid: expires booking and notifies customer once', async () => {
    await unpaid(16 * MINUTE, ['EXPIRED', 'CANCELLED']);
    await expect(worker.runBatch()).resolves.toMatchObject({ expired: 1, deferred: 0 });
    expect(await states()).toEqual(['PAYMENT_EXPIRED', 'CANCELLED']);
    expect(await notices()).toBe(1);
  });
  it('JOB-03-SRS2243-RETRY notification write failure aborts transaction; next run expires booking', async () => {
    await unpaid(16 * MINUTE);
    const failWrites = on => db.connection.db.command({ collMod: 'notifications', validator: on ? { blocked: { $exists: true } } : {} });
    await failWrites(true);
    try { await expect(worker.runBatch()).resolves.toMatchObject({ expired: 0, deferred: 1 }); } finally { await failWrites(false); }
    expect(await states()).toEqual(['AWAITING_PAYMENT', 'SCHEDULED']);
    await expect(worker.runBatch()).resolves.toMatchObject({ expired: 1, deferred: 0 });
    await worker.runBatch();
    expect(await notices()).toBe(1);
  });
  it('JOB03-PREDEADLINE at 14m59s keeps slot reserved without querying payOS', async () => {
    await unpaid(15 * MINUTE - 1000);
    await expect(worker.runBatch()).resolves.toMatchObject({ checked: 0, expired: 0, deferred: 0 });
    expect(await states()).toEqual(['AWAITING_PAYMENT', 'SCHEDULED']);
    expect(getPaymentLink).not.toHaveBeenCalled();
  });
  it('JOB03-UNPAID at 15m01s with payOS confirming unpaid: expires booking and releases visit', async () => {
    await unpaid(15 * MINUTE + 1000);
    await expect(worker.runBatch()).resolves.toMatchObject({ checked: 1, expired: 1, deferred: 0 });
    expect(await states()).toEqual(['PAYMENT_EXPIRED', 'CANCELLED']);
  });
  it('JOB03-UNAVAILABLE payOS unreachable: defers expiry and keeps slot reserved', async () => {
    await unpaid(15 * MINUTE + 1000); getPaymentLink.mockRejectedValue(new Error('synthetic timeout'));
    await expect(worker.runBatch()).resolves.toMatchObject({ checked: 1, expired: 0, deferred: 1 });
    expect(await states()).toEqual(['AWAITING_PAYMENT', 'SCHEDULED']);
  });
});
