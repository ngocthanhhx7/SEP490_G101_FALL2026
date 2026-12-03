import { Types } from 'mongoose';
import { isApprovedCustomerTierPolicy } from '../config/customer-tier-policy.js';
import { CUSTOMER_TIERS, CUSTOMER_TIER_COLLECTIONS } from '../models/customer-tier.model.js';
import { AppError } from '../utils/app-error.js';
import { hasUnpaidGrooming as defaultHasUnpaidGrooming } from './grooming/grooming-unpaid.service.js';
import { createProductPricingEligibility } from './product-sales/product-pricing-eligibility.service.js';

const MAX_TIME_MS = 2000;
const validMoney = value => Number.isSafeInteger(value) && value >= 0;

function readApprovedPolicy(policy) {
  if (!isApprovedCustomerTierPolicy(policy)) return null;
  const { version, thresholds, discountsBps } = policy;
  if (
    !Number.isSafeInteger(version) || version < 1
    || CUSTOMER_TIERS.some(tier => !validMoney(thresholds?.[tier]) || !validMoney(discountsBps?.[tier]) || discountsBps[tier] > 10000)
    || thresholds.MEMBER !== 0 || thresholds.SILVER <= 0 || thresholds.GOLD <= thresholds.SILVER
  ) {
    throw new AppError(503, 'CUSTOMER_TIER_POLICY_INVALID', 'The approved customer tier policy is invalid');
  }
  return { version, thresholds, discountsBps };
}

export function createCustomerTierProfileReader({
  connection,
  refusalLimit,
  requiresPrepayment,
  hasUnpaidGrooming
} = {}) {
  if (!connection?.db) throw new TypeError('Database connection is required');
  const checkPrepaidOnly = requiresPrepayment ?? (() => {
    const eligibility = createProductPricingEligibility({ connection, refusalLimit });
    return id => eligibility.requiresPrepayment(id);
  })();
  const checkUnpaidGrooming = hasUnpaidGrooming ?? (id => defaultHasUnpaidGrooming(connection, id));

  return async function readCustomerTierProfile(customerId) {
    const id = new Types.ObjectId(String(customerId));
    const db = connection.db;
    const options = { maxTimeMS: MAX_TIME_MS };

    const storedTier = await db.collection(CUSTOMER_TIER_COLLECTIONS.tiers)
      .findOne({ _id: id }, { ...options, projection: { tier: 1 } });
    const code = storedTier?.tier ?? 'MEMBER';
    if (!CUSTOMER_TIERS.includes(code)) {
      throw new AppError(503, 'CUSTOMER_TIER_INVALID', 'The stored customer tier is invalid');
    }

    const policyDoc = await db.collection(CUSTOMER_TIER_COLLECTIONS.policies)
      .findOne({ _id: 'current' }, options);
    const policy = readApprovedPolicy(policyDoc);
    if (!policy) return null;

    const prepaidOnly = Boolean(await checkPrepaidOnly(customerId));
    const discountBlocked = prepaidOnly || Boolean(await checkUnpaidGrooming(customerId));

    return Object.freeze({
      code,
      discountBps: policy.discountsBps[code],
      policyVersion: policy.version,
      discountBlocked,
      tiers: Object.freeze(CUSTOMER_TIERS.map(tierCode => Object.freeze({
        code: tierCode,
        minSpendVnd: policy.thresholds[tierCode],
        discountBps: policy.discountsBps[tierCode]
      })))
    });
  };
}
