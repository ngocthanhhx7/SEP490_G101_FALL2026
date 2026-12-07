import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import request from 'supertest';
import { employeeSchedulingRuntimeModule } from '../../src/routes/employee-scheduling.routes.js';
import { financeSourceRuntime } from '../../src/routes/finance-source-runtime.js';
import { errorHandler, notFound, requestId } from '../../src/middlewares/http.js';
import { provisionFinanceSources } from '../../src/services/settlements/source-provisioning.js';
import { provisionEmployeeScheduling } from '../../src/services/employee-scheduling/scheduling-storage.service.js';
import { createCommissionSources } from '../../src/services/payroll/commission-source.service.js';
import { payrollModels } from '../../src/models/payroll.model.js';
import { eligibleStaffCancelReasons } from '../../src/validators/booking-cancellation.validator.js';

const oid = () => new mongoose.Types.ObjectId();
const NOW = Date.parse('2026-12-06T08:00:00Z');
const HOUR = 3600000;
const MINUTE = 60000;

const customerId = oid();
const sitterId = oid();
const staffId = oid();

let replica;
let connection;
let app;

const actors = {
  customer: { userId: String(customerId), roles: ['CUSTOMER'], state: 'ACTIVE' },
  sitter: { userId: String(sitterId), roles: ['PET_SITTER'], state: 'ACTIVE' },
  staff: { userId: String(staffId), roles: ['STAFF'], state: 'ACTIVE' }
};

const sessionService = {
  async authenticate(req) {
    const found = actors[req.get('x-test-actor')];
    return found ? { ...found, expiresAt: NOW + 60000 } : null;
  },
  verifyCsrf: async () => true
};

function post(actor, path, body, key) {
  return request(app)
    .post(path)
    .set('Host', '127.0.0.1')
    .set('Origin', 'http://127.0.0.1')
    .set('x-test-actor', actor)
    .set('X-CSRF-Token', 'synthetic-csrf')
    .set('Idempotency-Key', key)
    .send(body);
}

