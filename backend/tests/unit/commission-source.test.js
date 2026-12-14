import { afterAll, beforeAll, beforeEach, expect, test } from '@jest/globals';
import { Types } from 'mongoose';
import { finalizeExceptionalBooking } from '../../src/services/employee-scheduling/booking-terminal.service.js';
import { createCommissionSources } from '../../src/services/payroll/commission-source.service.js';
import { calculateEmployeePayroll } from '../../src/services/payroll/payroll-calculation.service.js';
import { startMemoryMongo } from './r51-complete/support/memory-mongo.js';

const oid = () => new Types.ObjectId();
const bookingId = oid(), sitterId = oid(), doneId = oid(), otherId = oid();
const novemberEnd = new Date('2025-12-01T00:00:00+07:00');
const decemberEnd = new Date('2026-01-01T00:00:00+07:00');
const startAt = new Date('2025-11-18T09:00:00+07:00');
const actualEndedAt = new Date(+startAt + 3600000);
let db, sources;

beforeAll(async () => {
  db = await startMemoryMongo('synthetic_commission_sources');
  sources = createCommissionSources(db);
  await db.ready();
}, 60000);
afterAll(async () => db?.stop(), 30000);
beforeEach(async () => db.clear());

async function finishBooking(other, at = actualEndedAt) {
  await db.col('bookings').insertOne({ _id: bookingId, version: 0, visitIds: [doneId, otherId] });
  await db.col('visits').insertMany([
    { _id: doneId, bookingId, sitterId, version: 2, startAt, checkInAt: startAt, state: 'STAFF_CLOSED',
      closureVerification: { outcome: 'SERVICE_PERFORMED', actualEndedAt, at, byUserId: String(oid()) },
      snapshots: { employeeServiceNetVnd: 160000 } },
    { _id: otherId, bookingId, sitterId, ...other }
  ]);
  await db.col('refunds').insertOne({ bookingId, visitId: otherId, amountVnd: 160000, state: 'RECORDED', recordedAt: at });
  return finalizeExceptionalBooking({ ...db, bookingId, at });
}

test.each([
  { state: 'CANCELLED' },
  { state: 'STAFF_CLOSED', closureVerification: { outcome: 'NO_SERVICE' }, completionAttention: { code: 'VERIFIED' } }
])('recorded refund for $state leaves only the confirmed visit payable', async other => {
  await finishBooking(other);
  const { payable, held } = await sources.payable(String(sitterId), novemberEnd);
  expect(held).toHaveLength(0);
  expect(payable.map(row => row.visitId)).toEqual([doneId]);
  const result = calculateEmployeePayroll({
    contract: { employmentType: 'PART_TIME', salaryBasis: 'GROSS', monthlyBaseVnd: 3000000 },
    serviceNetVnd: payable[0].serviceNetVnd, scheduledMinutes: 4800, paidMinutes: 4800,
    employeeInsuranceVnd: 0, incomeTaxVnd: 0,
    kpi: { targetMinutes: 0, completedMinutes: 60, onTimeBps: 10000, reportBps: 10000, seriousViolationConfirmed: false }
  });
  expect(result.commissionVnd).toBe(8000);
  await sources.assertPayableCreditIds([payable[0]._id]);
});

test('a cancellation ending the booking in December cannot pay a November credit early', async () => {
  await finishBooking({ state: 'CANCELLED' }, novemberEnd);
  await db.col('refunds').updateOne({ bookingId }, { $set: { recordedAt: actualEndedAt } });
  expect((await sources.payable(String(sitterId), novemberEnd)).payable).toHaveLength(0);
  expect((await sources.payable(String(sitterId), decemberEnd)).payable).toHaveLength(1);
});

test('open complaint holds the booking and final resolution releases it in the closing month', async () => {
  await finishBooking({ state: 'CANCELLED' });
  await db.col('cases').insertOne({ bookingId, kind: 'COMPLAINT', complaintSchemaVersion: 2, state: 'OPEN' });
  expect((await sources.payable(String(sitterId), novemberEnd)).held).toHaveLength(1);
  await db.col('cases').updateOne({ bookingId }, { $set: { state: 'RESOLVED', finalAt: novemberEnd } });
  expect((await sources.payable(String(sitterId), novemberEnd)).held).toHaveLength(1);
  expect((await sources.payable(String(sitterId), decemberEnd)).payable).toHaveLength(1);
});

test('a pending refund holds commission until the month it is recorded', async () => {
  await finishBooking({ state: 'CANCELLED' });
  await db.col('refunds').updateOne({ bookingId }, { $set: { state: 'TRANSFER_PENDING' } });
  const { held } = await sources.payable(String(sitterId), novemberEnd);
  expect(held).toHaveLength(1);
  await expect(sources.assertPayableCreditIds([held[0]._id])).rejects.toMatchObject({ code: 'PAYROLL_COMMISSION_HELD' });
  await db.col('refunds').updateOne({ bookingId }, { $set: { state: 'RECORDED', recordedAt: novemberEnd } });
  expect((await sources.payable(String(sitterId), novemberEnd)).held).toHaveLength(1);
  expect((await sources.payable(String(sitterId), decemberEnd)).payable).toHaveLength(1);
});

test('an incident closed in December stays out of a late November statement', async () => {
  await finishBooking({ state: 'CANCELLED' });
  await db.col('cases').insertOne({ bookingId, kind: 'INCIDENT', state: 'OPEN', financialHold: true });
  expect((await sources.payable(String(sitterId), novemberEnd)).held).toHaveLength(1);
  await db.col('cases').updateOne({ bookingId }, { $set: {
    state: 'CLOSED', financialHold: false, closedAt: novemberEnd.toISOString()
  } });
  expect((await sources.payable(String(sitterId), novemberEnd)).held).toHaveLength(1);
  expect((await sources.payable(String(sitterId), decemberEnd)).payable).toHaveLength(1);
});
