import { createHash, createPublicKey, verify } from 'node:crypto';
import { UNIFIED_ALLOWED_BATCHES } from '../../src/services/unified-production-migration.service.js';

export const UNIFIED_APPROVAL_FIELDS = Object.freeze([
  'operationId',
  'mode',
  'database',
  'batchId',
  'manifestDigest',
  'sourceRevision',
  'operatorId',
  'approvalId',
  'issuedAt',
  'expiresAt',
  'backupSha256'
]);

const hex = (value, size) => typeof value === 'string' && value.length === size && /^[a-f0-9]+$/.test(value);
const reject = () => {
  throw new Error('MANIFEST_APPROVAL_REQUIRED');
};

export function canonicalUnifiedApprovalBytes(approval) {
  return Buffer.from(
    JSON.stringify(Object.fromEntries(UNIFIED_APPROVAL_FIELDS.map((field) => [field, approval[field]])))
  );
}

export function verifyUnifiedApproval({
  approval,
  signature,
  ownerPublicKey,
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
    !approval
    || Object.keys(approval).length !== UNIFIED_APPROVAL_FIELDS.length
    || !UNIFIED_APPROVAL_FIELDS.every((field) => Object.hasOwn(approval, field))
    || !['apply', 'rollback'].includes(mode)
    || approval.mode !== mode
    || !UNIFIED_ALLOWED_BATCHES.includes(batchId)
    || approval.batchId !== batchId
    || approval.operationId !== operationId
    || !hex(manifestDigest, 64)
    || approval.manifestDigest !== manifestDigest
    || database !== 'paw_world_care'
    || approval.database !== database
    || !hex(revision, 40)
    || approval.sourceRevision !== revision
    || !hex(approval.operatorId, 24)
    || !hex(approval.approvalId, 32)
    || !hex(approval.backupSha256, 64)
    || (verifiedBackupSha256 !== null && (!hex(verifiedBackupSha256, 64) || approval.backupSha256 !== verifiedBackupSha256))
    || !Number.isSafeInteger(approval.issuedAt)
    || !Number.isSafeInteger(approval.expiresAt)
    || approval.issuedAt > now
    || now >= approval.expiresAt
    || approval.expiresAt - approval.issuedAt > 30 * 60 * 1000
    || typeof signature !== 'string'
    || !/^[A-Za-z0-9_-]{86}$/.test(signature)
  ) {
    reject();
  }
  const bytes = canonicalUnifiedApprovalBytes(approval);
  let key;
  try {
    key = createPublicKey(ownerPublicKey);
  } catch {
    reject();
  }
  if (key.asymmetricKeyType !== 'ed25519' || !verify(null, bytes, key, Buffer.from(signature, 'base64url'))) {
    reject();
  }
  return createHash('sha256').update(bytes).digest('hex');
}

export function unifiedAuthorization({
  sessions,
  request,
  approval,
  signature,
  ownerPublicKey,
  database,
  revision,
  mode,
  batchId,
  operationId,
  manifestDigest,
  verifiedBackupSha256 = null,
  clock = Date.now
}) {
  return async (mongoSession) => {
    const approvalDigest = mode === 'plan'
      ? null
      : verifyUnifiedApproval({
          approval,
          signature,
          ownerPublicKey,
          database,
          revision,
          mode,
          batchId,
          operationId,
          manifestDigest,
          verifiedBackupSha256,
          now: clock()
        });
    const auth = await sessions.authenticate(request, { mongoSession, revokeInvalid: false });
    if (!auth) throw new Error('UNAUTHENTICATED');
    if (auth.state !== 'ACTIVE' || auth.roles.length !== 1 || auth.roles[0] !== 'ADMIN') throw new Error('FORBIDDEN');
    if (mode !== 'plan' && auth.userId !== approval.operatorId) reject();
    return { operatorRef: 'admin:' + auth.userId, approvalDigest, approvalId: approval?.approvalId ?? null };
  };
}
