import { digest } from '../../src/validators/pet-care.validator.js';
import { createSitterCapabilityService } from '../../src/services/sitter-capability.service.js';
import { createOperationalRanker } from '../../src/services/sitter-matching/operational-ranker.service.js';
import { beforeAll, afterAll, describe, test, expect } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import { employeeSchedulingRuntimeModule } from '../../src/routes/employee-scheduling.routes.js';
import { provisionEmployeeScheduling } from '../../src/services/employee-scheduling/scheduling-storage.service.js';
import { recordEmployeeServiceCompletion } from '../../src/services/payroll/completion-payroll-source.service.js';
import { payrollModels } from '../../src/models/payroll.model.js';
import { provisionFinanceSources } from '../../src/services/settlements/source-provisioning.js';
import { CHECKOUT_POLICY_VERSION } from '../../src/services/booking-proposals/checkout-snapshot.service.js';
import { requestId, errorHandler } from '../../src/middlewares/http.js';
import { createBookingFinanceSourceService } from '../../src/services/settlements/booking-finance-source.service.js';
import { createAiRepository } from '../../src/services/sitter-matching/matching.repository.js';
import { createVisitTravelService } from '../../src/services/employee-scheduling/visit-travel.service.js';
import { createVisitRemindersService } from '../../src/services/employee-scheduling/visit-reminders.service.js';
import { edgeKey } from '../../src/services/sitter-matching/routing.service.js';
import { createMongoCustomerReviewRepository } from '../../src/services/reviews/mongo-customer-review.repository.js';
import { createReviewService } from '../../src/services/reviews/review.service.js';
import { createReviewRouter } from '../../src/routes/review.routes.js';
import { createPayrollService } from '../../src/services/payroll/payroll.service.js';
import { employeePayrollPolicyResolver } from '../../src/constants/employee-payroll-policy.js';
import { createEmployeeDispatchService } from '../../src/services/employee-scheduling/employee-dispatch.service.js';
import { createEmployeeScheduleRepository } from '../../src/services/employee-scheduling/employee-schedule.repository.js';
import { financeSourceRuntime } from '../../src/routes/finance-source-runtime.js';
import sharp from 'sharp';
import { privateImageModule } from '../../src/routes/private-image.routes.js';
import { privateImageModels } from '../../src/models/private-image.model.js';
import { createPrivateImageService } from '../../src/services/private-image.service.js';
import { requireSession, requireCsrf } from '../../src/middlewares/session.js';
import { createBookingDetailsService } from '../../src/services/booking-proposals/booking-details.service.js';
import { createBookingCheckoutService } from '../../src/services/booking-proposals/booking-checkout.service.js';
import { reasonsOfVisit } from '../../src/services/employee-scheduling/needs-action.service.js';
import { finalizeExceptionalBooking } from '../../src/services/employee-scheduling/booking-terminal.service.js';
import { createVisitClosureService } from '../../src/services/employee-scheduling/visit-closure.service.js';
import { readDirectedSitterPage } from '../../src/services/booking-proposals/directed-sitter-directory.service.js';
import { createMongoSitterProfileRepository } from '../../src/services/dashboards/mongo-sitter-profile.repository.js';
import { createSitterProfileService } from '../../src/services/dashboards/sitter-profile.service.js';
import { createSitterListService } from '../../src/services/dashboards/sitter-list.service.js';
import { workflowHash } from '../../src/services/care/workflow-snapshot.service.js';
import { isReleasedAfterWithdrawal, releaseSuspendedSitterWork } from '../../src/services/employee-scheduling/visit-withdrawal.service.js';

const oid = () => new mongoose.Types.ObjectId(), clock = () => Date.parse('2026-10-30T03:00:00Z');
const actor = role => ({ userId: String(oid()), state: 'ACTIVE', roles: [role], authEpoch: 0 });
const staff = actor('STAFF'), customer = actor('CUSTOMER');
const windows = Array.from({ length: 7 }, (_, index) => ({ weekday: index + 1, startLocalTime: '08:00', endLocalTime: '18:00' }));
let replica, connection, module, app, payroll, reviewApp, payrollService, sessionService, reviewNow = clock();
const serviceId = oid();
beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_employee_scheduling' }).asPromise();
  await provisionFinanceSources(connection); await provisionEmployeeScheduling(connection); payroll = payrollModels(connection);
  for (const model of Object.values(payroll)) { await model.createCollection(); await model.createIndexes(); }
  for (const value of [staff, customer]) await connection.collection('users').insertOne({ _id: new mongoose.Types.ObjectId(value.userId), ...value });
  sessionService = { authenticate: async req => {
    const user = req.get('x-test-actor'); if (!user) return null;
    const record = await connection.collection('users').findOne({ _id: new mongoose.Types.ObjectId(user) });
    return record ? { ...record, userId: user, expiresAt: clock() + 60000 } : null;
  }, verifyCsrf: async (_actor, token) => token === 'synthetic-csrf' };
  module = employeeSchedulingRuntimeModule({ connection, config: { auth: { enabled: true } }, clock, sessionService, env: { EMPLOYEE_SCHEDULING_ENABLED: 'true', VISIT_TRAVEL_ENABLED: 'true', EMPLOYEE_DISPATCH_AGENT_ENABLED: 'true' } });
  payrollService = createPayrollService({ connection, policy: employeePayrollPolicyResolver, clock });
  app = express(); app.use(express.json(), requestId); app.use(module.mount, module.router); app.use(errorHandler(() => {}));
  const reviewClock = () => reviewNow;
  const reviews = createReviewService({ repository: createMongoCustomerReviewRepository({ connection }), clock: reviewClock });
  reviewApp = express(); reviewApp.use(express.json(), requestId);
  reviewApp.use('/reviews', createReviewRouter({ service: reviews, clock: reviewClock, sessionService: {
    ...sessionService, authenticate: async req => { const value = await sessionService.authenticate(req); return value && { ...value, expiresAt: reviewNow + 60000 }; }
  } })); reviewApp.use(errorHandler(() => {}));
  for (const model of Object.values(connection.models)) { await model.createCollection(); await model.createIndexes(); }
}, 600000);
afterAll(async () => { await connection?.close(); await replica?.stop(); }, 30000);

test.each([undefined, 'false', 'true'])('dispatch reports travel capability for VISIT_TRAVEL_ENABLED=%s', async flag => {
  const runtime = employeeSchedulingRuntimeModule({
    connection, config: { auth: { enabled: true } }, clock, sessionService,
    env: { EMPLOYEE_SCHEDULING_ENABLED: 'true', VISIT_TRAVEL_ENABLED: flag }
  });
  const server = express();
  server.use(requestId);
  server.use(runtime.mount, runtime.router);
  server.use(errorHandler(() => {}));

  const result = await request(server).get(`${runtime.mount}/dispatch`).set('x-test-actor', staff.userId).expect(200);
  expect(result.body.data).toMatchObject({ visitTravelEnabled: flag === 'true', items: expect.any(Array) });
  await request(server).get(`${runtime.mount}/travel-visits`).set('x-test-actor', staff.userId)
    .expect(flag === 'true' ? 200 : 404);
});

test.each(['candidates', 'reassignment'])('UC-31 %s allows 30 reads per Staff across visits, then sends 429 with Retry-After', async endpoint => {
  const firstStaff = actor('STAFF'), secondStaff = actor('STAFF'), holder = actor('PET_SITTER');
  const users = [firstStaff, secondStaff, holder];
  for (const value of users) {
    await connection.collection('users').insertOne({ _id: new mongoose.Types.ObjectId(value.userId), ...value });
  }
  const rows = [await visit(), await visit({ start: '2026-11-03T02:00:00Z' })];
  try {
    if (endpoint === 'reassignment') {
      for (const row of rows) {
        await connection.collection('visits').updateOne({ _id: row._id }, {
          $set: { state: 'ASSIGNED', sitterId: new mongoose.Types.ObjectId(holder.userId) }
        });
        await connection.collection('bookings').updateOne({ _id: row.bookingId }, { $set: { state: 'ASSIGNED' } });
      }
    }
    const read = (row, who) => request(app).get(`${module.mount}/visits/${row._id}/${endpoint}`)
      .set('x-test-actor', who.userId)
      .query(endpoint === 'candidates' ? { startAt: row.startAt.toISOString(), mode: 'MANUAL' } : {});
    let lastAllowed;
    for (let index = 0; index < 30; index++) {
      lastAllowed = await read(rows[index % rows.length], firstStaff).expect(200);
    }
    expect(lastAllowed.headers.ratelimit).toContain('r=0');
    const blocked = await read(rows[0], firstStaff).expect(429);
    const retryAfter = Number(blocked.headers['retry-after']);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect(blocked.headers['ratelimit-policy']).toMatch(/q=30;\s*w=60/);
    await read(rows[1], secondStaff).expect(200);
  } finally {
    await connection.collection('users').deleteMany({ _id: { $in: users.map(value => new mongoose.Types.ObjectId(value.userId)) } });
    await connection.collection('visits').deleteMany({ _id: { $in: rows.map(row => row._id) } });
    await connection.collection('bookings').deleteMany({ _id: { $in: rows.map(row => row.bookingId) } });
    await connection.collection('pets').deleteMany({ _id: { $in: rows.flatMap(row => row.petIds) } });
  }
});

test('reads only the exact invitation owned by the signed-in sitter', async () => {
  const assigned = await employee(), other = await employee();
  const visitId = oid(), declined = oid(), pending = oid();
  const offer = { visitId, sitterId: assigned.userId, deadline: new Date(clock() + 60000), version: 1,
    offeredAt: new Date(clock()), serviceName: 'Chăm sóc thử', areaCode: 'TEST-AREA',
    startAt: new Date(clock() + 3600000), endAt: new Date(clock() + 7200000) };
  await connection.collection('employeevisitoffers').insertMany([
    { ...offer, _id: declined, state: 'DECLINED' }, { ...offer, _id: pending, state: 'PENDING' }
  ]);
  const url = '/api/v1/employee-scheduling/offers/' + declined;
  const result = await request(app).get(url).set('x-test-actor', assigned.userId).expect(200);
  expect(result.body.data).toMatchObject({ id: String(declined), visitId: String(visitId), state: 'DECLINED', canRespond: false });
  await request(app).get(url).set('x-test-actor', other.userId).expect(404);
  await request(app).get('/api/v1/employee-scheduling/offers/' + visitId).set('x-test-actor', assigned.userId).expect(404);
  await request(app).get(url).set('x-test-actor', customer.userId).expect(403);
});

test('IT-FE14-UC46-04 customer confirmation to sitter acceptance, private evidence, checklist and customer progress persists over HTTP', async () => {
  const otherCustomer = actor('CUSTOMER');
  await connection.collection('users').insertOne({ _id: new mongoose.Types.ObjectId(otherCustomer.userId), ...otherCustomer });
  const sitter = await employee(), row = await visit({ start: '2026-10-30T02:00:00Z', requestedSitterId: sitter.userId });
  const walkService = oid();
  await connection.collection('services').insertOne({ _id: walkService, code: 'dog-walking' });
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { 'snapshots.checklistItemIds': ['pet-condition'] } });
  const adminUser = actor('ADMIN'), saleStaff = actor('SALE_STAFF'), otherSitter = actor('PET_SITTER');
  const session = { authenticate: async req => {
    const record = [sitter, customer, staff, adminUser, saleStaff, otherSitter, otherCustomer].find(value => value.userId === req.get('x-test-actor'));
    return record && { ...record, expiresAt: clock() + 60000 };
  }, verifyCsrf: async (_actor, token) => token === 'synthetic-csrf' };
  const bytes = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#38a178' } }).png().toBuffer();
  const stored = new Map();
  for (const model of Object.values(privateImageModels(connection))) { await model.createCollection(); await model.createIndexes(); }
  const images = privateImageModule({ connection, secret: 'synthetic-private-media-secret-32-chars', maxImagesPerUser: 10,
    requireAuthenticated: requireSession(session, { clock }), csrf: requireCsrf(session),
    media: { upload: async value => stored.set(value.storageRef, value), read: async value => stored.get(value.storageRef) } });
  const finance = financeSourceRuntime({ connection, config: { auth: { enabled: true, tokenSecret: 'synthetic-cursor-secret-at-least-32-chars' } },
    env: { FINANCE_SOURCES_ENABLED: 'true', EMPLOYEE_SCHEDULING_ENABLED: 'true', VISIT_TRAVEL_ENABLED: 'true' },
    sessionService: session, clock });
  const server = express(); server.use(express.json(), requestId); server.use(images.mount, images.router);
  server.use('/api/v1', finance.router); server.use(module.mount, module.router); server.use(errorHandler(() => {}));
  const headers = (who, key = 'synthetic-dog-walk') => ({ 'x-test-actor': who.userId, 'x-csrf-token': 'synthetic-csrf', 'Idempotency-Key': key, Host: 'localhost', Origin: 'http://localhost' });
  const root = '/api/v1/employee-scheduling';
  const proposed = await request(server).post(`${root}/visits/${row._id}/schedule-proposals`).set(headers(staff, 'synthetic-propose-care'))
    .send({ expectedVersion: 0, startAt: '2026-10-30T03:15:00Z' }).expect(200);
  const proposal = proposed.body.data;
  const confirmation = { expectedVersion: 0, selectedSlot: proposal.slots[0] };
  const grooming = await connection.collection('groomingappointments').insertOne({
    status: 'BOOKED',
    slot: { startAt: new Date(confirmation.selectedSlot.startAt), endAt: new Date(confirmation.selectedSlot.endAt) },
    pets: [{ petId: String(row.petIds[0]), status: 'BOOKED', durationMinutes: 30 }]
  });
  const conflict = await request(server).post(`${root}/proposals/${proposal.id}/confirmation`).set(headers(customer, 'synthetic-confirm-care'))
    .send(confirmation).expect(409);
  expect(conflict.body.error.code).toBe('VISIT_SCHEDULE_OVERLAP');
  expect(await connection.collection('visits').findOne({ _id: row._id })).toMatchObject({ startAt: row.startAt, version: 0 });
  await connection.collection('groomingappointments').deleteOne({ _id: grooming.insertedId });
  const confirmed = await request(server).post(`${root}/proposals/${proposal.id}/confirmation`).set(headers(customer, 'synthetic-confirm-care')).send(confirmation).expect(200);
  const replay = await request(server).post(`${root}/proposals/${proposal.id}/confirmation`).set(headers(customer, 'synthetic-confirm-care')).send(confirmation).expect(200);
  expect(replay.body.data).toEqual(confirmed.body.data);
  await request(server).post(`${root}/offers/${confirmed.body.data.offer.id}/acceptances`).set(headers(sitter, 'synthetic-accept-care')).send({ expectedVersion: 0 }).expect(200);
  const pendingOffers = (await request(server).get(root+'/offers?state=PENDING').set(headers(sitter,'synthetic-pending')).expect(200)).body.data;
  const historyOffers = (await request(server).get(root+'/offers?state=HISTORY').set(headers(sitter,'synthetic-history')).expect(200)).body.data;
  expect(pendingOffers.items.every(offer=>offer.state==='PENDING')).toBe(true);
  expect(historyOffers.items.some(offer=>offer.state==='ACCEPTED')).toBe(true);
  expect(historyOffers.items.every(offer=>offer.state!=='PENDING')).toBe(true);
  const endpoint = `/api/v1/visits/${row._id}`;
  const summary = await request(server).get(endpoint + '/assigned-summary').set(headers(sitter, 'synthetic-summary')).expect(200);
  expect(summary.body.data).toMatchObject({ visitId: String(row._id), state: 'ASSIGNED', serviceAddress: 'Synthetic private facility' });
  expect(summary.headers['cache-control']).toBe('private, no-store');
  expect(summary.body.data.location).toBe(row.location);
  expect(Object.keys(summary.body.data).sort()).toEqual([
    'customerDisplayName', 'endAt', 'location', 'serviceAddress', 'serviceAreaLabel', 'serviceName', 'startAt', 'state', 'visitId'
  ]);
  await request(server).get(endpoint + '/assigned-summary').set(headers(customer, 'synthetic-summary-denied')).expect(403);
  let current = (await request(server).get(`${endpoint}/execution`).set(headers(sitter, 'synthetic-read-care')).expect(200)).body.data;
  const upload = async key => (await request(server).post(images.mount).set(headers(sitter, key)).set('Content-Type', 'image/png').send(bytes).expect(201)).body.data.id;
  const mediaIn = await upload('synthetic-private-care-in');
  await request(server).get(images.mount+'/'+mediaIn+'/content').set(headers(customer,'synthetic-unbound-denied')).expect(404);
  const walkEndpoint = `${root}/visits/${row._id}/dog-walk`;
  const showWalk = who => request(server).get(walkEndpoint).set(headers(who));
  const startWalk = () => request(server).post(walkEndpoint).set(headers(sitter)).send({ action: 'START', expectedVersion: 0 });
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { serviceId: walkService } });
  await startWalk().expect(409);
  const input = { expectedVersion: current.version, mediaId: mediaIn };
  const checkedIn = await request(server).post(`${endpoint}/check-ins`).set(headers(sitter, 'synthetic-check-in-care')).send(input).expect(200);
  const repeated = await request(server).post(`${endpoint}/check-ins`).set(headers(sitter, 'synthetic-check-in-care')).send(input).expect(200);
  expect(repeated.body.data).toEqual(checkedIn.body.data);
  expect(await connection.collection('visits').findOne({ _id: row._id })).toMatchObject({
    state: 'IN_PROGRESS', version: checkedIn.body.data.version, checkInAt: new Date(clock()),
    evidenceRefs: [{ mediaId: mediaIn }]
  });
  expect(await connection.collection('notifications').findOne({
    recipientId: customer.userId,
    eventType: 'VisitCHECK_IN'
  })).toMatchObject({
    role: 'CUSTOMER',
    channel: 'IN_APP',
    deepLink: `/account/bookings/${row.bookingId}/visits/${row._id}`
  });
  expect((await request(server).get(endpoint + '/execution').set(headers(sitter)).expect(200)).body.data.walkLocationAvailable).toBe(true);
  await showWalk(otherCustomer).expect(404);
  await showWalk(staff).expect(403);
  const started = (await startWalk().expect(200)).body.data;
  expect(started).toMatchObject({ available: true, sharing: true, location: null });
  const sample = { sessionId: started.sessionId, coordinates: [105.85, 21.01], accuracyMeters: 10,
    observedAt: new Date(clock()).toISOString() };
  const updateWalk = body => request(server).put(walkEndpoint + '/location').set(headers(sitter)).send(body);
  await updateWalk({ ...sample, observedAt: new Date(clock() - 1).toISOString() }).expect(409);
  await updateWalk(sample).expect(200);
  await updateWalk(sample).expect(409);
  const latest = { ...sample, coordinates: [105.86, 21.02], observedAt: new Date(clock() + 1).toISOString() };
  await updateWalk(latest).expect(200);
  const live = (await showWalk(customer).expect(200).expect('Cache-Control', 'private, no-store')).body.data;
  expect(live).toMatchObject({ fresh: true, location: { coordinates: latest.coordinates } });
  expect(live.homeCoordinates).toEqual(row.snapshots.point.coordinates);
  expect(live.sessionId).toBeUndefined();

  const checkout = createBookingCheckoutService({ connection, clock });
  expect((await checkout.read(customer, String(row.bookingId))).careShifts[0]).toMatchObject({ state: 'IN_PROGRESS', checkInAt: new Date(clock()), checkOutAt: null });
  const mediaOut = await upload('synthetic-private-care-out');
  await request(server).post(`${endpoint}/check-outs`).set(headers(sitter, 'synthetic-out-before-checklist')).send({ expectedVersion: checkedIn.body.data.version, mediaId: mediaOut }).expect(409);
  const checklist = { expectedVersion: checkedIn.body.data.version, items: [{ itemId: 'pet-condition', status: 'DONE' }] };
  await request(server).patch(`${endpoint}/checklists`).set(headers(sitter, 'synthetic-checklist-note-invalid'))
    .send({ ...checklist, customerNote: 'x'.repeat(2001) }).expect(422);
  const customerNote = 'Milo đã ăn hết phần ăn và uống đủ nước.';
  const saved = await request(server).patch(`${endpoint}/checklists`).set(headers(sitter, 'synthetic-checklist-care'))
    .send({ ...checklist, customerNote: ` ${customerNote} ` }).expect(200);
  expect(await connection.collection('visits').findOne({ _id: row._id })).toMatchObject({
    state: 'IN_PROGRESS', version: saved.body.data.version, customerNote,
    checklist: [{ itemId: 'pet-condition', status: 'DONE' }]
  });
  current = (await request(server).get(`${endpoint}/execution`).set(headers(sitter, 'synthetic-read-care')).expect(200)).body.data;
  expect(current.checklist).toEqual([{ itemId: 'pet-condition', status: 'DONE' }]);
  expect(current.customerNote).toBe(customerNote);
  await request(server).post(`${endpoint}/check-outs`).set(headers(sitter, 'synthetic-check-out-blank-note'))
    .send({ expectedVersion: saved.body.data.version, mediaId: mediaOut, customerNote: '   ' })
    .expect(422)
    .expect(res => expect(res.body.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      messageCode: 'MSG01',
      fieldErrors: { customerNote: 'Trường này là bắt buộc.' }
    }));
  expect((await connection.collection('visits').findOne({ _id: row._id })).state).toBe('IN_PROGRESS');
  await request(server).post(`${endpoint}/check-outs`).set(headers(sitter, 'synthetic-check-out-care')).send({ expectedVersion: saved.body.data.version, mediaId: mediaOut }).expect(200);
  expect(await connection.collection('visits').findOne({ _id: row._id })).toMatchObject({
    state: 'COMPLETED', version: saved.body.data.version + 1, checkInAt: new Date(clock()), checkOutAt: new Date(clock()),
    evidenceRefs: [{ mediaId: mediaIn }, { mediaId: mediaOut }]
  });
  expect((await showWalk(customer).expect(200)).body.data).toMatchObject({ available: false, location: null });
  expect(await connection.collection('employeevisittravels').findOne({ _id: 'dog-walk:' + row._id })).toBeNull();
  await updateWalk(latest).expect(409);
  expect((await checkout.read(customer, String(row.bookingId))).careShifts[0]).toMatchObject({ state: 'COMPLETED', checkOutAt: new Date(clock()) });
  const report = await checkout.read(customer, String(row.bookingId));
  expect(report.state).toBe('COMPLETED');
  expect(report.details.visits[0].customerNote).toBe(customerNote);
  await expect(checkout.read(actor('CUSTOMER'), String(row.bookingId))).rejects.toMatchObject({ status: 404 });
  expect(stored.size).toBe(2);
  const finalRead = (await request(server).get(`${endpoint}/execution`).set(headers(sitter, 'synthetic-read-final')).expect(200)).body.data;
  expect(finalRead.evidence).toEqual([{kind:'CHECK_IN',mediaId:mediaIn},{kind:'CHECK_OUT',mediaId:mediaOut}]);
  await request(server).get(images.mount+'/'+mediaIn+'/content').set(headers(otherCustomer,'synthetic-other-customer')).expect(404);
  expect(Date.parse(finalRead.checkInOpensAt)).toBe(Date.parse(finalRead.startAt)-1800000);
  await request(server).get(images.mount+'/'+mediaIn+'/content').set(headers(customer,'synthetic-customer-image')).expect(200).expect('Cache-Control','private, no-store');
  await request(server).get(images.mount+'/'+mediaIn+'/content').set(headers(staff,'synthetic-staff-checkin-image')).expect(200).expect('Cache-Control','private, no-store');
  await request(server).get(images.mount+'/'+mediaOut+'/content').set(headers(staff,'synthetic-staff-checkout-image')).expect(200).expect('Cache-Control','private, no-store');
  await request(server).get(images.mount+'/'+mediaIn+'/content').set(headers(adminUser,'synthetic-admin-checkin-image')).expect(200).expect('Cache-Control','private, no-store');
  await request(server).get(images.mount+'/'+mediaOut+'/content').set(headers(adminUser,'synthetic-admin-checkout-image')).expect(200).expect('Cache-Control','private, no-store');
  await request(server).get(images.mount+'/'+mediaIn+'/content').set(headers(saleStaff,'synthetic-sale-checkin-image')).expect(404);
  await request(server).get(images.mount+'/'+mediaOut+'/content').set(headers(saleStaff,'synthetic-sale-checkout-image')).expect(404);
  await request(server).get(images.mount+'/'+mediaIn+'/content').set(headers(otherSitter,'synthetic-other-sitter-checkin-image')).expect(404);
  await request(server).get(images.mount+'/'+mediaOut+'/content').set(headers(otherSitter,'synthetic-other-sitter-checkout-image')).expect(404);
  expect(await connection.collection('caremediabindings').countDocuments({ visitId: String(row._id) })).toBe(2);
});

test.each(['legacy', 'versioned'])('ST-BKG-43 saves a complete %s checklist once and replays the first command', async mode => {
  const sitter = await employee({ configure: false, contract: false }), row = await visit({ start: '2026-10-30T02:50:00Z' });
  const sitterId = new mongoose.Types.ObjectId(sitter.userId);
  const tasks = ['feed', 'water'].map(itemId => ({ itemId, label: itemId, required: true }));
  const definition = { title: 'Synthetic workflow', steps: [] };
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: {
    sitterId, state: 'IN_PROGRESS', checkInAt: new Date(clock()),
    'snapshots.checklistItemIds': tasks.map(task => task.itemId),
    ...(mode === 'versioned' ? {
      'snapshots.workflow': { definition, revision: 1, hash: workflowHash(definition) },
      'careInstructions.tasks': tasks
    } : {})
  } });
  const mediaId = String(oid()).padStart(64, '0');
  await connection.collection('privateimages').insertOne({ _id: mediaId, ownerId: sitterId,
    state: 'READY', contentDigest: 'a'.repeat(64), byteLength: 100 });
  const finance = financeSourceRuntime({ connection, config: { auth: { enabled: true, tokenSecret: 'synthetic-cursor-secret-at-least-32-chars' } },
    env: { FINANCE_SOURCES_ENABLED: 'true' }, sessionService, clock });
  const server = express(); server.use(express.json(), requestId);
  server.use('/api/v1', finance.router); server.use(errorHandler(() => {}));
  const url = `/api/v1/visits/${row._id}`;
  const headers = key => ({ 'x-test-actor': sitter.userId, 'x-csrf-token': 'synthetic-csrf',
    'Idempotency-Key': key, Host: 'localhost', Origin: 'http://localhost' });
  const save = (key, input) => request(server).patch(url + '/checklists').set(headers(key)).send(input);
  const checkout = (key, input) => request(server).post(url + '/check-outs').set(headers(key)).send(input);
  const read = async () => (await request(server).get(url + '/execution').set('x-test-actor', sitter.userId).expect(200)).body.data;
  const partial = [{ itemId: 'feed', status: 'DONE' }];
  const body = { expectedVersion: 0, items: [...partial, { itemId: 'water', status: 'SKIPPED', reason: 'Already has fresh water' }] };
  await save('st3-bkg43-incomplete', { ...body, items: partial }).expect(422);
  expect(await read()).toMatchObject({ version: 0, checklist: [], checklistSaved: false });
  await checkout('st3-bkg43-before-save', { expectedVersion: 0, mediaId, customerNote: 'Synthetic note' }).expect(409)
    .expect(response => expect(response.body.error.code).toBe('CHECKLIST_REQUIRED'));

  // A checklist partially saved by the old version can still be finalized once.
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { checklist: partial } });
  expect(await read()).toMatchObject({ version: 0, checklist: partial, checklistSaved: false });

  const keys = ['st3-bkg43-first-client', 'st3-bkg43-second-client'];
  const results = await Promise.all(keys.map(key => save(key, body)));
  expect(results.map(result => result.status).sort()).toEqual([200, 409]);
  const winner = results.findIndex(result => result.status === 200);
  const first = results[winner].body.data;
  expect(first).toMatchObject({ version: 1, state: 'IN_PROGRESS' });
  await save('st3-bkg43-rewrite', { expectedVersion: 1,
    items: [{ itemId: 'feed', status: 'SKIPPED', reason: 'Changed' }, body.items[1]], customerNote: 'Unexpected overwrite' })
    .expect(409).expect(response => expect(response.body.error.code).toBe('CHECKLIST_ALREADY_SAVED'));
  expect(await read()).toMatchObject({ version: 1, checklist: body.items, checklistSaved: true });

  await checkout('st3-bkg43-no-note', { expectedVersion: 1, mediaId }).expect(422)
    .expect(response => expect(response.body.error).toMatchObject({ code: 'VALIDATION_FAILED',
      fieldErrors: { customerNote: 'Trường này là bắt buộc.' } }));
  await save('st3-bkg43-note-first', { expectedVersion: 1, customerNote: ' First note ' }).expect(200);
  await save('st3-bkg43-note-edit', { expectedVersion: 2, customerNote: ' Edited note ' }).expect(200);
  expect((await save(keys[winner], body).expect(200)).body.data).toEqual(first);
  expect(await read()).toMatchObject({ version: 3, checklist: body.items, checklistSaved: true, customerNote: 'Edited note' });
  const checklistEvents = await connection.collection('financesourceevents').countDocuments({
    type: 'VisitCHECKLIST', bookingId: String(row.bookingId)
  });
  expect(checklistEvents).toBe(1);
  await checkout('st3-bkg43-no-photo', { expectedVersion: 3, customerNote: 'Synthetic note' }).expect(422);
  await checkout('st3-bkg43-blank-note', { expectedVersion: 3, mediaId, customerNote: '  ' }).expect(422)
    .expect(response => expect(response.body.error.fieldErrors.customerNote).toBe('Trường này là bắt buộc.'));
  await checkout('st3-bkg43-finish', { expectedVersion: 3, mediaId, customerNote: ' Final note at checkout. ' }).expect(200);
  expect(await read()).toMatchObject({ version: 4, state: 'COMPLETED', checklist: body.items,
    customerNote: 'Final note at checkout.', evidence: [{ kind: 'CHECK_OUT', mediaId }] });
  expect((await save(keys[winner], body).expect(200)).body.data).toEqual(first);
});

test('versioned visit notes are saved by the assigned sitter and visible only in the owning customer report', async () => {
  const sitter = await employee(), otherSitter = await employee();
  const row = await visit({ start: '2026-10-30T02:50:00Z' });
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: {
    state: 'IN_PROGRESS', sitterId: new mongoose.Types.ObjectId(sitter.userId), checkInAt: new Date(clock()),
    'snapshots.workflow': { definition: { title: 'Synthetic workflow', steps: [] }, revision: 1, hash: 'synthetic' }
  } });
  const finance = financeSourceRuntime({ connection, config: { auth: { enabled: true, tokenSecret: 'synthetic-cursor-secret-at-least-32-chars' } },
    env: { FINANCE_SOURCES_ENABLED: 'true' }, sessionService, clock });
  const server = express(); server.use(express.json(), requestId);
  server.use('/api/v1', finance.router); server.use(errorHandler(() => {}));
  const url = `/api/v1/visits/${row._id}`;
  const save = (who, key, payload) => request(server).patch(url + '/checklists')
    .set({ 'x-test-actor': who.userId, 'x-csrf-token': 'synthetic-csrf', 'Idempotency-Key': key, Host: 'localhost', Origin: 'http://localhost' })
    .send(payload);
  const customerNote = 'Đã thay nước sạch cho Milo.';
  const payload = { expectedVersion: 0, customerNote: ` ${customerNote} ` };
  await save(otherSitter, 'synthetic-versioned-note-denied', payload).expect(404);
  await save(sitter, 'synthetic-versioned-note-invalid', { ...payload, customerNote: 'x'.repeat(2001) }).expect(422);
  await save(sitter, 'synthetic-versioned-note-checklist', { ...payload, items: [{ itemId: 'service-scope', status: 'DONE' }] }).expect(409);
  const saved = await save(sitter, 'synthetic-versioned-note-save', payload).expect(200);
  const repeated = await save(sitter, 'synthetic-versioned-note-save', payload).expect(200);
  expect(repeated.body.data).toEqual(saved.body.data);
  const execution = await request(server).get(url + '/execution').set('x-test-actor', sitter.userId).expect(200);
  expect(execution.body.data).toMatchObject({ customerNote, checklist: [], workflow: { mode: 'VERSIONED' } });
  const checkout = createBookingCheckoutService({ connection, clock });
  expect((await checkout.read(customer, String(row.bookingId))).details.visits[0]).toMatchObject({ customerNote, workflow: { mode: 'VERSIONED' } });
  await expect(checkout.read(actor('CUSTOMER'), String(row.bookingId))).rejects.toMatchObject({ status: 404 });
  const staffDetails = await createBookingDetailsService({ connection, clock }).readStaff(staff, String(row.bookingId));
  expect(staffDetails.details.visits[0]).toMatchObject({ customerNote, workflow: { mode: 'VERSIONED' } });
  await save(sitter, 'synthetic-versioned-note-clear', { expectedVersion: saved.body.data.version, customerNote: '' }).expect(200);
  expect((await checkout.read(customer, String(row.bookingId))).details.visits[0]).not.toHaveProperty('customerNote');
  expect((await createBookingDetailsService({ connection, clock }).readStaff(staff, String(row.bookingId))).details.visits[0]).not.toHaveProperty('customerNote');
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: {
    startAt: new Date(clock() - 4 * 3600000), endAt: new Date(clock() - 2 * 3600000 - 1),
    checkInAt: new Date(clock() - 4 * 3600000)
  } });
  const expired = await save(sitter, 'synthetic-versioned-note-expired', {
    expectedVersion: saved.body.data.version + 1, customerNote: 'Synthetic late note'
  }).expect(409);
  expect(expired.body.error.code).toBe('WORKFLOW_WINDOW_CLOSED');
  expect((await connection.collection('visits').findOne({ _id: row._id })).customerNote).toBe('');
});

test('execution read exposes timing and bound evidence while excluding private notes and money', async () => {
  const sitter = await employee(), other = await employee(), row = await visit();
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { sitterId: new mongoose.Types.ObjectId(sitter.userId),
    state: 'ASSIGNED', 'snapshots.checklistItemIds': ['service-scope', 'pet-condition'],
    privateAccessNotes: 'Synthetic private note', evidenceRefs: [{ mediaId: 'a'.repeat(64) }] } });
  const service = createBookingFinanceSourceService({ connection, clock: () => new Date(clock()) });
  const result = await service.readVisit(sitter, String(row._id));
  expect(result).toMatchObject({ visitId: String(row._id), state: 'ASSIGNED', version: 0, checklistItemIds: ['service-scope', 'pet-condition'] });
  expect(Object.keys(result).sort()).toEqual(['visitId', 'state', 'version', 'startAt', 'endAt', 'checkInAt', 'checkOutAt', 'checklistItemIds', 'checklist', 'checklistSaved', 'serverNow', 'checkInOpensAt', 'checkInClosesAt', 'checkOutClosesAt', 'checklistItems', 'evidence', 'serviceName', 'completionAttention', 'closureOutcome', 'workflow'].sort());
  await expect(service.readVisit(other, String(row._id))).rejects.toMatchObject({ status: 404 });
  await expect(service.readVisit(customer, String(row._id))).rejects.toMatchObject({ status: 403 });
  const runtime = financeSourceRuntime({ connection, config: { auth: { enabled: true, tokenSecret: 'synthetic-cursor-secret-at-least-32-chars' } }, env: { FINANCE_SOURCES_ENABLED: 'true' }, clock,
    sessionService: { authenticate: async req => {
      const actors = [sitter, other, customer];
      const actor = actors.find(value => value.userId === req.get('x-test-actor'));
      return actor && { ...actor, expiresAt: clock() + 60000 };
    }, verifyCsrf: async () => false } });
  const server = express(); server.use(express.json(), requestId); server.use('/api/v1', runtime.router); server.use(errorHandler(() => {}));
  const url = `/api/v1/visits/${row._id}/execution`;
  await request(server).get(url).expect(401);
  await request(server).get(url).set('x-test-actor', customer.userId).expect(403);
  await request(server).get(url).set('x-test-actor', other.userId).expect(404);
  const response = await request(server).get(url).set('x-test-actor', sitter.userId).expect(200).expect('Cache-Control', 'private, no-store');
  expect(response.body.data.visitId).toBe(String(row._id));
  await request(server).post(`/api/v1/visits/${row._id}/check-ins`).set('x-test-actor', sitter.userId).send({ expectedVersion: 0 }).expect(403);
});

