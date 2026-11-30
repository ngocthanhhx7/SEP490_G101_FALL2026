import mongoose from 'mongoose';
import { loadConfig } from '../../src/config/environment.js';
import { sitterApplicationModels } from '../../src/models/sitter-application.model.js';
import { backfillSitterApplicationCodes, inspectSitterApplicationCodes } from '../../src/services/applications/application-code-migration.service.js';

let connection;
try {
  const config = loadConfig();
  const apply = process.argv.includes('--apply');
  if (apply && (!process.argv.includes('--writers-frozen')
    || process.env.CONFIRMED_APPLICATION_CODE_DATABASE !== config.database
    || !/^[0-9a-f]{64}$/.test(process.env.CONFIRMED_APPLICATION_CODE_DIGEST ?? ''))) {
    throw new Error('Database, digest and frozen submission writers must be confirmed');
  }
  connection = await mongoose.createConnection(config.mongoUri, { dbName: config.database,
    autoCreate: false, autoIndex: false, maxPoolSize: 2, serverSelectionTimeoutMS: 10000 }).asPromise();
  const { SitterApplication: Applicant, SitterApplicationCodeCounter: Counter } = sitterApplicationModels(connection);
  const models = { Applicant, Counter };
  console.log(JSON.stringify(apply
    ? await backfillSitterApplicationCodes({ connection, ...models,
      expectedDigest: process.env.CONFIRMED_APPLICATION_CODE_DIGEST })
    : await inspectSitterApplicationCodes(models)));
} catch (error) {
  console.error(`Sitter application code migration stopped: ${error.message}`);
  process.exitCode = 1;
} finally { await connection?.close(); }
