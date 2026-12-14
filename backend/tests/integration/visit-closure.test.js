import { beforeAll, afterAll, beforeEach, describe, test, expect } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import { createVisitClosureService } from '../../src/services/employee-scheduling/visit-closure.service.js';
import { provisionEmployeeScheduling } from '../../src/services/employee-scheduling/scheduling-storage.service.js';
import { employeeSchedulingModels } from '../../src/models/employee-scheduling.model.js';
import { createUnitOfWork } from '../../src/services/unit-of-work.service.js';
import { visitCompletion } from '../../src/services/complaints/complaint-lifecycle.js';
import { payrollModels } from '../../src/models/payroll.model.js';
import { createPayrollService } from '../../src/services/payroll/payroll.service.js';
import { employeePayrollPolicyResolver } from '../../src/constants/employee-payroll-policy.js';
import { createCommissionSources } from '../../src/services/payroll/commission-source.service.js';

const oid = () => new mongoose.Types.ObjectId();
const END = Date.parse('2026-11-04T06:30:00Z');
const HOUR = 3600000;
let replica, connection, service, now;
const col = name => connection.db.collection(name);
const person = role => ({ _id: oid(), state: 'ACTIVE', roles: [role], displayName: role, authEpoch: 0 });
const actorOf = user => ({ userId: String(user._id), state: 'ACTIVE', roles: user.roles, authEpoch: 0 });
const staff = person('STAFF'), admin = person('ADMIN'), customerUser = person('CUSTOMER'), sitterUser = person('PET_SITTER');
const key = value => `synthetic-closure-${String(value).replace(/[^A-Za-z0-9]+/g, "-")}`;
let counter = 0;

async function seedVisit({ photo = true, state = 'IN_PROGRESS', checkedOut = false, endAt = END, checkIn = true, code = true, checklist, checklistItems } = {}) {
  const visitId = oid(), bookingId = oid(), mediaId = (++counter).toString(16).padStart(64, 'a');
  await col('bookings').insertOne({ _id: bookingId, customerId: customerUser._id, version: 0, state: 'IN_PROGRESS', ...(code ? { bookingCode: 'BK-0033' } : {}), visitIds: [visitId] });
  await col('visits').insertOne({ _id: visitId, bookingId, customerId: customerUser._id, sitterId: sitterUser._id, state, version: 4,
    areaCode: 'DISTRICT_CAU_GIAY', startAt: new Date(endAt - 30 * 60000), endAt: new Date(endAt),
    ...(checkIn ? { checkInAt: new Date(endAt - 28 * 60000) } : {}), ...(checkedOut ? { checkOutAt: new Date(endAt) } : {}),
    ...(checklist ? { checklist } : {}),
    evidenceRefs: photo ? [{ kind: 'CHECK_IN', mediaId }] : [], snapshots: { serviceName: 'Dắt chó đi dạo', employeeServiceNetVnd: 100000, ...(checklistItems ? { checklistItems } : {}) } });
  if (photo) await col('privateimages').insertOne({ _id: mediaId, state: 'READY', careKind: 'CHECK_IN', ownerId: sitterUser._id, careVisitId: String(visitId) });
  return String(visitId);
}

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_visit_closure' }).asPromise();
  await provisionEmployeeScheduling(connection);
  for (const model of Object.values(payrollModels(connection))) { await model.createCollection(); await model.createIndexes(); }
  await col('users').insertMany([staff, admin, customerUser, sitterUser]);
  const repository = { models: employeeSchedulingModels(connection), col, uow: createUnitOfWork(connection) };
  service = createVisitClosureService({ repository, clock: () => now });
}, 600000);
afterAll(async () => { await connection?.close(); await replica?.stop(); }, 30000);
beforeEach(() => { now = END + 2 * HOUR + 10 * 60000; });