// Older sitter schedules remain readable and eligible after the save-time cap is introduced.
async function seedLegacyAvailability(sitter) {
  const { EmployeeAvailability, EmployeeAvailabilityRevision } = module.repository.models;
  const effectiveFrom = '2026-10-30';
  await EmployeeAvailability.updateOne({ _id: sitter.userId }, { $set: { effectiveFrom, workingWindows: windows, version: 2 } });
  await EmployeeAvailabilityRevision.create({ sitterId: sitter.userId, effectiveFrom, workingWindows: windows, version: 2 });
}

const contractHoursFixture = [1, 2, 3, 4, 5].map(weekday => ({ weekday, startLocalTime: '08:00', endLocalTime: '12:00' }));

async function employee({ configure = true, contract = true } = {}) {
  const value = actor('PET_SITTER'), userId = new mongoose.Types.ObjectId(value.userId);
  await connection.collection('users').insertOne({ _id: userId, ...value });
  await connection.collection('sitterstatuses').insertOne({ userId, status: 'ACTIVE' });
  await connection.collection('sitterapplications').insertOne({ provisionedUserId: userId, state: 'APPROVED', submissionKeyDigest: `synthetic-${userId}` });
  await connection.collection('aisitterprofiles').insertOne({ userId, active: true, serviceIds: [serviceId],
    species: ['DOG', 'CAT'], allowedTraits: [], maxWeightKg: 25, maxPets: 3, dayOffDates: [],
    starts: Array.from({ length: 30 }, (_, i) => { const date = new Date(Date.parse('2026-10-30T00:00:00Z') + i * 86400000).toISOString().slice(0, 10);
      return { localDate: date, point: { type: 'Point', coordinates: [105.86, 21.02] }, availableFrom: new Date(`${date}T01:00:00Z`), availableUntil: new Date(`${date}T11:00:00Z`) }; }) });
  if (contract) await payroll.EmploymentContract.create({ employeeId: userId, version: 1, employmentType: 'PART_TIME', salaryBasis: 'GROSS',
    monthlyBaseVnd: 3000000, payCycle: 'MONTHLY', weeklyMinutes: 1200, signedAt: new Date('2026-10-01'), effectiveAt: new Date('2026-10-01'),
    contractReference: `synthetic-contract-${userId}`, workplaceRegion: 1, workplaceReference: 'Synthetic Hanoi workplace', verifiedBy: staff.userId, recordedAt: new Date(clock()) });
  if (configure) {
    await module.repository.areas.replaceMine({ actor: value, areas: ['DISTRICT_HAI_BA_TRUNG'], expectedVersion: 0, idempotencyKey: 'setup-areas' });
    await seedLegacyAvailability(value);
  }
  return value;
}
async function visit({ start = '2026-11-02T02:00:00Z', minutes = 60, prepay = false, requestedSitterId, areaCode = 'DISTRICT_HAI_BA_TRUNG', boarding = false, net = 100000 } = {}) {
  const bookingId = oid(), visitId = oid(), row = { _id: visitId, bookingId, customerId: new mongoose.Types.ObjectId(customer.userId),
    serviceId, petIds: [oid()], sitterId: null, requestedSitterId: requestedSitterId ? new mongoose.Types.ObjectId(requestedSitterId) : null,
    state: 'SCHEDULED', version: 0, sequence: 0, dispatchReview: { code: 'NO_ELIGIBLE_SITTER' }, areaCode, location: 'FACILITY', startAt: new Date(start), endAt: new Date(Date.parse(start) + minutes * 60000),
    snapshots: { serviceName: 'Synthetic service', point: { type: 'Point', coordinates: [105.86, 21.02] }, serviceAddress: 'Synthetic private facility', employeeServiceNetVnd: net, boarding, pets: [{ id: String(oid()), name: 'Synthetic dog', species: 'DOG', weightKg: 4, traits: [] }] } };
  await connection.collection('pets').insertOne({ _id: row.petIds[0], ownerId: row.customerId, state: 'ACTIVE', version: 0 });
  await connection.collection('bookings').insertOne({ _id: bookingId, customerId: row.customerId, version: 0, financeGuardVersion: 0,
    originalVisitCount: 1, careVisitCount: 1, visitIds: [visitId], carePlanState: 'APPROVED', state: prepay ? 'AWAITING_PAYMENT' : 'DISPATCH_PENDING',
    paymentMode: prepay ? 'PREPAY' : 'POSTPAY', paymentState: 'UNPAID', paymentSnapshot: { amountVnd: net, currency: 'VND' },
    checkoutSnapshot: { policyVersion: CHECKOUT_POLICY_VERSION, customerVisits: [row] } });
  await connection.collection('visits').insertOne(row); return row;
}

test('IT-FE14-UC46-02 Customer gets the latest Dog Walk position even after a delayed sample', async () => {
  const sitter = await employee({ configure: false });
  const row = await visit({ start: '2026-10-30T02:30:00Z' });
  const walkService = oid();
  await connection.collection('services').insertOne({ _id: walkService, code: 'dog-walking' });
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: {
    serviceId: walkService, state: 'IN_PROGRESS', sitterId: new mongoose.Types.ObjectId(sitter.userId), checkInAt: row.startAt
  } });
  const walk = createVisitTravelService({ repository: module.repository, clock, dogWalk: true });
  const visitId = String(row._id);
  const { sessionId } = await walk.command(sitter, visitId, { action: 'START', expectedVersion: 0 });
  const first = { sessionId, coordinates: [105.85, 21.01], accuracyMeters: 10, observedAt: new Date(clock()).toISOString() };
  const latest = { ...first, coordinates: [105.86, 21.03], observedAt: new Date(clock() + 1000).toISOString() };
  await walk.locate(sitter, visitId, first);
  await walk.locate(sitter, visitId, latest);
  await expect(walk.locate(sitter, visitId, first)).rejects.toMatchObject({ status: 409 });
  const response = await request(app).get(`/api/v1/employee-scheduling/visits/${visitId}/dog-walk`)
    .set('x-test-actor', customer.userId).expect(200);
  expect(response.body.data).toMatchObject({ fresh: true, location: {
    coordinates: latest.coordinates, observedAt: latest.observedAt
  } });
  expect(response.body.data).not.toHaveProperty('sessionId');
});

test('travel access is scoped, location is ordered, stop invalidates in-flight updates, and arrival never completes care', async () => {
  const sitter = await employee(), other = await employee(), row = await visit({ start: '2026-10-30T03:30:00Z' });
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { sitterId: new mongoose.Types.ObjectId(sitter.userId), state: 'ASSIGNED', 'snapshots.point': { type: 'Point', coordinates: [105.86, 21.02] } } });
  let now = clock(), calls = 0;
  const travel = createVisitTravelService({ repository: module.repository, clock: () => now, routingProvider: {
    edgeKey, matrix: async points => { calls++; return { map: new Map([[edgeKey(...points), 7]]), source: 'SYNTHETIC_ROUTE', recordedAt: new Date(now) }; }
  } });
  const visitId = String(row._id), get = value => request(app).get(`/api/v1/employee-scheduling/visits/${visitId}/travel`).set('x-test-actor', value.userId);
  await get(other).expect(404); await get(customer).expect(200);
  const staffList = await request(app).get('/api/v1/employee-scheduling/travel-visits').set('x-test-actor', staff.userId).expect(200);
  expect(staffList.body.data.items.some(item => item.id === visitId)).toBe(true);
  expect(JSON.stringify(staffList.body)).not.toContain('Synthetic private facility');
  await request(app).get('/api/v1/employee-scheduling/travel-visits').set('x-test-actor', customer.userId).expect(403);
  const customerCommand = request(app).post(`/api/v1/employee-scheduling/visits/${visitId}/travel`).set('Host', 'localhost').set('Origin', 'http://localhost').set('x-test-actor', customer.userId).set('x-csrf-token', 'synthetic-csrf');
  await customerCommand.send({ action: 'START', expectedVersion: 0 }).expect(403);
  now -= 1;
  expect(await travel.get(customer, visitId)).toMatchObject({ available: false, location: null });
  await expect(travel.command(sitter, visitId, { action: 'START', expectedVersion: 0 })).rejects.toMatchObject({ code: 'TRAVEL_WINDOW_CLOSED' });
  now += 1;
  expect(await travel.get(customer, visitId)).toMatchObject({ available: true, location: null });
  const initial = await travel.command(sitter, visitId, { action: 'START', expectedVersion: 0 });
  const sample = { sessionId: initial.sessionId, coordinates: [105.85, 21.01], accuracyMeters: 12, observedAt: new Date(now).toISOString() };
  await expect(travel.locate(other, visitId, sample)).rejects.toMatchObject({ code: 'TRAVEL_WINDOW_CLOSED' });
  await travel.locate(sitter, visitId, sample);
  expect(await travel.get(customer, visitId)).toMatchObject({ fresh: true, location: { coordinates: sample.coordinates } });
  expect((await travel.get(customer, visitId)).sessionId).toBeUndefined();
  await expect(travel.locate(sitter, visitId, sample)).rejects.toMatchObject({ code: 'LOCATION_OUT_OF_ORDER' });
  expect(await travel.eta(customer, visitId, {})).toMatchObject({ minutes: 7, advisory: true, source: 'SYNTHETIC_ROUTE' }); expect(calls).toBe(1);
  now += 91000;
  expect(await travel.get(customer, visitId)).toMatchObject({ fresh: false, location: null });
  await expect(travel.eta(customer, visitId, {})).rejects.toMatchObject({ code: 'LOCATION_STALE' }); expect(calls).toBe(1);
  await expect(travel.locate(sitter, visitId, sample)).rejects.toMatchObject({ code: 'LOCATION_STALE' });
  await travel.command(sitter, visitId, { action: 'STOP', expectedVersion: 1 });
  await expect(travel.locate(sitter, visitId, { ...sample, observedAt: new Date(now).toISOString() })).rejects.toMatchObject({ code: 'LOCATION_SHARING_STOPPED' });
  await travel.command(sitter, visitId, { action: 'START', expectedVersion: 2 });
  await travel.command(sitter, visitId, { action: 'ARRIVED', expectedVersion: 3 });
  expect(await travel.get(customer, visitId)).toMatchObject({ state: 'ARRIVED', sharing: false, location: null });
  const visitAfter = await connection.collection('visits').findOne({ _id: row._id });
  expect(visitAfter.state).toBe('ASSIGNED'); expect(visitAfter.version).toBe(0); expect(visitAfter.evidenceRefs).toBeUndefined();
  expect((await connection.collection('bookings').findOne({ _id: row.bookingId })).paymentState).toBe('UNPAID');
  const indexes = await module.repository.models.EmployeeVisitTravel.collection.listIndexes().toArray();
  expect(indexes.some(index => index.key.expiresAt === 1 && index.expireAfterSeconds === 0)).toBe(true);
});

test('Hồ sơ chỉ dành cho người được giao, ghi chú vào nhà không cần xác nhận đã đọc và thu hồi quyền khi đổi người', async () => {
  const sitter = await employee(), other = await employee(), row = await visit({ start: '2026-10-30T03:30:00Z' });
  const visitId = String(row._id), root = `/api/v1/employee-scheduling/visits/${visitId}`;
  const trait = { code: 'inactive-snapshot-trait', label: 'Cần làm quen chậm', active: false };
  await connection.collection('aitraits').insertOne({ ...trait, species: ['DOG'] });
  const care = { schemaVersion: 1, capturedAt: new Date(clock()), privateAccessNotes: 'Synthetic private entry',
    pets: [{ id: String(oid()), name: 'Synthetic dog', weightKg: 4, traits: [trait.code], careProfile: { allergies: { status: 'UNKNOWN' } } }] };
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { state: 'ASSIGNED', sitterId: new mongoose.Types.ObjectId(sitter.userId), 'snapshots.care': care } });
  const get = (actor, path = '/care') => request(app).get(root + path).set('x-test-actor', actor.userId);
  await get(other).expect(404); await get(other, '/access-notes').expect(404); await get(customer).expect(403); await get(staff).expect(403);
  const result = await get(sitter).expect(200);
  expect(result.body.data).toMatchObject({ source: 'OWNER_DECLARED_AT_CHECKOUT', acknowledged: false, pets: care.pets });
  expect(result.body.data.traitCatalog).toEqual([{ code: trait.code, label: trait.label }]);
  expect(JSON.stringify(result.body)).not.toContain('Synthetic private entry');
  expect((await get(sitter, '/access-notes').expect(200)).body.data.privateAccessNotes).toBe('Synthetic private entry');
  const acknowledge = () => request(app).post(root + '/care/acknowledgements').set('x-test-actor', sitter.userId).set('Host', 'localhost')
    .set('Origin', 'http://localhost').set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', 'snapshot-ack-001').send({ version: result.body.data.version });
  await acknowledge().expect(200); await acknowledge().expect(200);
  expect((await get(sitter).expect(200)).body.data.acknowledged).toBe(true);
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { sitterId: new mongoose.Types.ObjectId(other.userId) } });
  await get(sitter).expect(404); await get(sitter, '/access-notes').expect(404);
  expect((await get(other).expect(200)).body.data.acknowledged).toBe(false);
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { handoverRequired: true, handoverAccepted: false } });
  await get(other).expect(403);
  expect((await get(other, '/access-notes').expect(403)).body.error.code).toBe('HANDOVER_REQUIRED');
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { handoverRequired: false, state: 'COMPLETED' } });
  await get(other).expect(404);
  const early = await visit({ start: '2026-11-03T03:30:00Z' });
  await connection.collection('visits').updateOne({ _id: early._id }, { $set: { sitterId: new mongoose.Types.ObjectId(sitter.userId), state: 'ASSIGNED', 'snapshots.care': care } });
  await request(app).get(`/api/v1/employee-scheduling/visits/${early._id}/access-notes`).set('x-test-actor', sitter.userId).expect(403);
  await connection.collection('visits').updateOne({ _id: early._id }, { $unset: { 'snapshots.care': 1 } });
  await request(app).get(`/api/v1/employee-scheduling/visits/${early._id}/care`).set('x-test-actor', sitter.userId).expect(503);
  const auditPath = '/api/v1/employee-scheduling/access-note-audit';
  await connection.collection('bookings').updateOne({ _id: row.bookingId }, { $set: { bookingCode: 'PWC-AUDIT-01' } });
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: {
    'snapshots.serviceName': 'Chăm sóc tại nhà', 'snapshots.pets': [{ name: 'Bông', privateNote: 'Do not include pet detail' }]
  } });
  const admin = actor('ADMIN');
  await connection.collection('users').insertOne({ _id: new mongoose.Types.ObjectId(admin.userId), ...admin });
  try {
    await request(app).get(auditPath).expect(401);
    await request(app).get(auditPath).set('x-test-actor', staff.userId).expect(403);
    await request(app).get(auditPath + '?cursor=invalid').set('x-test-actor', admin.userId).expect(422);
    const audit = await request(app).get(auditPath).query({ visitId }).set('x-test-actor', admin.userId).expect(200);
    expect(audit.headers['cache-control']).toBe('private, no-store');
    expect(audit.body.data).toEqual({
      items: [{ id: expect.stringMatching(/^[a-f0-9]{24}$/), visitId, actorId: sitter.userId,
        actorName: (await connection.collection('users').findOne({ _id: new mongoose.Types.ObjectId(sitter.userId) })).displayName ?? null,
        actorRole: 'PET_SITTER',
        openedAt: new Date(clock()).toISOString(), booking: { id: String(row.bookingId), code: 'PWC-AUDIT-01' },
        customer: { id: customer.userId, displayName: null },
        visit: { serviceName: 'Chăm sóc tại nhà', petNames: ['Bông'], startAt: row.startAt.toISOString(), endAt: row.endAt.toISOString() } }],
      nextCursor: null
    });
    expect(JSON.stringify(audit.body)).not.toMatch(/Synthetic private entry|Do not include pet detail/);
    const events = connection.collection('employeescheduleevents');
    expect(await events.countDocuments({ type: 'VisitAccessNotesViewed', visitId: String(early._id) })).toBe(0);
    const event = await events.findOne({ type: 'VisitAccessNotesViewed', visitId });
    expect(event).not.toHaveProperty('detail');
    expect((await events.listIndexes().toArray()).some(index => index.name === 'access_note_audit_page')).toBe(true);
  } finally {
    await connection.collection('users').deleteOne({ _id: new mongoose.Types.ObjectId(admin.userId) });
  }

});

test('UC-37 keeps home access notes available after scheduled end until check-out', async () => {
  const sitter = await employee(), row = await visit({ start: '2026-10-30T02:00:00Z', minutes: 30 });
  try {
    const path = `/api/v1/employee-scheduling/visits/${row._id}`;
    await connection.collection('bookings').updateOne({ _id: row.bookingId }, { $set: { state: 'IN_PROGRESS' } });
    await connection.collection('visits').updateOne({ _id: row._id }, { $set: {
      sitterId: new mongoose.Types.ObjectId(sitter.userId), state: 'IN_PROGRESS', checkInAt: new Date('2026-10-30T02:00:00Z'),
      'snapshots.care': { schemaVersion: 1, capturedAt: new Date(clock()), privateAccessNotes: 'Synthetic entry note',
        pets: [{ id: String(oid()), name: 'Synthetic dog', careProfile: {} }] }
    } });
    const care = (await request(app).get(path + '/care').set('x-test-actor', sitter.userId).expect(200)).body.data;
    await request(app).post(path + '/care/acknowledgements').set('x-test-actor', sitter.userId)
      .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-csrf-token', 'synthetic-csrf')
      .set('Idempotency-Key', 'uc37-after-scheduled-end').send({ version: care.version }).expect(200);
    const access = () => request(app).get(path + '/access-notes').set('x-test-actor', sitter.userId);
    expect(care.accessExpiresAt).toBeNull();
    expect((await access().expect(200)).body.data).toMatchObject({ privateAccessNotes: 'Synthetic entry note', expiresAt: null });
    await connection.collection('visits').updateOne({ _id: row._id }, { $set: { state: 'COMPLETED', checkOutAt: new Date(clock()) } });
    await access().expect(404);
  } finally {
    await module.repository.models.EmployeeAvailability.deleteOne({ _id: new mongoose.Types.ObjectId(sitter.userId) });
  }
});

test('travel rejects poor accuracy/future times, hides completed/reassigned/cancelled work, and honors end cutoff', async () => {
  const sitter = await employee(), row = await visit({ start: '2026-10-30T03:30:00Z' }), visitId = String(row._id);
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { sitterId: new mongoose.Types.ObjectId(sitter.userId), state: 'ASSIGNED' } });
  let now = clock(); const travel = createVisitTravelService({ repository: module.repository, clock: () => now });
  const started = await travel.command(sitter, visitId, { action: 'START', expectedVersion: 0 });
  const sample = { sessionId: started.sessionId, coordinates: [105.85, 21.01], accuracyMeters: 20, observedAt: new Date(now).toISOString() };
  await expect(travel.locate(sitter, visitId, { ...sample, accuracyMeters: 101 })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  await expect(travel.locate(sitter, visitId, { ...sample, observedAt: new Date(now + 11000).toISOString() })).rejects.toMatchObject({ code: 'LOCATION_STALE' });
  await travel.locate(sitter, visitId, sample);
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { state: 'IN_PROGRESS', checkInAt: new Date(now) } });
  expect(await travel.get(customer, visitId)).toMatchObject({ available: false, sharing: false, location: null });
  await expect(travel.locate(sitter, visitId, sample)).rejects.toMatchObject({ code: 'TRAVEL_WINDOW_CLOSED' });
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { state: 'ASSIGNED' }, $unset: { checkInAt: '' } });
  await connection.collection('bookings').updateOne({ _id: row.bookingId }, { $set: { state: 'CANCELLED' } });
  expect(await travel.get(customer, visitId)).toMatchObject({ available: false, location: null });
  await expect(travel.command(sitter, visitId, { action: 'START', expectedVersion: 1 })).rejects.toMatchObject({ code: 'TRAVEL_WINDOW_CLOSED' });
  await connection.collection('bookings').updateOne({ _id: row.bookingId }, { $set: { state: 'ASSIGNED' } });
  now = row.endAt.getTime();
  expect(await travel.get(customer, visitId)).toMatchObject({ available: false, location: null });
  await expect(travel.command(sitter, visitId, { action: 'START', expectedVersion: 1 })).rejects.toMatchObject({ code: 'TRAVEL_WINDOW_CLOSED' });
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { sitterId: oid() } });
  await expect(travel.get(sitter, visitId)).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
  expect(await travel.get(customer, visitId)).toMatchObject({ location: null });
});

test('two screens persist shared versions, replay commands, keep future schedule from changing earlier dates, and require signed active contracts', async () => {
  const sitter = await employee();
  const current = await module.repository.areas.getMine({ actor: sitter }); expect(current.expectedVersion).toBe(2);
  expect(current.selectedCodes).toEqual(['DISTRICT_HAI_BA_TRUNG']);
  const command = { zone: 'Asia/Ho_Chi_Minh', effectiveFrom: '2026-11-05', workingWindows: [], expectedVersion: 2, idempotencyKey: 'future-schedule' };
  const saved = await module.repository.availability.updateMine({ actor: sitter, command });
  expect(await module.repository.availability.updateMine({ actor: sitter, command })).toEqual(saved);
  const calendar = await module.repository.availability.listMyCalendar({ actor: sitter, fromLocalDate: '2026-11-04', toLocalDate: '2026-11-06' });
  expect(calendar.map(row => row.available)).toEqual([true, false, false]);
  await expect(module.repository.areas.replaceMine({ actor: sitter, areas: [], expectedVersion: 2, idempotencyKey: 'stale-areas' })).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
  const unsigned = await employee({ configure: false, contract: false });
  await expect(module.repository.areas.replaceMine({ actor: unsigned, areas: [], expectedVersion: 0, idempotencyKey: 'unsigned-areas' })).rejects.toMatchObject({ code: 'CONTRACT_REQUIRED' });
  await connection.collection('sitterstatuses').updateOne({ userId: new mongoose.Types.ObjectId(sitter.userId) }, { $set: { status: 'SUSPENDED' } });
  await expect(module.repository.areas.replaceMine({ actor: sitter, areas: [], expectedVersion: 3, idempotencyKey: 'suspended-areas' })).rejects.toMatchObject({ code: 'SITTER_NOT_ELIGIBLE' });
});

test('verified Admin contract unlocks both scheduling screens without creating bookings or duplicate contracts', async () => {
  const sitter = await employee({ configure: false, contract: false });
  const areas = { actor: sitter, areas: ['DISTRICT_HAI_BA_TRUNG'], expectedVersion: 0, idempotencyKey: 'recover-areas-key' };
  const command = { zone: 'Asia/Ho_Chi_Minh', effectiveFrom: '2026-10-30', workingWindows: contractHoursFixture,
    expectedVersion: 1, idempotencyKey: 'recover-hours-key' };
  await expect(module.repository.areas.replaceMine(areas)).rejects.toMatchObject({ code: 'CONTRACT_REQUIRED' });
  const input = { employeeId: sitter.userId, expectedVersion: 0, employmentType: 'PART_TIME', salaryBasis: 'GROSS', monthlyBaseVnd: 3000000,
    payCycle: 'MONTHLY', weeklyMinutes: 1200, signedAt: '2026-10-01T00:00:00Z', effectiveAt: '2026-10-01T00:00:00Z',
    contractReference: 'synthetic-verified-contract', workplaceRegion: 1, workplaceReference: 'Synthetic verified workplace' };
  const admin = actor('ADMIN'), beforeBookings = await connection.collection('bookings').countDocuments();
  await expect(payrollService.recordContract(staff, input, 'recover-contract-key')).rejects.toMatchObject({ code: 'FORBIDDEN' });
  const saved = await payrollService.recordContract(admin, input, 'recover-contract-key');
  expect(await payrollService.recordContract(admin, input, 'recover-contract-key')).toEqual(saved);
  expect((await module.repository.areas.replaceMine(areas)).expectedVersion).toBe(1);
  expect((await module.repository.availability.updateMine({ actor: sitter, command })).expectedVersion).toBe(2);
  expect(await payroll.EmploymentContract.countDocuments({ employeeId: sitter.userId })).toBe(1);
  expect(await connection.collection('bookings').countDocuments()).toBe(beforeBookings);
});

test('confirmed assignments block incompatible area/time removal and pending invitation is not an assignment', async () => {
  const sitter = await employee(), row = await visit();
  const offer = await module.dispatch.invite(staff, String(row._id), { sitterId: sitter.userId, expectedVersion: 0 }, 'invite-persisted');
  expect((await connection.collection('visits').findOne({ _id: row._id })).sitterId).toBeNull();
  const read = await module.dispatch.offers.list(sitter);
  expect(read.items[0]).toMatchObject({ id: offer.offerId, canRespond: true });
  expect(JSON.stringify(read)).not.toContain('Synthetic private facility');
  await module.dispatch.offers.accept(sitter, offer.offerId, 0, 'accept-persisted');
  expect((await module.dispatch.offers.assignments(sitter)).items[0].serviceAddress).toBe('Synthetic private facility');
  expect(await module.dispatch.offers.accept(sitter, offer.offerId, 0, 'accept-persisted')).toMatchObject({ state: 'ASSIGNED' });
  expect((await connection.collection('visits').findOne({ _id: row._id })).assignmentVersion).toBe(1);
  await expect(module.repository.areas.replaceMine({ actor: sitter, areas: [], expectedVersion: 2, idempotencyKey: 'remove-confirmed-area' })).rejects.toMatchObject({ code: 'CONFIRMED_VISIT_CONFLICT' });
  await expect(module.repository.availability.updateMine({ actor: sitter, command: { zone: 'Asia/Ho_Chi_Minh', effectiveFrom: '2026-10-30',
    workingWindows: [], expectedVersion: 2, idempotencyKey: 'remove-confirmed-time' } })).rejects.toMatchObject({ code: 'CONFIRMED_VISIT_CONFLICT' });
  expect((await module.repository.areas.getMine({ actor: sitter })).expectedVersion).toBe(2);
});

test('prepay requires an exact verified receipt; directed invitation never substitutes another employee', async () => {
  const first = await employee(), other = await employee(), row = await visit({ prepay: true, requestedSitterId: first.userId });
  await expect(module.dispatch.invite(staff, String(row._id), { sitterId: first.userId, expectedVersion: 0 }, 'prepay-unpaid')).rejects.toMatchObject({ code: 'VISIT_UNAVAILABLE' });
  await connection.collection('bookings').updateOne({ _id: row.bookingId }, { $set: { state: 'DISPATCH_PENDING', paymentState: 'PAID' } });
  await expect(module.dispatch.invite(staff, String(row._id), { sitterId: first.userId, expectedVersion: 0 }, 'prepay-no-receipt')).rejects.toMatchObject({ code: 'PAYMENT_REQUIRED' });
  await connection.collection('payments').insertOne({ bookingId: row.bookingId, provider: 'SYNTHETIC', providerEventId: String(oid()), state: 'VERIFIED', receiptMoney: { amountVnd: 100000, currency: 'VND' } });
  await expect(module.dispatch.invite(staff, String(row._id), { sitterId: other.userId, expectedVersion: 0 }, 'directed-wrong')).rejects.toMatchObject({ code: 'DIRECTED_SITTER_MISMATCH' });
  const offer = await module.dispatch.invite(staff, String(row._id), { expectedVersion: 0 }, 'directed-auto'); expect(offer.sitterId).toBe(first.userId);
  await expect(module.dispatch.offers.accept(other, offer.offerId, 0, 'foreign-accept')).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
  await module.repository.availability.updateMine({ actor: first, command: { zone: 'Asia/Ho_Chi_Minh', effectiveFrom: '2026-10-30', workingWindows: [], expectedVersion: 2, idempotencyKey: 'change-before-accept' } });
  await expect(module.dispatch.offers.accept(first, offer.offerId, 0, 'recheck-on-accept')).rejects.toMatchObject({ code: 'OUTSIDE_WORKING_HOURS' });
});

test('concurrent acceptance of overlapping visits serializes through the employee guard', async () => {
  const sitter = await employee(), a = await visit({ start: '2026-11-03T02:00:00Z' }), b = await visit({ start: '2026-11-03T02:30:00Z' });
  const invites = await Promise.all([a, b].map((row, index) => module.dispatch.invite(staff, String(row._id), { sitterId: sitter.userId, expectedVersion: 0 }, `concurrent-invite-${index}`)));
  const results = await Promise.allSettled(invites.map((offer, index) => module.dispatch.offers.accept(sitter, offer.offerId, 0, `concurrent-accept-${index}`)));
  expect(results.filter(row => row.status === 'fulfilled')).toHaveLength(1);
  expect(results.find(row => row.status === 'rejected').reason.code).toBe('SLOT_UNAVAILABLE');
  expect(await connection.collection('visits').countDocuments({ sitterId: new mongoose.Types.ObjectId(sitter.userId), state: 'ASSIGNED' })).toBe(1);
});

test('boarding finalization preserves customer price/count and apportions integer commission basis across unassigned shifts', async () => {
  const row = await visit({ start: '2026-11-05T01:00:00Z', minutes: 2880, boarding: true, net: 100001 });
  await connection.collection('bookings').updateOne({ _id: row.bookingId }, { $set: { carePlanState: 'NEEDS_REVIEW' } });
  const body = { expectedVersion: 0, shiftMinutes: 480 }, plan = await module.carePlans.preview(staff, String(row.bookingId), body);
  expect(plan.shifts).toHaveLength(6);
  expect(plan.shifts.reduce((sum, shift) => sum + shift.serviceNetVnd, 0)).toBe(100001);
  const result = await module.carePlans.finalize(staff, String(row.bookingId), body, 'boarding-finalize');
  expect(await module.carePlans.finalize(staff, String(row.bookingId), body, 'boarding-finalize')).toEqual(result);
  const booking = await connection.collection('bookings').findOne({ _id: row.bookingId });
  expect(booking).toMatchObject({ originalVisitCount: 1, careVisitCount: 6, state: 'DISPATCH_PENDING', paymentSnapshot: { amountVnd: 100001 } });
  expect(booking.checkoutSnapshot.customerVisits).toHaveLength(1);
  const shifts = await connection.collection('visits').find({ _id: { $in: booking.visitIds } }).toArray();
  expect(shifts.every(shift => shift.sitterId === null && shift.state === 'SCHEDULED' && shift.endAt - shift.startAt <= 480 * 60000)).toBe(true);
  await expect(module.carePlans.finalize(staff, String(row.bookingId), { ...body, assignments: [staff.userId] }, 'direct-assignment-blocked')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
});

test('HTTP routes enforce role, ownership, CSRF and private no-store responses', async () => {
  const sitter = await employee(), other = await employee();
  await request(app).get('/api/v1/employee-scheduling/work-areas').expect(401);
  await request(app).get('/api/v1/employee-scheduling/work-areas').set('x-test-actor', customer.userId).expect(403);
  await request(app).get('/api/v1/employee-scheduling/work-areas').set('x-test-actor', sitter.userId).expect(200).expect('Cache-Control', 'private, no-store');
  await request(app).put('/api/v1/employee-scheduling/work-areas').set('x-test-actor', sitter.userId).send({ areas: [], expectedVersion: 2 }).expect(403);
  const read = await request(app).get('/api/v1/employee-scheduling/work-areas').set('x-test-actor', other.userId).expect(200);
  expect(read.body.data.selectedCodes).toEqual(['DISTRICT_HAI_BA_TRUNG']);
  await request(app).post('/api/v1/employee-scheduling/visits/000000000000000000000000/invitations').set('x-test-actor', sitter.userId).set('x-csrf-token', 'synthetic-csrf').send({ expectedVersion: 0 }).expect(403);
});

test('dispatch follows advisory ordering only among currently eligible employees', async () => {
  const preferred = await employee(), unavailable = await employee();
  for (let index = 0; index < 4; index++) await employee();
  await payroll.EmploymentContract.deleteMany({ employeeId: unavailable.userId });
  const row = await visit({ start: '2026-11-05T02:00:00Z' });
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { bookingMode: 'SYSTEM',
    recommendationRef: { candidateIds: [unavailable.userId, preferred.userId], advisory: true } } });
  const result = await module.dispatch.invite(staff, String(row._id), { expectedVersion: 0 }, 'advisory-priority');
  expect(result.sitterId).toBe(preferred.userId);
  expect(result.invitations).toHaveLength(5);
  expect((await connection.collection('visits').findOne({ _id: row._id })).sitterId).toBeNull();
});

test('GBR-12 automatic fallback sends five nearby newcomers together and rechecks their origin', async () => {
  const selectedService = oid(), workers = [];
  for (let index = 0; index < 7; index++) {
    const sitter = await employee(); workers.push(sitter);
    await connection.collection('aisitterprofiles').updateOne({ userId: new mongoose.Types.ObjectId(sitter.userId) }, { $set: {
      serviceIds: [selectedService], starts: [{ localDate: '2026-11-25', point: { type: 'Point', coordinates: [105.86 + (index + 1) / 1000, 21.02] },
        availableFrom: new Date('2026-11-25T01:00:00Z'), availableUntil: new Date('2026-11-25T11:00:00Z') }]
    } });
  }
  await payroll.EmploymentContract.deleteMany({ employeeId: workers[6].userId });
  const row = await visit({ start: '2026-11-25T02:00:00Z' });
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { serviceId: selectedService }, $unset: { dispatchReview: 1 } });
  const repository = createEmployeeScheduleRepository({ connection, clock, routingProvider: {
    edgeKey, cacheTtlMs: 0, source: 'SYNTHETIC_ROUTE', async matrix(points) {
      return { map: new Map(points.flatMap(a => points.map(b => [edgeKey(a, b), Math.abs(a[0] - b[0]) * 1000]))), recordedAt: new Date(clock()), source: 'SYNTHETIC_ROUTE' };
    }
  } });
  const dispatch = createEmployeeDispatchService({ repository, clock });
  await expect(dispatch.invite(staff, String(row._id), { expectedVersion: 0 }, 'staff-before-system'))
    .rejects.toMatchObject({ code: 'SYSTEM_DISPATCH_IN_PROGRESS' });
  await dispatch.runBatch({ limit: 20 });
  const pending = () => repository.models.EmployeeVisitOffer.find({ visitId: row._id, state: 'PENDING' }).lean();
  const batch = await pending();
  expect(batch.map(offer => offer.sitterId)).toEqual(workers.slice(0, 5).map(worker => worker.userId));
  const [initial] = batch;
  expect(initial.sitterId).toBe(workers[0].userId);
  expect(await connection.collection('aivisitoutcomes').countDocuments({ sitterId: { $in: workers.map(w => new mongoose.Types.ObjectId(w.userId)) } })).toBe(0);
  expect(await connection.collection('notifications').countDocuments({ eventType: 'DispatchReviewRequired', 'metadata.visitId': String(row._id) })).toBe(0);
  const originOwner = new mongoose.Types.ObjectId(workers[0].userId), original = await connection.collection('aisitterprofiles').findOne({ userId: originOwner });
  await connection.collection('aisitterprofiles').updateOne({ userId: originOwner }, { $set: { starts: [] } });
  await expect(dispatch.offers.accept(workers[0], String(initial._id), 0, 'origin-removed-after-offer')).rejects.toMatchObject({ code: 'DAY_ORIGIN_MISSING' });
  await connection.collection('aisitterprofiles').updateOne({ userId: originOwner }, { $set: { starts: original.starts } });
  for (const [index, offer] of batch.entries()) {
    await dispatch.offers.decline(workers[index], String(offer._id), 0, `newcomer-decline-${offer._id}`, { reasonCode: 'SCHEDULE_CONFLICT' });
    await dispatch.runBatch({ limit: 20 });
    expect(await pending()).toHaveLength(4 - index);
  }
  expect(await pending()).toHaveLength(0);
  expect((await connection.collection('visits').findOne({ _id: row._id })).dispatchReview.code).toBe('INSUFFICIENT_DISPATCH_CANDIDATES');
});

test('unaccepted visits reaching shift start remain visible and notify Staff/Admin once', async () => {
  const row = await visit({ start: '2026-10-30T02:59:00Z' });
  await connection.collection('visits').updateOne({ _id: row._id }, { $unset: { dispatchReview: 1 } });
  await module.dispatch.runBatch({ limit: 20 });
  expect((await connection.collection('visits').findOne({ _id: row._id })).dispatchReview.code).toBe('SHIFT_START_REACHED');
  expect((await module.dispatch.queue(staff)).items.some(visit => visit.id === String(row._id))).toBe(true);
  const query = { eventType: 'DispatchReviewRequired', 'metadata.visitId': String(row._id) };
  const before = await connection.collection('notifications').countDocuments(query);
  expect(before).toBeGreaterThan(0);
  await module.dispatch.runBatch({ limit: 20 });
  expect(await connection.collection('notifications').countDocuments(query)).toBe(before);
});

