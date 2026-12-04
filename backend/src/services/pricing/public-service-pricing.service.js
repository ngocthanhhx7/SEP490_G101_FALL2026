import { pricingModels } from '../../models/pricing.model.js';
import { CUSTOMER_TIERS, CUSTOMER_TIER_COLLECTIONS } from '../../models/customer-tier.model.js';
import { isApprovedCustomerTierPolicy } from '../../config/customer-tier-policy.js';
import { createPickupFeeSettings, validatePickupFeePolicy } from '../pickup/pickup-fee-settings.service.js';
import { calculateQuote, validatePricingPolicy } from './pricing-calculation.service.js';
import { GROOMING_CATEGORIES } from '../../constants/grooming.js';
import { AppError } from '../../utils/app-error.js';

const money = value => Number.isSafeInteger(value) && value >= 0;
const applicable = (rule, species) => !rule.when.species || species.includes(rule.when.species);
const weightRule = rule => rule.when.minWeightKg !== undefined || rule.when.maxWeightKg !== undefined;

// Prices for grooming use exactly the same calculator as grooming checkout,
// without care traits or order adjustments. Partition weight by all configured
// boundaries, including singleton boundary points, so inclusive/exclusive
// ranges are not silently changed. Breed-specific prices need the actual pet.
export function groomingSizePrices(service, policy, price) {
  const rules = policy.rules.filter(rule => !rule.when.traitCode && applicable(rule, service.species));
  const durationMinutes = service.details?.durationMinutes;
  if (!durationMinutes || ['PER_DAY', 'PER_KM'].includes(policy.billingMode)
    || rules.some(rule => rule.when.breedCodes?.length)) return null;
  return service.species.flatMap(species => {
    const relevant = rules.filter(rule => applicable(rule, [species]));
    const edges = [...new Set(relevant.flatMap(rule => [rule.when.minWeightKg, rule.when.maxWeightKg])
      .filter(value => Number.isFinite(value) && value > 0))].sort((a, b) => a - b);
    const segments = [];
    let previous = 0;
    for (const edge of edges) {
      segments.push({ minKg: previous, maxKg: edge, minInclusive: false, maxInclusive: false, sample: (previous + edge) / 2 });
      segments.push({ minKg: edge, maxKg: edge, minInclusive: true, maxInclusive: true, sample: edge });
      previous = edge;
    }
    segments.push({ minKg: previous, maxKg: null, minInclusive: false, maxInclusive: false, sample: previous + 1 });
    const result = [];
    for (const { sample, ...range } of segments) {
      let amountVnd = null;
      try {
        amountVnd = calculateQuote({ baseAmountVnd: price.amountVnd, priceVersion: price.version,
          policy, pets: [{ _id: 'public-reference', species, weightKg: sample, traits: [] }],
          durationMinutes, visitCount: 1, deferOrderAdjustments: true }).subtotalVnd;
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
      }
      const last = result.at(-1);
      if (last && last.amountVnd === amountVnd && last.maxKg === range.minKg
        && (last.maxInclusive || range.minInclusive)) {
        last.maxKg = range.maxKg;
        last.maxInclusive = range.maxInclusive;
      } else result.push({ species, ...range, amountVnd });
    }
    return result;
  });
}

export function createPublicServicePricing({ connection, clock = Date.now, routingConfigured = false, facilityAddress = null }) {
  const { PricingPolicy } = pricingModels(connection);
  const pickup = createPickupFeeSettings({ connection, clock });
  return async function read(service, at, price) {
    const shop = service.details?.locations?.includes('FACILITY');
    const grooming = shop && GROOMING_CATEGORIES.includes(service.details.category);
    const [policy, tier, pickupPolicy] = await Promise.all([
      PricingPolicy.findOne({ serviceId: service.id, status: 'APPROVED', approvedAt: { $lte: at, $ne: null },
        effectiveAt: { $lte: at } }).sort({ version: -1 }).maxTimeMS(2000).lean(),
      connection.db.collection(CUSTOMER_TIER_COLLECTIONS.policies).findOne({ _id: 'current' }, { maxTimeMS: 2000 }),
      shop ? pickup.current() : null
    ]);
    let approvedPricing = null;
    if (policy && (policy.approvedBy || policy.approvalSource)) {
      try {
        validatePricingPolicy({ ...policy, extraPetBps: 0 });
        const rules = policy.rules.filter(rule => applicable(rule, service.species)
          && (weightRule(rule) || rule.when.traitCode)).map(rule => ({
          label: rule.label, group: rule.exclusiveGroup ?? null,
          bps: rule.bps, flatVnd: rule.flatVnd,
          when: { ...rule.when, ...(rule.when.breedCodes ? { breedCodes: [...rule.when.breedCodes] } : {}) }
        }));
        approvedPricing = { rules, maxSurchargeBps: policy.maxSurchargeBps,
          groupStrategy: policy.groupStrategy, comboPerVisitBps: policy.comboPerVisitBps ?? 0,
          comboMaxBps: policy.comboMaxBps ?? 0,
          groomingSizes: grooming ? groomingSizePrices(service, policy, price) : null };
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
      }
    }
    const tierRates = isApprovedCustomerTierPolicy(tier) && CUSTOMER_TIERS.every(code =>
      money(tier.discountsBps?.[code]) && tier.discountsBps[code] <= 10000)
      ? CUSTOMER_TIERS.map(code => ({ code, discountBps: tier.discountsBps[code] })) : null;
    let pickupFees = null;
    if (pickupPolicy) {
      try { pickupFees = validatePickupFeePolicy({ maxKm: pickupPolicy.maxKm, tiers: pickupPolicy.tiers }); }
      catch (error) { if (!(error instanceof AppError)) throw error; }
    }
    return { approvedPricing, tierRates, pickupFees,
      pickupConfigured: Boolean(shop && routingConfigured && pickupFees),
      facilityAddress: shop ? facilityAddress : null };
  };
}
