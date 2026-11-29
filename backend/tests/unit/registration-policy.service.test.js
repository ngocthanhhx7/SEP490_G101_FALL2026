import { expect, test } from '@jest/globals';
import { createRegistrationPolicyService } from '../../src/services/registration-policy.service.js';

function source(rows) {
  return { find: ({ slug, status, approvedAt, effectiveAt, $or }) => {
    const date = +effectiveAt.$lte;
    let results = rows.filter(row => row.slug === slug && row.status === status
      && row.approvedAt && +row.approvedAt <= +approvedAt.$lte
      && row.effectiveAt && +row.effectiveAt <= date
      && (!row.expiresAt || +row.expiresAt > +$or[1].expiresAt.$gt)
      && row.approvedBy && row.sourceRef && row.contentHash);
    const query = {
      sort: () => {
        results = [...results].sort((a, b) => +b.effectiveAt - +a.effectiveAt);
        return query;
      },
      limit: max => { results = results.slice(0, max); return query; },
      session: () => query,
      lean: async () => results,
    };
    return query;
  } };
}

const approved = [
  { slug: 'terms', versionId: 'terms-v1', status: 'APPROVED', approvedAt: new Date('2026-10-01'), approvedBy: 'leader', effectiveAt: new Date('2026-10-02'), expiresAt: null, contentHash: 't', sourceRef: 'approved/t' },
  { slug: 'privacy', versionId: 'privacy-v1', status: 'APPROVED', approvedAt: new Date('2026-10-01'), approvedBy: 'leader', effectiveAt: new Date('2026-10-02'), expiresAt: null, contentHash: 'p', sourceRef: 'approved/p' },
];

test('accepts exactly the current approved Terms and Privacy versions and builds receipts', async () => {
  const service = createRegistrationPolicyService({ PolicyVersion: source(approved), clock: () => Date.parse('2026-10-14') });
  await expect(service.validateAndBuildReceipt({ policyVersions: { terms: 'terms-v1', privacy: 'privacy-v1' } }))
    .resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({ slug: 'terms', versionId: 'terms-v1', contentHash: 't' }),
      expect.objectContaining({ slug: 'privacy', versionId: 'privacy-v1', contentHash: 'p' }),
    ]));
});

test.each([
  { terms: 'terms-v1', privacy: 'missing' },
  { terms: 'terms-v1' },
  { terms: 'terms-v1', privacy: 'privacy-v1', extra: 'x' },
])('rejects stale, missing or extra version selections: %o', async policyVersions => {
  const service = createRegistrationPolicyService({ PolicyVersion: source(approved), clock: () => Date.parse('2026-10-14') });
  await expect(service.validateAndBuildReceipt({ policyVersions })).rejects.toMatchObject({ code: 'POLICY_NOT_AVAILABLE' });
});

test('rejects a draft, future or expired version', async () => {
  const rows = approved.map(row => ({ ...row }));
  rows[0].status = 'DRAFT';
  rows[1].expiresAt = new Date('2026-10-13');
  const service = createRegistrationPolicyService({ PolicyVersion: source(rows), clock: () => Date.parse('2026-10-14') });
  await expect(service.validateAndBuildReceipt({ policyVersions: { terms: 'terms-v1', privacy: 'privacy-v1' } }))
    .rejects.toMatchObject({ code: 'POLICY_NOT_AVAILABLE' });
});

test('rejects V1 after an approved V2 takes effect, without changing recorded V1 receipts', async () => {
  const next = { ...approved[0], versionId: 'terms-v2', effectiveAt: new Date('2026-10-10'), contentHash: 't-v2' };
  const service = createRegistrationPolicyService({ PolicyVersion: source([...approved, next]), clock: () => Date.parse('2026-10-14') });
  await expect(service.validateAndBuildReceipt({ policyVersions: { terms: 'terms-v1', privacy: 'privacy-v1' } }))
    .rejects.toMatchObject({ code: 'POLICY_NOT_AVAILABLE' });
  await expect(service.validateAndBuildReceipt({ policyVersions: { terms: 'terms-v2', privacy: 'privacy-v1' } }))
    .resolves.toEqual(expect.arrayContaining([expect.objectContaining({ slug: 'terms', versionId: 'terms-v2', contentHash: 't-v2' })]));
});

test('rejects conflicting current versions with equal effective dates', async () => {
  const tie = { ...approved[0], versionId: 'terms-v2' };
  const service = createRegistrationPolicyService({ PolicyVersion: source([...approved, tie]), clock: () => Date.parse('2026-10-14') });
  await expect(service.validateAndBuildReceipt({ policyVersions: { terms: 'terms-v1', privacy: 'privacy-v1' } }))
    .rejects.toMatchObject({ code: 'POLICY_NOT_AVAILABLE' });
});

test('future policy V2 does not supersede the still effective V1', async () => {
  const future = { ...approved[0], versionId: 'terms-v2', effectiveAt: new Date('2026-11-01') };
  const service = createRegistrationPolicyService({ PolicyVersion: source([...approved, future]), clock: () => Date.parse('2026-10-14') });
  await expect(service.validateAndBuildReceipt({ policyVersions: { terms: 'terms-v1', privacy: 'privacy-v1' } }))
    .resolves.toEqual(expect.arrayContaining([expect.objectContaining({ slug: 'terms', versionId: 'terms-v1' })]));
});
