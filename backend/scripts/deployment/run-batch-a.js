import { stdin } from 'node:process';
import { loadConfig } from '../../src/config/environment.js';
import { connectDatabase } from '../../src/config/database.js';
import { createSessionService } from '../../src/services/session.service.js';
import { createCourseworkCustomerNameBatch } from '../../src/services/coursework-customer-name-batch.service.js';
import { batchAuthorization } from './batch-a-approval.js';

let connection;
try {
  const chunks = [];
  let size = 0;
  for await (const chunk of stdin) {
    size += chunk.length;
    if (size > 16384) throw new Error('INVALID_REQUEST');
    chunks.push(chunk);
  }
  const { mode, revision, ownerPublicKey, manifest, approval, signature, sessionToken } =
    JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!['plan', 'apply', 'rollback'].includes(mode) || !/^[a-f0-9]{40}$/.test(revision)
    || typeof sessionToken !== 'string' || !/^[A-Za-z0-9_-]{40,128}$/.test(sessionToken)) throw new Error('INVALID_REQUEST');
  const config = loadConfig();
  if (process.env.NODE_ENV !== 'production' || config.database !== 'paw_world_care' || !config.auth.enabled)
    throw new Error('INVALID_TARGET');
  connection = await connectDatabase(config);
  if (connection.db.databaseName !== 'paw_world_care') throw new Error('INVALID_TARGET');
  const { tokenSecret, csrfSecret } = config.auth;
  const sessions = createSessionService({ connection, tokenSecret, csrfSecret });
  const authorize = batchAuthorization({ sessions, request: { headers: { cookie: 'pwc_session=' + sessionToken } },
    approval, signature, ownerPublicKey, database: connection.db.databaseName, revision, mode });
  console.log(JSON.stringify(await createCourseworkCustomerNameBatch({ connection })[mode]({ manifest, authorize })));
} catch (error) {
  const publicCodes = new Set(['INVALID_REQUEST', 'INVALID_TARGET', 'MANIFEST_APPROVAL_REQUIRED', 'UNAUTHENTICATED',
    'FORBIDDEN', 'PRECONDITION_CHANGED', 'MANIFEST_DIGEST_MISMATCH', 'INVALID_MANIFEST', 'ROLLBACK_CONFLICT',
    'APPROVAL_ALREADY_USED', 'FIXTURE_HAS_CONTACT']);
  console.error(publicCodes.has(error.message) ? error.message : 'BATCH_A_FAILED');
  process.exitCode = 1;
} finally {
  await connection?.close();
}