async function seedVisit({
  visitState = 'SCHEDULED',
  assignedSitter = null,
  startOffsetMs = 6 * HOUR,
  createdBeforeStartMs = 48 * HOUR,
  baseVnd = 300000,
  surchargeVnd = 0,
  discountVnd = 50000,
  paidTotalVnd = 250000,
  priorRefundVnd = 0,
  extraVisit = false,
  pendingOffer = false,
  pendingChange = false,
  incidentCategory = null
} = {}) {
  const db = connection.db;
  const bookingId = oid();
  const visitId = oid();
  const secondVisitId = extraVisit ? oid() : null;
  const startAt = new Date(NOW + startOffsetMs);
  const endAt = new Date(startAt.getTime() + HOUR);
  const bookedAt = new Date(startAt.getTime() - createdBeforeStartMs);
  const netVnd = Math.max(0, baseVnd + surchargeVnd - discountVnd);

  await db.collection('bookings').insertOne({
    _id: bookingId,
    bookingCode: `BK-CNL-${String(bookingId).slice(-4).toUpperCase()}`,
    customerId,
    state: assignedSitter ? 'ASSIGNED' : 'DISPATCH_PENDING',
    carePlanState: 'APPROVED',
    paymentMode: 'PREPAY',
    paymentState: 'PAID',
    visitIds: extraVisit ? [visitId, secondVisitId] : [visitId],
    originalVisitCount: extraVisit ? 2 : 1,
    careVisitCount: extraVisit ? 2 : 1,
    createdAt: bookedAt,
    checkoutSnapshot: {
      consentAt: bookedAt,
      quote: { visitCount: extraVisit ? 2 : 1, totalVnd: paidTotalVnd, orderFeeVnd: 0 },
      customerVisits: [
        {
          _id: visitId,
          startAt,
          endAt,
          areaCode: 'HN-CG',
          location: 'HOME',
          snapshots: {
            serviceName: 'Chăm sóc tại nhà',
            baseVnd,
            surchargeVnd,
            discountVnd,
            employeeServiceNetVnd: netVnd,
            pets: [{ id: String(oid()), name: 'Miu', species: 'CAT' }]
          }
        }
      ]
    },
    version: 0
  });

  await db.collection('visits').insertOne({
    _id: visitId,
    bookingId,
    customerId,
    sitterId: assignedSitter,
    state: visitState,
    startAt,
    endAt,
    areaCode: 'HN-CG',
    location: 'HOME',
    checkInAt: null,
    checkOutAt: null,
    version: 0,
    createdAt: bookedAt,
    snapshots: {
      serviceName: 'Chăm sóc tại nhà',
      baseVnd,
      surchargeVnd,
      discountVnd,
      employeeServiceNetVnd: netVnd,
      pets: [{ id: String(oid()), name: 'Miu', species: 'CAT' }]
    },
    ...(visitState === 'SCHEDULED' ? { dispatchReview: { code: 'NO_ELIGIBLE_SITTER', at: new Date(NOW - 5 * MINUTE) } } : {})
  });

  if (extraVisit) {
    await db.collection('visits').insertOne({
      _id: secondVisitId,
      bookingId,
      customerId,
      sitterId: assignedSitter,
      state: 'SCHEDULED',
      startAt: new Date(NOW + 72 * HOUR),
      endAt: new Date(NOW + 73 * HOUR),
      areaCode: 'HN-CG',
      location: 'HOME',
      checkInAt: null,
      checkOutAt: null,
      version: 0,
      createdAt: bookedAt,
      snapshots: {
        serviceName: 'Chăm sóc tại nhà',
        baseVnd,
        surchargeVnd,
        discountVnd: 0,
        employeeServiceNetVnd: baseVnd,
        pets: [{ id: String(oid()), name: 'Miu', species: 'CAT' }]
      }
    });
  }

  await db.collection('payments').insertOne({
    _id: oid(),
    bookingId,
    state: 'VERIFIED',
    provider: 'PAYOS',
    providerEventId: `evt-${String(bookingId)}`,
    receiptMoney: { currency: 'VND', amountVnd: paidTotalVnd }
  });

  if (priorRefundVnd > 0) {
    await db.collection('refunds').insertOne({
      _id: `prior:${bookingId}`,
      bookingId,
      sourceType: 'INCIDENT',
      currency: 'VND',
      amountVnd: priorRefundVnd,
      state: 'RECORDED',
      disposition: 'ACCOUNTING_REFUND',
      recordedAt: new Date(NOW - HOUR),
      version: 0
    });
  }

  if (pendingOffer) {
    await db.collection('employeevisitoffers').insertOne({
      _id: oid(),
      visitId,
      sitterId: String(sitterId),
      state: 'PENDING',
      version: 0,
      offeredAt: new Date(NOW - 10 * MINUTE),
      deadline: new Date(NOW + 20 * MINUTE),
      startAt,
      endAt,
      serviceName: 'Chăm sóc tại nhà',
      areaCode: 'HN-CG'
    });
  }

  if (pendingChange) {
    await db.collection('bookingchangerequests').insertOne({
      _id: oid(),
      bookingId,
      customerId,
      scope: 'VISIT',
      state: 'PENDING',
      version: 0,
      sentAt: new Date(NOW - 10 * MINUTE),
      expiresAt: new Date(NOW + 5 * HOUR),
      pendingVisitIds: [String(visitId)],
      removedVisitIds: [],
      items: [{ visitId: String(visitId), oldStartAt: startAt, oldEndAt: endAt, newStartAt: new Date(startAt.getTime() + HOUR), newEndAt: new Date(endAt.getTime() + HOUR) }]
    });
  }

  let incidentId = null;
  if (incidentCategory) {
    const caseOid = oid();
    incidentId = String(caseOid);
    await db.collection('cases').insertOne({
      _id: caseOid,
      id: incidentId,
      code: `SC-${incidentId.slice(-12).toUpperCase()}`,
      kind: 'INCIDENT',
      visitId: String(visitId),
      bookingId,
      customerId: String(customerId),
      sitterId: assignedSitter ? String(assignedSitter) : null,
      category: incidentCategory,
      severity: 'HIGH',
      urgency: 'URGENT',
      description: 'Người chăm sóc không vào được nhà.',
      state: 'OPEN',
      version: 0,
      evidenceRefs: [],
      timeline: [{ type: 'INCIDENT_REPORTED', note: 'Không vào được nhà.', occurredAt: new Date(NOW).toISOString(), actorId: String(sitterId), actorRole: 'PET_SITTER' }],
      createdAt: new Date(NOW).toISOString(),
      openedAt: new Date(NOW).toISOString(),
      financialHold: true
    });
  }

  return { bookingId: String(bookingId), visitId: String(visitId), incidentId };
}

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_staff_cancel' }).asPromise();
  await provisionFinanceSources(connection);
  await provisionEmployeeScheduling(connection);
  const db = connection.db;
  for (const name of ['notifications', 'employeeschedulecommands', 'employeescheduleevents', 'bookingchangerequests', 'cases', 'payrollservicecredits', 'payrollsourceclaims', 'payrollmonthguards', 'earningaccrualtasks']) {
    const exists = await db.listCollections({ name }, { nameOnly: true }).toArray();
    if (!exists.length) await db.createCollection(name);
  }
  await db.collection('users').insertMany([
    { _id: customerId, displayName: 'Nguyễn Khách', roles: ['CUSTOMER'], state: 'ACTIVE' },
    { _id: sitterId, displayName: 'Trần Sitter', roles: ['PET_SITTER'], state: 'ACTIVE' },
    { _id: staffId, displayName: 'Lê Staff', roles: ['STAFF'], state: 'ACTIVE' }
  ]);
  await db.collection('sitterstatuses').insertOne({ userId: sitterId, status: 'ACTIVE' });

  app = express();
  app.use(requestId);
  app.use(express.json());
  const config = { auth: { enabled: true, tokenSecret: 'staff-cancel-test-token-secret-0123456789', csrfSecret: 'staff-cancel-test-csrf-secret-0123456789' } };
  const sched = employeeSchedulingRuntimeModule({
    config,
    connection,
    env: { EMPLOYEE_SCHEDULING_ENABLED: 'true' },
    clock: () => NOW,
    sessionService
  });
  const finance = financeSourceRuntime({
    config,
    connection,
    env: { FINANCE_SOURCES_ENABLED: 'true' },
    clock: () => NOW,
    sessionService
  });
  app.use(sched.mount, sched.router);
  app.use('/api/v1', finance.router);
  app.use(notFound, errorHandler(() => {}));
}, 600000);

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
}, 30000);

