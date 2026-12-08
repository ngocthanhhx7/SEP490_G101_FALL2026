import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { serviceModel } from '../../src/models/service.model.js';
import { serviceVersionModel } from '../../src/models/service-version.model.js';
import { servicePolicyVersionModel } from '../../src/models/service-policy-version.model.js';
import { servicePriceVersionModel } from '../../src/models/service-price-version.model.js';
import { systemSettingVersionModel } from '../../src/models/system-setting-version.model.js';
import { pricingModels } from '../../src/models/pricing.model.js';
import { payrollModels } from '../../src/models/payroll.model.js';
import { provisionServicePresentation, onlineVisitLocations } from '../../src/services/service-presentation.service.js';
import { createServiceCatalogService } from '../../src/services/service-catalog.service.js';
import { createServicePriceService } from '../../src/services/service-price.service.js';
import { createGroomingShopServices } from '../../src/services/grooming/grooming-shop-services.service.js';
import { createEmployeeScheduleRepository } from '../../src/services/employee-scheduling/employee-schedule.repository.js';
import {
  SHOP_GROOMING_SERVICE_FILTER,
  isShopGroomingPresentation,
  isShopGroomingService
} from '../../src/utils/shop-grooming.js';

const NOW = new Date('2026-12-08T05:00:00.000Z');
const clock = () => NOW.getTime();
const actorId = new Types.ObjectId();

const CASES = [
  { code: 'spa-padded-ve-sinh', category: ' Vệ sinh ', locations: ['FACILITY'], expectedSpa: true, expectedPublicCategory: 'Vệ sinh' },
  { code: 'spa-padded-lam-dep-multi', category: 'Làm đẹp ', locations: ['FACILITY', 'HOME'], expectedSpa: true, expectedPublicCategory: 'Làm đẹp' },
  { code: 'spa-bom-ve-sinh', category: '\uFEFFVệ sinh\uFEFF', locations: ['FACILITY'], expectedSpa: true, expectedPublicCategory: 'Vệ sinh' },
  { code: 'spa-bom-lam-dep-multi', category: '\uFEFFLàm đẹp\uFEFF', locations: ['FACILITY', 'HOME'], expectedSpa: true, expectedPublicCategory: 'Làm đẹp' },
  { code: 'spa-zs-line-sep-ve-sinh', category: '\u2028\u3000Vệ sinh\u2029\u2003', locations: ['FACILITY'], expectedSpa: true, expectedPublicCategory: 'Vệ sinh' },
  { code: 'spa-blank-spaces', category: '   ', locations: ['FACILITY'], expectedSpa: true, expectedPublicCategory: undefined },
  { code: 'spa-blank-tab-newline', category: '\t\n ', locations: ['FACILITY'], expectedSpa: true, expectedPublicCategory: undefined },
  { code: 'spa-blank-nbsp', category: '\u00a0', locations: ['FACILITY'], expectedSpa: true, expectedPublicCategory: undefined },
  { code: 'spa-blank-bom', category: '\uFEFF', locations: ['FACILITY'], expectedSpa: true, expectedPublicCategory: undefined },
  { code: 'spa-missing-category', category: undefined, locations: ['FACILITY'], expectedSpa: true, expectedPublicCategory: undefined },
  { code: 'spa-null-category', category: null, locations: ['FACILITY'], expectedSpa: true, expectedPublicCategory: undefined },
  { code: 'spa-empty-category', category: '', locations: ['FACILITY'], expectedSpa: true, expectedPublicCategory: undefined },
  { code: 'legacy-luu-tru', category: 'Lưu trú', locations: ['FACILITY'], expectedSpa: false, expectedPublicCategory: 'Lưu trú' },
  { code: 'legacy-cham-soc', category: 'Chăm sóc', locations: ['FACILITY'], expectedSpa: false, expectedPublicCategory: 'Chăm sóc' },
  { code: 'legacy-cham-soc-padded', category: ' Chăm sóc ', locations: ['FACILITY'], expectedSpa: false, expectedPublicCategory: 'Chăm sóc' },
  { code: 'multi-missing-category', category: undefined, locations: ['FACILITY', 'HOME'], expectedSpa: false, expectedPublicCategory: undefined },
  { code: 'multi-blank-category', category: '   ', locations: ['HOME', 'FACILITY'], expectedSpa: false, expectedPublicCategory: undefined },
  { code: 'multi-bom-only', category: '\uFEFF', locations: ['FACILITY', 'HOME'], expectedSpa: false, expectedPublicCategory: undefined },
  { code: 'multi-bom-whitespace-only', category: '\uFEFF\u00a0\u2028\u3000\uFEFF', locations: ['HOME', 'FACILITY'], expectedSpa: false, expectedPublicCategory: undefined },
  { code: 'multi-null-outdoor', category: null, locations: ['FACILITY', 'OUTDOOR'], expectedSpa: false, expectedPublicCategory: undefined },
  { code: 'home-only-grooming', category: ' Vệ sinh ', locations: ['HOME'], expectedSpa: false, expectedPublicCategory: 'Vệ sinh' },
  { code: 'outdoor-only-empty', category: '', locations: ['OUTDOOR'], expectedSpa: false, expectedPublicCategory: undefined },
  { code: 'nul-padded-ve-sinh', category: '\u0000Vệ sinh\u0000', locations: ['FACILITY'], expectedSpa: false, expectedPublicCategory: '\u0000Vệ sinh\u0000' },
  { code: 'nul-only-facility', category: '\u0000', locations: ['FACILITY'], expectedSpa: false, expectedPublicCategory: '\u0000' }
];

