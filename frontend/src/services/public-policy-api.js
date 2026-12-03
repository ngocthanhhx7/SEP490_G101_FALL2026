export class PublicPolicyApiError extends Error {
  constructor(code, status = 0) { super(code); this.name = 'PublicPolicyApiError'; this.code = code; this.status = status; }
}

export async function loadPublicPolicies({ signal, fetchImpl = (...args) => fetch(...args) } = {}) {
  let response;
  try {
    response = await fetchImpl('/api/v1/public/public-policies', {
      signal, headers: { Accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store', redirect: 'error'
    });
  } catch { throw new PublicPolicyApiError('NETWORK_ERROR'); }
  let envelope;
  try { envelope = await response.json(); } catch { throw new PublicPolicyApiError('INVALID_RESPONSE', response.status); }
  if (!response.ok || envelope?.meta?.schemaVersion !== 1 || !Array.isArray(envelope?.data)) {
    throw new PublicPolicyApiError('INVALID_RESPONSE', response.status);
  }
  const now = Date.now();
  return envelope.data.filter(policy => policy?.status === 'APPROVED'
    && typeof policy.slug === 'string' && typeof policy.versionId === 'string' && policy.versionId.trim()
    && typeof policy.title === 'string' && typeof policy.purpose === 'string'
    && typeof policy.sourceRef === 'string' && policy.sourceRef.trim()
    && typeof policy.contentHash === 'string' && policy.contentHash.trim()
    && typeof policy.approvedBy === 'string' && policy.approvedBy.trim()
    && Array.isArray(policy.sections)
    && Number.isFinite(Date.parse(policy.effectiveAt))
    && Number.isFinite(Date.parse(policy.approvedAt))
    && Date.parse(policy.approvedAt) <= now
    && Date.parse(policy.effectiveAt) <= now
    && (policy.expiresAt === null || policy.expiresAt === undefined || Date.parse(policy.expiresAt) > now))
    .map(policy => ({
      ...policy,
      version: policy.version ?? policy.versionId,
      versionPath: policy.versionPath ?? policy.versionId,
      summary: policy.summary ?? policy.purpose,
      effectiveDate: policy.effectiveDate ?? policy.effectiveAt,
    }));
}

export async function loadPublicPolicyVersion(slug, version, { signal } = {}) {
  let response;
  try {
    response = await fetch('/api/v1/public/public-policies/' + encodeURIComponent(slug) + '/' + encodeURIComponent(version),
      { signal, headers: { Accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store', redirect: 'error' });
  } catch { throw new PublicPolicyApiError('NETWORK_ERROR'); }
  const envelope = await response.json().catch(() => null);
  if (response.status === 404 && envelope?.error?.code === 'POLICY_VERSION_NOT_FOUND') return { data: null };
  const policy = envelope?.data;
  if (!response.ok || envelope?.meta?.schemaVersion !== 1 || policy?.slug !== slug || policy.versionId !== version
    || !['APPROVED', 'RETIRED'].includes(policy.status) || !Array.isArray(policy.sections)
    || typeof policy.archived !== 'boolean' || typeof policy.title !== 'string')
    throw new PublicPolicyApiError('INVALID_RESPONSE', response.status);
  return { data: { ...policy, version: policy.versionId, summary: policy.purpose, effectiveDate: policy.effectiveAt } };
}

export async function loadBookingResponsibilityPolicy({ signal, fetchImpl } = {}) {
  const policies = await loadPublicPolicies({ signal, fetchImpl });
  return { data: policies.find(policy => policy.slug === 'booking') ?? null };
}

export async function loadPublicPurchasePolicy({ signal, fetchImpl = (...args) => fetch(...args) } = {}) {
  let response;
  try {
    response = await fetchImpl('/api/v1/public/purchase-policy', {
      signal, headers: { Accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store', redirect: 'error'
    });
  } catch { throw new PublicPolicyApiError('NETWORK_ERROR'); }
  const envelope = await response.json().catch(() => null);
  const data = envelope?.data;
  const positiveFields = ['paymentDeadlineHours', 'pickupDeadlineHours', 'faultyProductReportDays', 'ratingWindowDays'];
  if (!response.ok || envelope?.meta?.schemaVersion !== 1 || !data
    || !positiveFields.every(key => Number.isSafeInteger(data[key]) && data[key] > 0)
    || data.faultyProductReportDays > 365
    || !Number.isSafeInteger(data.deliveryFeeVnd) || data.deliveryFeeVnd < 0
    || !Number.isSafeInteger(data.refusalLimit) || data.refusalLimit < 0) {
    throw new PublicPolicyApiError('INVALID_RESPONSE', response.status);
  }
  return { data: {
    deliveryFeeVnd: data.deliveryFeeVnd,
    paymentDeadlineHours: data.paymentDeadlineHours,
    pickupDeadlineHours: data.pickupDeadlineHours,
    refusalLimit: data.refusalLimit,
    faultyProductReportDays: data.faultyProductReportDays,
    ratingWindowDays: data.ratingWindowDays
  } };
}
