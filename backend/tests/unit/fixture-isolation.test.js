import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, jest, test } from '@jest/globals';
import { Types } from 'mongoose';
import { createContactDelivery } from '../../src/services/contact-delivery.service.js';
import {
  FIXTURE_EMAIL_SKIP_CODE,
  hasSimulatedPaymentData,
  isFixtureContactEmail,
  isFixtureContactPhone,
  isFixtureDeliveryCommand,
  isFixtureKey,
  isSimulatedReference
} from '../../src/services/fixture-isolation.service.js';
import { createMongoCustomerTierRepository } from '../../src/services/mongo-customer-tier.repository.js';
import { createDomainNotifications } from '../../src/services/notifications/domain-notifications.service.js';
import { createR2PrivateMedia } from '../../src/services/r2-private-media.service.js';
import { batchManifestDigest } from '../../src/services/coursework-customer-name-batch.service.js';
import { verifyBatchApproval } from '../../scripts/deployment/batch-a-approval.js';
import {
  canonicalUnifiedApprovalBytes,
  unifiedAuthorization,
  verifyUnifiedApproval
} from '../../scripts/deployment/unified-migration-approval.js';
import { createDayOffRequestRepository } from '../../src/services/employee-scheduling/day-off-request.repository.js';
import { createDayOffReviewService } from '../../src/services/employee-scheduling/day-off-review.service.js';
import { createEmployeeDispatchService } from '../../src/services/employee-scheduling/employee-dispatch.service.js';
import { createProductRatingService } from '../../src/services/product-sales/product-rating.service.js';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString('utf8');
const signBytes = (payload) => sign(null, payload, privateKey).toString('base64url');
const digestHex = 'a'.repeat(64);
const revHex = 'b'.repeat(40);
const opHex = 'c'.repeat(24);
const appHex = 'd'.repeat(32);
const bkpHex = 'e'.repeat(64);

test('fixture isolation predicates identify synthetic contacts and simulated markers only', () => {
  expect(isFixtureKey('hanoi-coursework-2026-10-30-v1:customer-1')).toBe(true);
  expect(isFixtureKey('')).toBe(false);
  expect(isFixtureContactEmail('sitter-1@pawworld-demo.example')).toBe(true);
  expect(isFixtureContactEmail('unknown@unknown.invalid')).toBe(true);
  expect(isFixtureContactEmail('ngocthanhhx7@gmail.com')).toBe(false);
  expect(isSimulatedReference('COURSEWORK_SIMULATION_ONLY:order-1')).toBe(true);
  expect(isSimulatedReference('PAYOS-123456')).toBe(false);
  expect(hasSimulatedPaymentData({ payment: { receipts: [{ providerTransactionReference: 'COURSEWORK_SIMULATION_ONLY:r1' }] } })).toBe(true);
  expect(hasSimulatedPaymentData({ payment: { receipts: [{ providerTransactionReference: 'REAL-TX-1' }] } })).toBe(false);
});

test('createContactDelivery short-circuits synthetic fixture emails while routing real OTP contacts', async () => {
  const email = { send: jest.fn(async () => ({ status: 'ACCEPTED' })) };
  const sms = { send: jest.fn(async () => ({ status: 'ACCEPTED' })) };
  const fallback = { send: jest.fn(async () => ({ status: 'SKIPPED' })) };
  const delivery = createContactDelivery({ email, sms, fallback });

  await expect(delivery.send({ channel: 'EMAIL', kind: 'OTP', to: 'customer-1@pawworld-demo.example' }))
    .resolves.toEqual({ status: 'ACCEPTED', skipped: true, code: FIXTURE_EMAIL_SKIP_CODE });
  expect(email.send).not.toHaveBeenCalled();

  await expect(delivery.send({ channel: 'EMAIL', kind: 'OTP', to: 'controlled.demo@gmail.com' }))
    .resolves.toEqual({ status: 'ACCEPTED' });
  expect(email.send).toHaveBeenCalledTimes(1);
});

