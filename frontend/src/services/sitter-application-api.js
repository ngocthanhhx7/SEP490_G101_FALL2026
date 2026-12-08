import { ApiError, createApiClient } from './api-client.js';
import { apiSessionAdapter } from './session-adapter.js';
import { createPrivateImageApi } from './private-image-api.js';

function fetchFromCurrentRuntime(...args) {
  if (typeof globalThis.fetch !== 'function') throw new ApiError('NETWORK_ERROR');
  return globalThis.fetch(...args);
}

function idempotencyKey() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const random = new Uint8Array(16);
  globalThis.crypto?.getRandomValues?.(random);
  return Array.from(random, value => value.toString(16).padStart(2, '0')).join('') || `${Date.now()}-${Math.random()}`;
}

export function createSitterApplicationApi({ fetchImpl = fetchFromCurrentRuntime, uploadDocumentImpl, keyFactory = idempotencyKey,
  getCsrfToken = () => apiSessionAdapter.getCsrfToken(),
  timeoutMs = 15000 } = {}) {
  if (typeof fetchImpl !== 'function' || (uploadDocumentImpl !== undefined && typeof uploadDocumentImpl !== 'function')
    || typeof keyFactory !== 'function') throw new TypeError('Sitter application API dependencies are invalid');
  let intakeToken = null;

  async function uploadDocument(file, { signal, documentType } = {}) {
    if (!uploadDocumentImpl) throw new ApiError('PROVIDER_UNAVAILABLE', 503);
    const csrfToken = intakeToken ? null : getCsrfToken();
    if (!intakeToken && !csrfToken) throw new ApiError('INTAKE_VERIFICATION_REQUIRED', 403);
    return uploadDocumentImpl(file, { signal, documentType, ...(intakeToken ? { intakeToken } : { csrfToken }) });
  }

  async function submit(body, { signal, key = keyFactory() } = {}) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) abort();
    signal?.addEventListener('abort', abort, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; abort(); }, timeoutMs);
    try {
      if (!intakeToken) throw new ApiError('INTAKE_VERIFICATION_REQUIRED', 403);
      const csrfToken = getCsrfToken();
      const response = await fetchImpl('/api/v1/applications', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'Idempotency-Key': key,
          'X-Application-Token': intakeToken, ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}) },
        credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        signal: controller.signal, body: JSON.stringify(body)
      });
      let envelope;
      try { envelope = await response.json(); }
      catch { throw new ApiError(response.ok ? 'INVALID_RESPONSE' : 'HTTP_ERROR', response.status); }
      if (!response.ok) throw new ApiError(envelope?.error?.code || 'HTTP_ERROR', response.status, {
        fieldErrors: envelope?.error?.fieldErrors,
        conflictField: envelope?.error?.conflictField,
        reapplyAt: envelope?.error?.reapplyAt,
        reapplyDate: envelope?.error?.reapplyDate,
        retryAfterAt: envelope?.error?.retryAfterAt,
        retryAfterSeconds: envelope?.error?.retryAfterSeconds
      });
      if (envelope?.meta?.schemaVersion !== 1 || !envelope?.data || typeof envelope.data.id !== 'string'
        || !/^[A-Za-z0-9_-]{22,128}$/.test(envelope.data.applicationCode ?? '')
        || !['PENDING', 'UNDER_REVIEW', 'INTERVIEW', 'APPROVED', 'REJECTED'].includes(envelope.data.state)) {
        throw new ApiError('INVALID_RESPONSE', response.status);
      }
      return { ...envelope.data, status: response.status };
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (signal?.aborted) throw new ApiError('ABORTED');
      throw new ApiError(timedOut ? 'TIMEOUT' : 'NETWORK_ERROR');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }

  const request = createApiClient({ fetchImpl, getCsrfToken });
  return Object.freeze({ uploadDocument, submit,
    async getMine({signal}={}) {const result=await request('/applications/me',{signal});if(!result.data||!Object.hasOwn(result.data,'application'))throw new ApiError('INVALID_RESPONSE');intakeToken=null;return result;},
    async updateMine(body,{key}={}){const result=await request('/applications/me/updates',{method:'POST',body,idempotencyKey:key});if(result.pending||!result.data?.id||!Number.isSafeInteger(result.data.version))throw new ApiError('INVALID_RESPONSE');return result;}, createIdempotencyKey: keyFactory, uploadsAvailable: Boolean(uploadDocumentImpl),
    async loadIntake({ signal } = {}) {
      const result = await request('/applications/intake', { signal });
      if (!/^[a-f0-9]{64}$/.test(result.data?.csrfToken ?? '')) throw new ApiError('INVALID_RESPONSE');
      intakeToken = result.data.csrfToken;
      return result;
    } });
}

