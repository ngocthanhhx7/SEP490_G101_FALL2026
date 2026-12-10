import { createHash, createPublicKey, verify } from 'node:crypto';
import { UNIFIED_ALLOWED_BATCHES } from '../../src/services/unified-production-migration.service.js';

export const DELEGATED_PRINCIPAL_TYPE = 'DELEGATED_MIGRATION_AGENT';
export const MAX_GRANT_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_APPROVAL_TTL_MS = 30 * 60 * 1000;

export const DELEGATED_GRANT_FIELDS = Object.freeze([
  'schemaVersion',
  'grantId',
  'principalType',
  'principalId',
  'ownerAuthorizationRef',
  'database',
  'allowedOperations',
  'allowedBatches',
  'allowedModes',
  'allowedRevisions',
  'publicKeySha256',
  'issuedAt',
  'expiresAt',
  'status',
  'revokedAt'
]);

export const DELEGATED_APPROVAL_FIELDS = Object.freeze([
  'grantId',
  'principalType',
  'principalId',
  'operationId',
  'mode',
  'database',
  'batchId',
  'manifestDigest',
  'sourceRevision',
  'approvalId',
  'issuedAt',
  'expiresAt',
  'backupSha256'
]);

const hex = (value, size) => typeof value === 'string' && value.length === size && /^[a-f0-9]+$/.test(value);
const isValidId = (value) => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{5,63}$/.test(value);
const isDelegatedPrincipalId = (value) => isValidId(value) && !value.startsWith('admin') && !value.startsWith('owner');

function hasExactFields(obj, expectedFields) {
  return Boolean(obj)
    && typeof obj === 'object'
    && !Array.isArray(obj)
    && Object.keys(obj).length === expectedFields.length
    && expectedFields.every((field) => Object.hasOwn(obj, field));
}

function uniqueStrings(values, predicate) {
  return Array.isArray(values)
    && values.length > 0
    && new Set(values).size === values.length
    && values.every(predicate);
}

function fail(code) {
  throw new Error(code);
}

export function expectedOperationIdForBatch(batchId) {
  if (!UNIFIED_ALLOWED_BATCHES.includes(batchId)) return null;
  return `PWC-UNIFIED-BATCH-${batchId.slice('batch-'.length)}`;
}

export function canonicalDelegatedApprovalBytes(approval) {
  return Buffer.from(
    JSON.stringify(Object.fromEntries(DELEGATED_APPROVAL_FIELDS.map((field) => [field, approval[field]])))
  );
}

export function verifyDelegatedGrant({
  grant,
  delegatedPublicKey,
  database,
  revision,
  mode,
  batchId,
  operationId,
  now
}) {
  if (
    !hasExactFields(grant, DELEGATED_GRANT_FIELDS)
    || grant.schemaVersion !== 1
    || !isValidId(grant.grantId)
    || grant.principalType !== DELEGATED_PRINCIPAL_TYPE
    || !isDelegatedPrincipalId(grant.principalId)
    || typeof grant.ownerAuthorizationRef !== 'string'
    || grant.ownerAuthorizationRef.trim().length < 3
    || grant.ownerAuthorizationRef.trim().length > 128
    || grant.database !== 'paw_world_care'
    || !uniqueStrings(grant.allowedOperations, (value) => /^PWC-UNIFIED-BATCH-[3-9]$/.test(value))
    || !uniqueStrings(grant.allowedBatches, (value) => UNIFIED_ALLOWED_BATCHES.includes(value))
    || !uniqueStrings(grant.allowedModes, (value) => ['plan', 'apply', 'rollback'].includes(value))
    || !uniqueStrings(grant.allowedRevisions, (value) => hex(value, 40))
    || !hex(grant.publicKeySha256, 64)
    || !Number.isSafeInteger(grant.issuedAt)
    || !Number.isSafeInteger(grant.expiresAt)
    || !['ACTIVE', 'REVOKED'].includes(grant.status)
    || (grant.status === 'ACTIVE' && grant.revokedAt !== null)
    || (grant.status === 'REVOKED' && grant.revokedAt !== null && !Number.isSafeInteger(grant.revokedAt))
  ) {
    fail('DELEGATED_GRANT_INVALID');
  }

  if (grant.status === 'REVOKED' || grant.revokedAt !== null) {
    fail('DELEGATED_GRANT_REVOKED');
  }

  if (
    grant.expiresAt <= grant.issuedAt
    || grant.expiresAt - grant.issuedAt > MAX_GRANT_TTL_MS
    || grant.issuedAt > now
    || now >= grant.expiresAt
  ) {
    fail('DELEGATED_GRANT_EXPIRED');
  }

  if (typeof delegatedPublicKey !== 'string' || !delegatedPublicKey.includes('BEGIN PUBLIC KEY')) {
    fail('DELEGATED_GRANT_INVALID');
  }
  const actualKeySha = createHash('sha256').update(Buffer.from(delegatedPublicKey, 'utf8')).digest('hex');
  if (actualKeySha !== grant.publicKeySha256) {
    fail('DELEGATED_GRANT_INVALID');
  }
  let key;
  try {
    key = createPublicKey(delegatedPublicKey);
  } catch {
    fail('DELEGATED_GRANT_INVALID');
  }
  if (key.asymmetricKeyType !== 'ed25519') {
    fail('DELEGATED_GRANT_INVALID');
  }

  const expectedOpId = expectedOperationIdForBatch(batchId);
  if (
    database !== 'paw_world_care'
    || !hex(revision, 40)
    || !['plan', 'apply', 'rollback'].includes(mode)
    || !expectedOpId
    || operationId !== expectedOpId
    || !grant.allowedRevisions.includes(revision)
    || !grant.allowedBatches.includes(batchId)
    || !grant.allowedOperations.includes(operationId)
    || !grant.allowedModes.includes(mode)
  ) {
    fail('DELEGATED_SCOPE_DENIED');
  }

  return { key, expectedOperationId: expectedOpId };
}