test('R2 media adapter allows reading fixture-private-images/ for private-images only and blocks uploads there', async () => {
  const fakeClient = {
    send: jest.fn(async () => ({
      ContentType: 'image/jpeg',
      ContentLength: 3,
      Body: (async function* () { yield Buffer.from([1, 2, 3]); }())
    }))
  };
  const r2Config = {
    bucket: 'pwc-private-production',
    endpoint: 'https://acc.r2.cloudflarestorage.com',
    credentials: { accessKeyId: 'testkey', secretAccessKey: 'testsecret' }
  };
  const privateMedia = createR2PrivateMedia({ config: r2Config, client: fakeClient });
  const signingMedia = createR2PrivateMedia({ config: r2Config });

  await expect(privateMedia.upload({
    storageRef: `fixture-private-images/${digestHex}`,
    body: Buffer.from([1]),
    contentType: 'image/jpeg'
  })).rejects.toThrow('Invalid private media reference');

  const readRes = await privateMedia.read({ storageRef: `fixture-private-images/${digestHex}` });
  expect(readRes.contentType).toBe('image/jpeg');
  const capability = await signingMedia.createReadCapability({ storageRef: `fixture-private-images/${digestHex}` });
  expect(capability.url).toContain(`fixture-private-images/${digestHex}`);

  const applicantDocs = createR2PrivateMedia({
    config: r2Config,
    keyPrefix: 'applicant-documents',
    client: fakeClient
  });
  await expect(applicantDocs.read({ storageRef: `fixture-private-images/${digestHex}` }))
    .rejects.toThrow('Invalid private media reference');
});

test('verifyUnifiedApproval and verifyBatchApproval enforce Ed25519 signature, scope, and TTL', () => {
  const now = 1_796_500_000_000;
  const approval = {
    operationId: 'PWC-UNIFIED-BATCH-4',
    mode: 'apply',
    database: 'paw_world_care',
    batchId: 'batch-4',
    manifestDigest: digestHex,
    sourceRevision: revHex,
    operatorId: opHex,
    approvalId: appHex,
    issuedAt: now - 1000,
    expiresAt: now + 10 * 60 * 1000,
    backupSha256: bkpHex
  };
  const signature = signBytes(canonicalUnifiedApprovalBytes(approval));
  expect(verifyUnifiedApproval({
    approval,
    signature,
    ownerPublicKey: publicPem,
    database: 'paw_world_care',
    revision: revHex,
    mode: 'apply',
    batchId: 'batch-4',
    operationId: 'PWC-UNIFIED-BATCH-4',
    manifestDigest: digestHex,
    now
  })).toMatch(/^[a-f0-9]{64}$/);

  expect(() => verifyUnifiedApproval({
    approval: { ...approval, batchId: 'batch-5' },
    signature,
    ownerPublicKey: publicPem,
    database: 'paw_world_care',
    revision: revHex,
    mode: 'apply',
    batchId: 'batch-4',
    operationId: 'PWC-UNIFIED-BATCH-4',
    manifestDigest: digestHex,
    now
  })).toThrow('MANIFEST_APPROVAL_REQUIRED');

  expect(() => verifyUnifiedApproval({
    approval,
    signature,
    ownerPublicKey: publicPem,
    database: 'paw_world_care',
    revision: revHex,
    mode: 'apply',
    batchId: 'batch-4',
    operationId: 'PWC-UNIFIED-BATCH-4',
    manifestDigest: digestHex,
    now: approval.expiresAt + 1
  })).toThrow('MANIFEST_APPROVAL_REQUIRED');

  const batchFields = ['operationId', 'mode', 'database', 'manifestDigest', 'sourceRevision',
    'operatorId', 'approvalId', 'issuedAt', 'expiresAt', 'backupSha256'];
  const batchApproval = {
    operationId: 'PWC-A-RENAME-21',
    mode: 'apply',
    database: 'paw_world_care',
    manifestDigest: batchManifestDigest,
    sourceRevision: revHex,
    operatorId: opHex,
    approvalId: appHex,
    issuedAt: now - 1000,
    expiresAt: now + 10 * 60 * 1000,
    backupSha256: bkpHex
  };
  const batchSig = signBytes(Buffer.from(JSON.stringify(Object.fromEntries(batchFields.map(f => [f, batchApproval[f]])))));
  expect(verifyBatchApproval({
    approval: batchApproval,
    signature: batchSig,
    ownerPublicKey: publicPem,
    database: 'paw_world_care',
    revision: revHex,
    mode: 'apply',
    now
  })).toMatch(/^[a-f0-9]{64}$/);
});

function readPath(doc, dottedPath) {
  let current = [doc];
  for (const part of dottedPath.split('.')) {
    const next = [];
    for (const item of current) {
      if (item === null || item === undefined) continue;
      if (Array.isArray(item)) {
        for (const el of item) {
          if (el && typeof el === 'object' && Object.hasOwn(el, part)) next.push(el[part]);
        }
      } else if (typeof item === 'object' && Object.hasOwn(item, part)) {
        next.push(item[part]);
      }
    }
    current = next;
  }
  return current.length === 0 ? [undefined] : current;
}

