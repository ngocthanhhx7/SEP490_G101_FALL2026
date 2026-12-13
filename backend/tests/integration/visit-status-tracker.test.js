import { afterAll, beforeAll, expect, test } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import sharp from 'sharp';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import request from 'supertest';
import { customerReadRuntime } from '../../src/routes/customer-read-runtime.js';
import { errorHandler, notFound, requestId } from '../../src/middlewares/http.js';
import { avatarModel } from '../../src/models/avatar.model.js';
import { financeSourceModels } from '../../src/models/finance-source.model.js';
import { createAvatarService } from '../../src/services/avatar.service.js';

const oid = () => new mongoose.Types.ObjectId();
const booking = oid(), owner = oid(), outsider = oid(), sitter = oid(), service = oid();
const active = oid(), scheduled = oid(), complete = oid(), cancelled = oid(), superseded = oid(), arrived = oid();
const at = hhmm => new Date('2026-11-04T' + hhmm + ':00+07:00');
const clock = () => +at('08:12');
let replica, connection, app;
const col = name => connection.db.collection(name);
const path = (visit = active, bookingId = booking) => '/api/v1/bookings/' + bookingId + '/visits/' + visit + '/tracker';
const read = (visit, actor = 'owner') => request(app).get(path(visit)).set('x-test-actor', actor);

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_visit_tracker' }).asPromise();
  const config = { auth: { enabled: true, tokenSecret: 'synthetic-visit-tracker-session-key' } };
  const sessionService = { verifyCsrf: async () => false, authenticate: async req => {
    const actor = req.get('x-test-actor');
    if (!actor) return null;
    return { userId: String(actor === 'owner' ? owner : outsider), roles: [actor === 'staff' ? 'STAFF' : 'CUSTOMER'],
      state: 'ACTIVE', expiresAt: clock() + 60000 };
  } };
  app = express();
  app.use(requestId);
  app.use('/api/v1', customerReadRuntime({ config, connection, sessionService, clock,
    env: { BOOKING_CHECKOUT_ENABLED: 'true', EMPLOYEE_SCHEDULING_ENABLED: 'true', VISIT_TRAVEL_ENABLED: 'true', FINANCE_SOURCES_ENABLED: 'true' } }).router);
  app.use(notFound, errorHandler(() => {}));
  const ids = [scheduled, complete, active, cancelled, arrived];
  await col('bookings').insertOne({ _id: booking, customerId: owner, bookingCode: 'BK-0042',
    state: 'IN_PROGRESS', visitIds: ids });
  const base = { bookingId: booking, customerId: owner, serviceId: service, sitterId: sitter,
    startAt: at('07:00'), endAt: at('07:30'), version: 5,
    snapshots: { serviceName: 'Dắt chó đi dạo', serviceAddress: '12 Nguyễn Trãi', careMinutes: 30,
      pets: [{ name: 'Milo' }], point: { coordinates: [105, 21] }, care: { privateAccessNotes: 'SECRET_FIXTURE' } } };
  const execution = { assignedAt: at('06:30'), checkInAt: at('06:58'), checklist: [{ itemId: 'walk', status: 'DONE' }] };
  await col('visits').insertMany([
    { ...base, _id: active, state: 'IN_PROGRESS', ...execution, sequence: 2 },
    { ...base, _id: scheduled, state: 'SCHEDULED', sitterId: null, sequence: 0 },
    { ...base, _id: complete, state: 'COMPLETED', ...execution, checkOutAt: at('07:31'), sequence: 1 },
    { ...base, _id: cancelled, state: 'CANCELLED', sequence: 3 },
    { ...base, _id: arrived, state: 'IN_PROGRESS', assignedAt: at('06:30'), checkInAt: at('06:58'), checklist: [], sequence: 4 },
    { ...base, _id: superseded, state: 'SUPERSEDED' }
  ]);
  await col('bookings').updateOne({ _id: booking }, { $set: {
    'checkoutSnapshot.customerVisits': [{ _id: active, startAt: at('06:00'), endAt: at('06:30') }]
  } });
  await col('services').insertOne({ _id: service, code: 'dog-walking' });
  await col('users').insertOne({ _id: sitter, displayName: 'Lê Văn Minh' });
  await col('reviews').insertMany([
    { visitId: complete, sitterId: sitter, direction: 'CUSTOMER_TO_SITTER', state: 'PUBLISHED', rating: 5 },
    { visitId: oid(), sitterId: String(sitter), direction: 'CUSTOMER_TO_SITTER', state: 'PUBLISHED', rating: 4 },
    { visitId: oid(), sitterId: sitter, direction: 'CUSTOMER_TO_SITTER', state: 'DRAFT', rating: 1 }
  ]);
  const events = financeSourceModels(connection).FinanceSourceEvent.collection;
  const event = (id, resourceId, time, actorId = sitter) => ({ _id: id, type: 'VisitCHECKLIST',
    bookingId: String(booking), actorId: String(actorId), resourceId, at: at(time) });
  await events.insertMany([
    event('valid-first', active + ':3', '07:03'), event('valid-second', active + ':4', '07:06'),
    event('future', active + ':2', '08:13'), event('wrong-sitter', active + ':2', '06:59', outsider),
    event('wrong-visit', scheduled + ':2', '06:59'), event('before-in', active + ':1', '06:57'),
    event('future-only', arrived + ':2', '08:13')
  ]);
}, 180000);

