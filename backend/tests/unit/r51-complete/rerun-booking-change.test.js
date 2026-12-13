import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Types } from 'mongoose';
import { startMemoryMongo } from './support/memory-mongo.js';
import { scheduleViolation } from '../../../src/services/booking-change/booking-change-policy.js';
import { createBookingChangeService } from '../../../src/services/booking-change/booking-change.service.js';
import { createEmployeeScheduleRepository } from '../../../src/services/employee-scheduling/employee-schedule.repository.js';
import { provisionEmployeeScheduling } from '../../../src/services/employee-scheduling/scheduling-storage.service.js';
import { provisionFinanceSources } from '../../../src/services/settlements/source-provisioning.js';

// R51 · Report 5.1 Round 2 of cases whose November test doubles no longer match the code
// (UC-84, UC-85, GBR-09/19/22). Same case codes, inputs and expected results as the workbook.
const NOW = Date.parse('2027-01-10T02:00:00Z'), HOUR = 3600000;
const oid = () => new Types.ObjectId(), later = hours => new Date(NOW + hours * HOUR);
const customer = { userId: String(oid()), roles: ['CUSTOMER'], state: 'ACTIVE' }, staff = { userId: String(oid()), roles: ['STAFF'], state: 'ACTIVE' };
const sitterId = oid(), customerId = new Types.ObjectId(customer.userId);
let db, repository, service, eligible, requeue, bookingId, visitId, petId;

beforeAll(async () => {
  db = await startMemoryMongo('synthetic_r51_rerun_change');
  await provisionFinanceSources(db.connection); await provisionEmployeeScheduling(db.connection);
  eligible = jest.fn(); requeue = jest.fn();
  repository = { ...createEmployeeScheduleRepository({ connection: db.connection, clock: () => NOW }), eligible, employeeGuard: async () => {} };
  service = createBookingChangeService({ connection: db.connection, repository, requeue, cursorSecret: 'synthetic-r51-change-cursor-secret', clock: () => NOW });
  await db.ready();
}, 600000);
afterAll(async () => { await db?.stop(); }, 30000);
beforeEach(async () => {
  await db.clear(); eligible.mockReset().mockResolvedValue(undefined); requeue.mockReset();
  bookingId = oid(); visitId = oid(); petId = oid();
  await db.col('users').insertMany([[customer.userId, 'CUSTOMER'], [staff.userId, 'STAFF'], [String(sitterId), 'PET_SITTER']].map(([id, role]) => ({ _id: new Types.ObjectId(id), displayName: 'Người dùng giả lập', roles: [role], state: 'ACTIVE' })));
  await db.col('pets').insertOne({ _id: petId, ownerId: customerId, state: 'ACTIVE', version: 0 });
  await db.col('bookings').insertOne({ _id: bookingId, customerId, state: 'ASSIGNED', carePlanState: 'APPROVED', paymentMode: 'PREPAY', paymentState: 'PAID', paymentSnapshot: { amountVnd: 100000, currency: 'VND' }, version: 0, financeGuardVersion: 0, visitIds: [visitId], bookingCode: 'PWC-0001' });
  await db.col('payments').insertOne({ bookingId, intentId: oid(), provider: 'PAYOS', providerEventId: 'e1', providerTransactionReference: 'GD-1', state: 'VERIFIED', receiptMoney: { amountVnd: 100000, currency: 'VND' }, verifiedAt: new Date(NOW), receivedAt: new Date(NOW), version: 0, storageContractVersion: 1 });
  await visit(visitId, 48);
});
const visit = (_id, hours) => db.col('visits').insertOne({ _id, bookingId, customerId, sitterId, state: 'ASSIGNED', startAt: later(hours), endAt: later(hours + 1), version: 0, checkInAt: null, petIds: [petId], snapshots: { baseVnd: 100000, surchargeVnd: 0 } });
const moveStart = hours => db.col('visits').updateOne({ _id: visitId }, { $set: { startAt: later(hours), endAt: later(hours + 1) } });
const saved = () => db.col('visits').findOne({ _id: visitId });
const submit = hours => service.submit(customer, String(bookingId), { scope: 'VISIT', visitId: String(visitId), startAt: later(hours).toISOString() }, 'r51-change-submit-01');
async function approve() {
  await submit(72);
  const change = await db.col('bookingchangerequests').findOne({ bookingId });
  return service.decide(staff, String(change._id), { action: 'APPROVE', expectedVersion: change.version }, 'r51-change-decide-01');
}

describe('BCH-01 options', () => {
  it('BCH-01-UTCID01 shows eligible visit for rescheduling while keeping original price', async () => {
    await expect(service.options(customer, String(bookingId))).resolves.toMatchObject({ canChangeBooking: true, visits: [{ id: String(visitId), canSelect: true, priceVnd: 100000 }] });
  });
  it('BCH-01-UTCID02 visit with exactly 24 hours remaining is still eligible to reschedule', async () => {
    await moveStart(24);
    await expect(service.options(customer, String(bookingId))).resolves.toMatchObject({ visits: [{ canSelect: true }] });
  });
});

describe('BCH-02 submit', () => {
  it('BCH-02-UTCID01 valid request is saved pending staff review without changing visit time', async () => {
    await expect(submit(72)).resolves.toMatchObject({ state: 'PENDING', messageCode: 'MSG53' });
    expect((await saved()).startAt).toEqual(later(48));
    expect(await db.col('bookingchangerequests').countDocuments()).toBe(1);
  });
  it('BCH-02-UTCID05 paid booking: moving visit to a later date within 30 days is saved pending approval', async () => {
    const second = oid(); await visit(second, 72); await db.col('bookings').updateOne({ _id: bookingId }, { $push: { visitIds: second } });
    await expect(submit(240)).resolves.toMatchObject({ state: 'PENDING' });
    expect((await saved()).startAt).toEqual(later(48));
  });
});

describe('BCH-05 decide', () => {
  it('BCH-05-UTCID02 staff approval updates time, keeps price, and retains available sitter', async () => {
    await expect(approve()).resolves.toMatchObject({ state: 'APPROVED' });
    expect(await saved()).toMatchObject({ startAt: later(72), sitterId, snapshots: { baseVnd: 100000 } });
    expect(requeue).not.toHaveBeenCalled();
  });
  it('BCH-05-UTCID05 sitter busy at new time: approval requeues visit to find another sitter', async () => {
    eligible.mockRejectedValue(Object.assign(new Error('busy'), { status: 409, code: 'SITTER_BUSY' }));
    await approve();
    expect((await saved()).sitterId).toBeNull();
    expect(requeue).toHaveBeenCalledWith(String(visitId), 1);
  });
});

describe('BCH-POL-09 scheduleViolation', () => {
  it('BCH-POL-09-UTCID05 span of exactly 30 days from first to last visit is allowed; over 30 days returns MSG20', () => {
    const slot = hours => ({ _id: String(hours), startAt: later(hours), endAt: later(hours + 1) });
    expect(scheduleViolation([slot(48), slot(48 + 30 * 24)])).toBeNull();
    expect(scheduleViolation([slot(48), slot(48 + 31 * 24)])).toMatchObject({ code: 'MSG20' });
  });
});