test('agent resumes without duplicate invitations, automatically plans legacy orders, respects payment and escalates exhausted offers once', async () => {
  const admin = actor('ADMIN'); await connection.collection('users').insertOne({ _id: new mongoose.Types.ObjectId(admin.userId), ...admin });
  const sitter = await employee(), row = await visit({ start: '2026-11-10T02:00:00Z', requestedSitterId: sitter.userId });
  const exclusiveService = oid();
  await connection.collection('aisitterprofiles').updateOne({ userId: new mongoose.Types.ObjectId(sitter.userId) }, { $addToSet: { serviceIds: exclusiveService } });
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { serviceId: exclusiveService }, $unset: { dispatchReview: 1 } });
  const unpaid = await visit({ start: '2026-11-11T02:00:00Z', prepay: true, requestedSitterId: sitter.userId });
  const unfinished = await visit({ start: '2026-11-12T02:00:00Z', requestedSitterId: sitter.userId });
  await connection.collection('bookings').updateOne({ _id: unfinished.bookingId }, { $set: { carePlanState: 'NEEDS_REVIEW' } });
  await Promise.all([module.dispatch.runBatch({ limit: 20 }), module.dispatch.runBatch({ limit: 20 })]);
  const offers = await module.repository.models.EmployeeVisitOffer.find({ visitId: row._id }).lean(); expect(offers).toHaveLength(1);
  expect(offers[0].sitterId).toBe(sitter.userId);
  expect(await module.repository.models.EmployeeVisitOffer.countDocuments({ visitId: unpaid._id })).toBe(0);
  expect((await connection.collection('bookings').findOne({ _id: unfinished.bookingId })).carePlanState).toBe('APPROVED');
  expect(await module.repository.models.EmployeeVisitOffer.countDocuments({ visitId: { $in: (await connection.collection('bookings').findOne({ _id: unfinished.bookingId })).visitIds } })).toBe(1);
  await module.repository.models.EmployeeVisitOffer.updateOne({ _id: offers[0]._id }, { $set: { deadline: new Date(clock() - 1) } });
  await module.dispatch.runBatch({ limit: 20 });
  expect(await module.repository.models.EmployeeVisitOffer.countDocuments({ visitId: row._id })).toBe(1);
  expect((await connection.collection('visits').findOne({ _id: row._id })).dispatchReview.code).toBe('DIRECTED_SCHEDULE_REVIEW_REQUIRED');
  const filter = { eventType: 'DispatchReviewRequired', 'metadata.visitId': String(row._id) };
  expect((await connection.collection('notifications').find(filter).toArray()).map(item => item.role).sort()).toEqual(['ADMIN', 'STAFF']);
  await module.dispatch.runBatch({ limit: 20 });
  expect(await connection.collection('notifications').countDocuments(filter)).toBe(2);
});

test('service capability, pet needs, approved leave, city coverage, travel evidence and contracted hours remain authoritative', async () => {
  const sitter = await employee(), employeeId = new mongoose.Types.ObjectId(sitter.userId), row = await visit({ start: '2026-11-16T02:00:00Z' });
  await connection.collection('aisitterprofiles').updateOne({ userId: employeeId }, { $set: { serviceIds: [] } });
  await expect(module.dispatch.invite(staff, String(row._id), { sitterId: sitter.userId, expectedVersion: 0 }, 'capability-missing')).rejects.toMatchObject({ code: 'SERVICE_CAPABILITY_REQUIRED' });
  await connection.collection('aisitterprofiles').updateOne({ userId: employeeId }, { $set: { serviceIds: [serviceId], maxWeightKg: 2 } });
  await expect(module.dispatch.invite(staff, String(row._id), { sitterId: sitter.userId, expectedVersion: 0 }, 'pet-capability')).rejects.toMatchObject({ code: 'PET_CAPABILITY_MISMATCH' });
  await connection.collection('aisitterprofiles').updateOne({ userId: employeeId }, { $set: { maxWeightKg: 25, dayOffDates: ['2026-11-16'] } });
  await expect(module.dispatch.invite(staff, String(row._id), { sitterId: sitter.userId, expectedVersion: 0 }, 'approved-leave')).rejects.toMatchObject({ code: 'DAY_OFF' });
  await connection.collection('aisitterprofiles').updateOne({ userId: employeeId }, { $set: { dayOffDates: [] } });
  await module.repository.areas.replaceMine({ actor: sitter, areas: ['CITY_HANOI'], expectedVersion: 2, idempotencyKey: 'city-coverage' });
  const offer = await module.dispatch.invite(staff, String(row._id), { sitterId: sitter.userId, expectedVersion: 0 }, 'city-invitation');
  await module.dispatch.offers.accept(sitter, offer.offerId, 0, 'city-acceptance');
  const following = await visit({ start: '2026-11-16T03:00:00Z' });
  await connection.collection('visits').updateOne({ _id: following._id }, { $set: { location: 'HOME', addressId: oid(), 'snapshots.serviceAddress': 'Synthetic other home' }, $unset: { 'snapshots.point': 1 } });
  await expect(module.dispatch.invite(staff, String(following._id), { sitterId: sitter.userId, expectedVersion: 0 }, 'travel-required')).rejects.toMatchObject({ code: 'TRAVEL_REVIEW_REQUIRED' });
  const long = await visit({ start: '2026-11-17T01:00:00Z', minutes: 481 });
  await expect(module.dispatch.invite(staff, String(long._id), { sitterId: sitter.userId, expectedVersion: 0 }, 'long-shift')).rejects.toMatchObject({ code: 'SHIFT_REVIEW_REQUIRED' });
});

test('paid boarding care shifts feed actual attendance and immutable employee credits without legacy partner price fields', async () => {
  const sitter = await employee(), row = await visit({ start: '2026-11-19T02:00:00Z', minutes: 120, boarding: true, prepay: true, net: 100001 });
  await connection.collection('bookings').updateOne({ _id: row.bookingId }, { $set: { carePlanState: 'NEEDS_REVIEW', state: 'DISPATCH_PENDING', paymentState: 'PAID' } });
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { 'snapshots.checklistItemIds': ['care'] } });
  row.snapshots.checklistItemIds = ['care'];
  row.snapshots.care = { schemaVersion: 1, capturedAt: new Date(clock()), privateAccessNotes: 'Synthetic boarding care secret', pets: [{ careProfile: { allergies: { status: 'UNKNOWN' } } }] };
  await connection.collection('bookings').updateOne({ _id: row.bookingId }, { $set: { 'checkoutSnapshot.customerVisits': [row] } });
  await connection.collection('payments').insertOne({ bookingId: row.bookingId, provider: 'SYNTHETIC', providerEventId: String(oid()), state: 'VERIFIED',
    receiptMoney: { amountVnd: 100001, currency: 'VND' }, verifiedAt: new Date(clock()) });
  const plan = await module.carePlans.finalize(staff, String(row.bookingId), { expectedVersion: 0, shiftMinutes: 60 }, 'care-to-payroll-plan');
  await connection.collection('visits').updateMany({ bookingId: row.bookingId, state: 'SCHEDULED' }, { $set: { dispatchReview: { code: 'NO_ELIGIBLE_SITTER' } } });
  const first = await module.dispatch.invite(staff, plan.visits[0].id, { sitterId: sitter.userId, expectedVersion: 0 }, 'care-to-payroll-invite-0');
  const careShift = await connection.collection('visits').findOne({ _id: new mongoose.Types.ObjectId(plan.visits[0].id) });
  expect(careShift.snapshots.care).toEqual(row.snapshots.care);
  const offerSnapshot = await module.repository.models.EmployeeVisitOffer.findById(first.offerId).lean();
  expect(JSON.stringify(offerSnapshot)).not.toContain('Synthetic boarding care secret');
  expect(JSON.stringify(offerSnapshot)).not.toContain('careProfile');
  await module.dispatch.offers.accept(sitter, first.offerId, 0, 'care-to-payroll-accept-0');
  let at = new Date(row.startAt);
  const finance = createBookingFinanceSourceService({ connection, clock: () => at });
  for (const [index, shift] of plan.visits.entries()) {
    if (index) {
      const offered = await module.dispatch.invite(staff, shift.id, { sitterId: sitter.userId, expectedVersion: 0 }, 'care-to-payroll-invite-1');
      await module.dispatch.offers.accept(sitter, offered.offerId, 0, 'care-to-payroll-accept-1');
    }
    const media = [String(index + 5).repeat(64), String(index + 7).repeat(64)];
    for (const mediaId of media) await connection.collection('privateimages').insertOne({ _id: mediaId, ownerId: new mongoose.Types.ObjectId(sitter.userId),
      state: 'READY', byteLength: 100, contentDigest: 'a'.repeat(64) });
    at = new Date(shift.startAt);
    let current = await connection.collection('visits').findOne({ _id: new mongoose.Types.ObjectId(shift.id) });
    const input = { actor: sitter, visitId: shift.id, expectedVersion: current.version, idempotencyKey: `care-payroll-check-in-${index}`, mediaId: media[0] };
    const started = await finance.checkIn(input);
    await finance.updateChecklist({ ...input, expectedVersion: started.version, idempotencyKey: `care-payroll-checklist-${index}`,
      items: [{ itemId: 'care', status: 'DONE' }], customerNote: 'Đã hoàn thành các việc chăm sóc trong ca.' });
    at = new Date(shift.endAt); current = await connection.collection('visits').findOne({ _id: new mongoose.Types.ObjectId(shift.id) });
    await finance.checkOut({ ...input, expectedVersion: current.version, idempotencyKey: `care-payroll-check-out-${index}`, mediaId: media[1] });
    if (!index) expect(await payroll.PayrollServiceCredit.countDocuments({ bookingId: row.bookingId })).toBe(0);
  }
  const credits = await payroll.PayrollServiceCredit.find({ bookingId: row.bookingId }).lean();
  expect(credits).toHaveLength(2); expect(credits.reduce((sum, credit) => sum + credit.serviceNetVnd, 0)).toBe(100001);
  expect(credits.map(credit => credit.careMinutes)).toEqual([60, 60]);
  const ratingUrl = `/reviews/visits/${plan.visits[0].id}/ratings`;
  expect((await connection.collection('bookings').findOne({ _id: row.bookingId })).state).toBe('COMPLETED');
  reviewNow = at.getTime() + 60000;
  const rate = actor => request(reviewApp).post(ratingUrl).set('x-test-actor', actor.userId).set('Host', 'localhost').set('Origin', 'http://localhost')
    .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', 'verified-rating-001');
  await rate(sitter).send({ rating: 4 }).expect(403);
  const body = { rating: 4, expectedVersion: credits[0].sourceVersion };
  const [a, b] = await Promise.all([rate(customer).send(body), rate(customer).send(body)]);
  expect(a.status).toBe(201); expect(b.status).toBe(201); expect(a.body.data).toEqual(b.body.data);
  expect(a.body.data.review.state).toBe('PUBLISHED');
  const outcome = await connection.models.SitterVisitOutcome.findOne({ visitId: plan.visits[0].id }).select('+provenance').lean();
  expect(outcome).toMatchObject({ rating: 4, resolution: 'COMPLETED', sourceRef: `customer-review:${a.body.data.review.id}:0`,
    provenance: { bookingId: String(row.bookingId), creditId: String(credits[0]._id), trainingEligible: false } });
  await rate(customer).send({ ...body, rating: 5 }).expect(409);
  expect(await connection.models.SitterVisitOutcome.countDocuments({ visitId: plan.visits[0].id })).toBe(1);
  const stranger = actor('CUSTOMER'); await connection.collection('users').insertOne({ _id: new mongoose.Types.ObjectId(stranger.userId), ...stranger });
  await rate(stranger).send(body).expect(404);
  const second = `/reviews/visits/${plan.visits[1].id}/ratings`;
  const secondForSameSitter = await request(reviewApp).post(second).set('x-test-actor', customer.userId)
    .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-csrf-token', 'synthetic-csrf')
    .set('Idempotency-Key', 'verified-same-sitter-second-visit').send({ rating: 5 });
  expect(secondForSameSitter.status).toBe(409);
  expect(secondForSameSitter.body.error.code).toBe('REVIEW_ALREADY_EXISTS');
  await connection.collection('bookings').updateOne({ _id: row.bookingId }, { $set: { state: 'IN_PROGRESS' } });
  await request(reviewApp).post(second).set('x-test-actor', customer.userId).set('Host', 'localhost').set('Origin', 'http://localhost')
    .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', 'unverified-rating-002').send({ rating: 5 }).expect(409);
  expect(await connection.models.SitterVisitOutcome.countDocuments({ visitId: plan.visits[1].id })).toBe(0);
});

test('Staff proposes a new directed time; only the owning customer may confirm before an atomic invitation is created', async () => {
  const sitter = await employee(), row = await visit({ start: '2026-11-23T02:00:00Z', requestedSitterId: sitter.userId });
  await connection.collection('users').updateOne({ _id: new mongoose.Types.ObjectId(sitter.userId) }, { $set: { displayName: 'Synthetic assigned sitter' } });
  const old = await connection.collection('bookings').findOne({ _id: row.bookingId });
  const body = { expectedVersion: 0, startAt: '2026-11-23T04:00:00Z' };
  const proposal = await module.proposals.propose(staff, String(row._id), body, 'staff-proposes-time');
  expect(proposal.state).toBe('PENDING_CUSTOMER_CONFIRMATION');
  expect(await module.proposals.getProposal({ actor: customer, proposalId: proposal.id })).toMatchObject({ sitter: { displayName: 'Synthetic assigned sitter' } });
  expect((await connection.collection('visits').findOne({ _id: row._id })).startAt).toEqual(row.startAt);
  expect(await module.repository.models.EmployeeVisitOffer.countDocuments({ visitId: row._id })).toBe(0);
  const stranger = actor('CUSTOMER');
  await expect(module.proposals.getProposal({ actor: stranger, proposalId: proposal.id })).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
  const input = { actor: customer, proposalId: proposal.id, expectedVersion: 0, selectedSlot: proposal.slots[0], idempotencyKey: 'customer-confirms-time' };
  const result = await module.proposals.confirmProposal(input);
  expect(result.offer).toMatchObject({ state: 'PENDING', sitterId: sitter.userId });
  expect(await module.proposals.confirmProposal(input)).toEqual(result);
  await expect(module.proposals.confirmProposal({ ...input, selectedSlot: { ...proposal.slots[0], startAt: '2026-11-23T03:30:00Z' } })).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  const changed = await connection.collection('visits').findOne({ _id: row._id });
  expect(changed.startAt).toEqual(new Date(body.startAt)); expect(changed.sitterId).toBeNull();
  expect((await connection.collection('bookings').findOne({ _id: row.bookingId })).checkoutSnapshot).toEqual(old.checkoutSnapshot);
  await module.dispatch.offers.accept(sitter, result.offer.id, 0, 'sitter-confirms-new-time');
  expect((await connection.collection('visits').findOne({ _id: row._id })).state).toBe('ASSIGNED');
  await request(app).post(`/api/v1/employee-scheduling/proposals/${proposal.id}/confirmation`).set('x-test-actor', customer.userId)
    .set('origin', 'http://127.0.0.1').set('host', '127.0.0.1')
    .set('x-csrf-token', 'synthetic-csrf').set('idempotency-key', 'injected-actor-rejected')
    .send({ expectedVersion: 0, selectedSlot: proposal.slots[0], actor: stranger }).expect(422);
});

test('AI candidates use employee registered areas and effective shifts instead of stale Staff matching windows', async () => {
  const sitter = await employee(), employeeId = new mongoose.Types.ObjectId(sitter.userId);
  await connection.collection('aisitterprofiles').updateOne({ userId: employeeId }, { $set: { areaCodes: ['STALE_AREA'], windows: [] } });
  const ai = createAiRepository(connection, clock, { employeeSchedulingEnabled: true });
  const slot = { start: Date.parse('2026-11-24T02:00:00Z'), end: Date.parse('2026-11-24T03:00:00Z'), localDate: '2026-11-24' };
  const context = { service: { _id: serviceId }, address: { areaCode: 'DISTRICT_HAI_BA_TRUNG' }, pets: [] };
  const initial = await ai.candidates(context, slot), candidate = initial.profiles.find(row => String(row.userId) === sitter.userId);
  expect(candidate.windows).toContainEqual({ weekday: 2, startMinute: 480, endMinute: 1080 });
  await module.repository.areas.replaceMine({ actor: sitter, areas: [], expectedVersion: 2, idempotencyKey: 'ai-area-removed' });
  const updated = await ai.candidates(context, slot);
  expect(updated.profiles.some(row => String(row.userId) === sitter.userId)).toBe(false);
});

test('system recovery previews precise area, requires customer consent and rechecks before acceptance', async () => {
  const sitter = await employee(), row = await visit({ start: '2026-10-29T02:00:00Z', areaCode: 'CITY_HANOI' });
  await employee(); // Another eligible employee must not replace the consented nominee.
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { location: 'HOME' } });
  const body = { expectedVersion: 0, startAt: '2026-11-01T02:00:00Z', areaCode: 'DISTRICT_HAI_BA_TRUNG', sitterId: sitter.userId };
  await expect(module.dispatch.invite(staff, String(row._id), { expectedVersion: 0 }, 'past-shift-invite')).rejects.toMatchObject({ code: 'SHIFT_START_REACHED' });
  const preview = await module.dispatch.previewCandidates(staff, String(row._id), { startAt: body.startAt, areaCode: body.areaCode });
  expect(preview.items.some(item => item.sitterId === sitter.userId)).toBe(true);
  await expect(module.dispatch.previewCandidates(customer, String(row._id), { startAt: body.startAt })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  const proposal = await module.proposals.propose(staff, String(row._id), body, 'system-recovery-proposal');
  expect(await module.proposals.propose(staff, String(row._id), body, 'system-recovery-proposal')).toEqual(proposal);
  expect(proposal).toMatchObject({ areaCode: body.areaCode, previousAreaCode: 'CITY_HANOI' });
  expect((await connection.collection('visits').findOne({ _id: row._id })).areaCode).toBe('CITY_HANOI');
  expect(await module.repository.models.EmployeeVisitOffer.countDocuments({ visitId: row._id })).toBe(0);
  const oldBooking = await connection.collection('bookings').findOne({ _id: row.bookingId });
  const input = { actor: customer, proposalId: proposal.id, expectedVersion: 0, selectedSlot: proposal.slots[0], idempotencyKey: 'confirm-system-recovery' };
  const result = await module.proposals.confirmProposal(input);
  expect(await module.proposals.confirmProposal(input)).toEqual(result);
  const revised = await connection.collection('visits').findOne({ _id: row._id });
  expect(revised).toMatchObject({ areaCode: body.areaCode, startAt: new Date(body.startAt), sitterId: null });
  expect(revised.snapshots).toEqual(row.snapshots);
  expect((await connection.collection('bookings').findOne({ _id: row.bookingId })).checkoutSnapshot).toEqual(oldBooking.checkoutSnapshot);
  const offer = await module.repository.models.EmployeeVisitOffer.findById(result.offer.id).lean();
  expect(offer).toMatchObject({ originRouteRequired: true, areaCode: body.areaCode });
  await module.dispatch.runBatch({ limit: 20 });
  expect(await module.repository.models.EmployeeVisitOffer.countDocuments({ visitId: row._id })).toBe(1);
  await connection.collection('aisitterprofiles').updateOne({ userId: new mongoose.Types.ObjectId(sitter.userId) }, { $set: { serviceIds: [] } });
  await expect(module.dispatch.offers.accept(sitter, result.offer.id, 0, 'recover-recheck-failed')).rejects.toMatchObject({ code: 'SERVICE_CAPABILITY_REQUIRED' });
  await connection.collection('aisitterprofiles').updateOne({ userId: new mongoose.Types.ObjectId(sitter.userId) }, { $set: { serviceIds: [serviceId] } });
  await module.dispatch.offers.accept(sitter, result.offer.id, 0, 'recover-recheck-success');
  expect((await connection.collection('visits').findOne({ _id: row._id })).state).toBe('ASSIGNED');
});

test('dispatch batches projected account/status prefilters while retaining authoritative eligibility', async () => {
  const workers = await Promise.all(Array.from({ length: 4 }, () => employee()));
  const row = await visit();
  await connection.collection('users').updateOne({ _id: new mongoose.Types.ObjectId(workers[1].userId) }, { $set: { state: 'LOCKED' } });
  await connection.collection('sitterstatuses').updateOne({ userId: new mongoose.Types.ObjectId(workers[2].userId) }, { $set: { status: 'SUSPENDED' } });
  const reads = [], checked = [];
  const repository = { ...module.repository,
    col: name => {
      const collection = module.repository.col(name);
      return new Proxy(collection, { get(target, key) {
        if (key === 'find') return (query, options) => {
          if (['users', 'sitterstatuses'].includes(name) && (query._id?.$in || query.userId?.$in)
            && !options?.projection?.displayName) reads.push({ name, query, projection: options?.projection });
          return target.find(query, options);
        };
        const value = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value;
      } });
    }, eligible: async (...args) => { checked.push(args[0]); return module.repository.eligible(...args); }
  };
  const dispatch = createEmployeeDispatchService({ repository, clock });
  const result = await dispatch.previewCandidates(staff, String(row._id), { startAt: row.startAt.toISOString() });
  expect(reads).toHaveLength(2);
  expect(reads.map(read => read.projection)).toEqual([{ _id: 1 }, { userId: 1 }]);
  expect(reads.every(read => (read.query._id?.$in ?? read.query.userId.$in).length <= 100)).toBe(true);
  expect(checked).toContain(workers[0].userId);
  expect(checked).not.toContain(workers[1].userId); expect(checked).not.toContain(workers[2].userId);
  expect(result.items.some(item => item.sitterId === workers[0].userId)).toBe(true);
});

test('recovery requires escalation for replacements and rejects unrelated areas, missing origin, unpaid and boarding changes', async () => {
  const sitter = await employee(), other = await employee();
  const row = await visit({ start: '2026-11-26T02:00:00Z', requestedSitterId: sitter.userId });
  const body = { expectedVersion: 0, startAt: '2026-11-26T04:00:00Z', sitterId: other.userId };
  await connection.collection('visits').updateOne({ _id: row._id }, { $unset: { dispatchReview: 1 } });
  await expect(module.proposals.propose(staff, String(row._id), body, 'no-directed-substitute')).rejects.toMatchObject({ code: 'SYSTEM_DISPATCH_IN_PROGRESS' });
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { dispatchReview: { code: 'DIRECTED_SCHEDULE_REVIEW_REQUIRED' } } });
  await expect(module.proposals.propose(staff, String(row._id), { ...body, sitterId: sitter.userId, areaCode: 'DISTRICT_HOAN_KIEM' }, 'no-area-relocation')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  const system = await visit({ start: '2026-11-26T02:00:00Z' });
  await connection.collection('aisitterprofiles').updateOne({ userId: new mongoose.Types.ObjectId(other.userId) }, { $set: { starts: [] } });
  await expect(module.proposals.propose(staff, String(system._id), body, 'no-origin-bypass')).rejects.toMatchObject({ code: 'DAY_ORIGIN_MISSING' });
  const unpaid = await visit({ prepay: true });
  await expect(module.proposals.propose(staff, String(unpaid._id), body, 'no-payment-bypass')).rejects.toMatchObject({ code: 'VISIT_UNAVAILABLE' });
  const boarding = await visit({ boarding: true });
  await expect(module.proposals.propose(staff, String(boarding._id), body, 'no-boarding-reschedule')).rejects.toMatchObject({ code: 'STAY_CHANGE_REQUIRES_REVIEW' });
});

test('failed automatic dispatch persists bounded reasons and never broadens a city booking to district staff', async () => {
  const sitter = await employee(), row = await visit({ start: '2026-11-27T02:00:00Z', areaCode: 'CITY_HANOI' });
  const city = await module.repository.models.EmployeeAvailability.find({ areas: 'CITY_HANOI' }).lean();
  await connection.collection('aisitterprofiles').updateMany({ userId: { $in: city.map(item => new mongoose.Types.ObjectId(item._id)) } }, { $set: { serviceIds: [] } });
  const preview = await module.dispatch.previewCandidates(staff, String(row._id), { startAt: row.startAt.toISOString() });
  expect(preview.items.some(item => item.sitterId === sitter.userId)).toBe(false);
  expect(preview.diagnostics).toMatchObject({ eligible: 0 });
  await connection.collection('visits').updateOne({ _id: row._id }, { $unset: { dispatchReview: 1 } });
  await module.dispatch.runBatch({ limit: 20 });
  const saved = await connection.collection('visits').findOne({ _id: row._id });
  expect(saved.dispatchReview).toMatchObject({ code: 'NO_ELIGIBLE_SITTER', diagnostics: { eligible: 0 } });
  expect(JSON.stringify(saved.dispatchReview.diagnostics)).not.toContain(sitter.userId);
});


test('ranked OUTDOOR assignment retains its policy snapshot and records one verified customer rating after completed care', async () => {
  const sitter = await employee(), row = await visit({ start: '2026-10-31T02:00:00Z', requestedSitterId: sitter.userId });
  await connection.collection('visits').updateOne({ _id: row._id }, {
    $set: { location: 'OUTDOOR', 'snapshots.checklistItemIds': ['pet-condition'] }
  });
  const { matchingModels } = await import('../../src/models/sitter-matching.model.js');
  const matching = matchingModels(connection);
  await matching.SitterRankingPolicy.create({ version: 1, status: 'APPROVED', effectiveAt: new Date('2026-01-01'), approvedAt: new Date('2026-01-01'),
    approvalSource: 'SYNTHETIC_ISOLATED_POLICY', reason: 'Synthetic operational scoring test', weights: { fit: 30, travel: 25, quality: 20, reliability: 15, workload: 10 } });
  const archived = { version: 'archived-dispatch-model', weights: { fit: 100, travel: 0, quality: 0, reliability: 0, workload: 0 },
    trainingRows: 200, testMae: 1, baselineMae: 2, testGroups: 10, trainedUntil: new Date(0).toISOString() };
  await matching.SitterRankModel.create({ ...archived, state: 'APPROVED', sha256: digest(archived), approvedAt: new Date(1000) });
  const routingProvider = { validatePoints: () => {}, cacheTtlMs: 0, matrix: async points => ({ map: new Map(points.flatMap(a => points.map(b => [edgeKey(a, b), 0]))), recordedAt: new Date(clock()), source: 'SYNTHETIC_TEST_ROUTE' }) };
  const dispatch = createEmployeeDispatchService({ repository: module.repository, clock,
    ranker: createOperationalRanker({ connection, routingProvider, clock }) });
  await dispatch.runBatch({ limit: 20 });
  const offer = await module.repository.models.EmployeeVisitOffer.findOne({ visitId: row._id }).select('+featureSnapshot').lean();
  expect(offer.featureSnapshot).toMatchObject({ version: 'PWC_MATCH_FEATURES_V1', sitterId: sitter.userId, features: { fit: 0 }, policyVersion: 1, modelVersion: null });
  expect(JSON.stringify(await dispatch.offers.detail(sitter, String(offer._id)))).not.toContain('featureSnapshot');
  await dispatch.offers.accept(sitter, String(offer._id), 0, 'accept-captured-operational-offer');
  const assigned = await connection.collection('visits').findOne({ _id: row._id });
  expect(assigned.assignedFeatureSnapshot.features).toEqual(offer.featureSnapshot.features);
  expect(assigned.assignedFeatureSnapshot.sitterId).toBe(sitter.userId);
  expect(await matching.SitterVisitOutcome.countDocuments({ sitterId: new mongoose.Types.ObjectId(sitter.userId) })).toBe(0);

  // UC-41 GBR-24: the completed visit carries an acknowledged urgent replacement assignment.
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { handoverRequired: true,
    handoverAccepted: true, handoverLateCheckInExempt: true, assignedAt: new Date(+row.startAt - 40 * 60000) } });
  let at = +row.startAt + 10 * 60000;
  const finance = createBookingFinanceSourceService({ connection, clock: () => new Date(at) });
  const stored = new Map();
  const images = createPrivateImageService({ connection, secret: 'isolated-replay-example-media-key', media: {
    upload: async image => stored.set(image.storageRef, image),
    read: async ({ storageRef }) => stored.get(storageRef)
  } });
  for (const model of Object.values(privateImageModels(connection))) { await model.createCollection(); await model.createIndexes(); }
  const bytes = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#33885f' } }).png().toBuffer();
  const upload = async suffix => (await images.upload({
    actor: sitter, body: bytes, contentType: 'image/png', idempotencyKey: `demo-replay-image-${suffix}`
  })).id;
  const visitId = String(row._id);
  const input = { actor: sitter, visitId };
  const started = await finance.checkIn({
    ...input, expectedVersion: assigned.version, mediaId: await upload('arrival'), idempotencyKey: 'demo-replay-arrival'
  });
  const checklist = await finance.updateChecklist({
    ...input, expectedVersion: started.version, items: [{ itemId: 'pet-condition', status: 'DONE' }],
    idempotencyKey: 'demo-replay-checklist', customerNote: 'Thú cưng đã ăn uống bình thường.'
  });
  at = row.endAt.getTime();
  const completed = await finance.checkOut({
    ...input, expectedVersion: checklist.version, mediaId: await upload('departure'), idempotencyKey: 'demo-replay-departure'
  });
  expect(stored.size).toBe(2);
  expect(completed.state).toBe('COMPLETED');
  expect((await connection.collection('bookings').findOne({ _id: row.bookingId })).state).toBe('COMPLETED');
  expect(await matching.SitterVisitOutcome.countDocuments({ visitId: row._id })).toBe(0);

  reviewNow = at + 8 * 86400000;
  const afterSevenDays = await request(reviewApp).post(`/reviews/visits/${visitId}/ratings`)
    .set('x-test-actor', customer.userId).set('Host', 'localhost').set('Origin', 'http://localhost')
    .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', 'late-customer-rating-8days')
    .send({ rating: 4, expectedVersion: completed.version });
  expect(afterSevenDays.status).toBe(409);
  expect(afterSevenDays.body.error.code).toBe('REVIEW_WINDOW_EXPIRED');
  at += 60000;
  reviewNow = at;
  const rate = () => request(reviewApp).post(`/reviews/visits/${visitId}/ratings`)
    .set('x-test-actor', customer.userId).set('Host', 'localhost').set('Origin', 'http://localhost')
    .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', 'demo-replay-customer-rating')
    .send({ rating: 4, expectedVersion: completed.version }).expect(201);
  const accepted = await rate();
  expect((await rate()).body.data).toEqual(accepted.body.data);
  const outcomes = await matching.SitterVisitOutcome.find({ visitId: row._id }).select('+provenance').lean();
  expect(outcomes).toHaveLength(1);
  expect(await payroll.PayrollServiceCredit.findOne({ visitId: row._id }).lean()).toMatchObject({ onTime: true });
  expect(outcomes[0]).toMatchObject({ rating: 4, onTime: true, occurredAt: new Date(at),
    provenance: { labelVersion: 'VERIFIED_CUSTOMER_SATISFACTION_V1' } });
});

test('operational advice may reorder the complete eligible set but cannot add or remove employees', async () => {
  await employee(); await employee();
  const row = await visit({ start: '2026-11-27T02:00:00Z' }), input = { startAt: row.startAt.toISOString() };
  const baseline = await module.dispatch.previewCandidates(staff, String(row._id), input);
  expect(baseline.items.length).toBeGreaterThanOrEqual(2);
  const reverse = createEmployeeDispatchService({ repository: module.repository, clock, ranker: async ({ sitterIds }) => [...sitterIds].reverse() });
  expect((await reverse.previewCandidates(staff, String(row._id), input)).items.map(item => item.sitterId))
    .toEqual(baseline.items.map(item => item.sitterId).reverse());
  for (const ranker of [async ({ sitterIds }) => sitterIds.slice(1), async ({ sitterIds }) => ['f'.repeat(24), ...sitterIds.slice(1)], async () => { throw new Error('Synthetic unavailable advice'); }]) {
    const fallback = createEmployeeDispatchService({ repository: module.repository, clock, ranker });
    expect((await fallback.previewCandidates(staff, String(row._id), input)).items.map(item => item.sitterId))
      .toEqual(baseline.items.map(item => item.sitterId));
  }
});