afterAll(async () => { await connection?.close(); await replica?.stop(); }, 30000);

test('owner can read only the assigned active sitter approved bio and areas; re-review hides them', async () => {
  await col('users').updateOne({ _id: sitter }, { $set: { roles: ['PET_SITTER'], state: 'ACTIVE' } });
  await col('sitterstatuses').insertOne({ userId: sitter, status: 'ACTIVE' });
  await col('sitterpublicprofiles').insertOne({ userId: sitter, state: 'APPROVED', bio: 'Approved bio', areas: ['Hà Nội'], reason: 'INTERNAL_NOTE' });
  try {
    const res = await read(active).expect(200);
    expect(res.body.data.sitter.profile).toEqual({ bio: 'Approved bio', areas: ['Hà Nội'], recentRatings: [] });
    expect(res.body.data.actions.profile).toBe(true);
    expect(res.text).not.toContain('INTERNAL_NOTE');
    await col('sitterpublicprofiles').updateOne({ userId: sitter }, { $set: { state: 'SUBMITTED' } });
    const pending = await read(active).expect(200);
    expect(pending.body.data.actions.profile).toBe(false);
    expect(pending.text).not.toContain('Approved bio');
  } finally {
    await col('sitterpublicprofiles').deleteOne({ userId: sitter });
  }
});

test('UC87 assigned customer sees recent rating comments without reviewer identity; outsiders cannot read them', async () => {
  await col('users').updateOne({ _id: sitter }, { $set: { roles: ['PET_SITTER'], state: 'ACTIVE' } });
  await col('sitterstatuses').updateOne({ userId: sitter }, { $set: { status: 'ACTIVE' } }, { upsert: true });
  await col('sitterpublicprofiles').insertOne({ userId: sitter, state: 'APPROVED', bio: 'Approved bio', areas: ['Hà Nội'], experience: 'Synthetic experience' });
  const base = { sitterId: String(sitter), direction: 'CUSTOMER_TO_SITTER', state: 'PUBLISHED', visibility: 'ROLE_SCOPED',
    customerId: 'PRIVATE_REVIEWER_ID', verifiedSource: { secret: 'PRIVATE_PROOF' }, createdAt: at('08:00') };
  const ids = [oid(), oid(), oid()];
  try {
    await col('reviews').insertMany([
      { ...base, _id: ids[0], visitId: String(oid()), rating: 4, comment: 'Synthetic recent feedback' },
      { ...base, _id: ids[1], visitId: String(oid()), rating: 1, state: 'DRAFT', comment: 'DRAFT_PRIVATE' },
      { ...base, _id: ids[2], visitId: String(oid()), rating: 2, visibility: 'HIDDEN', comment: 'HIDDEN_PRIVATE' }
    ]);
    const res = await read(complete).expect(200);
    expect(res.body.data.sitter.profile.recentRatings).toEqual([{ rating: 4, createdAt: at('08:00').toISOString(), comment: 'Synthetic recent feedback' }]);
    for (const secret of ['PRIVATE_REVIEWER_ID', 'PRIVATE_PROOF', 'DRAFT_PRIVATE', 'HIDDEN_PRIVATE']) expect(res.text).not.toContain(secret);
    await read(complete, 'outsider').expect(404);
    await read(complete, 'staff').expect(404);
    expect((await read(cancelled).expect(200)).body.data.sitter?.profile).toBeUndefined();
  } finally {
    await col('reviews').deleteMany({ _id: { $in: ids } });
    await col('sitterpublicprofiles').deleteOne({ userId: sitter });
  }
});

test('UC-78 owner reads live times, first matching checklist and newest updates with private caching', async () => {
  const response = await read(active).expect(200);
  expect(response.headers['cache-control']).toBe('private, no-store');
  expect(response.headers.vary).toMatch(/Cookie/i);
  expect(response.body.data).toMatchObject({
    booking: { code: 'BK-0042', visitNumber: 3, visitCount: 5 },
    visit: { startAt: at('07:00').toISOString(), status: 'IN_PROGRESS' },
    sitter: { name: 'Lê Văn Minh', rating: 4.5 },
    actions: { profile: false, walkLocation: { eligible: true, available: true }, incident: true, careReport: false }
  });
  const { progress, updates } = response.body.data;
  expect(progress).toEqual([
    { key: 'ASSIGNED', reached: true, at: at('06:30').toISOString() },
    { key: 'IN_PROGRESS', reached: true, at: at('06:58').toISOString() },
    { key: 'FINISHED', reached: false, at: null },
    { key: 'REPORT_READY', reached: false, at: null }
  ]);
  expect(updates).toEqual([
    { key: 'IN_PROGRESS', at: at('07:03').toISOString() },
    { key: 'ARRIVED', at: at('06:58').toISOString() },
    { key: 'ASSIGNED', at: at('06:30').toISOString() }
  ]);
  expect(response.text).not.toMatch(/SECRET_FIXTURE|coordinates|actorId/);
});

