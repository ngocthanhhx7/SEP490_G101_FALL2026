import { ApiError, createApiClient } from './api-client.js';

const PET_SPECIES = new Set(['DOG', 'CAT']);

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
    details = {
      ...(value.category !== undefined ? { category: value.category, locations: value.locations,
        ...(value.durationMinutes !== undefined ? { durationMinutes: value.durationMinutes } : {}) } : {}),
      preparation: [...value.preparation],
      exclusions: [...value.exclusions],
      faq: value.faq.map((item) => ({
        question: item.question,
        answer: item.answer
      }))
    };
    if (value.category !== undefined && (!nonEmptyString(value.category) || value.category.length > 80 ||
      !Array.isArray(value.locations) || !value.locations.length || value.locations.some(x => !['FACILITY', 'HOME', 'OUTDOOR'].includes(x)) ||
      (value.durationMinutes !== undefined && (!Number.isSafeInteger(value.durationMinutes) || value.durationMinutes < 1 || value.durationMinutes > 1440)))) invalidResponse();
  }

  return Object.freeze({
    id: service.id,
    ...(typeof service.groomingBookingEnabled === 'boolean' ? { groomingBookingEnabled: service.groomingBookingEnabled } : {}),
    ...(typeof service.code === 'string' ? { code: service.code } : {}),
    ...(details ? { details } : {}),
    ...(service.careWorkflow ? { careWorkflow: normalizeCareWorkflow(service.careWorkflow) } : {}),
    name: service.name.trim(),
    description: service.description.trim(),
    scope: service.scope.trim(),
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
