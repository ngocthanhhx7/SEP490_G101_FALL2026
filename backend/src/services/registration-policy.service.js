import { AppError } from '../utils/app-error.js';
import { publicPolicyVersionModel } from '../models/public-policy-version.model.js';

const REQUIRED_SLUGS = ['terms', 'privacy'];

function invalidPolicy() {
  throw new AppError(409, 'POLICY_NOT_AVAILABLE', 'Required policies are not available for consent');
}

function exactVersionMap(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const keys = Object.keys(value).sort();
  if (keys.join('|') !== REQUIRED_SLUGS.slice().sort().join('|')) return null;
  if (REQUIRED_SLUGS.some(slug => typeof value[slug] !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(value[slug]))) return null;
  return value;
}

export function createRegistrationPolicyService({ connection, PolicyVersion = publicPolicyVersionModel(connection), clock = Date.now } = {}) {
  if (!PolicyVersion || typeof PolicyVersion.find !== 'function' || typeof clock !== 'function') {
    throw new TypeError('Policy version source is required');
  }

  async function validateAndBuildReceipt({ policyVersions, session, now = clock() } = {}) {
    const requested = exactVersionMap(policyVersions);
    if (!requested || !Number.isFinite(now)) invalidPolicy();
    const at = new Date(now);
    const receipts = [];
    for (const slug of REQUIRED_SLUGS) {
      // Match the public catalog's "current" selection. Otherwise a previously
      // approved V1 could still be accepted after a newer V2 becomes effective.
      const [row, alternate] = await PolicyVersion.find({
        slug, status: 'APPROVED',
        approvedAt: { $ne: null, $lte: at }, effectiveAt: { $lte: at },
        approvedBy: { $type: 'string', $ne: '' },
        sourceRef: { $type: 'string', $ne: '' },
        contentHash: { $type: 'string', $ne: '' },
        $or: [{ expiresAt: null }, { expiresAt: { $gt: at } }]
      }).sort({ effectiveAt: -1, _id: 1 }).limit(2).session(session).lean();
      const approvedAt = row?.approvedAt?.getTime?.();
      const effectiveAt = row?.effectiveAt?.getTime?.();
      const expiresAt = row?.expiresAt?.getTime?.() ?? Infinity;
      if (!row || row.versionId !== requested[slug]
        || (alternate && +alternate.effectiveAt === +row.effectiveAt)
        || row.status !== 'APPROVED' || typeof row.contentHash !== 'string' || !row.contentHash.trim()
        || typeof row.sourceRef !== 'string' || !row.sourceRef.trim() || typeof row.approvedBy !== 'string' || !row.approvedBy.trim()
        || !Number.isFinite(approvedAt) || !Number.isFinite(effectiveAt)
        || approvedAt > now || effectiveAt > now || now >= expiresAt) invalidPolicy();
      receipts.push({ slug, versionId: row.versionId, contentHash: row.contentHash,
        effectiveAt: row.effectiveAt, consentedAt: new Date(now), sourceRef: row.sourceRef });
    }
    return Object.freeze(receipts);
  }

  return Object.freeze({ validateAndBuildReceipt });
}