let replica;
let connection;
let Service;
let catalog;
let shopServices;
let scheduleRepo;
const serviceIdsByCode = new Map();

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({
    binary: { version: '8.0.34' },
    replSet: { count: 1, storageEngine: 'wiredTiger' }
  });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'pwc_shop_grooming_filter_test' }).asPromise();

  Service = serviceModel(connection);
  const ServiceVersion = serviceVersionModel(connection);
  const PolicyVersion = servicePolicyVersionModel(connection);
  const ServicePriceVersion = servicePriceVersionModel(connection);
  const SystemSettingVersion = systemSettingVersionModel(connection);
  const { PricingPolicy } = pricingModels(connection);
  const { EmploymentContract } = payrollModels(connection);

  await Promise.all([
    Service, ServiceVersion, PolicyVersion, ServicePriceVersion, SystemSettingVersion, PricingPolicy, EmploymentContract
  ].map(async model => {
    await model.createCollection();
    await model.createIndexes();
  }));

  await SystemSettingVersion.create([{
    key: 'SERVICE_CATALOG_VISIBLE',
    version: 1,
    enabled: true,
    effectiveAt: new Date(NOW.getTime() - 86400000),
    changedBy: actorId,
    reason: 'Enable catalog for shop grooming consistency test',
    recordedAt: NOW
  }]);

  const effectiveAt = new Date(NOW.getTime() - 3600000);
  for (const item of CASES) {
    const [service] = await Service.create([{ code: item.code, createdAt: effectiveAt, createdBy: actorId }]);
    serviceIdsByCode.set(item.code, service._id);

    const details = {
      locations: item.locations,
      durationMinutes: 60,
      preparation: ['Chuẩn bị cơ bản'],
      exclusions: ['Không bao gồm điều trị thú y'],
      faq: [{ question: 'Thời lượng?', answer: '60 phút.' }],
      updatedAt: effectiveAt,
      ...(item.category !== undefined ? { category: item.category } : {})
    };
    await provisionServicePresentation({ connection, serviceId: service._id, details });

    await ServiceVersion.create([{
      serviceId: service._id,
      version: 1,
      name: `Dịch vụ ${item.code}`,
      description: 'Mô tả kiểm thử tính nhất quán bộ lọc spa.',
      scope: 'Phạm vi kiểm thử.',
      species: ['DOG', 'CAT'],
      state: 'ACTIVE',
      effectiveAt,
      changedBy: actorId,
      reason: 'Seed test service',
      recordedAt: effectiveAt
    }]);

    await PolicyVersion.create([{
      serviceId: service._id,
      version: 1,
      title: 'Chính sách kiểm thử',
      body: 'Chính sách áp dụng cho kiểm thử.',
      state: 'PUBLISHED',
      effectiveAt,
      changedBy: actorId,
      reason: 'Publish test policy',
      recordedAt: effectiveAt
    }]);

    await ServicePriceVersion.create([{
      serviceId: service._id,
      version: 1,
      amountVnd: 150000,
      unitLabel: 'lần',
      currency: 'VND',
      effectiveAt,
      changedBy: actorId,
      reason: 'Seed test price',
      recordedAt: effectiveAt
    }]);

    await PricingPolicy.create([{
      serviceId: service._id,
      version: 1,
      status: 'APPROVED',
      effectiveAt,
      approvedAt: effectiveAt,
      approvalSource: 'TEST_SEED',
      reason: 'Approve pricing policy for test',
      billingMode: 'PER_VISIT',
      unitMinutes: 60,
      maxPets: 1,
      extraPetBps: 0,
      maxSurchargeBps: 10000,
      orderStepVnd: 5000000,
      orderStepBps: 200,
      maxOrderTierBps: 2000,
      groupStrategy: 'MAX',
      comboPerVisitBps: 100,
      comboMaxBps: 1000,
      rules: []
    }]);
  }

  const priceProvider = createServicePriceService({
    connection,
    PriceVersion: ServicePriceVersion,
    serviceExists: async id => Boolean(await Service.exists({ _id: id })),
    clock
  });
  catalog = createServiceCatalogService({
    connection,
    Service,
    ServiceVersion,
    PolicyVersion,
    priceProvider,
    catalogSettings: { isEnabledAt: async () => true },
    clock
  });
  shopServices = createGroomingShopServices({ connection, clock });
  scheduleRepo = createEmployeeScheduleRepository({ connection, clock, coverageAreas: [] });
}, 120000);

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
}, 30000);