test('new employee can be verified, manually invited and accept without any previous work or ratings', async () => {
  const newcomer = await employee(), userId = new mongoose.Types.ObjectId(newcomer.userId);
  await connection.collection('services').updateOne({ _id: serviceId }, { $setOnInsert: { code: 'synthetic-newcomer-service' } }, { upsert: true });
  await connection.collection('aisitterprofiles').deleteOne({ userId });
  const row = await visit({ requestedSitterId: newcomer.userId });
  const before = await module.dispatch.previewCandidates(staff, String(row._id), { startAt: row.startAt.toISOString(), mode: 'MANUAL' });
  expect(before.items).toEqual([]); expect(before.blocked).toEqual([expect.objectContaining({ sitterId: newcomer.userId, reason: 'SERVICE_CAPABILITY_REQUIRED' })]);
  const capabilities = createSitterCapabilityService({ connection, clock });
  const admin = { ...actor('ADMIN'), expiresAt: clock() + 60000 };
  await connection.collection('users').insertOne({ _id: new mongoose.Types.ObjectId(admin.userId), ...admin });
  const body = { expectedVersion: 0, serviceIds: [String(serviceId)], species: ['DOG'], allowedTraits: [], maxPets: 2, maxWeightKg: 10, active: true, reason: 'Synthetic practical skill verification' };
  await expect(capabilities.save({ actor: { ...customer, expiresAt: clock() + 60000 }, userId: newcomer.userId, body, key: 'verify-no-customer' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  for (const roles of [['STAFF'], ['ADMIN']]) {
    await expect(capabilities.save({ actor: { ...staff, roles, expiresAt: admin.expiresAt }, userId: newcomer.userId, body, key: 'verify-no-staff' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  }
  const result = await capabilities.save({ actor: admin, userId: newcomer.userId, body, key: 'verify-newcomer-skill' });
  expect(await capabilities.save({ actor: admin, userId: newcomer.userId, body, key: 'verify-newcomer-skill' })).toEqual(result);
  await expect(capabilities.save({ actor: admin, userId: newcomer.userId, body: { ...body, maxPets: 3 }, key: 'verify-newcomer-skill' })).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  await expect(capabilities.save({ actor: admin, userId: newcomer.userId, body, key: 'verify-newcomer-stale' })).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
  const profile = await connection.collection('aisitterprofiles').findOne({ userId });
  expect(profile.starts).toEqual([]); expect(profile.windows).toEqual([]);
  const manual = await module.dispatch.previewCandidates(staff, String(row._id), { startAt: row.startAt.toISOString(), mode: 'MANUAL' });
  expect(manual.items).toEqual([expect.objectContaining({ sitterId: newcomer.userId })]);
  const automatic = await module.dispatch.previewCandidates(staff, String(row._id), { startAt: row.startAt.toISOString() });
  expect(automatic.items).toEqual([]); expect(automatic.diagnostics.rejected.DAY_ORIGIN_MISSING).toBe(1);
  await expect(module.dispatch.previewCandidates(staff, String(row._id), { startAt: new Date(+row.startAt + 3600000).toISOString(), mode: 'MANUAL' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  const invitation = await module.dispatch.invite(staff, String(row._id), { expectedVersion: 0, sitterId: newcomer.userId }, 'manual-newcomer-invite');
  expect((await connection.collection('visits').findOne({ _id: row._id })).sitterId).toBeNull();
  await module.dispatch.offers.accept(newcomer, invitation.offerId, 0, 'newcomer-accepts-first-job');
  expect(String((await connection.collection('visits').findOne({ _id: row._id })).sitterId)).toBe(newcomer.userId);
  expect(await module.repository.models.EmployeeScheduleEvent.countDocuments({ type: 'CapabilityVerified', sitterId: newcomer.userId })).toBe(1);
});

test('daily origins are self-scoped, versioned, idempotent and preserve capabilities and working hours', async () => {
  const owner = await employee(), other = await employee();
  const url = '/api/v1/employee-scheduling/day-origins';
  await request(app).get(url).expect(401);
  await request(app).get(url).set('x-test-actor', staff.userId).expect(403);
  const existing = (await request(app).get(url).set('x-test-actor', owner.userId).expect(200)).body.data;
  const before = await connection.collection('aisitterprofiles').findOne({ userId: new mongoose.Types.ObjectId(owner.userId) });
  const otherBefore = await connection.collection('aisitterprofiles').findOne({ userId: new mongoose.Types.ObjectId(other.userId) });
  const body = { expectedVersion: existing.version, localDate: '2026-11-02', coordinates: [105.86, 21.02], availableFrom: '2026-11-02T01:00:00Z', availableUntil: '2026-11-02T11:00:00Z' };
  await request(app).put(url).set('x-test-actor', owner.userId).send(body).expect(403);
  const send = (payload, key) => request(app).put(url).set('host', '127.0.0.1').set('origin', 'http://127.0.0.1').set('x-test-actor', owner.userId).set('X-CSRF-Token', 'synthetic-csrf').set('Idempotency-Key', key).send(payload);
  const first = await send(body, 'self-origin-declaration').expect(200);
  const second = await send(body, 'self-origin-declaration').expect(200);
  expect(second.body.data).toEqual(first.body.data);
  await send({ ...body, expectedVersion: first.body.data.version, userId: other.userId }, 'origin-no-foreign-user').expect(422);
  await send(body, 'origin-stale-version').expect(409);
  await send({ ...body, expectedVersion: first.body.data.version, availableUntil: '2026-11-03T11:00:00Z' }, 'origin-invalid-overnight').expect(422);
  const after = await connection.collection('aisitterprofiles').findOne({ userId: new mongoose.Types.ObjectId(owner.userId) });
  expect(after.serviceIds).toEqual(before.serviceIds); expect(after.windows).toEqual(before.windows);
  expect(after.starts).toHaveLength(30); expect(after.version).toBe(existing.version + 1);
  expect(await connection.collection('aisitterprofiles').findOne({ userId: new mongoose.Types.ObjectId(other.userId) })).toEqual(otherBefore);
});


const withdrawalRoot = '/api/v1/employee-scheduling';
const withdrawalPath = row => `${withdrawalRoot}/visits/${row._id}`;
const readWithdrawal = (row, sitter) => request(app).get(`${withdrawalPath(row)}/withdrawal-options`).set('x-test-actor', sitter.userId);
const sendWithdrawal = (row, sitter, body, key) => request(app).post(`${withdrawalPath(row)}/withdrawals`)
  .set({ 'x-test-actor': sitter.userId, 'X-CSRF-Token': 'synthetic-csrf', 'Idempotency-Key': key, Host: 'localhost', Origin: 'http://localhost' }).send(body);
const decideWithdrawal = (row, reviewer, expectedVersion, decision = 'RELEASE', key = 'review-withdrawal:' + row._id) =>
  request(app).post(`${withdrawalPath(row)}/withdrawal-decisions`)
    .set({ 'x-test-actor': reviewer.userId, 'X-CSRF-Token': 'synthetic-csrf', 'Idempotency-Key': key, Host: 'localhost', Origin: 'http://localhost' })
    .send({ expectedVersion, decision, reason: 'Reviewed synthetic request' });
async function assignedForWithdrawal(sitter, start) {
  const row = await visit({ start });
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { state: 'ASSIGNED', sitterId: new mongoose.Types.ObjectId(sitter.userId) } });
  await connection.collection('bookings').updateOne({ _id: row.bookingId }, { $set: { state: 'ASSIGNED' } });
  return row;
}

test('Pet Sitter assignment list keeps cancelled visits when the state filter is cleared', async () => {
  const sitter = actor('PET_SITTER');
  await connection.collection('users').insertOne({ _id: new mongoose.Types.ObjectId(sitter.userId), ...sitter });
  const assigned = await assignedForWithdrawal(sitter, '2026-10-30T15:00:00Z');
  const cancelled = await assignedForWithdrawal(sitter, '2026-10-30T16:00:00Z');
  await connection.collection('visits').updateOne({ _id: cancelled._id }, { $set: { state: 'CANCELLED' } });
  const list = query => request(app).get(`${withdrawalRoot}/assignments`).query(query).set('x-test-actor', sitter.userId).expect(200);

  const filtered = await list({ state: 'CANCELLED' });
  expect(filtered.body.data.items).toEqual([
    expect.objectContaining({ id: String(cancelled._id), state: 'CANCELLED', canWithdraw: false })
  ]);
  const all = await list({});
  expect(new Set(all.body.data.items.map(row => row.id))).toEqual(new Set([String(assigned._id), String(cancelled._id)]));
});

test('Pet Sitter assignment list filters by Vietnam local date, area and state before cursor paging', async () => {
  const sitter = actor('PET_SITTER');
  await connection.collection('users').insertOne({ _id: new mongoose.Types.ObjectId(sitter.userId), ...sitter });
  const matchingRows = [
    await assignedForWithdrawal(sitter, '2026-10-30T15:00:00Z'),
    await assignedForWithdrawal(sitter, '2026-10-30T16:59:59.999Z')
  ];
  const otherArea = await assignedForWithdrawal(sitter, '2026-10-30T15:00:00Z');
  const otherState = await assignedForWithdrawal(sitter, '2026-10-30T15:00:00Z');
  const nextLocalDay = await assignedForWithdrawal(sitter, '2026-10-30T17:00:00Z');
  await connection.collection('visits').updateOne({ _id: otherArea._id }, { $set: { areaCode: 'DISTRICT_DONG_DA' } });
  await connection.collection('visits').updateOne({ _id: otherState._id }, { $set: { state: 'IN_PROGRESS' } });

  const filter = { fromDate: '2026-10-30', toDate: '2026-10-30', areaCode: 'DISTRICT_HAI_BA_TRUNG', state: 'ASSIGNED', limit: '1' };
  const first = await request(app).get(`${withdrawalRoot}/assignments`).query(filter).set('x-test-actor', sitter.userId).expect(200);
  expect(first.body.data.items).toHaveLength(1);
  expect(first.body.data.nextCursor).toBeTruthy();
  const second = await request(app).get(`${withdrawalRoot}/assignments`).query({ ...filter, cursor: first.body.data.nextCursor })
    .set('x-test-actor', sitter.userId).expect(200);
  expect(second.body.data.items).toHaveLength(1);
  expect(new Set([...first.body.data.items, ...second.body.data.items].map(row => row.id)))
    .toEqual(new Set(matchingRows.map(row => String(row._id))));

  await request(app).get(`${withdrawalRoot}/assignments`).query({ fromDate: '2026-02-30' })
    .set('x-test-actor', sitter.userId).expect(422);
  await request(app).get(`${withdrawalRoot}/assignments`).query({ fromDate: '2026-11-01', toDate: '2026-10-30' })
    .set('x-test-actor', sitter.userId).expect(422);
  await request(app).get(`${withdrawalRoot}/assignments`).query({ areaCode: 'DISTRICT UNKNOWN' })
    .set('x-test-actor', sitter.userId).expect(422);
  expect(nextLocalDay.startAt.toISOString()).toBe('2026-10-30T17:00:00.000Z');
});

test.each([
  ['2026-10-30T15:01:00Z', 'EARLY'], ['2026-10-30T15:00:00Z', 'EARLY'], ['2026-10-30T14:59:00Z', 'LATE']
])('UC-82 GBR-21 chooses mode for %s on the server', async (start, mode) => {
  const sitter = await employee(), row = await assignedForWithdrawal(sitter, start);
  const response = await readWithdrawal(row, sitter).expect(200);
  expect(response.body.data).toMatchObject({ visitId: String(row._id), mode, version: 0 });
});

test('UC-82 GBR-21 requires approval even at exactly 12 hours', async () => {
  const sitter = await employee(), row = await assignedForWithdrawal(sitter, '2026-10-30T15:00:00Z');
  const result = await sendWithdrawal(row, sitter, {
    expectedVersion: 0, expectedMode: 'EARLY', reasonCode: 'ILLNESS'
  }, 'withdraw-at-twelve-hours').expect(200);
  expect(result.body.data).toMatchObject({ mode: 'EARLY', version: 1 });
  const stored = await connection.collection('visits').findOne({ _id: row._id });
  expect(stored).toMatchObject({ state: 'ASSIGNED', sitterId: new mongoose.Types.ObjectId(sitter.userId),
    withdrawalRequest: { reasonCode: 'ILLNESS' } });
  await decideWithdrawal(row, sitter, 1).expect(403);
  const admin = actor('ADMIN'), sale = actor('SALE_STAFF');
  await connection.collection('users').insertMany([admin, sale].map(user => ({ _id: new mongoose.Types.ObjectId(user.userId), ...user })));
  await decideWithdrawal(row, sale, 1).expect(403);
  await decideWithdrawal(row, admin, 1, 'REJECT').expect(200);
  await decideWithdrawal(row, admin, 1, 'REJECT').expect(200);
  expect(await connection.collection('visits').findOne({ _id: row._id })).toMatchObject({ state: 'ASSIGNED', version: 2 });
  const audit = await request(app).get(`${withdrawalRoot}/access-note-audit`)
    .query({ visitId: String(row._id), kind: 'visitChanges' }).set('x-test-actor', admin.userId).expect(200);
  expect(audit.body.data.items.map(item => item.type)).toEqual(['VisitWithdrawalRejected', 'VisitWithdrawalRequested']);
  const notices = await connection.collection('notifications').find({ eventType: 'VisitWithdrawalRejected', 'metadata.visitId': String(row._id) }).toArray();
  expect(notices.map(item => item.recipientId)).toEqual(expect.arrayContaining([sitter.userId, customer.userId, staff.userId, admin.userId]));
  expect(notices.every(item => item.emailDelivery.state === 'PENDING' && !item.message.includes('Reviewed synthetic request'))).toBe(true);
  expect(notices.some(item => item.recipientId === sale.userId)).toBe(false);
});

test('UC-82 GBR-21 MSG56 scopes requests, stores a late request once and preserves the assignment', async () => {
  const sitter = await employee(), other = await employee(), row = await assignedForWithdrawal(sitter, '2026-10-30T11:00:00Z');
  const input = { expectedVersion: 0, expectedMode: 'LATE', reasonCode: 'ILLNESS', note: 'Synthetic note' };
  await request(app).get(`${withdrawalPath(row)}/withdrawal-options`).expect(401);
  await readWithdrawal(row, customer).expect(403);
  await readWithdrawal(row, other).expect(404);
  await sendWithdrawal(row, other, input, 'withdraw-foreign').expect(404);
  await request(app).post(`${withdrawalPath(row)}/withdrawals`).set('x-test-actor', sitter.userId).send(input).expect(403);
  await sendWithdrawal(row, sitter, { ...input, reasonCode: '' }, 'withdraw-no-reason').expect(422);
  const crossed = await sendWithdrawal(row, sitter, { ...input, expectedMode: 'EARLY' }, 'withdraw-crossed').expect(409);
  expect(crossed.body.error.code).toBe('WITHDRAWAL_MODE_CHANGED');
  const first = await sendWithdrawal(row, sitter, input, 'withdraw-late-first').expect(200);
  expect(first.body.data).toMatchObject({ mode: 'LATE', version: 1 });
  expect((await sendWithdrawal(row, sitter, input, 'withdraw-late-first').expect(200)).body.data).toEqual(first.body.data);
  await sendWithdrawal(row, sitter, { ...input, note: 'Changed' }, 'withdraw-late-first').expect(409);
  await sendWithdrawal(row, sitter, { ...input, expectedVersion: 1 }, 'withdraw-late-again').expect(409);
  const list = await request(app).get(`${withdrawalRoot}/assignments`).set('x-test-actor', sitter.userId).expect(200);
  expect(list.body.data.items).toContainEqual(expect.objectContaining({ id: String(row._id), canWithdraw: false }));
  const events = await module.repository.models.EmployeeScheduleEvent.find({ visitId: String(row._id) }).lean();
  expect(events.map(event => event.type)).toEqual(['VisitWithdrawalRequested']);
  const stored = await connection.collection('visits').findOne({ _id: row._id });
  expect(stored.state).toBe('ASSIGNED');
  expect(String(stored.sitterId)).toBe(sitter.userId);
  const queue = await request(app).get(`${withdrawalRoot}/dispatch`).set('x-test-actor', staff.userId).expect(200);
  expect(queue.body.data.withdrawalRequests).toContainEqual(expect.objectContaining({
    id: String(row._id), sitterId: sitter.userId, reasonCode: 'ILLNESS', note: 'Synthetic note', startAt: row.startAt.toISOString()
  }));
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { state: 'IN_PROGRESS', checkInAt: new Date(clock()) }, $inc: { version: 1 } });
  await sendWithdrawal(row, sitter, { ...input, expectedVersion: 2 }, 'withdraw-checked-in').expect(409);
  expect((await module.dispatch.queue(staff)).withdrawalRequests.some(item => item.id === String(row._id))).toBe(false);
});

test('directed withdrawal waits for customer replacement consent and retains the handover guard', async () => {
  const sitter = await employee(), replacement = await employee();
  const row = await visit({ start: '2026-11-23T02:00:00Z', requestedSitterId: sitter.userId });
  const dedicatedService = oid();
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: {
    serviceId: dedicatedService, 'snapshots.care': { schemaVersion: 1, capturedAt: new Date(clock()), pets: row.snapshots.pets }
  } });
  await connection.collection('aisitterprofiles').updateMany({
    userId: { $in: [sitter.userId, replacement.userId].map(value => new mongoose.Types.ObjectId(value)) }
  }, { $set: { serviceIds: [dedicatedService] } });
  const offered = await module.dispatch.invite(staff, String(row._id), { expectedVersion: 0, sitterId: sitter.userId }, 'withdraw-first-offer');
  await module.dispatch.offers.accept(sitter, offered.offerId, 0, 'withdraw-first-accept');
  const list = await request(app).get(`${withdrawalRoot}/assignments`).set('x-test-actor', sitter.userId).expect(200);
  expect(list.body.data.items).toContainEqual(expect.objectContaining({ id: String(row._id), canWithdraw: true }));
  const options = (await readWithdrawal(row, sitter).expect(200)).body.data;
  const input = { expectedVersion: options.version, expectedMode: 'EARLY', reasonCode: 'FAMILY_EMERGENCY' };
  const send = key => sendWithdrawal(row, sitter, input, key);
  const responses = await Promise.all([send('withdraw-early-first'), send('withdraw-early-racing')]);
  expect(responses.map(response => response.status).sort()).toEqual([200, 409]);
  const index = responses.findIndex(response => response.status === 200);
  const first = responses[index].body.data;
  expect(first.mode).toBe('EARLY');
  expect((await send(index === 0 ? 'withdraw-early-first' : 'withdraw-early-racing').expect(200)).body.data).toEqual(first);
  expect(await connection.collection('visits').findOne({ _id: row._id })).toMatchObject({ state: 'ASSIGNED' });
  const staffHeaders = { 'x-test-actor': staff.userId, Host: 'localhost', Origin: 'http://localhost' };
  const review = await request(app).get(`${withdrawalPath(row)}/withdrawal-review`).set(staffHeaders).expect(200);
  expect(review.body.data.requiresCustomerConfirmation).toBe(true);
  const board = await request(app).get(`${withdrawalRoot}/visit-board?tab=all&visitId=${row._id}`).set(staffHeaders).expect(200);
  expect(board.body.data.items[0]).toMatchObject({ id: String(row._id), withdrawalRequiresCustomerConfirmation: true });
  await request(app).get(`${withdrawalPath(row)}/reassignment`).set(staffHeaders).expect(409);
  const direct = await request(app).post(`${withdrawalPath(row)}/reassignments`)
    .set({ ...staffHeaders, 'X-CSRF-Token': 'synthetic-csrf', 'Idempotency-Key': 'withdraw-direct-reassign-blocked' })
    .send({ expectedVersion: first.version, sitterId: replacement.userId, reason: 'Thử giao lại trực tiếp' }).expect(409);
  expect(direct.body.error.code).toBe('DIRECTED_WITHDRAWAL_CONSENT_REQUIRED');
  expect(await connection.collection('visits').findOne({ _id: row._id })).toMatchObject({
    state: 'ASSIGNED', version: first.version, sitterId: new mongoose.Types.ObjectId(sitter.userId)
  });
  await decideWithdrawal(row, staff, first.version).expect(200);
  const saved = await connection.collection('visits').findOne({ _id: row._id });
  expect(saved).toMatchObject({ state: 'SCHEDULED', sitterId: null, handoverRequired: true, handoverAccepted: false });
  expect(String(saved.requestedSitterId)).toBe(sitter.userId);
  const { EmployeeVisitOffer, EmployeeScheduleEvent } = module.repository.models;
  expect(await EmployeeScheduleEvent.countDocuments({ visitId: String(row._id), sitterId: sitter.userId, type: 'VisitWithdrawalApproved' })).toBe(1);
  expect(await EmployeeVisitOffer.countDocuments({ visitId: row._id, state: 'PENDING' })).toBe(0);
  const current = await connection.collection('visits').findOne({ _id: row._id });
  expect(current.dispatchReview.code).toBe('DIRECTED_SCHEDULE_REVIEW_REQUIRED');
  await expect(module.dispatch.invite(staff, String(row._id), { expectedVersion: current.version, sitterId: replacement.userId }, 'withdraw-no-manual-bypass'))
    .rejects.toMatchObject({ code: 'DIRECTED_SCHEDULE_REVIEW_REQUIRED' });
  const preview = await module.dispatch.previewCandidates(staff, String(row._id), { startAt: current.startAt.toISOString(), mode: 'REPLACEMENT' });
  expect(preview.items.map(item => item.sitterId)).toContain(replacement.userId);
  expect(preview.items.map(item => item.sitterId)).not.toContain(sitter.userId);
  const proposal = await module.proposals.propose(staff, String(row._id), { expectedVersion: current.version,
    startAt: current.startAt.toISOString(), sitterId: replacement.userId }, 'withdraw-propose-replacement');
  expect(proposal).toMatchObject({ previousSitterId: sitter.userId, sitterId: replacement.userId, state: 'PENDING_CUSTOMER_CONFIRMATION' });
  expect(await EmployeeVisitOffer.countDocuments({ visitId: row._id, state: 'PENDING' })).toBe(0);
  const inputConfirmation = { actor: customer, proposalId: proposal.id, expectedVersion: 0, selectedSlot: proposal.slots[0], idempotencyKey: 'withdraw-confirm-replacement' };
  const confirmed = await module.proposals.confirmProposal(inputConfirmation);
  expect(await module.proposals.confirmProposal(inputConfirmation)).toEqual(confirmed);
  expect(String((await connection.collection('visits').findOne({ _id: row._id })).requestedSitterId)).toBe(replacement.userId);
  await module.dispatch.offers.accept(replacement, confirmed.offer.id, 0, 'withdraw-replacement-accept');
  expect(await connection.collection('visits').findOne({ _id: row._id })).toMatchObject({ state: 'ASSIGNED', handoverRequired: true, handoverAccepted: false });
  await request(app).get(`${withdrawalPath(row)}/care`).set('x-test-actor', replacement.userId).expect(403);
  const handover = (await request(app).get(`${withdrawalPath(row)}/handover`).set('x-test-actor', replacement.userId).expect(200)).body.data;
  expect(handover).toMatchObject({ state: 'PENDING', note: { reasonCode: 'FAMILY_EMERGENCY' }, assignedAt: new Date(clock()).toISOString() });
  expect(await connection.collection('notifications').countDocuments({ eventType: 'VisitHandoverRequired', recipientId: replacement.userId, 'metadata.visitId': String(row._id) })).toBe(1);
});

test('UC-38 ST-BKG-24: after Staff approves a non-directed sitter withdrawal, Visit Board exposes Reassign and manual reassignment revokes auto-offers and flags handover', async () => {
  const sitter = await employee({ configure: false }), replacement = await employee({ configure: false });
  for (const s of [sitter, replacement]) {
    await module.repository.areas.replaceMine({ actor: s, areas: ['DISTRICT_HOAN_KIEM'], expectedVersion: 0, idempotencyKey: `bkg24-area-${s.userId}` });
    await seedLegacyAvailability(s);
  }
  const row = await visit({ start: '2026-10-30T08:00:00Z', areaCode: 'DISTRICT_HOAN_KIEM' });
  const dedicatedService = oid();
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: {
    serviceId: dedicatedService, 'snapshots.care': { schemaVersion: 1, capturedAt: new Date(clock()), pets: row.snapshots.pets }
  } });
  await connection.collection('aisitterprofiles').updateMany({
    userId: { $in: [sitter.userId, replacement.userId].map(value => new mongoose.Types.ObjectId(value)) }
  }, { $set: { serviceIds: [dedicatedService] } });

  const offered = await module.dispatch.invite(staff, String(row._id), { expectedVersion: 0, sitterId: sitter.userId }, `bkg24-offer-${row._id}`);
  await module.dispatch.offers.accept(sitter, offered.offerId, 0, `bkg24-accept-${row._id}`);

  const options = (await readWithdrawal(row, sitter).expect(200)).body.data;
  const submitted = (await sendWithdrawal(row, sitter, {
    expectedVersion: options.version, expectedMode: options.mode, reasonCode: 'FAMILY_EMERGENCY', note: 'Bận đột xuất'
  }, `bkg24-withdraw-${row._id}`).expect(200)).body.data;

  await decideWithdrawal(row, staff, submitted.version).expect(200);
  const releasedAfterApproval = await connection.collection('visits').findOne({ _id: row._id });
  expect(isReleasedAfterWithdrawal(releasedAfterApproval)).toBe(true);

  // Automatic GBR-21 re-offering creates a pending offer for replacement, while Visit Board still exposes Reassign.
  const { EmployeeVisitOffer } = module.repository.models;
  const autoOfferCount = await EmployeeVisitOffer.countDocuments({ visitId: row._id, state: 'PENDING' });
  expect(autoOfferCount).toBeGreaterThanOrEqual(1);

  const staffHeaders = { 'x-test-actor': staff.userId, Host: 'localhost', Origin: 'http://localhost' };
  const needsBoard = await request(app).get(`${withdrawalRoot}/visit-board?tab=needs-action`).set(staffHeaders).expect(200);
  const needsRow = needsBoard.body.data.items.find(item => item.id === String(row._id));
  expect(needsRow).toMatchObject({ id: String(row._id), state: 'SCHEDULED', canReassignAfterWithdrawal: true });

  const allBoard = await request(app).get(`${withdrawalRoot}/visit-board?tab=all&visitId=${row._id}`).set(staffHeaders).expect(200);
  expect(allBoard.body.data.items[0]).toMatchObject({ id: String(row._id), state: 'SCHEDULED', canReassignAfterWithdrawal: true });

  const detail = (await request(app).get(`${withdrawalPath(row)}/reassignment`).set(staffHeaders).expect(200)).body.data;
  expect(detail.currentSitter).toMatchObject({ id: sitter.userId, releasedAfterWithdrawal: true });
  expect(detail.items.map(item => item.sitterId)).toContain(replacement.userId);
  expect(detail.items.map(item => item.sitterId)).not.toContain(sitter.userId);

  const reassigned = (await request(app).post(`${withdrawalPath(row)}/reassignments`)
    .set({ ...staffHeaders, 'X-CSRF-Token': 'synthetic-csrf', 'Idempotency-Key': `bkg24-reassign-${row._id}` })
    .send({ expectedVersion: detail.visit.version, sitterId: replacement.userId, reason: 'Đổi người sau khi duyệt rút' })
    .expect(200)).body.data;
  expect(reassigned).toMatchObject({ visitId: String(row._id), state: 'ASSIGNED', sitterId: replacement.userId });

  expect(await EmployeeVisitOffer.countDocuments({ visitId: row._id, state: 'PENDING' })).toBe(0);
  const updatedVisit = await connection.collection('visits').findOne({ _id: row._id });
  expect(updatedVisit).toMatchObject({
    state: 'ASSIGNED',
    sitterId: new mongoose.Types.ObjectId(replacement.userId),
    handoverRequired: true,
    handoverAccepted: false
  });
  expect(await connection.collection('bookings').findOne({ _id: row.bookingId })).toMatchObject({ state: 'ASSIGNED' });
  expect(await connection.collection('notifications').countDocuments({
    eventType: 'VisitReassigned', 'metadata.visitId': String(row._id), recipientId: sitter.userId
  })).toBe(1);
  expect(await connection.collection('notifications').countDocuments({
    eventType: 'VisitReassigned', 'metadata.visitId': String(row._id), recipientId: customer.userId
  })).toBe(1);
  expect(await connection.collection('notifications').countDocuments({
    eventType: 'VisitHandoverRequired', 'metadata.visitId': String(row._id), recipientId: replacement.userId
  })).toBe(1);
});

test('UC-38 #962: isReleasedAfterWithdrawal returns false for DAY_OFF_APPROVED, SITTER_SUSPENDED, and stale withdrawalDecision after day-off', async () => {
  const staffHeaders = {
    'x-test-actor': staff.userId,
    'x-csrf-token': 'synthetic-csrf',
    Host: 'localhost',
    Origin: 'http://localhost'
  };
  const headersFor = agent => ({
    'x-test-actor': agent.userId,
    'x-csrf-token': 'synthetic-csrf',
    Host: 'localhost',
    Origin: 'http://localhost'
  });
  const makeIsolatedSitter = async () => {
    const s = await employee({ configure: false });
    await module.repository.areas.replaceMine({ actor: s, areas: ['DISTRICT_HOAN_KIEM'], expectedVersion: 0, idempotencyKey: `iso-area-${s.userId}` });
    await seedLegacyAvailability(s);
    return s;
  };
  const makeAssignedVisit = async ({ sitter, start, serviceId: dedicatedService }) => {
    const row = await visit({ start, areaCode: 'DISTRICT_HOAN_KIEM' });
    await connection.collection('visits').updateOne({ _id: row._id }, {
      $set: {
        serviceId: dedicatedService,
        sitterId: new mongoose.Types.ObjectId(sitter.userId),
        state: 'ASSIGNED',
        assignedAt: new Date(clock()),
        'snapshots.care': { schemaVersion: 1, capturedAt: new Date(clock()), pets: row.snapshots.pets }
      },
      $inc: { version: 1 }
    });
    await connection.collection('bookings').updateOne({ _id: row.bookingId }, { $set: { state: 'ASSIGNED' } });
    return row;
  };
  const approveDayOffFor = async (sitter, dateStr, keyPrefix) => {
    const base = '/api/v1/employee-scheduling/day-off-requests';
    const me = await request(app).get(`${base}/me`).set(headersFor(sitter)).expect(200);
    const created = await request(app).post(base)
      .set(headersFor(sitter))
      .set('Idempotency-Key', `${keyPrefix}-submit`)
      .send({ startDate: dateStr, endDate: dateStr, reason: 'Nghỉ phép đã duyệt', expectedVersion: me.body.data.expectedVersion })
      .expect(200);
    const reqId = created.body.data.request.id;
    const detail = await request(app).get(`${base}/${reqId}`).set(staffHeaders).expect(200);
    await request(app).post(`${base}/${reqId}/approve`)
      .set(staffHeaders)
      .set('Idempotency-Key', `${keyPrefix}-approve`)
      .send(dayOffDecision(detail.body.data, 'Duyệt nghỉ phép'))
      .expect(200);
  };
  const expectNotReassignableAfterRelease = async (row, candidateSitter) => {
    const doc = await connection.collection('visits').findOne({ _id: row._id });
    expect(isReleasedAfterWithdrawal(doc)).toBe(false);
    const allBoard = await request(app).get(`${withdrawalRoot}/visit-board?tab=all&visitId=${row._id}`).set(staffHeaders).expect(200);
    expect(allBoard.body.data.items).toHaveLength(1);
    expect(allBoard.body.data.items[0].canReassignAfterWithdrawal).toBeUndefined();
    const detailRes = await request(app).get(`${withdrawalPath(row)}/reassignment`).set(staffHeaders).expect(409);
    expect(detailRes.body.error.code).toBe('VISIT_NOT_REASSIGNABLE');
    const postRes = await request(app).post(`${withdrawalPath(row)}/reassignments`)
      .set({ ...staffHeaders, 'Idempotency-Key': `reject-reassign-${row._id}` })
      .send({ expectedVersion: doc.version, sitterId: candidateSitter.userId, reason: 'Không được đổi người theo luồng rút ca' })
      .expect(409);
    expect(postRes.body.error.code).toBe('REASSIGN_VISIT_CHANGED');
    return doc;
  };

  const dedicatedService = oid();
  const sitterDayOff = await makeIsolatedSitter();
  const sitterSuspended = await makeIsolatedSitter();
  const sitterPriorWithdraw = await makeIsolatedSitter();
  const sitterSecondDayOff = await makeIsolatedSitter();
  const candidate = await makeIsolatedSitter();
  await connection.collection('aisitterprofiles').updateMany({
    userId: { $in: [sitterDayOff, sitterSuspended, sitterPriorWithdraw, sitterSecondDayOff, candidate].map(s => new mongoose.Types.ObjectId(s.userId)) }
  }, { $set: { serviceIds: [dedicatedService] } });

  // Case 1: Released via DAY_OFF_APPROVED -> false (keeps day-off flow intact).
  const dayOffVisit = await makeAssignedVisit({ sitter: sitterDayOff, start: '2026-11-05T03:00:00Z', serviceId: dedicatedService });
  await approveDayOffFor(sitterDayOff, '2026-11-05', `dayoff-${dayOffVisit._id}`);
  const releasedByDayOff = await expectNotReassignableAfterRelease(dayOffVisit, candidate);
  expect(releasedByDayOff).toMatchObject({
    state: 'SCHEDULED',
    sitterId: null,
    handoverRequired: true,
    handoverNote: { reasonCode: 'DAY_OFF_APPROVED' }
  });

  // Case 2: Released via SITTER_SUSPENDED -> false (keeps suspension flow intact).
  const suspendedVisit = await makeAssignedVisit({ sitter: sitterSuspended, start: '2026-11-06T03:00:00Z', serviceId: dedicatedService });
  const suspendSession = await connection.startSession();
  let suspendResult;
  try {
    await suspendSession.withTransaction(async () => {
      suspendResult = await releaseSuspendedSitterWork({
        connection,
        sitterId: sitterSuspended.userId,
        actorId: staff.userId,
        reason: 'Tạm đình chỉ tài khoản',
        at: new Date(clock()),
        session: suspendSession,
        autoRequeue: false
      });
    });
  } finally {
    await suspendSession.endSession();
  }
  expect(suspendResult.requeueTargets.map(item => item.visitId)).toContain(String(suspendedVisit._id));
  const releasedBySuspend = await expectNotReassignableAfterRelease(suspendedVisit, candidate);
  expect(releasedBySuspend).toMatchObject({
    state: 'SCHEDULED',
    sitterId: null,
    handoverRequired: true,
    handoverNote: { reasonCode: 'SITTER_SUSPENDED' }
  });

  // Case 3: Previously released by withdrawal approval (stale withdrawalDecision remains on document),
  // later reassigned/accepted by another sitter and released by DAY_OFF_APPROVED -> false.
  const mixedVisit = await visit({ start: '2026-11-07T03:00:00Z', areaCode: 'DISTRICT_HOAN_KIEM' });
  await connection.collection('visits').updateOne({ _id: mixedVisit._id }, {
    $set: { serviceId: dedicatedService, 'snapshots.care': { schemaVersion: 1, capturedAt: new Date(clock()), pets: mixedVisit.snapshots.pets } }
  });
  const firstOffer = await module.dispatch.invite(staff, String(mixedVisit._id), { expectedVersion: 0, sitterId: sitterPriorWithdraw.userId }, `mixed-offer1-${mixedVisit._id}`);
  await module.dispatch.offers.accept(sitterPriorWithdraw, firstOffer.offerId, 0, `mixed-accept1-${mixedVisit._id}`);
  const withdrawOpts = (await readWithdrawal(mixedVisit, sitterPriorWithdraw).expect(200)).body.data;
  const withdrawReq = (await sendWithdrawal(mixedVisit, sitterPriorWithdraw, {
    expectedVersion: withdrawOpts.version, expectedMode: withdrawOpts.mode, reasonCode: 'FAMILY_EMERGENCY', note: 'Bận việc gia đình'
  }, `mixed-withdraw-${mixedVisit._id}`).expect(200)).body.data;
  await decideWithdrawal(mixedVisit, staff, withdrawReq.version).expect(200);

  const afterFirstWithdrawal = await connection.collection('visits').findOne({ _id: mixedVisit._id });
  expect(isReleasedAfterWithdrawal(afterFirstWithdrawal)).toBe(true);

  // Backdate the earlier withdrawal approval timestamp to simulate an earlier release,
  // then assign sitterSecondDayOff and approve their day-off at current clock().
  const earlierAt = new Date(clock() - 60000);
  await connection.collection('visits').updateOne({ _id: mixedVisit._id }, {
    $set: { 'withdrawalDecision.at': earlierAt, 'handoverNote.flaggedAt': earlierAt }
  });
  const afterBackdate = await connection.collection('visits').findOne({ _id: mixedVisit._id });
  const existingOffer = await module.repository.models.EmployeeVisitOffer.findOne({
    visitId: mixedVisit._id, sitterId: sitterSecondDayOff.userId, state: 'PENDING'
  }).lean();
  const offerIdToAccept = existingOffer
    ? String(existingOffer._id)
    : (await module.dispatch.invite(staff, String(mixedVisit._id), { expectedVersion: afterBackdate.version, sitterId: sitterSecondDayOff.userId }, `mixed-offer2-${mixedVisit._id}`)).offerId;
  await module.dispatch.offers.accept(sitterSecondDayOff, offerIdToAccept, existingOffer?.version ?? 0, `mixed-accept2-${mixedVisit._id}`);
  await approveDayOffFor(sitterSecondDayOff, '2026-11-07', `mixed-dayoff-${mixedVisit._id}`);

  const releasedAfterPriorWithdrawThenDayOff = await expectNotReassignableAfterRelease(mixedVisit, candidate);
  expect(releasedAfterPriorWithdrawThenDayOff.withdrawalDecision).toMatchObject({ decision: 'RELEASE', at: earlierAt });
  expect(releasedAfterPriorWithdrawThenDayOff.handoverNote).toMatchObject({ reasonCode: 'DAY_OFF_APPROVED', flaggedAt: new Date(clock()) });
  // Even if reasonCode matched a withdrawal reason, a stale withdrawalDecision timestamp must still return false.
  expect(isReleasedAfterWithdrawal({
    ...releasedAfterPriorWithdrawThenDayOff,
    handoverNote: { ...releasedAfterPriorWithdrawThenDayOff.handoverNote, reasonCode: 'FAMILY_EMERGENCY' }
  })).toBe(false);
});


test('UC-82 GBR-21 competes with real check-in on the same visit version', async () => {
  const sitter = await employee(), row = await assignedForWithdrawal(sitter, '2026-10-30T03:15:00Z');
  const mediaId = '9'.repeat(64);
  await connection.collection('privateimages').insertOne({ _id: mediaId, ownerId: new mongoose.Types.ObjectId(sitter.userId),
    state: 'READY', byteLength: 100, contentDigest: 'a'.repeat(64) });
  const finance = createBookingFinanceSourceService({ connection, clock: () => new Date(clock()) });
  const [withdrawal, checkIn] = await Promise.allSettled([
    sendWithdrawal(row, sitter, { expectedVersion: 0, expectedMode: 'LATE', reasonCode: 'OTHER' }, 'withdraw-before-check-in').then(response => response.status),
    finance.checkIn({ actor: sitter, visitId: String(row._id), expectedVersion: 0, idempotencyKey: 'check-in-before-withdrawal', mediaId })
  ]);
  expect(withdrawal.status).toBe('fulfilled');
  expect(checkIn.status === 'fulfilled' ? withdrawal.value : checkIn.reason.status).toBe(409);
  expect(await connection.collection('visits').findOne({ _id: row._id })).toMatchObject({
    version: 1, state: checkIn.status === 'fulfilled' ? 'IN_PROGRESS' : 'ASSIGNED'
  });
  expect(await module.repository.models.EmployeeScheduleEvent.countDocuments({ visitId: String(row._id),
    type: 'VisitWithdrawalRequested' })).toBe(checkIn.status === 'fulfilled' ? 0 : 1);
});

test('UC-82 sends a requeued visit with no candidates to Staff', async () => {
  const sitter = await employee(), row = await assignedForWithdrawal(sitter, '2026-11-23T04:00:00Z');
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { serviceId: oid() } });
  await sendWithdrawal(row, sitter, { expectedVersion: 0, expectedMode: 'EARLY', reasonCode: 'OTHER' }, 'withdraw-no-candidates').expect(200);
  await decideWithdrawal(row, staff, 1).expect(200);
  const stored = await connection.collection('visits').findOne({ _id: row._id });
  expect(stored.dispatchReview.code).toBe('NO_ELIGIBLE_SITTER');
  expect(await module.repository.models.EmployeeVisitOffer.countDocuments({ visitId: row._id, state: 'PENDING' })).toBe(0);
});

