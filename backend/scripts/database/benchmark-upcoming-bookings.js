import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpus, totalmem } from 'node:os';
import { performance } from 'node:perf_hooks';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { BOOKING_OWNER_INDEX } from '../../src/services/booking-read-storage.service.js';
import { createCustomerBookingsService } from '../../src/services/customer-bookings.service.js';
import { provisionEmployeeScheduling } from '../../src/services/employee-scheduling/scheduling-storage.service.js';
import { provisionFinanceSources } from '../../src/services/settlements/source-provisioning.js';

const mongoVersion = '8.0.34';
const now = Date.parse('2026-12-10T00:00:00Z');
const day = 86400000;
const clock = () => now;
const pageLimit = 20;
const maxWorkers = 8;
const sampleCount = 128;
const warmup = 16;
const mixedOnly = process.argv.length === 3 && process.argv[2] === '--mixed';
if (!mixedOnly && process.argv.length !== 2) throw new Error('Expected --mixed or no arguments');
const mixes = { readHeavy: 8, balanced: 5, writeHeavy: 2, dispatchHotspot: 5 };
const oid = number => new mongoose.Types.ObjectId(number.toString(16).padStart(24, '0'));
const prototypeIndex = { name: 'benchmark_booking_start', key: { bookingId: 1, startAt: 1, _id: 1, state: 1 } };
const profile = {
  baseline: 'PHASE_1 source and provisioned indexes',
  prototype: 'Same source plus an isolated compound index experiment, not rollout DDL'
};
const actorFor = number => ({ userId: String(oid(number)), state: 'ACTIVE', roles: ['CUSTOMER'] });

function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = values.toSorted((left, right) => left - right);
  return sorted[Math.ceil(sorted.length * fraction) - 1];
}

async function measure(run, concurrency) {
  for (let i = 0; i < warmup; i++) await run(i);
  let retries = 0;
  const samples = [];
  const errors = Object.create(null);
  const started = performance.now();
  const cpuStarted = process.cpuUsage();
  await Promise.all(Array.from({ length: concurrency }, async (_, worker) => {
    for (let i = worker; i < sampleCount; i += concurrency) {
      const start = performance.now();
      try {
        retries += (await run(i)) ?? 0;
        samples.push(performance.now() - start);
      } catch (error) {
        const code = String(error.code ?? error.name);
        errors[code] = (errors[code] ?? 0) + 1;
      }
    }
  }));
  return {
    concurrency, samples: samples.length, errors, retries, elapsedMs: performance.now() - started,
    p50Ms: percentile(samples, 0.5), p95Ms: percentile(samples, 0.95), p99Ms: percentile(samples, 0.99),
    successfulOpsPerSecond: samples.length * 1000 / (performance.now() - started),
    nodeCpuMicros: process.cpuUsage(cpuStarted), nodeRssBytesAtEnd: process.memoryUsage.rss()
  };
}

function data(index) {
  // Every fifth booking belongs to the same owner. That owner has 12 visits per booking.
  const hot = index % 5 === 0;
  const owner = oid(hot ? 1 : 2 + index % 300);
  const bookingId = oid(100000 + index);
  const visits = Array.from({ length: hot ? 12 : 2 }, (_, offset) => ({
    _id: oid(1000000 + index * 12 + offset), bookingId, customerId: owner,
    state: index % 50 === 0 && offset === 11 ? 'SCHEDULED' : 'CANCELLED',
    startAt: new Date(now + (offset >= 8 ? offset : offset - 20) * day + index),
    endAt: new Date(now + (offset >= 8 ? offset : offset - 20) * day + index + 3600000), version: 0
  }));
  const booking = {
    _id: bookingId, customerId: owner, state: 'ASSIGNED',
    counterProfileHidden: index % 97 === 0, visitIds: visits.map(visit => visit._id),
    checkoutSnapshot: { customerVisits: [{ startAt: visits[0].startAt, snapshots: { serviceName: 'Synthetic care' } }] }
  };
  return { booking, visits };
}

async function seed(db, count) {
  for (let start = 0; start < count; start += 500) {
    const batch = Array.from({ length: Math.min(count - start, 500) }, (_, offset) => data(start + offset));
    await db.collection('bookings').insertMany(batch.map(row => row.booking));
    await db.collection('visits').insertMany(batch.flatMap(row => row.visits));
  }
}

