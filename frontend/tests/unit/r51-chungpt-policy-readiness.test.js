import { it } from '@jest/globals';
import { registrationPolicyReadiness } from '../../src/contexts/PublicPolicyContext.jsx';

const now = Date.parse('2026-10-15T00:00:00Z');
const policy = (slug, patch = {}) => ({
  slug,
  versionId: `${slug}-v1`,
  status: 'APPROVED',
  approvedAt: '2026-10-01T00:00:00Z',
  effectiveAt: '2026-10-10T00:00:00Z',
  ...patch,
});
const readyCatalog = () => ['terms', 'privacy'].map(slug => policy(slug));

it('FE-POLICY-01-UTCID01 returns current terms and privacy versions for an approved effective catalog', () => {
  // Arrange
  const policies = readyCatalog();

  // Act
  const result = registrationPolicyReadiness(policies, now);

  // Assert
  expect(result).toEqual({
    ready: true,
    versions: { terms: 'terms-v1', privacy: 'privacy-v1' },
    key: JSON.stringify({ terms: 'terms-v1', privacy: 'privacy-v1' }),
  });
});

it('FE-POLICY-01-UTCID02 selects the latest effective version for each required policy', () => {
  // Arrange
  const policies = [
    policy('terms', { versionId: 'terms-v1', effectiveAt: '2026-10-01T00:00:00Z' }),
    policy('terms', { versionId: 'terms-v2', effectiveAt: '2026-10-10T00:00:00Z' }),
    policy('privacy'),
  ];

  // Act
  const result = registrationPolicyReadiness(policies, now);

  // Assert
  expect(result).toEqual(expect.objectContaining({ ready: true, versions: { terms: 'terms-v2', privacy: 'privacy-v1' } }));
});

it('FE-POLICY-01-UTCID03 fails closed when the catalog is null, undefined, or not an array', () => {
  // Act and assert
  for (const policies of [null, undefined, {}]) {
    expect(registrationPolicyReadiness(policies, now)).toEqual({ ready: false, key: '' });
  }
});

it('FE-POLICY-01-UTCID04 fails closed when now is NaN or Infinity', () => {
  // Act and assert
  for (const invalidNow of [NaN, Infinity]) {
    expect(registrationPolicyReadiness(readyCatalog(), invalidNow)).toEqual({ ready: false, key: '' });
  }
});

it('FE-POLICY-01-UTCID05 fails closed when a required policy is missing', () => {
  // Act
  const result = registrationPolicyReadiness([policy('terms')], now);

  // Assert
  expect(result).toEqual({ ready: false, key: '' });
});

it.each([
  ['FE-POLICY-01-UTCID06', { status: 'DRAFT' }],
  ['FE-POLICY-01-UTCID07', { versionId: '   ' }],
  ['FE-POLICY-01-UTCID08', { approvedAt: 'invalid' }],
  ['FE-POLICY-01-UTCID09', { effectiveAt: 'invalid' }],
])('%s fails closed for a required policy with invalid approval metadata', (_, patch) => {
  // Arrange
  const policies = [policy('terms', patch), policy('privacy')];

  // Act
  const result = registrationPolicyReadiness(policies, now);

  // Assert
  expect(result).toEqual({ ready: false, key: '' });
});

it.each([
  ['FE-POLICY-01-UTCID10', { approvedAt: '2026-10-15T00:00:00.001Z' }],
  ['FE-POLICY-01-UTCID11', { effectiveAt: '2026-10-15T00:00:00.001Z' }],
])('%s fails closed before approval or effective time', (_, patch) => {
  // Arrange
  const policies = [policy('terms', patch), policy('privacy')];

  // Act
  const result = registrationPolicyReadiness(policies, now);

  // Assert
  expect(result).toEqual({ ready: false, key: '' });
});

it.each([
  ['FE-POLICY-01-UTCID12', '2026-10-15T00:00:00Z'],
  ['FE-POLICY-01-UTCID13', '2026-10-14T23:59:59.999Z'],
  ['FE-POLICY-01-UTCID14', 'invalid'],
])('%s fails closed when a required policy expires at or before now', (_, expiresAt) => {
  // Arrange
  const policies = [policy('terms', { expiresAt }), policy('privacy')];

  // Act
  const result = registrationPolicyReadiness(policies, now);

  // Assert
  expect(result).toEqual({ ready: false, key: '' });
});

it('FE-POLICY-01-UTCID15 fails closed when two current versions share the latest effective time', () => {
  // Arrange
  const policies = [...readyCatalog(), policy('terms', { versionId: 'terms-v2' })];

  // Act
  const result = registrationPolicyReadiness(policies, now);

  // Assert
  expect(result).toEqual({ ready: false, key: '' });
});