function matchCondition(valList, cond) {
  const flat = valList.flatMap(v => (Array.isArray(v) ? v : [v]));
  if (cond instanceof RegExp) return flat.some(v => typeof v === 'string' && cond.test(v));
  if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date) && !(cond instanceof Types.ObjectId)) {
    return Object.entries(cond).every(([op, target]) => {
      if (op === '$in') return flat.some(v => target.some(t => String(t) === String(v)));
      if (op === '$ne') return flat.every(v => v !== target);
      if (op === '$gt') return flat.some(v => typeof v === 'number' && v > target);
      if (op === '$gte') return flat.some(v => v instanceof Date && v >= target);
      if (op === '$lt') return flat.some(v => v instanceof Date && v < target);
      if (op === '$exists') return target ? valList.some(v => v !== undefined) : valList.every(v => v === undefined);
      if (op === '$type') return flat.some(v => (target === 'string' ? typeof v === 'string' : v instanceof Date));
      if (op === '$nin') return flat.every(v => !target.includes(v));
      if (op === '$not') return !matchCondition(valList, target);
      if (op === '$elemMatch') return flat.some(v => typeof v === 'object' && v !== null && matchQuery(v, target));
      return false;
    });
  }
  if (cond === null) return valList.some(v => v === null || v === undefined);
  return flat.some(v => String(v) === String(cond));
}

function matchQuery(doc, query = {}) {
  return Object.entries(query).every(([key, val]) => {
    if (key === '$or') return val.some(branch => matchQuery(doc, branch));
    if (key === '$and') return val.every(branch => matchQuery(doc, branch));
    return matchCondition(readPath(doc, key), val);
  });
}

function makeCursor(rows) {
  let out = [...rows];
  const cursor = {
    sort: () => cursor,
    limit: (n) => { out = out.slice(0, n); return cursor; },
    toArray: async () => out
  };
  return cursor;
}

function makeInMemoryConnection(collections) {
  return {
    getClient: () => ({ startSession: () => ({ endSession: async () => {} }) }),
    db: {
      collection(name) {
        const docs = collections[name] ?? [];
        return {
          find: (q = {}) => makeCursor(docs.filter(doc => matchQuery(doc, q))),
          findOne: async (q = {}) => docs.find(doc => matchQuery(doc, q)) ?? null,
          aggregate: (pipeline = []) => {
            const matchStage = pipeline.find(stage => stage.$match);
            const matched = matchStage ? docs.filter(doc => matchQuery(doc, matchStage.$match)) : [...docs];
            return makeCursor(matched.map(doc => ({ ...doc, sourceId: doc._id })));
          },
          updateOne: jest.fn(async () => ({ matchedCount: 1 }))
        };
      }
    }
  };
}

test('contactDelivery isolates fixture PHONE/SMS commands and explicit fixture flags while forwarding real SMS', async () => {
  expect(isFixtureContactPhone('+84000000001')).toBe(true);
  expect(isFixtureContactPhone('+15550100123')).toBe(true);
  expect(isFixtureContactPhone('+84901234567')).toBe(false);
  expect(isFixtureDeliveryCommand({ channel: 'PHONE', to: '+84000000001' })).toBe(true);
  expect(isFixtureDeliveryCommand({ channel: 'PHONE', to: '+84901234567', isFixture: true })).toBe(true);
  expect(isFixtureDeliveryCommand({ channel: 'PHONE', to: '+84901234567' })).toBe(false);

  const email = { send: jest.fn(async () => ({ status: 'SENT' })) };
  const sms = { send: jest.fn(async () => ({ status: 'SENT' })) };
  const fallback = { send: jest.fn(async () => ({ status: 'SKIPPED' })) };
  const delivery = createContactDelivery({ email, sms, fallback });

  await expect(delivery.send({ kind: 'OTP', channel: 'PHONE', to: '+84000000001', code: '123456' }))
    .resolves.toMatchObject({ skipped: true, code: FIXTURE_EMAIL_SKIP_CODE });
  await expect(delivery.send({ kind: 'OTP', channel: 'PHONE', to: '+84901234567', isFixture: true, code: '123456' }))
    .resolves.toMatchObject({ skipped: true, code: FIXTURE_EMAIL_SKIP_CODE });
  expect(sms.send).not.toHaveBeenCalled();

  await expect(delivery.send({ kind: 'OTP', channel: 'PHONE', to: '+84901234567', code: '654321' }))
    .resolves.toMatchObject({ status: 'SENT' });
  expect(sms.send).toHaveBeenCalledTimes(1);
});

