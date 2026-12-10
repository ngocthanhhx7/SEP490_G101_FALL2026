import { createHash, createPublicKey, verify } from 'node:crypto';
import { batchManifestDigest } from '../../src/services/coursework-customer-name-batch.service.js';

const fields = ['operationId', 'mode', 'database', 'manifestDigest', 'sourceRevision',
  'operatorId', 'approvalId', 'issuedAt', 'expiresAt', 'backupSha256'];
const hex = (value, size) => typeof value === 'string' && value.length === size && /^[a-f0-9]+$/.test(value);
const reject = () => { throw new Error('MANIFEST_APPROVAL_REQUIRED'); };

export function verifyBatchApproval({ approval, signature, ownerPublicKey, database, revision, mode, now }) {
  if (!approval || Object.keys(approval).length !== fields.length || !fields.every(field => Object.hasOwn(approval, field))
    || !['apply', 'rollback'].includes(mode) || approval.mode !== mode
    || approval.operationId !== 'PWC-A-RENAME-21' || approval.manifestDigest !== batchManifestDigest
    || database !== 'paw_world_care' || approval.database !== database || !hex(revision, 40)
    || approval.sourceRevision !== revision || !hex(approval.operatorId, 24)
    || !hex(approval.approvalId, 32) || !hex(approval.backupSha256, 64)
    || !Number.isSafeInteger(approval.issuedAt) || !Number.isSafeInteger(approval.expiresAt)
    || approval.issuedAt > now || now >= approval.expiresAt
    || approval.expiresAt - approval.issuedAt > 30 * 60 * 1000
    || typeof signature !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(signature)) reject();
  const bytes = Buffer.from(JSON.stringify(Object.fromEntries(fields.map(field => [field, approval[field]]))));
  let key;
  try { key = createPublicKey(ownerPublicKey); } catch { reject(); }
  if (key.asymmetricKeyType !== 'ed25519' || !verify(null, bytes, key, Buffer.from(signature, 'base64url'))) reject();
  return createHash('sha256').update(bytes).digest('hex');
}

export function batchAuthorization({ sessions, request, approval, signature, ownerPublicKey, database, revision, mode, clock = Date.now }) {
  return async mongoSession => {
    const approvalDigest = mode === 'plan' ? null : verifyBatchApproval({
      approval, signature, ownerPublicKey, database, revision, mode, now: clock()
    });
    const auth = await sessions.authenticate(request, { mongoSession, revokeInvalid: false });
    if (!auth) throw new Error('UNAUTHENTICATED');
    if (auth.state !== 'ACTIVE' || auth.roles.length !== 1 || auth.roles[0] !== 'ADMIN') throw new Error('FORBIDDEN');
    if (mode !== 'plan' && auth.userId !== approval.operatorId) reject();
    return { operatorRef: 'admin:' + auth.userId, approvalDigest, approvalId: approval?.approvalId ?? null };
  };
}