test('UC-78 keeps the five-milestone legacy response valid before and after saving the checklist', async () => {
  const { data: checkedIn } = (await read(arrived).expect(200)).body;
  const { data: checkedList } = (await read(active).expect(200)).body;
  expect(checkedIn.milestones).toEqual([
    { key: 'ASSIGNED', reached: true, at: at('06:30').toISOString() },
    { key: 'ARRIVED', reached: true, at: at('06:58').toISOString() },
    { key: 'IN_PROGRESS', reached: false, at: null },
    { key: 'FINISHED', reached: false, at: null },
    { key: 'REPORT_READY', reached: false, at: null }
  ]);
  expect(checkedList.milestones).toEqual(checkedIn.milestones.map(step => step.key === 'IN_PROGRESS'
    ? { key: 'IN_PROGRESS', reached: true, at: at('07:03').toISOString() } : step));
  expect(checkedIn.visit.status).toBe('IN_PROGRESS');
  expect(checkedList.progress).toEqual(checkedIn.progress);
  expect(checkedIn.progress[1]).toEqual({ key: 'IN_PROGRESS', reached: true, at: at('06:58').toISOString() });
});

test('UC-46 exposes the map only after dog walk check-in while travel is enabled', async () => {
  const homeCare = oid();
  await col('services').insertOne({ _id: homeCare, code: 'home-care' });
  await col('visits').updateOne({ _id: active }, { $set: { serviceId: homeCare } });
  try {
    const care = (await read(active).expect(200)).body.data.actions;
    expect(care.walkLocation).toEqual({ eligible: false, available: false });
    expect(care.incident).toBe(true);
    const finished = (await read(complete).expect(200)).body.data.actions;
    expect(finished.walkLocation).toEqual({ eligible: false, available: false });
  } finally {
    await col('visits').updateOne({ _id: active }, { $set: { serviceId: service } });
  }
});

test('NFR-02 (ST-SEC-26): keeps dog walkLocation.available true from check-in until check-out even past endAt+2h and with ISO string checkInAt', async () => {
  const saved = await col('visits').findOne({ _id: active });
  await col('visits').updateOne({ _id: active }, {
    $set: {
      endAt: new Date(at('04:00').getTime()),
      checkInAt: at('03:30').toISOString()
    }
  });
  try {
    const { actions } = (await read(active).expect(200)).body.data;
    expect(actions.walkLocation).toEqual({ eligible: true, available: true });
  } finally {
    await col('visits').updateOne({ _id: active }, { $set: { endAt: saved.endAt, checkInAt: saved.checkInAt } });
  }
});

test.each([['SCHEDULED', true], ['ASSIGNED awaiting handover', true], ['COMPLETED', true], ['CANCELLED', false]])(
  'ST-CAS-01 reports customer incident eligibility for a %s visit outside live dog walking', async (state, eligible) => {
    const bookingId = oid(), visitId = oid();
    const awaitingHandover = state === 'ASSIGNED awaiting handover';
    await col('bookings').insertOne({ _id: bookingId, customerId: owner, state: 'IN_PROGRESS', visitIds: [visitId] });
    await col('visits').insertOne({ _id: visitId, bookingId, state: awaitingHandover ? 'ASSIGNED' : state,
      startAt: at('07:00'), ...(state === 'COMPLETED' && { checkOutAt: at('07:31') }),
      ...(awaitingHandover && { sitterId: sitter, handoverRequired: true, handoverAccepted: false }) });

    const { actions } = (await request(app).get(path(visitId, bookingId)).set('x-test-actor', 'owner').expect(200)).body.data;
    expect(actions.walkLocation.available).toBe(false);
    expect(actions.incident).toBe(eligible);
  }
);

test.each([
  ['scheduled next day', { state: 'SCHEDULED', startAt: new Date('2026-11-05T07:00:00+07:00') }, false],
  ['scheduled later today', { state: 'SCHEDULED', startAt: at('20:00') }, true],
  ['exactly two hours after checkout', { state: 'COMPLETED', checkOutAt: at('06:12') }, true],
  ['two hours one minute after checkout', { state: 'COMPLETED', checkOutAt: at('06:11') }, false],
  ['exactly two hours after staff closure', { state: 'STAFF_CLOSED', closedAt: at('06:12') }, true],
  ['two hours one minute after staff closure', { state: 'STAFF_CLOSED', closure: { at: at('06:11') } }, false]
])('TN-UC78-06 limits the Tracker incident action for %s', async (_name, visit, expected) => {
  const bookingId = oid(), visitId = oid();
  await col('bookings').insertOne({ _id: bookingId, customerId: owner, state: 'IN_PROGRESS', visitIds: [visitId] });
  await col('visits').insertOne({ _id: visitId, bookingId, startAt: at('05:00'), ...visit });
  const response = await request(app).get(path(visitId, bookingId)).set('x-test-actor', 'owner').expect(200);
  expect(response.body.data.actions.incident).toBe(expected);
});

