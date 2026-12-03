import { performance } from 'node:perf_hooks';
import { execFileSync } from 'node:child_process';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { groomingUnpaidMongoFilter, hasUnpaidGrooming, isGroomingAppointmentUnpaid } from '../../src/services/grooming/grooming-unpaid.service.js';
import { provisionGroomingStorage } from '../../src/services/grooming/grooming-storage.service.js';

const MONGO_VERSION = '8.0.34';
const WARMUP = 10;
const SAMPLES = 100;
const owner = new mongoose.Types.ObjectId('000000000000000000000001');
const otherOwner = new mongoose.Types.ObjectId('000000000000000000000002');
const date = new Date('2026-11-01T08:00:00.000Z');
const baselineFilter = { customerId: owner, handedBackAt: { $type: 'date' } };
const baselineProjection = {
  status: 1, handedBackAt: 1, 'pricing.totalVnd': 1, 'payment.amountVnd': 1, 'prepaid.amountVnd': 1,
  createdChannel: 1, 'pets.surchargeVnd': 1, 'pets.surchargeConsent': 1
};

function row(number, customerId, amountVnd = 100000) {
  const code = `GROOMING-BENCHMARK-${number}`;
  return {
    customerId, handedBackAt: date, status: amountVnd === 100000 ? 'HANDED_BACK_PAID' : 'CHECKED_IN', slot: { startAt: new Date(+date + number * 60000) },
    pricing: { totalVnd: 100000 }, payment: { amountVnd }, code, requestReceipt: { key: code }
  };
}

async function baseline(collection) {
  const rows = await collection.find(baselineFilter, {
    projection: baselineProjection, maxTimeMS: 2000
  }).limit(201).toArray();
  if (rows.length > 200) return 'GROOMING_PAYMENT_REVIEW_REQUIRED';
  return rows.some(item => isGroomingAppointmentUnpaid(item, { requireHandedBack: false }));
}

function planStats(explain) {
  const { nReturned, totalKeysExamined, totalDocsExamined, executionTimeMillis } = explain.executionStats;
  const stages = [];
  const indexNames = [];
  function visit(value) {
    if (!value || typeof value !== 'object') return;
    if (typeof value.stage === 'string') stages.push(value.stage);
    if (typeof value.indexName === 'string') indexNames.push(value.indexName);
    for (const child of Object.values(value)) visit(child);
  }
  visit(explain.queryPlanner.winningPlan);
  return { nReturned, totalKeysExamined, totalDocsExamined, executionTimeMillis,
    stages: [...new Set(stages)], indexes: [...new Set(indexNames)] };
}

async function runCase(conn, collection, scenario, expected) {
  const candidateFilter = { customerId: owner, ...groomingUnpaidMongoFilter() };
  const paths = [
    { name: 'baseline', run: () => baseline(collection), samples: [],
      explain: () => collection.find(baselineFilter, { projection: baselineProjection }).limit(201).explain('executionStats') },
    { name: 'candidate', run: () => hasUnpaidGrooming(conn, owner), samples: [],
      explain: () => collection.find(candidateFilter, { projection: { _id: 1 } }).limit(1).explain('executionStats') }
  ];
  for (let i = 0; i < WARMUP + SAMPLES; i++) {
    const order = i % 2 ? paths.toReversed() : paths;
    for (const path of order) {
      const start = performance.now();
      path.result = await path.run();
      if (i >= WARMUP) path.samples.push(performance.now() - start);
    }
  }
  if (paths[1].result !== expected) throw new Error(`Unexpected candidate result for ${scenario}`);
  const comparison = [];
  for (const path of paths) {
    const samples = path.samples.toSorted((a, b) => a - b);
    const percentile = p => samples[Math.ceil(p * samples.length) - 1];
    comparison.push({
      path: path.name, result: path.result, p50Ms: percentile(0.50), p95Ms: percentile(0.95),
      sequentialOpsPerSecond: samples.length * 1000 / samples.reduce((total, sample) => total + sample, 0),
      explain: planStats(await path.explain()), rawLatencyMs: path.samples
    });
  }
  return { scenario, comparison };
}

async function main() {
  const replica = await MongoMemoryReplSet.create({ binary: { version: MONGO_VERSION }, replSet: { count: 1 } });
  let connection;
  try {
    connection = await mongoose.createConnection(replica.getUri(), {
      dbName: 'synthetic_benchmark_grooming_payment_history', autoCreate: false, autoIndex: false
    }).asPromise();
    await provisionGroomingStorage(connection);
    await provisionGroomingStorage(connection);
    const collection = connection.db.collection('groomingappointments');
    await collection.insertMany(Array.from({ length: 11000 }, (_, index) => row(index + 1, index < 1000 ? owner : otherOwner)));
    const scenarios = [await runCase(connection, collection, '1000 fully paid', false)];
    await collection.insertOne(row(0, owner, 90000));
    scenarios.push(await runCase(connection, collection, 'older unpaid after 1000 fully paid', true));
    const build = await connection.db.command({ buildInfo: 1 });
    const indexes = (await collection.indexes()).map(({ name, key }) => ({ name, key }));
    const baseSha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    console.log(JSON.stringify({
      baseSha, node: process.version, mongoose: mongoose.version, mongo: build.version,
      topology: '1-node WiredTiger replica set', warmupPerPathPerScenario: WARMUP,
      samplesPerPathPerScenario: SAMPLES, concurrency: 1, unrelatedAppointments: 10000, indexes, scenarios
    }, null, 2));
  } finally {
    try { await connection?.close(); }
    finally { await replica.stop(); }
  }
}

await main();
