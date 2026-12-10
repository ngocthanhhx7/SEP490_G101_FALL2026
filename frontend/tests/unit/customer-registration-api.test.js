import { createCustomerRegistrationApi, normalizeDisplayName, normalizeRegistrationContact, normalizeSignUpPhone,
  RegistrationApiError } from '../../src/services/customer-registration-api.js';

function response(status, body) {
  return { status, ok: status >= 200 && status < 300, json: async () => body };
}

test('canonicalizes email and Vietnamese phone without storing a password', () => {
  expect(normalizeDisplayName('  Nguyễn   Văn A ')).toBe('Nguyễn Văn A');
  expect(normalizeRegistrationContact('EMAIL', ' HELLO@PawWorld.com ')).toBe('hello@pawworld.com');
  expect(normalizeRegistrationContact('PHONE', '0912 345 678')).toBe('+84912345678');
  expect(normalizeRegistrationContact('PHONE', '+1 (202) 555-0123')).toBe('+12025550123');
  expect(normalizeRegistrationContact('EMAIL', 'bad-address')).toBeNull();
  expect(normalizeRegistrationContact('PHONE', '123')).toBeNull();
});

test('uses same-origin guest requests and reports accepted OTP as pending', async () => {
  const fetchImpl = jest.fn().mockResolvedValue(response(202, {
    data: { challengeId: 'challenge-id', expiresInSeconds: 300, resendAfterSeconds: 60 },
    meta: { schemaVersion: 1 },
  }));
  const api = createCustomerRegistrationApi({ fetchImpl });
  await expect(api.requestOtp({ channel: 'EMAIL', contact: 'hello@pawworld.com' }))
    .resolves.toMatchObject({ challengeId: 'challenge-id', expiresInSeconds: 300 });
  expect(fetchImpl).toHaveBeenCalledWith('/api/v1/otp-challenges', expect.objectContaining({
    method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
  }));
  const [, request] = fetchImpl.mock.calls[0];
  expect(request.headers).not.toHaveProperty('X-CSRF-Token');
  expect(JSON.parse(request.body)).toEqual({ channel: 'EMAIL', contact: 'hello@pawworld.com', purpose: 'REGISTER' });
  expect(JSON.stringify(request.body)).not.toMatch(/password/i);
});

test('accepts session only when registration response explicitly confirms it', async () => {
  const fetchImpl = jest.fn()
    .mockResolvedValueOnce(response(200, { data: { authenticated: true, user: { id: 'synthetic-id' } }, meta: { schemaVersion: 1 } }))
    .mockResolvedValueOnce(response(200, { data: { verified: true, authenticated: false }, meta: { schemaVersion: 1 } }));
  const api = createCustomerRegistrationApi({ fetchImpl });
  await expect(api.verifyAndRegister({ challengeId: 'id', channel: 'EMAIL', contact: 'a@example.invalid', code: '012345', displayName: 'Sample' }))
    .resolves.toMatchObject({ authenticated: true });
  await expect(api.verifyAndRegister({ challengeId: 'id', channel: 'EMAIL', contact: 'a@example.invalid', code: '012345', displayName: 'Sample' }))
    .rejects.toMatchObject({ code: 'REGISTRATION_NOT_COMPLETED' });
  expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({
    challengeId: 'id', channel: 'EMAIL', contact: 'a@example.invalid', purpose: 'REGISTER', code: '012345', displayName: 'Sample',
  });
});

