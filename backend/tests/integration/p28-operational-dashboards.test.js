import { afterAll, beforeAll, beforeEach, expect, test } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import { dashboardReadRuntimeModule } from '../../src/routes/dashboard-runtime.routes.js';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { createMongoOperationalDashboardRepository } from '../../src/services/dashboards/mongo-operational-dashboard.repository.js';
import { createCustomerDashboardService } from '../../src/services/dashboards/customer-dashboard.service.js';
import { createSitterDashboardService } from '../../src/services/dashboards/sitter-dashboard.service.js';
import { createStaffDashboardService } from '../../src/services/dashboards/staff-dashboard.service.js';
import { createAdminDashboardService } from '../../src/services/dashboards/admin-dashboard.service.js';

let replica, connection, repository, customer, sitter, staff, admin, bookingId, visitId;
const names = ['visits', 'bookings', 'bills', 'employeevisitoffers', 'cases', 'sitterapplications'];
const now = new Date('2026-10-29T12:00:00Z');
const oid = () => new mongoose.Types.ObjectId();
const actor = role => ({ userId: String(oid()), roles: [role], state: 'ACTIVE', expiresAt: Date.now() + 3600000 });
const insert = (name, row) => connection.db.collection(name).insertOne(row);
beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'operational_dashboard_test' }).asPromise();
  for (const name of names) await connection.db.createCollection(name);
  repository = createMongoOperationalDashboardRepository({ connection, cursorSecret: 'synthetic-dashboard-cursor-secret-01', clock: () => now.getTime() });
}, 180000);
afterAll(async () => { await connection?.close(); await replica?.stop(); });
beforeEach(async () => {
  for (const name of names) await connection.db.collection(name).deleteMany({});
  customer = actor('CUSTOMER'); sitter = actor('PET_SITTER'); staff = actor('STAFF'); admin = actor('ADMIN');
  bookingId = oid(); visitId = oid();
  await insert('bookings', { _id: bookingId, customerId: new mongoose.Types.ObjectId(customer.userId) });
  await insert('visits', { _id: visitId, bookingId, sitterId: new mongoose.Types.ObjectId(sitter.userId),
    state: 'ASSIGNED', startAt: new Date('2026-10-30T02:00:00Z'), needsAction: true, privateAccessNotes: 'private-home-notes' });
});

test('customer ownership is joined before counts/pagination and counts active prepay orders', async () => {
  const foreign = oid();
  await insert('bookings', { _id: foreign, customerId: oid() });
  await insert('visits', { bookingId: foreign, state: 'ASSIGNED', startAt: new Date('2026-10-30T01:00:00Z') });
  await insert('bills', { bookingId, state: 'ISSUED', dueAt: new Date('2026-10-30T08:00:00Z') });
  await insert('bills', { bookingId, state: 'PAID', dueAt: now });
  await insert('bills', { bookingId: foreign, state: 'ISSUED', dueAt: now });
  await connection.db.collection('bookings').updateOne({ _id: bookingId }, { $set: { state: 'AWAITING_PAYMENT', paymentState: 'UNPAID', paymentDeadlineAt: new Date(now.getTime() + 60000) } });
  const result = await createCustomerDashboardService({ repository }).read({ actor: customer, query: { limit: '1' } });
  expect(result.data.items).toHaveLength(1);
  expect(result.data.items[0].id).toBe(String(visitId));
  expect(result.data.metrics.map(row => row.value)).toEqual([1, 1]);
  expect(JSON.stringify(result)).not.toContain('private-home-notes');
});

test('sitter counts only owned assignments and unexpired offers; Vietnam date filter uses visit dates', async () => {
  await insert('employeevisitoffers', { sitterId: sitter.userId, visitId, state: 'PENDING', deadline: new Date(now.getTime() + 1000) });
  await insert('employeevisitoffers', { sitterId: sitter.userId, visitId, state: 'PENDING', deadline: now });
  await insert('employeevisitoffers', { sitterId: String(oid()), visitId, state: 'PENDING', deadline: new Date(now.getTime() + 1000) });
  const result = await createSitterDashboardService({ repository }).read({ actor: sitter, query: { from: '2026-10-30', to: '2026-10-30' } });
  expect(result.data.metrics.map(row => row.value)).toEqual([1, 1]);
  expect(result.data.items).toHaveLength(1);
});

test('Staff and Admin use real case/application/needsAction sources', async () => {
  await insert('visits', { bookingId, state: 'SCHEDULED', sitterId: null, startAt: new Date('2026-10-31T02:00:00Z') });
  await insert('cases', { visitId, state: 'OPEN' }); await insert('cases', { visitId, state: 'CLOSED' });
  await insert('sitterapplications', { state: 'PENDING', createdAt: now });
  await insert('sitterapplications', { state: 'APPROVED', createdAt: now });
  expect((await createStaffDashboardService({ repository }).read({ actor: staff })).data.metrics.map(row => row.value)).toEqual([1, 1]);
  expect((await createAdminDashboardService({ repository }).read({ actor: admin })).data.metrics.map(row => row.value)).toEqual([1, 1]);
});

