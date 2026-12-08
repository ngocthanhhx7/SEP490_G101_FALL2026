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
import { createCounterCheckout } from '../../src/services/counter-booking/counter-checkout.service.js';
import { createPublicServicePricing } from '../../src/services/pricing/public-service-pricing.service.js';
import { createGroomingShopServices } from '../../src/services/grooming/grooming-shop-services.service.js';
import { createGroomingPricing } from '../../src/services/grooming/grooming-pricing.service.js';
import { onlineVisitLocations } from '../../src/services/service-presentation.service.js';
import { createServiceExistence } from '../../src/services/service-existence.service.js';
import { provisionDemoCatalog } from '../../src/services/demo-catalog-provisioning.service.js';
import { provisionFinanceSources } from '../../src/services/settlements/source-provisioning.js';
import { userModel } from '../../src/models/user.model.js';
import { serviceModel } from '../../src/models/service.model.js';
import { serviceVersionModel } from '../../src/models/service-version.model.js';
import { servicePolicyVersionModel } from '../../src/models/service-policy-version.model.js';
import { servicePriceVersionModel } from '../../src/models/service-price-version.model.js';
import { pricingModels } from '../../src/models/pricing.model.js';
import { petCareModels } from '../../src/models/pet-care.model.js';
import { publicPolicyVersionModel } from '../../src/models/public-policy-version.model.js';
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

  test('PR #797 review: editing a FACILITY-only spa service preserves durationMinutes and stays resolvable', async () => {
    // Seed a FACILITY spa service (pet-bathing, category: 'Vệ sinh', durationMinutes: 60) via the
    // production catalog seeder because the Admin create form does not expose presentation.category.
    await provisionDemoCatalog({ connection, clock });
    const adminList = await catalog.listAdmin();
    const bathing = adminList.find(row => row.code === 'pet-bathing');
    expect(bathing).toBeDefined();
    expect(bathing.locations).toEqual(['FACILITY']);
    expect(bathing.durationMinutes).toBe(60);

    const beforeResolve = await groomingShopServices.resolve([bathing.id]);
    expect(beforeResolve.get(bathing.id)).toMatchObject({ bookable: true, durationMinutes: 60 });

    // 1. Metadata edit omitting durationMinutes (matches frontend form for FACILITY-only services).
    const firstEdit = await catalog.update({
      serviceId: bathing.id,
      actor: admin,
      body: {
        expectedVersion: bathing.version,
        name: 'Tắm và vệ sinh thú cưng cao cấp',
        description: 'Cập nhật mô tả dịch vụ tại cửa hàng.',
        scope: bathing.scope,
        species: bathing.species,
        locations: ['FACILITY'],
        state: 'ACTIVE',
        effectiveAt: new Date(nowMs - 200).toISOString(),
        reason: 'Cập nhật tên và mô tả dịch vụ cửa hàng'
      }
    });
    const afterOmit = (await catalog.listAdmin()).find(row => row.id === bathing.id);
    expect(afterOmit.durationMinutes).toBe(60);
    const resolvedAfterOmit = await groomingShopServices.resolve([bathing.id]);
    expect(resolvedAfterOmit.get(bathing.id)).toMatchObject({ bookable: true, durationMinutes: 60 });

    // 2. Defensive backend guard: sending durationMinutes: null for FACILITY-only still keeps 60 (never $unset).
    const secondEdit = await catalog.update({
      serviceId: bathing.id,
      actor: admin,
      body: {
        expectedVersion: firstEdit.version,
        name: 'Tắm và vệ sinh thú cưng',
        description: 'Khôi phục tên gốc dịch vụ cửa hàng.',
        scope: bathing.scope,
        species: bathing.species,
        locations: ['FACILITY'],
        durationMinutes: null,
        state: 'ACTIVE',
        effectiveAt: new Date(nowMs - 100).toISOString(),
        reason: 'Kiểm tra bảo toàn thời lượng khi payload gửi null'
      }
    });
    const afterNull = (await catalog.listAdmin()).find(row => row.id === bathing.id);
    expect(afterNull.durationMinutes).toBe(60);
    const resolvedAfterNull = await groomingShopServices.resolve([bathing.id]);
    expect(resolvedAfterNull.get(bathing.id)).toMatchObject({ bookable: true, durationMinutes: 60 });

    // 3. Legacy FACILITY-only record missing durationMinutes in DB gets auto-filled to 60 on edit.
    await models.Service.updateOne(
      { _id: new Types.ObjectId(bathing.id) },
      { $unset: { 'presentation.durationMinutes': 1 } }
    );
    await catalog.update({
      serviceId: bathing.id,
      actor: admin,
      body: {
        expectedVersion: secondEdit.version,
        name: 'Tắm và vệ sinh thú cưng chuẩn',
        description: 'Bổ sung mô tả chuẩn.',
        scope: bathing.scope,
        species: bathing.species,
        locations: ['FACILITY'],
        state: 'ACTIVE',
        effectiveAt: new Date(nowMs - 50).toISOString(),
        reason: 'Cập nhật dịch vụ cửa hàng chưa có thời lượng trong DB'
      }
    });
    const afterFill = (await catalog.listAdmin()).find(row => row.id === bathing.id);
    expect(afterFill.durationMinutes).toBe(60);
    const resolvedAfterFill = await groomingShopServices.resolve([bathing.id]);
    expect(resolvedAfterFill.get(bathing.id)).toMatchObject({ bookable: true, durationMinutes: 60 });
  });

  test('IT-FE06-UC22-03: creating a FACILITY-only service without category auto-fills 60 minutes, enters shop grooming online/counter/size-pricing, and preserves non-spa and multi-location services', async () => {
    const petId = await createTestPet({ name: 'Miu', weightKg: 14 });
    const created = await catalog.create({
      actor: admin,
      body: {
        code: 'shop-new-care',
        name: 'Tắm dưỡng lông tại cửa hàng mới',
        description: 'Dịch vụ mới tạo từ form chỉ tại cửa hàng.',
        scope: 'Tắm và dưỡng lông tại cửa hàng theo quy trình chuẩn',
        species: ['DOG', 'CAT'],
        locations: ['FACILITY'],
        state: 'ACTIVE',
        effectiveAt: new Date(nowMs - 1000).toISOString(),
        reason: 'Tạo mới dịch vụ chỉ tại cửa hàng'
      }
    });
    await catalog.setPolicy({
      serviceId: created.id,
      actor: admin,
      body: {
        expectedVersion: 0,
        state: 'PUBLISHED',
        title: 'Điều khoản tại cửa hàng',
        body: 'Áp dụng tại cửa hàng.',
        effectiveAt: new Date(nowMs - 1000).toISOString(),
        reason: 'Xuất bản điều khoản'
      }
    });
    const basePrice = await prices.createVersion({
      serviceId: created.id,
      actor: admin,
      body: {
        expectedVersion: 0,
        amountVnd: 120000,
        unitLabel: 'lần',
        effectiveAt: new Date(nowMs - 1000).toISOString(),
        reason: 'Đặt giá cơ bản tại cửa hàng'
      }
    });

    // Add a weight-based surcharge rule (DOG > 10 kg -> +20%) to verify grooming size pricing picks up the new shop service.
    const currentPolicy = await pricingManagement.readPolicy(created.id);
    await pricingManagement.updateRules(admin, created.id, {
      expectedVersion: currentPolicy.latestVersion,
      effectiveAt: new Date(nowMs - 500).toISOString(),
      reason: 'Cấu hình phụ phí cân nặng cho dịch vụ spa mới',
      rules: [
        {
          code: 'DOG_OVER_10KG',
          label: 'Chó trên 10 kg',
          explanation: 'Phụ phí cân nặng cho chó trên 10 kg.',
          exclusiveGroup: 'WEIGHT',
          scope: 'PET',
          bps: 2000,
          flatVnd: 0,
          when: { species: 'DOG', minWeightKg: 10, minInclusive: false }
        }
      ]
    });

    // 1. Public catalog keeps category absent (no fake category) and auto-fills durationMinutes: 60.
    const listed = (await catalog.publicList()).services.find(row => row.id === created.id);
    expect(listed?.details).toMatchObject({ locations: ['FACILITY'], durationMinutes: 60 });
    expect(listed?.details?.category).toBeUndefined();

    // 2. Grooming shop services list & resolve include the new FACILITY-only service.
    const shopList = await groomingShopServices.list();
    expect(shopList.find(row => row.id === created.id)).toMatchObject({
      id: created.id,
      bookable: true,
      durationMinutes: 60,
      fromPriceVnd: 120000
    });
    const resolved = await groomingShopServices.resolve([created.id]);
    expect(resolved.get(created.id)).toMatchObject({ bookable: true, durationMinutes: 60 });

    // 3. Grooming size-based public pricing recognizes the new FACILITY-only service and computes weight brackets.
    const readPublicPricing = createPublicServicePricing({ connection, clock });
    const publicPricing = await readPublicPricing(listed, new Date(nowMs), basePrice);
    expect(publicPricing.approvedPricing?.groomingSizes).toEqual(expect.arrayContaining([
      expect.objectContaining({ species: 'DOG', minKg: 0, maxKg: 10, amountVnd: 120000 }),
      expect.objectContaining({ species: 'DOG', minKg: 10, maxKg: null, amountVnd: 144000 })
    ]));

    // 4. General online visit flow rejects it (hands off to /grooming-booking instead of home visit).
    await expect(pricing.basket(customerId, {
      items: [{ serviceId: created.id, petIds: [petId], durationMinutes: 60, visitCount: 1 }]
    }, { onlineBooking: true })).rejects.toMatchObject({
      status: 422,
      code: 'ONLINE_BOOKING_SERVICE_UNSUPPORTED'
    });

    // 5. Counter directory marks it as spa: true, and counter checkout routes it as a spa appointment (not a visit booking).
    const counter = await counterDirectory.services();
    expect(counter.services.find(row => row.id === created.id)).toMatchObject({
      id: created.id,
      locations: ['FACILITY'],
      priceVnd: 120000,
      spa: true
    });

    await provisionFinanceSources(connection);
    await connection.db.createCollection('groomingappointments').catch(() => {});
    const User = userModel(connection);
    await User.create([
      { _id: new Types.ObjectId(admin.userId), displayName: 'Quản trị Quầy', roles: ['ADMIN'], state: 'ACTIVE' },
      { _id: new Types.ObjectId(customerId), displayName: 'Khách Spa', roles: ['CUSTOMER'], state: 'ACTIVE' }
    ]);
    await publicPolicyVersionModel(connection).create({
      slug: 'booking',
      versionId: 'booking-v1-it-uc22-03',
      status: 'APPROVED',
      title: 'Chính sách trách nhiệm đặt lịch',
      purpose: 'Fixture chính sách trách nhiệm cho kiểm thử đặt quầy spa',
      effectiveAt: new Date(nowMs - 86400_000),
      approvedAt: new Date(nowMs - 86400_000),
      approvedBy: 'synthetic',
      sourceRef: 'synthetic-it-uc22-03',
      contentHash: 'hash-booking-v1-it-uc22-03',
      sections: []
    });
    const groomingPricing = createGroomingPricing({ connection, clock, shopServices: groomingShopServices });
    let bookedSpaCalls = 0;
    let visitBookingCalls = 0;
    const counterCheckout = createCounterCheckout({
      connection,
      clock,
      pricing,
      checkout: { create: async () => { visitBookingCalls += 1; throw new Error('Should not create regular visit booking for spa service'); } },
      grooming: {
        pricing: groomingPricing,
        booking: {
          book: async (cid, payload, _key, internal) => {
            bookedSpaCalls += 1;
            const appointmentId = new Types.ObjectId();
            await connection.db.collection('groomingappointments').insertOne(
              { _id: appointmentId, customerId: new Types.ObjectId(cid), status: 'BOOKED', totalVnd: 144000, receiptId: internal?.counter?.receiptId ?? null },
              { session: internal?.session }
            );
            return { id: String(appointmentId), payload, pricing: { totalVnd: 144000 } };
          }
        },
        slots: { list: async () => ({ slots: [] }) }
      },
      pickup: { quote: async () => ({ amountVnd: 0 }) }
    });
    // Sending visit fields for the new FACILITY-only service is rejected because counter checkout treats it as spa.
    await expect(counterCheckout.preview(admin, {
      customerId,
      date: '2026-12-08',
      slot: '10:00',
      paymentMethod: 'COUNTER_CASH',
      lines: [{ serviceId: created.id, location: 'FACILITY', petIds: [petId], visitCount: 1, starts: [new Date(nowMs + 7200_000).toISOString()] }],
      answers: [],
      pickup: { enabled: false }
    })).rejects.toMatchObject({ status: 422, message: 'Shop grooming uses one appointment' });

    // Valid spa counter preview succeeds with grooming pricing (base 120,000 + 20% for 14 kg dog = 144,000 VND) and leaves no persisted records after rollback.
    const counterPreview = await counterCheckout.preview(admin, {
      customerId,
      date: '2026-12-08',
      slot: '10:00',
      paymentMethod: 'COUNTER_CASH',
      lines: [{ serviceId: created.id, location: 'FACILITY', petIds: [petId] }],
      answers: [{ petId, biteOrScratch: 'NO', skinCondition: 'NO' }],
      pickup: { enabled: false }
    });
    expect(counterPreview.totalVnd).toBe(144000);
    // Preview runs inside a retriable MongoDB transaction, so the mock may be invoked more than once on transient retry.
    expect(bookedSpaCalls).toBeGreaterThanOrEqual(1);
    expect(visitBookingCalls).toBe(0);
    expect(await connection.db.collection('groomingappointments').countDocuments({})).toBe(0);
    expect(await connection.db.collection('payments').countDocuments({})).toBe(0);
    expect(await connection.db.collection('notifications').countDocuments({})).toBe(0);

    // Committing counter checkout persists exactly one spa appointment, one payment receipt, one notification, and zero visit bookings or extra holds.
    bookedSpaCalls = 0;
    const counterCommitted = await counterCheckout.checkout(admin, {
      previewId: counterPreview.previewId,
      acceptResponsibilityPolicy: true,
      responsibilityPolicyVersionId: counterPreview.responsibilityPolicy.versionId,
      responsibilityPolicyContentHash: counterPreview.responsibilityPolicy.contentHash
    }, 'counter-spa-checkout-it-uc22-03');
    expect(counterCommitted).toMatchObject({
      status: 'PAID',
      paid: true,
      totalVnd: 144000,
      appointmentId: expect.any(String),
      bookingIds: []
    });
    expect(bookedSpaCalls).toBeGreaterThanOrEqual(1);
    expect(visitBookingCalls).toBe(0);
    const savedAppointments = await connection.db.collection('groomingappointments').find({}).toArray();
    expect(savedAppointments).toHaveLength(1);
    expect(String(savedAppointments[0]._id)).toBe(counterCommitted.appointmentId);
    const savedPayments = await connection.db.collection('payments').find({}).toArray();
    expect(savedPayments).toHaveLength(1);
    expect(String(savedPayments[0].groomingAppointmentId)).toBe(counterCommitted.appointmentId);
    expect(savedPayments[0]).toMatchObject({ bookingId: null, state: 'COUNTER_VERIFIED', counterTotalVnd: 144000 });
    expect(await connection.db.collection('notifications').countDocuments({})).toBe(1);
    expect(await connection.db.collection('bookings').countDocuments({})).toBe(0);
    expect(await connection.db.collection('visits').countDocuments({})).toBe(0);

    // 6. Seeded non-spa FACILITY services (pet-boarding: Lưu trú, basic-health-check: Chăm sóc) stay out of spa.
    await provisionDemoCatalog({ connection, clock });
    const updatedShopList = await groomingShopServices.list();
    expect(updatedShopList.find(row => row.code === 'pet-boarding')).toBeUndefined();
    expect(updatedShopList.find(row => row.code === 'basic-health-check')).toBeUndefined();
    const updatedCounter = await counterDirectory.services();
    const boardingCounter = updatedCounter.services.find(row => row.name === 'Nhà nghỉ thú cưng');
    const healthCounter = updatedCounter.services.find(row => row.name === 'Kiểm tra sức khỏe cơ bản');
    expect(boardingCounter?.spa).toBe(false);
    expect(healthCounter?.spa).toBe(false);
    expect(onlineVisitLocations({ locations: ['FACILITY'], category: 'Lưu trú' })).toEqual(['FACILITY']);
    expect(onlineVisitLocations({ locations: ['FACILITY'], category: 'Chăm sóc' })).toEqual(['FACILITY']);

    // 7. Multi-location service without grooming category (HOME + FACILITY) remains a visit service (not spa).
    const multiService = await catalog.create({
      actor: admin,
      body: {
        code: 'multi-care-non-spa',
        name: 'Chăm sóc đa điểm',
        description: 'Làm tại nhà hoặc tại địa chỉ cửa hàng.',
        scope: 'Chăm sóc thú cưng theo buổi',
        species: ['DOG'],
        locations: ['HOME', 'FACILITY'],
        durationMinutes: 60,
        state: 'ACTIVE',
        effectiveAt: new Date(nowMs - 1000).toISOString(),
        reason: 'Tạo dịch vụ đa điểm'
      }
    });
    await catalog.setPolicy({
      serviceId: multiService.id,
      actor: admin,
      body: {
        expectedVersion: 0,
        state: 'PUBLISHED',
        title: 'Điều khoản',
        body: 'Điều khoản chăm sóc.',
        effectiveAt: new Date(nowMs - 1000).toISOString(),
        reason: 'Xuất bản'
      }
    });
    await prices.createVersion({
      serviceId: multiService.id,
      actor: admin,
      body: {
        expectedVersion: 0,
        amountVnd: 110000,
        unitLabel: 'buổi',
        effectiveAt: new Date(nowMs - 1000).toISOString(),
        reason: 'Đặt giá'
      }
    });
    expect((await groomingShopServices.list()).find(row => row.id === multiService.id)).toBeUndefined();
    expect((await counterDirectory.services()).services.find(row => row.id === multiService.id)?.spa).toBe(false);
    expect(onlineVisitLocations({ locations: ['HOME', 'FACILITY'] })).toEqual(['HOME', 'FACILITY']);
  });

  test('PR #797 review: expanding a FACILITY-only service to HOME via /locations requires durationMinutes and saves confirmed value', async () => {
    const petId = await createTestPet({ name: 'Bông' });
    const created = await catalog.create({
      actor: admin,
      body: {
        code: 'shop-expand-home',
        name: 'Chăm sóc mở rộng tại nhà',
        description: 'Dịch vụ ban đầu chỉ tại cửa hàng.',
        scope: 'Thực hiện tại cửa hàng hoặc tại nhà',
        species: ['DOG', 'CAT'],
        locations: ['FACILITY'],
        state: 'ACTIVE',
        effectiveAt: new Date(nowMs - 1000).toISOString(),
        reason: 'Tạo dịch vụ chỉ tại cửa hàng'
      }
    });
    await catalog.setPolicy({
      serviceId: created.id,
      actor: admin,
      body: {
        expectedVersion: 0,
        state: 'PUBLISHED',
        title: 'Điều khoản mở rộng',
        body: 'Áp dụng tại cửa hàng và tại nhà.',
        effectiveAt: new Date(nowMs - 1000).toISOString(),
        reason: 'Xuất bản điều khoản'
      }
    });
    await prices.createVersion({
      serviceId: created.id,
      actor: admin,
      body: {
        expectedVersion: 0,
        amountVnd: 120000,
        unitLabel: 'lần',
        effectiveAt: new Date(nowMs - 1000).toISOString(),
        reason: 'Đặt giá cơ bản'
      }
    });

    // Expanding from FACILITY-only (auto-filled 60 min) to include HOME without durationMinutes must be rejected.
    await expect(locations.update(admin, created.id, {
      expectedVersion: 1,
      locations: ['FACILITY', 'HOME'],
      reason: 'Mở rộng thêm tại nhà nhưng chưa gửi thời lượng'
    })).rejects.toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });

    const unchanged = (await catalog.listAdmin()).find(row => row.id === created.id);
    expect(unchanged).toMatchObject({ version: 1, locations: ['FACILITY'], durationMinutes: 60 });

    // Confirming durationMinutes: 45 saves both locations and 45 minutes; home online booking works with 45 min.
    const expanded = await locations.update(admin, created.id, {
      expectedVersion: 1,
      locations: ['FACILITY', 'HOME'],
      durationMinutes: 45,
      reason: 'Mở rộng thêm tại nhà với thời lượng 45 phút'
    });
    expect(expanded).toMatchObject({
      serviceId: created.id,
      version: 2,
      locations: ['FACILITY', 'HOME'],
      durationMinutes: 45
    });

    const listed = (await catalog.publicList()).services.find(row => row.id === created.id);
    expect(listed?.details).toMatchObject({ locations: ['FACILITY', 'HOME'], durationMinutes: 45 });

    const quote = await pricing.basket(customerId, {
      items: [{ serviceId: created.id, petIds: [petId], durationMinutes: 45, visitCount: 1 }]
    }, { onlineBooking: true });
    expect(quote.totalVnd).toBe(120000);

    await expect(pricing.basket(customerId, {
      items: [{ serviceId: created.id, petIds: [petId], durationMinutes: 60, visitCount: 1 }]
    }, { onlineBooking: true })).rejects.toMatchObject({ status: 422, code: 'BOOKING_DURATION_CHANGED' });

    // Once the service already has HOME, updating locations without durationMinutes stays allowed and keeps 45.
    const nextLocations = createServiceLocationManagement({ connection, clock: () => nowMs + 1000 });
    const narrowed = await nextLocations.update(admin, created.id, {
      expectedVersion: 2,
      locations: ['HOME'],
      reason: 'Chỉ giữ nơi thực hiện tại nhà'
    });
    expect(narrowed).toMatchObject({ serviceId: created.id, version: 3, locations: ['HOME'] });
    expect((await catalog.listAdmin()).find(row => row.id === created.id)?.durationMinutes).toBe(45);
  });

  test('PR #797 review: adding HOME via /locations to a service without presentation.locations requires durationMinutes', async () => {
    const created = await catalog.create({
      actor: admin,
      body: {
        code: 'legacy-no-locations-home',
        name: 'Dịch vụ cũ chưa có nơi thực hiện',
        description: 'Dịch vụ cũ chưa có presentation.locations.',
        scope: 'Chăm sóc thú cưng',
        species: ['DOG'],
        state: 'ACTIVE',
        effectiveAt: new Date(nowMs - 1000).toISOString(),
        reason: 'Tạo dịch vụ chưa có nơi thực hiện'
      }
    });
    expect((await models.Service.findById(created.id).lean()).presentation).toBeUndefined();

    await expect(locations.update(admin, created.id, {
      expectedVersion: 1,
      locations: ['HOME'],
      reason: 'Thêm nơi thực hiện tại nhà nhưng chưa gửi thời lượng'
    })).rejects.toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });

    const saved = await locations.update(admin, created.id, {
      expectedVersion: 1,
      locations: ['HOME'],
      durationMinutes: 50,
      reason: 'Thêm nơi thực hiện tại nhà kèm thời lượng 50 phút'
    });
    expect(saved).toMatchObject({
      serviceId: created.id,
      version: 2,
      locations: ['HOME'],
      durationMinutes: 50
    });
    expect((await catalog.listAdmin()).find(row => row.id === created.id)).toMatchObject({
      locations: ['HOME'],
      durationMinutes: 50
    });
  });
});
