import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { Types } from 'mongoose';
import { calculateQuote } from '../../../src/services/pricing/pricing-calculation.service.js';
import { startMemoryMongo } from './support/memory-mongo.js';
import { serviceModel } from '../../../src/models/service.model.js';
import { servicePriceVersionModel } from '../../../src/models/service-price-version.model.js';
import { createPricingManagement } from '../../../src/services/pricing/pricing-management.service.js';
import { createPricingRepository } from '../../../src/services/pricing/pricing.repository.js';
import { createServicePriceService } from '../../../src/services/service-price.service.js';

// R51 · UC-23 Configure Service Prices. Expected results come from Report 3 (II.3.1, GBR-20, MSG51/52).
const NOW = Date.parse('2026-12-12T03:00:00Z');
const admin = { userId: String(new Types.ObjectId()), roles: ['ADMIN'], state: 'ACTIVE' };
let db, management, prices, serviceId, PriceVersion, policies;
const rule = (code, when, over = {}) => ({ code, label: code, explanation: 'Phụ phí giả lập', scope: 'PET', bps: 0, flatVnd: 20000, when, ...over });
const weight = (code, minWeightKg, maxWeightKg, species = 'DOG') => rule(code, { species, minWeightKg, maxWeightKg });

beforeAll(async () => {
  db = await startMemoryMongo('synthetic_r51_uc23');
  serviceModel(db.connection); PriceVersion = servicePriceVersionModel(db.connection);
  const repository = createPricingRepository(db.connection, () => NOW);
  policies = repository.models.PricingPolicy;
  management = createPricingManagement({ repository, clock: () => NOW });
  prices = createServicePriceService({ connection: db.connection, PriceVersion, serviceExists: async value => value === serviceId, clock: () => NOW });
  await db.ready();
}, 600000);
afterAll(async () => { await db?.stop(); }, 30000);
beforeEach(async () => {
  await db.clear();
  const _id = new Types.ObjectId(); serviceId = String(_id);
  await db.col(serviceModel(db.connection).collection.name).insertOne({ _id, code: 'dich-vu-gia-lap', presentation: { durationMinutes: 60 } });
});
const setPrice = (amountVnd, expectedVersion = 0, effectiveAt = new Date(NOW).toISOString()) => prices.createVersion({ serviceId, actor: admin,
  body: { expectedVersion, amountVnd, unitLabel: 'buổi', effectiveAt, reason: 'Giá giả lập' } });
const save = (rules, over = {}) => management.updateRules(admin, serviceId, { expectedVersion: 1, effectiveAt: new Date(NOW).toISOString(), reason: 'Cập nhật phụ phí', rules, ...over });
const combo = (comboPerVisitBps, comboMaxBps, expectedVersion = 1) => management.updateCombo(admin, serviceId, { expectedVersion, effectiveAt: new Date(NOW).toISOString(), reason: 'Giảm giá nhiều buổi', comboPerVisitBps, comboMaxBps });

describe('PRICE-ADMIN-01 parsePriceVersionInput', () => {
  it('PRICE-ADMIN-01-UTCID03 accepts base price of 1 VND', async () => {
    await expect(setPrice(1)).resolves.toMatchObject({ amountVnd: 1 });
  });
  it('PRICE-ADMIN-01-UTCID03 rejects 0 VND without creating a price version', async () => {
    await expect(setPrice(0)).rejects.toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });
    expect(await PriceVersion.countDocuments({ serviceId })).toBe(0);
  });
});

