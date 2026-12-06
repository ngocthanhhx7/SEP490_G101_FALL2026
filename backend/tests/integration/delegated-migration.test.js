import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { Types } from 'mongoose';
import { connectDatabase } from '../../src/config/database.js';
import { loadConfig } from '../../src/config/environment.js';
import {
  computeManifestDigest,
  createUnifiedProductionMigration
} from '../../src/services/unified-production-migration.service.js';
import {
  DELEGATED_PRINCIPAL_TYPE,
  canonicalDelegatedApprovalBytes,
  delegatedMigrationAuthorization
} from '../../scripts/deployment/delegated-execution-approval.js';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const DELEGATED_PUBLIC_PEM = publicKey.export({ type: 'spki', format: 'pem' }).toString('utf8');
const KEY_SHA = createHash('sha256').update(Buffer.from(DELEGATED_PUBLIC_PEM, 'utf8')).digest('hex');

const REV = 'f'.repeat(40);
const BACKUP_SHA = 'e'.repeat(64);
const NOW = Date.parse('2026-12-06T15:00:00Z');

let replica;
let connection;
const oid = () => new Types.ObjectId();

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  const env = {
    NODE_ENV: 'test',
    PORT: '0',
    MONGO_URI: replica.getUri(),
    MONGO_DB: 'paw_world_care',
    AUTH_ENABLED: 'true',
    OTP_HMAC_SECRET: 'o'.repeat(32),
    SESSION_TOKEN_SECRET: 's'.repeat(32),
    SESSION_CSRF_SECRET: 'c'.repeat(32),
    CONTACT_LOOKUP_SECRET: 'l'.repeat(32),
    CONTACT_ENCRYPTION_KEY: 'e'.repeat(32)
  };
  connection = await connectDatabase(loadConfig(env));
  await connection.db.createCollection('users').catch(() => {});
  await connection.db.createCollection('services').catch(() => {});
  await connection.db.createCollection('demopopulationruns').catch(() => {});
}, 180000);

beforeEach(async () => {
  for (const name of ['users', 'services', 'demopopulationruns']) {
    await connection.db.collection(name).deleteMany({});
  }
});

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
});

function buildGrant(overrides = {}) {
  return {
    schemaVersion: 1,
    grantId: 'pwc-cutover-20261206',
    principalType: DELEGATED_PRINCIPAL_TYPE,
    principalId: 'pwc-delegated-migration-agent',
    ownerAuthorizationRef: 'OWNER-AUTH-2026-12-06',
    database: 'paw_world_care',
    allowedOperations: ['PWC-UNIFIED-BATCH-3', 'PWC-UNIFIED-BATCH-4'],
    allowedBatches: ['batch-3', 'batch-4'],
    allowedModes: ['plan', 'apply', 'rollback'],
    allowedRevisions: [REV],
    publicKeySha256: KEY_SHA,
    issuedAt: NOW - 60_000,
    expiresAt: NOW + 12 * 3600_000,
    status: 'ACTIVE',
    revokedAt: null,
    ...overrides
  };
}

function signBatch({ manifest, mode, approvalId }) {
  const approval = {
    grantId: 'pwc-cutover-20261206',
    principalType: DELEGATED_PRINCIPAL_TYPE,
    principalId: 'pwc-delegated-migration-agent',
    operationId: manifest.operationId,
    mode,
    database: 'paw_world_care',
    batchId: manifest.batchId,
    manifestDigest: computeManifestDigest(manifest),
    sourceRevision: REV,
    approvalId,
    issuedAt: NOW - 5_000,
    expiresAt: NOW + 25 * 60_000,
    backupSha256: BACKUP_SHA
  };
  const signature = sign(null, canonicalDelegatedApprovalBytes(approval), privateKey).toString('base64url');
  return { approval, signature };
}

function buildBatchManifest({ batchId, operationId, runId, userId, fixtureKey, displayName, realUserId }) {
  return {
    schemaVersion: 1,
    runId,
    batchId,
    operationId,
    targetDatabase: 'paw_world_care',
    referenceTimeIso: '2026-12-06T14:59:00Z',
    sp0058Verified: false,
    protectedSnapshot: {
      realUserIds: [String(realUserId)],
      publicDemoSitterIds: [],
      historicalProtectedUserIds: [],
      historicalRefundIds: [],
      missingIdentityPetIds: [],
      missingIdentityBookingIds: [],
      fixtureUserIds: [String(userId)]
    },
    operations: [
      {
        op: 'INSERT_IF_ABSENT',
        collection: 'users',
        onExisting: 'SKIP_IF_FIXTURE',
        document: {
          _id: { $oid: String(userId) },
          displayName,
          roles: ['CUSTOMER'],
          state: 'ACTIVE',
          synthetic: false,
          fixtureKey,
          authEpoch: 0,
          version: 0
        }
      }
    ]
  };
}

