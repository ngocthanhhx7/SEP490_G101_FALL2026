import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/environment.js';
import { provisionBookingReadStorage } from '../../src/services/booking-read-storage.service.js';
import { provisionDeploymentStorage } from '../../src/services/deployment-storage.service.js';
import { buildStorageContractManifest, inspectStorageContracts } from '../../src/services/storage-contract-inspection.service.js';
import { serviceAreaModels } from '../../src/models/service-area.model.js';
import { serviceAuditModel } from '../../src/models/service-audit.model.js';
import { servicePresentationModel } from '../../src/models/service-presentation.model.js';
import { servicePriceAuditModel } from '../../src/models/service-price-audit.model.js';
import { serviceWorkflowVersionModel } from '../../src/models/service-workflow-version.model.js';
import { systemSettingAuditModel } from '../../src/models/system-setting-audit.model.js';

const mongoVersion = '8.0.34';
const flags = {
  AUTH_ENABLED: 'true',
  AI_ENABLED: 'true',
  BOOKING_CHECKOUT_ENABLED: 'true',
  COUNTER_BOOKING_ENABLED: 'true',
  CUSTOMER_TIER_JOB_ENABLED: 'true',
  EMPLOYEE_DISPATCH_AGENT_ENABLED: 'true',
  EMPLOYEE_SCHEDULING_ENABLED: 'true',
  FINANCE_SOURCES_ENABLED: 'true',
  GROOMING_BOOKING_ENABLED: 'true',
  PRODUCT_SALES_ENABLED: 'true',
  PRODUCT_PICKUP_EXPIRY_JOB_ENABLED: 'true'
};
const secrets = {
  OTP_HMAC_SECRET: 'test-only-otp-secret-for-inventory',
  SESSION_TOKEN_SECRET: 'test-only-token-secret-for-inventory',
  SESSION_CSRF_SECRET: 'test-only-csrf-secret-for-inventory',
  CONTACT_LOOKUP_SECRET: 'test-only-lookup-secret-for-inventory',
  CONTACT_ENCRYPTION_KEY: 'test-only-key-for-inventory-1234'
};
// Presence of configuration selects the media modules. No route is called,
// and successful registry inspection says nothing about provider connectivity.
const mediaConfig = {
  R2_ENABLED: 'true',
  R2_ACCOUNT_ID: '0'.repeat(32),
  R2_ACCESS_KEY_ID: '0'.repeat(32),
  R2_SECRET_ACCESS_KEY: '0'.repeat(64),
  R2_BUCKET: 'synthetic-inventory',
  SITTER_DOCUMENTS_ENABLED: 'true'
};

const cases = [
  { label: 'employee-minimal', compensation: 'EMPLOYEE', referenceCatalog: 'legacy', featureFlags: {} },
  { label: 'employee-legacy', compensation: 'EMPLOYEE', referenceCatalog: 'legacy', featureFlags: flags },
  { label: 'employee-target', compensation: 'EMPLOYEE', referenceCatalog: 'target', featureFlags: flags },
  { label: 'legacy-partner-target', compensation: 'LEGACY_PARTNER', referenceCatalog: 'target', featureFlags: flags },
  { label: 'employee-target-media', compensation: 'EMPLOYEE', referenceCatalog: 'target',
    featureFlags: { ...flags, R2_ENABLED: 'true', SITTER_DOCUMENTS_ENABLED: 'true' } }
];

const describeModels = connection => Object.values(connection.models).map(model => ({
  model: model.modelName,
  collection: model.collection.name,
  discriminatorOf: model.baseModelName ?? null,
  fields: Object.entries(model.schema.paths).map(([name, field]) => ({
    name,
    type: field.instance,
    ...(field.isRequired ? { required: true } : {}),
    ...(typeof field.options.ref === 'string' ? { ref: field.options.ref } : {})
  })),
  indexes: model.schema.indexes()
})).sort((a, b) => a.model.localeCompare(b.model));

async function inventoryProfile(uri, scenario) {
  const { label, compensation, referenceCatalog, featureFlags } = scenario;
  const database = 'synthetic_inventory_' + label.replaceAll('-', '_');
  const env = { NODE_ENV: 'test', MONGO_URI: uri, MONGO_DB: database, ...secrets,
    ...featureFlags, ...(featureFlags.R2_ENABLED ? mediaConfig : {}), COMPENSATION_PROFILE: compensation };
  const connection = await mongoose.createConnection(uri, { dbName: database, autoCreate: false, autoIndex: false,
    bufferCommands: false, serverSelectionTimeoutMS: 5000, maxPoolSize: 2 }).asPromise();
  try {
    const neverCallProvider = new Proxy({}, { get() { return () => { throw new Error('Unexpected provider call'); }; } });
    createApp({ config: loadConfig(env), connection, env, referenceCatalog,
      portOverrides: { privateMedia: neverCallProvider, applicantDocuments: neverCallProvider },
      lifecycle: { draining: false } });
    const composedModels = describeModels(connection);
    const composed = buildStorageContractManifest({ connection, env });
    const beforeProvision = await connection.db.listCollections({}, { nameOnly: true }).toArray();
    if (beforeProvision.length) throw new Error('Composition unexpectedly created collections');
    let bootstrap = 'default provisioning';
    try {
      await provisionDeploymentStorage({ connection, env });
    } catch (error) {
      if (error.code !== 'BOOKING_READ_STORAGE_NOT_READY') throw error;
      const plan = await provisionBookingReadStorage({ connection });
      await provisionBookingReadStorage({ connection, apply: true, expectedDigest: plan.digest });
      await provisionDeploymentStorage({ connection, env });
      bootstrap = 'booking owner index installed using reviewed two-step provisioner after expected readiness failure';
    }
    const afterProvisionModels = describeModels(connection);
    const manifest = buildStorageContractManifest({ connection, env });
    const report = await inspectStorageContracts({ db: connection.db, manifest });
    const materialized = [];
    const collections = await connection.db.listCollections().toArray();
    for (const entry of collections.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('system.')) continue;
      materialized.push({
        name: entry.name,
        nativeValidator: Boolean(entry.options.validator),
        indexes: await connection.db.collection(entry.name).indexes()
      });
    }
    return { label, compensation, referenceCatalog, featureFlags, bootstrap, composedModels,
      composedContracts: composed.collections.map(entry => entry.name), afterProvisionModels,
      materialized, inspection: report };
  } finally {
    await connection.close();
  }
}

