import { execFile } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose, { Types } from 'mongoose';
import {
  auditGroomingLegacyVietQrLinks,
  parseAuditArgs
} from '../../scripts/database/audit-grooming-legacy-vietqr-links.js';

const execFileAsync = promisify(execFile);
const scriptPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../scripts/database/audit-grooming-legacy-vietqr-links.js');
const dbName = 'synthetic_uc60_legacy_vietqr_audit';
const oid = () => new Types.ObjectId();

let replica, connection;
const col = name => connection.db.collection(name);

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName }).asPromise();
  for (const name of ['groomingappointments', 'payments', 'paymentintents', 'users']) {
    await connection.db.createCollection(name);
  }
}, 600000);

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
}, 30000);

beforeEach(async () => {
  for (const name of ['groomingappointments', 'payments', 'paymentintents', 'users']) {
    await col(name).deleteMany({});
  }
});

async function snapshotCounts() {
  return {
    groomingappointments: await col('groomingappointments').countDocuments(),
    payments: await col('payments').countDocuments(),
    paymentintents: await col('paymentintents').countDocuments(),
    users: await col('users').countDocuments()
  };
}

async function seedDataset() {
  const customerId = oid();
  await col('users').insertOne({
    _id: customerId,
    displayName: 'Nguyễn Minh Khách',
    email: 'private-customer@example.test',
    phone: '0901234567'
  });

  // 1. Matches: missing shopPayments, VIETQR, no payosOrderCode, VERIFIED PAYOS payment without direct ref.
  const matchMissingShop = oid();
  await col('groomingappointments').insertOne({
    _id: matchMissingShop, code: 'GR-2002', customerId,
    payment: { method: 'VIETQR', amountVnd: 100000, paidAt: new Date('2026-12-01T03:00:00Z') }
  });
  await col('payments').insertOne({
    _id: oid(), groomingAppointmentId: matchMissingShop, provider: 'PAYOS', state: 'VERIFIED',
    providerTransactionReference: 'BANK-UNLINKED-2002'
  });

  // 2. Matches: empty shopPayments: [], VIETQR, blank payosOrderCode, VERIFIED PAYOS payment.
  const matchEmptyShop = oid();
  await col('groomingappointments').insertOne({
    _id: matchEmptyShop, code: 'GR-2001', customerId, shopPayments: [],
    payment: { method: 'VIETQR', amountVnd: 150000, payosOrderCode: '', paidAt: new Date('2026-12-01T04:00:00Z') }
  });
  await col('payments').insertOne({
    _id: oid(), groomingAppointmentId: matchEmptyShop, provider: 'PAYOS', state: 'VERIFIED',
    providerTransactionReference: 'BANK-UNLINKED-2001'
  });

  // 3. Excluded: already has non-empty shopPayments.
  const hasShop = oid();
  await col('groomingappointments').insertOne({
    _id: hasShop, code: 'GR-3001', customerId,
    shopPayments: [{ paymentId: 'vietqr:1', method: 'VIETQR', amountVnd: 100000, paidAt: new Date('2026-12-01T05:00:00Z') }],
    payment: { method: 'VIETQR', amountVnd: 100000 }
  });
  await col('payments').insertOne({
    _id: oid(), groomingAppointmentId: hasShop, provider: 'PAYOS', state: 'VERIFIED',
    providerTransactionReference: 'BANK-SHOP-3001'
  });

  // 4. Excluded: payment.method === 'CASH'.
  const cashOnly = oid();
  await col('groomingappointments').insertOne({
    _id: cashOnly, code: 'GR-3002', customerId, shopPayments: [],
    payment: { method: 'CASH', amountVnd: 100000 }
  });
  await col('payments').insertOne({
    _id: oid(), groomingAppointmentId: cashOnly, provider: 'PAYOS', state: 'VERIFIED',
    providerTransactionReference: 'BANK-CASH-3002'
  });

  // 5. Excluded: has payment.payosOrderCode (can be linked by order code / intent).
  const hasOrderCode = oid();
  await col('groomingappointments').insertOne({
    _id: hasOrderCode, code: 'GR-3003', customerId, shopPayments: [],
    payment: { method: 'VIETQR', amountVnd: 100000, payosOrderCode: '99887766' }
  });
  await col('payments').insertOne({
    _id: oid(), groomingAppointmentId: hasOrderCode, provider: 'PAYOS', state: 'VERIFIED',
    payosOrderCode: '99887766', providerTransactionReference: 'BANK-LINKED-3003'
  });

  // 6. Excluded: payment already stores matching direct providerTransactionReference.
  const hasDirectRef = oid();
  await col('groomingappointments').insertOne({
    _id: hasDirectRef, code: 'GR-3004', customerId, shopPayments: [],
    payment: { method: 'VIETQR', amountVnd: 100000, providerTransactionReference: 'BANK-DIRECT-3004' }
  });
  await col('payments').insertOne({
    _id: oid(), groomingAppointmentId: hasDirectRef, provider: 'PAYOS', state: 'VERIFIED',
    providerTransactionReference: 'BANK-DIRECT-3004'
  });

  // 7. Excluded: only RECONCILIATION_REQUIRED (not VERIFIED) payment row.
  const onlyRecon = oid();
  await col('groomingappointments').insertOne({
    _id: onlyRecon, code: 'GR-3005', customerId, shopPayments: [],
    payment: { method: 'VIETQR', amountVnd: 100000 }
  });
  await col('payments').insertOne({
    _id: oid(), groomingAppointmentId: onlyRecon, provider: 'PAYOS', state: 'RECONCILIATION_REQUIRED',
    providerTransactionReference: 'BANK-RECON-3005'
  });

  // 8. Excluded: only counter basket prepayment row (counterReceiptId present).
  const counterBasket = oid();
  await col('groomingappointments').insertOne({
    _id: counterBasket, code: 'GR-3006', customerId, shopPayments: [],
    payment: { method: 'VIETQR', amountVnd: 100000 }
  });
  await col('payments').insertOne({
    _id: oid(), groomingAppointmentId: counterBasket, provider: 'PAYOS', state: 'VERIFIED',
    counterReceiptId: 'ctr-receipt-1', providerTransactionReference: 'BANK-CTR-3006'
  });

  // 9. Excluded: no verified payments row at all.
  await col('groomingappointments').insertOne({
    _id: oid(), code: 'GR-3007', customerId, shopPayments: [],
    payment: { method: 'VIETQR', amountVnd: 100000 }
  });
}