function withdrawalAppWithoutAgent() {
  const runtime = employeeSchedulingRuntimeModule({ connection, config: { auth: { enabled: true } }, clock, sessionService,
    env: { EMPLOYEE_SCHEDULING_ENABLED: 'true', EMPLOYEE_DISPATCH_AGENT_ENABLED: 'false' } });
  const server = express(); server.use(express.json(), requestId); server.use(runtime.mount, runtime.router); server.use(errorHandler(() => {}));
  const post = (row, path, user, body, key) => request(server).post(`${withdrawalPath(row)}/${path}`)
    .set({ 'x-test-actor': user.userId, 'X-CSRF-Token': 'synthetic-csrf', 'Idempotency-Key': key, Host: 'localhost', Origin: 'http://localhost' }).send(body);
  return { post };
}
async function expectInNeedsAction(row, code) {
  const stored = await connection.collection('visits').findOne({ _id: row._id });
  expect(stored).toMatchObject({ state: 'SCHEDULED', sitterId: null, handoverRequired: true, dispatchReview: { code } });
  expect(reasonsOfVisit(stored, clock()).map(reason => reason.code)).toContain('NO_SITTER_TO_OFFER');
  expect(await connection.collection('notifications').countDocuments({ eventType: 'DispatchReviewRequired',
    recipientId: staff.userId, 'metadata.visitId': String(row._id) })).toBe(1);
}
// The file shares one database and automatic dispatch refuses an area with more than 100 registered employees.
const retire = (...workers) => module.repository.models.EmployeeAvailability.deleteMany({ _id: { $in: workers.map(value => value.userId) } });

test('Staff approval removes the released visit from the former sitter assignment list', async () => {
  const sitter = await employee();
  const row = await assignedForWithdrawal(sitter, '2026-11-23T05:00:00Z');
  const retained = await assignedForWithdrawal(sitter, '2026-11-23T07:00:00Z');
  const list = async query => {
    const response = await request(app).get(`${withdrawalRoot}/assignments`).query(query)
      .set('x-test-actor', sitter.userId).expect(200);
    return response.body.data.items.map(item => item.id);
  };
  const filter = { state: 'ASSIGNED', fromDate: '2026-11-23', toDate: '2026-11-23', areaCode: row.areaCode };
  await sendWithdrawal(row, sitter, { expectedVersion: 0, expectedMode: 'EARLY', reasonCode: 'ILLNESS' },
    'withdraw-before-list').expect(200);
  expect(await list(filter)).toContain(String(row._id));

  await decideWithdrawal(row, staff, 1, 'RELEASE').expect(200);
  expect(await connection.collection('visits').findOne({ _id: row._id })).toMatchObject({ state: 'SCHEDULED', sitterId: null });
  expect(await list({})).toEqual([String(retained._id)]);
  expect(await list(filter)).toEqual([String(retained._id)]);
  await retire(sitter);
});

test('GBR-21 an approved early withdrawal without the dispatch agent goes to Staff Needs action', async () => {
  const sitter = await employee(), row = await assignedForWithdrawal(sitter, '2026-11-23T05:00:00Z');
  const { post } = withdrawalAppWithoutAgent();
  await post(row, 'withdrawals', sitter, { expectedVersion: 0, expectedMode: 'EARLY', reasonCode: 'ILLNESS' }, 'withdraw-agent-off').expect(200);
  expect(await connection.collection('visits').findOne({ _id: row._id })).toMatchObject({ state: 'ASSIGNED' });
  await post(row, 'withdrawal-decisions', staff, { expectedVersion: 1, decision: 'RELEASE', reason: 'Synthetic release' }, 'release-early-agent-off').expect(200);
  await expectInNeedsAction(row, 'STAFF_REVIEW_REQUIRED');
  expect(await module.repository.models.EmployeeVisitOffer.countDocuments({ visitId: row._id })).toBe(0);
  await retire(sitter);
});

test('GBR-21 a withdrawal released by Staff without the dispatch agent goes to Needs action', async () => {
  const sitter = await employee(), row = await assignedForWithdrawal(sitter, '2026-10-30T11:00:00Z');
  const { post } = withdrawalAppWithoutAgent();
  await post(row, 'withdrawals', sitter, { expectedVersion: 0, expectedMode: 'LATE', reasonCode: 'ILLNESS' }, 'withdraw-late-agent-off').expect(200);
  expect((await connection.collection('visits').findOne({ _id: row._id })).dispatchReview.code).toBe('NO_ELIGIBLE_SITTER');
  await connection.collection('visits').updateOne({ _id: row._id }, { $unset: { dispatchReview: 1 } });
  await post(row, 'withdrawal-decisions', staff, { expectedVersion: 1, decision: 'RELEASE', reason: 'Synthetic release' }, 'release-agent-off').expect(200);
  await expectInNeedsAction(row, 'STAFF_REVIEW_REQUIRED');
  await retire(sitter);
});

test('GBR-21 offers an early withdrawal again to the five best other pet sitters with a handover', async () => {
  const sitters = [];
  for (let index = 0; index < 6; index++) sitters.push(await employee());
  const dedicatedService = oid(), row = await assignedForWithdrawal(sitters[0], '2026-11-24T04:00:00Z');
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { serviceId: dedicatedService }, $unset: { dispatchReview: 1 } });
  await connection.collection('aisitterprofiles').updateMany(
    { userId: { $in: sitters.map(value => new mongoose.Types.ObjectId(value.userId)) } }, { $set: { serviceIds: [dedicatedService] } });
  await sendWithdrawal(row, sitters[0], { expectedVersion: 0, expectedMode: 'EARLY', reasonCode: 'ILLNESS' }, 'withdraw-reoffer').expect(200);
  await decideWithdrawal(row, staff, 1).expect(200);
  const offers = await module.repository.models.EmployeeVisitOffer.find({ visitId: row._id, state: 'PENDING' }).lean();
  expect(offers.map(offer => offer.sitterId).sort()).toEqual(sitters.slice(1).map(value => value.userId).sort());
  const stored = await connection.collection('visits').findOne({ _id: row._id });
  expect(stored).toMatchObject({ state: 'SCHEDULED', handoverRequired: true, handoverNote: { reasonCode: 'ILLNESS' } });
  expect(stored.dispatchReview).toBeUndefined();
  await retire(...sitters);
});

test('GBR-21 a released visit whose offer is refused for another reason reaches Needs action once, with that reason', async () => {
  const sitter = await employee(), row = await assignedForWithdrawal(sitter, '2026-11-23T06:00:00Z');
  await connection.collection('visits').updateOne({ _id: row._id }, { $unset: { dispatchReview: 1 } });
  await connection.collection('bookings').updateOne({ _id: row.bookingId }, { $set: { paymentMode: 'PREPAY', paymentState: 'PAID' } });
  await sendWithdrawal(row, sitter, { expectedVersion: 0, expectedMode: 'EARLY', reasonCode: 'OTHER' }, 'withdraw-refused').expect(200);
  await decideWithdrawal(row, staff, 1).expect(200);
  await expectInNeedsAction(row, 'PAYMENT_REQUIRED');
  // The worker keeps retrying; Staff are not told twice.
  await module.dispatch.requeueWithdrawal(String(row._id), 1);
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { 'dispatchReview.retryAt': new Date(clock() - 1) } });
  await module.dispatch.requeueWithdrawal(String(row._id), 1);
  await expectInNeedsAction(row, 'PAYMENT_REQUIRED');
  await retire(sitter);
});

test('a first dispatch that is not a release keeps ignoring an unrelated refusal', async () => {
  const row = await visit({ start: '2026-11-23T07:00:00Z' });
  await connection.collection('visits').updateOne({ _id: row._id }, { $unset: { dispatchReview: 1 } });
  await connection.collection('bookings').updateOne({ _id: row.bookingId }, { $set: { paymentMode: 'PREPAY', paymentState: 'PAID' } });
  await module.dispatch.requeueWithdrawal(String(row._id), 0);
  expect((await connection.collection('visits').findOne({ _id: row._id })).dispatchReview).toBeUndefined();
});

async function sequentialFixture({ scores = [4, 3], preferred = false, consent = false, start = '2026-10-31T03:00:00Z', rankerFails = false } = {}) {
  const workers = [];
  const serviceId = oid();
  for (const score of scores) {
    const worker = await employee();
    workers.push({ ...worker, score });
    await connection.collection('aisitterprofiles').updateOne({ userId: new mongoose.Types.ObjectId(worker.userId) }, { $set: { serviceIds: [serviceId] } });
  }
  const row = await visit({ start, requestedSitterId: preferred ? workers[0].userId : undefined });
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { serviceId, ...(consent ? { customerScheduleConsent: oid() } : {}) } });
  const dispatch = createEmployeeDispatchService({ repository: module.repository, clock, ranker: async ({ sitterIds }) => {
    if (rankerFails) throw new Error('Synthetic ranker failure');
    const ranked = workers.filter(worker => sitterIds.includes(worker.userId)).sort((a, b) => b.score - a.score);
    return { sitterIds: ranked.map(worker => worker.userId), scoresBySitterId: Object.fromEntries(ranked.map(worker => [worker.userId, worker.score])) };
  } });
  const offers = state => module.repository.models.EmployeeVisitOffer.find({ visitId: row._id, ...(state ? { state } : {}) }).sort({ _id: 1 }).lean();
  const first = key => dispatch.invite(staff, String(row._id), { expectedVersion: 0 }, key);
  const rerun = () => dispatch.runBatch({ limit: 20 });
  return { row, workers, dispatch, offers, first, rerun };
}

const chooseBoardRow = async row => {
  const { body } = await request(app).get(`${withdrawalRoot}/visit-board`)
    .query({ search: String(row.bookingId).slice(-8) }).set('x-test-actor', staff.userId).expect(200);
  return { item: body.data.items.find(item => item.id === String(row._id)), count: body.data.counts.needsAction };
};
const declineDispatchOffer = (dispatch, worker, offer) => dispatch.offers.decline(
  worker, String(offer._id), offer.version, `bkg18-decline-${offer._id}`, { reasonCode: 'SCHEDULE_CONFLICT' }
);

test.each(['DECLINED', 'EXPIRED'])('ST-BKG-18 sends four first-round offers and escalates after all are %s', async ending => {
  const { row, workers, dispatch, offers, rerun } = await sequentialFixture({
    scores: [100, 90, 80, 70], start: '2026-11-02T02:00:00Z'
  });
  try {
    await rerun();
    const initial = await offers('PENDING');
    expect(initial.map(offer => offer.sitterId)).toEqual(workers.map(worker => worker.userId));
    expect(initial.every(offer => +offer.deadline - +offer.offeredAt === 120 * 60000)).toBe(true);
    expect((await chooseBoardRow(row)).item).toBeUndefined();
    if (ending === 'DECLINED') {
      for (const [index, offer] of initial.entries()) await declineDispatchOffer(dispatch, workers[index], offer);
    } else {
      await module.repository.models.EmployeeVisitOffer.updateMany({ visitId: row._id }, { $set: { deadline: new Date(clock()) } });
    }
    await rerun();
    expect(await offers(ending)).toHaveLength(4);
    expect(await offers()).toHaveLength(4);
    expect((await chooseBoardRow(row)).item.reasons).toEqual([expect.objectContaining({ code: 'NO_SITTER_TO_OFFER' })]);
  } finally {
    await retire(...workers);
  }
});

test.each([[7, 0], [12, 5]])('ST-BKG-18 with %i candidates offers five first and %i after the round declines', async (count, nextSize) => {
  const { row, workers, dispatch, offers, rerun } = await sequentialFixture({ scores: Array.from({ length: count }, (_, index) => 100 - index) });
  try {
    await rerun();
    const initial = await offers('PENDING');
    expect(initial.map(offer => offer.sitterId)).toEqual(workers.slice(0, 5).map(worker => worker.userId));
    for (const [index, offer] of initial.entries()) await declineDispatchOffer(dispatch, workers[index], offer);
    await rerun();
    expect((await offers('PENDING')).map(offer => offer.sitterId)).toEqual(workers.slice(5, 5 + nextSize).map(worker => worker.userId));
    expect(await offers()).toHaveLength(5 + nextSize);
    if (!nextSize) expect((await chooseBoardRow(row)).item.reasons).toContainEqual(expect.objectContaining({ code: 'NO_SITTER_TO_OFFER' }));
  } finally {
    await retire(...workers);
  }
});

test('ST-BKG-18 includes an exact fifth-place tie and skips a different score with the same display rounding', async () => {
  const { workers, offers, rerun } = await sequentialFixture({ scores: [100, 90, 80, 75, 70.04, 70.04, 70.01] });
  try {
    await rerun();
    expect((await offers('PENDING')).map(offer => offer.sitterId)).toEqual(workers.slice(0, 6).map(worker => worker.userId));
  } finally {
    await retire(...workers);
  }
});

test('ST-BKG-18 sends a visit straight to Needs action when there are no eligible sitters', async () => {
  const { row, offers, rerun } = await sequentialFixture({ scores: [] });
  await rerun();
  expect(await offers()).toHaveLength(0);
  expect((await chooseBoardRow(row)).item.reasons).toContainEqual(expect.objectContaining({ code: 'NO_SITTER_TO_OFFER' }));
});

test.each([
  ['2026-10-31T02:00:00Z', 30], ['2026-10-30T03:15:00Z', 15]
])('ST-BKG-18 keeps three automatic offers and Needs action at %s until the first acceptance', async (start, minutes) => {
  const { row, workers, dispatch, offers, rerun } = await sequentialFixture({ scores: [90, 80, 70], start });
  try {
    await rerun();
    const initial = await offers('PENDING');
    expect(initial).toHaveLength(3);
    expect(initial.every(offer => +offer.deadline - +offer.offeredAt === minutes * 60000)).toBe(true);
    expect((await chooseBoardRow(row)).item.reasons).toEqual([expect.objectContaining({ code: 'NO_SITTER_24H' })]);
    await dispatch.offers.accept(workers[0], String(initial[0]._id), 0, 'bkg18-first-acceptance');
    expect((await chooseBoardRow(row)).item).toBeUndefined();
    expect(await offers('ACCEPTED')).toHaveLength(1);
    expect(await offers('REVOKED')).toHaveLength(2);
  } finally {
    await retire(...workers);
  }
});

test.each(['decline', 'expiry'])('ST-BKG-18 hides a near-start visit during a Staff offer and restores it on %s', async ending => {
  const { row, workers: [sitter], dispatch, offers } = await sequentialFixture({ scores: [90], start: '2026-10-31T02:00:00Z' });
  try {
    await connection.collection('users').updateOne({ _id: new mongoose.Types.ObjectId(sitter.userId) }, { $set: { displayName: 'Nguyễn Thị Lan' } });
    if (ending === 'decline') await connection.collection('visits').updateOne({ _id: row._id }, { $unset: { dispatchReview: 1 } });
    const initial = await chooseBoardRow(row);
    expect(initial.item.reasons).toContainEqual(expect.objectContaining({ code: 'NO_SITTER_24H' }));
    expect((await dispatch.details(staff, String(row._id))).dispatchState).toBe('NEEDS_STAFF');
    const response = await dispatch.invite(staff, String(row._id), { expectedVersion: 0, sitterId: sitter.userId }, `bkg18-staff-offer-${ending}`);
    const [offer] = await offers('PENDING');
    expect(offer.staffInvitation).toBe(true);
    const waiting = await dispatch.details(staff, String(row._id));
    expect(waiting).toMatchObject({ dispatchState: 'AWAITING_RESPONSE', reviewCode: undefined });
    expect(await chooseBoardRow(row)).toMatchObject({ item: undefined, count: initial.count - 1 });
    if (ending === 'expiry') {
      await module.repository.models.EmployeeVisitOffer.updateOne({ _id: offer._id }, { $unset: { staffInvitation: 1 } });
      expect(await chooseBoardRow(row)).toMatchObject({ item: undefined, count: initial.count - 1 });
    }
    expect(response).toMatchObject({ sitterName: 'Nguyễn Thị Lan', invitations: [{ deadline: offer.deadline }] });
    if (ending === 'decline') await declineDispatchOffer(dispatch, sitter, offer);
    else await module.repository.models.EmployeeVisitOffer.updateOne({ _id: offer._id }, { $set: { deadline: new Date(clock()) } });
    const restored = await chooseBoardRow(row);
    expect(restored.item.reasons).toEqual(initial.item.reasons);
    expect(restored.count).toBe(initial.count);
  } finally {
    await retire(sitter);
  }
});

test('ST-BKG-18 withdrawal starts a new small round without forgetting earlier declines and expiries', async () => {
  const { row, workers, dispatch, offers, rerun } = await sequentialFixture({
    scores: [100, 90, 80, 70, 60, 50], start: '2026-11-02T02:00:00Z'
  });
  try {
    await rerun();
    const initial = await offers('PENDING');
    expect(initial).toHaveLength(5);
    await declineDispatchOffer(dispatch, workers[1], initial[1]);
    await module.repository.models.EmployeeVisitOffer.updateOne({ _id: initial[2]._id }, { $set: { deadline: new Date(clock()) } });
    await dispatch.offers.accept(workers[0], String(initial[0]._id), 0, 'bkg18-before-withdrawal');
    expect((await offers('EXPIRED')).map(offer => offer.sitterId)).toEqual([workers[2].userId]);
    const { version } = await connection.collection('visits').findOne({ _id: row._id });
    await sendWithdrawal(row, workers[0], { expectedVersion: version, expectedMode: 'EARLY', reasonCode: 'ILLNESS' }, 'bkg18-withdrawal').expect(200);
    await decideWithdrawal(row, staff, version + 1).expect(200);
    const reopened = await offers('PENDING');
    expect(reopened.map(offer => offer.sitterId).sort()).toEqual(workers.slice(3).map(worker => worker.userId).sort());
    for (const offer of reopened) await declineDispatchOffer(dispatch, workers.find(worker => worker.userId === offer.sitterId), offer);
    await rerun();
    expect(await offers('PENDING')).toHaveLength(0);
    expect(await offers()).toHaveLength(8);
    expect((await chooseBoardRow(row)).item.reasons).toContainEqual(expect.objectContaining({ code: 'NO_SITTER_TO_OFFER' }));
  } finally {
    await retire(...workers);
  }
});

test('ST-BKG-18 manual picker shows lower weekly workload first and allows a declined sitter alongside pending offers', async () => {
  const { row, workers, dispatch, offers, rerun } = await sequentialFixture({ scores: [100, 90, 80, 70, 60, 50, 40] });
  try {
    await rerun();
    const initial = await offers('PENDING');
    await declineDispatchOffer(dispatch, workers[0], initial[0]);
    const people = [workers[0], ...workers.slice(5)];
    for (const [index, minutes] of [120, 0, 60].entries()) {
      if (!minutes) continue;
      const existing = await visit({ start: '2026-10-30T06:00:00Z', minutes });
      await connection.collection('visits').updateOne({ _id: existing._id }, {
        $set: { state: 'ASSIGNED', sitterId: new mongoose.Types.ObjectId(people[index].userId) }
      });
    }
    const preview = await dispatch.previewCandidates(staff, String(row._id), { startAt: row.startAt.toISOString(), mode: 'MANUAL' });
    expect(preview.items.map(item => item.sitterId)).toEqual([people[1].userId, people[2].userId, people[0].userId]);
    const { version } = await connection.collection('visits').findOne({ _id: row._id });
    await dispatch.invite(staff, String(row._id), { expectedVersion: version, sitterId: people[0].userId }, 'bkg18-reinvite-declined');
    expect((await offers('PENDING')).filter(offer => offer.sitterId === people[0].userId)).toHaveLength(1);
  } finally {
    await retire(...workers);
  }
});

test.each(['INELIGIBLE', 'DECLINED', 'EXPIRED'])('directed dispatch waits for customer consent after %s', async reason => {
  const { row, workers, dispatch, offers, first, rerun } = await sequentialFixture({ scores: [1, 9, 8], preferred: true });
  if (reason === 'INELIGIBLE') {
    await connection.collection('aisitterprofiles').updateOne({ userId: new mongoose.Types.ObjectId(workers[0].userId) }, { $set: { serviceIds: [] } });
    await expect(first(`consent-ineligible-${row._id}`)).rejects.toMatchObject({ code: 'DIRECTED_SCHEDULE_REVIEW_REQUIRED' });
  } else {
    await first(`consent-first-${row._id}`);
    const [opening] = await offers('PENDING');
    expect(opening.sitterId).toBe(workers[0].userId);
    if (reason === 'DECLINED') await dispatch.offers.decline(workers[0], String(opening._id), 0, `consent-decline-${row._id}`, { reasonCode: 'SCHEDULE_CONFLICT' });
    else await module.repository.models.EmployeeVisitOffer.updateOne({ _id: opening._id }, { $set: { deadline: new Date(clock()) } });
  }
  await rerun();
  expect(await offers('PENDING')).toHaveLength(0);
  expect((await offers()).every(offer => offer.sitterId === workers[0].userId)).toBe(true);
  const stored = await connection.collection('visits').findOne({ _id: row._id });
  expect(stored.dispatchReview.code).toBe('DIRECTED_SCHEDULE_REVIEW_REQUIRED');
  await expect(dispatch.invite(staff, String(row._id), { expectedVersion: stored.version, sitterId: workers[1].userId }, `consent-no-bypass-${row._id}`))
    .rejects.toMatchObject({ code: 'DIRECTED_SITTER_MISMATCH' });
  expect(String(stored.requestedSitterId)).toBe(workers[0].userId);
  expect(stored.sitterId).toBeNull();
});

test('GBR-12 offers the top five together and GBR-13 permits exactly one winner', async () => {
  const { row, workers, dispatch, offers, first, rerun } = await sequentialFixture({ scores: [74.04, 74.01, 74.01, 74.01, 70] });
  await first(`gbr12-tie-${row._id}`);
  const group = await offers('PENDING');
  expect(group.map(offer => offer.sitterId)).toEqual(workers.map(worker => worker.userId));
  await dispatch.offers.decline(workers[0], String(group[0]._id), 0, `gbr12-tie-decline-${row._id}`, { reasonCode: 'SCHEDULE_CONFLICT' });
  await rerun();
  expect(await offers('PENDING')).toHaveLength(4);
  const responses = await Promise.allSettled(group.slice(1, 3).map((offer, index) =>
    dispatch.offers.accept(workers[index + 1], String(offer._id), 0, `gbr13-${offer._id}`)));
  expect(responses.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(responses.find(result => result.status === 'rejected').reason).toMatchObject({ code: 'VISIT_ALREADY_ASSIGNED', status: 409 });
  expect(await offers('REVOKED')).toHaveLength(3);
});

test('GBR-12 sends all six tied leaders and reports the full pending count', async () => {
  const { row, workers, dispatch, offers, first, rerun } = await sequentialFixture({ scores: [9, 9, 9, 9, 9, 9, 8] });
  await first(`gbr12-six-${row._id}`);
  await Promise.all([rerun(), rerun()]);
  expect((await offers()).map(offer => offer.sitterId)).toEqual(workers.slice(0, 6).map(worker => worker.userId));
  const queue = await dispatch.queue(staff);
  expect(queue.items).toContainEqual(expect.objectContaining({ id: String(row._id), pendingInvitationCount: 6 }));
});

test('GBR-12 uses a five-person batch on ranker failure and reports a shortage after expiry', async () => {
  const { row, dispatch, offers, first, rerun } = await sequentialFixture({ scores: [9, 9, 9, 9, 9, 9, 9], rankerFails: true });
  await first(`gbr12-ranker-failed-${row._id}`);
  expect(await offers('PENDING')).toHaveLength(5);
  expect((await dispatch.details(staff, String(row._id))).dispatchRanking.candidates.every(candidate => candidate.score === null)).toBe(true);
  await module.repository.models.EmployeeVisitOffer.updateMany({ visitId: row._id }, { $set: { deadline: new Date(clock()) } });
  await rerun();
  expect(await offers('EXPIRED')).toHaveLength(5);
  expect(await offers('PENDING')).toHaveLength(0);
  expect(await dispatch.details(staff, String(row._id))).toMatchObject({
    reviewCode: 'INSUFFICIENT_DISPATCH_CANDIDATES', dispatchRanking: { eligibleCount: 2, invitedCount: 0 }
  });
});

test('Staff can add one eligible sitter to a pending automatic batch while preserving previous offers', async () => {
  const { row, workers, dispatch, offers, first } = await sequentialFixture({ scores: [95, 90, 85, 80, 75, 70, 65] });
  const visitId = String(row._id);
  await first('pending-batch-opening');
  const details = await dispatch.details(staff, visitId);
  expect(details.dispatchRanking.candidates[0]).toMatchObject({ sitterId: workers[0].userId, score: 95, rank: 1, invited: true });
  expect((await dispatch.queue(staff)).items.find(item => item.id === visitId)).not.toHaveProperty('dispatchRanking');
  const preview = await dispatch.previewCandidates(staff, visitId, { startAt: row.startAt.toISOString(), mode: 'MANUAL' });
  expect(new Set(preview.items.map(candidate => candidate.sitterId))).toEqual(new Set(workers.slice(5).map(worker => worker.userId)));
  const body = { expectedVersion: details.version, sitterId: workers[5].userId };
  const additional = await dispatch.invite(staff, visitId, body, 'pending-add-worker');
  expect(await dispatch.invite(staff, visitId, body, 'pending-add-worker')).toEqual(additional);
  expect(additional.invitationCount).toBe(1);
  expect(await offers('PENDING')).toHaveLength(6);
  const updated = await dispatch.details(staff, visitId);
  expect(updated.latestOffers).toHaveLength(6);
  expect(updated.latestOffers.every(offer => offer.deadline instanceof Date)).toBe(true);
  expect(+updated.pendingInvitation.earliestDeadline).toBe(Math.min(...updated.latestOffers.map(offer => +offer.deadline)));
  await expect(dispatch.invite(staff, visitId, { ...body, expectedVersion: updated.version }, 'pending-duplicate-worker'))
    .rejects.toMatchObject({ code: 'SITTER_ALREADY_INVITED' });
  await request(app).get('/api/v1/employee-scheduling/visits/' + visitId + '/dispatch').set('x-test-actor', workers[0].userId).expect(403);
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: {
    startAt: new Date(+row.startAt + 3600000), endAt: new Date(+row.endAt + 3600000)
  }, $inc: { version: 1 } });
  const rescheduled = await dispatch.details(staff, visitId);
  expect(rescheduled).not.toHaveProperty('dispatchRanking');
  expect(rescheduled.latestOffers).toEqual([]);
});

test('manual Staff dispatch assigns an eligible full-time sitter directly and notifies both parties once', async () => {
  const sitter = await employee();
  const employeeId = new mongoose.Types.ObjectId(sitter.userId);
  await payroll.EmploymentContract.updateOne({ employeeId }, { $set: {
    employmentType: 'FULL_TIME', monthlyBaseVnd: 10000000, weeklyMinutes: 2400
  } });
  const row = await visit();
  const visitId = String(row._id);
  const preview = await module.dispatch.previewCandidates(staff, visitId, { startAt: row.startAt.toISOString(), mode: 'MANUAL' });
  expect(preview.items).toContainEqual(expect.objectContaining({ sitterId: sitter.userId, employmentType: 'FULL_TIME', canAssignDirectly: true }));
  const result = await module.dispatch.invite(staff, visitId, { sitterId: sitter.userId, expectedVersion: 0, expectedAction: 'DIRECT_ASSIGN' }, `direct-${visitId}`);
  expect(result).toMatchObject({ state: 'ASSIGNED', visitId, sitterId: sitter.userId, version: 1 });
  expect(await module.dispatch.invite(staff, visitId, { sitterId: sitter.userId, expectedVersion: 0, expectedAction: 'DIRECT_ASSIGN' }, `direct-${visitId}`)).toEqual(result);
  expect(await connection.collection('employeevisitoffers').countDocuments({ visitId: row._id })).toBe(0);
  expect(await connection.collection('visits').findOne({ _id: row._id })).toMatchObject({ state: 'ASSIGNED', sitterId: employeeId, version: 1 });
  expect((await module.dispatch.queue(staff)).items.some(item => item.id === visitId)).toBe(false);
  const notices = await connection.collection('notifications').find({ 'metadata.visitId': visitId, eventType: 'VisitAssignedDirectly' }).toArray();
  expect(notices).toHaveLength(2);
  expect(notices.map(item => item.role).sort()).toEqual(['CUSTOMER', 'PET_SITTER']);
  expect(notices.find(item => item.role === 'PET_SITTER')).toMatchObject({ deepLink: `/sitter/visits/${visitId}` });
});

test('manual Staff dispatch invites part-time sitters and full-time sitters outside their working windows', async () => {
  for (const fullTime of [false, true]) {
    const sitter = await employee();
    if (fullTime) await payroll.EmploymentContract.updateOne({ employeeId: new mongoose.Types.ObjectId(sitter.userId) },
      { $set: { employmentType: 'FULL_TIME', monthlyBaseVnd: 10000000, weeklyMinutes: 2400 } });
    const row = await visit({ start: fullTime ? '2026-11-02T12:00:00Z' : '2026-11-02T02:00:00Z' });
    const visitId = String(row._id);
    const preview = await module.dispatch.previewCandidates(staff, visitId, { startAt: row.startAt.toISOString(), mode: 'MANUAL' });
    expect(preview.items).toContainEqual(expect.objectContaining({ sitterId: sitter.userId,
      employmentType: fullTime ? 'FULL_TIME' : 'PART_TIME', canAssignDirectly: false }));
    const result = await module.dispatch.invite(staff, visitId, { expectedVersion: 0, sitterId: sitter.userId }, `manual-invite-${visitId}`);
    expect(result.state).toBe('PENDING');
    expect((await connection.collection('visits').findOne({ _id: row._id })).sitterId).toBeNull();
    const offer = await connection.collection('employeevisitoffers').findOne({ visitId: row._id, sitterId: sitter.userId });
    expect(offer.state).toBe('PENDING');
    expect(offer.manualOutsideHoursAllowed === true).toBe(fullTime);
    if (fullTime) {
      const accepted = await module.dispatch.offers.accept(sitter, result.offerId, 0, `accept-outside-${visitId}`);
      expect(accepted).toMatchObject({ state: 'ASSIGNED', sitterId: sitter.userId });
    }
  }
});

test('part-time Staff invitations are blocked outside registered working hours', async () => {
  const sitter = await employee();
  // Scope this scenario to its subject; earlier integration fixtures accumulate
  // more than 100 sitters, which otherwise trips the unrelated search cap.
  const row = await visit({ start: '2026-11-02T12:00:00Z', requestedSitterId: sitter.userId }); // 19:00 Vietnam time, outside 08:00–18:00.
  const visitId = String(row._id);
  const preview = await module.dispatch.previewCandidates(staff, visitId, { startAt: row.startAt.toISOString(), mode: 'MANUAL' });
  expect(preview.items.some(candidate => candidate.sitterId === sitter.userId)).toBe(false);
  expect(preview.blocked).toContainEqual(expect.objectContaining({ sitterId: sitter.userId, reason: 'OUTSIDE_WORKING_HOURS' }));
  await expect(module.dispatch.invite(staff, visitId, { sitterId: sitter.userId, expectedVersion: 0 }, `parttime-outside-${visitId}`))
    .rejects.toMatchObject({ code: 'OUTSIDE_WORKING_HOURS', status: 409 });
  expect(await connection.collection('employeevisitoffers').countDocuments({ visitId: row._id })).toBe(0);
});

test.each([
  ['daily eight-hour limit', '2026-11-02T02:00:00Z', 450, '2026-11-02T12:00:00Z', 2400],
  ['weekly contract limit', '2026-11-02T02:00:00Z', 450, '2026-11-03T12:00:00Z', 480]
])('full-time manual outside-hours invite respects %s', async (_label, existingStart, existingMinutes, targetStart, weeklyMinutes) => {
  const sitter = await employee(), sitterObjectId = new mongoose.Types.ObjectId(sitter.userId);
  await payroll.EmploymentContract.updateOne({ employeeId: sitterObjectId }, { $set: {
    employmentType: 'FULL_TIME', monthlyBaseVnd: 10000000, weeklyMinutes
  } });
  const occupied = await visit({ start: existingStart, minutes: existingMinutes });
  await connection.collection('visits').updateOne({ _id: occupied._id },
    { $set: { sitterId: sitterObjectId, state: 'ASSIGNED' } });
  const target = await visit({ start: targetStart });
  const visitId = String(target._id);
  await expect(module.dispatch.invite(staff, visitId, { sitterId: sitter.userId, expectedVersion: 0 }, `hours-limit-${visitId}`))
    .rejects.toMatchObject({ code: 'CONTRACT_HOURS_EXCEEDED', status: 409 });
  expect(await connection.collection('employeevisitoffers').countDocuments({ visitId: target._id })).toBe(0);
});

test('manual direct assignment revokes a pending offer, and its former recipient cannot accept', async () => {
  const invited = await employee(), fullTime = await employee();
  await payroll.EmploymentContract.updateOne({ employeeId: new mongoose.Types.ObjectId(fullTime.userId) }, { $set: {
    employmentType: 'FULL_TIME', monthlyBaseVnd: 10000000, weeklyMinutes: 2400
  } });
  const row = await visit(), visitId = String(row._id);
  const initial = await module.dispatch.invite(staff, visitId, { sitterId: invited.userId, expectedVersion: 0 }, `invite-first-${visitId}`);
  expect(initial.state).toBe('PENDING');
  const result = await module.dispatch.invite(staff, visitId, { sitterId: fullTime.userId, expectedVersion: 1, expectedAction: 'DIRECT_ASSIGN' }, `assign-second-${visitId}`);
  expect(result.state).toBe('ASSIGNED');
  expect(await connection.collection('employeevisitoffers').findOne({ _id: new mongoose.Types.ObjectId(initial.offerId) }))
    .toMatchObject({ state: 'REVOKED' });
  await expect(module.dispatch.offers.accept(invited, initial.offerId, 0, `accept-after-${visitId}`))
    .rejects.toMatchObject({ status: 409 });
  await expect(module.dispatch.invite(staff, visitId, { sitterId: invited.userId, expectedVersion: 1 }, `stale-staff-${visitId}`))
    .rejects.toMatchObject({ status: 409 });
});

test('pre-opened Assign picker can direct-assign after pending offer bumps version, but still rejects real visit changes', async () => {
  const invited = await employee(), fullTime = await employee();
  await payroll.EmploymentContract.updateOne({ employeeId: new mongoose.Types.ObjectId(fullTime.userId) }, { $set: {
    employmentType: 'FULL_TIME', monthlyBaseVnd: 10000000, weeklyMinutes: 2400
  } });
  const row = await visit(), visitId = String(row._id);
  const initial = await module.dispatch.invite(staff, visitId, { sitterId: invited.userId, expectedVersion: 0 }, `preopen-offer-${visitId}`);
  expect(initial.state).toBe('PENDING');

  // Pre-opened picker still holds expectedVersion: 0 when Staff clicks Give visit for fullTime sitter.
  const direct = await module.dispatch.invite(
    staff,
    visitId,
    { sitterId: fullTime.userId, expectedVersion: 0, expectedAction: 'DIRECT_ASSIGN' },
    `preopen-direct-${visitId}`
  );
  expect(direct).toMatchObject({ state: 'ASSIGNED', sitterId: fullTime.userId, version: 2 });
  expect(await connection.collection('employeevisitoffers').findOne({ _id: new mongoose.Types.ObjectId(initial.offerId) }))
    .toMatchObject({ state: 'REVOKED' });
  expect(await connection.collection('notifications').countDocuments({
    'metadata.visitId': visitId,
    eventType: 'VisitAssignedDirectly'
  })).toBe(2);

  // Genuine visit modification (not an offer-only bump) must still reject with 409 VERSION_CONFLICT.
  const changedRow = await visit(), changedVisitId = String(changedRow._id);
  await module.dispatch.invite(staff, changedVisitId, { sitterId: invited.userId, expectedVersion: 0 }, `changed-offer-${changedVisitId}`);
  await connection.collection('visits').updateOne({ _id: changedRow._id }, { $inc: { version: 1 } });
  await expect(module.dispatch.invite(
    staff,
    changedVisitId,
    { sitterId: fullTime.userId, expectedVersion: 0, expectedAction: 'DIRECT_ASSIGN' },
    `changed-stale-${changedVisitId}`
  )).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
});