test.each(['CANCELLED', 'EXPIRED'])('ST-CAS-01 hides the customer incident action on a %s booking', async state => {
  const bookingId = oid(), visitId = oid();
  await col('bookings').insertOne({ _id: bookingId, customerId: owner, state, visitIds: [visitId] });
  await col('visits').insertOne({ _id: visitId, bookingId, state: 'SCHEDULED' });

  const { actions } = (await request(app).get(path(visitId, bookingId)).set('x-test-actor', 'owner').expect(200)).body.data;
  expect(actions.incident).toBe(false);
});

test('ST-CAS-01 hides the incident action when the tracker uses the legacy visit lookup', async () => {
  const bookingId = oid(), visitId = oid();
  await col('bookings').insertOne({ _id: bookingId, customerId: owner, state: 'IN_PROGRESS' });
  await col('visits').insertOne({ _id: visitId, bookingId, state: 'SCHEDULED' });

  const { actions } = (await request(app).get(path(visitId, bookingId)).set('x-test-actor', 'owner').expect(200)).body.data;
  expect(actions.incident).toBe(false);
});

test('UC-78 rejects unauthenticated, other actors, mismatched and superseded visits', async () => {
  await request(app).get(path()).expect(401);
  await read(active, 'other').expect(404);
  await read(active, 'staff').expect(404);
  await read(superseded).expect(404);
  await request(app).get(path(active, oid())).set('x-test-actor', 'owner').expect(404);
});

test('UC-78 reports waiting, check-in, ready report and cancelled without inventing timestamps', async () => {
  const waiting = (await read(scheduled).expect(200)).body.data;
  expect(waiting.visit).toMatchObject({ status: 'FINDING_SITTER', showProgress: false });
  expect(waiting.milestones).toHaveLength(5);
  expect(waiting.progress).toHaveLength(4);
  expect([...waiting.milestones, ...waiting.progress].every(row => row.at === null && !row.reached)).toBe(true);
  const checkedIn = (await read(arrived).expect(200)).body.data;
  expect(checkedIn.visit.status).toBe('IN_PROGRESS');
  expect(checkedIn.progress).toHaveLength(4);
  expect(checkedIn.progress[1]).toEqual({ key: 'IN_PROGRESS', reached: true, at: at('06:58').toISOString() });
  const finished = (await read(complete).expect(200)).body.data;
  expect(finished.visit.status).toBe('REPORT_READY');
  expect(finished.progress.slice(2)).toEqual([
    { key: 'FINISHED', reached: true, at: at('07:31').toISOString() },
    { key: 'REPORT_READY', reached: true, at: at('07:31').toISOString() }
  ]);
  expect(finished.updates.filter(row => row.at === at('07:31').toISOString())).toHaveLength(1);
  expect(finished.actions).toMatchObject({ careReport: true, walkLocation: { eligible: false, available: false } });
  const closed = (await read(cancelled).expect(200)).body.data;
  expect(closed.visit.status).toBe('CANCELLED');
  expect(closed.actions.careReport).toBe(false);
});

test('UC-78 shows only the finished milestone after checkout without a care report', async () => {
  const bookingId = oid(), visitId = oid();
  const source = await col('visits').findOne({ _id: complete });
  await col('bookings').insertOne({ _id: bookingId, customerId: owner, state: 'COMPLETED', visitIds: [visitId] });
  await col('visits').insertOne({ ...source, _id: visitId, bookingId, checklist: null });
  const { data } = (await request(app).get(path(visitId, bookingId)).set('x-test-actor', 'owner').expect(200)).body;
  expect(data.visit.status).toBe('FINISHED');
  expect(data.progress.slice(2)).toEqual([
    { key: 'FINISHED', reached: true, at: at('07:31').toISOString() },
    { key: 'REPORT_READY', reached: false, at: null }
  ]);
  expect(data.actions.careReport).toBe(false);
});

