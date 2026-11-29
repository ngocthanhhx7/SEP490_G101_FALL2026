import { describe, expect, jest, test } from '@jest/globals';
import { createCustomerTierProfileReader } from '../../src/services/customer-tier-profile.service.js';
import { createCustomerProfileService } from '../../src/services/customer-profile.service.js';
import { CUSTOMER_TIER_COLLECTIONS } from '../../src/models/customer-tier.model.js';

const CUSTOMER_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const APPROVED_POLICY = {
  _id: 'current',
  version: 4,
  state: 'APPROVED',
  approvedAt: new Date('2026-11-10T00:00:00.000Z'),
  approvedBy: 'synthetic-owner',
  approvalReference: 'synthetic-tier-policy-v4',
  thresholds: { MEMBER: 0, SILVER: 1_500_000, GOLD: 4_500_000 },
  discountsBps: { MEMBER: 0, SILVER: 400, GOLD: 750 }
};

function createFakeConnection({ tierDoc = null, policyDoc = APPROVED_POLICY } = {}) {
  const collections = {
    [CUSTOMER_TIER_COLLECTIONS.tiers]: {
      findOne: jest.fn(async () => tierDoc)
    },
    [CUSTOMER_TIER_COLLECTIONS.policies]: {
      findOne: jest.fn(async () => policyDoc)
    }
  };
  return {
    db: {
      collection: jest.fn(name => collections[name])
    }
  };
}