test('two simultaneous manual Staff assignments result in exactly one sitter holding the visit', async () => {
  const sitters = await Promise.all([employee(), employee()]);
  await payroll.EmploymentContract.updateMany({ employeeId: { $in: sitters.map(sitter => new mongoose.Types.ObjectId(sitter.userId)) } },
    { $set: { employmentType: 'FULL_TIME', monthlyBaseVnd: 10000000, weeklyMinutes: 2400 } });
  const row = await visit(), visitId = String(row._id);
  const results = await Promise.allSettled(sitters.map((sitter, index) => module.dispatch.invite(staff, visitId,
    { sitterId: sitter.userId, expectedVersion: 0, expectedAction: 'DIRECT_ASSIGN' }, `simultaneous-${index}-${visitId}`)));
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
  expect(results.find(result => result.status === 'rejected').reason).toMatchObject({ status: 409 });
  const saved = await connection.collection('visits').findOne({ _id: row._id });
  expect(saved.state).toBe('ASSIGNED');
  expect(sitters.map(sitter => sitter.userId)).toContain(String(saved.sitterId));
  expect(await connection.collection('notifications').countDocuments({ 'metadata.visitId': visitId,
    eventType: 'VisitAssignedDirectly' })).toBe(2);
});

test('manual direct assignment races with accepting an existing invitation: only one wins', async () => {
  const invited = await employee(), fullTime = await employee();
  await payroll.EmploymentContract.updateOne({ employeeId: new mongoose.Types.ObjectId(fullTime.userId) }, { $set: {
    employmentType: 'FULL_TIME', monthlyBaseVnd: 10000000, weeklyMinutes: 2400
  } });
  const row = await visit(), visitId = String(row._id);
  const offer = await module.dispatch.invite(staff, visitId, { sitterId: invited.userId, expectedVersion: 0 }, `racing-offer-${visitId}`);
  const results = await Promise.allSettled([
    module.dispatch.offers.accept(invited, offer.offerId, 0, `racing-accept-${visitId}`),
    module.dispatch.invite(staff, visitId, { sitterId: fullTime.userId, expectedVersion: 1, expectedAction: 'DIRECT_ASSIGN' }, `racing-direct-${visitId}`)
  ]);
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(results.find(result => result.status === 'rejected').reason).toMatchObject({ status: 409 });
  const saved = await connection.collection('visits').findOne({ _id: row._id });
  expect(saved).toMatchObject({ state: 'ASSIGNED', version: 2 });
  expect([invited.userId, fullTime.userId]).toContain(String(saved.sitterId));
  expect(await connection.collection('notifications').countDocuments({ 'metadata.visitId': visitId,
    eventType: 'VisitAssignedDirectly' })).toBe(String(saved.sitterId) === fullTime.userId ? 2 : 0);
});

test('invite rejects with 409 ACTION_CHANGED if availability hours change between preview and submit', async () => {
  const fullTime = await employee({ configure: false }), secondFullTime = await employee({ configure: false });
  for (const s of [fullTime, secondFullTime]) {
    await module.repository.areas.replaceMine({ actor: s, areas: ['DISTRICT_HOAN_KIEM'], expectedVersion: 0, idempotencyKey: `setup-hk-${s.userId}` });
    await seedLegacyAvailability(s);
  }
  await payroll.EmploymentContract.updateMany(
    { employeeId: { $in: [fullTime, secondFullTime].map(s => new mongoose.Types.ObjectId(s.userId)) } },
    { $set: { employmentType: 'FULL_TIME', monthlyBaseVnd: 10000000, weeklyMinutes: 2400 } }
  );
  // Part 1: preview outside hours (19:00–20:00 VN = 12:00–13:00 UTC) -> INVITE, then hours change to cover 19:00–20:00 VN
  const outsideRow = await visit({ start: '2026-11-02T12:00:00Z', areaCode: 'DISTRICT_HOAN_KIEM' }), outsideId = String(outsideRow._id);
  const previewOutside = await module.dispatch.previewCandidates(staff, outsideId, { startAt: outsideRow.startAt.toISOString(), mode: 'MANUAL' });
  expect(previewOutside.items).toContainEqual(expect.objectContaining({ sitterId: fullTime.userId, canAssignDirectly: false }));
  await module.dispatch.invite(staff, outsideId, { sitterId: fullTime.userId, expectedVersion: 0, expectedAction: 'INVITE' }, `outside-invite-${outsideId}`);
  const previewAdditional = await module.dispatch.previewCandidates(staff, outsideId, { startAt: outsideRow.startAt.toISOString(), mode: 'MANUAL' });
  expect(previewAdditional.items).toContainEqual(expect.objectContaining({ sitterId: secondFullTime.userId, canAssignDirectly: false }));
  // Shift registered hours of secondFullTime to cover 19:00–20:00 VN (visit version remains 1!)
  await module.repository.availability.updateMine({ actor: secondFullTime, command: {
    zone: 'Asia/Ho_Chi_Minh', effectiveFrom: '2026-10-30', expectedVersion: 2, idempotencyKey: `expand-${secondFullTime.userId}`,
    workingWindows: [{ weekday: 1, startLocalTime: '13:00', endLocalTime: '21:00' }]
  } });
  await expect(module.dispatch.invite(staff, outsideId, { sitterId: secondFullTime.userId, expectedVersion: 1, expectedAction: 'INVITE' }, `stale-invite-${outsideId}`))
    .rejects.toMatchObject({ code: 'ACTION_CHANGED', status: 409 });
  // Pending offer must NOT have been revoked by stale INVITE confirmation
  expect(await connection.collection('employeevisitoffers').findOne({ visitId: outsideRow._id, sitterId: fullTime.userId })).toMatchObject({ state: 'PENDING' });
  const refreshed = await module.dispatch.previewCandidates(staff, outsideId, { startAt: outsideRow.startAt.toISOString(), mode: 'MANUAL' });
  expect(refreshed.items).toContainEqual(expect.objectContaining({ sitterId: secondFullTime.userId, canAssignDirectly: true }));
  const direct = await module.dispatch.invite(staff, outsideId, { sitterId: secondFullTime.userId, expectedVersion: 1, expectedAction: 'DIRECT_ASSIGN' }, `confirmed-direct-${outsideId}`);
  expect(direct).toMatchObject({ state: 'ASSIGNED', sitterId: secondFullTime.userId, version: 2 });

  // Part 2: preview inside hours -> DIRECT_ASSIGN, then hours shrink outside the slot -> 409 ACTION_CHANGED
  const dayRow = await visit({ start: '2026-11-02T02:00:00Z', areaCode: 'DISTRICT_HOAN_KIEM' }), dayId = String(dayRow._id);
  const previewDay = await module.dispatch.previewCandidates(staff, dayId, { startAt: dayRow.startAt.toISOString(), mode: 'MANUAL' });
  expect(previewDay.items).toContainEqual(expect.objectContaining({ sitterId: fullTime.userId, canAssignDirectly: true }));
  await module.repository.availability.updateMine({ actor: fullTime, command: {
    zone: 'Asia/Ho_Chi_Minh', effectiveFrom: '2026-10-30', expectedVersion: 2, idempotencyKey: `shrink-${fullTime.userId}`,
    workingWindows: Array.from({ length: 7 }, (_, index) => ({ weekday: index + 1, startLocalTime: '13:00', endLocalTime: '18:00' }))
  } });
  await expect(module.dispatch.invite(staff, dayId, { sitterId: fullTime.userId, expectedVersion: 0, expectedAction: 'DIRECT_ASSIGN' }, `stale-direct-${dayId}`))
    .rejects.toMatchObject({ code: 'ACTION_CHANGED', status: 409 });
  expect(await connection.collection('visits').findOne({ _id: dayRow._id })).toMatchObject({ state: 'SCHEDULED', sitterId: null, version: 0 });
  expect(await connection.collection('employeevisitoffers').countDocuments({ visitId: dayRow._id })).toBe(0);
});

test('directed REPLACEMENT preview separates designatedSitter canAssignDirectly (in & outside hours) from replacements', async () => {
  const designated = await employee({ configure: false }), replacement = await employee({ configure: false });
  for (const s of [designated, replacement]) {
    await module.repository.areas.replaceMine({ actor: s, areas: ['DISTRICT_CAU_GIAY'], expectedVersion: 0, idempotencyKey: `setup-cg-${s.userId}` });
    await seedLegacyAvailability(s);
  }
  await payroll.EmploymentContract.updateMany(
    { employeeId: { $in: [designated, replacement].map(s => new mongoose.Types.ObjectId(s.userId)) } },
    { $set: { employmentType: 'FULL_TIME', monthlyBaseVnd: 10000000, weeklyMinutes: 2400 } }
  );
  // In-hours designated sitter -> designatedSitter has canAssignDirectly: true; replacements stay in items without designated
  const inHours = await visit({ start: '2026-11-02T02:00:00Z', areaCode: 'DISTRICT_CAU_GIAY', requestedSitterId: designated.userId });
  const previewIn = await module.dispatch.previewCandidates(staff, String(inHours._id), { startAt: inHours.startAt.toISOString(), mode: 'REPLACEMENT' });
  expect(previewIn.designatedSitter).toMatchObject({ sitterId: designated.userId, employmentType: 'FULL_TIME', canAssignDirectly: true });
  expect(previewIn.items.map(item => item.sitterId)).toEqual([replacement.userId]);
  expect(previewIn.items.some(item => item.sitterId === designated.userId)).toBe(false);
  const assigned = await module.dispatch.invite(staff, String(inHours._id),
    { sitterId: designated.userId, expectedVersion: 0, expectedAction: 'DIRECT_ASSIGN' }, `directed-direct-${inHours._id}`);
  expect(assigned).toMatchObject({ state: 'ASSIGNED', sitterId: designated.userId });

  // Outside-hours FULL_TIME designated sitter -> designatedSitter eligible with canAssignDirectly: false (NOT blocked!)
  const outsideHours = await visit({ start: '2026-11-02T12:00:00Z', areaCode: 'DISTRICT_CAU_GIAY', requestedSitterId: designated.userId });
  const previewOut = await module.dispatch.previewCandidates(staff, String(outsideHours._id), { startAt: outsideHours.startAt.toISOString(), mode: 'REPLACEMENT' });
  expect(previewOut.designatedSitter).toMatchObject({ sitterId: designated.userId, employmentType: 'FULL_TIME', canAssignDirectly: false });
  expect(previewOut.blocked?.some(row => row.sitterId === designated.userId)).toBe(false);
  const invited = await module.dispatch.invite(staff, String(outsideHours._id),
    { sitterId: designated.userId, expectedVersion: 0, expectedAction: 'INVITE' }, `directed-invite-${outsideHours._id}`);
  expect(invited.state).toBe('PENDING');
  expect(await connection.collection('employeevisitoffers').findOne({ visitId: outsideHours._id, sitterId: designated.userId }))
    .toMatchObject({ state: 'PENDING', manualOutsideHoursAllowed: true });
});

test('legacy invite payload without expectedAction never direct-assigns an in-hours FULL_TIME sitter', async () => {
  const fullTime = await employee({ configure: false });
  await module.repository.areas.replaceMine({ actor: fullTime, areas: ['DISTRICT_CAU_GIAY'], expectedVersion: 0, idempotencyKey: `legacy-area-${fullTime.userId}` });
  await seedLegacyAvailability(fullTime);
  await payroll.EmploymentContract.updateOne({ employeeId: new mongoose.Types.ObjectId(fullTime.userId) },
    { $set: { employmentType: 'FULL_TIME', monthlyBaseVnd: 10000000, weeklyMinutes: 2400 } });

  const row = await visit({ start: '2026-11-02T02:00:00Z', areaCode: 'DISTRICT_CAU_GIAY' });
  const visitId = String(row._id);
  const preview = await module.dispatch.previewCandidates(staff, visitId, { startAt: row.startAt.toISOString(), mode: 'MANUAL' });
  expect(preview.items).toContainEqual(expect.objectContaining({ sitterId: fullTime.userId, employmentType: 'FULL_TIME', canAssignDirectly: true }));

  const result = await module.dispatch.invite(staff, visitId, { sitterId: fullTime.userId, expectedVersion: 0 }, `legacy-no-action-${visitId}`);
  expect(result).toMatchObject({ state: 'PENDING', visitId, sitterId: fullTime.userId, invitationCount: 1 });
  expect(await connection.collection('visits').findOne({ _id: row._id })).toMatchObject({ state: 'SCHEDULED', sitterId: null, version: 1 });
  const offer = await connection.collection('employeevisitoffers').findOne({ visitId: row._id, sitterId: fullTime.userId });
  expect(offer).toMatchObject({ state: 'PENDING' });
  expect(offer.manualOutsideHoursAllowed).toBeUndefined();
  expect(await connection.collection('notifications').countDocuments({ 'metadata.visitId': visitId, eventType: 'VisitAssignedDirectly' })).toBe(0);
});

test('GBR-12 preserves the sitter accepted by the customer on a reschedule', async () => {
  const { row, workers, offers, first, rerun } = await sequentialFixture({ preferred: true, consent: true });
  await first(`gbr12-consent-${row._id}`);
  const [offer] = await offers('PENDING');
  expect(offer.sitterId).toBe(workers[0].userId);
  await module.repository.models.EmployeeVisitOffer.updateOne({ _id: offer._id }, { $set: { deadline: new Date(clock()) } });
  await rerun();
  expect(await offers()).toHaveLength(1);
});

test.each([
  ['2026-10-31T03:01:00Z', 120, false],
  ['2026-10-31T03:00:00Z', 30, true],
  ['2026-10-31T02:59:00Z', 30, false],
  ['2026-10-30T03:30:00Z', 30, true],
  ['2026-10-30T03:20:00Z', 20, false]
])('GBR-12 caps the deadline for %s and preserves explicit Staff selection (%s min, manual %s)', async (start, minutes, manual) => {
  const { row, workers, dispatch, first } = await sequentialFixture({ start, preferred: !manual });
  const result = manual
    ? await dispatch.invite(staff, String(row._id), { sitterId: workers[1].userId, expectedVersion: 0 }, `gbr12-staff-${row._id}`)
    : await first(`gbr12-window-${row._id}`);
  expect(result.invitations.map(offer => offer.sitterId)).toEqual([workers[manual ? 1 : 0].userId]);
  expect(new Date(result.invitations[0].deadline).getTime()).toBe(clock() + minutes * 60000);
});

test('signed upcoming contract permits onboarding preparation but does not authorize work before its start', async () => {
 const sitter=await employee({configure:false});const effectiveAt=new Date('2026-10-31T00:00:00+07:00');
 await payroll.EmploymentContract.updateOne({employeeId:sitter.userId},{$set:{effectiveAt}});
 const own=await module.repository.areas.getMine({actor:sitter});expect(own.registrationContract).toMatchObject({state:'UPCOMING',effectiveAt:effectiveAt.toISOString()});
 const saved=await module.repository.areas.replaceMine({actor:sitter,areas:['DISTRICT_HAI_BA_TRUNG'],expectedVersion:0,idempotencyKey:'future-contract-area'});expect(saved.expectedVersion).toBe(1);
 const availability=await module.repository.availability.getMine({actor:sitter});expect(availability.registrationContract.state).toBe('UPCOMING');
 await expect(module.repository.availability.updateMine({actor:sitter,command:{zone:'Asia/Ho_Chi_Minh',effectiveFrom:'2026-10-30',workingWindows:windows,expectedVersion:1,idempotencyKey:'before-contract-shifts'}})).rejects.toMatchObject({code:'CONTRACT_REQUIRED'});
 await module.repository.availability.updateMine({actor:sitter,command:{zone:'Asia/Ho_Chi_Minh',effectiveFrom:'2026-10-31',workingWindows:contractHoursFixture,expectedVersion:1,idempotencyKey:'future-contract-shifts'}});
 await expect(module.repository.contractAt(sitter.userId,new Date(clock()),new Date(clock()))).rejects.toMatchObject({code:'CONTRACT_REQUIRED'});
 expect((await module.repository.contractAt(sitter.userId,effectiveAt,effectiveAt)).employmentType).toBe('PART_TIME');
 await connection.collection('employmentcontracts').updateOne({employeeId:new mongoose.Types.ObjectId(sitter.userId)},{$unset:{verifiedBy:''}});
 await expect(module.repository.areas.replaceMine({actor:sitter,areas:[],expectedVersion:2,idempotencyKey:'unverified-contract-areas'})).rejects.toMatchObject({code:'CONTRACT_REQUIRED'});
});

test('ST-ONB-23 uses the old contract through 23:30 and switches at midnight for scheduling and assignment', async () => {
  const sitter = await employee(), boundary = new Date('2026-12-27T00:00:00+07:00');
  const oldStart = new Date('2026-12-26T23:30:00+07:00');
  const afterBoundary = new Date('2026-12-27T00:30:00+07:00');
  await payroll.EmploymentContract.updateOne({ employeeId: sitter.userId }, { $set: { endsAt: boundary, endsOn: '2026-12-26' } });
  await expect(module.repository.contractAt(sitter.userId, oldStart, boundary)).resolves.toMatchObject({ version: 1 });
  await expect(module.repository.contractAt(sitter.userId, boundary, boundary)).rejects.toMatchObject({ code: 'CONTRACT_REQUIRED' });

  await payrollService.recordContract(actor('ADMIN'), { employeeId: sitter.userId, expectedVersion: 1,
    employmentType: 'FULL_TIME', salaryBasis: 'GROSS', monthlyBaseVnd: 10000000, payCycle: 'MONTHLY', weeklyMinutes: 2400,
    signedAt: '2026-10-30T00:00:00+07:00', effectiveAt: boundary.toISOString(), contractReference: 'synthetic-onb23-boundary',
    workplaceRegion: 1, workplaceReference: 'Synthetic Hanoi workplace' }, 'onb23-midnight-contract');
  await module.repository.availability.updateMine({ actor: sitter, command: {
    zone: 'Asia/Ho_Chi_Minh', effectiveFrom: '2026-10-30', expectedVersion: 2, idempotencyKey: 'onb23-midnight-shifts',
    workingWindows: [{ weekday: 6, startLocalTime: '23:30', endLocalTime: '00:30' }]
  } });
  const before = await visit({ start: oldStart.toISOString(), minutes: 30 });
  const after = await visit({ start: boundary.toISOString(), minutes: 30 });
  await expect(module.repository.contractAt(sitter.userId, before.startAt, before.endAt)).resolves.toMatchObject({ version: 1, employmentType: 'PART_TIME' });
  await expect(module.repository.contractAt(sitter.userId, after.startAt, after.endAt)).resolves.toMatchObject({ version: 2, employmentType: 'FULL_TIME' });
  await expect(module.repository.eligible(sitter.userId, before)).resolves.toMatchObject({ eligible: true, workingHoursCovered: true });
  await expect(module.repository.eligible(sitter.userId, after)).resolves.toMatchObject({ eligible: true, workingHoursCovered: true });
  await expect(module.repository.eligible(sitter.userId, { ...before, endAt: afterBoundary })).rejects.toMatchObject({ code: 'CONTRACT_REQUIRED' });
});

test('UC-41 GBR-24 confirms an urgent assignment once and returns the MSG81 check-in time', async () => {
  const sitter = await employee(), other = await employee();
  const row = await assignedForWithdrawal(sitter, '2026-10-30T03:20:00Z');
  const visits = connection.collection('visits'), path = withdrawalPath(row);
  await visits.updateOne({ _id: row._id }, { $set: {
    handoverRequired: true, handoverAccepted: false, assignedAt: new Date(clock()),
    handoverLateCheckInExempt: true, 'snapshots.care': { schemaVersion: 1, capturedAt: new Date(clock()),
      pets: row.snapshots.pets, privateAccessNotes: 'synthetic access note' }
  } });
  const get = () => request(app).get(path + '/handover');
  await get().expect(401);
  await get().set('x-test-actor', customer.userId).expect(403);
  await get().set('x-test-actor', other.userId).expect(404);
  const current = (await get().set('x-test-actor', sitter.userId).expect(200)).body.data;
  expect(current).toMatchObject({ state: 'PENDING', urgent: true });
  expect(JSON.stringify(current)).not.toContain('synthetic access note');
  const access = () => request(app).get(path + '/access-notes').set('x-test-actor', sitter.userId);
  await access().expect(403);
  const mediaId = 'd'.repeat(64);
  await connection.collection('privateimages').insertOne({ _id: mediaId, ownerId: new mongoose.Types.ObjectId(sitter.userId),
    state: 'READY', byteLength: 100, contentDigest: 'a'.repeat(64) });
  const finance = createBookingFinanceSourceService({ connection, clock: () => new Date(clock()) });
  const checkIn = (expectedVersion, idempotencyKey) => finance.checkIn({ actor: sitter, visitId: String(row._id), expectedVersion, idempotencyKey, mediaId });
  await expect(checkIn(current.version, 'check-in-before-handover')).rejects.toMatchObject({ code: 'HANDOVER_REQUIRED' });
  const send = (input, key = 'test-handover-confirmation') => request(app).post(path + '/handover-confirmations')
    .set({ 'x-test-actor': sitter.userId, 'X-CSRF-Token': 'synthetic-csrf', 'Idempotency-Key': key, Host: 'localhost', Origin: 'http://localhost' }).send(input);
  const input = { expectedVersion: current.version, careVersion: current.care.version, acknowledged: true };
  const unack = await send({ ...input, acknowledged: false }).expect(422);
  expect(unack.body.error).toMatchObject({
    code: 'VALIDATION_FAILED',
    messageCode: 'MSG01',
    fieldErrors: { acknowledged: 'Trường này là bắt buộc.' }
  });
  await send({ ...input, expectedVersion: current.version + 1 }).expect(409);
  await send({ ...input, careVersion: 'a'.repeat(64) }, 'test-handover-stale-care').expect(409);
  const first = (await send(input).expect(200)).body.data;
  expect(first).toMatchObject({ state: 'CONFIRMED', checkInOpensAt: '2026-10-30T02:50:00.000Z', version: current.version + 1 });
  expect((await send(input).expect(200)).body.data).toEqual(first);
  await send({ ...input, careVersion: 'a'.repeat(64) }).expect(409);
  await send(input, 'test-handover-second-command').expect(409);
  expect(await visits.findOne({ _id: row._id })).toMatchObject({
    handoverAccepted: true, handoverAcceptedBy: expect.anything(), handoverAcceptedAt: new Date(clock()),
    careAcknowledgement: { sitterId: sitter.userId, version: input.careVersion, acknowledgedAt: new Date(clock()) }
  });
  expect((await access().expect(200)).body.data.privateAccessNotes).toBe('synthetic access note');
  expect(await connection.collection('employeescheduleevents').countDocuments({ type: 'VisitAccessNotesViewed', visitId: String(row._id) })).toBe(1);
  const summaryAfter = await finance.readAssignedVisitSummary(sitter, String(row._id));
  expect(summaryAfter).toMatchObject({
    visitId: String(row._id),
    startAt: new Date('2026-10-30T03:20:00.000Z'),
    endAt: row.endAt
  });
  expect(summaryAfter.handoverPending).toBeUndefined();
  await expect(checkIn(first.version, 'check-in-after-handover')).resolves.toMatchObject({ state: 'IN_PROGRESS' });
  expect(await connection.collection('notifications').countDocuments({ eventType: 'VisitHandoverConfirmed', recipientId: staff.userId, 'metadata.visitId': String(row._id) })).toBe(1);
});

test('IT-N06 (IT-MAS-01): offers list and detail include serverNow and mark previouslyCared only for pets sitter cared for before', async () => {
  const sitter = await employee();
  const petCaredId = String(oid());
  const petNewId = String(oid());
  await connection.collection('visits').insertOne({
    _id: oid(),
    bookingId: oid(),
    sitterId: new mongoose.Types.ObjectId(sitter.userId),
    petIds: [new mongoose.Types.ObjectId(petCaredId)],
    state: 'COMPLETED',
    startAt: new Date('2026-10-20T01:00:00.000Z'),
    endAt: new Date('2026-10-20T02:00:00.000Z'),
    version: 3,
    snapshots: { pets: [{ id: petCaredId, name: 'Milo', species: 'DOG' }] }
  });
  const offerId = oid();
  await connection.collection('employeevisitoffers').insertOne({
    _id: offerId,
    visitId: oid(),
    sitterId: sitter.userId,
    state: 'PENDING',
    version: 0,
    offeredAt: new Date(clock()),
    deadline: new Date(clock() + 15 * 60000),
    startAt: new Date(clock() + 2 * 3600000),
    endAt: new Date(clock() + 3 * 3600000),
    serviceName: 'Chăm sóc tại nhà',
    areaCode: 'Q1',
    pets: [
      { id: petCaredId, name: 'Milo', species: 'DOG' },
      { id: petNewId, name: 'Bơ', species: 'CAT' }
    ]
  });

  const listed = (await request(app).get('/api/v1/employee-scheduling/offers')
    .set('x-test-actor', sitter.userId).expect(200)).body.data;
  expect(listed.serverNow).toBe(new Date(clock()).toISOString());
  const row = listed.items.find(item => item.id === String(offerId));
  expect(row.pets).toEqual([
    { id: petCaredId, name: 'Milo', species: 'DOG', previouslyCared: true },
    { id: petNewId, name: 'Bơ', species: 'CAT' }
  ]);

  const detail = (await request(app).get(`/api/v1/employee-scheduling/offers/${offerId}`)
    .set('x-test-actor', sitter.userId).expect(200)).body.data;
  expect(detail.pets).toEqual([
    { id: petCaredId, name: 'Milo', species: 'DOG', previouslyCared: true },
    { id: petNewId, name: 'Bơ', species: 'CAT' }
  ]);
});

test('UC-41 GBR-24 payroll onTime treats equally late first assignments and replacements differently', async () => {
  const sitterId = oid(), startAt = new Date(clock()), checkInAt = new Date(clock() + 10 * 60000), assignedAt = new Date(clock() - 40 * 60000);
  const checkOutAt = new Date(clock() + 30 * 60000), common = { bookingId: oid(), sitterId, state: 'COMPLETED',
    startAt, checkInAt, assignedAt, checkOutAt, completedAt: checkOutAt, version: 4, snapshots: { employeeServiceNetVnd: 100000 } };
  const ordinary = { ...common, _id: oid() }, urgent = { ...common, _id: oid(), handoverRequired: true, handoverAccepted: true };
  await connection.transaction(session => recordEmployeeServiceCompletion({ connection, visits: [ordinary, urgent], session }));
  expect(await payroll.PayrollServiceCredit.findOne({ visitId: ordinary._id }).lean()).toMatchObject({ onTime: false });
  expect(await payroll.PayrollServiceCredit.findOne({ visitId: urgent._id }).lean()).toMatchObject({ onTime: true });
});

describe('UC-41 GBR-24 accepting an offer stores the late check-in exemption', () => {
  const startIn = minutes => new Date(clock() + minutes * 60000).toISOString();
  const waiting = { handoverRequired: true, handoverAccepted: false };
  const storedVisit = row => connection.collection('visits').findOne({ _id: row._id });
  // Staff invitation: Staff picks the sitter, the sitter accepts the resulting offer.
  async function acceptStaffInvitation(minutes, handover) {
    const sitter = await employee(), row = await visit({ start: startIn(minutes) });
    if (handover) await connection.collection('visits').updateOne({ _id: row._id }, { $set: handover });
    const invitation = await module.dispatch.invite(staff, String(row._id), { expectedVersion: 0, sitterId: sitter.userId }, `exempt-staff-invite-${row._id}`);
    await module.dispatch.offers.accept(sitter, invitation.offerId, 0, `exempt-staff-accept-${row._id}`);
    return storedVisit(row);
  }
  // Automatic invitation: the dispatch batch offers the visit, the sitter accepts it.
  async function acceptAutomaticInvitation(minutes, handover) {
    // Earlier tests leave many sitters in the same area; the automatic search refuses more than 100 candidates.
    await module.repository.models.EmployeeAvailability.deleteMany({});
    const { row, workers, dispatch, offers, first } = await sequentialFixture({ scores: [5, 4, 3, 2, 1], start: startIn(minutes) });
    if (handover) await connection.collection('visits').updateOne({ _id: row._id }, { $set: handover });
    await first(`exempt-auto-invite-${row._id}`);
    const [offer] = await offers('PENDING');
    await dispatch.offers.accept(workers[0], String(offer._id), 0, `exempt-auto-accept-${row._id}`);
    return storedVisit(row);
  }
  const paths = [['Staff invitation', acceptStaffInvitation], ['automatic invitation', acceptAutomaticInvitation]];

  describe.each(paths)('%s', (_name, accept) => {
    test.each([[30, true], [59, true], [60, false], [90, false]])(
      'a replacement accepted %i minutes before the visit stores handoverLateCheckInExempt=%s', async (minutes, exempt) => {
        const stored = await accept(minutes, waiting);
        expect(stored).toMatchObject({ state: 'ASSIGNED', handoverRequired: true, handoverAccepted: false, handoverLateCheckInExempt: exempt,
          assignedAt: new Date(clock()) });
      });

    test('a first assignment stays non-exempt even when it is accepted 30 minutes before the visit', async () => {
      const stored = await accept(30, undefined);
      expect(stored).toMatchObject({ state: 'ASSIGNED' });
      expect(stored).not.toHaveProperty('handoverLateCheckInExempt');
      expect(stored.handoverRequired).not.toBe(true);
    });

    test('a visit whose handover is already confirmed does not get a new flag', async () => {
      const stored = await accept(30, { handoverRequired: true, handoverAccepted: true });
      expect(stored).toMatchObject({ state: 'ASSIGNED', handoverRequired: true, handoverAccepted: true });
      expect(stored).not.toHaveProperty('handoverLateCheckInExempt');
    });
  });
});

describe('UC-41 GBR-24 monthly bonus on-time threshold counts urgent replacements as on time', () => {
  const admin = actor('ADMIN'), monthClose = Date.parse('2026-11-02T03:00:00Z');
  const month = { periodStart: '2026-10-01T08:00:00+07:00', periodEnd: '2026-11-01T00:00:00+07:00', dueAt: '2026-11-02T00:00:00+07:00' };
  // 20 completed 30-minute visits in October, all with a complete report. Check-in is 10 minutes late on `late` of them;
  // `urgent` of those late visits were replacements accepted 40 minutes before the start.
  async function credits({ late, urgent }) {
    const sitter = await employee(), sitterId = new mongoose.Types.ObjectId(sitter.userId);
    const visits = Array.from({ length: 20 }, (_, index) => {
      const startAt = new Date(Date.parse('2026-10-10T02:00:00Z') + index * 3600000), lateCheckIn = index < late;
      const checkInAt = new Date(+startAt + (lateCheckIn ? 10 : 0) * 60000), checkOutAt = new Date(+checkInAt + 30 * 60000);
      return { _id: oid(), bookingId: oid(), sitterId, state: 'COMPLETED', startAt, checkInAt, checkOutAt, completedAt: checkOutAt,
        assignedAt: new Date(+startAt - 3 * 86400000), version: 4, snapshots: { employeeServiceNetVnd: 100000 },
        ...(index < urgent ? { handoverRequired: true, handoverAccepted: true, assignedAt: new Date(+startAt - 40 * 60000) } : {}) };
    });
    await connection.transaction(session => recordEmployeeServiceCompletion({ connection, visits, session }));
    return sitter;
  }
  const assess = sitter => ({ employeeId: sitter.userId, ...month, scheduledMonthMinutes: 4800, paidPeriodMinutes: 4800, kpiTargetMinutes: 600,
    seriousViolationConfirmed: false, includeMonthlyBonus: true, overtimeVnd: 0, employeeInsuranceVnd: 0, incomeTaxVnd: 0, otherLawfulDeductionsVnd: 0,
    assessmentReference: 'synthetic-approved-timecard-tax-assessment', deductionConsentReference: 'synthetic-no-deductions', advanceRepayments: [] });

  test.each([
    // [late visits, urgent replacements among them, on-time credits, onTimeBps, bonus]
    [1, 0, 19, 9500, 300000],
    [2, 0, 18, 9000, 0],
    [2, 1, 19, 9500, 300000],
    [2, 2, 20, 10000, 300000],
    [3, 1, 18, 9000, 0]
  ])('%i late check-ins, %i of them urgent replacements: %i on-time credits, %i bps, bonus %i VND', async (late, urgent, onTime, bps, bonusVnd) => {
    const sitter = await credits({ late, urgent });
    expect(await payroll.PayrollServiceCredit.countDocuments({ employeeId: new mongoose.Types.ObjectId(sitter.userId), onTime: true })).toBe(onTime);
    expect(Math.floor(onTime * 10000 / 20)).toBe(bps);
    const bonusPayroll = createPayrollService({ connection, policy: employeePayrollPolicyResolver, clock: () => monthClose });
    const statement = await bonusPayroll.prepareStatement(admin, assess(sitter), `monthly-bonus-${late}-${urgent}-${sitter.userId}`);
    expect(statement.breakdown).toMatchObject({ bonusVnd });
  });
});