test('mongo-customer-tier repository excludes fixture customers and simulated >= 2M VND spend across grooming and orders', async () => {
  const realCustomerId = new Types.ObjectId('1'.repeat(24));
  const fixtureCustomerId = new Types.ObjectId('2'.repeat(24));
  const asOf = new Date('2026-12-06T03:00:00.000Z');
  const from = new Date('2026-09-01T00:00:00.000Z');

  const connection = makeInMemoryConnection({
    users: [
      { _id: realCustomerId, roles: ['CUSTOMER'], state: 'ACTIVE' },
      { _id: fixtureCustomerId, roles: ['CUSTOMER'], state: 'ACTIVE', fixtureKey: 'final-home-v1:CUS001:user' }
    ],
    groomingappointments: [
      {
        _id: new Types.ObjectId('3'.repeat(24)),
        customerId: fixtureCustomerId,
        fixtureKey: 'final-home-v1:GROOM1:apt',
        shopPayments: [{ amountVnd: 2500000, paidAt: new Date('2026-11-15T05:00:00.000Z') }]
      },
      {
        _id: new Types.ObjectId('4'.repeat(24)),
        customerId: realCustomerId,
        payment: { amountVnd: 2200000, paidAt: new Date('2026-11-15T05:00:00.000Z'), providerReferences: ['COURSEWORK_SIMULATION_ONLY:GROOM'] }
      },
      {
        _id: new Types.ObjectId('5'.repeat(24)),
        customerId: realCustomerId,
        shopPayments: [{ amountVnd: 350000, paidAt: new Date('2026-11-16T05:00:00.000Z') }]
      }
    ],
    productorders: [
      {
        _id: new Types.ObjectId('6'.repeat(24)),
        customerId: fixtureCustomerId,
        paid: true,
        paymentMethod: 'COD',
        status: 'DELIVERED',
        total: 2400000,
        fixtureKey: 'final-home-v1:ORD1:order'
      },
      {
        _id: new Types.ObjectId('7'.repeat(24)),
        customerId: realCustomerId,
        paid: true,
        paymentMethod: 'PAY_AT_SHOP',
        status: 'PICKED_UP',
        total: 2100000,
        fixtureKey: 'final-home-v1:ORD2:order'
      },
      {
        _id: new Types.ObjectId('8'.repeat(24)),
        customerId: realCustomerId,
        paid: true,
        paymentMethod: 'COD',
        status: 'DELIVERED',
        total: 420000
      }
    ],
    refunds: [],
    bookings: []
  });

  const repo = createMongoCustomerTierRepository(connection);
  await expect(repo.listCustomers(null, 50)).resolves.toEqual([realCustomerId]);
  await expect(repo.readGrooming([fixtureCustomerId], { from, asOf })).resolves.toEqual([]);
  await expect(repo.readOrders([fixtureCustomerId])).resolves.toEqual([]);

  const realGrooming = await repo.readGrooming([realCustomerId, fixtureCustomerId], { from, asOf });
  expect(realGrooming.map(row => String(row.sourceId))).toEqual(['5'.repeat(24)]);

  const realOrders = await repo.readOrders([realCustomerId, fixtureCustomerId]);
  expect(realOrders.map(row => String(row._id))).toEqual(['8'.repeat(24)]);
});

test('domainNotifications.applicationSubmitted cross-filters explicit adminIds between fixture and real accounts', async () => {
  const realAdminId = new Types.ObjectId('a'.repeat(24));
  const fixtureAdminId = new Types.ObjectId('b'.repeat(24));
  const realAppId = new Types.ObjectId('c'.repeat(24));
  const fixtureAppId = new Types.ObjectId('d'.repeat(24));
  const notificationsCol = { updateOne: jest.fn(async () => ({ matchedCount: 1 })) };
  const conn = makeInMemoryConnection({
    users: [
      { _id: realAdminId, state: 'ACTIVE', roles: ['ADMIN'] },
      { _id: fixtureAdminId, state: 'ACTIVE', roles: ['ADMIN'], fixtureKey: 'final-home-v1:ADM1:user' }
    ],
    sitterapplications: [
      { _id: realAppId, ownerUserId: new Types.ObjectId('1'.repeat(24)) },
      { _id: fixtureAppId, ownerUserId: new Types.ObjectId('2'.repeat(24)), fixtureKey: 'final-home-v1:APP1:app' }
    ]
  });
  const baseCollection = conn.db.collection.bind(conn.db);
  conn.db.collection = name => (name === 'notifications' ? notificationsCol : baseCollection(name));

  const notifier = createDomainNotifications({ connection: conn, clock: () => Date.parse('2026-12-06T03:00:00Z') });
  await notifier.applicationSubmitted({ applicationId: String(realAppId), applicationCode: 'APP-REAL', adminIds: [realAdminId, fixtureAdminId] });
  expect(notificationsCol.updateOne).toHaveBeenCalledTimes(1);
  expect(notificationsCol.updateOne.mock.calls[0][1].$setOnInsert.recipientId).toBe(String(realAdminId));

  notificationsCol.updateOne.mockClear();
  await notifier.applicationSubmitted({ applicationId: String(fixtureAppId), applicationCode: 'APP-FIX', adminIds: [realAdminId, fixtureAdminId] });
  expect(notificationsCol.updateOne).toHaveBeenCalledTimes(1);
  expect(notificationsCol.updateOne.mock.calls[0][1].$setOnInsert.recipientId).toBe(String(fixtureAdminId));
});