const [option, ...extra] = process.argv.slice(2);
if (extra.length || (option !== undefined && option !== '--verify')) {
  throw new Error('This tool accepts only --verify and never uses an external URI');
}

function verifyProfiles(profiles, toolingModels) {
  const contract = new URL('../../../doc/database/phase-3-storage-profiles.csv', import.meta.url);
  const [header, ...rows] = readFileSync(contract, 'utf8').trim().split(/\r?\n/);
  const [collectionColumn, ...labels] = header.split(',');
  const expected = new Map(rows.map(row => {
    const [name, ...markers] = row.split(',');
    if (!/^[a-z0-9_]+$/u.test(name) || markers.length !== labels.length
        || markers.some(marker => !/^R?C?P?$/u.test(marker))) {
      throw new Error('Invalid inventory contract row: ' + name);
    }
    return [name, markers];
  }));
  if (collectionColumn !== 'collection' || expected.size !== rows.length
      || labels.join(',') !== profiles.map(profile => profile.label).join(',')) {
    throw new Error('Invalid inventory contract header or duplicate collection');
  }
  const drift = toolingModels.filter(model => !expected.has(model.collection))
    .map(model => 'undeclared tooling model ' + model.collection);
  for (const [index, profile] of profiles.entries()) {
    if (profile.inspection.state !== 'READY') drift.push(profile.label + ' metadata: ' + profile.inspection.state);
    const registered = new Set(profile.composedModels.map(model => model.collection));
    const composed = new Set(profile.composedContracts);
    const materialized = new Set(profile.materialized.map(entry => entry.name));
    for (const name of new Set([...expected.keys(), ...registered, ...composed, ...materialized])) {
      const observed = (registered.has(name) ? 'R' : '') + (composed.has(name) ? 'C' : '')
        + (materialized.has(name) ? 'P' : '');
      const marker = expected.get(name)?.[index];
      if (observed !== marker) drift.push(profile.label + '/' + name + ' expected ' + (marker || '–') + ', observed ' + (observed || '–'));
    }
  }
  return drift;
}
const cwd = new URL('../../', import.meta.url);
const getRevision = () => execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', cwd }).trim();
function getStorageSourceSha256() {
  const sourceFiles = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', 'src'],
    { encoding: 'utf8', cwd }).split('\0').filter(Boolean);
  const hash = createHash('sha256');
  for (const file of [...new Set(sourceFiles)].sort()) {
    const path = new URL(file, cwd);
    hash.update(file + '\0');
    // Include uncommitted source bytes and file deletions, without logging contents.
    hash.update(existsSync(path) ? createHash('sha256').update(readFileSync(path)).digest('hex') : 'missing');
    hash.update('\0');
  }
  return hash.digest('hex');
}
const revision = getRevision();
const storageSourceSha256 = getStorageSourceSha256();
const replica = await MongoMemoryReplSet.create({ binary: { version: mongoVersion },
  replSet: { count: 1, storageEngine: 'wiredTiger' } });
try {
  const profiles = [];
  for (const scenario of cases) profiles.push(await inventoryProfile(replica.getUri(), scenario));
  const localRegistry = mongoose.createConnection();
  try {
    for (const factory of [serviceAreaModels, serviceAuditModel, servicePresentationModel, servicePriceAuditModel, serviceWorkflowVersionModel, systemSettingAuditModel]) {
      factory(localRegistry);
    }
    const declaredToolingModels = describeModels(localRegistry);
    if (revision !== getRevision() || storageSourceSha256 !== getStorageSourceSha256()) throw new Error('Source changed during inventory');
    const drift = option === '--verify' ? verifyProfiles(profiles, declaredToolingModels) : null;
    if (drift?.length) process.exitCode = 1;
    console.log(JSON.stringify({ sourceRevision: revision, storageSourceSha256, toolOnly: true, node: process.version, mongo: mongoVersion,
      mongoose: mongoose.version, profiles, declaredToolingModels, ...(drift && { verification: { passed: drift.length === 0, drift } }) }, null, 2));
  } finally {
    await localRegistry.close();
  }
} finally {
  await replica.stop();
}
