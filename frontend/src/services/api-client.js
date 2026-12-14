export class ApiError extends Error {
  constructor(code, status = 0, details = {}) {
    super(code);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.fieldErrors = details.fieldErrors;
    this.missingTasks = Array.isArray(details.missingTasks) ? details.missingTasks.filter(item => typeof item?.taskKey === 'string' && item.taskKey.length <= 70 && Array.isArray(item.reasons)).slice(0, 240) : undefined;
    this.reasonCode = typeof details.reasonCode === 'string' ? details.reasonCode : undefined;
    this.state = typeof details.state === 'string' ? details.state : undefined;
    this.sitterName = typeof details.sitterName === 'string' && details.sitterName.length <= 120 ? details.sitterName : undefined;
    // Per-field reasons from a 422, e.g. { name: 'REQUIRED', sellingPrice: 'WHOLE_NUMBER' }.
    this.fields = details.fields;
    this.noticeHours = Number.isSafeInteger(details.noticeHours) && details.noticeHours >= 2 && details.noticeHours <= 24 ? details.noticeHours : undefined;
    this.noticeMinutes = Number.isSafeInteger(details.noticeMinutes) && details.noticeMinutes >= 1 && details.noticeMinutes <= 1440 ? details.noticeMinutes : undefined;
    this.maxSpanDays = Number.isSafeInteger(details.maxSpanDays) && details.maxSpanDays >= 1 && details.maxSpanDays <= 30 ? details.maxSpanDays : undefined;
    this.distanceKm = Number.isFinite(details.distanceKm) && details.distanceKm >= 0 ? details.distanceKm : undefined;
    this.maxKm = Number.isFinite(details.maxKm) && details.maxKm >= 0 ? details.maxKm : undefined;
    this.available = Number.isSafeInteger(details.available) && details.available >= 0 ? details.available : undefined;
    this.stockOnHand = Number.isSafeInteger(details.stockOnHand) && details.stockOnHand >= 0 ? details.stockOnHand : undefined;
    this.quantityHeld = Number.isSafeInteger(details.quantityHeld) && details.quantityHeld >= 0 ? details.quantityHeld : undefined;
    this.version = Number.isSafeInteger(details.version) && details.version >= 0 ? details.version : undefined;
    this.productId = /^[a-f\d]{24}$/i.test(details.productId ?? '') ? details.productId : undefined;
    this.time = typeof details.time === 'string' && Number.isFinite(Date.parse(details.time)) ? details.time : undefined;
    this.pet = typeof details.pet === 'string' && details.pet.length <= 120 ? details.pet : undefined;
    // Per-line reasons from a 422 on a list of lines, by line number from 0: { 0: { quantityReceived: 'INVALID' } }.
    this.lineFields = details.lineFields;
    this.decisionIds = details.decisionIds;
    this.retryAfterSeconds = Number.isSafeInteger(details.retryAfterSeconds) && details.retryAfterSeconds > 0 ? details.retryAfterSeconds : undefined;
    this.retryAfterAt = typeof details.retryAfterAt === 'string' && Number.isFinite(Date.parse(details.retryAfterAt)) ? details.retryAfterAt : undefined;
    this.remainingAttempts = Number.isSafeInteger(details.remainingAttempts) && details.remainingAttempts >= 0 ? details.remainingAttempts : undefined;
    this.reason = typeof details.reason === 'string' ? details.reason : undefined;
    this.conflictField = ['phone', 'email', 'identityNumber'].includes(details.conflictField) ? details.conflictField : undefined;
    this.reapplyAt = typeof details.reapplyAt === 'string' && Number.isFinite(Date.parse(details.reapplyAt)) ? details.reapplyAt : undefined;
    this.reapplyDate = typeof details.reapplyDate === 'string' && /^\d{2}\/\d{2}\/\d{4}$/.test(details.reapplyDate) ? details.reapplyDate : undefined;
    this.effectiveAt = typeof details.effectiveAt === 'string' && Number.isFinite(Date.parse(details.effectiveAt)) ? details.effectiveAt : undefined;
    this.correlationId = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(details.correlationId ?? '') ? details.correlationId : undefined;
  }
}

export const SESSION_INVALIDATED_EVENT = 'pwc:session-invalidated';