function customerService(db, onAggregate) {
  // The optional wrapper observes the real aggregation for explain without copying its stages.
  const connection = onAggregate ? { db: {
    listCollections: db.listCollections.bind(db),
    collection: name => ({ aggregate(pipeline, options) {
      onAggregate(pipeline, options);
      return db.collection(name).aggregate(pipeline, options);
    } })
  } } : { db };
  return createCustomerBookingsService({ connection, cursorSecret: 'synthetic-benchmark-cursor-secret', clock, enabled: true });
}

function summarizePlan(explain) {
  const stages = explain.stages ?? [];
  const cursor = stages.find(stage => stage.$cursor)?.$cursor ?? explain;
  const lookups = stages.filter(stage => stage.$lookup).map(stage => ({
    returned: Number(stage.nReturned), documents: Number(stage.totalDocsExamined), keys: Number(stage.totalKeysExamined),
    indexes: stage.indexesUsed, collectionScans: Number(stage.collectionScans)
  }));
  const winningPlan = cursor.queryPlanner?.winningPlan;
  const stats = cursor.executionStats;
  const stageNames = new Set();
  const indexNames = new Set();
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (node.stage) stageNames.add(node.stage);
    if (node.indexName) indexNames.add(node.indexName);
    for (const value of Object.values(node)) visit(value);
  }
  visit(winningPlan);
  return { returned: Number(stages.at(-1)?.nReturned ?? stats.nReturned), documents: stats.totalDocsExamined,
    keys: stats.totalKeysExamined, millis: stats.executionTimeMillis, lookups, indexes: [...indexNames], stages: [...stageNames],
    blockingSort: stageNames.has('SORT') || stages.some(stage => stage.$sort),
    spills: stages.flatMap(stage => Number(stage.spills) > 0 ? [Number(stage.spills)] : []) };
}

async function profileReads(db, tier) {
  const service = customerService(db);
  const actor = actorFor(1);
  const first = await service.list(actor, { limit: pageLimit });
  let shape;
  const upcoming = await customerService(db, (pipeline, options) => { shape = { pipeline, options }; }).list(actor, { group: 'upcoming' });
  const explained = await db.collection('bookings').aggregate(shape.pipeline, shape.options).explain('executionStats');
  const ownerPlan = await db.collection('bookings').find({ customerId: oid(1), counterProfileHidden: { $ne: true } },
    { projection: { _id: 1, visitIds: 1, state: 1, 'checkoutSnapshot.customerVisits.startAt': 1 } })
    .sort({ _id: -1 }).limit(pageLimit + 1).explain('executionStats');
  const runs = [];
  for (const concurrency of [1, maxWorkers]) {
    runs.push({ name: 'owner-first-page', ...await measure(async () => { await service.list(actor, { limit: pageLimit }); }, concurrency) });
    runs.push({ name: 'upcoming-hot-owner', ...await measure(async () => { await service.list(actor, { group: 'upcoming' }); }, concurrency) });
  }
  const cursorPage = first.nextCursor ? await service.list(actor, { limit: pageLimit, cursor: first.nextCursor }) : null;
  return { tier, reads: runs, ownerExplain: summarizePlan(ownerPlan), upcomingExplain: summarizePlan(explained),
    resultIdentity: { first, upcoming, cursorPage } };
}

function visitWriter(connection, { preserveUpcomingPage = false } = {}) {
  const visits = connection.db.collection('visits');
  const shared = data(preserveUpcomingPage ? 1 : 0).visits.at(-1)._id;
  // Independent sessions model competing writers moving the same synthetic visit.
  function moveVisit(hot) {
    return async i => {
      const session = await connection.startSession();
      let attempts = 0;
      try {
        const independentIndex = preserveUpcomingPage ? i * 5 + 1 : i + 1;
        const id = hot ? shared : data(independentIndex).visits.at(-1)._id;
        await session.withTransaction(async () => {
          attempts++;
          const current = await visits.findOne({ _id: id }, { projection: { version: 1 }, session, maxTimeMS: 2000 });
          const at = new Date(now + 12 * day + current.version);
          const write = await visits.updateOne({ _id: id, version: current.version },
            { $set: { startAt: at, endAt: new Date(+at + 3600000) }, $inc: { version: 1 } }, { session });
          assert.equal(write.modifiedCount, 1);
        }, { timeoutMS: 5000 });
        return attempts - 1;
      } finally { await session.endSession(); }
    };
  }
  return { moveVisit, visits, shared };
}

async function profileWrites(connection) {
  const { moveVisit, visits, shared } = visitWriter(connection);
  const independent = await measure(moveVisit(false), maxWorkers);
  const hotspot = await measure(moveVisit(true), maxWorkers);
  assert.equal((await visits.findOne({ _id: shared })).version, warmup + hotspot.samples);
  return { independent, hotspot };
}