// UC-38 Reassign Pet Sitter (R3 11.2.1, GBR-24, GBR-32, MSG25, MSG45, MSG46, MSG92).
describe('UC-38 Staff replace the pet sitter of an accepted visit', () => {
  const root = '/api/v1/employee-scheduling', pathOf = row => `${root}/visits/${row._id}`;
  const visits = () => connection.collection('visits');
  const newStaff = async (role = 'STAFF') => { const value = actor(role); await connection.collection('users').insertOne({ _id: new mongoose.Types.ObjectId(value.userId), ...value }); return value; };
  const read = (row, who) => request(app).get(`${pathOf(row)}/reassignment`).set('x-test-actor', who.userId);
  const send = (row, who, body, key = `reassign-${row._id}`) => request(app).post(`${pathOf(row)}/reassignments`)
    .set({ 'x-test-actor': who.userId, 'X-CSRF-Token': 'synthetic-csrf', 'Idempotency-Key': key, Host: 'localhost', Origin: 'http://localhost' }).send(body);
  const LATE_START = '2026-10-30T09:00:00Z', STARTED = '2026-10-30T02:25:00Z', SOON = '2026-10-30T03:40:00Z';
  async function assigned(start, { withdrawal = false, requested = false } = {}) {
    const holder = await employee(), row = await assignedForWithdrawal(holder, start);
    await connection.collection('users').updateOne({ _id: new mongoose.Types.ObjectId(holder.userId) }, { $set: { displayName: 'Người chăm sóc cũ' } });
    await visits().updateOne({ _id: row._id }, { $set: { assignedAt: new Date(clock() - 5 * 3600000), ...(requested ? { requestedSitterId: new mongoose.Types.ObjectId(holder.userId) } : {}),
      'snapshots.care': { schemaVersion: 1, capturedAt: new Date(clock()), pets: row.snapshots.pets, privateAccessNotes: 'synthetic access note' } } });
    if (withdrawal) await sendWithdrawal(row, holder, { expectedVersion: 0, expectedMode: 'LATE', reasonCode: 'ILLNESS', note: 'Synthetic note' }, `uc38-withdraw-${row._id}`).expect(200);
    return { row, holder, version: withdrawal ? 1 : 0 };
  }
  const notices = (type, recipientId) => connection.collection('notifications').find({ eventType: type, ...(recipientId ? { recipientId } : {}) }).toArray();
  const eventTypes = async row => (await module.repository.models.EmployeeScheduleEvent.find({ visitId: String(row._id) }).sort({ at: 1, _id: 1 }).lean()).map(item => item.type);
  beforeAll(async () => {
    await module.repository.models.EmployeeAvailability.deleteMany({});
    await connection.collection('users').updateOne({ _id: new mongoose.Types.ObjectId(customer.userId) }, { $set: { displayName: 'Khách hàng mẫu' } });
  });

  test('JOB-01: real Staff reassignments A to B to A at the same hour notify each assignment and the customer only once', async () => {
    const { row, holder } = await assigned(SOON), replacement = await employee(), staffUser = await newStaff();
    const run = () => createVisitRemindersService({ connection, clock }).runBatch();
    const reminders = () => connection.collection('notifications').find({ eventType: 'VISIT_REMINDER',
      'metadata.visitId': String(row._id), 'metadata.leadMinutes': 120 }).toArray();
    await run();
    await send(row, staffUser, { expectedVersion: 0, sitterId: replacement.userId, reason: 'Cần người chăm sóc thay thế' }, `reminder-b-${row._id}`).expect(200);
    await Promise.all([run(), run()]);
    expect((await reminders()).filter(item => item.recipientId === replacement.userId)).toHaveLength(1);
    const input = { expectedVersion: 1, sitterId: holder.userId, reason: 'Phân công lại người chăm sóc ban đầu' };
    await send(row, staffUser, input, `reminder-a-${row._id}`).expect(200);
    await send(row, staffUser, input, `reminder-a-${row._id}`).expect(200);
    await run(); await run();
    const stored = await visits().findOne({ _id: row._id });
    expect(stored.startAt).toEqual(row.startAt);
    expect(stored.assignmentVersion).toBe(2);
    expect((await reminders()).filter(item => item.recipientId === holder.userId)).toHaveLength(2);
    expect((await reminders()).filter(item => item.role === 'CUSTOMER')).toHaveLength(1);
  });

  test('roles: 401 without a session, 403 for pet sitters and customers, Staff and Admin may read', async () => {
    const { row, holder } = await assigned(LATE_START);
    await request(app).get(`${pathOf(row)}/reassignment`).expect(401);
    await send(row, customer, { expectedVersion: 0, sitterId: String(oid()), reason: 'x' }).expect(403);
    await read(row, customer).expect(403); await read(row, holder).expect(403);
    await send(row, holder, { expectedVersion: 0, sitterId: String(oid()), reason: 'x' }).expect(403);
    for (const role of ['STAFF', 'ADMIN']) await read(row, await newStaff(role)).expect(200);
  });

  test('the list holds only sitters passing the same checks, and never the holder or a sitter who withdrew', async () => {
    const { row, holder } = await assigned(LATE_START, { withdrawal: true });
    const ok = await employee(), dayOff = await employee(), busy = await employee(), withdrew = await employee();
    await connection.collection('aisitterprofiles').updateOne({ userId: new mongoose.Types.ObjectId(dayOff.userId) }, { $set: { dayOffDates: ['2026-10-30'] } });
    await assignedForWithdrawal(busy, LATE_START);
    await module.repository.models.EmployeeScheduleEvent.create({ type: 'VisitWithdrawn', sitterId: withdrew.userId, visitId: String(row._id), actorId: withdrew.userId, at: new Date(clock()) });
    const body = (await read(row, await newStaff()).expect(200)).body.data;
    expect(body.visit).toMatchObject({ id: String(row._id), version: 1, withdrawalPending: true, customerName: expect.anything() });
    expect(body.visit.reasons.map(reason => reason.code)).toEqual(expect.arrayContaining(['WITHDRAWAL_UNDER_12H']));
    expect(body.currentSitter).toMatchObject({ id: holder.userId, employmentType: 'PART_TIME' });
    const listed = [...body.items, ...body.blocked].map(item => item.sitterId);
    expect(body.items.map(item => item.sitterId)).toContain(ok.userId);
    expect(body.items.every(item => Number.isFinite(item.weeklyMinutes))).toBe(true);
    expect(body.blocked).toEqual(expect.arrayContaining([expect.objectContaining({ sitterId: dayOff.userId, reason: 'DAY_OFF' }), expect.objectContaining({ sitterId: busy.userId, reason: 'SLOT_UNAVAILABLE' })]));
    expect(listed).not.toContain(holder.userId); expect(listed).not.toContain(withdrew.userId);
    const staffUser = await newStaff();
    const refused = await send(row, staffUser, { expectedVersion: 1, sitterId: dayOff.userId, reason: 'Synthetic' }, 'uc38-day-off').expect(409);
    expect(refused.body.error).toMatchObject({ code: 'REASSIGN_SITTER_NOT_ELIGIBLE', reasonCode: 'DAY_OFF' });
    const taken = await send(row, staffUser, { expectedVersion: 1, sitterId: busy.userId, reason: 'Synthetic' }, 'uc38-busy').expect(409);
    expect(taken.body.error.code).toBe('REASSIGN_SITTER_BUSY');
    expect((await send(row, staffUser, { expectedVersion: 1, sitterId: withdrew.userId, reason: 'Synthetic' }, 'uc38-withdrew').expect(409)).body.error).toMatchObject({ code: 'REASSIGN_SITTER_NOT_ELIGIBLE', reasonCode: 'SITTER_WITHDREW' });
    expect(await visits().findOne({ _id: row._id })).toMatchObject({ sitterId: new mongoose.Types.ObjectId(holder.userId), version: 1 });
  });

  test('a late withdrawal request is replaced in one step: new holder, handover flag with the staff reason, request closed, everyone told', async () => {
    const { row, holder } = await assigned(LATE_START, { withdrawal: true }), replacement = await employee(), staffUser = await newStaff();
    await module.repository.models.EmployeeVisitOffer.create({ visitId: row._id, sitterId: replacement.userId, state: 'PENDING', version: 0, offeredAt: new Date(clock()), deadline: new Date(clock() + 600000) });
    const input = { expectedVersion: 1, sitterId: replacement.userId, reason: '  Người cũ báo ốm.  ' };
    const first = await send(row, staffUser, input, 'uc38-replace-late').expect(200);
    expect(first.body.data).toMatchObject({ visitId: String(row._id), version: 2, state: 'ASSIGNED', sitterId: replacement.userId, handoverLateCheckInExempt: false });
    expect((await send(row, staffUser, input, 'uc38-replace-late').expect(200)).body.data).toEqual(first.body.data);
    await send(row, staffUser, { ...input, reason: 'Khác' }, 'uc38-replace-late').expect(409);
    const stored = await visits().findOne({ _id: row._id });
    expect(String(stored.sitterId)).toBe(replacement.userId);
    expect(stored).toMatchObject({ state: 'ASSIGNED', version: 2, handoverRequired: true, handoverAccepted: false, handoverLateCheckInExempt: false, assignedAt: new Date(clock()),
      handoverNote: { reasonText: 'Người cũ báo ốm.', flaggedAt: new Date(clock()) } });
    expect(String(stored.handoverNote.previousSitterId)).toBe(holder.userId);
    for (const gone of ['withdrawalRequest', 'withdrawalDispatch', 'careAcknowledgement', 'assignedFeatureSnapshot']) expect(stored).not.toHaveProperty(gone);
    expect(stored.withdrawalDecision).toMatchObject({ decision: 'REASSIGN', reason: 'Người cũ báo ốm.', byUserId: staffUser.userId });
    expect(stored.staffReassignment).toMatchObject({ reason: 'Người cũ báo ốm.', withdrawalReasonCode: 'ILLNESS' });
    expect(await module.repository.models.EmployeeVisitOffer.countDocuments({ visitId: row._id, state: 'PENDING' })).toBe(0);
    expect((await module.dispatch.queue(staff)).withdrawalRequests.some(item => item.id === String(row._id))).toBe(false);
    // The former holder's withdrawal count does not grow: the request was recorded once, and the replacement is its own event.
    const types = await eventTypes(row);
    expect(types.filter(type => ['VisitWithdrawn', 'VisitWithdrawalRequested'].includes(type))).toHaveLength(1);
    expect(types).toEqual(expect.arrayContaining(['VisitReassigned', 'VisitHandoverRequired']));
    const customerNotice = await notices('VisitReassigned', customer.userId), formerNotice = await notices('VisitReassigned', holder.userId);
    expect(customerNotice.filter(item => item.metadata.visitId === String(row._id))).toHaveLength(1); expect(formerNotice).toHaveLength(1);
    expect(customerNotice.find(item => item.metadata.visitId === String(row._id)).deepLink).toBe(`/account/bookings/${stored.bookingId}/visits/${row._id}`);
    expect(formerNotice[0]).toMatchObject({ deepLink: '/sitter/schedule', role: 'PET_SITTER' });
    expect(JSON.stringify([...customerNotice, ...formerNotice].map(item => [item.title, item.message]))).not.toMatch(/\+?84\d{8,9}|0\d{9}/);
    expect(await notices('VisitHandoverRequired', replacement.userId)).toEqual([expect.objectContaining({ deepLink: `/sitter/visits/${row._id}/handover` })]);
    // Another staff member who still holds version 1 gets MSG25 and the current state.
    const stale = await send(row, await newStaff(), { expectedVersion: 1, sitterId: (await employee()).userId, reason: 'Synthetic' }, 'uc38-stale').expect(409);
    expect(stale.body.error).toMatchObject({ code: 'REASSIGN_VISIT_CHANGED', version: 2, state: 'ASSIGNED' });
    await send(row, staffUser, { ...input, expectedVersion: 2, sitterId: replacement.userId }, 'uc38-same-holder').expect(409);
  });

  test('a visit 35 minutes past its start is replaced and the replacement is exempt from the late check-in', async () => {
    const { row } = await assigned(STARTED), replacement = await employee();
    const staffUser = await newStaff(), got = (await read(row, staffUser).expect(200)).body.data;
    expect(got.visit.reasons.map(reason => reason.code)).toContain('NOT_CHECKED_IN_30M');
    expect(got.items.map(item => item.sitterId)).toContain(replacement.userId);
    const done = (await send(row, staffUser, { expectedVersion: 0, sitterId: replacement.userId, reason: 'Chưa check-in sau 30 phút' }).expect(200)).body.data;
    expect(done.handoverLateCheckInExempt).toBe(true);
    const stored = await visits().findOne({ _id: row._id });
    expect(stored).toMatchObject({ handoverRequired: true, handoverAccepted: false, handoverLateCheckInExempt: true });
    const checkOutAt = new Date(clock() + 40 * 60000);
    await connection.transaction(session => recordEmployeeServiceCompletion({ connection, session, visits: [{ ...stored, state: 'COMPLETED', handoverAccepted: true,
      checkInAt: new Date(clock() + 35 * 60000), checkOutAt, completedAt: checkOutAt, snapshots: { ...stored.snapshots, employeeServiceNetVnd: 100000 } }] }));
    expect(await payroll.PayrollServiceCredit.findOne({ visitId: row._id }).lean()).toMatchObject({ onTime: true });
    // The same change with 6 hours to go is not exempt; with 40 minutes to go it is.
    const planned = await assigned(LATE_START), other = await employee();
    expect((await send(planned.row, staffUser, { expectedVersion: 0, sitterId: other.userId, reason: 'Synthetic' }).expect(200)).body.data.handoverLateCheckInExempt).toBe(false);
    const soon = await assigned(SOON), nearby = await employee();
    expect((await send(soon.row, staffUser, { expectedVersion: 0, sitterId: nearby.userId, reason: 'Synthetic' }).expect(200)).body.data.handoverLateCheckInExempt).toBe(true);
  });

  test('the replacement reads the staff reason and the former sitter, and cannot check in before confirming', async () => {
    const { row, holder } = await assigned(STARTED), replacement = await employee(), staffUser = await newStaff();
    await send(row, staffUser, { expectedVersion: 0, sitterId: replacement.userId, reason: 'Điều phối đổi người' }).expect(200);
    await request(app).get(`${pathOf(row)}/handover`).set('x-test-actor', holder.userId).expect(404);
    const current = (await request(app).get(`${pathOf(row)}/handover`).set('x-test-actor', replacement.userId).expect(200)).body.data;
    expect(current).toMatchObject({ state: 'PENDING', urgent: true, note: { reasonText: 'Điều phối đổi người', previousSitterName: expect.anything() } });
    const mediaId = 'e'.repeat(64);
    await connection.collection('privateimages').insertOne({ _id: mediaId, ownerId: new mongoose.Types.ObjectId(replacement.userId), state: 'READY', byteLength: 100, contentDigest: 'a'.repeat(64) });
    const finance = createBookingFinanceSourceService({ connection, clock: () => new Date(clock()) });
    await expect(finance.checkIn({ actor: replacement, visitId: String(row._id), expectedVersion: current.version, idempotencyKey: 'uc38-check-in-early', mediaId })).rejects.toMatchObject({ code: 'HANDOVER_REQUIRED' });
  });

  test('a customer-nominated visit is replaced directly; the nomination no longer points dispatch back at the former sitter', async () => {
    const { row, holder } = await assigned(LATE_START, { requested: true }), replacement = await employee(), staffUser = await newStaff();
    await send(row, staffUser, { expectedVersion: 0, sitterId: replacement.userId, reason: 'Synthetic' }).expect(200);
    const stored = await visits().findOne({ _id: row._id });
    expect(stored.requestedSitterId).toBeNull();
    expect(String(stored.staffReassignment.customerRequestedSitterId)).toBe(holder.userId);
    expect(reasonsOfVisit(stored, clock()).map(reason => reason.code)).not.toEqual(expect.arrayContaining(['NO_SITTER_TO_OFFER', 'NO_SITTER_24H']));
    expect((await module.dispatch.queue(staff)).items.some(item => item.id === String(row._id))).toBe(false);
    expect((await notices('VisitReassigned', customer.userId)).some(item => item.metadata.visitId === String(row._id))).toBe(true);
  });

  test('replacing the sitter of one visit leaves the other visits of the same booking with the sitter the customer chose', async () => {
    const { row, holder } = await assigned(LATE_START, { requested: true }), replacement = await employee(), staffUser = await newStaff();
    const second = await employee(), secondId = oid(), secondStart = new Date(Date.parse(LATE_START) + 24 * 3600000);
    const sibling = { ...row, _id: secondId, sitterId: new mongoose.Types.ObjectId(second.userId), requestedSitterId: new mongoose.Types.ObjectId(second.userId),
      startAt: secondStart, endAt: new Date(+secondStart + 60 * 60000), version: 0 };
    await visits().insertOne(sibling);
    await connection.collection('bookings').updateOne({ _id: row.bookingId }, { $set: { visitIds: [row._id, secondId], originalVisitCount: 2, careVisitCount: 2, 'checkoutSnapshot.customerVisits.0.requestedSitterId': new mongoose.Types.ObjectId(holder.userId) } });
    await send(row, staffUser, { expectedVersion: 0, sitterId: replacement.userId, reason: 'Synthetic' }).expect(200);
    const first = await visits().findOne({ _id: row._id }), other = await visits().findOne({ _id: secondId });
    expect(first.requestedSitterId).toBeNull();
    expect(String(first.staffReassignment.customerRequestedSitterId)).toBe(holder.userId);
    expect(String(other.requestedSitterId)).toBe(second.userId);
    expect(String(other.sitterId)).toBe(second.userId);
    expect(other.version).toBe(0); expect(other.staffReassignment).toBeUndefined();
    const booking = await connection.collection('bookings').findOne({ _id: row.bookingId });
    expect(String(booking.checkoutSnapshot.customerVisits[0].requestedSitterId)).toBe(holder.userId);
  });

  test('a visit that is checked in, finished or without a sitter cannot be replaced; a blank reason is 422', async () => {
    const { row } = await assigned(LATE_START), replacement = await employee(), staffUser = await newStaff();
    const valid = { expectedVersion: 0, sitterId: replacement.userId, reason: 'Synthetic' };
    for (const reason of ['', '   ']) expect((await send(row, staffUser, { ...valid, reason }, `uc38-blank-${reason.length}`).expect(422)).body.error.code).toBe('REASON_REQUIRED');
    await send(row, staffUser, { expectedVersion: 0, sitterId: replacement.userId }, 'uc38-no-reason').expect(422);
    await send(row, staffUser, { ...valid, reason: 'x'.repeat(1001) }, 'uc38-long').expect(422);
    await send(row, staffUser, { ...valid, extra: true }, 'uc38-extra').expect(422);
    await visits().updateOne({ _id: row._id }, { $set: { checkInAt: new Date(clock()) } });
    await read(row, staffUser).expect(409);
    expect((await send(row, staffUser, valid, 'uc38-checked-in').expect(409)).body.error.code).toBe('REASSIGN_VISIT_CHANGED');
    await visits().updateOne({ _id: row._id }, { $unset: { checkInAt: 1 }, $set: { state: 'COMPLETED' } });
    await send(row, staffUser, valid, 'uc38-completed').expect(409);
    await visits().updateOne({ _id: row._id }, { $set: { state: 'SCHEDULED', sitterId: null } });
    await read(row, staffUser).expect(409);
    await send(row, staffUser, valid, 'uc38-unassigned').expect(409);
  });

  test('two staff replacing at once: one succeeds and the other gets MSG25', async () => {
    const { row } = await assigned(LATE_START), first = await employee(), second = await employee();
    const results = await Promise.all([send(row, await newStaff(), { expectedVersion: 0, sitterId: first.userId, reason: 'A' }, 'uc38-race-a'),
      send(row, await newStaff('ADMIN'), { expectedVersion: 0, sitterId: second.userId, reason: 'B' }, 'uc38-race-b')]);
    expect(results.map(result => result.status).sort()).toEqual([200, 409]);
    expect(results.find(result => result.status === 409).body.error.code).toBe('REASSIGN_VISIT_CHANGED');
    expect(await visits().countDocuments({ _id: row._id, version: 1 })).toBe(1);
  });

  test('only the reassignment path may open a started visit to the eligibility check', async () => {
    const sitter = await employee(), started = await visit({ start: STARTED });
    await expect(module.repository.eligible(sitter.userId, started)).rejects.toMatchObject({ code: 'SHIFT_REVIEW_REQUIRED' });
    await expect(module.repository.eligible(sitter.userId, started, undefined, { allowStarted: true })).resolves.toMatchObject({ eligible: true });
    const ended = await visit({ start: '2026-10-30T00:30:00Z' });
    await expect(module.repository.eligible(sitter.userId, ended, undefined, { allowStarted: true })).rejects.toMatchObject({ code: 'SHIFT_REVIEW_REQUIRED' });
    await expect(module.dispatch.invite(staff, String(started._id), { expectedVersion: 0, sitterId: sitter.userId }, 'uc38-invite-started')).rejects.toMatchObject({ code: 'SHIFT_START_REACHED' });
  });
});

describe('ST-BKG-05 offer decline reason', () => {
  test('declining without reason or with invalid code returns 422 while keeping offer open, valid reason persists and excludes sitter from automatic re-offer', async () => {
    const { row, workers, dispatch, offers, first, rerun } = await sequentialFixture({ scores: [90, 88, 86, 84, 82, 80, 78, 76, 74, 72] });
    await first(`st-bkg-05-first-${row._id}`);
    const batch = await offers('PENDING');
    expect(batch).toHaveLength(5);
    const target = batch[0];
    const postDecline = (body, key) => request(app)
      .post(`/api/v1/employee-scheduling/offers/${target._id}/declines`)
      .set('x-test-actor', target.sitterId)
      .set('origin', 'http://127.0.0.1')
      .set('host', '127.0.0.1')
      .set('x-csrf-token', 'synthetic-csrf')
      .set('idempotency-key', key)
      .send(body);

    const missing = await postDecline({ expectedVersion: 0 }, `st-bkg-05-missing-${target._id}`).expect(422);
    expect(missing.body.error.code).toBe('VALIDATION_FAILED');
    expect(missing.body.error.messageCode).toBe('MSG01');

    const bad = await postDecline({ expectedVersion: 0, reasonCode: 'NOT_A_REASON' }, `st-bkg-05-bad-${target._id}`).expect(422);
    expect(bad.body.error.code).toBe('VALIDATION_FAILED');

    expect((await module.repository.models.EmployeeVisitOffer.findById(target._id).lean()).state).toBe('PENDING');

    const ok = await postDecline(
      { expectedVersion: 0, reasonCode: 'ILLNESS', note: 'Bị sốt nhẹ, không đi được' },
      `st-bkg-05-ok-${target._id}`
    ).expect(200);
    expect(ok.body.data).toMatchObject({
      state: 'DECLINED',
      reasonCode: 'ILLNESS',
      note: 'Bị sốt nhẹ, không đi được',
      messageCode: 'MSG79'
    });

    const savedOffer = await module.repository.models.EmployeeVisitOffer.findById(target._id).lean();
    expect(savedOffer).toMatchObject({
      state: 'DECLINED',
      declineReasonCode: 'ILLNESS',
      declineNote: 'Bị sốt nhẹ, không đi được'
    });
    const audit = await module.repository.models.EmployeeScheduleEvent.findOne({ type: 'OfferDeclined', offerId: String(target._id) }).lean();
    expect(audit?.detail).toMatchObject({ reasonCode: 'ILLNESS', note: 'Bị sốt nhẹ, không đi được' });

    for (const remainingOffer of batch.slice(1)) {
      const sitter = workers.find(worker => worker.userId === remainingOffer.sitterId);
      await dispatch.offers.decline(sitter, String(remainingOffer._id), 0, `st-bkg-05-rest-${remainingOffer._id}`, { reasonCode: 'SCHEDULE_CONFLICT' });
    }
    await rerun();
    const nextBatch = await offers('PENDING');
    expect(nextBatch).toHaveLength(5);
    expect(nextBatch.map(item => item.sitterId)).not.toContain(target.sitterId);
  });
});

async function endBooking(bookingId, at) {
  const session = await connection.startSession();
  try {
    await session.withTransaction(() => finalizeExceptionalBooking({
      connection, col: name => connection.db.collection(name), bookingId, session, at
    }));
  } finally { await session.endSession(); }
}
const rateVisit = (visitId, key) => request(reviewApp).post(`/reviews/visits/${visitId}/ratings`)
  .set('x-test-actor', customer.userId).set('Host', 'localhost').set('Origin', 'http://localhost')
  .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', key).send({ rating: 4 });

test('IT-FE18-UC87-06/07: a booking closed after a cancelled visit is rated for seven days from closure and counted at once in profile and list (GBR-48)', async () => {
  const sitter = await employee(), unfinished = await employee();
  const first = await visit({ start: '2026-11-02T02:00:00Z' });
  const second = { ...first, _id: oid(), sequence: 1, startAt: new Date('2026-11-13T02:00:00Z'), endAt: new Date('2026-11-13T03:00:00Z') };
  await connection.collection('visits').insertOne(second);
  await connection.collection('bookings').updateOne({ _id: first.bookingId },
    { $set: { visitIds: [first._id, second._id], originalVisitCount: 2, careVisitCount: 2 } });
  await connection.collection('visits').updateOne({ _id: first._id }, { $set: { sitterId: new mongoose.Types.ObjectId(sitter.userId),
    state: 'COMPLETED', version: 3, checkInAt: first.startAt, checkOutAt: first.endAt, completedAt: first.endAt } });
  const closedAt = new Date('2026-11-12T02:00:00Z'), deadline = closedAt.getTime() + 7 * 86400000;
  await connection.collection('visits').updateOne({ _id: second._id },
    { $set: { sitterId: new mongoose.Types.ObjectId(unfinished.userId), state: 'CANCELLED', cancelledAt: closedAt } });
  await endBooking(first.bookingId, closedAt);
  const booking = await connection.collection('bookings').findOne({ _id: first.bookingId });
  expect(booking).toMatchObject({ state: 'CLOSED', closedAt });
  expect(booking.completedAt).toBeUndefined();
  const checkout = createBookingCheckoutService({ connection, clock });
  expect((await checkout.read(customer, String(first.bookingId))).ratingDeadlineAt).toEqual(new Date(deadline));
  const name = 'Synthetic UC87 rated sitter';
  await connection.collection('users').updateOne({ _id: new mongoose.Types.ObjectId(sitter.userId) },
    { $set: { displayName: name } });
  await connection.collection('sitterpublicprofiles').insertOne({ userId: new mongoose.Types.ObjectId(sitter.userId),
    state: 'APPROVED', bio: 'Synthetic UC87 profile', areas: ['DISTRICT_HAI_BA_TRUNG'], version: 1 });
  const profileRepository = createMongoSitterProfileRepository({ connection, cursorSecret: 'synthetic-uc87-cursor-secret-0001' });
  const readProfile = () => createSitterProfileService({ repository: profileRepository }).read({
    actor: { ...sitter, expiresAt: Date.now() + 60000 }
  });
  const readList = () => createSitterListService({ repository: profileRepository }).read({
    actor: { ...customer, expiresAt: Date.now() + 60000 }, query: { search: name }
  });
  expect((await readProfile()).data.items).toEqual([expect.objectContaining({ id: sitter.userId, rating: null, reviewCount: 0 })]);
  expect((await readList()).data.items).toEqual([expect.objectContaining({ id: sitter.userId, rating: null, reviewCount: 0 })]);

  reviewNow = deadline + 1;
  const late = await rateVisit(String(first._id), 'closed-booking-too-late').expect(409);
  expect(late.body.error.code).toBe('REVIEW_WINDOW_EXPIRED');
  reviewNow = deadline;
  const cancelled = await rateVisit(String(second._id), 'closed-booking-no-visit').expect(409);
  expect(cancelled.body.error.code).toBe('VISIT_NOT_ELIGIBLE');
  const saved = await rateVisit(String(first._id), 'closed-booking-in-time').expect(201);
  expect(saved.body.data.review.state).toBe('PUBLISHED');
  expect((await checkout.read(customer, String(first.bookingId))).ratedSitterIds).toEqual([sitter.userId]);
  expect((await readProfile()).data.items).toEqual([expect.objectContaining({ id: sitter.userId, rating: 4, reviewCount: 1 })]);
  expect((await readList()).data.items).toEqual([expect.objectContaining({ id: sitter.userId, rating: 4, reviewCount: 1 })]);
  const replay = await rateVisit(String(first._id), 'closed-booking-in-time').expect(201);
  expect(replay.body.data).toEqual(saved.body.data);
  await rateVisit(String(first._id), 'closed-booking-other-key').expect(409);
  expect(await connection.collection('reviews').countDocuments({ bookingId: String(first.bookingId) })).toBe(1);
  const directory = await readDirectedSitterPage(connection.db, serviceId);
  expect(directory.sitters.find(row => row.id === sitter.userId)).toMatchObject({ rating: 4, reviewCount: 1 });
});

test('UC87 accepts Admin Work done, excludes No service and pending closure, and guards concurrent reviews', async () => {
  const visits = () => connection.collection('visits');
  const normal = await employee(), workDone = await employee(), noService = await employee();
  const admin = actor('ADMIN');
  await connection.collection('users').insertOne({ _id: new mongoose.Types.ObjectId(admin.userId), ...admin });
  const first = await visit({ start: '2026-11-10T02:00:00Z' });
  const second = { ...first, _id: oid(), sequence: 1, startAt: new Date('2026-11-11T02:00:00Z'), endAt: new Date('2026-11-11T03:00:00Z') };
  const third = { ...first, _id: oid(), sequence: 2, startAt: new Date('2026-11-12T02:00:00Z'), endAt: new Date('2026-11-12T03:00:00Z') };
  await connection.collection('visits').insertMany([second, third]);
  await connection.collection('bookings').updateOne({ _id: first.bookingId },
    { $set: { visitIds: [first._id, second._id, third._id], originalVisitCount: 3, careVisitCount: 3 } });
  await visits().updateOne({ _id: first._id }, { $set: { state: 'COMPLETED', version: 3,
    sitterId: new mongoose.Types.ObjectId(normal.userId), checkInAt: first.startAt, checkOutAt: first.endAt, completedAt: first.endAt } });
  for (const [row, sitter] of [[second, workDone], [third, noService]]) {
    await visits().updateOne({ _id: row._id }, { $set: { state: 'IN_PROGRESS', version: 3,
      sitterId: new mongoose.Types.ObjectId(sitter.userId), checkInAt: row.startAt } });
  }
  const closedAt = new Date('2026-11-12T06:00:00Z');
  const closure = createVisitClosureService({ repository: module.repository, clock: () => +closedAt });
  await closure.close(staff, String(second._id), { expectedVersion: 3, reason: 'Synthetic missed checkout' }, 'uc87-close-work-done');
  await closure.close(staff, String(third._id), { expectedVersion: 3, reason: 'Synthetic missed checkout' }, 'uc87-close-no-service');
  const checkout = createBookingCheckoutService({ connection, clock: () => reviewNow, reviewsEnabled: true });
  reviewNow = +closedAt;
  expect(await checkout.read(customer, String(first.bookingId))).toMatchObject({ ratingDeadlineAt: null, ratingSitterVisits: [] });
  await rateVisit(String(first._id), 'uc87-pending-normal').expect(409);
  await rateVisit(String(second._id), 'uc87-pending-closed').expect(409);
  await closure.verify(admin, String(second._id), { expectedVersion: 4, reason: 'Synthetic verified service', outcome: 'SERVICE_PERFORMED',
    actualEndedAt: second.endAt.toISOString(), reportsComplete: false, evidenceReference: 'uc87-synthetic-work-proof' }, 'uc87-verify-work-done');
  await closure.verify(admin, String(third._id), { expectedVersion: 4, reason: 'Synthetic no service', outcome: 'NO_SERVICE',
    evidenceReference: 'uc87-synthetic-no-work' }, 'uc87-verify-no-service');
  const loaded = await checkout.read(customer, String(first.bookingId));
  expect(loaded.ratingDeadlineAt).toEqual(new Date(+closedAt + 7 * 86400000));
  expect(loaded.ratingSitterVisits.map(row => row.sitterId).sort()).toEqual([normal.userId, workDone.userId].sort());
  expect(loaded.ratingSitterVisits).toContainEqual(expect.objectContaining({ id: String(second._id), version: 5, sitterId: workDone.userId }));
  expect(JSON.stringify(loaded.ratingSitterVisits)).not.toContain('uc87-synthetic-work-proof');
  await rateVisit(String(third._id), 'uc87-refuse-no-service').expect(409);
  const [a, b] = await Promise.all([rateVisit(String(second._id), 'uc87-work-rate-a'), rateVisit(String(second._id), 'uc87-work-rate-b')]);
  expect([a.status, b.status].sort()).toEqual([201, 409]);
  expect((a.status === 201 ? a : b).body.data.review.state).toBe('PUBLISHED');
  await rateVisit(String(first._id), 'uc87-normal-rate').expect(201);
  expect(await connection.collection('reviews').countDocuments({ bookingId: String(first.bookingId) })).toBe(2);
  const stored = await visits().findOne({ _id: second._id });
  expect(stored.state).toBe('STAFF_CLOSED');
  expect(stored.completedAt).toBeUndefined();
  expect(stored.checkOutAt).toBeUndefined();
  expect((await checkout.read(customer, String(first.bookingId))).ratedSitterIds.sort()).toEqual([normal.userId, workDone.userId].sort());
  await connection.collection('sitterpublicprofiles').insertOne({ userId: new mongoose.Types.ObjectId(workDone.userId), state: 'APPROVED' });
  const directory = await readDirectedSitterPage(connection.db, serviceId);
  expect(directory.sitters.find(row => row.id === workDone.userId)).toMatchObject({ rating: 4, reviewCount: 1 });
});

test('nobody can be rated when every visit of the booking was cancelled', async () => {
  const sitter = await employee(), row = await visit({ start: '2026-11-04T02:00:00Z' });
  const closedAt = new Date('2026-11-03T02:00:00Z');
  await connection.collection('visits').updateOne({ _id: row._id },
    { $set: { sitterId: new mongoose.Types.ObjectId(sitter.userId), state: 'CANCELLED', cancelledAt: closedAt } });
  await endBooking(row.bookingId, closedAt);
  expect((await connection.collection('bookings').findOne({ _id: row.bookingId })).state).toBe('CANCELLED');
  const checkout = createBookingCheckoutService({ connection, clock });
  expect((await checkout.read(customer, String(row.bookingId))).ratingDeadlineAt).toBeNull();
  reviewNow = closedAt.getTime() + 60000;
  const refused = await rateVisit(String(row._id), 'all-cancelled-rating').expect(409);
  expect(refused.body.error.code).toBe('VISIT_NOT_ELIGIBLE');
});

function dayOffDecision(detail, staffNote = '') {
  return { expectedVersion: detail.version, expectedAvailabilityVersion: detail.availabilityVersion,
    expectedImpactVersion: detail.impactVersion, staffNote };
}

