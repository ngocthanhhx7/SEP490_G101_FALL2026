import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { inspectBookingReadStorage, provisionBookingReadStorage } from '../../src/services/booking-read-storage.service.js';
import { assertRawOperationalValidation } from '../../src/services/raw-operational-validation.service.js';
import { assertFinanceSourceStorage, provisionFinanceSources } from '../../src/services/settlements/source-provisioning.js';
import { findOverlappingPetVisit } from '../../src/services/pet-schedule-occupancy.service.js';
import { provisionCustomerTierStorage } from '../../src/services/customer-tier-storage.service.js';
import { provisionGroomingStorage } from '../../src/services/grooming/grooming-storage.service.js';

const exec = promisify(execFile);
const [dump, restore] = process.argv.slice(2);
if (process.argv.length !== 4 || !isAbsolute(dump) || !isAbsolute(restore))
  throw new Error('Supply absolute paths to mongodump and mongorestore');

const mongooseOptions = { dbName: 'synthetic_archive_rehearsal', autoIndex: false, autoCreate: false };
const replicaOptions = { binary: { version: '8.0.34' }, replSet: { count: 1, storageEngine: 'wiredTiger' } };
const { BSON } = mongoose.mongo;
const digest = value => createHash('sha256').update(BSON.serialize({ value })).digest('hex');

async function tool(path, ...args) {
  try {
    return await exec(path, args, { timeout: 60000, windowsHide: true, maxBuffer: 1024 * 1024 });
  } catch (error) {
    // Child-process errors can carry URI arguments and dumps can include document values in diagnostics.
    throw new Error(`Database tool failed (${error.code ?? 'unknown'})`);
  }
}

async function snapshot(db) {
  const stores = await db.listCollections().toArray(), result = {};
  for (const { name, options } of stores.sort((a, b) => a.name.localeCompare(b.name))) {
    const collection = db.collection(name);
    const rows = await collection.find({}, { promoteValues: false }).sort({ _id: 1 }).toArray();
    const indexes = (await collection.indexes()).sort((a, b) => a.name.localeCompare(b.name));
    result[name] = { count: rows.length, data: digest(rows), metadata: digest({ options, indexes }) };
  }
  return result;
}

const directory = await mkdtemp(join(tmpdir(), 'pwc-synthetic-archive-'));
const archive = join(directory, 'database.archive.gz');
let sourceServer, restoreServer, source, restored;
try {
  sourceServer = await MongoMemoryReplSet.create(replicaOptions);
  restoreServer = await MongoMemoryReplSet.create(replicaOptions);
  source = await mongoose.createConnection(sourceServer.getUri(), mongooseOptions).asPromise();
  await provisionFinanceSources(source);
  await provisionCustomerTierStorage(source);
  await provisionGroomingStorage(source);
  const bookingRead = await inspectBookingReadStorage(source);
  await provisionBookingReadStorage({ connection: source, apply: true, expectedDigest: bookingRead.digest });
  const oid = () => new mongoose.Types.ObjectId();
  const [customerId, petId, bookingId, intentId, orderId] = Array.from({ length: 5 }, oid);
  const startAt = new Date('2026-12-20T02:00:00Z'), endAt = new Date('2026-12-20T03:00:00Z');
  const payments = source.db.collection('payments');
  const receipt = { bookingId, intentId, provider: 'PAYOS', providerEventId: 'synthetic-archive-event',
    providerTransactionReference: 'synthetic-archive-transfer', receivedAt: startAt, verifiedAt: startAt,
    state: 'VERIFIED', storageContractVersion: 1, version: 0, receiptMoney: { amountVnd: 90000, currency: 'VND' } };

  await source.db.collection('bookings').insertOne({ _id: bookingId, customerId, version: 0 });
  await source.db.collection('visits').insertOne({ bookingId, customerId, petIds: [String(petId)], startAt, endAt, state: 'SCHEDULED' });
  await source.db.collection('paymentintents').insertOne({ _id: intentId, bookingId, providerReference: 'synthetic-archive-intent' });
  await payments.insertOne(receipt);
  await source.db.collection('productorders').insertOne({ _id: orderId, customerId, total: 90000, paid: true });
  await source.db.collection('faultyproductclaims').insertOne({ orderId, status: 'REFUND_APPROVED',
    refundAmountVnd: 90000, compensationAmountVnd: 10000 });
  const validUntil = new Date('2099-01-01T00:00:00Z');
  const tier = { runId: 'synthetic-tier-run', customerId: String(customerId), expiresAt: validUntil,
    totals: { signedBsonLong: BSON.Long.fromString('9007199254740993'), exactDecimal: BSON.Decimal128.fromString('12.3400') } };
  await source.db.collection('customer_tier_results').insertOne(tier);
  await source.db.collection('groomingappointments').insertOne({ code: 'SYN-ARCHIVE', requestReceipt: { key: 'synthetic-recovery' },
    customerId, status: 'BOOKED', slot: { startAt, endAt },
    pets: [{ petId, reservedSitterId: oid(), durationMinutes: 60 }] });
  const before = await snapshot(source.db);

  await tool(dump, '--uri', sourceServer.getUri(), '--oplog', '--gzip', `--archive=${archive}`);
  await tool(restore, '--uri', restoreServer.getUri(), '--oplogReplay', '--gzip', `--archive=${archive}`);
  restored = await mongoose.createConnection(restoreServer.getUri(), mongooseOptions).asPromise();

  assert.deepEqual(await snapshot(restored.db), before);
  for (let pass = 0; pass < 2; pass++) {
    await provisionFinanceSources(restored);
    await provisionCustomerTierStorage(restored);
    await provisionGroomingStorage(restored);
  }
  assert.deepEqual(await snapshot(restored.db), before);
  await assertFinanceSourceStorage(restored);
  await assertRawOperationalValidation(restored.db);
  const col = name => restored.db.collection(name);
  assert.ok(await findOverlappingPetVisit(col, { petIds: [petId], startAt, endAt }));
  await assert.rejects(col('payments').updateOne({ bookingId }, { $set: { version: -1 } }), { code: 121 });
  await assert.rejects(col('payments').insertOne({ ...receipt, _id: oid(), providerEventId: 'second-event' }), { code: 11000 });
  await assert.rejects(col('customer_tier_results').insertOne({ ...tier, _id: oid() }), { code: 11000 });
  assert.ok((await col('customer_tier_results').indexes()).some(index =>
    index.name === 'customer_tier_result_expiry' && index.expireAfterSeconds === 0));
  assert.deepEqual(await snapshot(restored.db), before);
  const output = createHash('sha256');
  for await (const chunk of createReadStream(archive)) output.update(chunk);
  console.log(JSON.stringify({ state: 'PASS', mongo: replicaOptions.binary.version,
    dumpVersion: (await tool(dump, '--version')).stdout.split(/\r?\n/, 1)[0],
    restoreVersion: (await tool(restore, '--version')).stdout.split(/\r?\n/, 1)[0],
    archiveSha256: output.digest('hex'), restoredCollections: Object.keys(before).length,
    repeatProvision: 'unchanged', validatorAndUniqueIndex: 'enforced', legacyPetOverlap: 'detected' }, null, 2));
} finally {
  await Promise.allSettled([source?.close(), restored?.close()]);
  await Promise.allSettled([sourceServer?.stop(), restoreServer?.stop()]);
  try { await unlink(archive); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  await rmdir(directory);
}
