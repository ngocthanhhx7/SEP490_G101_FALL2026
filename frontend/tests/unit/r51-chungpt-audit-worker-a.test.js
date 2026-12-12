import { it, expect, jest } from '@jest/globals';
import { createCustomerRegistrationApi, RegistrationApiError } from '../../src/services/customer-registration-api.js';
import { createApiSessionAdapter } from '../../src/services/session-adapter.js';
import { registrationPolicyReadiness } from '../../src/contexts/PublicPolicyContext.jsx';
import { otpFeedback } from '../../src/utils/otp-feedback.js';

const response = (status, data) => ({ status, ok: status >= 200 && status < 300, json: async () => data });
const contact = { channel: 'EMAIL', contact: 'sample@example.test' };
const input = { ...contact, challengeId: 'test-challenge', code: '123456', displayName: 'Sample User', policyVersions: { terms: 'v1', privacy: 'v1' } };

it('FE-REG-02-UTCID02 rejects both a wrong status and a missing challenge ID independently', async () => {
  for (const [status, data] of [[200, { challengeId: 'test' }], [202, {}]]) {
    const api = createCustomerRegistrationApi({ fetchImpl: jest.fn().mockResolvedValue(response(status, { data, meta: { schemaVersion: 1 } })) });
    await expect(api.requestOtp(contact)).rejects.toBeInstanceOf(RegistrationApiError);
    await expect(api.requestOtp(contact)).rejects.toMatchObject({ code: 'INVALID_RESPONSE', status });
  }
});

it('FE-REG-03-UTCID02 rejects an acknowledgement without the authenticated user', async () => {
  const api = createCustomerRegistrationApi({ fetchImpl: jest.fn().mockResolvedValue(response(200, { data: { authenticated: true }, meta: { schemaVersion: 1 } })) });
  await expect(api.verifyAndRegister(input)).rejects.toBeInstanceOf(RegistrationApiError);
  await expect(api.verifyAndRegister(input)).rejects.toMatchObject({ code: 'REGISTRATION_NOT_COMPLETED', status: 200 });
});

it('FE-SESSION-01-UTCID02 forwards the signal and returns the authenticated session', async () => {
  const signal = new AbortController().signal;
  const user = { id: 'user-1', displayName: 'Customer', roles: ['CUSTOMER'] };
  const request = jest.fn().mockResolvedValue({ status: 200, data: { user, csrfToken: 'csrf-1' } });
  const adapter = createApiSessionAdapter({ request });
  await expect(adapter.resolve({ signal })).resolves.toEqual({ status: 'authenticated', user });
  expect(adapter.getCsrfToken()).toBe('csrf-1');
  expect(request).toHaveBeenCalledWith('/me', { signal });
});

it('FE-POLICY-01-UTCID02 selects the later policy and derives the key from its exact versions', () => {
  const now = Date.parse('2026-10-15T00:00:00Z');
  const policy = (slug, versionId, effectiveAt) => ({ slug, versionId, effectiveAt, approvedAt: '2026-10-01T00:00:00Z', status: 'APPROVED' });
  const catalog = [
    policy('terms', 'terms-v1', '2026-10-01T00:00:00Z'),
    policy('terms', 'terms-v2', '2026-10-10T00:00:00Z'),
    policy('privacy', 'privacy-v1', '2026-10-10T00:00:00Z')
  ];
  const versions = { terms: 'terms-v2', privacy: 'privacy-v1' };
  expect(registrationPolicyReadiness(catalog, now)).toEqual({ ready: true, versions, key: JSON.stringify(versions) });
});

it.each([
  ['FE-OTP-01-UTCID07', 'OTP_RATE_LIMITED', /thử lại sau/iu],
  ['FE-OTP-01-UTCID08', 'RATE_LIMITED', /thử lại sau/iu],
  ['FE-OTP-01-UTCID09', 'PROVIDER_UNAVAILABLE', /không thể gửi mã xác thực.*thử lại sau/iu],
])('%s returns meaningful Vietnamese guidance for the specified error', (_id, code, pattern) => {
  expect(otpFeedback(code)).toMatch(pattern);
});
