import { Types } from 'mongoose';
import { pricingModels } from '../../models/pricing.model.js';
import { servicePriceVersionModel } from '../../models/service-price-version.model.js';
import { calculateQuote } from '../pricing/pricing-calculation.service.js';
import { AppError } from '../../utils/app-error.js';

const fail = (code, message, status = 422) => { throw new AppError(status, code, message); };

function isConfigurableCheckInSurcharge(rule) {
  return rule && rule.exclusiveGroup !== 'WEIGHT' && ((rule.bps ?? 0) > 0 || (rule.flatVnd ?? 0) > 0);
}

function buildSyntheticPet(pet, traits) {
  return {
    _id: String(pet.petId ?? pet._id ?? 'pet'),
    species: pet.petSnapshot?.species ?? 'DOG',
    breedCode: pet.petSnapshot?.breedCode ?? 'unknown',
    weightKg: Number.isFinite(pet.petSnapshot?.weightKg) ? pet.petSnapshot.weightKg : 0,
    traits
  };
}

// Authoritative grooming check-in surcharge catalog & deterministic calculator (UC-59, UC-23, GBR-40, GBR-20).
// Reads only APPROVED PricingPolicy rules for the pet's booked shop services (excluding WEIGHT rules applied at booking)
// and computes integer VND surcharges via calculateQuote (MAX within each exclusiveGroup).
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

  function quoteDelta(pet, contexts, traits) {
    let deltaVnd = 0;
    const winningLines = new Map();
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
      const withTraits = calculateQuote({
        baseAmountVnd: price.amountVnd,
        priceVersion: price.version,
        policy,
        pets: [buildSyntheticPet(pet, traits)],
        durationMinutes: service.durationMinutes,
        visitCount: 1,
        deferOrderAdjustments: true
      });
      const diff = withTraits.subtotalVnd - baseQuote.subtotalVnd;
      if (diff > 0) deltaVnd += diff;
      const baseCodes = new Set(baseQuote.lines.map(line => line.code));
      for (const line of withTraits.lines) {
        if (!baseCodes.has(line.code) && line.amountVnd > 0) {
          winningLines.set(line.code, line.label ?? line.code);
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
    const catalog = new Map();
    for (const { policy } of contexts) {
      for (const rule of policy.rules ?? []) {
        if (!isConfigurableCheckInSurcharge(rule)) continue;
        if (!catalog.has(rule.code)) {
          catalog.set(rule.code, {
            code: rule.code,
            label: rule.label,
            exclusiveGroup: rule.exclusiveGroup ?? null,
            explanation: rule.explanation ?? ''
          });
        }
      }
    }
    const items = [];
    for (const entry of catalog.values()) {
      const { amountVnd } = quoteDelta(pet, contexts, [entry.code]);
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
    const validRules = new Map();
    for (const { policy } of contexts) {
      for (const rule of policy.rules ?? []) {
        if (isConfigurableCheckInSurcharge(rule) && !validRules.has(rule.code)) {
          validRules.set(rule.code, rule);
        }
      }
    }
    for (const code of uniqueCodes) {
      if (!validRules.has(code)) {
        fail('VALIDATION_FAILED', `Surcharge rule "${code}" is not in the approved pricing table`, 422);
      }
    }
    const { amountVnd, winningLines } = quoteDelta(pet, contexts, uniqueCodes);
    if (amountVnd <= 0) {
      fail('VALIDATION_FAILED', 'Selected surcharge does not apply to this pet service', 422);
    }
    const effectiveCodes = uniqueCodes.filter(code => winningLines.has(code));
    const appliedCodes = effectiveCodes.length ? effectiveCodes : uniqueCodes;
    const labels = appliedCodes.map(code => winningLines.get(code) ?? validRules.get(code)?.label ?? code);
    return {
      surchargeRuleCode: appliedCodes[0],
      surchargeRuleCodes: appliedCodes,
      surchargeLabel: labels.join(' + ').slice(0, 240),
      surchargeVnd: amountVnd
    };
  }

  return Object.freeze({ listOptionsForPet, calculateForPet });
}