test.each([
  ['BSON Date', at('07:31'), at('07:31').toISOString()],
  ['ISO string', '2026-11-04T07:31:00+07:00', at('07:31').toISOString()],
  ['invalid checkout', '2026-02-30T07:31:00+07:00', null],
  ['future checkout', at('08:13').toISOString(), null]
])('UC-78 keeps completion, report readiness and timestamps in sync for %s', async (_label, checkOutAt, expected) => {
  const bookingId = oid(), visitId = oid();
  await col('bookings').insertOne({ _id: bookingId, customerId: owner, state: 'COMPLETED', visitIds: [visitId] });
  await col('visits').insertOne({ _id: visitId, bookingId, sitterId: sitter, state: 'COMPLETED',
    checkOutAt, checklist: [{ itemId: 'walk', status: 'DONE' }] });

  const { data } = (await request(app).get(path(visitId, bookingId)).set('x-test-actor', 'owner').expect(200)).body;
  const reached = expected !== null;
  const reportSteps = [
    { key: 'FINISHED', reached, at: expected },
    { key: 'REPORT_READY', reached, at: expected }
  ];
  expect(data.milestones).toHaveLength(5);
  expect(data.progress).toHaveLength(4);
  expect(data.milestones.slice(-2)).toEqual(reportSteps);
  expect(data.progress.slice(-2)).toEqual(reportSteps);
  expect(data.visit.status).toBe(reached ? 'REPORT_READY' : 'ASSIGNED');
  expect(data.actions.careReport).toBe(reached);
});

test('UC-78 walk eligibility starts at check-in and applies only to dog walking', async () => {
  expect((await read(scheduled).expect(200)).body.data.actions.walkLocation.eligible).toBe(false);
  const homeCare = oid();
  await col('services').insertOne({ _id: homeCare, code: 'home-care' });
  await col('visits').updateOne({ _id: arrived }, { $set: { serviceId: homeCare } });
  expect((await read(arrived).expect(200)).body.data.actions.walkLocation).toEqual({ eligible: false, available: false });
});

test('UC-78 keeps the care report available for a completed visit on an overdue booking', async () => {
  const bookingId = oid(), visitId = oid();
  const completedVisit = await col('visits').findOne({ _id: complete });
  await col('bookings').insertOne({ _id: bookingId, customerId: owner, state: 'OVERDUE', visitIds: [visitId] });
  await col('visits').insertOne({ ...completedVisit, _id: visitId, bookingId });

  const { data } = (await request(app).get(path(visitId, bookingId)).set('x-test-actor', 'owner').expect(200)).body;
  expect(data.visit).toMatchObject({ status: 'REPORT_READY', showProgress: true });
  expect(data.milestones.at(-1)).toMatchObject({ key: 'REPORT_READY', reached: true, at: at('07:31').toISOString() });
  expect(data.actions.careReport).toBe(true);
});

test('UC-78 offers the travel entry only inside the assigned pre-check-in window', async () => {
  const bookingId = oid(), visitId = oid();
  const source = await col('visits').findOne({ _id: active });
  await col('bookings').insertOne({ _id: bookingId, customerId: owner, state: 'ASSIGNED', visitIds: [visitId] });
  await col('visits').insertOne({ ...source, _id: visitId, bookingId, state: 'ASSIGNED',
    checkInAt: null, startAt: at('08:43'), endAt: at('09:15') });
  const get = () => request(app).get(path(visitId, bookingId)).set('x-test-actor', 'owner').expect(200);
  const assigned = (await get()).body.data;
  expect(assigned.actions.travel).toBeUndefined();
  expect(assigned.visit.status).toBe('ASSIGNED');
  expect(assigned.progress.map(row => row.reached)).toEqual([true, false, false, false]);
  await col('visits').updateOne({ _id: visitId }, { $set: { startAt: at('08:42') } });
  expect((await get()).body.data.actions.travel).toBe(true);
  await col('visits').updateOne({ _id: visitId }, { $set: { state: 'IN_PROGRESS', checkInAt: at('08:12') } });
  expect((await get()).body.data.actions.travel).toBeUndefined();
});

test('UC-78 shows customer-visible SOP photos during care and makes the report available at checkout', async () => {
  const bookingId = oid(), visitId = oid(), petId = String(oid());
  const source = await col('visits').findOne({ _id: arrived });
  const step = (stepId, customerVisible) => ({ stepId, title: stepId, phase: 'EXECUTION', scope: 'PER_PET',
    customerVisible, locations: ['HOME'], species: ['DOG'], photoSlots: [{ photoSlotId: 'proof', title: 'Ảnh SOP', maxPhotos: 1 }] });
  const result = (stepId, mediaId) => ({ taskKey: `${stepId}:${petId}`, status: 'COMPLETED', updatedAt: at('07:15'),
    evidence: [{ photoSlotId: 'proof', mediaId, uploadedBy: String(sitter) }] });
  const photo = 'a'.repeat(64), hidden = 'b'.repeat(64);
  await col('bookings').insertOne({ _id: bookingId, customerId: owner, state: 'IN_PROGRESS', visitIds: [visitId] });
  await col('visits').insertOne({ ...source, _id: visitId, bookingId, checklist: null, location: 'HOME',
    snapshots: { ...source.snapshots, pets: [{ id: petId, name: 'Milo', species: 'DOG' }], workflow: {
      definition: { title: 'SOP', steps: [step('feeding', true), step('internal', false)] }, revision: 2
    } }, workflowResults: [result('feeding', photo), result('internal', hidden)] });
  const get = actor => request(app).get(path(visitId, bookingId)).set('x-test-actor', actor);
  const activeRead = await get('owner').expect(200);
  expect(activeRead.body.data.visit.status).toBe('IN_PROGRESS');
  expect(activeRead.body.data.actions.careReport).toBe(false);
  expect(activeRead.body.data.careUpdates).toEqual([{ taskKey: `feeding:${petId}`, title: 'feeding', petName: 'Milo',
    status: 'COMPLETED', at: at('07:15').toISOString(), photos: [{ mediaId: photo, label: 'Ảnh SOP' }] }]);
  expect(activeRead.text).not.toContain(hidden);
  expect(activeRead.text).not.toContain('uploadedBy');
  await get('other').expect(404);
  await col('visits').updateOne({ _id: visitId }, { $set: { state: 'COMPLETED', checkOutAt: at('07:30') } });
  const done = (await get('owner').expect(200)).body.data;
  expect(done.visit.status).toBe('REPORT_READY');
  expect(done.actions.careReport).toBe(true);
  expect(done.careUpdates).toBeNull();
});