export function verifyDelegatedApproval({
  approval,
  signature,
  grant,
  key,
  delegatedPublicKey,
  database,
  revision,
  mode,
  batchId,
  operationId,
  manifestDigest,
  verifiedBackupSha256 = null,
  now
}) {
  if (
    !hasExactFields(approval, DELEGATED_APPROVAL_FIELDS)
    || approval.grantId !== grant.grantId
    || approval.principalType !== DELEGATED_PRINCIPAL_TYPE
    || approval.principalId !== grant.principalId
    || approval.operationId !== operationId
    || !['apply', 'rollback'].includes(mode)
    || approval.mode !== mode
    || database !== 'paw_world_care'
    || approval.database !== database
    || approval.batchId !== batchId
    || !hex(manifestDigest, 64)
    || approval.manifestDigest !== manifestDigest
    || !hex(revision, 40)
    || approval.sourceRevision !== revision
    || !hex(approval.approvalId, 32)
    || !hex(verifiedBackupSha256, 64)
    || !hex(approval.backupSha256, 64)
    || approval.backupSha256 !== verifiedBackupSha256
    || !Number.isSafeInteger(approval.issuedAt)
    || !Number.isSafeInteger(approval.expiresAt)
    || approval.issuedAt > now
    || now >= approval.expiresAt
    || approval.expiresAt <= approval.issuedAt
    || approval.expiresAt - approval.issuedAt > MAX_APPROVAL_TTL_MS
    || approval.issuedAt < grant.issuedAt
    || approval.expiresAt > grant.expiresAt
    || typeof signature !== 'string'
    || !/^[A-Za-z0-9_-]{86}$/.test(signature)
  ) {
    fail('MANIFEST_APPROVAL_REQUIRED');
  }

  const pubKey = key ?? createPublicKey(delegatedPublicKey);
  const bytes = canonicalDelegatedApprovalBytes(approval);
  if (pubKey.asymmetricKeyType !== 'ed25519' || !verify(null, bytes, pubKey, Buffer.from(signature, 'base64url'))) {
    fail('MANIFEST_APPROVAL_REQUIRED');
  }
  return createHash('sha256').update(bytes).digest('hex');
}

export function delegatedMigrationAuthorization({
  connection = null,
  grant,
  delegatedPublicKey,
  approval = null,
  signature = null,
  database,
  revision,
  mode,
  batchId,
  operationId,
  manifestDigest,
  verifiedBackupSha256 = null,
  runId = null,
  clock = Date.now
}) {
  return async (mongoSession) => {
    const now = clock();
    const { key } = verifyDelegatedGrant({
      grant,
      delegatedPublicKey,
      database,
      revision,
      mode,
      batchId,
      operationId,
      now
    });
    const operatorRef = `delegated:${grant.grantId}:${grant.principalId}`;
    if (mode === 'plan') {
      return { operatorRef, approvalDigest: null, approvalId: null };
    }

    const approvalDigest = verifyDelegatedApproval({
      approval,
      signature,
      grant,
      key,
      delegatedPublicKey,
      database,
      revision,
      mode,
      batchId,
      operationId,
      manifestDigest,
      verifiedBackupSha256,
      now
    });

    if (connection && runId) {
      const reused = await connection.db.collection('demopopulationruns').findOne(
        {
          _id: { $ne: runId },
          $or: [{ applyApprovalId: approval.approvalId }, { rollbackApprovalId: approval.approvalId }]
        },
        { session: mongoSession, projection: { _id: 1 } }
      );
      if (reused) fail('APPROVAL_ALREADY_USED');
    }

    return { operatorRef, approvalDigest, approvalId: approval.approvalId };
  };
}