test('verifyUnifiedApproval and unifiedAuthorization reject verifiedBackupSha256 mismatches', async () => {
  const now = 1_765_000_000_000;
  const approval = {
    operationId: 'PWC-UNIFIED-BATCH-4',
    batchId: 'batch-4',
    mode: 'apply',
    database: 'paw_world_care',
    manifestDigest: digestHex,
    sourceRevision: revHex,
    operatorId: opHex,
    approvalId: appHex,
    issuedAt: now - 1000,
    expiresAt: now + 10 * 60 * 1000,
    backupSha256: bkpHex
  };
  const signature = signBytes(canonicalUnifiedApprovalBytes(approval));

  expect(() => verifyUnifiedApproval({
    approval,
    signature,
    ownerPublicKey: publicPem,
    database: 'paw_world_care',
    revision: revHex,
    mode: 'apply',
    batchId: 'batch-4',
    operationId: 'PWC-UNIFIED-BATCH-4',
    manifestDigest: digestHex,
    verifiedBackupSha256: 'f'.repeat(64),
    now
  })).toThrow('MANIFEST_APPROVAL_REQUIRED');

  const authFail = unifiedAuthorization({
    sessions: { authenticate: jest.fn(async () => ({ userId: opHex, state: 'ACTIVE', roles: ['ADMIN'] })) },
    request: { headers: { cookie: 'pwc_session=token' } },
    approval,
    signature,
    ownerPublicKey: publicPem,
    database: 'paw_world_care',
    revision: revHex,
    mode: 'apply',
    batchId: 'batch-4',
    operationId: 'PWC-UNIFIED-BATCH-4',
    manifestDigest: digestHex,
    verifiedBackupSha256: 'f'.repeat(64),
    clock: () => now
  });
  await expect(authFail(null)).rejects.toThrow('MANIFEST_APPROVAL_REQUIRED');

  const authOk = unifiedAuthorization({
    sessions: { authenticate: jest.fn(async () => ({ userId: opHex, state: 'ACTIVE', roles: ['ADMIN'] })) },
    request: { headers: { cookie: 'pwc_session=token' } },
    approval,
    signature,
    ownerPublicKey: publicPem,
    database: 'paw_world_care',
    revision: revHex,
    mode: 'apply',
    batchId: 'batch-4',
    operationId: 'PWC-UNIFIED-BATCH-4',
    manifestDigest: digestHex,
    verifiedBackupSha256: bkpHex,
    clock: () => now
  });
  await expect(authOk(null)).resolves.toMatchObject({ operatorRef: `admin:${opHex}`, approvalId: appHex });
});

test('Python EC2 runner scripts normalize trailing Z timestamps via parse_utc_iso for Python 3.9 compatibility', () => {
  const testDir = dirname(fileURLToPath(import.meta.url));
  for (const scriptName of ['run-batch-a.py', 'run-unified-migration.py']) {
    const source = readFileSync(resolve(testDir, '../../scripts/deployment', scriptName), 'utf8');
    expect(source).toContain('def parse_utc_iso(value):');
    expect(source).toContain("stamp = parse_utc_iso(backup_record['verifiedAt'])");
    expect(source).not.toContain("stamp = datetime.fromisoformat(backup_record['verifiedAt'])");
  }
});

