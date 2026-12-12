import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { loadConfig } from '../../src/config/environment.js';

// Read-only audit for UC-60 legacy grooming VietQR appointments that lack
// shopPayments and payment.payosOrderCode while having a VERIFIED PAYOS row in
// payments that buildExistingLedger cannot link by order code or intent.
export function parseAuditArgs(argv = process.argv.slice(2)) {
  let readOnlyAck = false;
  let mongoUri = null;
  let dbName = null;
  for (const arg of argv) {
    if (arg === '--read-only-ack') {
      readOnlyAck = true;
    } else if (arg.startsWith('--mongo-uri=')) {
      mongoUri = arg.slice('--mongo-uri='.length);
    } else if (arg.startsWith('--db=')) {
      dbName = arg.slice('--db='.length);
    } else {
      throw new Error('AUDIT_ARGUMENTS_INVALID');
    }
  }
  if (!readOnlyAck) throw new Error('AUDIT_READ_ONLY_ACK_REQUIRED');
  return { readOnlyAck, mongoUri, dbName };
}

export async function auditGroomingLegacyVietQrLinks(db, { maxTimeMS = 5000 } = {}) {
  const candidates = await db.collection('groomingappointments').find({
    'payment.method': 'VIETQR',
    $and: [
      { $or: [{ shopPayments: { $exists: false } }, { shopPayments: null }, { shopPayments: { $size: 0 } }] },
      { $or: [{ 'payment.payosOrderCode': { $exists: false } }, { 'payment.payosOrderCode': null }, { 'payment.payosOrderCode': '' }] }
    ]
  }, {
    projection: { _id: 1, code: 1, 'payment.providerTransactionReference': 1 },
    maxTimeMS
  }).toArray();

  if (!candidates.length) return { count: 0, codes: [] };

  const candidateIds = candidates.map(doc => doc._id);
  const verifiedPayments = await db.collection('payments').find({
    groomingAppointmentId: { $in: candidateIds },
    provider: 'PAYOS',
    state: 'VERIFIED',
    counterReceiptId: null
  }, {
    projection: { _id: 1, groomingAppointmentId: 1, providerTransactionReference: 1 },
    maxTimeMS
  }).toArray();

  const paymentsByAppointment = new Map();
  for (const row of verifiedPayments) {
    const key = String(row.groomingAppointmentId);
    const list = paymentsByAppointment.get(key) ?? [];
    list.push(row);
    paymentsByAppointment.set(key, list);
  }

  const codes = [];
  for (const doc of candidates) {
    const rows = paymentsByAppointment.get(String(doc._id)) ?? [];
    if (!rows.length) continue;
    const directRef = typeof doc.payment?.providerTransactionReference === 'string'
      && doc.payment.providerTransactionReference.trim()
      ? doc.payment.providerTransactionReference.trim()
      : null;
    const hasUnlinkedVerifiedPayment = rows.some(row => {
      const ref = typeof row.providerTransactionReference === 'string'
        ? row.providerTransactionReference.trim()
        : '';
      return !directRef || !ref || directRef !== ref;
    });
    if (hasUnlinkedVerifiedPayment) {
      codes.push(doc.code ?? String(doc._id));
    }
  }
  codes.sort((a, b) => a.localeCompare(b));
  return { count: codes.length, codes };
}

export async function runAuditCli(argv = process.argv.slice(2), env = process.env) {
  const { mongoUri, dbName } = parseAuditArgs(argv);
  const config = loadConfig({
    ...env,
    ...(mongoUri !== null ? { MONGO_URI: mongoUri } : {}),
    ...(dbName !== null ? { MONGO_DB: dbName } : {})
  });
  mongoose.set('autoCreate', false);
  mongoose.set('autoIndex', false);
  const connection = await mongoose.createConnection(config.mongoUri, {
    dbName: config.database,
    autoCreate: false,
    autoIndex: false,
    bufferCommands: false,
    maxPoolSize: 2,
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 5000
  }).asPromise();
  try {
    const result = await auditGroomingLegacyVietQrLinks(connection.db);
    return { at: new Date().toISOString(), readOnly: true, ...result };
  } finally {
    await connection.close();
  }
}

const isEntrypoint = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  try {
    const report = await runAuditCli(process.argv.slice(2), process.env);
    console.log(JSON.stringify(report));
  } catch (error) {
    const code = /^AUDIT_[A-Z_]+$/.test(error?.message ?? '')
      ? error.message
      : 'AUDIT_GROOMING_LEGACY_VIETQR_FAILED';
    console.error(JSON.stringify({ state: 'STOPPED', readOnly: true, code }));
    process.exitCode = 1;
  }
}
