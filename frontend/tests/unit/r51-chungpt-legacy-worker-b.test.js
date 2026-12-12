import { it } from '@jest/globals';
import { parseSupplierPhoneInput } from '../../src/utils/supplier-validation.js';
import { registrationPolicyReadiness } from '../../src/contexts/PublicPolicyContext.jsx';

describe('Original workbook legacy cases, M091', () => {
  it.each([
    ['0958', '0936452118'], ['0959', ' 0936 452 118 '],
    ['0960', '0936.452.118'], ['0961', '0936-452-118']
  ])('FE-SUP-01-JEST-%s normalizes the original valid phone fixture', (_, raw) => {
    expect(parseSupplierPhoneInput(raw)).toEqual({ value: '0936452118' });
  });
  it.each([['0962', ''], ['0963', '   '], ['0964', undefined], ['0965', null]])('FE-SUP-01-JEST-%s returns empty for absent phone', (_, raw) => {
    expect(parseSupplierPhoneInput(raw)).toEqual({ value: '' });
  });
  // UC-69 phone rules changed on 10 Dec (2abe3460, 24d74d78); old workbook D needs revision.
  it.each([
    ['0966', '+84936452118', '0936452118'], ['0967', '(0936) 452 118', '0936452118'],
    ['0969', '02438251234', '02438251234']
  ])('FE-SUP-01-JEST-%s accepts the owner-approved phone format', (_, raw, value) => {
    expect(parseSupplierPhoneInput(raw)).toEqual({ value });
  });
  it.each([['0968', '936452118'], ['0970', 936452118], ['0971', { phone: '0936452118' }]])
    ('FE-SUP-01-JEST-%s rejects invalid phone fixture', (_, raw) => {
      expect(parseSupplierPhoneInput(raw)).toEqual({ error: 'INVALID' });
    });
});

const now = Date.parse('2026-10-15T00:00:00Z');
const policy = (slug, patch = {}) => ({
  slug, versionId: `${slug}-v1`, status: 'APPROVED',
  approvedAt: '2026-10-01T00:00:00Z', effectiveAt: '2026-10-10T00:00:00Z', ...patch,
});
const readyCatalog = () => ['terms', 'privacy'].map(slug => policy(slug));

describe('Original workbook legacy cases, M092', () => {
  it('FE-POLICY-01-JEST-0930 returns current terms and privacy versions', () => {
    expect(registrationPolicyReadiness(readyCatalog(), now)).toEqual({
      ready: true, versions: { terms: 'terms-v1', privacy: 'privacy-v1' },
      key: JSON.stringify({ terms: 'terms-v1', privacy: 'privacy-v1' }),
    });
  });
  it('FE-POLICY-01-JEST-0931 selects the latest effective version', () => {
    const policies = [
      policy('terms', { versionId: 'terms-v1', effectiveAt: '2026-10-01T00:00:00Z' }),
      policy('terms', { versionId: 'terms-v2', effectiveAt: '2026-10-10T00:00:00Z' }), policy('privacy'),
    ];
    expect(registrationPolicyReadiness(policies, now)).toEqual(expect.objectContaining({
      ready: true, versions: { terms: 'terms-v2', privacy: 'privacy-v1' },
    }));
  });
  it('FE-POLICY-01-JEST-0932 rejects malformed catalogs', () => {
    for (const policies of [null, undefined, {}]) {
      expect(registrationPolicyReadiness(policies, now)).toEqual({ ready: false, key: '' });
    }
  });
  it('FE-POLICY-01-JEST-0933 rejects nonfinite clock', () => {
    for (const invalidNow of [NaN, Infinity]) {
      expect(registrationPolicyReadiness(readyCatalog(), invalidNow)).toEqual({ ready: false, key: '' });
    }
  });
  it('FE-POLICY-01-JEST-0934 rejects missing required policy', () => {
    expect(registrationPolicyReadiness([policy('terms')], now)).toEqual({ ready: false, key: '' });
  });
  it.each([
    ['0935', { status: 'DRAFT' }], ['0936', { versionId: '   ' }],
    ['0937', { approvedAt: 'invalid' }], ['0938', { effectiveAt: 'invalid' }],
    ['0939', { approvedAt: '2026-10-15T00:00:00.001Z' }],
    ['0940', { effectiveAt: '2026-10-15T00:00:00.001Z' }],
    ['0941', { expiresAt: '2026-10-15T00:00:00Z' }],
    ['0942', { expiresAt: '2026-10-14T23:59:59.999Z' }], ['0943', { expiresAt: 'invalid' }],
  ])('FE-POLICY-01-JEST-%s fails closed for original invalid policy metadata', (_, patch) => {
    expect(registrationPolicyReadiness([policy('terms', patch), policy('privacy')], now)).toEqual({ ready: false, key: '' });
  });
  it('FE-POLICY-01-JEST-0944 rejects ambiguous current effective version', () => {
    expect(registrationPolicyReadiness([...readyCatalog(), policy('terms', { versionId: 'terms-v2' })], now)).toEqual({ ready: false, key: '' });
  });
});