test('day-off request creation and review isolate STAFF/ADMIN notifications by fixture scope', async () => {
  const realStaffId = new Types.ObjectId('1'.repeat(24));
  const fixtureStaffId = new Types.ObjectId('2'.repeat(24));
  const fixtureSitterId = new Types.ObjectId('3'.repeat(24));
  const realSitterId = new Types.ObjectId('4'.repeat(24));
  const reqId = new Types.ObjectId('5'.repeat(24));
  const notificationsCol = { updateOne: jest.fn(async () => ({ matchedCount: 1 })) };
  const conn = makeInMemoryConnection({
    users: [
      { _id: realStaffId, state: 'ACTIVE', roles: ['STAFF'] },
      { _id: fixtureStaffId, state: 'ACTIVE', roles: ['ADMIN'], fixtureKey: 'final-home-v1:ADM1:user' },
      { _id: fixtureSitterId, state: 'ACTIVE', roles: ['PET_SITTER'], fixtureKey: 'final-home-v1:SIT1:user' },
      { _id: realSitterId, state: 'ACTIVE', roles: ['PET_SITTER'] }
    ],
    groomingappointments: []
  });
  const baseCollection = conn.db.collection.bind(conn.db);
  const col = (name) => (name === 'notifications' ? notificationsCol : baseCollection(name));
  const noopQuery = (val) => ({
    session: () => noopQuery(val),
    select: () => noopQuery(val),
    sort: () => noopQuery(val),
    limit: () => noopQuery(val),
    lean: async () => val
  });
  const models = {
    EmployeeDayOffRequest: { create: jest.fn(async (rows) => [{ _id: reqId, ...rows[0] }]) },
    EmployeeScheduleCommand: { findById: () => noopQuery(null), create: jest.fn(async () => {}) },
    EmployeeScheduleEvent: { create: jest.fn(async () => {}) },
    EmployeeAvailability: { updateOne: jest.fn(async () => {}), findById: () => noopQuery({ _id: String(fixtureSitterId), version: 0, dayOffDates: [] }) }
  };
  const repo = createDayOffRequestRepository({
    repository: {
      col,
      models,
      uow: { run: async (fn) => fn({}) },
      employeeGuard: jest.fn(async () => {}),
      runGuard: async (_ctx, fn) => fn({}),
      registrationContract: async () => ({ state: 'ACTIVE' })
    },
    clock: () => Date.parse('2026-12-06T03:00:00Z')
  });

  await repo.servicePort.runForSitterActor(
    { userId: String(fixtureSitterId), roles: ['PET_SITTER'], state: 'ACTIVE' },
    (port) => port.createPendingDayOffRequest({
      request: { sitterId: String(fixtureSitterId), startDate: '2026-12-20', endDate: '2026-12-20', reason: 'Demo', requestedBy: String(fixtureSitterId) },
      confirmedVisitConflictCount: 0
    })
  );
  expect(notificationsCol.updateOne).toHaveBeenCalledTimes(1);
  expect(notificationsCol.updateOne.mock.calls[0][1].$setOnInsert.recipientId).toBe(String(fixtureStaffId));

  const review = createDayOffReviewService({
    repository: {
      requests: models.EmployeeDayOffRequest,
      availability: models.EmployeeAvailability,
      models,
      col,
      uow: repo.uow,
      employeeGuard: jest.fn(async () => {}),
      registrationContract: async () => ({ state: 'ACTIVE' }),
      impacted: async () => ({ visits: [], grooming: [] }),
      requestView: (r) => r,
      now: () => new Date('2026-12-06T03:00:00Z')
    },
    connection: conn,
    clock: () => Date.parse('2026-12-06T03:00:00Z')
  });
  notificationsCol.updateOne.mockClear();
  await review.notification('DayOffApproved', { _id: reqId, sitterId: String(fixtureSitterId) }, String(fixtureStaffId), null, {});
  const fixRecipients = notificationsCol.updateOne.mock.calls.map((c) => c[1].$setOnInsert.recipientId);
  expect(fixRecipients).toEqual(expect.arrayContaining([String(fixtureStaffId), String(fixtureSitterId)]));
  expect(fixRecipients).not.toContain(String(realStaffId));

  notificationsCol.updateOne.mockClear();
  await review.notification('DayOffApproved', { _id: reqId, sitterId: String(realSitterId) }, String(realStaffId), null, {});
  const realRecipients = notificationsCol.updateOne.mock.calls.map((c) => c[1].$setOnInsert.recipientId);
  expect(realRecipients).toEqual(expect.arrayContaining([String(realStaffId), String(realSitterId)]));
  expect(realRecipients).not.toContain(String(fixtureStaffId));
});

