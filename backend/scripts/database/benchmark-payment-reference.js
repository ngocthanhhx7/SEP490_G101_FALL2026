import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { provisionFinanceSources } from '../../src/services/settlements/source-provisioning.js';

const mongoVersion = '8.0.34';
const rows = 12000;
const warmup = 8;
const samples = 64;
const clients = 4;
const prototype = { key: { providerTransactionReference: 1, provider: 1 }, name: 'benchmark_all_state_reference' };
const reference = index => `synthetic-transfer-${index}`;
const oid = value => new mongoose.Types.ObjectId(value.toString(16).padStart(24, '0'));
const receivedAt = new Date('2026-12-10T00:00:00Z');
const projection = { _id: 1 };

function payment(index) {
  const verified = index % 10 !== 0;
  return {
    _id: oid(index), bookingId: oid(index + rows), intentId: oid(index + 2 * rows), provider: 'PAYOS',
    providerEventId: `synthetic-event-${index}`, providerTransactionReference: reference(index),
    state: verified ? 'VERIFIED' : 'RECONCILIATION_REQUIRED',
    receivedAt, ...(verified ? { verifiedAt: receivedAt } : {}),
    receiptMoney: { currency: 'VND', amountVnd: 100000 }, version: 0, storageContractVersion: 1
  };
}

async function latency(operation) {
  for (let i = 0; i < warmup; i++) await operation(i);
  const observed = [];
  const start = performance.now();
  await Promise.all(Array.from({ length: clients }, async (_, client) => {
    for (let i = client; i < samples; i += clients) {
      const began = performance.now();
      await operation(warmup + i);
      observed.push(performance.now() - began);
    }
  }));
  observed.sort((left, right) => left - right);
  const percentile = fraction => observed[Math.ceil(samples * fraction) - 1];
  return { p50Ms: percentile(0.50), p95Ms: percentile(0.95), p99Ms: percentile(0.99), samples,
    opsPerSecond: samples * 1000 / (performance.now() - start) };
}

function plan(explain) {
  const { nReturned, totalDocsExamined, totalKeysExamined } = explain.executionStats;
  const indexNames = JSON.stringify(explain.queryPlanner.winningPlan).matchAll(/"indexName":"([^"]+)"/g);
  return { nReturned, totalDocsExamined, totalKeysExamined, winningIndexes: [...new Set(Array.from(indexNames, match => match[1]))] };
}

const replica = await MongoMemoryReplSet.create({ binary: { version: mongoVersion }, replSet: { count: 1 } });
const results = {};
try {
  for (const variant of ['phase-1', 'prototype']) {
    const connection = await mongoose.createConnection(replica.getUri(), {
      dbName: `synthetic_reference_${variant.replace('-', '_')}`, autoCreate: false, autoIndex: false
    }).asPromise();
    try {
      await provisionFinanceSources(connection);
      const payments = connection.db.collection('payments');
      for (let start = 1; start <= rows; start += 1000) {
        const batch = Array.from({ length: Math.min(rows + 1 - start, 1000) }, (_, offset) => payment(start + offset));
        await payments.insertMany(batch);
      }
      if (variant === 'prototype') await payments.createIndex(prototype.key, { name: prototype.name });
      await connection.db.admin().command({ fsync: 1 });
      const storage = await connection.db.command({ collStats: 'payments' });
      const cases = [
        { name: 'late-existing', index: rows, expected: oid(rows) },
        { name: 'verified-existing', index: rows - 1, expected: oid(rows - 1) },
        { name: 'missing', index: rows + 1, expected: undefined }
      ];
      const reads = [];
      for (const { name, index, expected } of cases) {
        const predicate = { provider: 'PAYOS', providerTransactionReference: reference(index) };
        if (name === 'late-existing') assert.equal(await payments.findOne({ ...predicate, state: 'VERIFIED' }, { projection }), null);
        reads.push({ name, ...await latency(async () => {
          const found = await payments.findOne(predicate, { projection, maxTimeMS: 5000 });
          assert.equal(found?._id.toString(), expected?.toString());
        }), explain: plan(await payments.find(predicate, { projection }).limit(1).explain('executionStats')) });
      }
      const verified = payment(rows - 1);
      const late = payment(rows);
      await assert.rejects(payments.insertOne({ ...verified, _id: oid(rows * 8) }), { code: 11000 });
      await assert.rejects(payments.insertOne({ ...verified, _id: oid(rows * 8 + 1), bookingId: oid(rows * 9),
        providerEventId: 'synthetic-different-event' }), { code: 11000 });
      const attempts = await Promise.allSettled([0, 1].map(i => payments.insertOne({
        ...verified, _id: oid(rows * 8 + 2 + i), bookingId: oid(rows * 9 + 1 + i),
        providerEventId: 'synthetic-bank-race-' + i, providerTransactionReference: 'synthetic-bank-race'
      })));
      assert.equal(attempts.filter(row => row.status === 'fulfilled').length, 1);
      assert.equal(attempts.find(row => row.status === 'rejected').reason.code, 11000);
      assert.equal((await payments.findOne({ provider: late.provider, providerTransactionReference: late.providerTransactionReference })).state,
        'RECONCILIATION_REQUIRED');
      const inserts = await latency(i => payments.insertOne(payment(5 * rows + i)));
      assert.equal(await payments.countDocuments(), rows + warmup + samples + 1);
      results[variant] = { reads, inserts, indexSizes: storage.indexSizes };
    } finally { await connection.close(); }
  }
  console.log(JSON.stringify({ sourceSha: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    node: process.version, mongoVersion, topology: 'disposable one-node WiredTiger replica set', rows,
    clients, warmup, samples, prototype, results }, null, 2));
} finally { await replica.stop(); }
