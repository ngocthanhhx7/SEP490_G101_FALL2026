import { Types } from 'mongoose';
import {
  exact,
  fail,
  id,
  instant,
  number
} from '../../validators/pet-care.validator.js';
import { serviceModel } from '../../models/service.model.js';
import { serviceVersionModel } from '../../models/service-version.model.js';
import { servicePriceVersionModel } from '../../models/service-price-version.model.js';
import { validatePricingPolicy } from '../pricing/pricing-calculation.service.js';

const text = (value, max = 100) => {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > max ||
    /[\x00-\x1f\x7f]/.test(value)
  )
    fail('VALIDATION_FAILED', 'Invalid text');
  return value.trim();
};

function billingModeForUnit(unitLabel) {
  const unit = String(unitLabel ?? '').trim().toLowerCase();
  if (unit === 'ngày') return 'PER_DAY';
  if (unit === 'km') return 'PER_KM';
  if (unit === 'tiếng' || unit === '30 phút') return 'PER_UNIT';
  return 'PER_VISIT';
}

function sanitizeRule(rule) {
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
    fail('VALIDATION_FAILED', 'Invalid pricing rule');
  }
  const when = {};
  if (rule.when && typeof rule.when === 'object' && !Array.isArray(rule.when)) {
    for (const key of ['species', 'breedCodes', 'traitCode', 'minWeightKg', 'maxWeightKg', 'minWeightExclusive', 'maxWeightInclusive']) {
      if (rule.when[key] !== undefined) when[key] = rule.when[key];
    }
  }
  return {
    code: rule.code,
    label: rule.label,
    explanation: rule.explanation,
    scope: rule.scope,
    bps: rule.bps,
    flatVnd: rule.flatVnd,
    ...(rule.exclusiveGroup ? { exclusiveGroup: rule.exclusiveGroup } : {}),
    when
  };
}