test.each([
  ['07:58', 'ASSIGNED', null, false],
  ['07:57', 'ASSIGNED', null, true],
  ['07:56', 'ASSIGNED', null, true],
  ['07:56', 'IN_PROGRESS', at('08:00'), false],
  ['07:56', 'CANCELLED', null, false]
])('UC-33 reports late from the server clock for %s / %s / check-in %s', async (start, state, checkInAt, late) => {
  const bookingId = oid(), visitId = oid();
  await col('bookings').insertOne({ _id: bookingId, customerId: owner, state: 'ASSIGNED', visitIds: [visitId] });
  await col('visits').insertOne({ _id: visitId, bookingId, customerId: owner, sitterId: sitter, startAt: at(start),
    endAt: at('09:00'), assignedAt: at('07:00'), state, checkInAt });
  const { body: { data } } = await request(app).get(path(visitId, bookingId)).set('x-test-actor', 'owner').expect(200);
  expect(data.visit).toMatchObject({ status: state, late });
  expect(data.progress).toHaveLength(4);
  expect(data.milestones).toHaveLength(5);
});

test('UC-78 projects careSummary counts, notes, structured fields, skip reasons, check-in/out evidence without leaking hidden steps, and uses indexed _id lookup', async () => {
  const bookingId = oid(), visitId = oid(), petId = String(oid());
  const source = await col('visits').findOne({ _id: arrived });
  const inPhoto = 'c'.repeat(64), outPhoto = 'd'.repeat(64), stepPhoto = 'e'.repeat(64), hiddenPhoto = 'f'.repeat(64);
  await col('bookings').insertOne({ _id: bookingId, customerId: owner, state: 'IN_PROGRESS', visitIds: [visitId] });
  await col('visits').insertOne({
    ...source,
    _id: visitId,
    bookingId,
    checklist: null,
    location: 'HOME',
    customerNote: 'Bơ ngoan, hợp tác khi cắt móng.',
    evidenceRefs: [{ kind: 'CHECK_IN', mediaId: inPhoto }, { kind: 'CHECK_OUT', mediaId: outPhoto }],
    snapshots: {
      ...source.snapshots,
      pets: [{ id: petId, name: 'Bơ', species: 'DOG' }],
      workflow: {
        revision: 4,
        definition: {
          title: 'Cắt móng chuẩn',
          steps: [
            { stepId: 'check', title: 'Tiếp nhận', phase: 'CHECK_IN', scope: 'PER_PET', customerVisible: true, locations: ['HOME'], species: ['DOG'], fields: [{ fieldId: 'mood', label: 'Thái độ' }], photoSlots: [] },
            { stepId: 'trim', title: 'Cắt móng', phase: 'EXECUTION', scope: 'PER_PET', customerVisible: true, locations: ['HOME'], species: ['DOG'], fields: [], photoSlots: [{ photoSlotId: 'after', title: 'Ảnh sau cắt', maxPhotos: 1 }] },
            { stepId: 'brush', title: 'Chải lông', phase: 'EXECUTION', scope: 'PER_PET', customerVisible: true, locations: ['HOME'], species: ['DOG'], fields: [], photoSlots: [] },
            { stepId: 'internal', title: 'Ghi chú nội bộ', phase: 'EXECUTION', scope: 'PER_VISIT', customerVisible: false, locations: ['HOME'], species: ['DOG'], fields: [{ fieldId: 'secretCode', label: 'Internal' }], photoSlots: [{ photoSlotId: 'priv', title: 'Internal Photo', maxPhotos: 1 }] }
          ]
        }
      }
    },
    workflowResults: [
      { taskKey: `check:${petId}`, status: 'COMPLETED', updatedAt: at('07:05'), note: 'Đã kiểm tra bàn chân', values: { mood: 'Hợp tác' }, completedBy: String(sitter), evidence: [] },
      { taskKey: `trim:${petId}`, status: 'IN_PROGRESS', updatedAt: at('07:12'), note: 'Đang cắt chân trước', values: {}, evidence: [{ photoSlotId: 'after', mediaId: stepPhoto, uploadedBy: String(sitter) }] },
      { taskKey: `brush:${petId}`, status: 'SKIPPED', updatedAt: at('07:14'), skipReason: 'Lông đã chải sạch trước đó', values: {}, evidence: [] },
      { taskKey: 'internal:visit', status: 'COMPLETED', updatedAt: at('07:15'), note: 'INTERNAL_SECRET_NOTE', values: { secretCode: 'SECRET_VAL' }, evidence: [{ photoSlotId: 'priv', mediaId: hiddenPhoto, uploadedBy: String(sitter) }] }
    ]
  });

  const activeRes = await request(app).get(path(visitId, bookingId)).set('x-test-actor', 'owner').expect(200);
  expect(activeRes.body.data.evidence).toEqual([{ kind: 'CHECK_IN', mediaId: inPhoto }]);
  expect(activeRes.body.data.customerNote).toBe('Bơ ngoan, hợp tác khi cắt móng.');
  expect(activeRes.body.data.careSummary).toMatchObject({
    title: 'Cắt móng chuẩn',
    revision: 4,
    totalVisibleTasks: 3,
    completedCount: 1,
    skippedCount: 1,
    inProgressCount: 1,
    handledCount: 2,
    latestActivityAt: at('07:14').toISOString()
  });
  expect(activeRes.body.data.careSummary.tasks[0]).toMatchObject({
    taskKey: `check:${petId}`,
    status: 'COMPLETED',
    note: 'Đã kiểm tra bàn chân',
    fields: [{ label: 'Thái độ', value: 'Hợp tác' }]
  });
  expect(activeRes.body.data.careSummary.tasks[2]).toMatchObject({
    taskKey: `brush:${petId}`,
    status: 'SKIPPED',
    skipReason: 'Lông đã chải sạch trước đó'
  });
  expect(activeRes.text).not.toMatch(/INTERNAL_SECRET_NOTE|SECRET_VAL|completedBy|uploadedBy|SECRET_FIXTURE/);
  expect(activeRes.text).not.toContain(hiddenPhoto);

  // Transition to COMPLETED keeps careSummary, customerNote and both check-in/out evidence available
  await col('visits').updateOne({ _id: visitId }, { $set: { state: 'COMPLETED', checkOutAt: at('07:30') } });
  const doneRes = await request(app).get(path(visitId, bookingId)).set('x-test-actor', 'owner').expect(200);
  expect(doneRes.body.data.careUpdates).toBeNull();
  expect(doneRes.body.data.careSummary.totalVisibleTasks).toBe(3);
  expect(doneRes.body.data.evidence).toEqual([
    { kind: 'CHECK_IN', mediaId: inPhoto },
    { kind: 'CHECK_OUT', mediaId: outPhoto }
  ]);
  expect(doneRes.body.data.customerNote).toBe('Bơ ngoan, hợp tác khi cắt móng.');

  const explained = await col('visits')
    .find({ _id: visitId, bookingId, state: { $ne: 'SUPERSEDED' } })
    .explain('executionStats');
  expect(explained.executionStats.totalDocsExamined).toBeLessThanOrEqual(1);
  expect(JSON.stringify(explained.queryPlanner.winningPlan)).not.toContain('COLLSCAN');
  expect(JSON.stringify(explained.queryPlanner.winningPlan)).not.toContain('"stage":"SORT"');
});

