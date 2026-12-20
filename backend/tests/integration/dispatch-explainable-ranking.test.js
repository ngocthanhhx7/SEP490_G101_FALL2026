import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { newSurveyPolicy } from '../../src/services/sitter-matching/m2-policy.js';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import { employeeSchedulingRuntimeModule } from '../../src/routes/employee-scheduling.routes.js';
import { provisionEmployeeScheduling } from '../../src/services/employee-scheduling/scheduling-storage.service.js';
import { provisionFinanceSources } from '../../src/services/settlements/source-provisioning.js';
import { payrollModels } from '../../src/models/payroll.model.js';
import { matchingModels } from '../../src/models/sitter-matching.model.js';
import { CHECKOUT_POLICY_VERSION } from '../../src/services/booking-proposals/checkout-snapshot.service.js';
import { createEmployeeDispatchService } from '../../src/services/employee-scheduling/employee-dispatch.service.js';
import { createOperationalRanker } from '../../src/services/sitter-matching/operational-ranker.service.js';
import { edgeKey } from '../../src/services/sitter-matching/routing.service.js';
import { requestId, errorHandler } from '../../src/middlewares/http.js';

const oid = () => new mongoose.Types.ObjectId();
const clock = () => Date.parse('2026-10-30T03:00:00Z');
const actor = role => ({ userId: String(oid()), state: 'ACTIVE', roles: [role], authEpoch: 0 });
const staff = actor('STAFF');
const admin = actor('ADMIN');
const customer = actor('CUSTOMER');
const windows = Array.from({ length: 5 }, (_, index) => ({ weekday: index + 1, startLocalTime: '08:00', endLocalTime: '12:00' }));

let replica;
let connection;
let runtime;
let payroll;
let matching;
let app;
const serviceId = oid();
const areaCode = 'DISTRICT_THACH_THAT';
const visitPoint = { type: 'Point', coordinates: [105.55, 21.02] };
const sitterOriginPoint = { type: 'Point', coordinates: [105.56, 21.03] };

async function createSitter({
  name,
  employmentType = 'PART_TIME',
  hasContract = true,
  hasOrigin = true,
  species = ['DOG', 'CAT'],
  workWindows = windows,
  area = areaCode,
  routeMinutes = 8
}) {
  const user = { ...actor('PET_SITTER'), displayName: name };
  const userId = new mongoose.Types.ObjectId(user.userId);
  await connection.collection('users').insertOne({ _id: userId, ...user });
  await connection.collection('sitterstatuses').insertOne({ userId, status: 'ACTIVE' });
  await connection.collection('sitterapplications').insertOne({ provisionedUserId: userId, state: 'APPROVED', submissionKeyDigest: `ex-${userId}` });
  const starts = hasOrigin
    ? Array.from({ length: 15 }, (_, i) => {
      const date = new Date(Date.parse('2026-10-30T00:00:00Z') + i * 86400000).toISOString().slice(0, 10);
      return { localDate: date, point: sitterOriginPoint, availableFrom: new Date(`${date}T01:00:00Z`), availableUntil: new Date(`${date}T05:00:00Z`) };
    })
    : [];
  await connection.collection('aisitterprofiles').insertOne({
    userId, active: true, serviceIds: [serviceId], species, allowedTraits: [], maxWeightKg: 25, maxPets: 3, dayOffDates: [], starts
  });
  if (hasContract) {
    await payroll.EmploymentContract.create({
      employeeId: userId, version: 1, employmentType, salaryBasis: 'GROSS',
      monthlyBaseVnd: 6000000, payCycle: 'MONTHLY', weeklyMinutes: employmentType === 'FULL_TIME' ? 2400 : 1200,
      signedAt: new Date('2026-10-01'), effectiveAt: new Date('2026-10-01'),
      contractReference: `c-${userId}`, workplaceRegion: 1, workplaceReference: 'Hanoi', verifiedBy: staff.userId, recordedAt: new Date(clock())
    });
    await runtime.repository.areas.replaceMine({ actor: user, areas: [area], expectedVersion: 0, idempotencyKey: `area-${user.userId}` });
    await runtime.repository.availability.updateMine({
      actor: user,
      command: { zone: 'Asia/Ho_Chi_Minh', effectiveFrom: '2026-10-30', workingWindows: workWindows, expectedVersion: 1, idempotencyKey: `win-${user.userId}` }
    });
  } else {
    await connection.collection('employeeavailabilities').insertOne({
      _id: user.userId, zone: 'Asia/Ho_Chi_Minh', workingWindows: workWindows, areas: [area],
      dayOffDates: [], state: 'ACTIVE', version: 1, effectiveFrom: '2026-10-30'
    });
    await connection.collection('employeeavailabilityrevisions').insertOne({
      sitterId: user.userId, effectiveFrom: '2026-10-30', version: 1, workingWindows: workWindows
    });
  }
  if (routeMinutes !== null && hasOrigin) {
    const expiresAt = new Date('2026-12-30T00:00:00Z');
    const recordedAt = new Date(clock());
    await connection.collection('airoutingmatrixes').bulkWrite([
      { updateOne: { filter: { key: edgeKey(sitterOriginPoint.coordinates, visitPoint.coordinates) }, update: { $set: { minutes: routeMinutes, source: 'OSRM_STATIC_ROAD_ETA', recordedAt, expiresAt } }, upsert: true } },
      { updateOne: { filter: { key: edgeKey(visitPoint.coordinates, sitterOriginPoint.coordinates) }, update: { $set: { minutes: routeMinutes, source: 'OSRM_STATIC_ROAD_ETA', recordedAt, expiresAt } }, upsert: true } }
    ]);
  }
  return user;
}