test('stable scoped pagination keeps whole-period metrics and rejects changed identity/filter', async () => {
  await insert('visits', { bookingId, sitterId: new mongoose.Types.ObjectId(sitter.userId), state: 'ASSIGNED', startAt: new Date('2026-10-31T02:00:00Z') });
  const service = createSitterDashboardService({ repository });
  const first = await service.read({ actor: sitter, query: { limit: '1' } });
  const second = await service.read({ actor: sitter, query: { limit: '1', cursor: first.data.nextCursor } });
  expect(second.data.items[0].id).not.toBe(first.data.items[0].id);
  expect(second.data.metrics[0].value).toBe(2);
  await expect(service.read({ actor: actor('PET_SITTER'), query: { limit: '1', cursor: first.data.nextCursor } })).rejects.toMatchObject({ status: 422 });
  await expect(service.read({ actor: sitter, query: { limit: '1', from: '2026-10-30', cursor: first.data.nextCursor } })).rejects.toMatchObject({ status: 422 });
});

test('missing source stays pending, malformed owned source fails, role is checked before reading', async () => {
  const service = createCustomerDashboardService({ repository });
  await expect(service.read({ actor: staff })).rejects.toMatchObject({ status: 403 });
  await connection.db.collection('visits').updateOne({ _id: visitId }, { $set: { state: 'UNRECOGNIZED' } });
  await expect(service.read({ actor: customer })).rejects.toMatchObject({ code: 'INVALID_PROJECTION' });
  await connection.db.collection('bookings').drop();
  try { expect(await service.read({ actor: customer })).toMatchObject({ pending: true }); }
  finally { await connection.db.createCollection('bookings'); }
});

test('mobile next action and paged agenda keep an ongoing overnight visit and show only safe snapshots', async () => {
  const active = oid();
  await insert('visits', { _id: active, bookingId, sitterId: new mongoose.Types.ObjectId(sitter.userId),
    state: 'IN_PROGRESS', startAt: new Date('2026-10-28T16:30:00Z'), endAt: new Date('2026-10-29T16:00:00Z'),
    snapshots: { serviceName: 'Chăm sóc tại nhà', pets: [{ name: 'Demo', careProfile: { entry: 'private' } }] },
    privateAccessNotes: 'private-entry-note' });
  const customerService = createCustomerDashboardService({ repository });
  const home = await customerService.read({ actor: customer, query: { group: 'next', limit: '1' } });
  expect(home.data.items).toEqual([expect.objectContaining({
    id: String(active), bookingId: String(bookingId), serviceName: 'Chăm sóc tại nhà', petNames: ['Demo']
  })]);
  expect(JSON.stringify(home)).not.toContain('private');
  const sitterService = createSitterDashboardService({ repository });
  const schedule = await sitterService.read({ actor: sitter, query: { group: 'agenda', from: '2026-10-29', to: '2026-10-30', limit: '1' } });
  expect(schedule.data.items[0].id).toBe(String(active));
  const more = await sitterService.read({ actor: sitter, query: {
    group: 'agenda', from: '2026-10-29', to: '2026-10-30', limit: '1', cursor: schedule.data.nextCursor
  } });
  expect(more.data.items[0].id).toBe(String(visitId));
  await expect(sitterService.read({ actor: sitter, query: {
    group: 'history', from: '2026-10-29', to: '2026-10-30', limit: '1', cursor: schedule.data.nextCursor
  } })).rejects.toMatchObject({ status: 422 });
});

test('upcoming cursor keeps its original cutoff when a visit starts between page requests', async () => {
  let clock = now.getTime();
  const repository = createMongoOperationalDashboardRepository({ connection,
    cursorSecret: 'synthetic-dashboard-cursor-secret-01', clock: () => clock });
  const upcoming = oid();
  const owner = new mongoose.Types.ObjectId(sitter.userId);
  await insert('visits', { bookingId, sitterId: owner, state: 'ASSIGNED', startAt: new Date(clock + 1000) });
  await insert('visits', { _id: upcoming, bookingId, sitterId: owner, state: 'ASSIGNED', startAt: new Date(clock + 2000) });
  const service = createSitterDashboardService({ repository });
  const query = { group: 'upcoming', limit: '1' };
  const first = await service.read({ actor: sitter, query });
  clock += 3000;
  const second = await service.read({ actor: sitter, query: { ...query, cursor: first.data.nextCursor } });
  expect(second.data.asOf).toBe(first.data.asOf);
  expect(second.data.items[0]).toMatchObject({ id: String(upcoming) });
});