test('maps HTTP rate limits and OTP feedback fields while hiding response details from the public error', async () => {
  const retryAfterAt = '2026-11-24T04:15:00.000Z';
  const api = createCustomerRegistrationApi({ fetchImpl: async () => response(429, {
    error: { code: 'OTP_RATE_LIMITED', message: 'Private message', retryAfterSeconds: 60, retryAfterAt, reason: 'HOURLY_LIMIT' }, meta: { schemaVersion: 1 },
  }) });
  await expect(api.requestOtp({ channel: 'PHONE', contact: '+84912345678' }))
    .rejects.toMatchObject({ code: 'OTP_RATE_LIMITED', status: 429, retryAfterSeconds: 60, retryAfterAt, reason: 'HOURLY_LIMIT' });
  const wrongApi = createCustomerRegistrationApi({ fetchImpl: async () => response(400, {
    error: { code: 'OTP_INCORRECT', message: 'Private message', remainingAttempts: 2 }, meta: { schemaVersion: 1 },
  }) });
  await expect(wrongApi.verifyAndRegister({ challengeId: 'id', channel: 'EMAIL', contact: 'a@example.invalid', code: '012345', displayName: 'Sample' }))
    .rejects.toMatchObject({ code: 'OTP_INCORRECT', status: 400, remainingAttempts: 2 });
});

test('rejects malformed envelopes and maps network failure safely', async () => {
  const malformed = createCustomerRegistrationApi({ fetchImpl: async () => response(200, { data: {} }) });
  await expect(malformed.requestOtp({ channel: 'EMAIL', contact: 'a@example.invalid' }))
    .rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  const unavailable = createCustomerRegistrationApi({ fetchImpl: async () => { throw Error('provider credentials'); } });
  await expect(unavailable.requestOtp({ channel: 'EMAIL', contact: 'a@example.invalid' }))
    .rejects.toBeInstanceOf(RegistrationApiError);
  await expect(unavailable.requestOtp({ channel: 'EMAIL', contact: 'a@example.invalid' }))
    .rejects.toMatchObject({ code: 'NETWORK_ERROR' });
});

test('sign-up phone follows MSG03: a ten-digit mobile number (03, 05, 07, 08, 09), or the same number with +84', () => {
  expect(normalizeSignUpPhone('0912 345 678')).toBe('+84912345678');
  expect(normalizeSignUpPhone('091.234.5678')).toBe('+84912345678');
  expect(normalizeSignUpPhone('+84 912 345 678')).toBe('+84912345678');
  for (const prefix of ['03', '05', '07', '08']) expect(normalizeSignUpPhone(`${prefix}12345678`)).toBe(`+84${prefix.slice(1)}12345678`);
  for (const value of ['+1 (202) 555-0123', '84912345678', '091234567', '0012345678', '0212345678', '0412345678',
    '0612345678', '+84212345678', '', null]) {
    expect(normalizeSignUpPhone(value)).toBeNull();
  }
});

test('sends the second contact with the OTP request and the profile with the verification', async () => {
  const fetchImpl = jest.fn()
    .mockResolvedValueOnce(response(202, { data: { challengeId: 'challenge' }, meta: { schemaVersion: 1 } }))
    .mockResolvedValueOnce(response(200, { data: { authenticated: true, user: { id: 'user-1' } }, meta: { schemaVersion: 1 } }));
  const api = createCustomerRegistrationApi({ fetchImpl });
  const secondaryContact = { channel: 'PHONE', contact: '+84912345678' };
  await api.requestOtp({ channel: 'EMAIL', contact: 'a@example.invalid', secondaryContact });
  expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ channel: 'EMAIL', contact: 'a@example.invalid', purpose: 'REGISTER', secondaryContact });
  await api.verifyAndRegister({ challengeId: 'id', channel: 'EMAIL', contact: 'a@example.invalid', code: '012345',
    familyAndMiddleName: 'Nguyễn', givenName: 'An', displayName: 'Nguyễn An', policyVersions: { terms: 't', privacy: 'p' },
    birthDate: '1995-09-05', gender: 'OTHER', secondaryContact });
  expect(JSON.parse(fetchImpl.mock.calls[1][1].body)).toEqual({ challengeId: 'id', channel: 'EMAIL', contact: 'a@example.invalid',
    purpose: 'REGISTER', code: '012345', familyAndMiddleName: 'Nguyễn', givenName: 'An', displayName: 'Nguyễn An',
    policyVersions: { terms: 't', privacy: 'p' }, birthDate: '1995-09-05', gender: 'OTHER', secondaryContact });
});