test('ST3-11 / IT-N46: serves sitter avatar uploaded via avatar service (profileavatars) to assigned visit customer and refreshes on update', async () => {
  await avatarModel(connection).createCollection().catch(() => {});
  const avatars = createAvatarService({ connection });
  const sitterActor = { userId: String(sitter), roles: ['PET_SITTER'], state: 'ACTIVE' };
  const makePng = background => sharp({ create: { width: 32, height: 32, channels: 3, background } }).png().toBuffer();
  const firstUpload = await makePng({ r: 120, g: 80, b: 180 });
  const secondUpload = await makePng({ r: 40, g: 150, b: 120 });

  await col('users').updateOne({ _id: sitter }, { $set: { roles: ['PET_SITTER'], state: 'ACTIVE', version: 0 } });
  await col('sitterstatuses').updateOne({ userId: sitter }, { $set: { status: 'ACTIVE' } }, { upsert: true });
  await col('sitterpublicprofiles').updateOne(
    { userId: sitter },
    { $set: { state: 'APPROVED', bio: 'Yêu thú cưng', experience: '5 năm kinh nghiệm', areas: ['Hà Nội'] } },
    { upsert: true }
  );

  try {
    await avatars.change({
      actor: sitterActor,
      body: firstUpload,
      contentType: 'image/png',
      expectedVersion: 0,
      idempotencyKey: 'sitter-avatar-upload-01'
    });
    const selfBytes1 = await avatars.get({ actor: sitterActor, content: true });

    const res1 = await read(complete).expect(200);
    expect(res1.body.data.sitter.completedVisitsCount).toBeGreaterThanOrEqual(1);
    expect(res1.body.data.sitter.hasAvatar).toBe(true);
    expect(res1.body.data.sitter.avatarVersion).toBe(1);
    expect(res1.body.data.sitter.profile).toMatchObject({
      bio: 'Yêu thú cưng',
      experience: '5 năm kinh nghiệm'
    });

    const avatarPath = `/api/v1/bookings/${booking}/visits/${complete}/sitter-avatar`;
    const avatarRes1 = await request(app).get(avatarPath).set('x-test-actor', 'owner').expect(200);
    expect(avatarRes1.headers['content-type']).toMatch(/^image\/jpeg/i);
    expect(avatarRes1.headers['cache-control']).toBe('private, no-store');
    expect(avatarRes1.headers['x-content-type-options']).toBe('nosniff');
    expect(avatarRes1.headers['referrer-policy']).toBe('no-referrer');
    expect(Buffer.from(avatarRes1.body)).toEqual(selfBytes1);
    expect(res1.text).not.toMatch(/https?:\/\/|avatarUrl|publicUrl|readUrl/i);

    // Sitter replaces photo -> customer receives the new bytes and bumped avatarVersion
    await avatars.change({
      actor: sitterActor,
      body: secondUpload,
      contentType: 'image/png',
      expectedVersion: 1,
      idempotencyKey: 'sitter-avatar-upload-02'
    });
    const selfBytes2 = await avatars.get({ actor: sitterActor, content: true });
    expect(selfBytes2).not.toEqual(selfBytes1);

    const res2 = await read(complete).expect(200);
    expect(res2.body.data.sitter.hasAvatar).toBe(true);
    expect(res2.body.data.sitter.avatarVersion).toBe(2);
    const avatarRes2 = await request(app).get(avatarPath).set('x-test-actor', 'owner').expect(200);
    expect(Buffer.from(avatarRes2.body)).toEqual(selfBytes2);

    // Access control: guest, unrelated customer, staff, cancelled visit remain denied
    await request(app).get(avatarPath).expect(401);
    await request(app).get(avatarPath).set('x-test-actor', 'outsider').expect(404);
    await request(app).get(avatarPath).set('x-test-actor', 'staff').expect(404);
    await request(app).get(`/api/v1/bookings/${booking}/visits/${cancelled}/sitter-avatar`).set('x-test-actor', 'owner').expect(404);

    // Sitter removes photo -> hasAvatar becomes false and customer gets 404
    await avatars.change({
      actor: sitterActor,
      expectedVersion: 2,
      idempotencyKey: 'sitter-avatar-remove-03',
      remove: true
    });
    const res3 = await read(complete).expect(200);
    expect(res3.body.data.sitter.hasAvatar).toBe(false);
    expect(res3.body.data.sitter.avatarVersion).toBeNull();
    await request(app).get(avatarPath).set('x-test-actor', 'owner').expect(404);
  } finally {
    await col('profileavatars').deleteOne({ _id: `user:${sitter}` });
    await col('sitterpublicprofiles').deleteOne({ userId: sitter });
  }
});