async function createVisit({ start = '2026-11-02T02:00:00Z', minutes = 60, requestedSitterId = null, area = areaCode, review = true } = {}) {
  const bookingId = oid();
  const visitId = oid();
  const reviewAt = new Date(clock());
  const row = {
    _id: visitId,
    bookingId,
    customerId: new mongoose.Types.ObjectId(customer.userId),
    serviceId,
    petIds: [oid()],
    sitterId: null,
    requestedSitterId: requestedSitterId ? new mongoose.Types.ObjectId(requestedSitterId) : null,
    state: 'SCHEDULED',
    version: 0,
    sequence: 0,
    ...(review ? { dispatchReview: { code: 'STAFF_REVIEW_REQUIRED', at: reviewAt } } : {}),
    areaCode: area,
    location: 'HOME',
    startAt: new Date(start),
    endAt: new Date(Date.parse(start) + minutes * 60000),
    snapshots: {
      serviceName: 'Cắt móng',
      point: visitPoint,
      serviceAddress: 'Số 10 Đường Thạch Thất (bí mật)',
      employeeServiceNetVnd: 100000,
      boarding: false,
      pets: [{ id: String(oid()), name: 'Milo', species: 'DOG', weightKg: 6, traits: [] }]
    }
  };
  await connection.collection('bookings').insertOne({
    _id: bookingId,
    customerId: row.customerId,
    version: 0,
    financeGuardVersion: 0,
    originalVisitCount: 1,
    careVisitCount: 1,
    visitIds: [visitId],
    carePlanState: 'APPROVED',
    state: 'DISPATCH_PENDING',
    paymentMode: 'POSTPAY',
    paymentState: 'UNPAID',
    paymentSnapshot: { amountVnd: 100000, currency: 'VND' },
    checkoutSnapshot: { policyVersion: CHECKOUT_POLICY_VERSION, customerVisits: [row] }
  });
  await connection.collection('visits').insertOne(row);
  return row;
}

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'dispatch_explainability_test' }).asPromise();
  await provisionFinanceSources(connection);
  await provisionEmployeeScheduling(connection);
  payroll = payrollModels(connection);
  matching = matchingModels(connection);
  for (const model of [...Object.values(payroll), ...Object.values(matching)]) {
    await model.createCollection();
    await model.createIndexes();
  }
  await matching.SitterRankingPolicy.create({
    version: 1,
    status: 'APPROVED',
    effectiveAt: new Date('2026-01-01'),
    approvedAt: new Date('2026-01-01'),
    approvalSource: 'TEST_POLICY',
    reason: 'Initial weights',
    weights: { fit: 30, travel: 25, quality: 20, reliability: 15, workload: 10 }
  });
  for (const value of [staff, admin, customer]) {
    await connection.collection('users').insertOne({ _id: new mongoose.Types.ObjectId(value.userId), ...value });
  }
  const sessionService = {
    authenticate: async req => {
      const id = req.get('x-test-actor');
      if (!id) return null;
      const doc = await connection.collection('users').findOne({ _id: new mongoose.Types.ObjectId(id) });
      return doc ? { ...doc, userId: id, expiresAt: clock() + 60000 } : null;
    },
    verifyCsrf: async (_actor, token) => token === 'csrf-ok'
  };
  const routingProvider = {
    cacheTtlMs: 0,
    validatePoints: () => {},
    matrix: async points => {
      const map = new Map();
      for (const a of points) {
        for (const b of points) {
          const same = a[0] === b[0] && a[1] === b[1];
          const unverified = a[0] === 105.99 || b[0] === 105.99;
          map.set(edgeKey(a, b), same ? 0 : unverified ? null : 10);
        }
      }
      return { map, recordedAt: new Date(clock()), source: 'TEST_ROUTING' };
    }
  };
  runtime = employeeSchedulingRuntimeModule({
    connection,
    config: { auth: { enabled: true }, ai: { enabled: true } },
    clock,
    sessionService,
    env: { EMPLOYEE_SCHEDULING_ENABLED: 'true', VISIT_TRAVEL_ENABLED: 'false' }
  });
  // Rebuild app around dispatch with test routingProvider wired into createOperationalRanker
  const testDispatch = createEmployeeDispatchService({
    repository: runtime.repository,
    clock,
    carePlans: runtime.carePlans,
    ranker: createOperationalRanker({ connection, routingProvider, clock })
  });
  app = express();
  app.use(express.json(), requestId);
  app.get('/test/dispatch/:id', async (req, res, next) => {
    try { res.json({ data: await testDispatch.details(await sessionService.authenticate(req), req.params.id) }); } catch (e) { next(e); }
  });
  app.get('/test/candidates/:id', async (req, res, next) => {
    try { res.json({ data: await testDispatch.previewCandidates(await sessionService.authenticate(req), req.params.id, req.query) }); } catch (e) { next(e); }
  });
  app.post('/test/invite/:id', async (req, res, next) => {
    try { res.json({ data: await testDispatch.invite(await sessionService.authenticate(req), req.params.id, req.body, req.get('idempotency-key')) }); } catch (e) { next(e); }
  });
  app.use(errorHandler(() => {}));
  runtime.rankedDispatch = testDispatch;
}, 120000);

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
}, 30000);

