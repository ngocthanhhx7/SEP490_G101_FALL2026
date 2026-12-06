import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose, { Types } from 'mongoose';
import { createServiceCatalogService } from '../../src/services/service-catalog.service.js';
import { createServicePriceService } from '../../src/services/service-price.service.js';
import { createServiceLocationManagement } from '../../src/services/counter-booking/service-location-management.service.js';
import { createPricingRepository } from '../../src/services/pricing/pricing.repository.js';
import { createPricingService } from '../../src/services/pricing/pricing.service.js';
import { createPricingManagement } from '../../src/services/pricing/pricing-management.service.js';
import { createCounterDirectoryService } from '../../src/services/counter-booking/counter-directory.service.js';
import { createGroomingShopServices } from '../../src/services/grooming/grooming-shop-services.service.js';
import { createServiceExistence } from '../../src/services/service-existence.service.js';
import { serviceModel } from '../../src/models/service.model.js';
import { serviceVersionModel } from '../../src/models/service-version.model.js';
import { servicePolicyVersionModel } from '../../src/models/service-policy-version.model.js';
import { servicePriceVersionModel } from '../../src/models/service-price-version.model.js';
import { pricingModels } from '../../src/models/pricing.model.js';
import { petCareModels } from '../../src/models/pet-care.model.js';
import { systemSettingVersionModel } from '../../src/models/system-setting-version.model.js';

let replica;
let connection;
let catalog;
let prices;
let locations;
let pricing;
let pricingManagement;
let counterDirectory;
let groomingShopServices;
let models;

const nowMs = Date.parse('2026-12-06T12:00:00.000Z');
const clock = () => nowMs;
const admin = { userId: String(new Types.ObjectId()), roles: ['ADMIN'], state: 'ACTIVE' };
const customerId = String(new Types.ObjectId());

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_admin_services_g1' }).asPromise();

  const Service = serviceModel(connection);
  const ServiceVersion = serviceVersionModel(connection);
  const PolicyVersion = servicePolicyVersionModel(connection);
  const PriceVersion = servicePriceVersionModel(connection);
  const Setting = systemSettingVersionModel(connection);
  const { PricingPolicy } = pricingModels(connection);
  const { Pet, PetBreed, PetTrait } = petCareModels(connection);
  models = { Service, ServiceVersion, PolicyVersion, PriceVersion, Setting, PricingPolicy, Pet, PetBreed, PetTrait };

  for (const model of Object.values(connection.models)) {
    await model.createCollection();
    await model.createIndexes();
  }

  await Setting.create({
    key: 'SERVICE_CATALOG_VISIBLE',
    version: 1,
    enabled: true,
    effectiveAt: new Date(nowMs - 60000),
    changedBy: new Types.ObjectId(admin.userId),
    reason: 'Enable catalog for tests',
    recordedAt: new Date(nowMs - 60000)
  });

  await PetBreed.create({
    code: 'poodle',
    name: 'Poodle',
    species: 'DOG',
    source: 'synthetic-test-catalog',
    active: true
  });

  await PetTrait.create({
    code: 'prescribed-medication',
    label: 'Uống thuốc theo chỉ dẫn',
    species: ['DOG', 'CAT'],
    explanation: 'Cần cho uống thuốc theo chỉ dẫn của bác sĩ thú y.',
    active: true
  });

  const serviceExists = createServiceExistence(connection);
  prices = createServicePriceService({ connection, PriceVersion, serviceExists, clock });
  const catalogSettings = { isEnabledAt: async () => true };
  catalog = createServiceCatalogService({
    connection,
    Service,
    ServiceVersion,
    PolicyVersion,
    priceProvider: prices,
    catalogSettings,
    clock
  });
  locations = createServiceLocationManagement({ connection, clock });
  const repository = createPricingRepository(connection, clock);
  pricing = createPricingService({ repository, clock });
  pricingManagement = createPricingManagement({ repository, clock });
  counterDirectory = createCounterDirectoryService({
    connection,
    customers: {},
    petCare: { catalog: async () => ({ breeds: [], traits: [] }) },
    catalog
  });
  groomingShopServices = createGroomingShopServices({ connection, clock });
}, 600000);

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
}, 30000);