// Same-origin only. P34 must amend the auth ADR before cross-site deployment.
export function createApiClient({ fetchImpl = fetch, getCsrfToken = () => null,
  onUnauthorized = (reason) => {
    if (typeof window !== 'undefined') {
      const event = reason && typeof window.CustomEvent === 'function'
        ? new window.CustomEvent(SESSION_INVALIDATED_EVENT, { detail: { reason } })
        : new window.Event(SESSION_INVALIDATED_EVENT);
      window.dispatchEvent(event);
    }
  }, timeoutMs = 15000 } = {}) {
  return async function request(path, { method = 'GET', body, signal,
    idempotencyKey, expectedVersion, csrfBootstrap = false, binaryBody, productVersion,
    servicePhotosVersion, servicePhotoMeta, visitContext } = {}) {
    if (!/^\/[a-zA-Z0-9]/.test(path) || /[\\#]/.test(path)
      || path.split(/[/?]/).includes('..') || /%2e|%2f|%5c/i.test(path)) {
      throw new ApiError('INVALID_API_PATH');
    }
    method = method.toUpperCase();
    if (!['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) {
      throw new ApiError('INVALID_METHOD');
    }
    const headers = new Headers({ Accept: 'application/json' });
    if (visitContext) headers.set('X-Visit-Context', visitContext);
    if (binaryBody !== undefined) {
      if (body !== undefined || expectedVersion !== undefined || !['image/jpeg', 'image/png', 'image/webp'].includes(binaryBody?.type)
        || !Number.isSafeInteger(binaryBody?.size) || binaryBody.size < 1 || binaryBody.size > 5 * 1024 * 1024) throw new ApiError('INVALID_PRODUCT_PHOTO', 422);
      headers.set('Content-Type', binaryBody.type);
    }
    if (productVersion !== undefined) {
      if (!Number.isSafeInteger(productVersion) || productVersion < 0) throw new ApiError('INVALID_PRODUCT_VERSION', 422);
      headers.set('X-Product-Version', String(productVersion));
    }
    if (servicePhotosVersion !== undefined) {
      if (!Number.isSafeInteger(servicePhotosVersion) || servicePhotosVersion < 0) {
        throw new ApiError('INVALID_SERVICE_PHOTOS_VERSION', 422);
      }
      headers.set('X-Service-Photos-Version', String(servicePhotosVersion));
    }
    if (servicePhotoMeta && typeof servicePhotoMeta === 'object') {
      if (servicePhotoMeta.role) headers.set('X-Service-Photo-Role', String(servicePhotoMeta.role));
      if (servicePhotoMeta.alt) headers.set('X-Service-Photo-Alt', encodeURIComponent(String(servicePhotoMeta.alt)));
      if (servicePhotoMeta.position) headers.set('X-Service-Photo-Position', String(servicePhotoMeta.position));
    }
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    const bootstrapAllowed = csrfBootstrap && method === 'POST' && ['/otp-challenges', '/sessions'].includes(path);
    if (csrfBootstrap && !bootstrapAllowed) throw new ApiError('INVALID_CSRF_MODE');
    if (!['GET'].includes(method) && !bootstrapAllowed) {
      const csrfToken = getCsrfToken();
      if (!csrfToken) throw new ApiError('CSRF_NOT_READY');
      headers.set('X-CSRF-Token', csrfToken);
    }
    if (idempotencyKey) headers.set('Idempotency-Key', idempotencyKey);
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) abort();
    signal?.addEventListener('abort', abort, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; abort(); }, timeoutMs);
    try {
      const payload = expectedVersion === undefined ? body : { ...body, expectedVersion };
      const response = await fetchImpl(`/api/v1${path}`, {
        method, headers, credentials: 'same-origin', cache: 'no-store',
        redirect: 'error', signal: controller.signal,
        body: binaryBody ?? (payload === undefined ? undefined : JSON.stringify(payload)),
      });
      if (response.status === 204 && response.ok) return { data: null, status: 204 };
      let envelope;
      try { envelope = await response.json(); }
      catch {
        if (response.status === 401) onUnauthorized();
        throw new ApiError(response.ok ? 'INVALID_RESPONSE' : 'HTTP_ERROR', response.status, {
          retryAfterSeconds: Number(response.headers?.get('Retry-After')), correlationId: response.headers?.get('X-Request-ID')
        });
      }
      if (response.status === 401) {
        const reason = typeof envelope?.error?.reason === 'string' ? envelope.error.reason : undefined;
        onUnauthorized(reason);
      }
      if (!response.ok) {
        throw new ApiError(envelope?.error?.code || 'HTTP_ERROR', response.status, {
          missingTasks: envelope?.error?.missingTasks, fieldErrors: envelope?.error?.fieldErrors, fields: envelope?.error?.fields, lineFields: envelope?.error?.lineFields, decisionIds: envelope?.error?.decisionIds,
          reasonCode: envelope?.error?.reasonCode, state: envelope?.error?.state, sitterName: envelope?.error?.sitterName,
          noticeHours: envelope?.error?.noticeHours, noticeMinutes: envelope?.error?.noticeMinutes,
          maxSpanDays: envelope?.error?.maxSpanDays, distanceKm: envelope?.error?.distanceKm, maxKm: envelope?.error?.maxKm,
          available: envelope?.error?.available,
          stockOnHand: envelope?.error?.stockOnHand,
          quantityHeld: envelope?.error?.quantityHeld,
          version: envelope?.error?.version,
          productId: envelope?.error?.productId,
          time: envelope?.error?.time, pet: envelope?.error?.pet,
          retryAfterSeconds: envelope?.error?.retryAfterSeconds ?? Number(response.headers?.get('Retry-After')),
          retryAfterAt: envelope?.error?.retryAfterAt,
          remainingAttempts: envelope?.error?.remainingAttempts,
          reason: envelope?.error?.reason,
          conflictField: envelope?.error?.conflictField,
          reapplyAt: envelope?.error?.reapplyAt,
          effectiveAt: envelope?.error?.effectiveAt,
          correlationId: envelope?.meta?.correlationId ?? response.headers?.get('X-Request-ID'),
        });
      }
      if (envelope?.meta?.schemaVersion !== 1 || !Object.hasOwn(envelope, 'data')) {
        throw new ApiError('INVALID_RESPONSE', response.status);
      }
      return { ...envelope, status: response.status, pending: response.status === 202 };
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (signal?.aborted) throw new ApiError('ABORTED');
      throw new ApiError(timedOut ? 'TIMEOUT' : 'NETWORK_ERROR');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  };
}