test('delegated migration runs plan, apply, idempotent replay, cross-run approval guard, revocation, and rollback inside Mongo transaction', async () => {
  const realUserId = oid();
  await connection.db.collection('users').insertOne({
    _id: realUserId,
    displayName: 'Nguyễn Minh Quân',
    roles: ['CUSTOMER'],
    state: 'ACTIVE',
    synthetic: false,
    authEpoch: 0,
    version: 0
  });

  const user3 = oid();
  const batch3 = buildBatchManifest({
    batchId: 'batch-3',
    operationId: 'PWC-UNIFIED-BATCH-3',
    runId: 'unified-prod-batch-3-test',
    userId: user3,
    fixtureKey: 'unified-fixture-2026:cust-3',
    displayName: 'Lê Minh Anh',
    realUserId
  });
  const batch4 = buildBatchManifest({
    batchId: 'batch-4',
    operationId: 'PWC-UNIFIED-BATCH-4',
    runId: 'unified-prod-batch-4-test',
    userId: oid(),
    fixtureKey: 'unified-fixture-2026:cust-4',
    displayName: 'Phạm Hoàng Nam',
    realUserId
  });

  const grant = buildGrant();
  const migration = createUnifiedProductionMigration({ connection, clock: () => NOW });

  const planRes = await migration.plan({
    manifest: batch3,
    authorize: delegatedMigrationAuthorization({
      connection,
      grant,
      delegatedPublicKey: DELEGATED_PUBLIC_PEM,
      database: 'paw_world_care',
      revision: REV,
      mode: 'plan',
      batchId: 'batch-3',
      operationId: 'PWC-UNIFIED-BATCH-3',
      manifestDigest: computeManifestDigest(batch3),
      runId: batch3.runId,
      clock: () => NOW
    })
  });
  expect(planRes).toMatchObject({ state: 'PLANNED', changed: 0, insertCount: 1 });
  expect(await connection.db.collection('users').findOne({ _id: user3 })).toBeNull();

  const apply3 = signBatch({ manifest: batch3, mode: 'apply', approvalId: '1'.repeat(32) });
  const applyRes = await migration.apply({
    manifest: batch3,
    authorize: delegatedMigrationAuthorization({
      connection,
      grant,
      delegatedPublicKey: DELEGATED_PUBLIC_PEM,
      ...apply3,
      database: 'paw_world_care',
      revision: REV,
      mode: 'apply',
      batchId: 'batch-3',
      operationId: 'PWC-UNIFIED-BATCH-3',
      manifestDigest: computeManifestDigest(batch3),
      verifiedBackupSha256: BACKUP_SHA,
      runId: batch3.runId,
      clock: () => NOW
    })
  });
  expect(applyRes).toMatchObject({ state: 'APPLIED', changed: 1, insertCount: 1 });

  const journal = await connection.db.collection('demopopulationruns').findOne({ _id: batch3.runId });
  expect(journal.operatorRef).toBe('delegated:pwc-cutover-20261206:pwc-delegated-migration-agent');
  expect(journal.applyApprovalId).toBe('1'.repeat(32));

  // Replay with same approval returns replayed: true
  const replayRes = await migration.apply({
    manifest: batch3,
    authorize: delegatedMigrationAuthorization({
      connection,
      grant,
      delegatedPublicKey: DELEGATED_PUBLIC_PEM,
      ...apply3,
      database: 'paw_world_care',
      revision: REV,
      mode: 'apply',
      batchId: 'batch-3',
      operationId: 'PWC-UNIFIED-BATCH-3',
      manifestDigest: computeManifestDigest(batch3),
      verifiedBackupSha256: BACKUP_SHA,
      runId: batch3.runId,
      clock: () => NOW
    })
  });
  expect(replayRes).toMatchObject({ state: 'APPLIED', changed: 0, replayed: true });

  // Reusing same approvalId across batch-4 is blocked
  const reusedApproval = signBatch({ manifest: batch4, mode: 'apply', approvalId: '1'.repeat(32) });
  await expect(migration.apply({
    manifest: batch4,
    authorize: delegatedMigrationAuthorization({
      connection,
      grant,
      delegatedPublicKey: DELEGATED_PUBLIC_PEM,
      ...reusedApproval,
      database: 'paw_world_care',
      revision: REV,
      mode: 'apply',
      batchId: 'batch-4',
      operationId: 'PWC-UNIFIED-BATCH-4',
      manifestDigest: computeManifestDigest(batch4),
      verifiedBackupSha256: BACKUP_SHA,
      runId: batch4.runId,
      clock: () => NOW
    })
  })).rejects.toThrow('APPROVAL_ALREADY_USED');

  // Revoked grant rejects execution even for plan or apply
  await expect(migration.plan({
    manifest: batch4,
    authorize: delegatedMigrationAuthorization({
      connection,
      grant: buildGrant({ status: 'REVOKED', revokedAt: NOW - 100 }),
      delegatedPublicKey: DELEGATED_PUBLIC_PEM,
      database: 'paw_world_care',
      revision: REV,
      mode: 'plan',
      batchId: 'batch-4',
      operationId: 'PWC-UNIFIED-BATCH-4',
      manifestDigest: computeManifestDigest(batch4),
      runId: batch4.runId,
      clock: () => NOW
    })
  })).rejects.toThrow('DELEGATED_GRANT_REVOKED');

  // Rollback requires distinct approvalId and cleanly reverts inserted document
  const rb3 = signBatch({ manifest: batch3, mode: 'rollback', approvalId: '2'.repeat(32) });
  const rbRes = await migration.rollback({
    manifest: batch3,
    authorize: delegatedMigrationAuthorization({
      connection,
      grant,
      delegatedPublicKey: DELEGATED_PUBLIC_PEM,
      ...rb3,
      database: 'paw_world_care',
      revision: REV,
      mode: 'rollback',
      batchId: 'batch-3',
      operationId: 'PWC-UNIFIED-BATCH-3',
      manifestDigest: computeManifestDigest(batch3),
      verifiedBackupSha256: BACKUP_SHA,
      runId: batch3.runId,
      clock: () => NOW
    })
  });
  expect(rbRes).toMatchObject({ state: 'ROLLED_BACK', changed: 1 });
  expect(await connection.db.collection('users').findOne({ _id: user3 })).toBeNull();
  expect(await connection.db.collection('users').findOne({ _id: realUserId })).not.toBeNull();
});