async function mixedWorkloads(connection) {
  const { moveVisit, visits, shared } = visitWriter(connection, { preserveUpcomingPage: true });
  const service = customerService(connection.db);
  const actor = actorFor(1);
  const expected = await service.list(actor, { group: 'upcoming' });
  const workloads = {};
  for (const [label, readsPerTen] of Object.entries(mixes)) {
    const read = async () => assert.deepEqual(await service.list(actor, { group: 'upcoming' }), expected);
    for (let i = 0; i < warmup; i++) await read();
    const hot = label === 'dispatchHotspot';
    const write = moveVisit(hot);
    const readLatency = [], writeLatency = [];
    let retries = 0, failures = 0;
    const versionBefore = hot ? (await visits.findOne({ _id: shared })).version : null;
    const beforeCpu = process.cpuUsage(), start = performance.now();
    await Promise.all(Array.from({ length: maxWorkers }, async (_, client) => {
      for (let i = client; i < 200; i += maxWorkers) {
        const isRead = (i * 7) % 10 < readsPerTen;
        const began = performance.now();
        try {
          if (isRead) await read();
          else retries += await write(i);
          (isRead ? readLatency : writeLatency).push(performance.now() - began);
        } catch (error) {
          if (error.code === 'ERR_ASSERTION') throw error;
          failures++;
        }
      }
    }));
    const elapsed = performance.now() - start;
    const describe = samples => ({ count: samples.length, p50: percentile(samples, 0.5),
      p95: percentile(samples, 0.95), p99: percentile(samples, 0.99) });
    if (hot) assert.equal((await visits.findOne({ _id: shared })).version, versionBefore + writeLatency.length);
    assert.equal(readLatency.length + writeLatency.length + failures, 200);
    workloads[label] = { readsPerTen, read: describe(readLatency), write: describe(writeLatency), failures, retries,
      successfulOpsPerSecond: (200 - failures) * 1000 / elapsed, nodeCpuMicros: process.cpuUsage(beforeCpu),
      nodeRssBytes: process.memoryUsage.rss() };
  }
  return workloads;
}

async function main() {
  const replica = await MongoMemoryReplSet.create({ binary: { version: mongoVersion }, replSet: { count: 1 } });
  const results = [];
  try {
    for (const [tier, count] of (mixedOnly ? [['large', 30000]] : [['small', 1000], ['medium', 10000], ['large', 30000]])) {
      const measurements = {};
      // Reverse order on the middle tier to balance systematic run-order bias.
      for (const variant of tier === 'medium' ? ['prototype', 'baseline'] : ['baseline', 'prototype']) {
        const connection = await mongoose.createConnection(replica.getUri(), {
          dbName: `synthetic_upcoming_${tier}_${variant}`, autoIndex: false, autoCreate: false, maxPoolSize: maxWorkers + 2
        }).asPromise();
        try {
          const { db } = connection;
          await provisionFinanceSources(connection);
          await provisionEmployeeScheduling(connection);
          await db.collection('bookings').createIndex(BOOKING_OWNER_INDEX.key, { name: BOOKING_OWNER_INDEX.name });
          await seed(db, count);
          if (variant === 'prototype') await db.collection('visits').createIndex(prototypeIndex.key, { name: prototypeIndex.name });
          await db.admin().command({ fsync: 1 });
          const storage = await db.command({ collStats: 'visits' });
          measurements[variant] = {
            ...(await profileReads(db, tier)), ...(mixedOnly ? { mixed: await mixedWorkloads(connection) } : { writes: await profileWrites(connection) }),
            visitDocuments: storage.count, indexBytes: storage.totalIndexSize, indexSizes: storage.indexSizes
          };
        } finally { await connection.close(); }
      }
      assert.deepEqual(measurements.baseline.resultIdentity, measurements.prototype.resultIdentity);
      for (const variant of Object.values(measurements)) {
        delete variant.resultIdentity;
        for (const run of [...variant.reads, ...Object.values(variant.writes ?? {})]) assert.equal(run.samples, sampleCount, JSON.stringify(run.errors));
      }
      results.push({ tier, bookings: count, identicalOwnerCursorAndUpcoming: true, measurements });
    }
    console.log(JSON.stringify({ sourceSha: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
      node: process.version, mongoVersion, topology: 'disposable one-node WiredTiger replica set', cpuLogical: cpus().length,
      hostMemoryBytes: totalmem(), warmup, samplesPerRun: sampleCount, profile, prototypeIndex, results }, null, 2));
  } finally { await replica.stop(); }
}

await main();
