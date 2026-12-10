import { PUBLISHED_VISIT_PRICING_SERVICE_CODES } from '../../constants/booking-policy.js';
import { AppError } from '../../utils/app-error.js';
import {
  id,
  fail,
  digest,
  exact
} from '../../validators/pet-care.validator.js';
import { validatePricingSelection, assertSingleBookingPet, assertSingleBookingService } from '../../validators/pricing-selection.validator.js';
import { onlineVisitLocations } from '../service-presentation.service.js';
import { calculateQuote } from './pricing-calculation.service.js';
export function createPricingService({ repository, clock = Date.now }) {
  async function save(ownerId, kind, input, snapshot, ttl, session = null) {
    const [decision] = await repository.models.DecisionSnapshot.create([
      {
        ownerId,
        kind,
        requestHash: digest(input),
        expiresAt: new Date(clock() + ttl),
        snapshot
      }
    ], session ? { session } : {});
    return {
      id: String(decision._id),
      expiresAt: decision.expiresAt.toISOString()
    };
  }
  async function calculate(ownerId, body, deferOrderAdjustments = false, session = null, { counter = false, onlineBooking = false } = {}) {
    const input = validatePricingSelection(body, { maxPets: counter ? 10 : 1 }),
      context = await repository.context(ownerId, input, ...(session ? [{ session }] : []));
    const fixedVisitDuration = !counter && onlineBooking;
    if (fixedVisitDuration && !onlineVisitLocations(context.service.presentation).length)
      fail('ONLINE_BOOKING_SERVICE_UNSUPPORTED', 'Dịch vụ này không hỗ trợ đặt lịch online.', 422);
    const serviceMinutes = fixedVisitDuration ? (context.service.presentation?.durationMinutes ?? (context.policy.billingMode === 'PER_KM' ? 60 : null)) : null;
    if (fixedVisitDuration && context.policy.billingMode !== 'PER_DAY' && !Number.isSafeInteger(serviceMinutes))
      fail('SERVICE_DURATION_REQUIRED', 'Dịch vụ chưa cấu hình thời lượng mỗi buổi nên chưa thể đặt lịch.', 409);
    if (fixedVisitDuration && context.policy.billingMode !== 'PER_DAY' && input.durationMinutes !== serviceMinutes)
      fail('BOOKING_DURATION_CHANGED', 'Dùng đúng thời lượng của dịch vụ cho mỗi buổi.', 422);
    const policy = fixedVisitDuration && PUBLISHED_VISIT_PRICING_SERVICE_CODES.includes(context.service.code) && context.policy.billingMode === 'PER_UNIT'
      ? { ...context.policy, unitMinutes: serviceMinutes } : context.policy;
    const missing = [...new Set(context.pets.flatMap(p => p.traits.filter(code =>
      !context.policy.rules.some(rule => rule.when?.traitCode === code))))];
    if (missing.length) {
      const traits = await repository.models.PetTrait.find({ code: { $in: missing } })
        .select('code label -_id').limit(100).session(session).lean();
      const names = missing.map(code => traits.find(trait => trait.code === code)?.label || 'Đặc điểm chưa có nhãn');
      throw new AppError(409, 'PRICING_REVIEW_REQUIRED', 'Special-care trait has no approved price rule', {
        fieldErrors: { petTraits: `Đặc điểm chưa có quy tắc giá được duyệt: ${names.join(', ')}. Paw World cần rà soát chính sách trước khi báo giá.`.slice(0, 1000) }
      });
    }
    const result = calculateQuote({
      baseAmountVnd: context.price.amountVnd,
      priceVersion: context.price.version,
      policy,
      pets: context.pets,
      durationMinutes: input.durationMinutes,
      visitCount: input.visitCount,
      dayCount: input.dayCount,
      distanceMeters: input.distanceMeters,
      deferOrderAdjustments
    });
    return { input, context, result };
  }
  async function quote(ownerId, body) {
    const { input, context, result } = await calculate(ownerId, body);
    const decision = await save(
      ownerId,
      'QUOTE',
      input,
      {
        input,
        result,
        petVersions: context.pets.map((p) => ({
          id: p._id,
          version: p.version
        })),
        serviceVersion: context.version.version
      },
      10 * 60000
    );
    return {
      ...result,
      quoteId: decision.id,
      expiresAt: decision.expiresAt,
      explanation:
        'Báo giá dự kiến theo bảng giá đã duyệt; chưa tạo booking, chưa thu tiền. Cần xác nhận lại phiên bản và điều kiện khi đặt lịch.'
    };
  }
  async function basket(ownerId, body, { session = null, counter = false, onlineBooking = false } = {}) {
    exact(body, ['items'], ['items']);
    if (!Array.isArray(body.items) || !body.items.length || body.items.length > 20)
      fail('VALIDATION_FAILED', 'One to twenty service items required');
    const maxPets = counter ? 10 : 1;
    const selections = body.items.map(item => validatePricingSelection(item, { maxPets }));
    if (!counter) assertSingleBookingPet(selections);
    if (!counter && onlineBooking) assertSingleBookingService(selections);
    const computed = [];
    for (const item of body.items) computed.push(await calculate(ownerId, item, true, session, { counter, onlineBooking }));
    const policies = computed.map(item => item.context.policy), policy = policies[0];
    const common = ['comboPerVisitBps', 'comboMaxBps'];
    if (policies.some(p => common.some(key => (p[key] ?? 0) !== (policy[key] ?? 0))))
      fail('PRICING_REVIEW_REQUIRED', 'Incompatible basket policies', 409);
    const visits = computed.reduce((sum, item) => sum + item.input.visitCount, 0);
    if (visits > 60) fail('VALIDATION_FAILED', 'Basket supports at most sixty visits');
    const safe = n => { if (n < 0n || n > BigInt(Number.MAX_SAFE_INTEGER)) fail('PRICE_OVERFLOW', 'Unsupported basket total'); return Number(n); };
    const fee = (base, bps) => safe((BigInt(base) * BigInt(bps) + 5000n) / 10000n);
    const base = safe(computed.reduce((sum, item) => sum + BigInt(item.result.lines[0].amountVnd), 0n));
    const gross = safe(computed.reduce((sum, item) => sum + BigInt(item.result.subtotalVnd), 0n));
    const comboBps = Math.min(visits * (policy.comboPerVisitBps ?? 0), policy.comboMaxBps ?? 0);
    const discountVnd = fee(base, comboBps), subtotalVnd = gross - discountVnd;
    const tier = await repository.readTier(ownerId, { session });
    const tierDiscountVnd = safe(BigInt(subtotalVnd) * BigInt(tier.discountBps) / 10000n);
    const result = { currency: 'VND', kind: 'ESTIMATE', baseVnd: base, surchargeVnd: gross - base, discountVnd, comboBps,
      subtotalVnd, tierDiscountVnd, orderFeeVnd: 0, totalVnd: subtotalVnd - tierDiscountVnd, visitCount: visits,
      tier: { code: tier.tierCode, discountBps: tier.discountBps, policyVersion: tier.tierPolicyVersion,
        blockedReason: tier.discountBlockedReason ?? null },
      paymentMode: 'PREPAY', rounding: 'HALF_UP_VND_PER_LINE',
      items: computed.map(({ input, result, context }) => ({ serviceId: input.serviceId, ...result,
        serviceVersion: context.version.version, servicePolicyVersion: context.servicePolicy.version,
        servicePolicy: { title: context.servicePolicy.title, body: context.servicePolicy.body },
        petVersions: context.pets.map(p => ({ id: String(p._id), version: p.version })) })) };
    const decision = await save(ownerId, 'QUOTE', body, { input: body, result }, 10 * 60000, session);
    return { ...result, quoteId: decision.id, expiresAt: decision.expiresAt };
  }
  async function readDecision(ownerId, decisionId) {
    id(decisionId);
    const record = await repository.models.DecisionSnapshot.findOne({
      _id: decisionId,
      kind: 'QUOTE',
      ownerId,
      expiresAt: { $gt: new Date(clock()) }
    })
      .select('+snapshot')
      .lean();
    if (!record)
      fail('RESOURCE_NOT_FOUND', 'Decision unavailable or expired', 404);
    return {
      id: String(record._id),
      kind: record.kind,
      expiresAt: record.expiresAt,
      ...record.snapshot.result
    };
  }

  return { quote, basket, readDecision };
}