export function createPricingManagement({ repository, clock = Date.now }) {
  const { models, connection } = repository;
  const Service = serviceModel(connection);
  const ServiceVersion = serviceVersionModel(connection);
  const PriceVersion = servicePriceVersionModel(connection);
  return {
    async readPolicy(serviceId) {
      id(serviceId);
      const oid = new Types.ObjectId(serviceId);
      const now = new Date(clock());
      const [service, latestServiceVersion, basePrice, latestPolicy, traits] = await Promise.all([
        Service.findById(oid).select('code presentation').lean(),
        ServiceVersion.findOne({ serviceId: oid }).sort({ version: -1 }).select('species name state').lean(),
        PriceVersion.findOne({ serviceId: oid, effectiveAt: { $lte: now } }).sort({ effectiveAt: -1, version: -1 }).select('amountVnd unitLabel version effectiveAt').lean(),
        models.PricingPolicy.findOne({ serviceId: oid }).sort({ version: -1 }).lean(),
        models.PetTrait.find({ active: true }).select('code label species explanation -_id').sort({ label: 1 }).limit(100).lean()
      ]);
      if (!service) fail('RESOURCE_NOT_FOUND', 'Service unavailable', 404);
      return {
        serviceId,
        serviceCode: service.code,
        serviceSpecies: latestServiceVersion?.species ?? ['DOG', 'CAT'],
        basePrice: basePrice ? {
          amountVnd: basePrice.amountVnd,
          unitLabel: basePrice.unitLabel,
          version: basePrice.version,
          effectiveAt: basePrice.effectiveAt.toISOString()
        } : null,
        latestVersion: latestPolicy?.version ?? 0,
        policy: latestPolicy ? {
          version: latestPolicy.version,
          status: latestPolicy.status,
          effectiveAt: latestPolicy.effectiveAt.toISOString(),
          billingMode: latestPolicy.billingMode,
          unitMinutes: latestPolicy.unitMinutes,
          maxSurchargeBps: latestPolicy.maxSurchargeBps,
          groupStrategy: latestPolicy.groupStrategy ?? 'MAX',
          comboPerVisitBps: latestPolicy.comboPerVisitBps ?? 0,
          comboMaxBps: latestPolicy.comboMaxBps ?? 0,
          reason: latestPolicy.reason,
          rules: (latestPolicy.rules ?? []).map(sanitizeRule)
        } : null,
        traits: traits.map(row => ({
          code: row.code,
          label: row.label,
          species: row.species,
          explanation: row.explanation
        }))
      };
    },
    async updateRules(actor, serviceId, body) {
      id(serviceId);
      exact(body, ['expectedVersion', 'effectiveAt', 'reason', 'rules', 'maxSurchargeBps'],
        ['expectedVersion', 'effectiveAt', 'reason', 'rules']);
      number(body.expectedVersion, 0, 1000000, true);
      instant(body.effectiveAt);
      const reason = text(body.reason, 2000);
      if (!Array.isArray(body.rules) || body.rules.length > 50) {
        fail('VALIDATION_FAILED', 'Rules must be an array of at most 50 entries');
      }
      if (body.maxSurchargeBps !== undefined) number(body.maxSurchargeBps, 0, 50000, true);
      const rules = body.rules.map(sanitizeRule);
      const oid = new Types.ObjectId(serviceId);
      return connection.transaction(async session => {
        const service = await Service.findById(oid).select('presentation.durationMinutes').session(session).lean();
        if (!service) fail('RESOURCE_NOT_FOUND', 'Service unavailable', 404);
        const previous = await models.PricingPolicy.findOne({ serviceId: oid }).sort({ version: -1 }).session(session).lean();
        if ((previous?.version ?? 0) !== body.expectedVersion) {
          fail('VERSION_CONFLICT', 'Reload pricing policy', 409);
        }
        const previousTraits = new Set((previous?.rules ?? []).map(rule => rule.when?.traitCode).filter(Boolean));
        const addedTraitCodes = [...new Set(rules.map(rule => rule.when?.traitCode).filter(code => code && !previousTraits.has(code)))];
        if (addedTraitCodes.length) {
          const count = await models.PetTrait.countDocuments({ code: { $in: addedTraitCodes }, active: true }).session(session);
          if (count !== addedTraitCodes.length) {
            fail('VALIDATION_FAILED', 'Every new trait surcharge rule must reference an active pet trait');
          }
        }
        const now = new Date(clock());
        let next;
        if (previous) {
          if (previous.status !== 'APPROVED' || (!previous.approvedBy && !previous.approvalSource)) {
            fail('PRICING_POLICY_UNAVAILABLE', 'Latest policy requires approval', 409);
          }
          const base = Object.fromEntries(
            Object.entries(previous).filter(([key]) => !['_id', 'createdAt', 'updatedAt', 'approvalSource'].includes(key))
          );
          next = {
            ...base,
            version: previous.version + 1,
            effectiveAt: new Date(body.effectiveAt),
            reason,
            rules,
            ...(body.maxSurchargeBps !== undefined ? { maxSurchargeBps: body.maxSurchargeBps } : {}),
            approvedBy: actor.userId,
            approvedAt: now
          };
        } else {
          // Never invent a base price; require Admin to have saved a price first.
          const activePrice = await PriceVersion.findOne({ serviceId: oid })
            .sort({ version: -1 }).select('unitLabel').session(session).lean();
          if (!activePrice) {
            fail('SERVICE_PRICE_REQUIRED', 'Configure a service base price before setting surcharge rules', 409);
          }
          const billingMode = billingModeForUnit(activePrice.unitLabel);
          const unitMinutes = activePrice.unitLabel.trim().toLowerCase() === '30 phút'
            ? 30
            : (service.presentation?.durationMinutes ?? 60);
          next = {
            serviceId: oid,
            version: 1,
            status: 'APPROVED',
            effectiveAt: new Date(body.effectiveAt),
            approvedAt: now,
            approvedBy: actor.userId,
            reason,
            billingMode,
            unitMinutes,
            maxPets: 1,
            extraPetBps: 0,
            maxSurchargeBps: body.maxSurchargeBps ?? 13500,
            orderStepVnd: 5000000,
            orderStepBps: 0,
            maxOrderTierBps: 2000,
            groupStrategy: 'MAX',
            comboPerVisitBps: 0,
            comboMaxBps: 0,
            rules
          };
        }
        validatePricingPolicy(next);
        await models.PricingPolicy.create([next], { session });
        return { serviceId, version: next.version, ruleCount: next.rules.length };
      }).catch(error => {
        if (error.code === 11000) fail('VERSION_CONFLICT', 'Reload pricing policy', 409);
        throw error;
      });
    },
    async readCombo(serviceId) {
      id(serviceId);
      const rows = await models.PricingPolicy.find({ serviceId }).sort({ version: -1 }).limit(50).lean();
      if (!rows.length) fail('PRICING_POLICY_UNAVAILABLE', 'Approve pricing policy first', 409);
      return { latestVersion: rows[0].version, policies: rows.map(row => ({ version: row.version, status: row.status,
        effectiveAt: row.effectiveAt.toISOString(), comboPerVisitBps: row.comboPerVisitBps ?? 0,
        comboMaxBps: row.comboMaxBps ?? 0, reason: row.reason })) };
    },
    async updateCombo(actor, serviceId, body) {
      id(serviceId);
      exact(body, ['expectedVersion', 'effectiveAt', 'reason', 'comboPerVisitBps', 'comboMaxBps'],
        ['expectedVersion', 'effectiveAt', 'reason', 'comboPerVisitBps', 'comboMaxBps']);
      number(body.expectedVersion, 1, 1000000, true); instant(body.effectiveAt); text(body.reason, 2000);
      number(body.comboPerVisitBps, 0, 1000, true); number(body.comboMaxBps, 0, 1000, true);
      if (body.comboPerVisitBps > body.comboMaxBps) fail('VALIDATION_FAILED', 'Discount per visit exceeds maximum');
      if (body.comboPerVisitBps > 0 && body.comboPerVisitBps >= body.comboMaxBps) {
        fail('VALIDATION_FAILED', 'Per-visit discount must be lower than maximum cap');
      }
      return repository.connection.transaction(async session => {
        const previous = await models.PricingPolicy.findOne({ serviceId }).sort({ version: -1 }).session(session).lean();
        if (!previous || previous.version !== body.expectedVersion) fail('VERSION_CONFLICT', 'Reload pricing policy', 409);
        if (previous.status !== 'APPROVED' || (!previous.approvedBy && !previous.approvalSource)) {
          fail('PRICING_POLICY_UNAVAILABLE', 'Latest policy requires approval', 409);
        }
        const policy = Object.fromEntries(Object.entries(previous).filter(([key]) => !['_id', 'createdAt', 'updatedAt', 'approvalSource'].includes(key)));
        const next = { ...policy, version: previous.version + 1, effectiveAt: new Date(body.effectiveAt),
          reason: body.reason.trim(), comboPerVisitBps: body.comboPerVisitBps, comboMaxBps: body.comboMaxBps,
          approvedBy: actor.userId, approvedAt: new Date(clock()) };
        validatePricingPolicy(next);
        await models.PricingPolicy.create([next], { session });
        return { serviceId, version: next.version };
      }).catch(error => {
        if (error.code === 11000) fail('VERSION_CONFLICT', 'Reload pricing policy', 409);
        throw error;
      });
    },
    async pricing(actor, body) {
      exact(
        body,
        [
          'serviceId',
          'version',
          'status',
          'effectiveAt',
          'reason',
          'billingMode',
          'groupStrategy',
          'comboPerVisitBps',
          'comboMaxBps',
          'unitMinutes',
          'maxPets',
          'extraPetBps',
          'maxSurchargeBps',
          'orderStepVnd',
          'orderStepBps',
          'maxOrderTierBps',
          'rules'
        ],
        [
          'serviceId',
          'version',
          'status',
          'effectiveAt',
          'reason',
          'billingMode',
          'unitMinutes',
          'maxPets',
          'extraPetBps',
          'maxSurchargeBps',
          'orderStepVnd',
          'orderStepBps',
          'maxOrderTierBps',
          'rules'
        ]
      );
      id(body.serviceId);
      number(body.version, 1, 1000000, true);
      instant(body.effectiveAt);
      text(body.reason, 2000);
      if (!['DRAFT', 'APPROVED'].includes(body.status))
        fail('VALIDATION_FAILED', 'Invalid policy status');
      validatePricingPolicy(body);
      const doc = await models.PricingPolicy.create({
        ...body,
        approvedBy: body.status === 'APPROVED' ? actor.userId : null,
        approvedAt: body.status === 'APPROVED' ? new Date(clock()) : null
      });
      return { id: String(doc._id), version: doc.version, status: doc.status };
    }
  };
}