describe('Staff Visit Cancellation (UC-39: IT-N15, IT-N35, IT-N19)', () => {
  test('IT-CNL-03 (IT-N15): Staff cancels unassigned visit at no charge (MSG133), closes offers, reconciles change, refunds 100%, notifies customer', async () => {
    const { bookingId, visitId } = await seedVisit({
      visitState: 'SCHEDULED',
      assignedSitter: null,
      startOffsetMs: 6 * HOUR,
      createdBeforeStartMs: 48 * HOUR,
      baseVnd: 300000,
      discountVnd: 50000,
      paidTotalVnd: 250000,
      pendingOffer: true,
      pendingChange: true
    });

    const board = await request(app)
      .get('/api/v1/employee-scheduling/visit-board?tab=needs-action')
      .set('x-test-actor', 'staff')
      .expect(200);
    const boardRow = board.body.data.items.find(row => row.id === visitId);
    expect(boardRow).toBeDefined();
    expect(boardRow.staffCancelReasons).toEqual(['NO_SITTER_12H']);

    // Customer and Pet Sitter are forbidden
    await post('customer', `/api/v1/employee-scheduling/visits/${visitId}/staff-cancellations`, {
      expectedVersion: 0,
      reasonCode: 'NO_SITTER_12H',
      customerMessage: 'Xin lỗi quý khách.'
    }, 'cancel-cust-forbid-01').expect(403);
    await post('sitter', `/api/v1/employee-scheduling/visits/${visitId}/staff-cancellations`, {
      expectedVersion: 0,
      reasonCode: 'NO_SITTER_12H',
      customerMessage: 'Xin lỗi quý khách.'
    }, 'cancel-sit-forbid-01').expect(403);

    // Blank customer message rejected with 422 MSG01
    const blankRes = await post('staff', `/api/v1/employee-scheduling/visits/${visitId}/staff-cancellations`, {
      expectedVersion: 0,
      reasonCode: 'NO_SITTER_12H',
      customerMessage: '   '
    }, 'cancel-blank-msg-01').expect(422);
    expect(blankRes.body.error.messageCode).toBe('MSG01');

    // Urgent reason rejected with 422 because booked 48h ahead (>= 24h)
    await post('staff', `/api/v1/employee-scheduling/visits/${visitId}/staff-cancellations`, {
      expectedVersion: 0,
      reasonCode: 'NO_SITTER_URGENT',
      customerMessage: 'Chưa có người cho buổi đặt gấp.'
    }, 'cancel-bad-urgent-01').expect(422);

    // Valid cancellation
    const res = await post('staff', `/api/v1/employee-scheduling/visits/${visitId}/staff-cancellations`, {
      expectedVersion: 0,
      reasonCode: 'NO_SITTER_12H',
      customerMessage: 'Hiện chưa sắp xếp được người chăm sóc, Paw World huỷ buổi và hoàn đủ 100%.'
    }, 'cancel-it-n15-0001').expect(200);

    expect(res.body.data).toMatchObject({
      bookingId,
      visitId,
      visitState: 'CANCELLED',
      bookingState: 'CANCELLED',
      reasonCode: 'NO_SITTER_12H',
      lateFeeVnd: 0,
      refundVnd: 250000,
      messageCode: 'MSG133'
    });

    // Idempotent replay returns identical result
    const replay = await post('staff', `/api/v1/employee-scheduling/visits/${visitId}/staff-cancellations`, {
      expectedVersion: 0,
      reasonCode: 'NO_SITTER_12H',
      customerMessage: 'Hiện chưa sắp xếp được người chăm sóc, Paw World huỷ buổi và hoàn đủ 100%.'
    }, 'cancel-it-n15-0001').expect(200);
    expect(replay.body.data).toEqual(res.body.data);

    const storedOffer = await connection.db.collection('employeevisitoffers').findOne({ visitId: new mongoose.Types.ObjectId(visitId) });
    expect(storedOffer.state).toBe('REVOKED');

    const storedChange = await connection.db.collection('bookingchangerequests').findOne({ bookingId: new mongoose.Types.ObjectId(bookingId) });
    expect(storedChange.state).not.toBe('PENDING');

    const storedRefund = await connection.db.collection('refunds').findOne({ _id: `cancel:${visitId}` });
    expect(storedRefund).toMatchObject({ amountVnd: 250000, lateFeeVnd: 0, state: 'RECORDED', sourceType: 'BOOKING_CANCELLATION' });

    const customerNotice = await connection.db.collection('notifications').findOne({
      recipientId: String(customerId),
      eventType: 'VisitCancelledByStaff',
      'metadata.visitId': visitId
    });
    expect(customerNotice).toBeTruthy();
    expect(customerNotice.message).toContain('Hiện chưa sắp xếp được người chăm sóc');
  });

  test('IT-LVA-02 (IT-N35): Staff cancels 30m late un-checked-in visit after start time at no charge (MSG133), notifies customer & sitter, zero sitter earnings (GBR-31)', async () => {
    const { visitId } = await seedVisit({
      visitState: 'ASSIGNED',
      assignedSitter: sitterId,
      startOffsetMs: -35 * MINUTE,
      createdBeforeStartMs: 48 * HOUR,
      baseVnd: 200000,
      discountVnd: 0,
      paidTotalVnd: 200000
    });

    const board = await request(app)
      .get('/api/v1/employee-scheduling/visit-board?tab=needs-action')
      .set('x-test-actor', 'staff')
      .expect(200);
    const boardRow = board.body.data.items.find(row => row.id === visitId);
    expect(boardRow).toBeDefined();
    expect(boardRow.staffCancelReasons).toEqual(['SITTER_NO_SHOW_30M']);

    // Unassigned reason is rejected with 422 because visit has a sitter
    await post('staff', `/api/v1/employee-scheduling/visits/${visitId}/staff-cancellations`, {
      expectedVersion: 0,
      reasonCode: 'NO_SITTER_12H',
      customerMessage: 'Thử sai lý do.'
    }, 'cancel-lva-wrong-reason-01').expect(422);

    const res = await post('staff', `/api/v1/employee-scheduling/visits/${visitId}/staff-cancellations`, {
      expectedVersion: 0,
      reasonCode: 'SITTER_NO_SHOW_30M',
      customerMessage: 'Người chăm sóc chưa đến sau 30 phút nên chúng tôi huỷ buổi không tính phí.'
    }, 'cancel-lva-02-0001').expect(200);

    expect(res.body.data).toMatchObject({
      visitId,
      visitState: 'CANCELLED',
      reasonCode: 'SITTER_NO_SHOW_30M',
      lateFeeVnd: 0,
      refundVnd: 200000,
      messageCode: 'MSG133'
    });

    const notices = await connection.db.collection('notifications').find({
      eventType: 'VisitCancelledByStaff',
      'metadata.visitId': visitId
    }).toArray();
    expect(notices.map(n => n.role).sort()).toEqual(['CUSTOMER', 'PET_SITTER']);

    // GBR-31: cancelled visit generates zero sitter earnings / payroll service credits
    const { PayrollServiceCredit } = payrollModels(connection);
    const creditCount = await PayrollServiceCredit.countDocuments({ visitId: new mongoose.Types.ObjectId(visitId) });
    expect(creditCount).toBe(0);
    const earningTasks = await connection.db.collection('earningaccrualtasks').countDocuments({ visitId: new mongoose.Types.ObjectId(visitId) });
    expect(earningTasks).toBe(0);
    const commissions = await createCommissionSources({ connection }).payable(String(sitterId), new Date(NOW + 24 * HOUR));
    expect(commissions.payable.some(item => String(item.visitId) === visitId)).toBe(false);
    expect(commissions.held.some(item => String(item.visitId) === visitId)).toBe(false);
  });

  test('IT-CNL-04 / IT-FE15-UC48-13 (IT-N19): Cancel from ACCESS incident keeps 30% pre-discount when customer at fault (MSG165) or refunds 100% otherwise (MSG133)', async () => {
    // 1. Customer at fault: pre-discount = 300,000 + 0 = 300,000 -> 30% = 90,000; paid = 250,000 -> refund = 160,000
    const faultCase = await seedVisit({
      visitState: 'ASSIGNED',
      assignedSitter: sitterId,
      startOffsetMs: 10 * MINUTE,
      baseVnd: 300000,
      surchargeVnd: 0,
      discountVnd: 50000,
      paidTotalVnd: 250000,
      incidentCategory: 'ACCESS'
    });

    const detailBefore = await request(app)
      .get(`/api/v1/cases/${faultCase.incidentId}`)
      .set('x-test-actor', 'staff')
      .expect(200);
    expect(detailBefore.body.data.canCancelVisit).toBe(true);
    expect(detailBefore.body.data.visit).toMatchObject({ id: faultCase.visitId, state: 'ASSIGNED' });

    // Without incidentId, ACCESS reason is rejected with 422
    await post('staff', `/api/v1/employee-scheduling/visits/${faultCase.visitId}/staff-cancellations`, {
      expectedVersion: 0,
      reasonCode: 'CANNOT_ENTER_CUSTOMER_FAULT',
      customerMessage: 'Không vào được nhà.'
    }, 'cancel-no-inc-01').expect(422);

    const faultRes = await post('staff', `/api/v1/employee-scheduling/visits/${faultCase.visitId}/staff-cancellations`, {
      expectedVersion: 0,
      reasonCode: 'CANNOT_ENTER_CUSTOMER_FAULT',
      incidentId: faultCase.incidentId,
      customerMessage: 'Sau 15 phút gọi vẫn không thể vào nhà do cửa khoá.'
    }, 'cancel-access-fault-01').expect(200);

    expect(faultRes.body.data).toMatchObject({
      visitId: faultCase.visitId,
      visitState: 'CANCELLED',
      grossVnd: 300000,
      lateFeeVnd: 90000,
      refundVnd: 160000,
      messageCode: 'MSG165'
    });

    const detailAfter = await request(app)
      .get(`/api/v1/cases/${faultCase.incidentId}`)
      .set('x-test-actor', 'staff')
      .expect(200);
    expect(detailAfter.body.data.canCancelVisit).toBe(false);
    expect(detailAfter.body.data.visitCancelled).toBe(true);
    expect(detailAfter.body.data.visitBilling.alreadyWaived).toBe(true);

    // Zero sitter earnings (GBR-31)
    const { PayrollServiceCredit } = payrollModels(connection);
    expect(await PayrollServiceCredit.countDocuments({ visitId: new mongoose.Types.ObjectId(faultCase.visitId) })).toBe(0);

    // 2. Not customer at fault -> 100% refund, MSG133
    const notFaultCase = await seedVisit({
      visitState: 'ASSIGNED',
      assignedSitter: sitterId,
      startOffsetMs: 10 * MINUTE,
      baseVnd: 300000,
      discountVnd: 50000,
      paidTotalVnd: 250000,
      incidentCategory: 'ACCESS'
    });

    const notFaultRes = await post('staff', `/api/v1/employee-scheduling/visits/${notFaultCase.visitId}/staff-cancellations`, {
      expectedVersion: 0,
      reasonCode: 'CANNOT_ENTER_NOT_CUSTOMER_FAULT',
      incidentId: notFaultCase.incidentId,
      customerMessage: 'Sự cố kỹ thuật khoá toà nhà ngoài ý muốn, hoàn đủ 100%.'
    }, 'cancel-access-nofault-01').expect(200);

    expect(notFaultRes.body.data).toMatchObject({
      visitId: notFaultCase.visitId,
      visitState: 'CANCELLED',
      lateFeeVnd: 0,
      refundVnd: 250000,
      messageCode: 'MSG133'
    });

    // Non-ACCESS incident does not allow ACCESS cancel reasons (422)
    const healthCase = await seedVisit({
      visitState: 'ASSIGNED',
      assignedSitter: sitterId,
      startOffsetMs: 10 * MINUTE,
      incidentCategory: 'HEALTH_OBSERVATION'
    });
    const healthDetail = await request(app)
      .get(`/api/v1/cases/${healthCase.incidentId}`)
      .set('x-test-actor', 'staff')
      .expect(200);
    expect(healthDetail.body.data.canCancelVisit).toBe(false);
    await post('staff', `/api/v1/employee-scheduling/visits/${healthCase.visitId}/staff-cancellations`, {
      expectedVersion: 0,
      reasonCode: 'CANNOT_ENTER_NOT_CUSTOMER_FAULT',
      incidentId: healthCase.incidentId,
      customerMessage: 'Không hợp lệ.'
    }, 'cancel-health-bad-01').expect(422);
  });

  test('GBR-30 cap: refund on staff cancellation is capped at paidTotalVnd minus prior refunds', async () => {
    // Customer paid 250,000; prior refund already 200,000 -> remaining cap = 50,000
    const capped = await seedVisit({
      visitState: 'SCHEDULED',
      assignedSitter: null,
      startOffsetMs: 4 * HOUR,
      createdBeforeStartMs: 10 * HOUR,
      baseVnd: 250000,
      discountVnd: 0,
      paidTotalVnd: 250000,
      priorRefundVnd: 200000
    });

    const res = await post('staff', `/api/v1/employee-scheduling/visits/${capped.visitId}/staff-cancellations`, {
      expectedVersion: 0,
      reasonCode: 'NO_SITTER_URGENT',
      customerMessage: 'Buổi đặt gấp không có người chăm sóc phù hợp.'
    }, 'cancel-gbr30-cap-01').expect(200);

    expect(res.body.data).toMatchObject({
      visitState: 'CANCELLED',
      lateFeeVnd: 0,
      refundVnd: 50000,
      capRemainingVnd: 50000,
      messageCode: 'MSG133'
    });
    const refundDoc = await connection.db.collection('refunds').findOne({ _id: `cancel:${capped.visitId}` });
    expect(refundDoc.amountVnd).toBe(50000);
  });

  test('Rejects SITTER_NO_SHOW_30M with 422 when less than 30 minutes past start', async () => {
    const early = await seedVisit({
      visitState: 'ASSIGNED',
      assignedSitter: sitterId,
      startOffsetMs: -20 * MINUTE
    });
    await post('staff', `/api/v1/employee-scheduling/visits/${early.visitId}/staff-cancellations`, {
      expectedVersion: 0,
      reasonCode: 'SITTER_NO_SHOW_30M',
      customerMessage: 'Mới trễ 20 phút.'
    }, 'cancel-early-30m-01').expect(422);
  });

  test('Rejects cancellation once the visit has checked in (IN_PROGRESS)', async () => {
    const started = await seedVisit({
      visitState: 'IN_PROGRESS',
      assignedSitter: sitterId,
      startOffsetMs: -40 * MINUTE,
      incidentCategory: 'ACCESS'
    });
    await connection.db.collection('visits').updateOne(
      { _id: new mongoose.Types.ObjectId(started.visitId) },
      { $set: { checkInAt: new Date(NOW - 35 * MINUTE) } }
    );
    await post('staff', `/api/v1/employee-scheduling/visits/${started.visitId}/staff-cancellations`, {
      expectedVersion: 0,
      reasonCode: 'CANNOT_ENTER_CUSTOMER_FAULT',
      incidentId: started.incidentId,
      customerMessage: 'Đã check-in thì không thể huỷ.'
    }, 'cancel-checked-in-01').expect(409);
  });

  test('GBR-14 NO_SITTER_12H window: rejects 13h, exact 12h boundary, and 48h without mutating visit/booking/refund; allows 11h', async () => {
    const cases = [
      { label: '13h', startOffsetMs: 13 * HOUR, createdBeforeStartMs: 48 * HOUR },
      { label: '12h-boundary', startOffsetMs: 12 * HOUR, createdBeforeStartMs: 48 * HOUR },
      { label: '48h', startOffsetMs: 48 * HOUR, createdBeforeStartMs: 72 * HOUR }
    ];

    for (const item of cases) {
      const seeded = await seedVisit({
        visitState: 'SCHEDULED',
        assignedSitter: null,
        startOffsetMs: item.startOffsetMs,
        createdBeforeStartMs: item.createdBeforeStartMs,
        baseVnd: 300000,
        discountVnd: 50000,
        paidTotalVnd: 250000
      });

      const visitBefore = await connection.db.collection('visits').findOne({ _id: new mongoose.Types.ObjectId(seeded.visitId) });
      const bookingBefore = await connection.db.collection('bookings').findOne({ _id: new mongoose.Types.ObjectId(seeded.bookingId) });

      expect(eligibleStaffCancelReasons({ visit: visitBefore, booking: bookingBefore, now: NOW })).toEqual([]);

      const board = await request(app)
        .get('/api/v1/employee-scheduling/visit-board?tab=needs-action')
        .set('x-test-actor', 'staff')
        .expect(200);
      const row = board.body.data.items.find(entry => entry.id === seeded.visitId);
      if (row) {
        expect(row.staffCancelReasons).not.toContain('NO_SITTER_12H');
      }

      await post('staff', `/api/v1/employee-scheduling/visits/${seeded.visitId}/staff-cancellations`, {
        expectedVersion: 0,
        reasonCode: 'NO_SITTER_12H',
        customerMessage: 'Chưa đủ điều kiện dưới 12 giờ.'
      }, `cancel-outside-${item.label}-01`).expect(422);

      const visitAfter = await connection.db.collection('visits').findOne({ _id: new mongoose.Types.ObjectId(seeded.visitId) });
      const bookingAfter = await connection.db.collection('bookings').findOne({ _id: new mongoose.Types.ObjectId(seeded.bookingId) });
      const refundCount = await connection.db.collection('refunds').countDocuments({ bookingId: new mongoose.Types.ObjectId(seeded.bookingId) });
      expect(visitAfter.state).toBe('SCHEDULED');
      expect(visitAfter.version).toBe(0);
      expect(bookingAfter.state).toBe('DISPATCH_PENDING');
      expect(bookingAfter.version).toBe(0);
      expect(refundCount).toBe(0);
    }

    // 11h remaining (< 12h): eligible and succeeds with 200 + MSG133
    const inside = await seedVisit({
      visitState: 'SCHEDULED',
      assignedSitter: null,
      startOffsetMs: 11 * HOUR,
      createdBeforeStartMs: 48 * HOUR,
      baseVnd: 300000,
      discountVnd: 50000,
      paidTotalVnd: 250000
    });
    const insideVisit = await connection.db.collection('visits').findOne({ _id: new mongoose.Types.ObjectId(inside.visitId) });
    const insideBooking = await connection.db.collection('bookings').findOne({ _id: new mongoose.Types.ObjectId(inside.bookingId) });
    expect(eligibleStaffCancelReasons({ visit: insideVisit, booking: insideBooking, now: NOW })).toEqual(['NO_SITTER_12H']);

    const insideBoard = await request(app)
      .get('/api/v1/employee-scheduling/visit-board?tab=needs-action')
      .set('x-test-actor', 'staff')
      .expect(200);
    const insideRow = insideBoard.body.data.items.find(entry => entry.id === inside.visitId);
    expect(insideRow).toBeDefined();
    expect(insideRow.staffCancelReasons).toEqual(['NO_SITTER_12H']);

    const okRes = await post('staff', `/api/v1/employee-scheduling/visits/${inside.visitId}/staff-cancellations`, {
      expectedVersion: 0,
      reasonCode: 'NO_SITTER_12H',
      customerMessage: 'Còn 11 giờ chưa có người chăm sóc, huỷ không tính phí.'
    }, 'cancel-inside-11h-01').expect(200);
    expect(okRes.body.data).toMatchObject({
      visitId: inside.visitId,
      visitState: 'CANCELLED',
      bookingState: 'CANCELLED',
      reasonCode: 'NO_SITTER_12H',
      lateFeeVnd: 0,
      refundVnd: 250000,
      messageCode: 'MSG133'
    });
  });
});
