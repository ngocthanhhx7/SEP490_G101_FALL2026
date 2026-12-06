import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose, { Types } from 'mongoose';
import { createGroomingSurchargeService } from '../../src/services/grooming/grooming-surcharge.service.js';
import { pricingModels } from '../../src/models/pricing.model.js';
import { servicePriceVersionModel } from '../../src/models/service-price-version.model.js';

let replica;
let connection;
let serviceId;
let surchargeService;
const nowMs = Date.parse('2026-12-06T12:00:00.000Z');
const clock = () => nowMs;

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_grooming_surcharge' }).asPromise();
  const { PricingPolicy } = pricingModels(connection);
  const PriceVersion = servicePriceVersionModel(connection);
  for (const model of Object.values(connection.models)) {
    await model.createCollection();
    await model.createIndexes();
  }

  serviceId = new Types.ObjectId();
  const adminId = new Types.ObjectId();
  await PriceVersion.create({
    serviceId,
    version: 1,
    amountVnd: 100000,
    currency: 'VND',
    unitLabel: 'lần',
    effectiveAt: new Date(nowMs - 60000),
    changedBy: adminId,
    reason: 'Giá tắm cơ bản',
    recordedAt: new Date(nowMs - 60000)
  });

  await PricingPolicy.create({
    serviceId,
    version: 1,
    status: 'APPROVED',
    effectiveAt: new Date(nowMs - 60000),
    approvedAt: new Date(nowMs - 60000),
    approvedBy: adminId,
    reason: 'Bảng giá tắm kèm phụ phí cân nặng và lông',
    billingMode: 'PER_VISIT',
    unitMinutes: 60,
    maxPets: 1,
    extraPetBps: 0,
    maxSurchargeBps: 13500,
    orderStepVnd: 5000000,
    orderStepBps: 0,
    maxOrderTierBps: 2000,
    groupStrategy: 'MAX',
    comboPerVisitBps: 100,
    comboMaxBps: 1000,
    rules: [
      {
        code: 'tangled-coat',
        label: 'Lông rối',
        explanation: 'Phụ phí gỡ rối lông.',
        exclusiveGroup: 'COAT_SKIN',
        scope: 'PET',
        bps: 1500,
        flatVnd: 0,
        when: { traitCode: 'tangled-coat' }
      },
      {
        code: 'DOG_MEDIUM',
        label: 'Phụ phí cân nặng',
        explanation: 'Chó 5-15 kg.',
        exclusiveGroup: 'WEIGHT',
        scope: 'PET',
        bps: 1000,
        flatVnd: 0,
        when: { species: 'DOG', minWeightKg: 5, maxWeightKg: 15, maxWeightInclusive: true }
      },
      {
        code: 'DOG_LARGE',
        label: 'Phụ phí cân nặng',
        explanation: 'Chó 15-25 kg.',
        exclusiveGroup: 'WEIGHT',
        scope: 'PET',
        bps: 2000,
        flatVnd: 0,
        when: { species: 'DOG', minWeightKg: 15, minWeightExclusive: true, maxWeightKg: 25, maxWeightInclusive: true }
      },
      {
        code: 'CAT_LARGE',
        label: 'Phụ phí cân nặng',
        explanation: 'Mèo 6-8 kg.',
        exclusiveGroup: 'WEIGHT',
        scope: 'PET',
        bps: 2000,
        flatVnd: 0,
        when: { species: 'CAT', minWeightKg: 6, minWeightExclusive: true, maxWeightKg: 8, maxWeightInclusive: true }
      }
    ]
  });

  surchargeService = createGroomingSurchargeService({ connection, clock });
}, 600000);

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
}, 30000);

describe('ST3-23 grooming check-in weight surcharges from price list', () => {
  test('lists higher weight surcharge tiers matching the pet species and calculates exact VND delta', async () => {
    const smallDog = {
      petId: new Types.ObjectId(),
      petSnapshot: { species: 'DOG', breedCode: 'poodle', weightKg: 4 },
      services: [{ serviceId, durationMinutes: 60, priceVersion: 1, policyVersion: 1 }]
    };

    const options = await surchargeService.listOptionsForPet(smallDog);
    expect(options.map(opt => opt.code)).toEqual(expect.arrayContaining(['tangled-coat', 'DOG_MEDIUM', 'DOG_LARGE']));
    expect(options.find(opt => opt.code === 'CAT_LARGE')).toBeUndefined();
    expect(options.find(opt => opt.code === 'DOG_MEDIUM')).toMatchObject({
      code: 'DOG_MEDIUM',
      amountVnd: 10000
    });
    expect(options.find(opt => opt.code === 'DOG_LARGE')).toMatchObject({
      code: 'DOG_LARGE',
      amountVnd: 20000
    });

    const calculated = await surchargeService.calculateForPet(smallDog, ['DOG_LARGE']);
    expect(calculated).toMatchObject({
      surchargeRuleCode: 'DOG_LARGE',
      surchargeVnd: 20000
    });
    expect(calculated.surchargeLabel).toMatch(/15.*25\s*kg/i);
  });

  test('computes incremental delta when a dog was already booked in medium weight tier and arrives heavier', async () => {
    const mediumDog = {
      petId: new Types.ObjectId(),
      petSnapshot: { species: 'DOG', breedCode: 'poodle', weightKg: 10 },
      services: [{ serviceId, durationMinutes: 60, priceVersion: 1, policyVersion: 1 }]
    };

    const options = await surchargeService.listOptionsForPet(mediumDog);
    expect(options.find(opt => opt.code === 'DOG_MEDIUM')).toBeUndefined();
    expect(options.find(opt => opt.code === 'DOG_LARGE')).toMatchObject({
      code: 'DOG_LARGE',
      amountVnd: 10000
    });

    const calculated = await surchargeService.calculateForPet(mediumDog, ['DOG_LARGE']);
    expect(calculated.surchargeVnd).toBe(10000);
  });
});
