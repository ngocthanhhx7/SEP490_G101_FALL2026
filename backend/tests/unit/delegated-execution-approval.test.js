import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, test } from '@jest/globals';
import {
  DELEGATED_PRINCIPAL_TYPE,
  MAX_APPROVAL_TTL_MS,
  MAX_GRANT_TTL_MS,
  canonicalDelegatedApprovalBytes,
  delegatedMigrationAuthorization,
  verifyDelegatedApproval,
  verifyDelegatedGrant
} from '../../scripts/deployment/delegated-execution-approval.js';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const DELEGATED_PUBLIC_PEM = publicKey.export({ type: 'spki', format: 'pem' }).toString('utf8');
const PUBLIC_KEY_SHA = createHash('sha256').update(Buffer.from(DELEGATED_PUBLIC_PEM, 'utf8')).digest('hex');

const NOW = Date.parse('2026-12-06T15:00:00Z');
const REV = 'a'.repeat(40);
const DIGEST = 'b'.repeat(64);
const BACKUP_SHA = 'c'.repeat(64);

function makeGrant(overrides = {}) {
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
    publicKeySha256: PUBLIC_KEY_SHA,
    issuedAt: NOW - 60_000,
    expiresAt: NOW + MAX_GRANT_TTL_MS - 60_000,
    status: 'ACTIVE',
    revokedAt: null,
    ...overrides
  };
}

function makeSignedApproval(overrides = {}, key = privateKey) {
  const approval = {
    grantId: 'pwc-cutover-20261206',
    principalType: DELEGATED_PRINCIPAL_TYPE,
    principalId: 'pwc-delegated-migration-agent',
    operationId: 'PWC-UNIFIED-BATCH-3',
    mode: 'apply',
    database: 'paw_world_care',
    batchId: 'batch-3',
    manifestDigest: DIGEST,
    sourceRevision: REV,
    approvalId: 'd'.repeat(32),
    issuedAt: NOW - 10_000,
    expiresAt: NOW + MAX_APPROVAL_TTL_MS - 60_000,
    backupSha256: BACKUP_SHA,
    ...overrides
  };
  const signature = sign(null, canonicalDelegatedApprovalBytes(approval), key).toString('base64url');
  return { approval, signature };
}