const uploadKeys = new WeakMap();
async function uploadApplicantImage(file, { signal, intakeToken, csrfToken } = {}) {
  if (!['image/jpeg', 'image/png'].includes(file.type) || !file.size || file.size > 5 * 1024 * 1024) {
    throw new ApiError('INVALID_DOCUMENT', 422);
  }
  if (!intakeToken && !csrfToken) throw new ApiError('INTAKE_VERIFICATION_REQUIRED', 403);
  if (!uploadKeys.has(file)) uploadKeys.set(file, idempotencyKey());
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 20000);
  try {
    const response = await fetchFromCurrentRuntime('/api/v1/applicant-documents', {
      method: 'POST', body: file, credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: controller.signal,
      headers: { Accept: 'application/json', 'Content-Type': file.type, ...(intakeToken ? { 'X-Application-Token': intakeToken } : { 'X-CSRF-Token': csrfToken }), 'Idempotency-Key': uploadKeys.get(file) }
    });
    const result = await response.json();
    if (!response.ok) throw new ApiError(result?.error?.code ?? 'HTTP_ERROR', response.status, { fieldErrors: result?.error?.fieldErrors });
    if (result?.meta?.schemaVersion !== 1 || result.data?.state !== 'READY' || !/^[a-f0-9]{64}$/.test(result.data?.id)) {
      throw new ApiError('INVALID_RESPONSE');
    }
    return { documentId: result.data.id, storageRef: result.data.id };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(signal?.aborted ? 'ABORTED' : controller.signal.aborted ? 'TIMEOUT' : 'NETWORK_ERROR');
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
}

export const sitterApplicationApi = createSitterApplicationApi({ uploadDocumentImpl: uploadApplicantImage });

export function createSitterApplicationAdminApi({
  fetchImpl = fetchFromCurrentRuntime,
  getCsrfToken = () => apiSessionAdapter.getCsrfToken(),
  request = createApiClient({ fetchImpl, getCsrfToken }), keyFactory = idempotencyKey
} = {}) {
  if (typeof request !== 'function' || typeof keyFactory !== 'function') {
    throw new TypeError('Admin application API dependencies are invalid');
  }
  return Object.freeze({
    list({ signal, state = '', search = '', cursor = '', employmentType = '', sortOrder = '', serviceArea = '' } = {}) {
      const params = new globalThis.URLSearchParams();
      if (state) params.set('state', state);
      if (search.trim()) params.set('search', search.trim());
      if (cursor) params.set('cursor', cursor);
      if (employmentType) params.set('employmentType', employmentType);
      if (sortOrder) params.set('sortOrder', sortOrder);
      if (serviceArea) params.set('serviceArea', serviceArea);
      const suffix = params.size ? `?${params.toString()}` : '';
      return request(`/applications${suffix}`, { signal });
    },
    get({ applicationId, signal }) { return request(`/applications/${encodeURIComponent(applicationId)}`, { signal }); },
    startReview({ applicationId, expectedVersion, signal }) {
      return request(`/applications/${encodeURIComponent(applicationId)}/review`, {
        method: 'POST', body: { expectedVersion }, idempotencyKey: keyFactory(), signal
      });
    },
    startInterview({ applicationId, expectedVersion, signal }) {
      return request(`/applications/${encodeURIComponent(applicationId)}/interview`, {
        method: 'POST', body: { expectedVersion }, idempotencyKey: keyFactory(), signal
      });
    },
    saveAssessment({ applicationId, expectedVersion, expectedAssessmentVersion, checklist, callAt, outcome, interviewNote, idempotencyKey = keyFactory(), signal }) {
      return request(`/applications/${encodeURIComponent(applicationId)}/assessment`, {
        method: 'PATCH',
        body: {
          expectedVersion, expectedAssessmentVersion, checklist, callAt, outcome,
          ...(interviewNote !== undefined ? { interviewNote } : {})
        },
        idempotencyKey,
        signal
      });
    },
    decide({ applicationId, action, reason, interviewNote, expectedVersion, signal }) {
      return request(`/applications/${encodeURIComponent(applicationId)}/decisions`, {
        method: 'POST', body: { action, reason, interviewNote, expectedVersion }, idempotencyKey: keyFactory(), signal
      });
    },
    changeSitterStatus({ applicationId, action, reason, expectedVersion, signal }) {
      return request(`/applications/${encodeURIComponent(applicationId)}/sitter-status`, {
        method: 'POST', body: { action, reason, expectedVersion }, idempotencyKey: keyFactory(), signal
      });
    },
    documentUrl({ applicationId, documentId }) {
      if (!/^[a-f\d]{24}$/i.test(applicationId) || typeof documentId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(documentId)) {
        throw new ApiError('INVALID_API_PATH');
      }
      return `/api/v1/applications/${applicationId}/documents/${encodeURIComponent(documentId)}`;
    },
    readDocument({ applicationId, documentId, signal }) {
      if (!/^[a-f\d]{24}$/i.test(applicationId)) throw new ApiError('INVALID_RESOURCE_ID', 422);
      return createPrivateImageApi({ fetchImpl, readPath: id => `/applications/${applicationId}/documents/${id}` })
        .read(documentId, { signal });
    }
  });
}

export const sitterApplicationAdminApi = createSitterApplicationAdminApi();