describe('audit-grooming-legacy-vietqr-links read-only diagnostic', () => {
  test('counts only unlinked legacy VIETQR appointments with VERIFIED PAYOS receipts and performs zero writes', async () => {
    await seedDataset();
    const countsBefore = await snapshotCounts();
    const docsBefore = await col('groomingappointments').find({}).sort({ code: 1 }).toArray();

    const result = await auditGroomingLegacyVietQrLinks(connection.db);
    expect(result).toEqual({ count: 2, codes: ['GR-2001', 'GR-2002'] });

    const { stdout } = await execFileAsync(process.execPath, [
      scriptPath,
      '--read-only-ack',
      `--mongo-uri=${replica.getUri()}`,
      `--db=${dbName}`
    ], { env: { ...process.env, NODE_ENV: 'test' } });

    const parsed = JSON.parse(stdout);
    expect(parsed).toMatchObject({ readOnly: true, count: 2, codes: ['GR-2001', 'GR-2002'] });
    expect(stdout).not.toContain('Nguyễn Minh Khách');
    expect(stdout).not.toContain('private-customer@example.test');
    expect(stdout).not.toContain('0901234567');

    expect(await snapshotCounts()).toEqual(countsBefore);
    expect(await col('groomingappointments').find({}).sort({ code: 1 }).toArray()).toEqual(docsBefore);
  });

  test('refuses to run without --read-only-ack or with unknown arguments', async () => {
    expect(() => parseAuditArgs([])).toThrow('AUDIT_READ_ONLY_ACK_REQUIRED');
    expect(() => parseAuditArgs(['--read-only-ack', '--apply'])).toThrow('AUDIT_ARGUMENTS_INVALID');

    await expect(execFileAsync(process.execPath, [
      scriptPath,
      `--mongo-uri=${replica.getUri()}`,
      `--db=${dbName}`
    ], { env: { ...process.env, NODE_ENV: 'test' } })).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('AUDIT_READ_ONLY_ACK_REQUIRED')
    });
  });
});