describe('MongoDB SHOP_GROOMING_SERVICE_FILTER parity with JS helpers and public catalog normalization', () => {
  test('SHOP_GROOMING_SERVICE_FILTER matches the exact same services as isShopGroomingService and isShopGroomingPresentation', async () => {
    const allDocs = await Service.find({}).select('code presentation').lean();
    const matchedDocs = await Service.find(SHOP_GROOMING_SERVICE_FILTER).select('code presentation').lean();
    const matchedCodes = new Set(matchedDocs.map(doc => doc.code));
    const expectedSpaCodes = new Set(CASES.filter(item => item.expectedSpa).map(item => item.code));

    expect(matchedCodes).toEqual(expectedSpaCodes);
    for (const doc of allDocs) {
      const expected = expectedSpaCodes.has(doc.code);
      expect(isShopGroomingService(doc)).toBe(expected);
      expect(isShopGroomingPresentation(doc.presentation)).toBe(expected);
      expect(matchedCodes.has(doc.code)).toBe(expected);
    }
  });

  test('groomingShopServices.list and resolve accept padded/blank/missing/null/empty spa services and reject legacy or multi-location non-spa services', async () => {
    const listed = await shopServices.list();
    const listedCodes = new Set(listed.map(row => row.code));
    const expectedSpa = CASES.filter(item => item.expectedSpa);
    const expectedNonSpa = CASES.filter(item => !item.expectedSpa);

    expect(listedCodes).toEqual(new Set(expectedSpa.map(item => item.code)));
    expect(listed.every(row => row.bookable)).toBe(true);

    const resolved = await shopServices.resolve(expectedSpa.map(item => String(serviceIdsByCode.get(item.code))));
    expect(resolved.size).toBe(expectedSpa.length);

    for (const item of expectedNonSpa) {
      await expect(shopServices.resolve([String(serviceIdsByCode.get(item.code))]))
        .rejects.toMatchObject({ status: 409, code: 'SERVICE_UNAVAILABLE' });
    }
  });

  test('employeeScheduleRepository.registrationContract grants shopHoursAllowed consistently for Mongo-stored padded/blank categories', async () => {
    const { EmploymentContract } = payrollModels(connection);
    async function checkShopHoursAllowed(code) {
      const sitterId = new Types.ObjectId();
      await EmploymentContract.create([{
        employeeId: sitterId,
        employeeCode: `TEST-${sitterId.toString().slice(-6)}`,
        version: 1,
        employmentType: 'FULL_TIME',
        salaryBasis: 'GROSS',
        monthlyBaseVnd: 10000000,
        payCycle: 'MONTHLY',
        weeklyMinutes: 2400,
        signedAt: new Date(NOW.getTime() - 86400000),
        effectiveAt: new Date(NOW.getTime() - 86400000),
        contractReference: `HD-${code}`,
        workplaceRegion: 1,
        workplaceReference: 'Hà Nội',
        verifiedBy: actorId,
        recordedAt: NOW
      }]);
      await connection.db.collection('aisitterprofiles').insertOne({
        userId: sitterId,
        active: true,
        serviceIds: [serviceIdsByCode.get(code)]
      });
      const contract = await scheduleRepo.registrationContract(String(sitterId));
      return contract.shopHoursAllowed;
    }

    for (const code of ['spa-padded-ve-sinh', 'spa-padded-lam-dep-multi', 'spa-bom-ve-sinh', 'spa-bom-lam-dep-multi', 'spa-zs-line-sep-ve-sinh', 'spa-blank-spaces', 'spa-blank-bom', 'spa-missing-category', 'spa-null-category', 'spa-empty-category']) {
      expect(await checkShopHoursAllowed(code)).toBe(true);
    }
    for (const code of ['legacy-luu-tru', 'legacy-cham-soc-padded', 'multi-missing-category', 'multi-blank-category', 'multi-bom-only', 'multi-bom-whitespace-only', 'home-only-grooming', 'nul-padded-ve-sinh', 'nul-only-facility']) {
      expect(await checkShopHoursAllowed(code)).toBe(false);
    }
  });

  test('provisionServicePresentation normalizes stored presentation.category using the shared trim set', async () => {
    const docs = await Service.find({}).select('code presentation').lean();
    const byCode = new Map(docs.map(doc => [doc.code, doc]));
    for (const item of CASES) {
      const doc = byCode.get(item.code);
      expect(doc.presentation?.category).toBe(item.expectedPublicCategory);
    }
  });

  test('raw unnormalized MongoDB presentation.category documents (BOM, Zs, whitespace, NUL) match identically across Mongo $trim, list/resolve, publicList and JS helpers', async () => {
    // Re-write raw unnormalized strings directly into MongoDB to exercise SHOP_GROOMING_SERVICE_FILTER $trim on legacy data.
    for (const item of CASES) {
      const _id = serviceIdsByCode.get(item.code);
      if (item.category === undefined) {
        await Service.collection.updateOne({ _id }, { $unset: { 'presentation.category': '' } });
      } else {
        await Service.collection.updateOne({ _id }, { $set: { 'presentation.category': item.category } });
      }
    }

    const rawDocs = await Service.find({}).select('code presentation').lean();
    const matchedDocs = await Service.find(SHOP_GROOMING_SERVICE_FILTER).select('code presentation').lean();
    const matchedCodes = new Set(matchedDocs.map(doc => doc.code));
    const expectedSpa = CASES.filter(item => item.expectedSpa);
    const expectedNonSpa = CASES.filter(item => !item.expectedSpa);
    const expectedSpaCodes = new Set(expectedSpa.map(item => item.code));

    expect(matchedCodes).toEqual(expectedSpaCodes);
    for (const doc of rawDocs) {
      const expected = expectedSpaCodes.has(doc.code);
      expect(isShopGroomingService(doc)).toBe(expected);
      expect(isShopGroomingPresentation(doc.presentation)).toBe(expected);
      expect(matchedCodes.has(doc.code)).toBe(expected);
    }

    const listed = await shopServices.list();
    expect(new Set(listed.map(row => row.code))).toEqual(expectedSpaCodes);

    const resolved = await shopServices.resolve(expectedSpa.map(item => String(serviceIdsByCode.get(item.code))));
    expect(resolved.size).toBe(expectedSpa.length);
    for (const item of expectedNonSpa) {
      await expect(shopServices.resolve([String(serviceIdsByCode.get(item.code))]))
        .rejects.toMatchObject({ status: 409, code: 'SERVICE_UNAVAILABLE' });
    }

    const { services } = await catalog.publicList();
    const byCode = new Map(services.map(row => [row.code, row]));
    for (const item of CASES) {
      const row = byCode.get(item.code);
      if (item.expectedPublicCategory === undefined) {
        expect(row.details).not.toHaveProperty('category');
      } else {
        expect(row.details.category).toBe(item.expectedPublicCategory);
      }
      expect(isShopGroomingService(row)).toBe(item.expectedSpa);
    }
  });

  test('publicList trims padded category and omits whitespace-only category while matching onlineVisitLocations and isShopGroomingService', async () => {
    const { services } = await catalog.publicList();
    const byCode = new Map(services.map(row => [row.code, row]));

    for (const item of CASES) {
      const row = byCode.get(item.code);
      expect(row).toBeDefined();
      if (item.expectedPublicCategory === undefined) {
        expect(row.details).not.toHaveProperty('category');
      } else {
        expect(row.details.category).toBe(item.expectedPublicCategory);
      }
      expect(isShopGroomingService(row)).toBe(item.expectedSpa);
      const visitLocations = onlineVisitLocations(row.details);
      expect(visitLocations.includes('FACILITY')).toBe(item.locations.includes('FACILITY') && !item.expectedSpa);
    }
  });
});