describe('closing a visit that was not checked out (GBR-24)', () => {
  test('a visit with a check-in photo becomes STAFF_CLOSED with who, when, why and the photo flag', async () => {
    const visitId = await seedVisit();
    const result = await service.close(actorOf(staff), visitId, { expectedVersion: 4, reason: '  Người chăm sóc quên check-out, đã gọi xác nhận lúc 08:40.  ' }, key('main'));
    expect(result).toMatchObject({ visitId, state: 'STAFF_CLOSED', version: 5, hasCheckInPhoto: true });
    const saved = await col('visits').findOne({ _id: new mongoose.Types.ObjectId(visitId) });
    expect(saved).toMatchObject({ state: 'STAFF_CLOSED', version: 5, hasCheckInPhoto: true,
      closure: { byUserId: String(staff._id), reason: 'Người chăm sóc quên check-out, đã gọi xác nhận lúc 08:40.', hasCheckInPhoto: true } });
    expect(saved.closedAt.getTime()).toBe(now);
    expect(saved.closure.at.getTime()).toBe(now);
    expect(saved.checkOutAt).toBeUndefined();
    expect(await connection.collection('employeescheduleevents').findOne({ type: 'VisitStaffClosed', visitId }))
      .toMatchObject({ actorId: String(staff._id), sitterId: String(sitterUser._id) });
  });

  test('closure keeps complaints available and finishes the parent operationally without pretending service is financially verified', async () => {
    const visitId = await seedVisit();
    await service.close(actorOf(admin), visitId, { expectedVersion: 4, reason: 'Đã gọi người chăm sóc.' }, key('complaint'));
    const saved = await col('visits').findOne({ _id: new mongoose.Types.ObjectId(visitId) });
    const completion = visitCompletion(saved);
    expect(completion.done).toBe(true);
    expect(new Date(completion.at).getTime()).toBe(now);
    expect(await col('bookings').findOne({ _id: saved.bookingId })).toMatchObject({ state: 'CLOSED', completionReviewState: 'PENDING' });
    expect(await col('payrollservicecredits').countDocuments({ bookingId: saved.bookingId })).toBe(0);
  });

  test.each([
    ['missing', undefined], ['empty', ''], ['blank', '   '], ['not a string', 7], ['over 1000 characters', 'a'.repeat(1001)]
  ])('rejects a %s reason with VALIDATION_FAILED and no change', async (_name, reason) => {
    const visitId = await seedVisit();
    await expect(service.close(actorOf(staff), visitId, { expectedVersion: 4, ...(reason === undefined ? {} : { reason }) }, key(`reason-${_name}`)))
      .rejects.toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });
    expect((await col('visits').findOne({ _id: new mongoose.Types.ObjectId(visitId) })).state).toBe('IN_PROGRESS');
  });

  test('is allowed exactly 2 hours after the end and refused one millisecond earlier', async () => {
    const visitId = await seedVisit();
    now = END + 2 * HOUR - 1;
    await expect(service.close(actorOf(staff), visitId, { expectedVersion: 4, reason: 'Sớm' }, key('early')))
      .rejects.toMatchObject({ status: 409, code: 'CLOSE_NOT_ALLOWED_YET' });
    await expect(service.details(actorOf(staff), visitId)).rejects.toMatchObject({ status: 409, code: 'INVALID_STATE' });
    now = END + 2 * HOUR;
    const walkId = 'dog-walk:' + visitId;
    await col('employeevisittravels').insertOne({ _id: walkId, coordinates: [105.85, 21.01] });
    await expect(service.close(actorOf(staff), visitId, { expectedVersion: 4, reason: 'Đúng mốc' }, key('boundary')))
      .resolves.toMatchObject({ state: 'STAFF_CLOSED' });
    expect(await col('employeevisittravels').findOne({ _id: walkId })).toBeNull();
  });

  test.each([
    ['checked out', { checkedOut: true, state: 'COMPLETED' }],
    ['cancelled', { state: 'CANCELLED', checkIn: false }],
    ['already closed', { state: 'STAFF_CLOSED' }],
    ['not checked in', { state: 'ASSIGNED', checkIn: false }]
  ])('refuses a visit that is %s with 409 INVALID_STATE', async (name, options) => {
    const visitId = await seedVisit(options);
    await expect(service.close(actorOf(staff), visitId, { expectedVersion: 4, reason: 'Không hợp lệ' }, key(`state-${name}`)))
      .rejects.toMatchObject({ status: 409, code: 'INVALID_STATE' });
    expect((await col('visits').findOne({ _id: new mongoose.Types.ObjectId(visitId) })).version).toBe(4);
  });

  test('refuses a stale version and an unknown visit', async () => {
    const visitId = await seedVisit();
    await expect(service.close(actorOf(staff), visitId, { expectedVersion: 3, reason: 'Cũ' }, key('stale')))
      .rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
    await expect(service.close(actorOf(staff), String(oid()), { expectedVersion: 0, reason: 'Không có' }, key('unknown')))
      .rejects.toMatchObject({ status: 404 });
  });

  test('missing check-in photo still requires factual review, without inventing cancellation, zero charges or zero wages', async () => {
    const visitId = await seedVisit({ photo: false });
    const result = await service.close(actorOf(staff), visitId, { expectedVersion: 4, reason: '  Không ảnh, đã gọi người chăm sóc.  ' }, key('nophoto'));
    expect(result).toMatchObject({ visitId, state: 'STAFF_CLOSED', version: 5, hasCheckInPhoto: false, reviewState: 'PENDING' });
    expect(result.chargeAmount).toBeUndefined();
    const saved = await col('visits').findOne({ _id: new mongoose.Types.ObjectId(visitId) });
    expect(saved).toMatchObject({ state: 'STAFF_CLOSED', version: 5,
      closure: { byUserId: String(staff._id), reason: 'Không ảnh, đã gọi người chăm sóc.', hasCheckInPhoto: false } });
    expect(saved.cancellation).toBeUndefined();
    expect(saved.closedAt.getTime()).toBe(now);
    expect(saved.checkOutAt).toBeUndefined();
    expect(await col('employeescheduleevents').findOne({ type: 'VisitStaffClosed', visitId }))
      .toMatchObject({ actorId: String(staff._id), detail: { outcome: 'STAFF_CLOSED', hasCheckInPhoto: false, version: 5 } });
    expect((await col('bookings').findOne({ _id: saved.bookingId })).state).toBe('CLOSED');
  });

  test('unverified closure without a photo creates no payable credit', async () => {
    const visitId = await seedVisit({ photo: false });
    await service.close(actorOf(admin), visitId, { expectedVersion: 4, reason: 'Không ảnh' }, key('nophoto-consumers'));
    const saved = await col('visits').findOne({ _id: new mongoose.Types.ObjectId(visitId) });
    const completion = visitCompletion(saved);
    expect(completion.done).toBe(false);
    expect(new Date(completion.at).getTime()).toBe(now);
    expect(await col('payrollservicecredits').countDocuments({ bookingId: saved.bookingId })).toBe(0);
  });

  test('an image owned by someone else or bound to another visit does not count as the check-in photo', async () => {
    const visitId = await seedVisit();
    await col('privateimages').updateMany({ careVisitId: visitId }, { $set: { ownerId: oid() } });
    await expect(service.close(actorOf(staff), visitId, { expectedVersion: 4, reason: 'Ảnh của người khác' }, key('foreign-photo')))
      .resolves.toMatchObject({ state: 'STAFF_CLOSED', hasCheckInPhoto: false, reviewState: 'PENDING' });
  });

  test('two staff closing at the same time: exactly one succeeds', async () => {
    const visitId = await seedVisit();
    const attempts = await Promise.allSettled([
      service.close(actorOf(staff), visitId, { expectedVersion: 4, reason: 'Staff một' }, key('race-a')),
      service.close(actorOf(admin), visitId, { expectedVersion: 4, reason: 'Admin' }, key('race-b'))
    ]);
    expect(attempts.filter(item => item.status === 'fulfilled')).toHaveLength(1);
    const loser = attempts.find(item => item.status === 'rejected');
    expect(loser.reason).toMatchObject({ status: 409 });
    expect((await col('visits').findOne({ _id: new mongoose.Types.ObjectId(visitId) })).version).toBe(5);
    expect(await col('employeescheduleevents').countDocuments({ type: 'VisitStaffClosed', visitId })).toBe(1);
  });

  test('the same Idempotency-Key replays the same result and a changed body is a conflict', async () => {
    const visitId = await seedVisit();
    const body = { expectedVersion: 4, reason: 'Gửi lặp' };
    const first = await service.close(actorOf(staff), visitId, body, key('replay'));
    now += 5 * 60000;
    await expect(service.close(actorOf(staff), visitId, body, key('replay'))).resolves.toEqual(first);
    await expect(service.close(actorOf(staff), visitId, { ...body, reason: 'Khác' }, key('replay')))
      .rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_CONFLICT' });
    expect(await col('employeescheduleevents').countDocuments({ type: 'VisitStaffClosed', visitId })).toBe(1);
  });

  test('requires a valid Idempotency-Key', async () => {
    const visitId = await seedVisit();
    await expect(service.close(actorOf(staff), visitId, { expectedVersion: 4, reason: 'Thiếu khoá' }, undefined))
      .rejects.toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });
  });

  test.each([['customer', customerUser], ['pet sitter', sitterUser]])('a %s cannot close or list', async (_name, user) => {
    const visitId = await seedVisit();
    await expect(service.close(actorOf(user), visitId, { expectedVersion: 4, reason: 'Không đủ quyền' }, key(`role-${_name}`)))
      .rejects.toMatchObject({ status: 403 });
    await expect(service.needsAction(actorOf(user))).rejects.toMatchObject({ status: 403 });
    await expect(service.details(actorOf(user), visitId)).rejects.toMatchObject({ status: 403 });
  });

  test('a suspended staff account cannot close', async () => {
    const visitId = await seedVisit();
    const suspended = person('STAFF');
    await col('users').insertOne({ ...suspended, state: 'SUSPENDED' });
    await expect(service.close(actorOf(suspended), visitId, { expectedVersion: 4, reason: 'Bị khoá' }, key('suspended')))
      .rejects.toMatchObject({ status: 403 });
  });
});

