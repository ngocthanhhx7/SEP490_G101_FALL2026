import { Types } from 'mongoose';
import { pricingModels } from '../../models/pricing.model.js';
import { servicePriceVersionModel } from '../../models/service-price-version.model.js';
import { calculateQuote } from '../pricing/pricing-calculation.service.js';
import { AppError } from '../../utils/app-error.js';

const fail = (code, message, status = 422) => { throw new AppError(status, code, message); };

const SPECIES_LABELS = { DOG: 'chó', CAT: 'mèo' };

function isWeightRule(rule) {
  return Boolean(
    rule && (
      rule.exclusiveGroup === 'WEIGHT' ||
      (!rule.when?.traitCode && (rule.when?.minWeightKg !== undefined || rule.when?.maxWeightKg !== undefined))
    )
  );
}

function isConfigurableCheckInSurcharge(rule, petSpecies) {
  if (!rule || ((rule.bps ?? 0) <= 0 && (rule.flatVnd ?? 0) <= 0)) return false;
  if (rule.when?.species && petSpecies && rule.when.species !== petSpecies) return false;
  return true;
}

function representativeWeightForRule(rule) {
  const { minWeightKg: min, maxWeightKg: max, minWeightExclusive, maxWeightInclusive } = rule.when ?? {};
  if (min !== undefined && max !== undefined) return (min + max) / 2;
  if (min !== undefined) return minWeightExclusive ? min + 1 : min;
  if (max !== undefined) return maxWeightInclusive ? max : Math.max(0.1, max / 2);
  return null;
}

function formatWeightRangeLabel(rule) {
  const { species, minWeightKg: min, maxWeightKg: max } = rule.when ?? {};
  const speciesText = SPECIES_LABELS[species] ?? '';
  let rangeText = '';
  if (min !== undefined && max !== undefined) rangeText = `${min}–${max} kg`;
  else if (min !== undefined) rangeText = `trên ${min} kg`;
  else if (max !== undefined) rangeText = `dưới ${max} kg`;
  const detail = [speciesText, rangeText].filter(Boolean).join(' ');
  if (!detail) return rule.label;
  if (String(rule.label ?? '').toLowerCase().includes('kg')) return rule.label;
  return `${rule.label} (${detail})`;
}

function buildSyntheticPet(pet, traits, weightOverride = null) {
  return {
    _id: String(pet.petId ?? pet._id ?? 'pet'),
    species: pet.petSnapshot?.species ?? 'DOG',
    breedCode: pet.petSnapshot?.breedCode ?? 'unknown',
    weightKg: Number.isFinite(weightOverride)
      ? weightOverride
      : (Number.isFinite(pet.petSnapshot?.weightKg) ? pet.petSnapshot.weightKg : 0),
    traits
  };
}

