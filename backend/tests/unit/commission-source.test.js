import { afterAll, beforeAll, beforeEach, expect, test } from '@jest/globals';
import { Types } from 'mongoose';
import { finalizeExceptionalBooking } from '../../src/services/employee-scheduling/booking-terminal.service.js';
import { createCommissionSources } from '../../src/services/payroll/commission-source.service.js';
import { recordEmployeeServiceCompletion } from '../../src/services/payroll/completion-payroll-source.service.js';
import { createPayrollService } from '../../src/services/payroll/payroll.service.js';
import { employeePayrollPolicyResolver } from '../../src/constants/employee-payroll-policy.js';
import { calculateEmployeePayroll } from '../../src/services/payroll/payroll-calculation.service.js';
import { startMemoryMongo } from './r51-complete/support/memory-mongo.js';

const oid = () => new Types.ObjectId();
const bookingId = oid(), sitterId = oid(), doneId = oid(), otherId = oid();
const novemberEnd = new Date('2025-12-01T00:00:00+07:00');
const decemberEnd = new Date('2026-01-01T00:00:00+07:00');
const startAt = new Date('2025-11-18T09:00:00+07:00');
const actualEndedAt = new Date(+startAt + 3600000);
let db, sources, payroll, now;

beforeAll(async () => {
  db = await startMemoryMongo('synthetic_commission_sources');
  sources = createCommissionSources(db);
  payroll = createPayrollService({ connection: db.connection, policy: employeePayrollPolicyResolver, clock: () => now });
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

test('a November credit stays held until the second visit completes the booking on December 3', async () => {
  const admin = { userId: String(oid()), roles: ['ADMIN'], state: 'ACTIVE' };
  const employeeId = String(sitterId);
  const signedAt = new Date('2025-11-01T00:00:00+07:00');
  const firstEnd = new Date('2025-11-25T10:00:00+07:00');
  const secondEnd = new Date('2025-12-03T10:00:00+07:00');
  const first = { _id: doneId, bookingId, sitterId, state: 'COMPLETED', version: 1, completedAt: firstEnd,
    startAt: new Date(+firstEnd - 3600000), checkInAt: new Date(+firstEnd - 3600000), checkOutAt: firstEnd,
    snapshots: { employeeServiceNetVnd: 160000 } };
  const second = { _id: otherId, bookingId, sitterId, state: 'ASSIGNED', version: 0,
    startAt: new Date(+secondEnd - 3600000), endAt: secondEnd, snapshots: { employeeServiceNetVnd: 120000 } };
  await db.col('users').insertOne({ _id: sitterId, displayName: 'Test sitter', state: 'ACTIVE', roles: ['PET_SITTER'] });
  await payroll.models.EmploymentContract.create({ employeeId, version: 1, employmentType: 'PART_TIME', salaryBasis: 'GROSS',
    monthlyBaseVnd: 3000000, payCycle: 'MONTHLY', weeklyMinutes: 1200, signedAt, effectiveAt: signedAt,
    contractReference: 'test-contract', workplaceRegion: 1, workplaceReference: 'test-workplace', verifiedBy: admin.userId, recordedAt: signedAt });
  await db.col('bookings').insertOne({ _id: bookingId, state: 'IN_PROGRESS', visitIds: [doneId, otherId] });
  await db.col('visits').insertMany([first, second]);
  // Exercise payroll with an early credit, even though normal checkout writes both at booking completion.
  await recordEmployeeServiceCompletion({ connection: db.connection, visits: [first] });
  const prepare = (start, end) => payroll.prepareStatement(admin, {
    employeeId, periodStart: start.toISOString(), periodEnd: end.toISOString(), dueAt: end.toISOString(),
    scheduledMonthMinutes: 4800, paidPeriodMinutes: 4800, kpiTargetMinutes: 0, seriousViolationConfirmed: false,
    includeMonthlyBonus: false, overtimeVnd: 0, employeeInsuranceVnd: 0, incomeTaxVnd: 0, otherLawfulDeductionsVnd: 0,
    assessmentReference: 'test-assessment', deductionConsentReference: 'test-no-deductions', advanceRepayments: []
  }, 'statement-' + start.toISOString().slice(0, 10));

  now = novemberEnd;
  const november = await prepare(signedAt, novemberEnd);
  expect(november).toMatchObject({ heldCommissionCredits: 1, breakdown: { commissionVnd: 0 } });
  const [credit] = await db.col('payrollservicecredits').find({ bookingId }).toArray();
  expect(await db.col('payrollsourceclaims').findOne({ _id: 'credit:' + credit._id })).toBeNull();
  await expect(sources.assertPayableCreditIds([credit._id])).rejects.toMatchObject({ code: 'PAYROLL_COMMISSION_HELD' });

  const finished = await db.col('visits').findOneAndUpdate({ _id: otherId }, {
    $set: { state: 'COMPLETED', checkInAt: second.startAt, checkOutAt: secondEnd, completedAt: secondEnd }, $inc: { version: 1 }
  }, { returnDocument: 'after' });
  await db.col('bookings').updateOne({ _id: bookingId }, { $set: { state: 'COMPLETED', completedAt: secondEnd } });
  await recordEmployeeServiceCompletion({ connection: db.connection, visits: [first, finished] });
  expect((await sources.payable(employeeId, novemberEnd)).held).toHaveLength(1);
  now = decemberEnd;
  const december = await prepare(novemberEnd, decemberEnd);
  expect(december).toMatchObject({ heldCommissionCredits: 0, breakdown: { commissionVnd: 14000 } });
  const claim = await db.col('payrollsourceclaims').findOne({ _id: 'credit:' + credit._id });
  expect(String(claim.statementId)).toBe(december.id);
});
