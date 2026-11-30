import { afterAll, beforeAll, expect, test } from '@jest/globals';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { createCatalogChange } from '../../src/models/catalog-change-provenance.model.js';
import { systemSettingVersionModel } from '../../src/models/system-setting-version.model.js';
import { createSystemSettingsService } from '../../src/services/system-settings.service.js';
import { createPickupFeeSettings } from '../../src/services/pickup/pickup-fee-settings.service.js';
import { createBookingPolicyService } from '../../src/services/booking-proposals/booking-policy.service.js';
import {
  inspectSystemSettingValidator,
  upgradeSystemSettingValidator
} from '../../src/services/system-setting-storage.service.js';

let replica;
let connection;
const ADMIN_ID = '507f1f77bcf86cd799439001';
const actor = { userId: ADMIN_ID, roles: ['ADMIN'], state: 'ACTIVE' };

const legacyValidator = {
  $jsonSchema: {
    bsonType: 'object',
    required: ['changeAudit'],
    properties: {
      changeAudit: {
        bsonType: 'object',
        additionalProperties: false,
        required: ['eventId', 'action', 'changedFields'],
        properties: {
          eventId: { bsonType: 'objectId' },
          action: { enum: ['SERVICE_CATALOG_VISIBILITY_CHANGED'] },
          changedFields: { bsonType: 'array', maxItems: 32, items: { bsonType: 'string' } }
        }
      }
    }
  }
};

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'pwc_setting_validator_test' }).asPromise();
}, 600000);

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
}, 30000);

test('inspects and additively upgrades legacy 1-action systemsettingversions validator safely', async () => {
  expect(await inspectSystemSettingValidator(connection.db)).toMatchObject({
    state: 'COLLECTION_MISSING'
  });

  const Model = systemSettingVersionModel(connection);
  await Model.createCollection();
  await Model.createIndexes();
  expect(await inspectSystemSettingValidator(connection.db)).toMatchObject({
    state: 'NO_VALIDATOR'
  });
  await expect(upgradeSystemSettingValidator({ db: connection.db, apply: true }))
    .rejects.toThrow('SYSTEM_SETTING_VALIDATOR_NO_VALIDATOR');

  await connection.db.collection('users').insertOne({
    _id: new mongoose.Types.ObjectId(ADMIN_ID),
    roles: ['ADMIN'],
    state: 'ACTIVE'
  });
  const seedDoc = await Model.create({
    changeAudit: createCatalogChange('SERVICE_CATALOG_VISIBILITY_CHANGED', ['enabled']),
    key: 'SERVICE_CATALOG_VISIBLE',
    version: 1,
    enabled: true,
    effectiveAt: new Date('2026-10-30T00:00:00.000Z'),
    changedBy: new mongoose.Types.ObjectId(ADMIN_ID),
    reason: 'Initial catalog provisioning',
    recordedAt: new Date('2026-10-30T00:00:00.000Z')
  });

  await connection.db.command({
    collMod: 'systemsettingversions',
    validator: legacyValidator,
    validationLevel: 'strict',
    validationAction: 'error'
  });

  const dryRun = await upgradeSystemSettingValidator({ db: connection.db, apply: false });
  expect(dryRun).toMatchObject({
    state: 'UPGRADE_REQUIRED',
    apply: false,
    changed: false,
    extraActions: []
  });
  expect(dryRun.missingActions).toEqual(expect.arrayContaining([
    'PICKUP_FEES_CHANGED',
    'FAULTY_PRODUCT_REPORT_DAYS_CHANGED',
    'BOOKING_SCHEDULE_LIMITS_CHANGED'
  ]));

  const settings = createSystemSettingsService({ connection, SettingVersion: Model });
  const pickup = createPickupFeeSettings({ connection });
  const bookingPolicy = createBookingPolicyService({ connection });

  await expect(settings.updateFaultyProductReportDays({ body: { expectedVersion: 0, days: 10 }, actor }))
    .rejects.toMatchObject({ status: 503, code: 'SYSTEM_SETTING_STORAGE_NOT_READY' });
  await expect(pickup.update(actor, {
    expectedVersion: 0,
    effectiveAt: '2026-11-30T00:00:00.000Z',
    reason: 'Bảng phí đón mới',
    maxKm: 5,
    tiers: [{ fromKm: 0, toKm: 5, feeVnd: 20000 }]
  })).rejects.toMatchObject({ status: 503, code: 'SYSTEM_SETTING_STORAGE_NOT_READY' });

  const applied = await upgradeSystemSettingValidator({ db: connection.db, apply: true });
  expect(applied).toMatchObject({
    state: 'READY',
    apply: true,
    changed: true,
    missingActions: [],
    extraActions: []
  });
  expect(await upgradeSystemSettingValidator({ db: connection.db, apply: true })).toMatchObject({
    state: 'READY',
    changed: false
  });

  const retained = await connection.collection('systemsettingversions').findOne({ _id: seedDoc._id });
  expect(retained.reason).toBe('Initial catalog provisioning');

  const savedDays = await settings.updateFaultyProductReportDays({
    body: { expectedVersion: 0, days: 10, reason: 'Mở rộng báo lỗi' },
    actor
  });
  expect(savedDays.days).toBe(10);

  const savedPickup = await pickup.update(actor, {
    expectedVersion: 0,
    effectiveAt: '2026-11-30T00:00:00.000Z',
    reason: 'Bảng phí đón mới',
    maxKm: 5,
    tiers: [{ fromKm: 0, toKm: 5, feeVnd: 20000 }]
  });
  expect(savedPickup.version).toBe(1);

  const savedPolicy = await bookingPolicy.update(actor, {
    expectedVersion: 0,
    noticeHours: 4,
    maxSpanDays: 14,
    reason: 'Cập nhật giới hạn lịch mới'
  });
  expect(savedPolicy.version).toBe(1);

  // Refuses incompatible foreign validators
  await connection.db.command({
    collMod: 'systemsettingversions',
    validator: legacyValidator,
    validationLevel: 'strict',
    validationAction: 'warn'
  });
  expect(await inspectSystemSettingValidator(connection.db)).toMatchObject({
    state: 'INCOMPATIBLE_VALIDATOR'
  });
  await expect(upgradeSystemSettingValidator({ db: connection.db, apply: true }))
    .rejects.toThrow('SYSTEM_SETTING_VALIDATOR_INCOMPATIBLE_VALIDATOR');
});
