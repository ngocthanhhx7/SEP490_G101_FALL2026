import mongoose from 'mongoose';
import { loadConfig } from '../../src/config/environment.js';
import { upgradeSystemSettingValidator } from '../../src/services/system-setting-storage.service.js';

let connection;
try {
  const apply = process.argv.includes('--apply');
  const config = loadConfig();
  if (apply && process.env.CONFIRMED_SYSTEM_SETTING_DATABASE !== config.database) {
    throw new Error('CONFIRMED_SYSTEM_SETTING_DATABASE_REQUIRED');
  }
  connection = await mongoose.createConnection(config.mongoUri, {
    dbName: config.database,
    autoCreate: false,
    autoIndex: false,
    bufferCommands: false,
    maxPoolSize: 2,
    serverSelectionTimeoutMS: 5000
  }).asPromise();

  const result = await upgradeSystemSettingValidator({ db: connection.db, apply });
  console.log(JSON.stringify({
    collection: result.collection,
    state: result.state,
    apply: result.apply,
    changed: result.changed,
    missingActions: result.missingActions,
    extraActions: result.extraActions
  }));
} catch (error) {
  console.error(JSON.stringify({
    state: 'STOPPED',
    code: /^CONFIRMED_|^SYSTEM_SETTING_VALIDATOR_/.test(error?.message ?? '')
      ? error.message
      : 'SYSTEM_SETTING_VALIDATOR_OPERATION_FAILED'
  }));
  process.exitCode = 1;
} finally {
  await connection?.close();
}