async function createTestPet({ name = 'Milo', weightKg = 4, traits = [] } = {}) {
  const [pet] = await models.Pet.create([{
    ownerId: new Types.ObjectId(customerId),
    name,
    species: 'DOG',
    breedCode: 'poodle',
    weightKg,
    traits,
    state: 'ACTIVE',
    version: 1
  }]);
  return String(pet._id);
}

describe('Group 1 regressions: IT-N28, ST3-35, ST3-33', () => {
  test('IT-N28: creating a new service does not invent a PricingPolicy before price is entered, and once priced with location & duration it can be quoted', async () => {
    const petId = await createTestPet({ name: 'Bông' });
    const created = await catalog.create({
      actor: admin,
      body: {
        code: 'home-custom-care',
        name: 'Chăm sóc đặc biệt tại nhà',
        description: '',
        scope: 'Cho ăn và theo dõi bé tại nhà',
        species: ['DOG', 'CAT'],
        state: 'ACTIVE',
        locations: ['HOME'],
        durationMinutes: 45,
        effectiveAt: new Date(nowMs - 1000).toISOString(),
        reason: 'Tạo dịch vụ mới'
      }
    });

    // No PricingPolicy invented before Admin enters a price.
    expect(await models.PricingPolicy.countDocuments({ serviceId: created.id })).toBe(0);

    await catalog.setPolicy({
      serviceId: created.id,
      actor: admin,
      body: {
        expectedVersion: 0,
        state: 'PUBLISHED',
        title: 'Điều khoản dịch vụ',
        body: 'Áp dụng theo bảng giá đã công bố.',
        effectiveAt: new Date(nowMs - 1000).toISOString(),
        reason: 'Công bố điều khoản'
      }
    });

    // Admin enters base price -> enables quoting without inventing any default price.
    await prices.createVersion({
      serviceId: created.id,
      actor: admin,
      body: {
        expectedVersion: 0,
        amountVnd: 135000,
        unitLabel: 'buổi',
        effectiveAt: new Date(nowMs - 1000).toISOString(),
        reason: 'Thiết lập giá cơ bản'
      }
    });

    const list = await catalog.publicList();
    const listed = list.services.find(row => row.id === created.id);
    expect(listed).toBeDefined();
    expect(listed.details).toMatchObject({ locations: ['HOME'], durationMinutes: 45 });

    const quote = await pricing.basket(customerId, {
      items: [{ serviceId: created.id, petIds: [petId], durationMinutes: 45, visitCount: 1 }]
    }, { onlineBooking: true });
    expect(quote.totalVnd).toBe(135000);

    // Archive -> hidden from public catalog; restore back to ACTIVE -> visible & quotable again (IT-FE06-UC22-11).
    const archived = await catalog.update({
      serviceId: created.id,
      actor: admin,
      body: {
        expectedVersion: 1,
        name: 'Chăm sóc đặc biệt tại nhà',
        description: 'Mô tả ngắn',
        scope: 'Cho ăn và theo dõi bé tại nhà',
        species: ['DOG', 'CAT'],
        state: 'ARCHIVED',
        effectiveAt: new Date(nowMs - 500).toISOString(),
        reason: 'Tạm lưu trữ dịch vụ'
      }
    });
    expect(archived.state).toBe('ARCHIVED');
    expect((await catalog.publicList()).services.find(row => row.id === created.id)).toBeUndefined();

    const restored = await catalog.update({
      serviceId: created.id,
      actor: admin,
      body: {
        expectedVersion: 2,
        name: 'Chăm sóc đặc biệt tại nhà',
        description: 'Mô tả ngắn',
        scope: 'Cho ăn và theo dõi bé tại nhà',
        species: ['DOG', 'CAT'],
        locations: ['HOME'],
        durationMinutes: 45,
        state: 'ACTIVE',
        effectiveAt: new Date(nowMs - 200).toISOString(),
        reason: 'Khôi phục dịch vụ'
      }
    });
    expect(restored.state).toBe('ACTIVE');
    expect((await catalog.publicList()).services.find(row => row.id === created.id)).toBeDefined();
    const restoredQuote = await pricing.basket(customerId, {
      items: [{ serviceId: created.id, petIds: [petId], durationMinutes: 45, visitCount: 1 }]
    }, { onlineBooking: true });
    expect(restoredQuote.totalVnd).toBe(135000);
  });

  test('IT-N28: home service without durationMinutes is rejected clearly and never guesses 60 minutes', async () => {
    const petId = await createTestPet({ name: 'Cún' });
    const created = await catalog.create({
      actor: admin,
      body: {
        code: 'home-no-duration',
        name: 'Chăm sóc chưa có thời lượng',
        description: 'Mô tả',
        scope: 'Chăm sóc tại nhà',
        species: ['DOG'],
        state: 'ACTIVE',
        locations: ['HOME'],
        effectiveAt: new Date(nowMs - 1000).toISOString(),
        reason: 'Tạo dịch vụ thiếu thời lượng'
      }
    });
    await catalog.setPolicy({
      serviceId: created.id,
      actor: admin,
      body: {
        expectedVersion: 0,
        state: 'PUBLISHED',
        title: 'Điều khoản',
        body: 'Nội dung điều khoản.',
        effectiveAt: new Date(nowMs - 1000).toISOString(),
        reason: 'Xuất bản'
      }
    });
    await prices.createVersion({
      serviceId: created.id,
      actor: admin,
      body: {
        expectedVersion: 0,
        amountVnd: 100000,
        unitLabel: 'buổi',
        effectiveAt: new Date(nowMs - 1000).toISOString(),
        reason: 'Giá cơ bản'
      }
    });

    const listed = (await catalog.publicList()).services.find(row => row.id === created.id);
    expect(listed?.details).toMatchObject({ locations: ['HOME'], durationMinutes: null });

    await expect(pricing.basket(customerId, {
      items: [{ serviceId: created.id, petIds: [petId], durationMinutes: 60, visitCount: 1 }]
    }, { onlineBooking: true })).rejects.toMatchObject({
      status: 409,
      code: 'SERVICE_DURATION_REQUIRED'
    });
  });

  test('ST3-35: backend rejects saving empty locations and legacy services without locations are blocked on online, counter and grooming channels', async () => {
    const petId = await createTestPet({ name: 'Lucky' });
    const created = await catalog.create({
      actor: admin,
      body: {
        code: 'legacy-no-location',
        name: 'Dịch vụ cũ chưa có nơi',
        description: 'Mô tả',
        scope: 'Phạm vi chăm sóc',
        species: ['DOG'],
        state: 'ACTIVE',
        effectiveAt: new Date(nowMs - 1000).toISOString(),
        reason: 'Dữ liệu cũ chưa gán nơi'
      }
    });
    await catalog.setPolicy({
      serviceId: created.id,
      actor: admin,
      body: {
        expectedVersion: 0,
        state: 'PUBLISHED',
        title: 'Điều khoản',
        body: 'Nội dung điều khoản.',
        effectiveAt: new Date(nowMs - 1000).toISOString(),
        reason: 'Xuất bản'
      }
    });
    await prices.createVersion({
      serviceId: created.id,
      actor: admin,
      body: {
        expectedVersion: 0,
        amountVnd: 90000,
        unitLabel: 'buổi',
        effectiveAt: new Date(nowMs - 1000).toISOString(),
        reason: 'Giá cơ bản'
      }
    });
    // Simulate legacy service with empty locations array.
    await models.Service.updateOne(
      { _id: new Types.ObjectId(created.id) },
      { $set: { presentation: { category: 'Vệ sinh', locations: [], durationMinutes: 60, preparation: [], exclusions: [], faq: [], updatedAt: new Date(nowMs) } } }
    );

    // 1. Admin cannot save empty locations.
    await expect(locations.update(admin, created.id, {
      locations: [],
      expectedVersion: 1,
      reason: 'Thử bỏ hết nơi làm'
    })).rejects.toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });

    // 2. Online booking rejects it.
    await expect(pricing.basket(customerId, {
      items: [{ serviceId: created.id, petIds: [petId], durationMinutes: 60, visitCount: 1 }]
    }, { onlineBooking: true })).rejects.toMatchObject({
      status: 422,
      code: 'ONLINE_BOOKING_SERVICE_UNSUPPORTED'
    });

    // 3. Counter booking hides it.
    const counter = await counterDirectory.services();
    expect(counter.services.find(row => row.id === created.id)).toBeUndefined();

    // 4. Grooming appointment hides & rejects it.
    const shopList = await groomingShopServices.list();
    expect(shopList.find(row => row.id === created.id)).toBeUndefined();
    await expect(groomingShopServices.resolve([created.id])).rejects.toMatchObject({
      status: 409,
      code: 'SERVICE_UNAVAILABLE'
    });
  });

  test('ST3-33: Admin adds a pet trait surcharge rule and customer can quote base price plus surcharge', async () => {
    const petId = await createTestPet({ name: 'Miu', traits: ['prescribed-medication'] });
    const created = await catalog.create({
      actor: admin,
      body: {
        code: 'home-trait-surcharge',
        name: 'Chăm sóc tại nhà có phụ phí',
        description: 'Mô tả',
        scope: 'Chăm sóc tại nhà',
        species: ['DOG', 'CAT'],
        state: 'ACTIVE',
        locations: ['HOME'],
        durationMinutes: 60,
        effectiveAt: new Date(nowMs - 1000).toISOString(),
        reason: 'Tạo dịch vụ kiểm tra phụ phí'
      }
    });
    await catalog.setPolicy({
      serviceId: created.id,
      actor: admin,
      body: {
        expectedVersion: 0,
        state: 'PUBLISHED',
        title: 'Điều khoản',
        body: 'Nội dung.',
        effectiveAt: new Date(nowMs - 1000).toISOString(),
        reason: 'Xuất bản'
      }
    });
    await prices.createVersion({
      serviceId: created.id,
      actor: admin,
      body: {
        expectedVersion: 0,
        amountVnd: 120000,
        unitLabel: 'buổi',
        effectiveAt: new Date(nowMs - 1000).toISOString(),
        reason: 'Giá cơ bản'
      }
    });

    // Before adding rule: pet with prescribed-medication cannot be quoted (MSG177).
    await expect(pricing.basket(customerId, {
      items: [{ serviceId: created.id, petIds: [petId], durationMinutes: 60, visitCount: 1 }]
    }, { onlineBooking: true })).rejects.toMatchObject({
      status: 409,
      code: 'PRICING_REVIEW_REQUIRED'
    });

    // Admin reads policy & adds surcharge rule (+25% = 2500 bps) for prescribed-medication.
    const current = await pricingManagement.readPolicy(created.id);
    expect(current.traits).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'prescribed-medication', label: 'Uống thuốc theo chỉ dẫn' })
    ]));

    const updated = await pricingManagement.updateRules(admin, created.id, {
      expectedVersion: current.latestVersion,
      effectiveAt: new Date(nowMs - 500).toISOString(),
      reason: 'Thêm phụ phí uống thuốc theo chỉ dẫn',
      rules: [
        ...current.policy.rules,
        {
          code: 'prescribed-medication',
          label: 'Uống thuốc theo chỉ dẫn',
          explanation: 'Phụ phí đặc điểm chăm sóc uống thuốc theo chỉ dẫn.',
          exclusiveGroup: 'BEHAVIOUR_HEALTH',
          scope: 'PET',
          bps: 2500,
          flatVnd: 0,
          when: { traitCode: 'prescribed-medication' }
        }
      ]
    });
    expect(updated.version).toBe(current.latestVersion + 1);

    // Now customer quotes base (120,000) + 25% surcharge (30,000) = 150,000 VND.
    const quote = await pricing.basket(customerId, {
      items: [{ serviceId: created.id, petIds: [petId], durationMinutes: 60, visitCount: 1 }]
    }, { onlineBooking: true });
    expect(quote.baseVnd).toBe(120000);
    expect(quote.surchargeVnd).toBe(30000);
    expect(quote.totalVnd).toBe(150000);
  });
});
