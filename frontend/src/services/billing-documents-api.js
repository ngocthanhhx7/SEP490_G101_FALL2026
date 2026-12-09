import { createApiClient } from './api-client.js';

export function createBillingDocumentsApi({
  fetchImpl = typeof globalThis.fetch === 'function'
    ? globalThis.fetch
    : (() => Promise.reject(new Error('FETCH_UNAVAILABLE'))),
  getCsrfToken
} = {}) {
  const request = createApiClient({ fetchImpl, getCsrfToken });

  async function list(params = {}, signal) {
    const search = new globalThis.URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '' && value !== 'ALL') {
        search.set(key, String(value));
      }
    }
    const qs = search.toString();
    const res = await request(`/billing-documents${qs ? `?${qs}` : ''}`, { signal });
    return res.data;
  }

  async function read(sourceType, sourceId, signal) {
    const res = await request(
      `/billing-documents/${encodeURIComponent(sourceType)}/${encodeURIComponent(sourceId)}`,
      { signal }
    );
    return res.data;
  }

  async function recordPrintAudit(sourceType, sourceId, paperSize = 'A4', idempotencyKey) {
    const res = await request(
      `/billing-documents/${encodeURIComponent(sourceType)}/${encodeURIComponent(sourceId)}/print-audit`,
      {
        method: 'POST',
        body: { paperSize },
        idempotencyKey
      }
    );
    return res.data;
  }

  return Object.freeze({ list, read, recordPrintAudit });
}