describe('delegated-execution-approval', () => {
  test('accepts valid active grant and signed per-batch approval within bounds', () => {
    const grant = makeGrant();
    const { key } = verifyDelegatedGrant({
      grant,
      delegatedPublicKey: DELEGATED_PUBLIC_PEM,
      database: 'paw_world_care',
      revision: REV,
      mode: 'apply',
      batchId: 'batch-3',
      operationId: 'PWC-UNIFIED-BATCH-3',
      now: NOW
    });
    const { approval, signature } = makeSignedApproval();
    const digest = verifyDelegatedApproval({
      approval,
      signature,
      grant,
      key,
      database: 'paw_world_care',
      revision: REV,
      mode: 'apply',
      batchId: 'batch-3',
      operationId: 'PWC-UNIFIED-BATCH-3',
      manifestDigest: DIGEST,
      verifiedBackupSha256: BACKUP_SHA,
      now: NOW
    });
    expect(digest).toMatch(/^[a-f0-9]{64}$/);
  });

  test('rejects impersonating admin/owner principalId or mismatched public key digest', () => {
    expect(() => verifyDelegatedGrant({
      grant: makeGrant({ principalId: 'admin-impersonator' }),
      delegatedPublicKey: DELEGATED_PUBLIC_PEM,
      database: 'paw_world_care',
      revision: REV,
      mode: 'plan',
      batchId: 'batch-3',
      operationId: 'PWC-UNIFIED-BATCH-3',
      now: NOW
    })).toThrow('DELEGATED_GRANT_INVALID');

    expect(() => verifyDelegatedGrant({
      grant: makeGrant({ principalId: 'owner-helper-1' }),
      delegatedPublicKey: DELEGATED_PUBLIC_PEM,
      database: 'paw_world_care',
      revision: REV,
      mode: 'plan',
      batchId: 'batch-3',
      operationId: 'PWC-UNIFIED-BATCH-3',
      now: NOW
    })).toThrow('DELEGATED_GRANT_INVALID');

    const other = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString('utf8');
    expect(() => verifyDelegatedGrant({
      grant: makeGrant(),
      delegatedPublicKey: other,
      database: 'paw_world_care',
      revision: REV,
      mode: 'plan',
      batchId: 'batch-3',
      operationId: 'PWC-UNIFIED-BATCH-3',
      now: NOW
    })).toThrow('DELEGATED_GRANT_INVALID');
  });

  test('rejects revoked, expired, over-TTL, and out-of-scope grants', () => {
    expect(() => verifyDelegatedGrant({
      grant: makeGrant({ status: 'REVOKED', revokedAt: NOW - 1000 }),
      delegatedPublicKey: DELEGATED_PUBLIC_PEM,
      database: 'paw_world_care',
      revision: REV,
      mode: 'apply',
      batchId: 'batch-3',
      operationId: 'PWC-UNIFIED-BATCH-3',
      now: NOW
    })).toThrow('DELEGATED_GRANT_REVOKED');

    expect(() => verifyDelegatedGrant({
      grant: makeGrant({ expiresAt: NOW }),
      delegatedPublicKey: DELEGATED_PUBLIC_PEM,
      database: 'paw_world_care',
      revision: REV,
      mode: 'apply',
      batchId: 'batch-3',
      operationId: 'PWC-UNIFIED-BATCH-3',
      now: NOW
    })).toThrow('DELEGATED_GRANT_EXPIRED');

    expect(() => verifyDelegatedGrant({
      grant: makeGrant({ expiresAt: NOW + MAX_GRANT_TTL_MS + 1000 }),
      delegatedPublicKey: DELEGATED_PUBLIC_PEM,
      database: 'paw_world_care',
      revision: REV,
      mode: 'apply',
      batchId: 'batch-3',
      operationId: 'PWC-UNIFIED-BATCH-3',
      now: NOW
    })).toThrow('DELEGATED_GRANT_EXPIRED');

    expect(() => verifyDelegatedGrant({
      grant: makeGrant(),
      delegatedPublicKey: DELEGATED_PUBLIC_PEM,
      database: 'paw_world_care',
      revision: REV,
      mode: 'apply',
      batchId: 'batch-5',
      operationId: 'PWC-UNIFIED-BATCH-5',
      now: NOW
    })).toThrow('DELEGATED_SCOPE_DENIED');

    expect(() => verifyDelegatedGrant({
      grant: makeGrant(),
      delegatedPublicKey: DELEGATED_PUBLIC_PEM,
      database: 'other_db',
      revision: REV,
      mode: 'apply',
      batchId: 'batch-3',
      operationId: 'PWC-UNIFIED-BATCH-3',
      now: NOW
    })).toThrow('DELEGATED_SCOPE_DENIED');
  });

  test('rejects approval exceeding 30m TTL, outliving grant, bad backup digest, or wrong signature', () => {
    const grant = makeGrant({ expiresAt: NOW + 15 * 60_000 });
    const badTtl = makeSignedApproval({ expiresAt: NOW + MAX_APPROVAL_TTL_MS + 60_000 });
    expect(() => verifyDelegatedApproval({
      ...badTtl,
      grant,
      delegatedPublicKey: DELEGATED_PUBLIC_PEM,
      database: 'paw_world_care',
      revision: REV,
      mode: 'apply',
      batchId: 'batch-3',
      operationId: 'PWC-UNIFIED-BATCH-3',
      manifestDigest: DIGEST,
      verifiedBackupSha256: BACKUP_SHA,
      now: NOW
    })).toThrow('MANIFEST_APPROVAL_REQUIRED');

    const outlivesGrant = makeSignedApproval({ expiresAt: NOW + 20 * 60_000 });
    expect(() => verifyDelegatedApproval({
      ...outlivesGrant,
      grant,
      delegatedPublicKey: DELEGATED_PUBLIC_PEM,
      database: 'paw_world_care',
      revision: REV,
      mode: 'apply',
      batchId: 'batch-3',
      operationId: 'PWC-UNIFIED-BATCH-3',
      manifestDigest: DIGEST,
      verifiedBackupSha256: BACKUP_SHA,
      now: NOW
    })).toThrow('MANIFEST_APPROVAL_REQUIRED');

    const wrongBackup = makeSignedApproval({ backupSha256: 'e'.repeat(64) });
    expect(() => verifyDelegatedApproval({
      ...wrongBackup,
      grant: makeGrant(),
      delegatedPublicKey: DELEGATED_PUBLIC_PEM,
      database: 'paw_world_care',
      revision: REV,
      mode: 'apply',
      batchId: 'batch-3',
      operationId: 'PWC-UNIFIED-BATCH-3',
      manifestDigest: DIGEST,
      verifiedBackupSha256: BACKUP_SHA,
      now: NOW
    })).toThrow('MANIFEST_APPROVAL_REQUIRED');

    const wrongKeySig = makeSignedApproval({}, generateKeyPairSync('ed25519').privateKey);
    expect(() => verifyDelegatedApproval({
      ...wrongKeySig,
      grant: makeGrant(),
      delegatedPublicKey: DELEGATED_PUBLIC_PEM,
      database: 'paw_world_care',
      revision: REV,
      mode: 'apply',
      batchId: 'batch-3',
      operationId: 'PWC-UNIFIED-BATCH-3',
      manifestDigest: DIGEST,
      verifiedBackupSha256: BACKUP_SHA,
      now: NOW
    })).toThrow('MANIFEST_APPROVAL_REQUIRED');
  });

  test('delegatedMigrationAuthorization records honest delegated audit identity for plan without approval', async () => {
    const auth = await delegatedMigrationAuthorization({
      grant: makeGrant(),
      delegatedPublicKey: DELEGATED_PUBLIC_PEM,
      database: 'paw_world_care',
      revision: REV,
      mode: 'plan',
      batchId: 'batch-3',
      operationId: 'PWC-UNIFIED-BATCH-3',
      manifestDigest: DIGEST,
      clock: () => NOW
    })(null);
    expect(auth).toEqual({
      operatorRef: 'delegated:pwc-cutover-20261206:pwc-delegated-migration-agent',
      approvalDigest: null,
      approvalId: null
    });
  });
});
