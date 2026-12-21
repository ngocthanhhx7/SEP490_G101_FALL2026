import { afterAll, beforeAll, beforeEach, expect, test } from '@jest/globals';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { createDailyTravel, requestDailyTravel, readDailyTravel } from '../../src/services/employee-scheduling/daily-travel.service.js';
import { provisionDailyTravel, provisionEmployeeScheduling } from '../../src/services/employee-scheduling/scheduling-storage.service.js';
import { createMongoOperationalDashboardRepository } from '../../src/services/dashboards/mongo-operational-dashboard.repository.js';
import { edgeKey } from '../../src/services/sitter-matching/routing.service.js';

const id = () => new mongoose.Types.ObjectId();
const sitter = id();
const midnight = Date.parse('2099-01-01T17:00:00Z');
const clock = () => midnight + 60000;
const points = [[105.81, 21], [105.85, 21], [105.89, 21]];
const [a, b, c] = points.map((coordinates, i) => ({
  _id: id(), sitterId: sitter, state: 'ASSIGNED', snapshots: { point: { coordinates } },
  startAt: new Date(midnight + i * 7200000), endAt: new Date(midnight + i * 7200000 + 3600000)
}));
const matrix = async () => ({ map: new Map([
  [edgeKey(points[0], points[1]), 10.1], [edgeKey(points[1], points[2]), 14],
  [edgeKey(points[0], points[2]), 27]
]) });
let replica, connection;
const col = name => connection.db.collection(name);
const plan = () => col('sitterdayplans').findOne({ _id: sitter + ':2099-01-02' });
const run = (provider = matrix) => createDailyTravel({ connection, routingProvider: { matrix: provider }, clock }).runBatch();
const change = state => connection.transaction(async session => {
  await col('visits').updateOne({ _id: b._id }, { $set: { state } }, { session });
  await requestDailyTravel(col, session, sitter, b.startAt, new Date(clock()));
});
beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_daily_travel' }).asPromise();
  expect((await provisionDailyTravel(connection)).exists).toBe(false);
  expect(Object.keys(connection.models)).toEqual([]);
  expect(await connection.db.listCollections().toArray()).toEqual([]);
  expect((await provisionDailyTravel(connection, { apply: true })).ready).toBe(true);
  await col('sitterdayplans').dropIndex('dueAt_1');
  expect((await provisionDailyTravel(connection)).ready).toBe(false);
  await provisionDailyTravel(connection, { apply: true });
  await provisionEmployeeScheduling(connection);
  await connection.db.createCollection('users');
}, 180000);
afterAll(async () => { await connection?.close(); await replica?.stop(); }, 30000);
beforeEach(async () => {
  await col('sitterdayplans').deleteMany({});
  await col('visits').deleteMany({});
  await col('visits').insertMany([c, a, { ...b, state: 'SCHEDULED' },
    { ...a, _id: id(), sitterId: id() }, { ...a, _id: id(), startAt: new Date(midnight + 86400000) }]);
  await change('ASSIGNED');
});

test('IT-DVO-01 inserts B by booked time, rounds fractional minutes up and scopes by local day', async () => {
  expect((await run()).processed).toBe(1);
  expect((await plan()).stops).toEqual([a, b, c].map((row, i) => ({ visitId: String(row._id), minutes: [null, 11, 14][i] })));
  const read = () => readDailyTravel(connection.db, undefined, sitter, [{ startsAt: c.startAt }], new Date(clock()));
  expect((await read()).get(String(c._id))).toBe(14);
  await col('visits').updateOne({ _id: b._id }, { $set: { sitterId: id() } });
  expect((await read()).size).toBe(0);
});

test('IT-DVO-02 invalidates immediately and computes the direct A to C edge', async () => {
  await run();
  await change('CANCELLED');
  expect((await plan()).stops).toBeUndefined();
  await run();
  expect((await plan()).stops).toEqual([{ visitId: String(a._id), minutes: null }, { visitId: String(c._id), minutes: 27 }]);
  const repository = createMongoOperationalDashboardRepository({ connection, clock, cursorSecret: 'synthetic-daily-travel-cursor-secret' });
  const scope = { kind: 'sitter-dashboard', userId: String(sitter), targetId: String(sitter) };
  const page = await repository.readSnapshot({ scope, query: { limit: 10, page: 1, to: '2099-01-02' } });
  expect(page.total).toBe(2);
  expect(page.items.map(item => item.travelMinutes)).toEqual([undefined, 27]);
  const history = await repository.readSnapshot({ scope, query: { limit: 10, group: 'history' } });
  expect(history.items.map(item => item.id)).toEqual([String(b._id)]);
});

test('IT-DVO-03 missing coordinates leave no partial route', async () => {
  await col('visits').updateOne({ _id: a._id }, { $unset: { 'snapshots.point': 1 } });
  expect((await run()).skipped).toBe(1);
  expect(await plan()).toBeNull();
});

test('IT-DVO-04 a delayed response cannot overwrite the newer cancellation', async () => {
  const entered = Promise.withResolvers(), response = Promise.withResolvers();
  const old = run(() => { entered.resolve(); return response.promise; });
  await entered.promise;
  await change('CANCELLED');
  await run();
  const latest = await plan();
  response.resolve(await matrix());
  expect((await old).skipped).toBe(1);
  expect(await plan()).toEqual(latest);
  expect(latest.stops.map(stop => stop.minutes)).toEqual([null, 27]);
});

test('unreachable road leaves a retry without publishing any legs', async () => {
  expect((await run(async () => ({ map: new Map() }))).failed).toBe(1);
  const pending = await plan();
  expect(pending.stops).toBeUndefined();
  expect(+pending.dueAt).toBeGreaterThan(clock());
});
