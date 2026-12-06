import { stdin } from 'node:process';
import { loadConfig } from '../../src/config/environment.js';
import { connectDatabase } from '../../src/config/database.js';
import {
  computeManifestDigest,
  createUnifiedProductionMigration,
  verifyUnifiedManifest
} from '../../src/services/unified-production-migration.service.js';
import { delegatedMigrationAuthorization } from './delegated-execution-approval.js';

const MAX_STDIN_BYTES = 32 * 1024 * 1024;
const PUBLIC_CODES = new Set([
  'INVALID_REQUEST',
  'INVALID_TARGET',
  'MANIFEST_APPROVAL_REQUIRED',
  'DELEGATED_GRANT_INVALID',
  'DELEGATED_GRANT_REVOKED',
  'DELEGATED_GRANT_EXPIRED',
  'DELEGATED_SCOPE_DENIED',
  'PRECONDITION_CHANGED',
  'MANIFEST_DIGEST_MISMATCH',
  'INVALID_MANIFEST',
  'MANIFEST_KEY_REUSED',
  'ROLLBACK_CONFLICT',
  'ROLLBACK_DEPENDENCY_ACTIVE',
  'ROLLBACK_REFERENCE_CONFLICT',
  'UPDATE_CONFLICT',
  'UPDATE_TARGET_MISSING',
  'EXISTING_CONFLICT',
  'PROTECTED_ENTITY_CONFLICT',
  'PROTECTED_OWNER_CONFLICT',
  'PROTECTED_CONTACT_CONFLICT',
  'PROTECTED_CUSTOMER_CONFLICT',
  'PROTECTED_EMPLOYEE_CONFLICT',
  'PROTECTED_DEMO_SITTER_CONFLICT',
  'PROTECTED_USER_MISSING',
  'CAS_GUARD_REQUIRED',
  'HISTORICAL_REFUND_MISSING',
  'APPROVAL_ALREADY_USED',
  'FIXTURE_NAME_INVALID',
  'FUTURE_IN_PROGRESS_FORBIDDEN',
  'FUTURE_RECORD_TIMESTAMP_FORBIDDEN',
  'SP0058_UNVERIFIED_IMAGE',
  'INVALID_FIXTURE_STORAGE_REF',
  'AI_TRAINING_ISOLATION_REQUIRED',
  'SIMULATED_PAYMENT_MARKER_REQUIRED',
  'SIMULATED_INTENT_MARKER_REQUIRED',
  'SIMULATED_PAYROLL_TRANSFER_REQUIRED',
  'FORBIDDEN_COLLECTION',
  'FORBIDDEN_USER_FIELD_UPDATE',
  'FORBIDDEN_GUARD_FIELD_UPDATE',
  'FORBIDDEN_PRODUCT_FIELD_UPDATE',
  'INVALID_STOCK_BALANCE',
  'PENDING_EMAIL_NOTIFICATION_FORBIDDEN',
  'LOCAL_FILE_PATH_FORBIDDEN',
  'USER_FIXTURE_KEY_REQUIRED',
  'USER_ROLE_INVALID',
  'ACCOUNT_INELIGIBLE',
  'BATCH_NOT_APPLIED',
  'BATCH_STATE_INVALID',
  'JOURNAL_CHUNK_MISSING'
]);

let connection;
try {
  const chunks = [];
  let size = 0;
  for await (const chunk of stdin) {
    size += chunk.length;
    if (size > MAX_STDIN_BYTES) throw new Error('INVALID_REQUEST');
    chunks.push(chunk);
  }
  const {
    mode,
    revision,
    expectedDigest = null,
    grant,
    delegatedPublicKey,
    manifest,
    approval = null,
    signature = null,
    verifiedBackupSha256 = null
  } = JSON.parse(Buffer.concat(chunks).toString('utf8'));

  if (
    !['plan', 'apply', 'rollback'].includes(mode)
    || !/^[a-f0-9]{40}$/.test(revision ?? '')
    || (mode !== 'plan' && !/^[a-f0-9]{64}$/.test(verifiedBackupSha256 ?? ''))
    || !grant
    || typeof grant !== 'object'
    || Array.isArray(grant)
    || typeof delegatedPublicKey !== 'string'
    || delegatedPublicKey.length === 0
    || delegatedPublicKey.length > 2048
  ) {
    throw new Error('INVALID_REQUEST');
  }

  const manifestDigest = verifyUnifiedManifest(manifest, expectedDigest);
  const config = loadConfig();
  if (process.env.NODE_ENV !== 'production' || config.database !== 'paw_world_care' || !config.auth.enabled) {
    throw new Error('INVALID_TARGET');
  }
  connection = await connectDatabase(config);
  if (connection.db.databaseName !== 'paw_world_care') throw new Error('INVALID_TARGET');

  const authorize = delegatedMigrationAuthorization({
    connection,
    grant,
    delegatedPublicKey,
    approval,
    signature,
    database: connection.db.databaseName,
    revision,
    mode,
    batchId: manifest.batchId,
    operationId: manifest.operationId,
    manifestDigest: computeManifestDigest(manifest),
    verifiedBackupSha256,
    runId: manifest.runId
  });

  const migration = createUnifiedProductionMigration({ connection });
  console.log(JSON.stringify(await migration[mode]({ manifest, expectedDigest: manifestDigest, authorize })));
} catch (error) {
  console.error(PUBLIC_CODES.has(error?.message) ? error.message : 'DELEGATED_MIGRATION_FAILED');
  process.exitCode = 1;
} finally {
  await connection?.close();
}