describe('Admin factual verification and payroll integration', () => {
  const body = extra => ({ expectedVersion: 5, reason: 'Đối chiếu khách và báo cáo', outcome: 'SERVICE_PERFORMED',
    evidenceReference: 'synthetic-review-record-001', actualEndedAt: new Date(END + 5 * 60000).toISOString(), reportsComplete: false, ...extra });
  async function closed() {
    const visitId = await seedVisit({ photo: false });
    await service.close(actorOf(staff), visitId, { expectedVersion: 4, reason: 'Chờ đối chiếu' }, key(`verify-close-${visitId}`));
    return visitId;
  }
  test('November reissue holds both credits until the December 2 Admin verification of a November 29 closure', async () => {
    const payroll = createPayrollService({ connection, policy: employeePayrollPolicyResolver, clock: () => now });
    const actor = actorOf(admin);
    const november = '2025-11-01T00:00:00+07:00', december = '2025-12-01T00:00:00+07:00', january = '2026-01-01T00:00:00+07:00';
    const signedAt = new Date(november);
    await payroll.models.EmploymentContract.create({ employeeId: sitterUser._id, version: 1, employmentType: 'PART_TIME',
      salaryBasis: 'GROSS', monthlyBaseVnd: 3000000, payCycle: 'MONTHLY', weeklyMinutes: 1200, signedAt, effectiveAt: signedAt,
      contractReference: 'synthetic-contract', workplaceRegion: 1, workplaceReference: 'synthetic-workplace',
      verifiedBy: actor.userId, recordedAt: signedAt });
    const prepare = (periodStart, periodEnd, operation) => payroll.prepareStatement(actor, {
      employeeId: String(sitterUser._id), periodStart, periodEnd, dueAt: periodEnd,
      scheduledMonthMinutes: 4800, paidPeriodMinutes: 4800, kpiTargetMinutes: 0, seriousViolationConfirmed: false,
      includeMonthlyBonus: false, overtimeVnd: 0, employeeInsuranceVnd: 0, incomeTaxVnd: 0, otherLawfulDeductionsVnd: 0,
      assessmentReference: 'synthetic-assessment', deductionConsentReference: 'synthetic-no-deductions', advanceRepayments: []
    }, key(operation));

    const endAt = Date.parse('2025-11-29T10:00:00+07:00');
    const visitId = await seedVisit({ endAt });
    const last = await col('visits').findOneAndUpdate({ _id: new mongoose.Types.ObjectId(visitId) },
      { $set: { 'snapshots.employeeServiceNetVnd': 120000 } }, { returnDocument: 'after' });
    const bookingId = last.bookingId, firstId = oid();
    const startAt = new Date('2025-11-25T09:00:00+07:00'), completedAt = new Date(+startAt + HOUR);
    await col('visits').insertOne({ _id: firstId, bookingId, sitterId: sitterUser._id, customerId: customerUser._id,
      state: 'COMPLETED', version: 1, startAt, checkInAt: startAt, checkOutAt: completedAt, completedAt,
      snapshots: { employeeServiceNetVnd: 160000 } });
    await col('bookings').updateOne({ _id: bookingId }, { $set: { visitIds: [firstId, last._id] } });
    now = endAt + 3 * HOUR;
    const closedAt = new Date(now);
    await service.close(actorOf(staff), visitId, { expectedVersion: 4, reason: 'Missing check-out' }, key('nov-close'));
    expect(await col('bookings').findOne({ _id: bookingId })).toMatchObject({ closedAt, completionReviewState: 'PENDING' });

    now = Date.parse(december);
    const original = await prepare(november, december, 'nov-original');
    expect(original.breakdown.commissionVnd).toBe(0);
    now = Date.parse('2025-12-02T09:00:00+07:00');
    await service.verify(actor, visitId, body({ actualEndedAt: new Date(endAt).toISOString() }), key('dec-verify'));
    expect(await col('bookings').findOne({ _id: bookingId })).toMatchObject({ closedAt, completionReviewState: 'VERIFIED' });
    expect(await col('visits').findOne({ _id: last._id })).toMatchObject({ closureVerification: { at: new Date(now) } });
    const credits = await col('payrollservicecredits').find({ bookingId }).toArray();
    expect(credits).toHaveLength(2);
    const claims = { _id: { $in: credits.map(credit => 'credit:' + credit._id) } };

    now = Date.parse('2025-12-03T09:00:00+07:00');
    await payroll.decideStatement(actor, original.id, { action: 'REJECT', expectedVersion: 0, reason: 'Reissue after review' }, key('reject-nov'));
    const reissued = await prepare(november, december, 'nov-reissue');
    expect(reissued).toMatchObject({ heldCommissionCredits: 2, breakdown: { commissionVnd: 0 } });
    expect(await col('payrollsourceclaims').countDocuments(claims)).toBe(0);

    now = Date.parse(january);
    const released = await prepare(december, january, 'dec-release');
    expect(released).toMatchObject({ heldCommissionCredits: 0, breakdown: { commissionVnd: 14000 } });
    expect(await prepare(december, january, 'dec-release')).toEqual(released);
    expect(await col('payrollsourceclaims').countDocuments({ ...claims, statementId: new mongoose.Types.ObjectId(released.id) })).toBe(2);
    expect((await createCommissionSources({ connection }).payable(String(sitterUser._id), new Date(january))).payable).toHaveLength(0);
  });

  test('only Admin verifies actual end; retry produces one immutable credit and no fake checkout', async () => {
    const visitId = await closed(), input = body();
    await expect(service.verify(actorOf(staff), visitId, input, key('verify-role'))).rejects.toMatchObject({ status: 403 });
    const first = await service.verify(actorOf(admin), visitId, input, key('verify-once'));
    expect(first).toMatchObject({ visitId, state: 'STAFF_CLOSED', version: 6, reviewState: 'VERIFIED' });
    expect(await service.verify(actorOf(admin), visitId, input, key('verify-once'))).toEqual(first);
    const saved = await col('visits').findOne({ _id: new mongoose.Types.ObjectId(visitId) });
    expect(saved.checkOutAt).toBeUndefined(); expect(saved.completedAt).toBeUndefined();
    expect(saved.closureVerification).toMatchObject({ byUserId: String(admin._id), reportsComplete: false });
    expect(visitCompletion(saved).done).toBe(true);
    const credits = await col('payrollservicecredits').find({ visitId: saved._id }).toArray();
    expect(credits).toHaveLength(1);
    expect(credits[0]).toMatchObject({ serviceNetVnd: 100000, careMinutes: 33, reportsComplete: false, sourceVersion: 6 });
    expect(+credits[0].completedAt).toBe(END + 5 * 60000);
    expect(await col('bookings').findOne({ _id: saved.bookingId })).toMatchObject({ state: 'CLOSED', completionReviewState: 'VERIFIED' });
    expect((await service.needsAction(actorOf(admin))).items.some(row => row.id === visitId)).toBe(false);
    await expect(service.verify(actorOf(admin), visitId, body({ reportsComplete: true }), key('verify-once')))
      .rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  });
  test('no service is a factual conclusion, never a fabricated free charge or refund', async () => {
    const visitId = await closed();
    const input = { expectedVersion: 5, reason: 'Khách xác nhận không thực hiện', outcome: 'NO_SERVICE', evidenceReference: 'synthetic-customer-call' };
    await service.verify(actorOf(admin), visitId, input, key('verify-no-service'));
    const saved = await col('visits').findOne({ _id: new mongoose.Types.ObjectId(visitId) });
    expect(saved.state).toBe('STAFF_CLOSED'); expect(saved.cancellation).toBeUndefined();
    expect(saved.completionAttention.code).toBe('FINANCIAL_RECONCILIATION_REQUIRED');
    expect(visitCompletion(saved).done).toBe(false);
    expect(await col('payrollservicecredits').countDocuments({ visitId: saved._id })).toBe(0);
    expect(await col('refunds').countDocuments({ bookingId: saved.bookingId })).toBe(0);
  });
  test.each([
    { actualEndedAt: new Date(END - HOUR).toISOString() }, { actualEndedAt: new Date(END + 4 * HOUR).toISOString() },
    { evidenceReference: ' ' }, { reason: ' ' }, { reportsComplete: 'yes' }
  ])('rejects invalid actual facts without releasing a credit: %j', async extra => {
    const visitId = await closed();
    await expect(service.verify(actorOf(admin), visitId, body(extra), key(`verify-invalid-${visitId}`))).rejects.toMatchObject({ status: 422 });
    expect((await col('visits').findOne({ _id: new mongoose.Types.ObjectId(visitId) })).version).toBe(5);
  });
  test('Admin Work done without evidenceReference, reportsComplete and reason records PayrollServiceCredit with reportsComplete=false', async () => {
    const visitId = await closed();
    const actualEndedAt = new Date(END + 5 * 60000).toISOString();
    const res = await service.verify(actorOf(admin), visitId, {
      expectedVersion: 5, outcome: 'SERVICE_PERFORMED', actualEndedAt
    }, key(`verify-minimal-done-${visitId}`));
    expect(res).toMatchObject({ visitId, state: 'STAFF_CLOSED', version: 6, reviewState: 'VERIFIED', outcome: 'SERVICE_PERFORMED' });
    const saved = await col('visits').findOne({ _id: new mongoose.Types.ObjectId(visitId) });
    expect(saved.closureVerification).toMatchObject({ byUserId: String(admin._id), outcome: 'SERVICE_PERFORMED', reportsComplete: false });
    expect(saved.closureVerification.at).toBeInstanceOf(Date);
    expect(saved.closureVerification.evidenceReference).toBeUndefined();
    const credits = await col('payrollservicecredits').find({ visitId: saved._id }).toArray();
    expect(credits).toHaveLength(1);
    expect(credits[0]).toMatchObject({ serviceNetVnd: 100000, careMinutes: 33, reportsComplete: false, sourceVersion: 6 });
  });
  test('Admin Work done with actualEndedAt before checkInAt is rejected with 422 and creates no credit', async () => {
    const visitId = await closed();
    const beforeCheckIn = new Date(END - 29 * 60000).toISOString();
    await expect(service.verify(actorOf(admin), visitId, {
      expectedVersion: 5, outcome: 'SERVICE_PERFORMED', actualEndedAt: beforeCheckIn
    }, key(`verify-before-checkin-${visitId}`))).rejects.toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });
    expect(await col('payrollservicecredits').countDocuments({ visitId: new mongoose.Types.ObjectId(visitId) })).toBe(0);
  });
  test('Admin Not done without reason records exactly one refund carrying Staff closure reason even on replay', async () => {
    const visitId = await seedVisit({ photo: true });
    const visitObjectId = new mongoose.Types.ObjectId(visitId);
    const { bookingId } = await col('visits').findOne({ _id: visitObjectId });
    await col('bookings').updateOne({ _id: bookingId }, { $set: { paymentMode: 'PREPAY', paymentState: 'PAID' } });
    await col('payments').insertOne({ bookingId, state: 'VERIFIED', verifiedAt: new Date(END),
      receiptMoney: { currency: 'VND', amountVnd: 100000 } });
    const staffReason = 'Đã gọi khách xác nhận buổi không thực hiện.';
    await service.close(actorOf(staff), visitId, { expectedVersion: 4, reason: staffReason }, key(`close-for-nosvc-${visitId}`));
    const opKey = key(`verify-minimal-nosvc-${visitId}`);
    const first = await service.verify(actorOf(admin), visitId, { expectedVersion: 5, outcome: 'NO_SERVICE' }, opKey);
    const replay = await service.verify(actorOf(admin), visitId, { expectedVersion: 5, outcome: 'NO_SERVICE' }, opKey);
    expect(replay).toEqual(first);
    const saved = await col('visits').findOne({ _id: visitObjectId });
    expect(saved.closureVerification).toMatchObject({ byUserId: String(admin._id), outcome: 'NO_SERVICE' });
    expect(saved.closureVerification.at).toBeInstanceOf(Date);
    const refunds = await col('refunds').find({ bookingId, visitId: visitObjectId }).toArray();
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({ amountVnd: 100000, reason: staffReason, state: 'RECORDED', disposition: 'ACCOUNTING_REFUND' });
    expect(await col('payrollservicecredits').countDocuments({ visitId: visitObjectId })).toBe(0);
  });
  test('conflicting concurrent conclusions commit exactly one outcome', async () => {
    const visitId = await closed();
    const results = await Promise.allSettled([
      service.verify(actorOf(admin), visitId, body(), key('verify-race-yes')),
      service.verify(actorOf(admin), visitId, { expectedVersion: 5, reason: 'Không thực hiện', outcome: 'NO_SERVICE', evidenceReference: 'synthetic-race' }, key('verify-race-no'))
    ]);
    expect(results.filter(row => row.status === 'fulfilled')).toHaveLength(1);
    expect(await col('employeescheduleevents').countDocuments({ type: 'VisitClosureVerified', visitId })).toBe(1);
  });
  test('mixed completed/no-service booking holds commission for financial reconciliation', async () => {
    const visitId = await closed();
    const row = await col('visits').findOne({ _id: new mongoose.Types.ObjectId(visitId) }), sibling = { ...row, _id: oid(), state: 'COMPLETED',
      completedAt: new Date(END), checkOutAt: new Date(END) };
    delete sibling.closure; delete sibling.completionAttention;
    await col('visits').insertOne(sibling);
    await col('bookings').updateOne({ _id: row.bookingId }, { $push: { visitIds: sibling._id }, $set: { state: 'IN_PROGRESS' } });
    await service.verify(actorOf(admin), visitId, { expectedVersion: 5, reason: 'Không có dịch vụ', outcome: 'NO_SERVICE', evidenceReference: 'synthetic-mixed' }, key('verify-mixed'));
    expect(await col('bookings').findOne({ _id: row.bookingId })).toMatchObject({ state: 'CLOSED', completionReviewState: 'FINANCIAL_RECONCILIATION_REQUIRED' });
    expect(await col('payrollservicecredits').countDocuments({ visitId: sibling._id })).toBe(1);
    const held = await createCommissionSources({ connection }).heldBookings([{ bookingId: row.bookingId }]);
    expect(held.has(String(row.bookingId))).toBe(true);
  });
});