describe('PRICE-MGMT-01 readPolicy', () => {
  it('PRICE-MGMT-01-UTCID01 returns active base price, surcharges, and combo discounts', async () => {
    await setPrice(120000); await save([weight('cho-nho', 0, 5)]);
    await expect(management.readPolicy(serviceId)).resolves.toMatchObject({ basePrice: { amountVnd: 120000, unitLabel: 'buổi' }, latestVersion: 2, policy: { version: 2, rules: [{ code: 'cho-nho', flatVnd: 20000 }] } });
  });
  it('PRICE-MGMT-01-UTCID02 new service starts with empty price table without auto-populating a price', async () => {
    await expect(management.readPolicy(serviceId)).resolves.toMatchObject({ basePrice: null, latestVersion: 0, policy: null });
  });
  it('PRICE-MGMT-01-UTCID03 non-existent service returns 404', async () => {
    await expect(management.readPolicy(String(new Types.ObjectId()))).rejects.toMatchObject({ status: 404 });
  });
  it('PRICE-MGMT-01-UTCID04 price effective 1 ms in the future is not yet active', async () => {
    await setPrice(120000); await setPrice(150000, 1, new Date(NOW + 1).toISOString());
    expect((await management.readPolicy(serviceId)).basePrice.amountVnd).toBe(120000);
  });
});

describe('PRICE-MGMT-02 updateRules', () => {
  it('PRICE-MGMT-02-UTCID01 saves weight surcharge rules as new version while keeping prior version unchanged', async () => {
    await setPrice(120000);
    await expect(save([weight('nho', 0, 5), weight('lon', 5, 20)])).resolves.toEqual({ serviceId, version: 2, ruleCount: 2 });
    expect(await policies.findOne({ serviceId, version: 1 }).lean()).toMatchObject({ rules: [] });
  });
  it('PRICE-MGMT-02-UTCID02 rejects overlapping weight ranges for same species per MSG52', async () => {
    await setPrice(120000);
    await expect(save([weight('a', 0, 6), weight('b', 5, 20)])).rejects.toMatchObject({ status: 422 });
    expect(await policies.countDocuments({ serviceId })).toBe(1);
  });
  it('PRICE-MGMT-02-UTCID03 allows identical weight ranges for different species (dog and cat)', async () => {
    await setPrice(120000);
    await expect(save([weight('cho', 0, 5), weight('meo', 0, 5, 'CAT')])).resolves.toMatchObject({ ruleCount: 2 });
  });
  it('PRICE-MGMT-02-UTCID04 accepts 0 VND surcharge and rejects -1 VND surcharge', async () => {
    await setPrice(120000);
    await expect(save([rule('khong', { species: 'DOG' }, { flatVnd: 0 })])).resolves.toMatchObject({ version: 2 });
    await expect(save([rule('am', { species: 'DOG' }, { flatVnd: -1 })], { expectedVersion: 2 })).rejects.toMatchObject({ status: 422 });
  });
  it('PRICE-MGMT-02-UTCID05 rejects saving surcharge rules before base price is set', async () => {
    await expect(save([weight('a', 0, 5)], { expectedVersion: 0 })).rejects.toMatchObject({ status: 409, code: 'SERVICE_PRICE_REQUIRED' });
  });
});

describe('PRICE-MGMT-03 updateCombo', () => {
  it('PRICE-MGMT-03-UTCID01 saves 1% per-visit discount capped at 10%', async () => {
    await setPrice(120000);
    await expect(combo(100, 1000)).resolves.toEqual({ serviceId, version: 2 });
    expect(await policies.findOne({ serviceId, version: 2 }).lean()).toMatchObject({ comboPerVisitBps: 100, comboMaxBps: 1000 });
  });
  it('PRICE-MGMT-03-UTCID02 rejects max combo discount above 10% per MSG52', async () => {
    await setPrice(120000);
    await expect(combo(100, 1001)).rejects.toMatchObject({ status: 422 });
  });
  it('PRICE-MGMT-03-UTCID03 setting 0% disables multi-visit combo discount', async () => {
    await setPrice(120000);
    await expect(combo(0, 0)).resolves.toMatchObject({ version: 2 });
  });
  it('PRICE-MGMT-03-UTCID04 accepts 10% per-visit and 10% max discount since both are within 0-10%', async () => {
    await setPrice(120000);
    await expect(combo(1000, 1000)).resolves.toMatchObject({ version: 2 });
    const policy = await policies.findOne({ serviceId, version: 2 }).lean();
    expect(policy).toMatchObject({ comboPerVisitBps: 1000, comboMaxBps: 1000 });
    const quote = calculateQuote({ baseAmountVnd: 120000, priceVersion: 1, policy, durationMinutes: 60, visitCount: 5,
      pets: [{ _id: 'pet', species: 'DOG', breedCode: 'mixed', weightKg: 4, traits: [] }] });
    expect(quote.totalVnd).toBe(540000);
    expect(quote.lines).toContainEqual(expect.objectContaining({ code: 'COMBO_DISCOUNT', bps: 1000, amountVnd: -60000 }));
  });
  it.each([[501, 500], [1001, 1000]])('rejects %i bps per visit above a %i bps cap without writing', async (perVisit, cap) => {
    await setPrice(120000);
    await expect(combo(perVisit, cap)).rejects.toMatchObject({ status: 422 });
    expect(await policies.countDocuments({ serviceId })).toBe(1);
  });
  it('PRICE-MGMT-03-UTCID05 rejects stale version with version conflict', async () => {
    await setPrice(120000);
    await expect(combo(100, 1000, 9)).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
  });
});