test('UC-33 customer dashboard reports overdue assignment from minute 15 until its state changes', async () => {
  const visits = connection.db.collection('visits');
  const customerService = createCustomerDashboardService({ repository });
  const read = async query => (await customerService.read({ actor: customer, query })).data.items[0];
  async function update(state, minutes, checkInAt = null, sitterId = new mongoose.Types.ObjectId(sitter.userId)) {
    await visits.updateOne({ _id: visitId }, {
      $set: { state, startAt: new Date(+now - minutes * 60000), checkInAt, sitterId }
    });
  }
  await update('ASSIGNED', 14);
  expect(await read({})).toMatchObject({ state: 'ASSIGNED', late: false });
  await update('ASSIGNED', 15);
  expect(await read({})).toMatchObject({ state: 'ASSIGNED', late: true });
  expect(await read({ group: 'next', limit: '1' })).toMatchObject({ state: 'ASSIGNED', late: true });
  await update('ASSIGNED', 16, null, oid());
  expect(await read({})).toMatchObject({ state: 'ASSIGNED', late: true });
  await update('IN_PROGRESS', 16, now);
  expect(await read({})).toMatchObject({ state: 'IN_PROGRESS', late: false });
  await update('CANCELLED', 16);
  expect(await read({})).toMatchObject({ state: 'CANCELLED', late: false });
});

test('UC-33 customer dashboard route uses the application server clock', async () => {
  await connection.db.collection('visits').updateOne({ _id: visitId }, {
    $set: { startAt: new Date(+now - 15 * 60000) }
  });
  const app = express();
  const dashboard = dashboardReadRuntimeModule({ connection, clock: () => +now,
    config: { auth: { enabled: true, tokenSecret: 'synthetic-dashboard-cursor-secret-01' } },
    sessionService: { authenticate: async () => customer } });
  app.use(dashboard.mount, dashboard.router);
  const result = await request(app).get('/api/v1/dashboards/customer').expect(200);
  expect(result.body.data.asOf).toBe(now.toISOString());
  expect(result.body.data.items[0]).toMatchObject({ id: String(visitId), late: true });
});

test('sitter schedule uses Vietnam midnight, ignores unrelated rows and pages, and limits the next preview', async () => {
  const customerId = oid(), sitterId = new mongoose.Types.ObjectId(sitter.userId);
  await insert('users', { _id: customerId, displayName: 'Khách A', roles: ['CUSTOMER'], state: 'ACTIVE' });
  const add = (iso, state = 'ASSIGNED', owner = sitterId) => insert('visits', {
    sitterId: owner, customerId, startAt: new Date(iso), endAt: new Date(Date.parse(iso) + 3600000), state,
    snapshots: { serviceName: 'Ghé thăm', serviceAddress: 'Nhà A', care: { privateAccessNotes: 'never in schedule' } }
  });
  await add('2026-10-29T16:59:59Z');
  await add('2026-10-28T17:00:00Z', 'COMPLETED');
  await add('2026-10-29T11:30:00Z', 'IN_PROGRESS');
  await add('2026-10-28T16:59:59Z');
  await add('2026-10-29T10:00:00Z', 'CANCELLED');
  await add('2026-10-29T11:00:00Z', 'ASSIGNED', oid());
  for (const day of [29, 30, 31]) await add('2026-10-' + day + 'T17:00:00Z');
  const app = express();
  const dashboard = dashboardReadRuntimeModule({ connection, clock: () => +now,
    config: { auth: { enabled: true, tokenSecret: 'synthetic-dashboard-cursor-secret-01' } },
    sessionService: { authenticate: async () => sitter } });
  app.use(dashboard.mount, dashboard.router);
  const { body: { data } } = await request(app).get('/api/v1/dashboards/sitter?page=2&limit=1').expect(200);
  expect(data.schedule.today).toHaveLength(3);
  const [completed, inProgress, assigned] = data.schedule.today;
  expect(completed).toEqual({
    id: expect.any(String), state: 'COMPLETED', serviceName: 'Ghé thăm',
    startsAt: '2026-10-28T17:00:00.000Z', endsAt: '2026-10-28T18:00:00.000Z'
  });
  const customerInfo = { customerName: 'Khách A', serviceAddress: 'Nhà A' };
  expect(inProgress).toMatchObject({ state: 'IN_PROGRESS', startsAt: '2026-10-29T11:30:00.000Z', ...customerInfo });
  expect(assigned).toMatchObject({ state: 'ASSIGNED', startsAt: '2026-10-29T16:59:59.000Z', ...customerInfo });
  expect(data.schedule.nextCount).toBe(4);
  expect(data.schedule.next).toHaveLength(3);
  expect(data.schedule.next[0].startsAt).toBe('2026-10-29T17:00:00.000Z');
  expect(JSON.stringify(data.schedule)).not.toContain('never in schedule');
});