test('employeeDispatch and reassignment isolate fixture visits from real sitter schedules', async () => {
  const realSitterId = new Types.ObjectId('1'.repeat(24));
  const fixtureSitterId = new Types.ObjectId('2'.repeat(24));
  const fixtureCustomerId = new Types.ObjectId('3'.repeat(24));
  const fixtureStaffId = new Types.ObjectId('4'.repeat(24));
  const bookingId = new Types.ObjectId('5'.repeat(24));
  const scheduledVisitId = new Types.ObjectId('6'.repeat(24));
  const assignedVisitId = new Types.ObjectId('7'.repeat(24));

  const users = [
    { _id: realSitterId, state: 'ACTIVE', roles: ['PET_SITTER'], displayName: 'Real Sitter' },
    { _id: fixtureSitterId, state: 'ACTIVE', roles: ['PET_SITTER'], displayName: 'Fixture Sitter', fixtureKey: 'final-home-v1:SIT1:user' },
    { _id: fixtureCustomerId, state: 'ACTIVE', roles: ['CUSTOMER'], displayName: 'Fixture Customer', fixtureKey: 'final-home-v1:CUS1:user' },
    { _id: fixtureStaffId, state: 'ACTIVE', roles: ['STAFF'], displayName: 'Fixture Staff', fixtureKey: 'final-home-v1:STF1:user' }
  ];
  const visits = [
    {
      _id: scheduledVisitId,
      bookingId,
      customerId: fixtureCustomerId,
      fixtureKey: 'final-home-v1:V1:visit',
      state: 'SCHEDULED',
      sitterId: null,
      version: 0,
      areaCode: 'HANOI-BA_DINH',
      location: 'HOME',
      startAt: new Date('2026-12-20T02:00:00Z'),
      endAt: new Date('2026-12-20T03:00:00Z'),
      dispatchReview: { code: 'STAFF_REVIEW_REQUIRED', at: new Date('2026-12-06T03:00:00Z') },
      snapshots: { serviceName: 'Chăm sóc' }
    },
    {
      _id: assignedVisitId,
      bookingId,
      customerId: fixtureCustomerId,
      fixtureKey: 'final-home-v1:V2:visit',
      state: 'ASSIGNED',
      sitterId: fixtureSitterId,
      version: 0,
      areaCode: 'HANOI-BA_DINH',
      location: 'HOME',
      startAt: new Date('2026-12-20T05:00:00Z'),
      endAt: new Date('2026-12-20T06:00:00Z'),
      checkInAt: null,
      snapshots: { serviceName: 'Chăm sóc' }
    }
  ];
  const bookings = [{ _id: bookingId, customerId: fixtureCustomerId, carePlanState: 'APPROVED', state: 'DISPATCH_PENDING', paymentMode: 'POSTPAY' }];
  const sitterstatuses = [
    { userId: realSitterId, status: 'ACTIVE' },
    { userId: fixtureSitterId, status: 'ACTIVE' }
  ];
  const conn = makeInMemoryConnection({ users, visits, bookings, sitterstatuses });
  const baseCol = conn.db.collection.bind(conn.db);
  const col = (name) => {
    const c = baseCol(name);
    return {
      ...c,
      findOneAndUpdate: async (q) => users.find((u) => matchQuery(u, q)) ?? null
    };
  };
  const noopQuery = (val) => ({
    session: () => noopQuery(val),
    sort: () => noopQuery(val),
    limit: () => noopQuery(val),
    select: () => noopQuery(val),
    lean: async () => val
  });
  const schedCols = {
    EmployeeAvailability: 'employeeavailabilities',
    EmployeeAvailabilityRevision: 'employeeavailabilityrevisions',
    EmployeeScheduleCommand: 'employeeschedulecommands',
    EmployeeVisitOffer: 'employeevisitoffers',
    EmployeeScheduleEvent: 'employeescheduleevents',
    EmployeeScheduleProposal: 'employeescheduleproposals',
    SitterDayPlan: 'sitterdayplans',
    EmployeeVisitTravel: 'employeevisittravels',
    EmployeeDayOffRequest: 'employeedayoffrequests'
  };
  const offerDb = {
    models: { PayrollMonthGuard: { findOneAndUpdate: jest.fn(async () => {}) } },
    model: (name, schema) => ({
      collection: {
        name: schedCols[name],
        listIndexes: () => ({ toArray: async () => schema.indexes().map(([key, opt]) => ({ key, ...opt })) })
      },
      schema
    }),
    db: {
      collection: col,
      listCollections: () => ({ toArray: async () => Object.values(schedCols).map((name) => ({ name })) })
    }
  };
  const service = createEmployeeDispatchService({
    clock: () => Date.parse('2026-12-06T03:00:00Z'),
    repository: {
      col,
      uow: { run: async (fn) => fn({}) },
      models: {
        EmployeeAvailability: { find: () => noopQuery([{ _id: String(realSitterId) }, { _id: String(fixtureSitterId) }]) },
        EmployeeVisitOffer: { db: offerDb, find: () => noopQuery([]), exists: async () => false, distinct: async () => [] },
        EmployeeScheduleCommand: { findById: () => noopQuery(null), create: jest.fn(async () => {}) },
        EmployeeScheduleEvent: { distinct: async () => [], create: jest.fn(async () => {}) },
        SitterStorageState: { findOne: () => noopQuery({ ready: true }) }
      },
      employeeGuard: jest.fn(async (sid) => users.find((u) => String(u._id) === String(sid))),
      eligible: jest.fn(async () => ({ weeklyWorkMinutes: 0, workingHoursCovered: true })),
      contractAt: jest.fn(async () => ({ employmentType: 'FULL_TIME' })),
      registrationContract: jest.fn(async () => ({ employmentType: 'FULL_TIME' })),
      areaKeys: async () => ['HANOI-BA_DINH'],
      coverageAreas: [{ code: 'HANOI-BA_DINH' }]
    }
  });
  const staffActor = { userId: String(fixtureStaffId), roles: ['STAFF'], state: 'ACTIVE' };

  const preview = await service.previewCandidates(staffActor, String(scheduledVisitId), {
    startAt: visits[0].startAt.toISOString(),
    mode: 'MANUAL'
  });
  expect(preview.items.map((item) => item.sitterId)).toEqual([String(fixtureSitterId)]);
  expect(preview.blocked.map((item) => item.sitterId)).not.toContain(String(realSitterId));
  expect(preview.diagnostics).toMatchObject({ registered: 1, eligible: 1, rejected: {} });

  const reassignDetails = await service.reassignments.details(staffActor, String(assignedVisitId));
  expect(reassignDetails.items.map((item) => item.sitterId)).not.toContain(String(realSitterId));
  expect(reassignDetails.blocked.map((item) => item.sitterId)).not.toContain(String(realSitterId));

  await expect(service.invite(
    staffActor,
    String(scheduledVisitId),
    { sitterId: String(realSitterId), expectedVersion: 0, expectedAction: 'DIRECT_ASSIGN' },
    'dispatch-iso-invite-real'
  )).rejects.toMatchObject({ status: 409, code: 'NO_ELIGIBLE_SITTER' });

  await expect(service.reassignments.reassign(
    staffActor,
    String(assignedVisitId),
    { sitterId: String(realSitterId), reason: 'Isolation check', expectedVersion: 0 },
    'dispatch-iso-reassign-real'
  )).rejects.toMatchObject({ status: 409, code: 'REASSIGN_SITTER_NOT_ELIGIBLE', details: expect.objectContaining({ reasonCode: 'FIXTURE_ISOLATION_CONFLICT' }) });
});

