import { ApiError, createApiClient } from './api-client.js';
import { normalizeServiceCategory } from '../utils/shop-grooming.js';
import { MAX_SERVICE_TASKS, MAX_SERVICE_TASK_LABEL_LENGTH } from '../constants/service-tasks.js';

const PET_SPECIES = new Set(['DOG', 'CAT']);
const SERVICE_PHOTO_ROLES = new Set(['HERO', 'GALLERY', 'STEP_CHECK_IN', 'STEP_EXECUTION', 'STEP_CHECK_OUT']);

function requestCatalog(path, options) {
  const fetchImpl = globalThis.fetch;
  if (typeof fetchImpl !== 'function')
    return Promise.reject(new ApiError('NETWORK_ERROR'));
  return createApiClient({ fetchImpl: fetchImpl.bind(globalThis) })(
    path,
    options
  );
}
function invalidResponse() {
  throw new ApiError('INVALID_RESPONSE', 200);
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function normalizePricingDetails(value) {
  const rate = (number, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(number) && number >= 0 && number <= max;
  const distance = number => typeof number === 'number' && Number.isFinite(number) && number >= 0;
  const validRange = (min, max) => distance(min) && (max === null || (distance(max) && max >= min));
  if (!value || typeof value !== 'object' || typeof value.pickupConfigured !== 'boolean'
    || !(value.facilityAddress === null || typeof value.facilityAddress === 'string')) invalidResponse();
  const { approvedPricing: pricing, tierRates, pickupFees } = value;
  if (pricing !== null) {
    if (!pricing || !Array.isArray(pricing.rules) || pricing.rules.length > 50
      || !rate(pricing.maxSurchargeBps, 50000) || !rate(pricing.comboPerVisitBps, 1000)
      || !rate(pricing.comboMaxBps, 1000) || !['MAX', 'REJECT'].includes(pricing.groupStrategy)
      || !(pricing.groomingSizes === null || Array.isArray(pricing.groomingSizes))) invalidResponse();
    for (const rule of pricing.rules) {
      if (!rule || !nonEmptyString(rule.label) || !(rule.group === null || typeof rule.group === 'string')
        || !rate(rule.bps, 20000) || !rate(rule.flatVnd) || !rule.when || typeof rule.when !== 'object') invalidResponse();
      const when = rule.when;
      if ((when.species !== undefined && !PET_SPECIES.has(when.species))
        || (when.minWeightKg !== undefined && !distance(when.minWeightKg))
        || (when.maxWeightKg !== undefined && !distance(when.maxWeightKg))
        || (when.traitCode !== undefined && !nonEmptyString(when.traitCode))
        || (when.breedCodes !== undefined && (!Array.isArray(when.breedCodes) || !when.breedCodes.every(nonEmptyString)))
        || ['minWeightExclusive', 'maxWeightInclusive'].some(key => when[key] !== undefined && typeof when[key] !== 'boolean')) invalidResponse();
    }
    for (const size of pricing.groomingSizes ?? []) {
      if (!size || !PET_SPECIES.has(size.species) || !validRange(size.minKg, size.maxKg)
        || typeof size.minInclusive !== 'boolean' || typeof size.maxInclusive !== 'boolean'
        || !(size.amountVnd === null || rate(size.amountVnd))) invalidResponse();
    }
  }
  if (tierRates !== null && (!Array.isArray(tierRates) || tierRates.length !== 3
    || new Set(tierRates.map(row => row?.code)).size !== 3
    || tierRates.some(row => !['MEMBER', 'SILVER', 'GOLD'].includes(row?.code) || !rate(row.discountBps, 10000)))) invalidResponse();
  if (pickupFees !== null && (!pickupFees || !distance(pickupFees.maxKm) || pickupFees.maxKm <= 0
    || !Array.isArray(pickupFees.tiers) || !pickupFees.tiers.length
    || pickupFees.tiers.some((row, index) => !row || !validRange(row.fromKm, row.toKm)
      || row.toKm === null || row.toKm <= row.fromKm || !rate(row.feeVnd)
      || row.fromKm !== (index ? pickupFees.tiers[index - 1].toKm : 0))
    || pickupFees.tiers.at(-1).toKm !== pickupFees.maxKm)) invalidResponse();
  if (value.pickupConfigured && !pickupFees) invalidResponse();
  return { approvedPricing: pricing, tierRates, pickupFees, pickupConfigured: value.pickupConfigured,
    facilityAddress: value.facilityAddress };
}

function normalizeService(service) {
  if (
    !service ||
    typeof service !== 'object' ||
    Array.isArray(service) ||
    !nonEmptyString(service.id) ||
    !nonEmptyString(service.name) ||
    typeof service.description !== 'string' ||
    typeof service.scope !== 'string' ||
    !Array.isArray(service.species) ||
    service.species.length === 0 ||
    service.species.some((species) => !PET_SPECIES.has(species)) ||
    new Set(service.species).size !== service.species.length
  )
    invalidResponse();

  const tasks = service.tasks ?? [];
  if (!Array.isArray(tasks) || tasks.length > MAX_SERVICE_TASKS || tasks.some(task =>
    !task || !nonEmptyString(task.label) || task.label.trim().length > MAX_SERVICE_TASK_LABEL_LENGTH || typeof task.required !== 'boolean')) invalidResponse();

  const price = service.price;
  if (
    !price ||
    !Number.isSafeInteger(price.amountVnd) ||
    price.amountVnd < 0 ||
    price.currency !== 'VND' ||
    !nonEmptyString(price.unitLabel)
  )
    invalidResponse();

  const policy = service.policy;
  if (
    !policy ||
    !Number.isSafeInteger(policy.version) ||
    policy.version < 1 ||
    !nonEmptyString(policy.title) ||
    typeof policy.body !== 'string' ||
    !nonEmptyString(policy.effectiveAt) ||
    !Number.isFinite(Date.parse(policy.effectiveAt))
  ) {
    invalidResponse();
  }

  let details;
  if (service.details !== undefined) {
    const value = service.details;
    if (
      !value ||
      !['preparation', 'exclusions', 'faq'].every(
        (key) => Array.isArray(value[key]) && value[key].length <= 30
      ) ||
      [...value.preparation, ...value.exclusions].some(
        (text) => typeof text !== 'string' || text.length > 500
      ) ||
      value.faq.some(
        (item) =>
          !item ||
          !nonEmptyString(item.question) ||
          item.question.length > 200 ||
          !nonEmptyString(item.answer) ||
          item.answer.length > 1500
      )
    )
      invalidResponse();
    const hasCategory = value.category !== undefined;
    const hasLocations = value.locations !== undefined;
    const hasDurationNumber = value.durationMinutes !== undefined && value.durationMinutes !== null;
    const hasExplicitNullDuration = value.durationMinutes === null;
    const hasPhotos = value.photos !== undefined;
    if (
      (hasCategory && (!normalizeServiceCategory(value.category) || value.category.length > 80)) ||
      (hasLocations && (
        !Array.isArray(value.locations) ||
        value.locations.length > 3 ||
        value.locations.some(x => !['FACILITY', 'HOME', 'OUTDOOR'].includes(x)) ||
        new Set(value.locations).size !== value.locations.length
      )) ||
      (hasDurationNumber && (!Number.isSafeInteger(value.durationMinutes) || value.durationMinutes < 1 || value.durationMinutes > 1440)) ||
      (hasPhotos && (
        !Array.isArray(value.photos) ||
        value.photos.length > 6 ||
        value.photos.some(photo =>
          !photo ||
          typeof photo !== 'object' ||
          typeof photo.url !== 'string' ||
          (!/^\/api\/v1\/services\/[a-f0-9]{24}\/photos\/[a-f0-9]{64}$/.test(photo.url) && !/^\/assets\//.test(photo.url)) ||
          !SERVICE_PHOTO_ROLES.has(photo.role) ||
          (photo.alt !== undefined && (typeof photo.alt !== 'string' || photo.alt.length > 200)) ||
          (photo.position !== undefined && (typeof photo.position !== 'string' || photo.position.length > 60))
        )
      ))
    ) invalidResponse();
    details = {
      ...(hasCategory ? { category: value.category } : {}),
      ...(hasLocations ? { locations: [...value.locations] } : {}),
      ...(hasDurationNumber ? { durationMinutes: value.durationMinutes } : hasExplicitNullDuration ? { durationMinutes: null } : {}),
      ...(hasPhotos ? {
        photos: Object.freeze(value.photos.map(photo => Object.freeze({
          url: photo.url,
          role: photo.role,
          ...(photo.alt ? { alt: photo.alt } : {}),
          ...(photo.position ? { position: photo.position } : {})
        })))
      } : {}),
      preparation: [...value.preparation],
      exclusions: [...value.exclusions],
      faq: value.faq.map((item) => ({
        question: item.question,
        answer: item.answer
      }))
    };
  }

  return Object.freeze({
    id: service.id,
    ...(typeof service.groomingBookingEnabled === 'boolean' ? { groomingBookingEnabled: service.groomingBookingEnabled } : {}),
    ...(typeof service.code === 'string' ? { code: service.code } : {}),
    ...(details ? { details } : {}),
    ...(service.careWorkflow ? { careWorkflow: normalizeCareWorkflow(service.careWorkflow) } : {}),
    ...(service.pricingDetails !== undefined ? { pricingDetails: normalizePricingDetails(service.pricingDetails) } : {}),
    name: service.name.trim(),
    description: service.description.trim(),
    scope: service.scope.trim(),
    tasks: Object.freeze(tasks.map(task => Object.freeze({ label: task.label.trim(), required: task.required }))),
    species: Object.freeze([...service.species]),
    price: Object.freeze({
      amountVnd: price.amountVnd,
      currency: 'VND',
      unitLabel: price.unitLabel.trim()
    }),
    policy: Object.freeze({
      version: policy.version,
      title: policy.title.trim(),
      body: policy.body,
      effectiveAt: policy.effectiveAt
    })
  });
}

function normalizeCareWorkflow(value) {
  if (!Array.isArray(value.steps) || value.steps.length > 24) invalidResponse();
  return { steps: value.steps.map(step => {
    if (!step || !['CHECK_IN', 'EXECUTION', 'CHECK_OUT'].includes(step.phase) ||
      !nonEmptyString(step.title) || step.title.length > 120 ||
      typeof step.instructions !== 'string' || step.instructions.length > 2000 ||
      !Array.isArray(step.species) || !Array.isArray(step.locations)) invalidResponse();
    return { phase: step.phase, title: step.title, instructions: step.instructions,
      species: step.species, locations: step.locations };
  }) };
}

export function normalizePublicCatalog(data) {
  if (
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    typeof data.available !== 'boolean' ||
    !Array.isArray(data.services) ||
    (!data.available && data.services.length > 0)
  )
    invalidResponse();

  return Object.freeze({
    available: data.available,
    services: Object.freeze(data.services.map(normalizeService))
  });
}

function normalizeServiceAreas(data) {
  if (
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    typeof data.available !== 'boolean' ||
    !Array.isArray(data.areas) ||
    (!data.available && data.areas.length > 0)
  )
    invalidResponse();

  const areas = data.areas.map((area) => {
    if (
      !area ||
      typeof area !== 'object' ||
      Array.isArray(area) ||
      !nonEmptyString(area.id) ||
      !nonEmptyString(area.name) ||
      (area.description !== undefined && typeof area.description !== 'string')
    ) {
      invalidResponse();
    }
    return Object.freeze({
      id: area.id,
      name: area.name.trim(),
      description: (area.description || '').trim()
    });
  });

  return Object.freeze({
    available: data.available,
    areas: Object.freeze(areas)
  });
}

export async function loadPublicCatalog({ signal, workflowFor } = {}) {
  const query = /^[a-f0-9]{24}$/.test(workflowFor ?? '') ? '?workflowFor=' + workflowFor : '';
  const response = await requestCatalog('/services' + query, { signal });
  if (response.pending) return response;
  return { ...response, data: normalizePublicCatalog(response.data) };
}

export async function loadPublicServiceAreas({ signal } = {}) {
  const response = await requestCatalog('/service-areas', { signal });
  if (response.pending) return response;
  return { ...response, data: normalizeServiceAreas(response.data) };
}

export async function loadPublicBookingPolicy({ signal } = {}) {
  const response = await requestCatalog('/service-areas/booking-policy', { signal });
  if (response.pending) return response;
  const {
    noticeHours,
    noticeMinutes,
    maxSpanDays,
    maxVisits,
    freeCancellationHours,
    cancellationFeePercent,
    paymentWindowMinutes
  } = response.data ?? {};
  if (
    !Number.isSafeInteger(noticeHours) || noticeHours <= 0 ||
    (noticeMinutes !== undefined && (!Number.isSafeInteger(noticeMinutes) || noticeMinutes < 1 || noticeMinutes > 1440)) ||
    !Number.isSafeInteger(maxSpanDays) || maxSpanDays <= 0 ||
    !Number.isSafeInteger(maxVisits) || maxVisits < 1 ||
    !Number.isSafeInteger(freeCancellationHours) || freeCancellationHours < 1 ||
    !Number.isSafeInteger(cancellationFeePercent) || cancellationFeePercent < 0 || cancellationFeePercent > 100 ||
    !Number.isSafeInteger(paymentWindowMinutes) || paymentWindowMinutes < 1
  ) {
    invalidResponse();
  }
  return {
    ...response,
    data: {
      noticeHours,
      noticeMinutes: noticeMinutes ?? noticeHours * 60,
      maxSpanDays,
      maxVisits,
      freeCancellationHours,
      cancellationFeePercent,
      paymentWindowMinutes
    }
  };
}