test('UC-79 persists a Pet Sitter day-off request, restricts Staff review and reoffers approved visits', async () => {
  const sitter = await employee();
  const row = await visit({ start: '2026-11-04T03:00:00Z' });
  const base = '/api/v1/employee-scheduling/day-off-requests';
  const headers = agent => ({ 'x-test-actor': agent.userId, 'x-csrf-token': 'synthetic-csrf',
    Host: 'localhost', Origin: 'http://localhost' });
  await connection.collection('visits').updateOne({ _id: row._id }, {
    $set: { sitterId: new mongoose.Types.ObjectId(sitter.userId), state: 'ASSIGNED', assignedAt: new Date(clock()) },
    $inc: { version: 1 }
  });
  await connection.collection('bookings').updateOne({ _id: row.bookingId }, { $set: { state: 'ASSIGNED' } });
  const loaded = await request(app).get(base + '/me').set(headers(sitter)).expect(200);
  const expectedVersion = loaded.body.data.expectedVersion;
  const selectedDates = { startDate: '2026-11-04', endDate: '2026-11-04' };
  const preview = await request(app).get(base + '/affected-visits').query(selectedDates).set(headers(sitter)).expect(200);
  expect(preview.body.data).toMatchObject({ visits: [expect.objectContaining({ id: String(row._id) })], withdrawalRequired: false });
  expect(JSON.stringify(preview.body.data)).not.toContain('Synthetic private facility');
  await request(app).post(base).set(headers(customer)).set('Idempotency-Key', 'uc79-customer-key')
    .send({ ...selectedDates, reason: 'Nghỉ việc riêng', expectedVersion }).expect(403);
  await request(app).get(base).set(headers(sitter)).expect(403);
  await request(app).post(base).set(headers(sitter)).set('Idempotency-Key', 'uc79-missing-reason-key')
    .send({ ...selectedDates, expectedVersion }).expect(422);
  const body = { ...selectedDates, reason: 'Nghỉ việc gia đình', expectedVersion };
  const first = await request(app).post(base).set(headers(sitter)).set('Idempotency-Key', 'uc79-day-off-key-01')
    .send(body).expect(200);
  expect(first.body.data).toMatchObject({ request: { state: 'PENDING', reason: body.reason },
    availabilityChanged: false, hasConfirmedVisitConflicts: true });
  const replay = await request(app).post(base).set(headers(sitter)).set('Idempotency-Key', 'uc79-day-off-key-01')
    .send(body).expect(200);
  expect(replay.body.data.request.id).toBe(first.body.data.request.id);
  const keyConflict = await request(app).post(base).set(headers(sitter)).set('Idempotency-Key', 'uc79-day-off-key-01')
    .send({ ...body, reason: 'Lý do khác' }).expect(409);
  expect(keyConflict.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  expect(await connection.collection('notifications').countDocuments({ eventType: 'DayOffRequested',
    recipientId: staff.userId })).toBeGreaterThan(0);
  expect((await module.repository.availability.getMine({ actor: sitter })).dayOffDates ?? []).not.toContain('2026-11-04');

  const staffList = await request(app).get(base).set(headers(staff)).expect(200);
  expect(staffList.body.data.counts.PENDING).toBeGreaterThan(0);
  expect(staffList.body.data.items.some(item => item.id === first.body.data.request.id)).toBe(true);
  const id = first.body.data.request.id;
  const detail = await request(app).get(base + '/' + id).set(headers(staff)).expect(200);
  expect(detail.body.data.visits).toEqual(expect.arrayContaining([expect.objectContaining({ id: String(row._id) })]));
  const namedSitter = await connection.collection('users').findOne({ _id: new mongoose.Types.ObjectId(sitter.userId) });
  expect(detail.body.data.sitterName).toBe(namedSitter?.displayName ?? 'Pet Sitter');
  await request(app).post(base + '/' + id + '/reject').set(headers(staff)).send({ staffNote: '' }).expect(422);
  const decision = dayOffDecision(detail.body.data);
  await request(app).post(base + '/' + id + '/approve').set(headers(staff)).set('Idempotency-Key', 'uc79-review-stale-request')
    .send({ ...decision, expectedVersion: decision.expectedVersion + 1 }).expect(409);
  await request(app).post(base + '/' + id + '/approve').set(headers(staff)).set('Idempotency-Key', 'uc79-review-stale-availability')
    .send({ ...decision, expectedAvailabilityVersion: decision.expectedAvailabilityVersion + 1 }).expect(409);
  await request(app).post(base + '/' + id + '/approve').set(headers(staff)).set('Idempotency-Key', 'uc79-review-stale-impact')
    .send({ ...decision, expectedImpactVersion: '0'.repeat(64) }).expect(409);
  expect((await connection.collection('visits').findOne({ _id: row._id })).state).toBe('ASSIGNED');
  const approved = await request(app).post(base + '/' + id + '/approve').set(headers(staff)).set('Idempotency-Key', 'uc79-review-approve').send(decision);
  expect({ status: approved.status, error: approved.body.error }).toEqual({ status: 200, error: undefined });
  expect(approved.body.data).toMatchObject({ state: 'APPROVED', requeuedVisitCount: 1 });
  const current = await connection.collection('visits').findOne({ _id: row._id });
  expect(current.sitterId).toBeNull();
  expect(current.handoverRequired).toBe(true);
  const availability = await module.repository.availability.getMine({ actor: sitter });
  expect(availability.dayOffDates).toContain('2026-11-04');
  const history = await request(app).get(base + '/me').set(headers(sitter)).expect(200);
  expect(history.body.data.requests[0]).toMatchObject({ state: 'APPROVED', reason: body.reason });
  const approvalReplay = await request(app).post(base + '/' + id + '/approve').set(headers(staff))
    .set('Idempotency-Key', 'uc79-review-approve').send(decision).expect(200);
  expect(approvalReplay.body.data).toEqual(approved.body.data);
  await request(app).post(base + '/' + id + '/approve').set(headers(staff)).set('Idempotency-Key', 'uc79-review-approve')
    .send({ ...decision, staffNote: 'Different payload' }).expect(409);
  await request(app).post(base + '/' + id + '/approve').set(headers(staff)).set('Idempotency-Key', 'uc79-review-new-action')
    .send(decision).expect(409);
  const historyDetail = (await request(app).get(base + '/' + id).set(headers(staff)).expect(200)).body.data;
  expect(historyDetail.visits).toEqual([expect.objectContaining({ id: String(row._id), handoverStatus: 'AWAITING_REPLACEMENT' })]);
  const replacement = await employee();
  await connection.collection('visits').updateOne({ _id: row._id }, {
    $set: { sitterId: new mongoose.Types.ObjectId(replacement.userId), state: 'ASSIGNED', handoverAccepted: false }
  });
  const assignedDetail = (await request(app).get(base + '/' + id).set(headers(staff)).expect(200)).body.data;
  expect(assignedDetail.visits[0]).toMatchObject({ handoverStatus: 'AWAITING_HANDOVER', replacementSitterName: expect.any(String) });
  await connection.collection('visits').updateOne({ _id: row._id }, {
    $set: { handoverAccepted: true, handoverAcceptedBy: new mongoose.Types.ObjectId(replacement.userId), handoverAcceptedAt: new Date(clock()) }
  });
  const confirmedDetail = (await request(app).get(base + '/' + id).set(headers(staff)).expect(200)).body.data;
  expect(confirmedDetail.visits[0]).toMatchObject({ handoverStatus: 'CONFIRMED', handoverAcceptedAt: expect.any(String) });
  expect(confirmedDetail.visits[0].startAt).toBe(historyDetail.visits[0].startAt);
  // Simulate an approval created before visitImpact was introduced.
  await module.repository.models.EmployeeDayOffRequest.updateOne({ _id: id }, { $unset: { visitImpact: 1 } });
  const legacyDetail = (await request(app).get(base + '/' + id).set(headers(staff)).expect(200)).body.data;
  expect(legacyDetail.legacyVisitHistory).toBe(true);
  expect(legacyDetail.visits).toEqual([expect.objectContaining({ id: String(row._id), handoverStatus: 'CONFIRMED' })]);
  const sitterNotices = await connection.collection('notifications').find({
    recipientId: sitter.userId, eventType: 'DayOffApproved' }).toArray();
  expect(sitterNotices.length).toBeGreaterThan(0);
});

test('UC-79 leaves released visits for Staff review when automatic dispatch is disabled', async () => {
  const sitter = await employee(), replacement = await employee();
  const row = await visit({ start: '2026-11-06T03:00:00Z' });
  await connection.collection('visits').updateOne({ _id: row._id }, {
    $set: { sitterId: new mongoose.Types.ObjectId(sitter.userId), state: 'ASSIGNED', assignedAt: new Date(clock()) }
  });
  await connection.collection('bookings').updateOne({ _id: row.bookingId }, { $set: { state: 'ASSIGNED' } });
  const runtime = employeeSchedulingRuntimeModule({
    connection, config: { auth: { enabled: true } }, clock, sessionService,
    env: { EMPLOYEE_SCHEDULING_ENABLED: 'true', EMPLOYEE_DISPATCH_AGENT_ENABLED: 'false' }
  });
  const server = express();
  server.use(express.json(), requestId);
  server.use(runtime.mount, runtime.router);
  server.use(errorHandler(() => {}));
  const base = runtime.mount + '/day-off-requests';
  const headers = actor => ({ 'x-test-actor': actor.userId, 'x-csrf-token': 'synthetic-csrf',
    Host: 'localhost', Origin: 'http://localhost' });
  try {
    const { expectedVersion } = (await request(server).get(base + '/me').set(headers(sitter)).expect(200)).body.data;
    const pending = await request(server).post(base).set(headers(sitter)).set('Idempotency-Key', 'uc79-manual-dispatch')
      .send({ startDate: '2026-11-06', endDate: '2026-11-06', reason: 'Nghỉ việc gia đình', expectedVersion }).expect(200);
    const detail = (await request(server).get(base + '/' + pending.body.data.request.id).set(headers(staff)).expect(200)).body.data;
    await request(server).post(base + '/' + pending.body.data.request.id + '/approve').set(headers(staff))
      .set('Idempotency-Key', 'uc79-manual-approval').send(dayOffDecision(detail)).expect(200);
    expect(await module.repository.models.EmployeeVisitOffer.countDocuments({ visitId: row._id })).toBe(0);
    expect(await connection.collection('visits').findOne({ _id: row._id })).toMatchObject({
      state: 'SCHEDULED', sitterId: null, handoverRequired: true, dispatchReview: { code: 'STAFF_REVIEW_REQUIRED' }
    });
    expect(await connection.collection('notifications').countDocuments({ eventType: 'DispatchReviewRequired',
      recipientId: staff.userId, 'metadata.visitId': String(row._id) })).toBe(1);
  } finally {
    await retire(sitter, replacement);
  }
});

test('UC-79 rejects requests with visits inside 12 hours, then preserves visits when Staff reject a different request', async () => {
  const sitter = await employee();
  const row = await visit({ start: '2026-10-30T11:00:00Z' });
  await connection.collection('visits').updateOne({ _id: row._id },
    { $set: { sitterId: new mongoose.Types.ObjectId(sitter.userId), state: 'ASSIGNED' } });
  const base = '/api/v1/employee-scheduling/day-off-requests';
  const headers = who => ({ 'x-test-actor': who.userId, 'x-csrf-token': 'synthetic-csrf',
    Host: 'localhost', Origin: 'http://localhost' });
  const loaded = await request(app).get(base + '/me').set(headers(sitter)).expect(200);
  const expectedVersion = loaded.body.data.expectedVersion;
  const preview = await request(app).get(base + '/affected-visits').set(headers(sitter))
    .query({ startDate: '2026-10-30', endDate: '2026-10-30' }).expect(200);
  expect(preview.body.data.withdrawalRequired).toBe(true);
  const rejected = await request(app).post(base).set(headers(sitter)).set('Idempotency-Key', 'uc79-12-hour-rejection')
    .send({ startDate: '2026-10-30', endDate: '2026-10-30', reason: 'Nghỉ khẩn', expectedVersion }).expect(409);
  expect(rejected.body.error.code).toBe('WITHDRAWAL_REQUIRED');
  const pending = await request(app).post(base).set(headers(sitter)).set('Idempotency-Key', 'uc79-staff-reject')
    .send({ startDate: '2026-11-10', endDate: '2026-11-10', reason: 'Nghỉ cuối tuần', expectedVersion }).expect(200);
  const id = pending.body.data.request.id;
  const detail = (await request(app).get(base + '/' + id).set(headers(staff)).expect(200)).body.data;
  const result = await request(app).post(base + '/' + id + '/reject').set(headers(staff))
    .set('Idempotency-Key', 'uc79-review-reject').send(dayOffDecision(detail, 'Cần bổ sung người trực ca này')).expect(200);
  expect(result.body.data).toMatchObject({ state: 'REJECTED', staffNote: 'Cần bổ sung người trực ca này' });
  expect((await connection.collection('visits').findOne({ _id: row._id })).sitterId).toEqual(new mongoose.Types.ObjectId(sitter.userId));
  const calendar = await module.repository.availability.getMine({ actor: sitter });
  expect(calendar.dayOffDates ?? []).not.toContain('2026-11-10');
  const mine = await request(app).get(base + '/me').set(headers(sitter)).expect(200);
  expect(mine.body.data.requests.find(item => item.id === id)).toMatchObject({ state: 'REJECTED', staffNote: 'Cần bổ sung người trực ca này' });
});

test('UC-79 previews all spa pets, Staff sees affected appointments and approves without changing paid or unpaid spa', async () => {
  const sitter = await employee(), other = await employee();
  const base = '/api/v1/employee-scheduling/day-off-requests';
  const headers = who => ({ 'x-test-actor': who.userId, 'x-csrf-token': 'synthetic-csrf',
    Host: 'localhost', Origin: 'http://localhost' });
  const appointment = new mongoose.Types.ObjectId(), patient = new mongoose.Types.ObjectId();
  const extra = new mongoose.Types.ObjectId(), originalDate = '2026-11-11';
  await connection.collection('groomingappointments').insertOne({
    _id: appointment, customerId: new mongoose.Types.ObjectId(customer.userId), code: 'GR-999999',
    status: 'BOOKED', version: 0, createdChannel: 'COUNTER', counterPaymentState: 'PAID',
    prepaid: { amountVnd: 180000 }, pricing: { totalVnd: 180000 },
    slot: { startAt: new Date('2026-11-11T03:00:00Z'), endAt: new Date('2026-11-11T04:00:00Z') },
    pets: [
      { _id: patient, reservedSitterId: new mongoose.Types.ObjectId(sitter.userId), status: 'BOOKED',
        finalPriceVnd: 100000, durationMinutes: 60, services: [{ serviceId }],
        petSnapshot: { name: 'Gấu', species: 'DOG', traits: [], weightKg: 4 } },
      { _id: extra, reservedSitterId: new mongoose.Types.ObjectId(other.userId), status: 'BOOKED',
        finalPriceVnd: 80000, durationMinutes: 60, services: [{ serviceId }],
        petSnapshot: { name: 'Mèo', species: 'CAT', traits: [], weightKg: 4 } }
    ] });
  const chosen = { startDate: originalDate, endDate: originalDate };
  const preview = await request(app).get(base + '/affected-visits').query(chosen).set(headers(sitter)).expect(200);
  expect(preview.body.data.withdrawalRequired).toBe(false);
  expect(preview.body.data.grooming).toEqual([
    expect.objectContaining({ id: String(appointment), code: 'GR-999999', pets: [
      expect.objectContaining({ name: 'Gấu' })] })
  ]);
  expect(JSON.stringify(preview.body.data)).not.toMatch(/amountVnd|customerId|prepaid/);
  const expectedVersion = (await request(app).get(base + '/me').set(headers(sitter)).expect(200)).body.data.expectedVersion;
  const sent = await request(app).post(base).set(headers(sitter)).set('Idempotency-Key', 'uc79-spa-paid-at-counter')
    .send({ ...chosen, reason: 'Nghỉ cá nhân', expectedVersion }).expect(200);
  expect(sent.body.data).toMatchObject({ request: { state: 'PENDING' }, grooming: { count: 1 } });
  const id = sent.body.data.request.id;
  const staffPreview = await request(app).get(base + '/' + id).set(headers(staff)).expect(200);
  expect(staffPreview.body.data.grooming[0].affectedPets).toEqual([
    expect.objectContaining({ name: 'Gấu' })]);
  expect(staffPreview.body.data.withdrawalRequired).toBe(false);
  const approved = await request(app).post(base + '/' + id + '/approve').set(headers(staff))
    .set('Idempotency-Key', 'uc79-review-spa-paid').send(dayOffDecision(staffPreview.body.data)).expect(200);
  expect(approved.body.data.state).toBe('APPROVED');
  const after = await connection.collection('groomingappointments').findOne({ _id: appointment });
  expect(after.status).toBe('BOOKED');
  expect(after.version).toBe(0);
  expect(after.pets[0].reservedSitterId).toEqual(new mongoose.Types.ObjectId(sitter.userId));
  expect(after.pets[1].reservedSitterId).toEqual(new mongoose.Types.ObjectId(other.userId));
  expect(after.prepaid.amountVnd).toBe(180000);
  expect(await connection.collection('refunds').countDocuments({ appointmentId: appointment })).toBe(0);
  const afterApproval = await request(app).get(base + '/' + id).set(headers(staff)).expect(200);
  expect(afterApproval.body.data.grooming[0].affectedPets[0].name).toBe('Gấu');
});

test('UC-79 blocks spa <12h at submission, allows exact 12h, and blocks checked-in spa at both submission and approval', async () => {
  const sitter = await employee();
  const base = '/api/v1/employee-scheduling/day-off-requests';
  const headers = who => ({ 'x-test-actor': who.userId, 'x-csrf-token': 'synthetic-csrf',
    Host: 'localhost', Origin: 'http://localhost' });
  const appointment = new mongoose.Types.ObjectId(), start = new Date(clock() + 719 * 60000);
  await connection.collection('groomingappointments').insertOne({ _id: appointment, code: 'GR-999998',
    status: 'BOOKED', version: 0, slot: { startAt: start, endAt: new Date(+start + 3600000) },
    pets: [{ _id: new mongoose.Types.ObjectId(), reservedSitterId: new mongoose.Types.ObjectId(sitter.userId),
      status: 'BOOKED', durationMinutes: 60, petSnapshot: { name: 'Bông', species: 'DOG' } }] });
  const dates = { startDate: '2026-10-30', endDate: '2026-10-30' };
  const expectedVersion = (await request(app).get(base + '/me').set(headers(sitter)).expect(200)).body.data.expectedVersion;
  const preview = await request(app).get(base + '/affected-visits').set(headers(sitter)).query(dates).expect(200);
  expect(preview.body.data.withdrawalRequired).toBe(true);
  const blocked = await request(app).post(base).set(headers(sitter)).set('Idempotency-Key', 'uc79-spa-719')
    .send({ ...dates, reason: 'Nghỉ khẩn cấp', expectedVersion }).expect(409);
  expect(blocked.body.error.code).toBe('WITHDRAWAL_REQUIRED');
  const exactly = new Date(clock() + 720 * 60000);
  await connection.collection('groomingappointments').updateOne({ _id: appointment }, {
    $set: { 'slot.startAt': exactly, 'slot.endAt': new Date(+exactly + 3600000) } });
  const pending = await request(app).post(base).set(headers(sitter)).set('Idempotency-Key', 'uc79-spa-exactly-720')
    .send({ ...dates, reason: 'Nghỉ đã đăng ký', expectedVersion }).expect(200);
  expect(pending.body.data.request.state).toBe('PENDING');
  await connection.collection('groomingappointments').updateOne({ _id: appointment }, {
    $set: { status: 'CHECKED_IN', 'pets.0.status': 'CHECKED_IN' } });
  const detail = await request(app).get(base + '/' + pending.body.data.request.id).set(headers(staff)).expect(200);
  expect(detail.body.data.withdrawalRequired).toBe(true);
  const refused = await request(app).post(base + '/' + pending.body.data.request.id + '/approve')
    .set(headers(staff)).set('Idempotency-Key', 'uc79-review-spa-checked').send(dayOffDecision(detail.body.data)).expect(409);
  expect(refused.body.error.code).toBe('WITHDRAWAL_REQUIRED');
  expect((await request(app).get(base + '/me').set(headers(sitter)).expect(200)).body.data.requests[0].state).toBe('PENDING');
  const anotherSitter = await employee(), another = new mongoose.Types.ObjectId();
  await connection.collection('groomingappointments').insertOne({ _id: another, code: 'GR-999997',
    status: 'CHECKED_IN', slot: { startAt: new Date('2026-11-13T03:00:00Z'),
      endAt: new Date('2026-11-13T04:00:00Z') },
    pets: [{ reservedSitterId: new mongoose.Types.ObjectId(anotherSitter.userId), status: 'CHECKED_IN',
      petSnapshot: { name: 'Tôm', species: 'DOG' } }] });
  const anotherVersion = (await request(app).get(base + '/me').set(headers(anotherSitter)).expect(200)).body.data.expectedVersion;
  const invalid = await request(app).post(base).set(headers(anotherSitter)).set('Idempotency-Key', 'uc79-spa-already-checked')
    .send({ startDate: '2026-11-13', endDate: '2026-11-13',
      reason: 'Nghỉ phép', expectedVersion: anotherVersion }).expect(409);
  expect(invalid.body.error.code).toBe('WITHDRAWAL_REQUIRED');
});

test('UC-79 Staff approval rejects a newly added near-term spa, then can approve after Staff resolves it', async () => {
  const sitter = await employee();
  const base = '/api/v1/employee-scheduling/day-off-requests';
  const headers = who => ({ 'x-test-actor': who.userId, 'x-csrf-token': 'synthetic-csrf',
    Host: 'localhost', Origin: 'http://localhost' });
  const dates = { startDate: '2026-10-30', endDate: '2026-10-30' };
  const expectedVersion = (await request(app).get(base + '/me').set(headers(sitter)).expect(200)).body.data.expectedVersion;
  const pending = await request(app).post(base).set(headers(sitter)).set('Idempotency-Key', 'uc79-staff-race-spa')
    .send({ ...dates, reason: 'Nghỉ phép đã đăng ký', expectedVersion }).expect(200);
  const id = pending.body.data.request.id;
  const appointment = new mongoose.Types.ObjectId(), start = new Date(clock() + 3600000);
  await connection.collection('groomingappointments').insertOne({ _id: appointment, code: 'GR-999996',
    status: 'BOOKED', slot: { startAt: start, endAt: new Date(+start + 3600000) },
    pets: [{ reservedSitterId: new mongoose.Types.ObjectId(sitter.userId), status: 'BOOKED',
      petSnapshot: { name: 'Bi', species: 'CAT' } }] });
  const staffPreview = await request(app).get(base + '/' + id).set(headers(staff)).expect(200);
  expect(staffPreview.body.data.grooming[0].code).toBe('GR-999996');
  expect(staffPreview.body.data.withdrawalRequired).toBe(true);
  const conflict = await request(app).post(base + '/' + id + '/approve').set(headers(staff))
    .set('Idempotency-Key', 'uc79-review-spa-race').send(dayOffDecision(staffPreview.body.data)).expect(409);
  expect(conflict.body.error.code).toBe('WITHDRAWAL_REQUIRED');
  expect((await module.repository.availability.getMine({ actor: sitter })).dayOffDates ?? []).not.toContain('2026-10-30');
  await connection.collection('groomingappointments').updateOne({ _id: appointment }, {
    $set: { status: 'CANCELLED', 'pets.0.status': 'CANCELLED_NO_CHARGE' } });
  const updated = (await request(app).get(base + '/' + id).set(headers(staff)).expect(200)).body.data;
  const approved = await request(app).post(base + '/' + id + '/approve').set(headers(staff))
    .set('Idempotency-Key', 'uc79-review-spa-race-resolved').send(dayOffDecision(updated)).expect(200);
  expect(approved.body.data.state).toBe('APPROVED');
});

test('UC-79 only the owner can withdraw a pending request; same key replays and no schedule or visit changes', async () => {
  const sitter = await employee(), other = await employee();
  const row = await visit({ start: '2026-11-15T03:00:00Z' });
  const sitterOid = new mongoose.Types.ObjectId(sitter.userId);
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { sitterId: sitterOid, state: 'ASSIGNED' } });
  const base = '/api/v1/employee-scheduling/day-off-requests';
  const headers = actor => ({ 'x-test-actor': actor.userId, 'x-csrf-token': 'synthetic-csrf', Host: 'localhost', Origin: 'http://localhost' });
  const expectedVersion = (await request(app).get(base + '/me').set(headers(sitter)).expect(200)).body.data.expectedVersion;
  const pending = (await request(app).post(base).set(headers(sitter)).set('Idempotency-Key', 'uc79-withdraw-create')
    .send({ startDate: '2026-11-15', endDate: '2026-11-15', reason: 'Việc cá nhân', expectedVersion }).expect(200)).body.data.request;
  const url = base + '/' + pending.id + '/withdraw';
  const send = (actor, key, version) => request(app).post(url).set(headers(actor)).set('Idempotency-Key', key).send({ expectedVersion: version });
  await send(staff, 'uc79-withdraw-staff', 0).expect(403);
  await send(other, 'uc79-withdraw-other', 0).expect(404);
  await send(sitter, 'uc79-withdraw-stale', 1).expect(409);
  const first = await send(sitter, 'uc79-withdraw-owner', 0).expect(200);
  expect(first.body.data).toMatchObject({ state: 'WITHDRAWN', version: 1 });
  const replay = await send(sitter, 'uc79-withdraw-owner', 0).expect(200);
  expect(replay.body.data).toEqual(first.body.data);
  await send(sitter, 'uc79-withdraw-owner', 1).expect(409);
  await send(sitter, 'uc79-withdraw-new-key', 0).expect(409);
  expect((await connection.collection('visits').findOne({ _id: row._id })).sitterId).toEqual(sitterOid);
  const mine = (await request(app).get(base + '/me').set(headers(sitter)).expect(200)).body.data;
  expect(mine.expectedVersion).toBe(expectedVersion);
  expect(mine.requests.find(item => item.id === pending.id).state).toBe('WITHDRAWN');
  const detail = (await request(app).get(base + '/' + pending.id).set(headers(staff)).expect(200)).body.data;
  await request(app).post(base + '/' + pending.id + '/approve').set(headers(staff))
    .set('Idempotency-Key', 'uc79-withdraw-approve').send(dayOffDecision(detail)).expect(409);
});

test('UC-79 concurrent approval and owner withdrawal commit only one decision', async () => {
  const sitter = await employee();
  const row = await visit({ start: '2026-11-16T03:00:00Z' });
  const sitterOid = new mongoose.Types.ObjectId(sitter.userId);
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { sitterId: sitterOid, state: 'ASSIGNED' } });
  await connection.collection('bookings').updateOne({ _id: row.bookingId }, { $set: { state: 'ASSIGNED' } });
  const base = '/api/v1/employee-scheduling/day-off-requests';
  const headers = actor => ({ 'x-test-actor': actor.userId, 'x-csrf-token': 'synthetic-csrf', Host: 'localhost', Origin: 'http://localhost' });
  const expectedVersion = (await request(app).get(base + '/me').set(headers(sitter)).expect(200)).body.data.expectedVersion;
  const pending = (await request(app).post(base).set(headers(sitter)).set('Idempotency-Key', 'uc79-race-create')
    .send({ startDate: '2026-11-16', endDate: '2026-11-16', reason: 'Việc cá nhân', expectedVersion }).expect(200)).body.data.request;
  const detail = (await request(app).get(base + '/' + pending.id).set(headers(staff)).expect(200)).body.data;
  const [approval, withdrawal] = await Promise.all([
    request(app).post(base + '/' + pending.id + '/approve').set(headers(staff)).set('Idempotency-Key', 'uc79-race-approve').send(dayOffDecision(detail)),
    request(app).post(base + '/' + pending.id + '/withdraw').set(headers(sitter)).set('Idempotency-Key', 'uc79-race-withdraw').send({ expectedVersion: detail.version })
  ]);
  expect([approval.status, withdrawal.status].sort()).toEqual([200, 409]);
  const mine = (await request(app).get(base + '/me').set(headers(sitter)).expect(200)).body.data;
  const saved = mine.requests.find(item => item.id === pending.id);
  const current = await connection.collection('visits').findOne({ _id: row._id });
  const availability = await module.repository.availability.getMine({ actor: sitter });
  expect(saved.version).toBe(1);
  if (approval.status === 200) {
    expect(saved.state).toBe('APPROVED');
    expect(current.sitterId).toBeNull();
    expect(availability.dayOffDates).toContain('2026-11-16');
    expect(mine.expectedVersion).toBe(expectedVersion + 1);
  } else {
    expect(saved.state).toBe('WITHDRAWN');
    expect(current.sitterId).toEqual(sitterOid);
    expect(availability.dayOffDates ?? []).not.toContain('2026-11-16');
    expect(mine.expectedVersion).toBe(expectedVersion);
  }
});

test.each([
  ['FULL_TIME', 2400, [8, 8, 8, 8, 8]],
  ['PART_TIME', 1200, [8, 8, 4]],
  ['PART_TIME', 1320, [8, 8, 6]]
])('UC-29 enforces daily and contract caps for %s (%i minutes)', async (employmentType, weeklyMinutes, days) => {
  const sitter = await employee({ configure: false });
  await payroll.EmploymentContract.updateOne({ employeeId: sitter.userId }, { $set: { employmentType, weeklyMinutes } });
  const planned = days.map((hours, index) => ({ weekday: index + 1, startLocalTime: '08:00',
    endLocalTime: `${String(8 + hours).padStart(2, '0')}:00` }));
  if (employmentType === 'FULL_TIME') {
    const groomingId = oid();
    await connection.collection('services').insertOne({ _id: groomingId, code: `synthetic-spa-${groomingId}`,
      presentation: { locations: ['FACILITY'], category: 'Vệ sinh' } });
    await connection.collection('aisitterprofiles').updateOne({ userId: new mongoose.Types.ObjectId(sitter.userId) },
      { $addToSet: { serviceIds: groomingId } });
    planned[1].workLocation = 'SHOP';
  }
  const save = (workingWindows, expectedVersion, idempotencyKey) => module.repository.availability.updateMine({
    actor: sitter, command: { zone: 'Asia/Ho_Chi_Minh', effectiveFrom: '2026-10-30', workingWindows, expectedVersion, idempotencyKey }
  });
  await expect(save(planned, 0, 'hours-caps-exact')).resolves.toMatchObject({ expectedVersion: 1, workingWindows: planned });
  await expect(module.repository.availability.getMine({ actor: sitter }))
    .resolves.toMatchObject({ registrationContract: { employmentType, weeklyMinutes } });
  const longDay = [{ weekday: 1, startLocalTime: '08:00', endLocalTime: '16:30' }];
  await expect(save(longDay, 1, 'hours-caps-day')).rejects.toMatchObject({
    code: 'WORKING_HOURS_LIMIT_EXCEEDED', details: { fields: { daily: [{ weekday: 1, minutes: 510 }] } }
  });
  const longWeek = [...planned, { weekday: days.length + 1, startLocalTime: '08:00', endLocalTime: '09:00' }];
  await expect(save(longWeek, 1, 'hours-caps-week')).rejects.toMatchObject({
    code: 'WORKING_HOURS_LIMIT_EXCEEDED', details: { fields: { weekly: { minutes: weeklyMinutes + 60, limitMinutes: weeklyMinutes } } }
  });
  await expect(save([...planned, { weekday: 1, startLocalTime: '09:00', endLocalTime: '10:00' }], 1, 'hours-caps-overlap'))
    .rejects.toMatchObject({ code: 'AVAILABILITY_WINDOW_OVERLAP' });
  expect(await module.repository.availability.getMine({ actor: sitter })).toMatchObject({ expectedVersion: 1, workingWindows: planned });
});

test('UC-29 preserves legacy windows and counts an overnight window on both calendar days', async () => {
  const sitter = await employee();
  const before = await module.repository.availability.getMine({ actor: sitter });
  const workingWindows = [
    { weekday: 7, startLocalTime: '22:00', endLocalTime: '02:00' },
    { weekday: 1, startLocalTime: '08:00', endLocalTime: '14:30' }
  ];
  await expect(module.repository.availability.updateMine({ actor: sitter, command: {
    zone: before.zone, effectiveFrom: '2026-10-30', workingWindows, expectedVersion: before.expectedVersion, idempotencyKey: 'hours-overnight-limit'
  }})).rejects.toMatchObject({ code: 'WORKING_HOURS_LIMIT_EXCEEDED', details: { fields: { daily: [{ weekday: 1, minutes: 510 }] } } });
  expect(await module.repository.availability.getMine({ actor: sitter })).toEqual(before);
});

test('UC-29 atomically saves hours and areas, replays the same command and rolls back rejected changes', async () => {
  const sitter = await employee();
  const before = await module.repository.availability.getMine({ actor: sitter });
  const command = { zone: before.zone, effectiveFrom: '2026-10-30',
    workingWindows: contractHoursFixture, areas: ['DISTRICT_THANH_XUAN'],
    expectedVersion: before.expectedVersion, idempotencyKey: 'uc29-combined-save' };
  const save = input => module.repository.availability.updateMine({ actor: sitter, command: input });
  const saved = await save(command);
  expect(saved).toMatchObject({ expectedVersion: before.expectedVersion + 1, areas: command.areas, workingWindows: command.workingWindows });
  expect(await save(command)).toEqual(saved);
  await expect(save({ ...command, areas: [] })).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  await expect(save({ ...command, expectedVersion: saved.expectedVersion, areas: ['DISTRICT_UNKNOWN'],
    workingWindows: [], idempotencyKey: 'uc29-invalid-combined' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  const retained = await module.repository.availability.getMine({ actor: sitter });
  expect(retained).toMatchObject(saved);
  const row = await visit({ areaCode: 'DISTRICT_THANH_XUAN' });
  await connection.collection('visits').updateOne({ _id: row._id }, { $set: { sitterId: new mongoose.Types.ObjectId(sitter.userId), state: 'ASSIGNED' } });
  await expect(save({ ...command, expectedVersion: saved.expectedVersion, areas: [],
    idempotencyKey: 'uc29-accepted-area-conflict' })).rejects.toMatchObject({ code: 'CONFIRMED_VISIT_CONFLICT' });
  expect(await module.repository.availability.getMine({ actor: sitter })).toEqual(retained);
});

test('UC-36 assigned-summary returns customerDisplayName and serviceAreaLabel only for ASSIGNED/IN_PROGRESS without contact fields', async () => {
  const namedCustomer = actor('CUSTOMER');
  const customerOid = new mongoose.Types.ObjectId(namedCustomer.userId);
  await connection.collection('users').insertOne({
    _id: customerOid,
    ...namedCustomer,
    displayName: 'Nguyễn Minh Anh',
    email: 'hidden-customer@example.com',
    phone: '0901234567',
    emergencyContact: { name: 'Người thân', phone: '0909999999', relationship: 'Anh' }
  });
  const sitter = await employee();
  const row = await visit({ areaCode: 'DISTRICT_CAU_GIAY' });
  await connection.collection('serviceareas').updateOne(
    { _id: 'DISTRICT_CAU_GIAY' },
    { $setOnInsert: { level: 'DISTRICT', label: 'Quận Cầu Giấy', enabled: true } },
    { upsert: true }
  );
  try {
    await connection.collection('visits').updateOne(
      { _id: row._id },
      { $set: { customerId: customerOid, sitterId: new mongoose.Types.ObjectId(sitter.userId), state: 'ASSIGNED' } }
    );
    await connection.collection('bookings').updateOne(
      { _id: row.bookingId },
      { $set: { customerId: customerOid, state: 'ASSIGNED' } }
    );

    const finance = createBookingFinanceSourceService({ connection, clock: () => new Date(clock()) });

    const assigned = await finance.readAssignedVisitSummary(sitter, String(row._id));
    expect(assigned).toMatchObject({
      visitId: String(row._id),
      state: 'ASSIGNED',
      customerDisplayName: 'Nguyễn Minh Anh',
      serviceAreaLabel: 'Quận Cầu Giấy',
      serviceAddress: 'Synthetic private facility'
    });
    const serialized = JSON.stringify(assigned);
    expect(serialized).not.toContain('0901234567');
    expect(serialized).not.toContain('0909999999');
    expect(serialized).not.toContain('hidden-customer@example.com');
    expect(assigned).not.toHaveProperty('phone');
    expect(assigned).not.toHaveProperty('email');
    expect(assigned).not.toHaveProperty('emergencyContact');

    await connection.collection('visits').updateOne({ _id: row._id }, { $set: { state: 'IN_PROGRESS', checkInAt: new Date(clock()) } });
    const inProgress = await finance.readAssignedVisitSummary(sitter, String(row._id));
    expect(inProgress).toMatchObject({
      state: 'IN_PROGRESS',
      customerDisplayName: 'Nguyễn Minh Anh',
      serviceAreaLabel: 'Quận Cầu Giấy',
      serviceAddress: 'Synthetic private facility'
    });

    await connection.collection('visits').updateOne({ _id: row._id }, { $set: { state: 'COMPLETED', checkOutAt: new Date(clock()) } });
    const completed = await finance.readAssignedVisitSummary(sitter, String(row._id));
    expect(completed).toMatchObject({
      state: 'COMPLETED',
      customerDisplayName: null,
      serviceAreaLabel: null,
      serviceAddress: null
    });

    await connection.collection('visits').updateOne({ _id: row._id }, { $set: { state: 'CANCELLED' } });
    const cancelled = await finance.readAssignedVisitSummary(sitter, String(row._id));
    expect(cancelled).toMatchObject({
      state: 'CANCELLED',
      customerDisplayName: null,
      serviceAreaLabel: null,
      serviceAddress: null
    });
  } finally {
    await connection.collection('serviceareas').deleteOne({ _id: 'DISTRICT_CAU_GIAY' });
    await connection.collection('users').deleteOne({ _id: customerOid });
    await connection.collection('visits').deleteOne({ _id: row._id });
    await connection.collection('bookings').deleteOne({ _id: row.bookingId });
    await connection.collection('pets').deleteMany({ _id: { $in: row.petIds } });
  }
});

test('daily origins preserve distant starts while replacing and adding within the Vietnam calendar window', async () => {
  const owner = await employee(), url = '/api/v1/employee-scheduling/day-origins';
  const profiles = connection.collection('aisitterprofiles'), query = { userId: new mongoose.Types.ObjectId(owner.userId) };
  const distant = Array.from({ length: 10 }, (_, i) => {
    const localDate = `2026-12-${String(i + 1).padStart(2, '0')}`;
    return { localDate, point: { type: 'Point', coordinates: [105, 21] }, availableFrom: new Date(`${localDate}T01:00Z`), availableUntil: new Date(`${localDate}T10:00Z`) };
  });
  await profiles.updateOne(query, { $push: { starts: { $each: distant } } });
  const read = async () => (await request(app).get(url).set('x-test-actor', owner.userId).expect(200)).body.data;
  const data = await read();
  expect(data).toMatchObject({ minDate: '2026-10-30', maxDate: '2026-11-29' });
  expect(data.items).toHaveLength(30);
  const save = (localDate, expectedVersion) => request(app).put(url).set('host', '127.0.0.1').set('origin', 'http://127.0.0.1').set('x-test-actor', owner.userId)
    .set('X-CSRF-Token', 'synthetic-csrf').set('Idempotency-Key', `daily-${localDate}`).send({ expectedVersion, localDate, coordinates: [105.83, 21.01],
      availableFrom: `${localDate}T01:00:00Z`, availableUntil: `${localDate}T11:00:00Z` });
  await save('2026-11-02', data.version).expect(200);
  await save('2026-11-29', data.version + 1).expect(200);
  await save('2026-11-30', data.version + 2).expect(422);
  const after = await read();
  expect(after.items).toHaveLength(31);
  expect(after.items.at(-1).localDate).toBe(after.maxDate);
  expect(after.items.find(item => item.localDate === '2026-11-02').coordinates).toEqual([105.83, 21.01]);
  expect((await profiles.findOne(query)).starts.filter(item => item.localDate > after.maxDate)).toEqual(distant);
});

test('assigned-summary limits the address phone to the assigned sitter and the check-in through visit window', async () => {
  const sitter = await employee();
  const row = await visit();
  const addressId = oid();
  const visits = connection.collection('visits');
  const addresses = connection.collection('customeraddresses');
  await addresses.insertOne({ _id: addressId, ownerId: row.customerId, state: 'ACTIVE',
    location: row.snapshots.serviceAddress, contactName: 'Trần Mai', contactPhone: '+84900000001', privateAccessNotes: 'secret' });
  const change = fields => visits.updateOne({ _id: row._id }, { $set: fields });
  await change({ addressId, location: 'OUTDOOR', state: 'ASSIGNED', sitterId: new mongoose.Types.ObjectId(sitter.userId) });
  await connection.collection('bookings').updateOne({ _id: row.bookingId }, { $set: { state: 'ASSIGNED' } });
  let at = +row.startAt - 1800001;
  const service = createBookingFinanceSourceService({ connection, clock: () => at });
  const read = (user = sitter) => service.readAssignedVisitSummary(user, String(row._id));
  const hidden = () => expect(read()).resolves.not.toHaveProperty('addressContact');
  await hidden();
  at++;
  const contact = { name: 'Trần Mai', phone: '+84900000001' };
  expect((await read()).addressContact).toEqual(contact);
  await expect(read(actor('PET_SITTER'))).rejects.toMatchObject({ status: 404 });
  await expect(read(customer)).rejects.toMatchObject({ status: 403 });
  await change({ handoverRequired: true });
  await hidden();
  await change({ handoverAccepted: true, location: 'HOME', state: 'IN_PROGRESS', checkInAt: row.startAt });
  at = +row.endAt;
  expect((await read()).addressContact).toEqual(contact);
  at++;
  await hidden();
  at = +row.startAt;
  for (const fields of [{ state: 'ARCHIVED' }, { state: 'ACTIVE', location: 'Changed' },
    { location: row.snapshots.serviceAddress, contactPhone: '' }, { contactPhone: contact.phone, ownerId: oid() }]) {
    await addresses.updateOne({ _id: addressId }, { $set: fields });
    await hidden();
  }
  await addresses.updateOne({ _id: addressId }, { $set: { ownerId: row.customerId } });
  await change({ state: 'COMPLETED', checkOutAt: row.startAt });
  await hidden();
});