// Authoritative grooming check-in surcharge catalog & deterministic calculator (UC-59, UC-23, GBR-40, GBR-20).
// Reads APPROVED PricingPolicy rules for the pet's booked shop services (including WEIGHT tiers heavier than
// declared and care-trait surcharges) and computes integer VND deltas via calculateQuote (MAX within exclusiveGroup).
export function createGroomingSurchargeService({ connection, clock = Date.now }) {
  const { PricingPolicy } = pricingModels(connection);
  const PriceVersion = servicePriceVersionModel(connection);

  async function loadServiceContexts(pet, { session = null, asOf } = {}) {
    const at = asOf instanceof Date ? asOf : new Date(clock());
    const contexts = [];
    for (const service of pet.services ?? []) {
      const serviceId = new Types.ObjectId(String(service.serviceId));
      const [policy, price] = await Promise.all([
        (Number.isSafeInteger(service.policyVersion)
          ? PricingPolicy.findOne({ serviceId, version: service.policyVersion, status: 'APPROVED' })
          : PricingPolicy.findOne({ serviceId, status: 'APPROVED', approvedAt: { $lte: at, $ne: null }, effectiveAt: { $lte: at } })
            .sort({ version: -1 })
        ).session(session).lean().then(found => found ?? PricingPolicy.findOne({
          serviceId, status: 'APPROVED', approvedAt: { $lte: at, $ne: null }, effectiveAt: { $lte: at }
        }).sort({ version: -1 }).session(session).lean()),
        (Number.isSafeInteger(service.priceVersion)
          ? PriceVersion.findOne({ serviceId, version: service.priceVersion })
          : PriceVersion.findOne({ serviceId, effectiveAt: { $lte: at } }).sort({ effectiveAt: -1, version: -1 })
        ).session(session).lean().then(found => found ?? PriceVersion.findOne({
          serviceId, effectiveAt: { $lte: at }
        }).sort({ effectiveAt: -1, version: -1 }).session(session).lean())
      ]);
      if (!policy || !price) continue;
      contexts.push({ service, policy, price });
    }
    return contexts;
  }

  function quoteDelta(pet, contexts, ruleCodes, validRulesMap = null) {
    let deltaVnd = 0;
    const winningLines = new Map();
    const lookup = validRulesMap ?? new Map(
      contexts.flatMap(({ policy }) => (policy.rules ?? []).map(rule => [rule.code, rule]))
    );
    const selectedRules = ruleCodes.map(code => lookup.get(code)).filter(Boolean);
    const weightRules = selectedRules.filter(isWeightRule);
    const traitCodes = selectedRules
      .filter(rule => !isWeightRule(rule))
      .map(rule => rule.when?.traitCode ?? rule.code);

    // When a weight rule is selected, evaluate at the highest selected weight tier's representative weight.
    let weightOverride = null;
    for (const rule of weightRules) {
      const sample = representativeWeightForRule(rule);
      if (Number.isFinite(sample) && (weightOverride === null || sample > weightOverride)) {
        weightOverride = sample;
      }
    }

    for (const { service, policy, price } of contexts) {
      const baseQuote = calculateQuote({
        baseAmountVnd: price.amountVnd,
        priceVersion: price.version,
        policy,
        pets: [buildSyntheticPet(pet, [])],
        durationMinutes: service.durationMinutes,
        visitCount: 1,
        deferOrderAdjustments: true
      });
      const withSurcharges = calculateQuote({
        baseAmountVnd: price.amountVnd,
        priceVersion: price.version,
        policy,
        pets: [buildSyntheticPet(pet, traitCodes, weightOverride)],
        durationMinutes: service.durationMinutes,
        visitCount: 1,
        deferOrderAdjustments: true
      });
      const diff = withSurcharges.subtotalVnd - baseQuote.subtotalVnd;
      if (diff > 0) deltaVnd += diff;
      const baseAmounts = new Map(baseQuote.lines.map(line => [line.code, line.amountVnd]));
      for (const line of withSurcharges.lines) {
        const priorAmount = baseAmounts.get(line.code) ?? 0;
        if (line.amountVnd > priorAmount) {
          const matchedRule = lookup.get(line.code);
          const displayLabel = matchedRule && isWeightRule(matchedRule)
            ? formatWeightRangeLabel(matchedRule)
            : (line.label ?? line.code);
          winningLines.set(line.code, displayLabel);
        }
      }
    }
    if (!Number.isSafeInteger(deltaVnd) || deltaVnd < 0) {
      fail('PRICE_OVERFLOW', 'Surcharge exceeds supported range', 409);
    }
    return { amountVnd: deltaVnd, winningLines };
  }

  async function listOptionsForPet(pet, options = {}) {
    const contexts = await loadServiceContexts(pet, options);
    const petSpecies = pet.petSnapshot?.species ?? null;
    const catalog = new Map();
    const ruleMap = new Map();
    for (const { policy } of contexts) {
      for (const rule of policy.rules ?? []) {
        if (!isConfigurableCheckInSurcharge(rule, petSpecies)) continue;
        if (!catalog.has(rule.code)) {
          ruleMap.set(rule.code, rule);
          catalog.set(rule.code, {
            code: rule.code,
            label: isWeightRule(rule) ? formatWeightRangeLabel(rule) : rule.label,
            exclusiveGroup: rule.exclusiveGroup ?? null,
            explanation: rule.explanation ?? ''
          });
        }
      }
    }
    const items = [];
    for (const entry of catalog.values()) {
      const { amountVnd } = quoteDelta(pet, contexts, [entry.code], ruleMap);
      if (amountVnd > 0) {
        items.push({ ...entry, amountVnd });
      }
    }
    return items.sort((a, b) =>
      String(a.exclusiveGroup ?? '').localeCompare(String(b.exclusiveGroup ?? ''))
      || a.amountVnd - b.amountVnd
      || a.code.localeCompare(b.code));
  }

  async function calculateForPet(pet, ruleCodes, options = {}) {
    if (!Array.isArray(ruleCodes) || !ruleCodes.length) {
      fail('VALIDATION_FAILED', 'Select at least one configured surcharge from the pricing table', 422);
    }
    const uniqueCodes = [...new Set(ruleCodes)];
    const contexts = await loadServiceContexts(pet, options);
    if (!contexts.length) {
      fail('PRICING_POLICY_UNAVAILABLE', 'Approved service pricing policy is unavailable for surcharge calculation', 409);
    }
    const petSpecies = pet.petSnapshot?.species ?? null;
    const validRules = new Map();
    for (const { policy } of contexts) {
      for (const rule of policy.rules ?? []) {
        if (isConfigurableCheckInSurcharge(rule, petSpecies) && !validRules.has(rule.code)) {
          validRules.set(rule.code, rule);
        }
      }
    }
    for (const code of uniqueCodes) {
      if (!validRules.has(code)) {
        fail('VALIDATION_FAILED', `Surcharge rule "${code}" is not in the approved pricing table`, 422);
      }
    }
    const { amountVnd, winningLines } = quoteDelta(pet, contexts, uniqueCodes, validRules);
    if (amountVnd <= 0) {
      fail('VALIDATION_FAILED', 'Selected surcharge does not apply to this pet service', 422);
    }
    const effectiveCodes = uniqueCodes.filter(code => winningLines.has(code));
    const appliedCodes = effectiveCodes.length ? effectiveCodes : uniqueCodes;
    const labels = appliedCodes.map(code => {
      const rule = validRules.get(code);
      return winningLines.get(code) ?? (rule && isWeightRule(rule) ? formatWeightRangeLabel(rule) : rule?.label ?? code);
    });
    return {
      surchargeRuleCode: appliedCodes[0],
      surchargeRuleCodes: appliedCodes,
      surchargeLabel: labels.join(' + ').slice(0, 240),
      surchargeVnd: amountVnd
    };
  }

  return Object.freeze({ listOptionsForPet, calculateForPet });
}
