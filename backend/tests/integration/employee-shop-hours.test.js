import { afterAll, beforeAll, expect, test } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import request from 'supertest';
import { errorHandler, requestId } from '../../src/middlewares/http.js';
import { employeeSchedulingRuntimeModule } from '../../src/routes/employee-scheduling.routes.js';
import { provisionEmployeeScheduling } from '../../src/services/employee-scheduling/scheduling-storage.service.js';
import { payrollModels } from '../../src/models/payroll.model.js';

const oid = () => new mongoose.Types.ObjectId();
const now = new Date('2026-11-30T02:00:00Z');
const homeServiceId = oid(), shopServiceId = oid();
const hours = { weekday: 1, startLocalTime: '09:00', endLocalTime: '17:00' };
const slot = { startAt: new Date('2026-11-30T03:00:00Z'), endAt: new Date('2026-11-30T04:00:00Z') };
let replica, connection, contracts, app;
const col = name => connection.db.collection(name);

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_shop_hours' }).asPromise();
  await provisionEmployeeScheduling(connection);
  const payroll = payrollModels(connection);
  for (const model of Object.values(payroll)) {
    await model.createCollection();
    await model.createIndexes();
  }
  contracts = payroll.EmploymentContract;
  await col('services').insertMany([
    { _id: homeServiceId, code: 'home-care-test', presentation: { category: 'Chăm sóc', locations: ['HOME'] } },
    { _id: shopServiceId, code: 'shop-grooming-test', presentation: { category: 'Làm đẹp', locations: ['FACILITY'] } }
  ]);
  const scheduling = employeeSchedulingRuntimeModule({
    connection, clock: () => +now, config: { auth: { enabled: true } },
    sessionService: {
      authenticate: async req => ({ userId: req.get('x-test-actor'), roles: ['PET_SITTER'],
        state: 'ACTIVE', authEpoch: 0, expiresAt: +now + 60_000 }),
      verifyCsrf: async (_actor, token) => token === 'synthetic-csrf'
    },
    env: { EMPLOYEE_SCHEDULING_ENABLED: 'true' }
  });
  app = express();
  app.use(express.json(), requestId);
  app.use(scheduling.mount, scheduling.router);
  app.use(errorHandler(() => {}));
}, 180000);

afterAll(async () => { await connection?.close(); await replica?.stop(); });

async function sitter({ employmentType = 'FULL_TIME', grooming = true } = {}) {
  const userId = oid(), fullTime = employmentType === 'FULL_TIME';
  await col('users').insertOne({ _id: userId, roles: ['PET_SITTER'], state: 'ACTIVE', authEpoch: 0 });
  await col('sitterstatuses').insertOne({ userId, status: 'ACTIVE' });
  await contracts.create({ employeeId: userId, employmentType, version: 1, salaryBasis: 'GROSS',
    monthlyBaseVnd: fullTime ? 10_000_000 : 3_000_000, payCycle: 'MONTHLY', weeklyMinutes: fullTime ? 2400 : 1200,
    signedAt: new Date('2026-11-01T00:00:00Z'), effectiveAt: new Date('2026-11-01T00:00:00Z'),
    contractReference: 'synthetic-shop-hours', workplaceRegion: 1, workplaceReference: 'Synthetic Hanoi workplace',
    verifiedBy: oid(), recordedAt: now });
  await col('aisitterprofiles').insertOne({ userId, active: true, serviceIds: [grooming ? shopServiceId : homeServiceId] });
  return userId;
}

const endpoint = '/api/v1/employee-scheduling/availability';
const save = (userId, workingWindows, expectedVersion = 0) => request(app).put(endpoint)
  .set({ Host: 'pwc.test', Origin: 'http://pwc.test', 'x-test-actor': String(userId), 'X-CSRF-Token': 'synthetic-csrf', 'Idempotency-Key': 'synthetic-shop-hours-' + expectedVersion })
  .send({ zone: 'Asia/Ho_Chi_Minh', effectiveFrom: '2026-11-30', expectedVersion, workingWindows });
const read = userId => request(app).get(endpoint).set('x-test-actor', String(userId));

test('UC-29 saves and reads back a verified full-time sitter SHOP window', async () => {
  const userId = await sitter();
  const window = { ...hours, workLocation: 'SHOP' };
  const saved = await save(userId, [window]).expect(200);
  expect(saved.body.data).toMatchObject({ workingWindows: [window], expectedVersion: 1 });
  const loaded = await read(userId).expect(200);
  expect(loaded.body.data.workingWindows).toEqual([window]);
  expect(await col('employeeavailabilityrevisions').findOne({ sitterId: String(userId), version: 1 }))
    .toMatchObject({ workingWindows: [window] });
});

test('UC-29 rejects a part-time sitter SHOP window even with a verified grooming skill', async () => {
  const userId = await sitter({ employmentType: 'PART_TIME' });
  const denied = await save(userId, [{ ...hours, workLocation: 'SHOP' }]).expect(409);
  expect(denied.body.error).toMatchObject({ code: 'CONTRACT_REQUIRED', reasonCode: 'FULL_TIME_REQUIRED' });
  expect(await col('employeeavailabilityrevisions').countDocuments({ sitterId: String(userId) })).toBe(0);
});

test('UC-29 rejects full-time SHOP without a verified shop grooming service', async () => {
  const userId = await sitter({ grooming: false });
  const denied = await save(userId, [{ ...hours, workLocation: 'SHOP' }]).expect(409);
  expect(denied.body.error.code).toBe('SERVICE_CAPABILITY_REQUIRED');
  expect(await col('employeeavailabilityrevisions').countDocuments({ sitterId: String(userId) })).toBe(0);
});

test.each([['explicit', 'HOME'], ['omitted', undefined]])('UC-29 saves %s HOME for a part-time sitter', async (_label, workLocation) => {
  const userId = await sitter({ employmentType: 'PART_TIME', grooming: false });
  const saved = await save(userId, [{ ...hours, workLocation }]).expect(200);
  expect(saved.body.data.workingWindows).toEqual([hours]);
});

test('UC-29 rejects unknown work locations at the HTTP validator', async () => {
  const userId = await sitter();
  const denied = await save(userId, [{ ...hours, workLocation: 'REMOTE' }]).expect(422);
  expect(denied.body.error.code).toBe('VALIDATION_FAILED');
});

test.each(['HOME', 'SHOP'])('UC-29 keeps MSG90 and the saved schedule when removal conflicts with %s work', async workLocation => {
  const userId = await sitter();
  const window = workLocation === 'SHOP' ? { ...hours, workLocation } : hours;
  await save(userId, [window]).expect(200);
  if (workLocation === 'SHOP') {
    await col('groomingappointments').insertOne({ status: 'BOOKED', slot,
      pets: [{ _id: oid(), reservedSitterId: userId, durationMinutes: 60 }] });
  } else {
    await col('visits').insertOne({ ...slot, state: 'ASSIGNED', sitterId: userId });
  }
  const denied = await save(userId, [], 1).expect(409);
  expect(denied.body.error.code).toBe('CONFIRMED_VISIT_CONFLICT');
  const reloaded = await read(userId).expect(200);
  expect(reloaded.body.data).toMatchObject({ workingWindows: [window], expectedVersion: 1 });
});