describe('needs-action list for visits not checked out', () => {
  test('lists only checked-in visits 2 hours past their end, oldest first, with the dialog fields', async () => {
    await col('visits').deleteMany({});
    const older = await seedVisit({ endAt: END - HOUR }), listed = await seedVisit(), noPhoto = await seedVisit({ photo: false, endAt: END + 5 * 60000 });
    await seedVisit({ endAt: END + 40 * 60000 });
    await seedVisit({ checkedOut: true, state: 'COMPLETED' });
    await seedVisit({ state: 'ASSIGNED', checkIn: false });
    const result = await service.needsAction(actorOf(staff));
    expect(result.items.map(item => item.id)).toEqual([older, listed, noPhoto]);
    expect(result.items[1]).toMatchObject({ bookingCode: 'BK-0033', customerName: 'CUSTOMER', sitterName: 'PET_SITTER', reasonCode: 'NOT_CHECKED_OUT',
      hasCheckInPhoto: true, version: 4, serviceName: 'Dắt chó đi dạo', overdueMs: 2 * HOUR + 10 * 60000 });
    expect(result.items[2].hasCheckInPhoto).toBe(false);
    expect(result.hasMore).toBe(false);
  });

  test('a booking without a booking code is listed with a null code and its id, so the screen can show the end of the id', async () => {
    await col('visits').deleteMany({});
    const visitId = await seedVisit({ code: false });
    const visit = await col('visits').findOne({ _id: new mongoose.Types.ObjectId(visitId) });
    const [item] = (await service.needsAction(actorOf(staff))).items;
    expect(item).toMatchObject({ id: visitId, bookingCode: null, bookingId: String(visit.bookingId) });
    expect(await service.details(actorOf(staff), visitId)).toMatchObject({ bookingCode: null, bookingId: String(visit.bookingId) });
  });

  test('the visit end time is the boundary: a visit ending 2 hours ago exactly is listed, one millisecond later is not', async () => {
    await col('visits').deleteMany({});
    const exact = await seedVisit({ endAt: now - 2 * HOUR }), later = await seedVisit({ endAt: now - 2 * HOUR + 1 });
    const ids = (await service.needsAction(actorOf(admin))).items.map(item => item.id);
    expect(ids).toContain(exact);
    expect(ids).not.toContain(later);
  });

  test('details returns checkInPhotoMediaId and saved checklist when present, and empty values when absent', async () => {
    const visitWithEvidence = await seedVisit({
      photo: true,
      checklistItems: [
        { itemId: 'walk', label: 'Dắt đi dạo đúng thời lượng' },
        { itemId: 'water', label: 'Thay nước sạch' }
      ],
      checklist: [
        { itemId: 'walk', status: 'DONE' },
        { itemId: 'water', status: 'SKIPPED', reason: 'Khách đã chuẩn bị sẵn bát nước đầy' }
      ]
    });
    const detail = await service.details(actorOf(staff), visitWithEvidence);
    expect(detail.hasCheckInPhoto).toBe(true);
    expect(detail.checkInPhotoMediaId).toMatch(/^[a-f0-9]{64}$/);
    expect(detail.checklist).toEqual([
      { itemId: 'walk', label: 'Dắt đi dạo đúng thời lượng', status: 'DONE' },
      { itemId: 'water', label: 'Thay nước sạch', status: 'SKIPPED', reason: 'Khách đã chuẩn bị sẵn bát nước đầy' }
    ]);

    const visitEmpty = await seedVisit({ photo: false });
    const emptyDetail = await service.details(actorOf(admin), visitEmpty);
    expect(emptyDetail.hasCheckInPhoto).toBe(false);
    expect(emptyDetail.checkInPhotoMediaId).toBeNull();
    expect(emptyDetail.checklist).toEqual([]);
  });

  test('a closed visit stays visible as pending verification instead of disappearing', async () => {
    await col('visits').deleteMany({});
    const visitId = await seedVisit();
    await service.close(actorOf(staff), visitId, { expectedVersion: 4, reason: 'Đóng' }, key('leave-list'));
    expect((await service.needsAction(actorOf(staff))).items).toEqual([expect.objectContaining({ id: visitId, reasonCode: 'COMPLETION_VERIFICATION_PENDING' })]);
  });
});
