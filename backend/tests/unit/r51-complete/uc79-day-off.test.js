import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Types } from 'mongoose';
import { startMemoryMongo } from './support/memory-mongo.js';
import { createEmployeeScheduleRepository } from '../../../src/services/employee-scheduling/employee-schedule.repository.js';
import { createDayOffRequestRepository } from '../../../src/services/employee-scheduling/day-off-request.repository.js';
import { createDayOffReviewService } from '../../../src/services/employee-scheduling/day-off-review.service.js';
import { provisionEmployeeScheduling } from '../../../src/services/employee-scheduling/scheduling-storage.service.js';
import { DEMO_WORK_AREAS } from '../../../src/constants/demo-work-areas.js';
import { payrollModels } from '../../../src/models/payroll.model.js';

// R51 · Report 5.1 · UC-79 Request Day Off. Expected results: Report 3 UC-79, GBR-21.
// The contract check has its own cases and is a test double here.
const NOW = Date.parse('2026-12-14T03:00:00Z'), HOUR = 3600000;
const oid = () => new Types.ObjectId();
const actor = role => ({ userId: String(oid()), state: 'ACTIVE', roles: [role] });
const staff = actor('STAFF'), sitter = actor('PET_SITTER'), sitterId = new Types.ObjectId(sitter.userId);
let db, days, review, requeue;

beforeAll(async () => {
  db = await startMemoryMongo('synthetic_r51_day_off');
  await provisionEmployeeScheduling(db.connection); payrollModels(db.connection);
  for (const name of ['notifications', 'visits', 'bookings', 'groomingappointments', 'sitterstatuses', 'users']) await db.connection.db.createCollection(name).catch(() => {});
  const base = createEmployeeScheduleRepository({ connection: db.connection, clock: () => NOW, coverageAreas: DEMO_WORK_AREAS });
  days = createDayOffRequestRepository({ repository: { ...base, employeeGuard: async () => {}, registrationContract: async () => ({ state: 'ACTIVE' }) }, clock: () => NOW });
  requeue = jest.fn(); review = createDayOffReviewService({ repository: days, connection: db.connection, requeue, clock: () => NOW });
  await db.ready();
}, 600000);
afterAll(async () => { await db?.stop(); }, 30000);
beforeEach(async () => {
  await db.clear(); requeue.mockReset();
  await db.col('users').insertMany([[staff, 'Nhân viên giả lập', 'STAFF'], [sitter, 'Người chăm sóc giả lập', 'PET_SITTER']].map(([who, displayName, role]) => ({ _id: new Types.ObjectId(who.userId), displayName, roles: [role], state: 'ACTIVE' })));
  await db.connection.models.EmployeeAvailability.collection.insertOne({ _id: sitter.userId, state: 'ACTIVE', version: 3, areas: [], workingWindows: [], dayOffDates: [] });
});
async function request(over = {}) {
  const [row] = await days.requests.create([{ sitterId: sitter.userId, requestedBy: sitter.userId, startDate: '2026-12-16', endDate: '2026-12-16', reason: 'Việc gia đình', state: 'PENDING', sentAt: new Date(NOW), version: 0, ...over }]);
  return String(row._id);
}
async function assigned(startAt = new Date('2026-12-16T02:00:00Z'), over = {}) {
  const _id = oid(), bookingId = oid();
  await db.col('bookings').insertOne({ _id: bookingId, customerId: oid(), state: 'ASSIGNED', version: 0, financeGuardVersion: 0 });
  await db.col('visits').insertOne({ _id, bookingId, sitterId, state: 'ASSIGNED', version: 1, startAt, endAt: new Date(+startAt + HOUR), checkInAt: null, snapshots: { serviceName: 'Chăm sóc tại nhà' }, ...over });
  return _id;
}
const decide = async (requestId, action, over = {}, key = 'r51-day-off-1', who = staff) => {
  const view = await review.detail(staff, requestId);
  return review.decide(who, requestId, action, { expectedVersion: view.version, expectedAvailabilityVersion: 3, ...(action === 'APPROVED' ? { expectedImpactVersion: view.impactVersion } : {}), ...over }, key);
};