test('productRatingService marks fixture product ratings simulatedDemo without leaking customerId publicly', async () => {
  const realCustomerId = new Types.ObjectId('1'.repeat(24));
  const fixtureCustomerId = new Types.ObjectId('2'.repeat(24));
  const productId = new Types.ObjectId('3'.repeat(24));
  const orderId = new Types.ObjectId('4'.repeat(24));
  const docs = [
    {
      _id: new Types.ObjectId('a'.repeat(24)),
      productId,
      productCode: 'SP-0001',
      productName: 'Hạt mẫu',
      orderId,
      orderCode: 'DH-01',
      customerId: fixtureCustomerId,
      customerName: 'Khách Mẫu',
      rating: 5,
      comment: 'Rất tốt',
      status: 'SHOWN',
      submittedAt: new Date('2026-12-01T00:00:00Z'),
      version: 0
    },
    {
      _id: new Types.ObjectId('b'.repeat(24)),
      productId,
      productCode: 'SP-0001',
      productName: 'Hạt mẫu',
      orderId,
      orderCode: 'DH-02',
      customerId: realCustomerId,
      customerName: 'Nguyễn Minh',
      rating: 4,
      comment: 'Ổn',
      status: 'SHOWN',
      submittedAt: new Date('2026-12-02T00:00:00Z'),
      version: 0
    }
  ];
  const makeQuery = () => ({
    sort: () => makeQuery(),
    skip: () => makeQuery(),
    limit: () => makeQuery(),
    select: () => makeQuery(),
    lean: async () => docs
  });
  const baseConn = makeInMemoryConnection({
    users: [
      { _id: realCustomerId, roles: ['CUSTOMER'], state: 'ACTIVE' },
      { _id: fixtureCustomerId, roles: ['CUSTOMER'], state: 'ACTIVE', fixtureKey: 'final-home-v1:CUS1:user' }
    ]
  });
  baseConn.models = {
    Product: { exists: async () => true },
    ProductOrder: {},
    ProductRating: {
      find: () => makeQuery(),
      countDocuments: async () => docs.length,
      aggregate: async () => [{ _id: productId, count: 2, sum: 9 }]
    }
  };
  baseConn.model = () => ({});

  const ratings = createProductRatingService({ connection: baseConn });
  const pub = await ratings.listPublic(String(productId), {});
  expect(pub.items).toHaveLength(2);
  expect(pub.items[0].simulatedDemo).toBe(true);
  expect(pub.items[0].customerId).toBeUndefined();
  expect(pub.items[1].simulatedDemo).toBeUndefined();

  const adm = await ratings.listAdmin({ userId: '5'.repeat(24), roles: ['ADMIN'], state: 'ACTIVE' }, {});
  expect(adm.items[0].simulatedDemo).toBe(true);
  expect(adm.items[1].simulatedDemo).toBeUndefined();
});