describe('PRICE-MGMT-04 pricing', () => {
  const body = (over = {}) => ({ serviceId, version: 1, status: 'APPROVED', effectiveAt: new Date(NOW).toISOString(), reason: 'Bảng giá giả lập', billingMode: 'PER_VISIT', unitMinutes: 60, maxPets: 1, extraPetBps: 0,
    maxSurchargeBps: 13500, orderStepVnd: 5000000, orderStepBps: 0, maxOrderTierBps: 2000, rules: [weight('nho', 0, 5)], ...over });
  it('PRICE-MGMT-04-UTCID01 saves approved pricing policy with approver and approval timestamp', async () => {
    await expect(management.pricing(admin, body())).resolves.toMatchObject({ version: 1, status: 'APPROVED' });
    expect(await policies.findOne({ serviceId }).lean()).toMatchObject({ approvedAt: new Date(NOW) });
  });
  it('PRICE-MGMT-04-UTCID02 rejects overlapping weight ranges without saving policy', async () => {
    await expect(management.pricing(admin, body({ rules: [weight('a', 0, 6), weight('b', 5, 9)] }))).rejects.toMatchObject({ status: 422 });
    expect(await policies.countDocuments()).toBe(0);
  });
  it('PRICE-MGMT-04-UTCID03 accepts exact 10% max discount and rejects 10.01%', async () => {
    await expect(management.pricing(admin, body({ comboPerVisitBps: 100, comboMaxBps: 1000 }))).resolves.toMatchObject({ version: 1 });
    await expect(management.pricing(admin, body({ version: 2, comboPerVisitBps: 100, comboMaxBps: 1001 }))).rejects.toMatchObject({ status: 422 });
  });
});

describe('PRICE-HIST-01 listHistory', () => {
  it('PRICE-HIST-01-UTCID01 lists saved price versions newest first', async () => {
    await setPrice(100000, 0, new Date(NOW - 86400000).toISOString()); await setPrice(120000, 1);
    await expect(prices.listHistory(serviceId, {})).resolves.toMatchObject({ latestVersion: 2, nextCursor: null, prices: [{ amountVnd: 120000 }, { amountVnd: 100000 }] });
  });
  it('PRICE-HIST-01-UTCID02 non-existent service returns 404', async () => {
    await expect(prices.listHistory(String(new Types.ObjectId()), {})).rejects.toMatchObject({ status: 404 });
  });
  it('PRICE-HIST-01-UTCID03 paginates 1 row per page seamlessly without duplicates', async () => {
    await setPrice(100000, 0, new Date(NOW - 86400000).toISOString()); await setPrice(120000, 1);
    const first = await prices.listHistory(serviceId, { limit: '1' });
    expect(first.prices.map(row => row.amountVnd)).toEqual([120000]);
    await expect(prices.listHistory(serviceId, { limit: '1', before: first.nextCursor })).resolves.toMatchObject({ prices: [{ amountVnd: 100000 }], nextCursor: null });
  });
});