describe('DAYOFF-REV-01 decide', () => {
  it('DAYOFF-REV-01-UTCID01 approval records day off, unassigns affected visit, and requeues with handover required', async () => {
    const visitId = await assigned();
    await expect(decide(await request(), 'APPROVED')).resolves.toMatchObject({ state: 'APPROVED', requeuedVisitCount: 1, affectedVisitCount: 1 });
    expect(await db.col('visits').findOne()).toMatchObject({ state: 'SCHEDULED', sitterId: null, handoverRequired: true });
    expect((await days.availability.findById(sitter.userId).lean()).dayOffDates).toEqual(['2026-12-16']);
    expect(requeue).toHaveBeenCalledWith(String(visitId), 2);
  });
  it('DAYOFF-REV-01-UTCID02 rejection requires staff note and leaves schedule unchanged', async () => {
    const id = await request(); await assigned();
    await expect(decide(id, 'REJECTED', { staffNote: '  ' })).rejects.toMatchObject({ status: 422 });
    await expect(decide(id, 'REJECTED', { staffNote: 'Thiếu người' })).resolves.toMatchObject({ state: 'REJECTED', staffNote: 'Thiếu người' });
    expect(await db.col('visits').findOne()).toMatchObject({ state: 'ASSIGNED', version: 1 });
  });
  it('DAYOFF-REV-01-UTCID03 allows approving when affected visit starts in >= 12 hours and blocks under 12 hours', async () => {
    await assigned(new Date(NOW + 12 * HOUR));
    await expect(decide(await request({ startDate: '2026-12-14', endDate: '2026-12-14' }), 'APPROVED')).resolves.toMatchObject({ state: 'APPROVED' });
    await assigned(new Date(NOW + 12 * HOUR - 1)); await days.availability.updateOne({}, { $set: { version: 3, dayOffDates: [] } });
    await expect(decide(await request({ startDate: '2026-12-14', endDate: '2026-12-14' }), 'APPROVED', {}, 'r51-day-off-2')).rejects.toMatchObject({ status: 409, code: 'WITHDRAWAL_REQUIRED' });
  });
  it('DAYOFF-REV-01-UTCID04 rejects re-deciding an already decided request', async () => {
    const id = await request({ state: 'REJECTED' });
    await expect(decide(id, 'APPROVED')).rejects.toMatchObject({ status: 409, code: 'INVALID_STATE' });
  });
  it('DAYOFF-REV-01-UTCID05 sitter cannot approve own day-off request', async () => {
    await expect(decide(await request(), 'APPROVED', {}, 'r51-day-off-1', sitter)).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
  });
});
describe('DAYOFF-REV-02 detail', () => {
  it('DAYOFF-REV-02-UTCID01 shows requester details and affected visits', async () => {
    const visitId = await assigned();
    await expect(review.detail(staff, await request())).resolves.toMatchObject({ sitterName: 'Người chăm sóc giả lập', state: 'PENDING', visits: [{ id: String(visitId), serviceName: 'Chăm sóc tại nhà', checkedIn: false }], withdrawalRequired: false });
  });
  it('DAYOFF-REV-02-UTCID02 rejects sitter access or non-existent request ID', async () => {
    await expect(review.detail(sitter, await request())).rejects.toMatchObject({ status: 403 });
    await expect(review.detail(staff, String(oid()))).rejects.toMatchObject({ status: 404 });
  });
  it('DAYOFF-REV-02-UTCID03 flags withdrawalRequired when checked-in grooming appointment is affected', async () => {
    await db.col('groomingappointments').insertOne({ code: 'GRM-R51', status: 'CHECKED_IN', version: 0, slot: { startAt: new Date('2026-12-16T03:00:00Z'), endAt: new Date('2026-12-16T04:00:00Z') }, pets: [{ _id: oid(), status: 'CHECKED_IN', assignedSitterId: sitterId, petSnapshot: { name: 'Cún Vàng' } }] });
    await expect(review.detail(staff, await request())).resolves.toMatchObject({ withdrawalRequired: true, grooming: [{ checkedIn: true, affectedPets: [{ name: 'Cún Vàng' }] }] });
  });
});
describe('DAYOFF-REV-03 list', () => {
  it('DAYOFF-REV-03-UTCID01 sorts requests by earliest startDate and returns status counts', async () => {
    await request({ startDate: '2026-12-20', endDate: '2026-12-20' }); await request(); await request({ state: 'APPROVED', startDate: '2026-12-25', endDate: '2026-12-25' });
    const result = await review.list(staff);
    expect(result.items.map(row => row.startDate)).toEqual(['2026-12-16', '2026-12-20']);
    expect(result.counts).toEqual({ PENDING: 2, APPROVED: 1, REJECTED: 0, WITHDRAWN: 0 });
  });
  it('DAYOFF-REV-03-UTCID02 rejects invalid status filter or non-staff caller', async () => {
    await expect(review.list(staff, 'LA')).rejects.toMatchObject({ status: 422 });
    await expect(review.list(sitter)).rejects.toMatchObject({ status: 403 });
  });
  it('DAYOFF-REV-03-UTCID03 returns empty list and zero counts when no requests exist', async () => {
    await expect(review.list(staff)).resolves.toEqual({ items: [], counts: { PENDING: 0, APPROVED: 0, REJECTED: 0, WITHDRAWN: 0 }, limited: false });
  });
});
describe('DAYOFF-REV-04 notification', () => {
  const send = async type => { const row = await days.requests.findById(await request()).lean(); await db.connection.transaction(session => review.notification(type, row, staff.userId, session)); return row; };
  const roles = async () => (await db.col('notifications').find().toArray()).map(row => row.role).sort();
  it('DAYOFF-REV-04-UTCID01 approved request notifies both pet sitter and staff', async () => {
    await send('DayOffApproved'); expect(await roles()).toEqual(['PET_SITTER', 'STAFF']);
  });
  it('DAYOFF-REV-04-UTCID02 rejected request notifies only pet sitter', async () => {
    await send('DayOffRejected'); expect(await roles()).toEqual(['PET_SITTER']);
  });
  it('DAYOFF-REV-04-UTCID03 resending notification for same decision does not create duplicate', async () => {
    const row = await send('DayOffRejected'); await db.connection.transaction(session => review.notification('DayOffRejected', row, staff.userId, session));
    expect(await roles()).toEqual(['PET_SITTER']);
  });
});
describe('DAYOFF-REQ-01 preview', () => {
  it('DAYOFF-REQ-01-UTCID01 previews visits impacted within selected date range', async () => {
    await assigned(); await assigned(new Date('2026-12-17T02:00:00Z'));
    const result = await days.preview(sitter, '2026-12-16', '2026-12-16');
    expect(result).toMatchObject({ visits: [{ serviceName: 'Chăm sóc tại nhà' }], withdrawalRequired: false });
  });
  it('DAYOFF-REQ-01-UTCID02 rejects past date or endDate earlier than startDate', async () => {
    for (const range of [['2026-12-13', '2026-12-13'], ['2026-12-17', '2026-12-16']]) await expect(days.preview(sitter, ...range)).rejects.toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });
  });
  it('DAYOFF-REQ-01-UTCID03 visit starting in exactly 12 hours needs no withdrawal; under 12 hours requires withdrawal', async () => {
    await assigned(new Date(NOW + 12 * HOUR));
    await expect(days.preview(sitter, '2026-12-14', '2026-12-14')).resolves.toMatchObject({ withdrawalRequired: false });
    await assigned(new Date(NOW + 12 * HOUR - 1));
    await expect(days.preview(sitter, '2026-12-14', '2026-12-14')).resolves.toMatchObject({ withdrawalRequired: true });
  });
});
