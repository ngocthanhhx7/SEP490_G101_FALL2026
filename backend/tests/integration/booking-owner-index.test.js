import { beforeAll, beforeEach, afterAll, test, expect } from '@jest/globals';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { inspectBookingReadStorage, provisionBookingReadStorage, assertBookingReadStorage,
  BOOKING_OWNER_INDEX } from '../../src/services/booking-read-storage.service.js';
import { createCustomerBookingsService } from '../../src/services/customer-bookings.service.js';
import { provisionDeploymentStorage } from '../../src/services/deployment-storage.service.js';

let replica, connection;
const owner = new mongoose.Types.ObjectId(), foreign = new mongoose.Types.ObjectId();
const actor = id => ({ userId: String(id), state: 'ACTIVE', roles: ['CUSTOMER'] });
const clock = () => Date.parse('2026-11-08T00:00:00Z');
beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_booking_owner_index',
    autoCreate: false, autoIndex: false }).asPromise();
}, 600000);
beforeEach(async () => { await connection.dropDatabase(); });
afterAll(async () => { await connection?.close(); await replica?.stop(); }, 30000);
async function fixture() {
  const c = connection.db.collection('bookings');
  await c.createIndex({ carePlanState: 1, createdAt: 1, _id: 1 });
  await c.insertMany(Array.from({ length: 4000 }, (_, i) => ({ _id: new mongoose.Types.ObjectId(),
    customerId: i % 10 === 0 ? owner : foreign, state: 'AWAITING_PAYMENT', paymentDeadlineAt: new Date(clock() - 1),
    carePlanState: 'APPROVED', createdAt: new Date(clock()), paymentState: 'UNPAID', paymentSnapshot: { amountVnd: 120000 },
    checkoutSnapshot: { customerVisits: [{ startAt: new Date(clock()+86400000), location: 'HOME', snapshots: { pets: [{ name: 'Milo', privateMedicalField: 'Do not return' }], serviceName: 'Synthetic care', privateAccessNotes: 'Synthetic private field' } }] } })));
  return c;
}
test('dry-run never creates storage and apply requires matching data and index metadata', async () => {
  expect(await inspectBookingReadStorage(connection)).toMatchObject({ collectionExists: false });
  await expect(provisionBookingReadStorage({ connection, apply: true, expectedDigest: '0'.repeat(64) })).rejects.toThrow();
  expect(await connection.db.listCollections().toArray()).toEqual([]);
  const c = await fixture(), before = await inspectBookingReadStorage(connection);
  expect(before).toMatchObject({ documents: 4000, invalidOwners: 0, invalidIdentifiers: 0, equivalentIndex: null });
  expect((await c.listIndexes().toArray()).length).toBe(2);
  await expect(provisionBookingReadStorage({ connection, apply: true, expectedDigest: '0'.repeat(64) })).rejects.toThrow();
  await c.createIndex({ state: 1 });
  await expect(provisionBookingReadStorage({ connection, apply: true, expectedDigest: before.digest })).rejects.toThrow();
  const current = await inspectBookingReadStorage(connection);
  expect(await provisionBookingReadStorage({ connection, apply: true, expectedDigest: current.digest })).toMatchObject({
    state: 'INDEX_READY', created: true, ownerKeyDigest: before.ownerKeyDigest, ownerKeysChangedDuringBuild: false });
  expect(await provisionBookingReadStorage({ connection, apply: true,
    expectedDigest: (await inspectBookingReadStorage(connection)).digest })).toMatchObject({ state: 'ALREADY_READY', created: false });
  expect(await c.countDocuments()).toBe(4000);
});