describe('customer-tier-profile reader (UC-11, GBR-42)', () => {
  test('defaults to MEMBER with all three tiers from the approved policy when no tier record exists', async () => {
    const connection = createFakeConnection({ tierDoc: null, policyDoc: APPROVED_POLICY });
    const readTier = createCustomerTierProfileReader({
      connection,
      requiresPrepayment: jest.fn(async () => false),
      hasUnpaidGrooming: jest.fn(async () => false)
    });

    const result = await readTier(CUSTOMER_ID);

    expect(result).toEqual({
      code: 'MEMBER',
      discountBps: 0,
      policyVersion: 4,
      discountBlocked: false,
      tiers: [
        { code: 'MEMBER', minSpendVnd: 0, discountBps: 0 },
        { code: 'SILVER', minSpendVnd: 1_500_000, discountBps: 400 },
        { code: 'GOLD', minSpendVnd: 4_500_000, discountBps: 750 }
      ]
    });
  });

  test('returns stored SILVER and GOLD tiers with discounts from the active policy', async () => {
    const readSilver = createCustomerTierProfileReader({
      connection: createFakeConnection({ tierDoc: { _id: CUSTOMER_ID, tier: 'SILVER' } }),
      requiresPrepayment: jest.fn(async () => false),
      hasUnpaidGrooming: jest.fn(async () => false)
    });
    expect(await readSilver(CUSTOMER_ID)).toMatchObject({
      code: 'SILVER',
      discountBps: 400,
      policyVersion: 4,
      discountBlocked: false
    });

    const readGold = createCustomerTierProfileReader({
      connection: createFakeConnection({ tierDoc: { _id: CUSTOMER_ID, tier: 'GOLD' } }),
      requiresPrepayment: jest.fn(async () => false),
      hasUnpaidGrooming: jest.fn(async () => false)
    });
    expect(await readGold(CUSTOMER_ID)).toMatchObject({
      code: 'GOLD',
      discountBps: 750,
      policyVersion: 4,
      discountBlocked: false
    });
  });

  test('keeps the tier and policy discountBps while flagging discountBlocked for GBR-36 prepayment-only or GBR-11 unpaid grooming', async () => {
    const blockedByPrepaid = createCustomerTierProfileReader({
      connection: createFakeConnection({ tierDoc: { _id: CUSTOMER_ID, tier: 'SILVER' } }),
      requiresPrepayment: jest.fn(async () => true),
      hasUnpaidGrooming: jest.fn(async () => false)
    });
    expect(await blockedByPrepaid(CUSTOMER_ID)).toMatchObject({
      code: 'SILVER',
      discountBps: 400,
      discountBlocked: true
    });

    const blockedByGrooming = createCustomerTierProfileReader({
      connection: createFakeConnection({ tierDoc: { _id: CUSTOMER_ID, tier: 'SILVER' } }),
      requiresPrepayment: jest.fn(async () => false),
      hasUnpaidGrooming: jest.fn(async () => true)
    });
    expect(await blockedByGrooming(CUSTOMER_ID)).toMatchObject({
      code: 'SILVER',
      discountBps: 400,
      discountBlocked: true
    });
  });

  test('returns null when the tier policy is absent or still DRAFT', async () => {
    const absent = createCustomerTierProfileReader({
      connection: createFakeConnection({ policyDoc: null }),
      requiresPrepayment: jest.fn(async () => false),
      hasUnpaidGrooming: jest.fn(async () => false)
    });
    expect(await absent(CUSTOMER_ID)).toBeNull();

    const draft = createCustomerTierProfileReader({
      connection: createFakeConnection({ policyDoc: { ...APPROVED_POLICY, state: 'DRAFT' } }),
      requiresPrepayment: jest.fn(async () => false),
      hasUnpaidGrooming: jest.fn(async () => false)
    });
    expect(await draft(CUSTOMER_ID)).toBeNull();
  });

  test('fails closed with 503 when stored tier or approved policy data is corrupted', async () => {
    const badTier = createCustomerTierProfileReader({
      connection: createFakeConnection({ tierDoc: { _id: CUSTOMER_ID, tier: 'PLATINUM' } }),
      requiresPrepayment: jest.fn(async () => false),
      hasUnpaidGrooming: jest.fn(async () => false)
    });
    await expect(badTier(CUSTOMER_ID)).rejects.toMatchObject({ status: 503, code: 'CUSTOMER_TIER_INVALID' });

    const badPolicy = createCustomerTierProfileReader({
      connection: createFakeConnection({
        policyDoc: { ...APPROVED_POLICY, thresholds: { MEMBER: 0, SILVER: 5_000_000, GOLD: 2_000_000 } }
      }),
      requiresPrepayment: jest.fn(async () => false),
      hasUnpaidGrooming: jest.fn(async () => false)
    });
    await expect(badPolicy(CUSTOMER_ID)).rejects.toMatchObject({ status: 503, code: 'CUSTOMER_TIER_POLICY_INVALID' });
  });

  test('customer profile service attaches tier only for CUSTOMER role when reader is provided', async () => {
    const now = new Date('2026-11-29T00:00:00.000Z');
    const makeQuery = value => {
      const q = { select: () => q, sort: () => q, limit: () => q, lean: async () => value };
      return q;
    };
    const User = {
      findOne: jest.fn(({ roles }) => makeQuery({
        _id: CUSTOMER_ID, displayName: 'Lan', roles: [roles], state: 'ACTIVE', version: 0, createdAt: now, updatedAt: now
      })),
      updateOne: jest.fn()
    };
    const Contact = { find: jest.fn(() => makeQuery([])) };
    const contactCrypto = { decrypt: jest.fn(v => v) };
    const readCustomerTier = jest.fn(async () => ({
      code: 'SILVER',
      discountBps: 400,
      policyVersion: 4,
      discountBlocked: false,
      tiers: [
        { code: 'MEMBER', minSpendVnd: 0, discountBps: 0 },
        { code: 'SILVER', minSpendVnd: 1_500_000, discountBps: 400 },
        { code: 'GOLD', minSpendVnd: 4_500_000, discountBps: 750 }
      ]
    }));

    const customerService = createCustomerProfileService({ User, Contact, contactCrypto, role: 'CUSTOMER', readCustomerTier });
    const customerView = await customerService.get({ userId: CUSTOMER_ID, state: 'ACTIVE', roles: ['CUSTOMER'] });
    expect(readCustomerTier).toHaveBeenCalledWith(CUSTOMER_ID);
    expect(customerView.tier).toMatchObject({ code: 'SILVER', discountBps: 400 });

    readCustomerTier.mockClear();
    const staffService = createCustomerProfileService({ User, Contact, contactCrypto, role: 'STAFF', readCustomerTier });
    const staffView = await staffService.get({ userId: CUSTOMER_ID, state: 'ACTIVE', roles: ['STAFF'] });
    expect(readCustomerTier).not.toHaveBeenCalled();
    expect(staffView).not.toHaveProperty('tier');
  });
});
