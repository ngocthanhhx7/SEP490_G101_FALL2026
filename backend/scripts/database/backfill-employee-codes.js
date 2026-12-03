import mongoose from 'mongoose';
import { loadConfig } from '../../src/config/environment.js';
import { backfillEmployeeCodes } from '../../src/services/payroll/employee-code-backfill.service.js';

let connection;
try {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== '--apply')) {
    throw new Error('BACKFILL_ARGUMENTS_INVALID');
  }
  const apply = args.includes('--apply');
  const config = loadConfig();
  connection = await mongoose.createConnection(config.mongoUri, {
    dbName: config.database,
    autoCreate: false,
    autoIndex: false,
    bufferCommands: false,
    maxPoolSize: 2,
    serverSelectionTimeoutMS: 5000
  }).asPromise();

  const result = await backfillEmployeeCodes({ connection, apply });
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(JSON.stringify({
    state: 'STOPPED',
    code: /^BACKFILL_[A-Z_]+$/.test(error?.message ?? '')
      ? error.message
      : 'BACKFILL_EMPLOYEE_CODES_FAILED'
  }));
  process.exitCode = 1;
} finally {
  await connection?.close();
}