test('indexed pages preserve ownership, cursor context, authoritative payment state and bounded scan', async () => {
  const c = await fixture(), service = createCustomerBookingsService({ connection, clock,
    cursorSecret: 'synthetic-booking-cursor-secret-at-least32', enabled: true });
  const first = await service.list(actor(owner), { limit: 20 });
  expect(first.items).toHaveLength(20);
  expect(first.items.every(row => row.state === 'AWAITING_PAYMENT')).toBe(true);
  expect(JSON.stringify(first)).not.toContain('privateAccessNotes');
  expect(JSON.stringify(first)).not.toContain('privateMedicalField');
  expect(first.items[0]).toMatchObject({ serviceName: 'Synthetic care', petNames: ['Milo'], visitCount: 1, totalVnd: 120000, firstVisitAt: new Date(clock()+86400000) });
  const second = await service.list(actor(owner), { limit: 20, cursor: first.nextCursor });
  await expect(service.list(actor(foreign), { limit: 20, cursor: first.nextCursor })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  await expect(service.list(actor(owner), { limit: 10, cursor: first.nextCursor })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  const pre = await inspectBookingReadStorage(connection);
  await provisionBookingReadStorage({ connection, apply: true, expectedDigest: pre.digest });
  expect(await service.list(actor(owner), { limit: 20 })).toEqual(first);
  expect(await service.list(actor(owner), { limit: 20, cursor: first.nextCursor })).toEqual(second);
  expect(new Set([...first.items, ...second.items].map(row => row.id)).size).toBe(40);
  const stats = await c.find({ customerId: owner }, { maxTimeMS: 5000 }).sort({ _id: -1 }).limit(21).explain('executionStats');
  expect(stats.executionStats.nReturned).toBe(21);
  expect(stats.executionStats.totalDocsExamined).toBe(21);
  expect(stats.executionStats.totalKeysExamined).toBe(21);
  const empty = await c.find({ customerId: new mongoose.Types.ObjectId() }, { maxTimeMS: 5000 }).sort({ _id: -1 }).limit(21).explain('executionStats');
  expect(empty.executionStats.totalDocsExamined).toBe(0);
  expect((await inspectBookingReadStorage(connection)).ownerKeyDigest).toBe(pre.ownerKeyDigest);
});

test('unified customer booking filters are owner-scoped, date-bounded, and cursor-bound to their group', async () => {
  const bookings = connection.db.collection('bookings');
  const day = value => new Date(value);
  const create = (state, startAt, extras = {}) => ({ _id: new mongoose.Types.ObjectId(), customerId: owner,
    state, paymentMode: 'PREPAY', paymentState: 'PAID', paymentDeadlineAt: day('2026-11-09T00:00:00Z'),
    paymentSnapshot: { amountVnd: 200000 }, checkoutSnapshot: { customerVisits: [
      { startAt: day(startAt), snapshots: { serviceName: 'Dịch vụ tại nhà',
        care: { pets: [{ name: 'Milu' }] } } }
    ] }, ...extras });
  const awaiting = create('AWAITING_PAYMENT', '2026-11-10T02:00:00Z', {
    paymentState: 'UNPAID', paymentDeadlineAt: day('2026-11-08T01:00:00Z') });
  const future = create('DISPATCH_PENDING', '2026-11-10T03:00:00Z');
  const assigned = create('ASSIGNED', '2026-11-09T03:00:00Z');
  const history = create('COMPLETED', '2026-11-07T03:00:00Z');
  const expired = create('PAYMENT_EXPIRED', '2026-11-10T01:00:00Z', { paymentState: 'UNPAID' });
  const foreignBooking = { ...create('AWAITING_PAYMENT', '2026-11-10T02:00:00Z'), customerId: foreign,
    paymentState: 'UNPAID', paymentDeadlineAt: day('2026-11-08T01:00:00Z') };
  await bookings.insertMany([awaiting, future, assigned, history, expired, foreignBooking]);
  const service = createCustomerBookingsService({ connection, clock,
    cursorSecret: 'synthetic-booking-cursor-secret-at-least32', enabled: true });
  const all = await service.list(actor(owner));
  expect(all.items).toHaveLength(5);
  expect(all.items.every(row => row.petNames.join(',') === 'Milu')).toBe(true);
  expect(all.items.find(row => row.id === String(awaiting._id))).toMatchObject({
    paymentMode: 'PREPAY', paymentState: 'UNPAID', paymentDeadlineAt: day('2026-11-08T01:00:00Z') });
  expect((await service.list(actor(owner), { group: 'payment' })).items.map(row => row.id)).toEqual([String(awaiting._id)]);
  expect(new Set((await service.list(actor(owner), { group: 'upcoming' })).items.map(row => row.id)))
    .toEqual(new Set([String(awaiting._id), String(future._id), String(assigned._id)]));
  expect((await service.list(actor(owner), { group: 'ongoing' })).items.map(row => row.id)).toEqual([String(assigned._id)]);
  expect(new Set((await service.list(actor(owner), { group: 'history' })).items.map(row => row.id)))
    .toEqual(new Set([String(history._id), String(expired._id)]));
  const november10 = await service.list(actor(owner), { from: '2026-11-10', to: '2026-11-10' });
  expect(new Set(november10.items.map(row => row.id)))
    .toEqual(new Set([String(awaiting._id), String(future._id), String(expired._id)]));
  const first = await service.list(actor(owner), { group: 'upcoming', limit: 1 });
  expect(first.nextCursor).toBeTruthy();
  expect((await service.list(actor(owner), { group: 'upcoming', limit: 1, cursor: first.nextCursor })).items).toHaveLength(1);
  await expect(service.list(actor(owner), { group: 'history', limit: 1, cursor: first.nextCursor }))
    .rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  await expect(service.list(actor(owner), { from: '2026-02-30' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  await expect(service.list(actor(owner), { group: 'invalid' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
});

test('legacy missing/null owners remain untouched; malformed owner types block provision', async () => {
  const c = connection.db.collection('bookings');
  await c.insertMany([{ _id: new mongoose.Types.ObjectId(), state: 'SYNTHETIC_HISTORY' },
    { _id: new mongoose.Types.ObjectId(), customerId: null, state: 'SYNTHETIC_RECONCILIATION' }]);
  const before = await c.find().toArray(), dry = await inspectBookingReadStorage(connection);
  expect(dry.owners).toEqual({ missing: 1, null: 1 });
  await provisionBookingReadStorage({ connection, apply: true, expectedDigest: dry.digest });
  expect(await c.find().toArray()).toEqual(before);
  await c.insertOne({ customerId: [owner, foreign] });
  const invalid = await inspectBookingReadStorage(connection);
  expect(invalid.invalidOwners).toBe(1);
  await expect(provisionBookingReadStorage({ connection, apply: true, expectedDigest: invalid.digest })).rejects.toThrow();
});

test('uses the current first visit without changing the original snapshot or reading unrelated visits', async () => {
  const id = new mongoose.Types.ObjectId(), unrelated = new mongoose.Types.ObjectId();
  const superseded = new mongoose.Types.ObjectId(), active = new mongoose.Types.ObjectId();
  const original = new Date('2026-12-02T00:00:00Z'), moved = new Date('2026-12-02T03:00:00Z');
  const bookings = connection.db.collection('bookings');
  await bookings.insertOne({ _id: id, customerId: owner, state: 'ASSIGNED', visitIds: [superseded, unrelated, active],
    checkoutSnapshot: { customerVisits: [{ startAt: original }] } });
  await connection.db.collection('visits').insertMany([
    { _id: superseded, bookingId: id, state: 'SUPERSEDED', startAt: original },
    { _id: unrelated, bookingId: new mongoose.Types.ObjectId(), state: 'ASSIGNED', startAt: original },
    { _id: active, bookingId: id, state: 'ASSIGNED', startAt: moved }
  ]);
  const service = createCustomerBookingsService({ connection, clock, cursorSecret: 'synthetic-booking-cursor-secret-at-least32', enabled: true });
  expect((await service.list(actor(owner))).items[0]).toMatchObject({ firstVisitAt: moved, firstVisitSource: 'CURRENT' });
  expect((await bookings.findOne({ _id: id })).checkoutSnapshot.customerVisits[0].startAt).toEqual(original);
});

test('foreign index conflicts are preserved and equivalent names do not create duplicates', async () => {
  const c = connection.db.collection('bookings');
  await c.createIndex({ customerId: 1 }, { name: BOOKING_OWNER_INDEX.name });
  const dry = await inspectBookingReadStorage(connection);
  expect(dry.conflicts).toBe(1);
  await expect(provisionBookingReadStorage({ connection, apply: true, expectedDigest: dry.digest })).rejects.toThrow();
  expect((await c.listIndexes().toArray()).length).toBe(2);
  await connection.dropDatabase();
  await connection.db.collection('bookings').createIndex({ customerId: -1, _id: 1 }, { name: 'synthetic_existing_equivalent' });
  const ready = await inspectBookingReadStorage(connection);
  expect(await provisionBookingReadStorage({ connection, apply: true, expectedDigest: ready.digest })).toMatchObject({
    state: 'ALREADY_READY', equivalentIndex: 'synthetic_existing_equivalent', created: false });
  expect((await connection.db.collection('bookings').listIndexes().toArray()).length).toBe(2);
});

test('deployment asserts provisioned storage without silently building the booking index', async () => {
  const c = await fixture();
  await expect(provisionDeploymentStorage({ connection, env: { BOOKING_CHECKOUT_ENABLED: 'true' } }))
    .rejects.toMatchObject({ code: 'BOOKING_READ_STORAGE_NOT_READY' });
  expect((await c.listIndexes().toArray()).length).toBe(2);
  const dry = await inspectBookingReadStorage(connection);
  await provisionBookingReadStorage({ connection, apply: true, expectedDigest: dry.digest });
  await expect(assertBookingReadStorage(connection)).resolves.toBeUndefined();
  expect(await provisionDeploymentStorage({ connection, env: { BOOKING_CHECKOUT_ENABLED: 'true' } })).toMatchObject({ state: 'INDEXES_READY' });
});

test('partial and hidden owner indexes cannot stand in for complete booking history', async () => {
  const c = connection.db.collection('bookings');
  await c.createIndex(BOOKING_OWNER_INDEX.key, { partialFilterExpression: { state: 'ACTIVE' }, name: 'synthetic_partial' });
  expect((await inspectBookingReadStorage(connection)).conflicts).toBe(1);
  await expect(assertBookingReadStorage(connection)).rejects.toMatchObject({ code: 'BOOKING_READ_STORAGE_NOT_READY' });
  await connection.dropDatabase();
  await connection.db.collection('bookings').createIndex(BOOKING_OWNER_INDEX.key, { hidden: true });
  await expect(assertBookingReadStorage(connection)).rejects.toMatchObject({ code: 'BOOKING_READ_STORAGE_NOT_READY' });
});