describe('Dispatch Explainable Ranking integration (ADMIN & STAFF)', () => {
  test('explains 0/17 auto vs 13/17 manual, scores eligible sitters with breakdown, preserves UNAVAILABLE without zeroing, and separates historical snapshot from live policy', async () => {
    const startIso = '2026-11-02T02:00:00Z';
    const lateWindows = Array.from({ length: 5 }, (_, i) => ({ weekday: i + 1, startLocalTime: '13:00', endLocalTime: '17:00' }));

    // 17 sitters in DISTRICT_THACH_THAT mimicking production scenario:
    // - 2 blocked by missing contract (CONTRACT_REQUIRED: 2)
    await createSitter({ name: 'NoContract 1', hasContract: false });
    await createSitter({ name: 'NoContract 2', hasContract: false });
    // - 1 blocked by species mismatch (PET_CAPABILITY_MISMATCH: 1)
    await createSitter({ name: 'CatOnly 1', species: ['CAT'] });
    // - 1 blocked by outside working hours PART_TIME (OUTSIDE_WORKING_HOURS: 1)
    await createSitter({ name: 'PartTimeOutside 1', employmentType: 'PART_TIME', workWindows: lateWindows });
    // - 5 sitters in working hours with missing origin -> manual eligible (INVITE/DIRECT), auto rejected (DAY_ORIGIN_MISSING: 5)
    for (let i = 0; i < 5; i++) {
      await createSitter({ name: `ManualOutsideNoOrigin ${i + 1}`, employmentType: 'FULL_TIME', hasOrigin: false, workWindows: windows });
    }
    // - 8 manual eligible with unverified route (routeMinutes: null -> auto rejected TRAVEL_REVIEW_REQUIRED: 8)
    const eightSitters = [];
    for (let i = 0; i < 8; i++) {
      // Wait: if we give them origin [105.99, 21.03] or null route in matrix:
      const s = await createSitter({ name: `Sitter ${i + 1}`, employmentType: 'FULL_TIME', hasOrigin: true, routeMinutes: null });
      eightSitters.push(s);
    }

    // Set 1 of the 8 sitters to have verified route & outcomes so we have both SCORED and TRAVEL/ROUTE UNAVAILABLE in the 13 manual pool!
    await connection.collection('aisitterprofiles').updateOne(
      { userId: new mongoose.Types.ObjectId(eightSitters[0].userId) },
      { $set: { 'starts.$[].point': sitterOriginPoint } }
    );
    // Keep others using [105.99, 21.03] where routing returns null route (so auto TRAVEL_REVIEW_REQUIRED: 7 and 1 scored, OR test exact 0/17 first)
    // First test exact 0/17 auto before adding route for eightSitters[0]:
    const row = await createVisit({ start: startIso });
    const visitId = String(row._id);

    // Role checks: CUSTOMER forbidden (403), ADMIN and STAFF allowed (200)
    await request(app).get(`/test/candidates/${visitId}?startAt=${startIso}&mode=MANUAL`).set('x-test-actor', customer.userId).expect(403);
    const adminAuto = await request(app).get(`/test/candidates/${visitId}?startAt=${startIso}`).set('x-test-actor', admin.userId).expect(200);
    expect(adminAuto.body.data.items).toEqual([]);
    expect(adminAuto.body.data.diagnostics).toMatchObject({
      registered: 17,
      eligible: 0,
      rejected: expect.objectContaining({
        CONTRACT_REQUIRED: 2,
        PET_CAPABILITY_MISMATCH: 1,
        OUTSIDE_WORKING_HOURS: 1,
        DAY_ORIGIN_MISSING: 5,
        TRAVEL_REVIEW_REQUIRED: 8
      })
    });

    const staffManual = await request(app).get(`/test/candidates/${visitId}?startAt=${startIso}&mode=MANUAL`).set('x-test-actor', staff.userId).expect(200);
    expect(staffManual.body.data.items).toHaveLength(13);
    expect(staffManual.body.data.blocked).toHaveLength(4);
    expect(staffManual.body.data.diagnostics).toMatchObject({ registered: 17, eligible: 13 });
    expect(staffManual.body.data.evaluation).toMatchObject({
      mode: 'MANUAL',
      visitVersion: 0,
      modelVersion: null
    });
    expect(staffManual.body.data.blocked[0]).toMatchObject({
      eligibility: { mode: 'MANUAL', eligible: false },
      ranking: { status: 'NOT_EVALUATED', score: null, rank: null }
    });

    // Now seed historical outcomes + route for eightSitters[0] and save historical dispatchRanking under policy v1, then approve policy v2
    await matching.SitterVisitOutcome.create({
      visitId: oid(),
      sitterId: new mongoose.Types.ObjectId(eightSitters[0].userId),
      serviceId,
      petIds: [oid()],
      species: ['DOG'],
      occurredAt: new Date(clock() - 86400000),
      resolution: 'COMPLETED',
      rating: 5,
      onTime: true,
      verifiedBy: new mongoose.Types.ObjectId(staff.userId),
      sourceRef: 'test-verified-1'
    });
    await connection.collection('airoutingmatrixes').bulkWrite([
      { updateOne: { filter: { key: edgeKey(sitterOriginPoint.coordinates, visitPoint.coordinates) }, update: { $set: { minutes: 10, source: 'OSRM_STATIC_ROAD_ETA', recordedAt: new Date(clock()), expiresAt: new Date('2026-12-30T00:00:00Z') } }, upsert: true } },
      { updateOne: { filter: { key: edgeKey(visitPoint.coordinates, sitterOriginPoint.coordinates) }, update: { $set: { minutes: 10, source: 'OSRM_STATIC_ROAD_ETA', recordedAt: new Date(clock()), expiresAt: new Date('2026-12-30T00:00:00Z') } }, upsert: true } }
    ]);
    await connection.collection('visits').updateOne({ _id: row._id }, {
      $set: {
        dispatchRanking: {
          at: new Date('2026-10-30T02:00:00Z'),
          startAt: row.startAt,
          endAt: row.endAt,
          areaCode,
          minimumRequested: 5,
          eligibleCount: 1,
          invitedCount: 0,
          policyVersion: 1,
          candidates: [{ sitterId: eightSitters[0].userId, rank: 1, score: 85.4, invited: false }]
        }
      }
    });
    await matching.SitterRankingPolicy.create({
      version: 2,
      status: 'APPROVED',
      effectiveAt: new Date('2026-10-30T00:00:00Z'),
      approvedAt: new Date('2026-10-30T00:00:00Z'),
      approvalSource: 'TEST_POLICY_V2',
      reason: 'Custom weights',
      weights: { fit: 40, travel: 20, quality: 15, reliability: 15, workload: 10 }
    });

    const detailsRes = await request(app).get(`/test/dispatch/${visitId}`).set('x-test-actor', staff.userId).expect(200);
    expect(detailsRes.body.data.dispatchReviewAt).toBe('2026-10-30T03:00:00.000Z');
    expect(detailsRes.body.data.dispatchRanking.policyVersion).toBe(1);

    const evaluatedRes = await request(app).get(`/test/candidates/${visitId}?startAt=${startIso}&mode=MANUAL`).set('x-test-actor', staff.userId).expect(200);
    expect(evaluatedRes.body.data.evaluation).toMatchObject({
      mode: 'MANUAL',
      policyVersion: 2,
      modelVersion: null,
      rankingStatus: 'PARTIAL',
      scoredCount: 8,
      unavailableCount: 5
    });
    const scoredTop = evaluatedRes.body.data.items.find(item => item.sitterId === eightSitters[0].userId);
    expect(scoredTop.ranking.status).toBe('SCORED');
    expect(scoredTop.ranking.rank).toBe(1);
    expect(scoredTop.ranking.policyVersion).toBe(2);
    expect(scoredTop.ranking.breakdown).toHaveLength(5);
    const noOriginCandidate = evaluatedRes.body.data.items.find(item => item.displayName.startsWith('ManualOutsideNoOrigin'));
    expect(noOriginCandidate.ranking).toMatchObject({ status: 'UNAVAILABLE', score: null, rank: null, unavailableReason: 'DAY_ORIGIN_MISSING' });

    // Direct assign over HTTP succeeds for FULL_TIME in-hours sitter
    const assignRes = await request(app)
      .post(`/test/invite/${visitId}`)
      .set('x-test-actor', admin.userId)
      .set('idempotency-key', `assign-${visitId}`)
      .send({ sitterId: eightSitters[0].userId, expectedVersion: 0, expectedAction: 'DIRECT_ASSIGN' })
      .expect(200);
    expect(assignRes.body.data).toMatchObject({ state: 'ASSIGNED', sitterId: eightSitters[0].userId, version: 1 });
  }, 60000);

  test('falls back safely when ranker errors or times out without dropping selectable sitters', async () => {
    const sitter = await createSitter({ name: 'Fallback Eligible', employmentType: 'FULL_TIME', area: 'DISTRICT_HOAN_KIEM' });
    const row = await createVisit({ start: '2026-11-03T02:00:00Z', area: 'DISTRICT_HOAN_KIEM' });
    const errorDispatch = createEmployeeDispatchService({
      repository: runtime.repository,
      clock,
      ranker: async () => { throw new Error('Ranker crashed'); }
    });
    const res = await errorDispatch.previewCandidates(staff, String(row._id), { startAt: row.startAt.toISOString(), mode: 'MANUAL' });
    expect(res.items.map(i => i.sitterId)).toContain(sitter.userId);
    expect(res.evaluation).toMatchObject({
      mode: 'MANUAL',
      rankingStatus: 'FALLBACK',
      fallbackReason: 'RANKER_UNAVAILABLE'
    });
    expect(res.items[0].ranking).toMatchObject({
      status: 'FALLBACK',
      score: null,
      rank: null,
      unavailableReason: 'RANKER_UNAVAILABLE'
    });
  });
  test('M2 preview and simultaneous invitation retain seven points and private feature evidence', async () => {
    const start = '2026-11-04T02:00:00Z';
    const area = 'DISTRICT_HOAN_KIEM';
    const person = await createSitter({ name: 'M2 eligible', area });
    const row = await createVisit({ start, area });
    // Same departure and destination avoid requiring a live provider at the invitation gate.
    await connection.collection('visits').updateOne({ _id: row._id }, { $set: { 'snapshots.point': sitterOriginPoint } });
    await matching.SitterRankingPolicy.create(newSurveyPolicy(3, new Date(clock())));
    const preview = await request(app).get(`/test/candidates/${row._id}?startAt=${start}&mode=MANUAL`)
      .set('x-test-actor', staff.userId).expect(200);
    const selected = preview.body.data.items.find(item => item.sitterId === person.userId);
    expect(selected.ranking).toMatchObject({ status: 'SCORED', policyVersion: 3 });
    expect(selected.ranking.breakdown).toHaveLength(7);
    expect(selected.ranking.breakdown.reduce((n, line) => n + line.points, 0)).toBeCloseTo(selected.ranking.score, 9);
    const invited = await request(app).post(`/test/invite/${row._id}`).set('x-test-actor', staff.userId)
      .set('idempotency-key', 'm2-invite-' + row._id).send({ expectedVersion: 0 });
    expect(invited.body.error).toBeUndefined();
    expect(invited.status).toBe(200);
    const saved = await connection.collection('visits').findOne({ _id: row._id });
    expect(saved.dispatchRanking.featureVersion).toBe('PWC_MATCH_FEATURES_V2');
    expect(saved.dispatchRanking.candidates[0].breakdown).toHaveLength(7);
    expect(saved.sitterId).toBeNull();
    const offer = await connection.collection('employeevisitoffers').findOne({ visitId: row._id, sitterId: person.userId });
    expect(offer.state).toBe('PENDING');
    expect(Object.keys(offer.featureSnapshot.features)).toHaveLength(7);
  });
});
