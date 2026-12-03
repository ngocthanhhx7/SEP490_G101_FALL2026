import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { provisionEmployeeScheduling } from '../../src/services/employee-scheduling/scheduling-storage.service.js';
import { findOverlappingPetVisit } from '../../src/services/pet-schedule-occupancy.service.js';
import { financeSourceIndexes, provisionFinanceSources } from '../../src/services/settlements/source-provisioning.js';

const mongoVersion = '8.0.34';
const documentCount = 24000;
const petCount = 2000;
const reads = 30;
const readWarmups = 5;
const writes = 10;
const writeBatchSize = 100;
const hour = 3600000;
const center = Date.parse('2026-12-08T02:00:00Z');
const makeId = n => new mongoose.Types.ObjectId(n.toString(16).padStart(24, '0'));
const [, indexKeys, indexOptions] = financeSourceIndexes.find(([, , options]) => options.name === 'pet_schedule_overlap');
const percentile = (samples, fraction) => [...samples].sort((a, b) => a - b)[Math.ceil(samples.length * fraction) - 1];
const measurements = samples => ({ p50Ms: percentile(samples, 0.50), p95Ms: percentile(samples, 0.95) });
const replica = await MongoMemoryReplSet.create({ binary: { version: mongoVersion }, replSet: { count: 1 } });
let connection;
try {
  connection = await mongoose.createConnection(replica.getUri(), {
    dbName: 'synthetic_pet_overlap', autoIndex: false, autoCreate: false
  }).asPromise();
  await provisionFinanceSources(connection);
  await provisionEmployeeScheduling(connection);
  const col = name => connection.db.collection(name);
  const visits = col('visits');
  await visits.dropIndex(indexOptions.name);
  const baselineRows = Array.from({ length: documentCount }, (_, n) => {
    const startAt = new Date(center + (Math.floor(n / petCount) - 6) * hour);
    const pet = makeId(n % petCount);
    return { _id: makeId(n), bookingId: pet, petIds: [n % 2 ? String(pet) : pet],
      startAt, endAt: new Date(+startAt + hour), state: n % 15 ? 'SCHEDULED' : 'CANCELLED' };
  });
  await visits.insertMany(baselineRows);
  const interval = { startAt: new Date(center), endAt: new Date(center + hour) };
  const scenarios = [
    { label: 'overlap with existing pet', pet: makeId(1), expected: 1 },
    { label: 'no overlap with absent pet', pet: makeId(documentCount + 1), expected: 0 }
  ];
  const writeRows = baselineRows.slice(0, writeBatchSize).map((row, i) => ({ ...row, _id: makeId(documentCount + 10 + i) }));
  const removeSample = { _id: { $in: writeRows.map(row => row._id) } };
  const result = [];
  for (const stage of ['baseline', 'candidate']) {
    if (stage === 'candidate') await visits.createIndex(indexKeys, indexOptions);
    await connection.db.admin().command({ fsync: 1 });
    const storage = await connection.db.command({ collStats: 'visits' });
    const queryRuns = [];
    for (const { label, pet, expected } of scenarios) {
      const samples = [];
      for (let i = 0; i < readWarmups + reads; i++) {
        const start = performance.now();
        const match = await findOverlappingPetVisit(col, { ...interval, petIds: [pet] });
        const duration = performance.now() - start;
        assert.equal(Number(Boolean(match)), expected);
        if (i >= readWarmups) samples.push(duration);
      }
      const plan = await visits.find({
        petIds: { $in: [pet, String(pet)] }, state: { $nin: ['CANCELLED', 'SUPERSEDED'] },
        startAt: { $lt: interval.endAt }, endAt: { $gt: interval.startAt }
      }, { projection: { petIds: 1 }, maxTimeMS: 2000 }).limit(1).explain('executionStats');
      const { nReturned, totalKeysExamined, totalDocsExamined } = plan.executionStats;
      const indexNames = [...new Set(Array.from(JSON.stringify(plan.queryPlanner.winningPlan)
        .matchAll(/"indexName":"([^"]+)"/g), match => match[1]))];
      queryRuns.push({ label, nReturned, totalKeysExamined, totalDocsExamined, indexNames, ...measurements(samples) });
    }
    const writeSamples = [];
    for (let i = 0; i < writes; i++) {
      const start = performance.now();
      await visits.insertMany(writeRows);
      writeSamples.push(performance.now() - start);
      await visits.deleteMany(removeSample);
    }
    result.push({ stage, queryRuns, indexBytes: storage.totalIndexSize, indexSizes: storage.indexSizes,
      insertBatch: measurements(writeSamples) });
  }
  console.log(JSON.stringify({
    mongoVersion, topology: 'disposable one-node replica set', documentCount, petCount, reads, readWarmups,
    writes, writeBatchSize, concurrency: 1, indexKeys, result
  }, null, 2));
} finally {
  await connection?.close();
  await replica.stop();
}