test('resolves sitter profile service area codes from serviceareas and falls back to raw codes when missing', async () => {
  await col('users').updateOne({ _id: sitter }, { $set: { roles: ['PET_SITTER'], state: 'ACTIVE' } });
  await col('sitterstatuses').updateOne({ userId: sitter }, { $set: { status: 'ACTIVE' } }, { upsert: true });
  await col('serviceareas').updateOne(
    { _id: 'COMMUNE_00256' },
    { $set: { label: 'Phường Hai Bà Trưng', level: 'COMMUNE', enabled: true } },
    { upsert: true }
  );
  await col('sitterpublicprofiles').updateOne(
    { userId: sitter },
    {
      $set: {
        state: 'APPROVED',
        bio: 'Hồ sơ kiểm tra khu vực',
        areas: ['COMMUNE_00256', 'COMMUNE_UNMAPPED_999'],
        experience: '3 năm kinh nghiệm'
      }
    },
    { upsert: true }
  );
  try {
    const res = await read(active).expect(200);
    expect(res.body.data.actions.profile).toBe(true);
    expect(res.body.data.sitter.profile).toEqual({
      bio: 'Hồ sơ kiểm tra khu vực',
      areas: ['Phường Hai Bà Trưng', 'COMMUNE_UNMAPPED_999'],
      experience: '3 năm kinh nghiệm',
      recentRatings: []
    });
  } finally {
    await col('sitterpublicprofiles').deleteOne({ userId: sitter });
    await col('serviceareas').deleteOne({ _id: 'COMMUNE_00256' });
  }
});
