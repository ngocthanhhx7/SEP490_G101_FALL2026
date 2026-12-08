import { describe, expect, jest, test } from '@jest/globals';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/environment.js';
import { requireSession } from '../../src/middlewares/session.js';
import { authModule } from '../../src/routes/auth.routes.js';
import { AppError } from '../../src/utils/app-error.js';

const auth = { userId: 'customer-1', sessionId: 'session-1', state: 'ACTIVE', roles: ['CUSTOMER'], expiresAt: Date.now() + 60000 };

test('unregistered login challenge returns actionable 409 without challenge or session cookie', async () => {
  const { server, otpService } = appFixture();
  otpService.begin.mockRejectedValue(new AppError(409, 'REGISTRATION_REQUIRED', 'Register an account before signing in'));
  const response = await request(server).post('/api/v1/otp-challenges')
    .send({ channel: 'EMAIL', contact: 'new@example.test', purpose: 'LOGIN' }).expect(409);
  expect(response.body.error.code).toBe('REGISTRATION_REQUIRED');
  expect(response.body.data).toBeUndefined();
  expect(response.headers['set-cookie']).toBeUndefined();
});

function appFixture({ authenticated = false, smsRegistrationEnabled } = {}) {
  const otpService = {
    begin: jest.fn(async () => ({ status: 'PENDING', challengeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', expiresInSeconds: 300, resendAfterSeconds: 60 })),
    verify: jest.fn(async body => ['LOGIN', 'REGISTER'].includes(body.purpose) && body.displayName !== 'not configured'
      ? { status: 'VERIFIED', authenticated: true, session: {
        token: 'opaque-session-secret-never-return-this', csrfToken: 'a'.repeat(43), expiresAt: Date.now() + 60000,
        user: { id: auth.userId, displayName: body.displayName || 'Synthetic Customer', roles: ['CUSTOMER'] }
      } }
      : { status: 'VERIFIED', authenticated: false })
  };
  const sessionService = {
    authenticate: async () => authenticated ? auth : null,
    getCurrentUser: async () => ({ id: auth.userId, displayName: 'Synthetic Customer', roles: ['CUSTOMER'] }),
    verifyCsrf: async (_actor, token) => token === 'valid-csrf',
    setCookie: (res, issued, { secure }) => res.cookie('pwc_session', issued.token, { httpOnly: true, secure, sameSite: 'lax' }),
    clearCookie: (res, options) => res.clearCookie('pwc_session', options),
    revoke: jest.fn(async () => true)
  };
  const accountSettingsService = { listVerifiedContacts: jest.fn(async () => []) };
  const requireCsrf = async (req, _res, next) => {
    const origin = req.get('origin');
    const expectedOrigin = `${req.protocol}://${req.get('host')}`;
    if (!req.auth || origin !== expectedOrigin || !await sessionService.verifyCsrf(req.auth, req.get('x-csrf-token'))) {
      throw new AppError(403, 'CSRF_REJECTED', 'Request verification failed');
    }
    next();
  };
  const config = loadConfig({ NODE_ENV: 'test', MONGO_URI: 'mongodb://127.0.0.1:27017', MONGO_DB: 'synthetic_test' });
  const server = createApp({ config, connection: { readyState: 0 }, lifecycle: { draining: false }, moduleFactories: [() => authModule({
    otpService, sessionService, accountSettingsService,
    requireAuthenticated: requireSession(sessionService), requireCsrf, secureCookies: false, smsRegistrationEnabled
  })] });
  return { server, otpService, sessionService, accountSettingsService };
}

describe('auth route module HTTP contract', () => {
  test.each(['/otp-challenges', '/otp-verifications', '/sessions'])('invalid %s uses the error envelope, not a success DTO', async path => {
    const { server, otpService } = appFixture();
    const response = await request(server).post('/api/v1' + path).send({ unknown: true }).expect(422);
    expect(response.body.error).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(response.body.data).toBeUndefined();
    expect(response.body.meta.correlationId).toBe(response.headers['x-request-id']);
    expect(otpService.begin).not.toHaveBeenCalled();
    expect(otpService.verify).not.toHaveBeenCalled();
  });
  test('rejects PHONE registration when SMS is unavailable before starting a challenge', async () => {
    const { server, otpService } = appFixture();
    const registration = { channel: 'PHONE', contact: '+84912345678', purpose: 'REGISTER' };
    const response = await request(server).post('/api/v1/otp-challenges').send(registration).expect(503);
    expect(response.body.error.code).toBe('SMS_UNAVAILABLE');
    expect(response.body.data).toBeUndefined();
    expect(otpService.begin).not.toHaveBeenCalled();

    const email = { ...registration, channel: 'EMAIL', contact: 'person@example.test' };
    await request(server).post('/api/v1/otp-challenges').send(email).expect(202);
    expect(otpService.begin).toHaveBeenCalledWith(email);
  });
  test('forwards enabled SMS registration to OTP handling and validates the remember-device flag', async () => {
    const { server, otpService } = appFixture({ smsRegistrationEnabled: true });
    const registration = { channel: 'PHONE', contact: '+84912345678', purpose: 'REGISTER' };
    await request(server).post('/api/v1/otp-challenges').send(registration).expect(202);
    expect(otpService.begin).toHaveBeenCalledWith(registration);
    const body = { challengeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN', code: '123456' };
    await request(server).post('/api/v1/sessions').send({ ...body, rememberDevice: 'true' }).expect(422);
    await request(server).post('/api/v1/sessions').send({ ...body, rememberDevice: null }).expect(422);
    expect(otpService.verify).not.toHaveBeenCalled();
    await request(server).post('/api/v1/sessions').send({ ...body, rememberDevice: true }).expect(200);
    expect(otpService.verify).toHaveBeenCalledWith({ ...body, rememberDevice: true });
  });
  test.each(['EMAIL', 'PHONE'])('allows %s login challenge and creates an HttpOnly session', async channel => {
    const { server, otpService } = appFixture();
    const contact = channel === 'EMAIL' ? 'person@example.test' : '+84912345678';
    const challenge = await request(server).post('/api/v1/otp-challenges')
      .send({ channel, contact, purpose: 'LOGIN' }).expect(202);
    expect(otpService.begin).toHaveBeenCalledWith({ channel, contact, purpose: 'LOGIN' });
    const verification = { challengeId: challenge.body.data.challengeId, channel, contact, purpose: 'LOGIN', code: '123456' };
    const response = await request(server).post('/api/v1/sessions').send(verification).expect(200);
    expect(otpService.verify).toHaveBeenCalledWith({ ...verification, rememberDevice: false });
    expect(response.headers['set-cookie'][0]).toMatch(/HttpOnly/i);
    expect(response.body.data.authenticated).toBe(true);
  });
  test('returns the authenticated user and masked verified contacts from GET /me', async () => {
    const { server, accountSettingsService } = appFixture({ authenticated: true });
    accountSettingsService.listVerifiedContacts.mockResolvedValue([{
      id: '64f000000000000000000001', channel: 'EMAIL', value: 'p*****@example.test',
      state: 'VERIFIED', verifiedAt: '2026-10-14T00:00:00.000Z'
    }]);
    const response = await request(server).get('/api/v1/me').expect(200);
    expect(response.body.data.user).toEqual({
      id: auth.userId, displayName: 'Synthetic Customer', roles: ['CUSTOMER']
    });
    expect(response.body.data.contacts).toEqual([expect.objectContaining({
      channel: 'EMAIL', value: 'p*****@example.test', state: 'VERIFIED'
    })]);
    expect(accountSettingsService.listVerifiedContacts).toHaveBeenCalledWith(auth);
    expect(JSON.stringify(response.body)).not.toMatch(/person@example\.test|canonicalCiphertext|lookupKey|ownerId/);
  });

  test('returns generic OTP challenge metadata and rejects unknown fields', async () => {
    const { server, otpService } = appFixture();
    await request(server).post('/api/v1/otp-challenges').send({ channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN', userId: 'forbidden' })
      .expect(422);
    const response = await request(server).post('/api/v1/otp-challenges')
      .send({ channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN' }).expect(202);
    expect(response.body.data).toMatchObject({ expiresInSeconds: 300, resendAfterSeconds: 60 });
    expect(JSON.stringify(response.body)).not.toContain('person@example.test');
    expect(otpService.begin).toHaveBeenCalledTimes(1);
  });

  test('creates an HttpOnly session cookie without returning the bearer secret', async () => {
    const { server } = appFixture();
    const response = await request(server).post('/api/v1/sessions').send({
      challengeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', channel: 'EMAIL',
      contact: 'person@example.test', purpose: 'LOGIN', code: '123456'
    }).expect(200);
    expect(response.headers['set-cookie'][0]).toMatch(/pwc_session=opaque-session-secret-never-return-this/);
    expect(response.headers['set-cookie'][0]).toMatch(/HttpOnly/i);
    expect(response.body.data).toMatchObject({ authenticated: true, csrfToken: 'a'.repeat(43) });
    expect(JSON.stringify(response.body)).not.toContain('opaque-session-secret-never-return-this');
  });

  test('registration requires only the allowlisted fields and atomically returns Customer session metadata', async () => {
    const { server, otpService } = appFixture();
    const base = { challengeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', channel: 'EMAIL',
      contact: 'person@example.test', purpose: 'REGISTER', code: '123456',
      policyVersions: { terms: 'terms-v1', privacy: 'privacy-v1' },
      birthDate: '1995-09-05', gender: 'FEMALE', secondaryContact: { channel: 'PHONE', contact: '0912345678' } };
    await request(server).post('/api/v1/otp-verifications').send(base).expect(422);
    await request(server).post('/api/v1/otp-verifications')
      .send({ ...base, familyAndMiddleName: 'Nguyễn Văn', givenName: 'An', password: 'forbidden' }).expect(422);
    expect(otpService.verify).not.toHaveBeenCalled();

    const response = await request(server).post('/api/v1/otp-verifications')
      .send({ ...base, familyAndMiddleName: '  Nguyễn   Văn ', givenName: 'An', displayName: 'Nguyễn Văn An' }).expect(200);
    const expected = { ...base, familyAndMiddleName: 'Nguyễn Văn', givenName: 'An', displayName: 'Nguyễn Văn An',
      secondaryContact: { channel: 'PHONE', contact: '+84912345678' } };
    expect(otpService.verify).toHaveBeenCalledWith(expected);
    expect(response.body.data).toMatchObject({ verified: true, authenticated: true,
      user: { id: auth.userId, displayName: 'Nguyễn Văn An', roles: ['CUSTOMER'] }, csrfToken: 'a'.repeat(43) });
    expect(response.headers['set-cookie'][0]).toMatch(/HttpOnly/i);
    expect(JSON.stringify(response.body)).not.toContain('opaque-session-secret-never-return-this');
    expect(JSON.stringify(response.body)).not.toMatch(/password|person@example\.test|123456/i);

    otpService.verify.mockClear();
    await request(server).post('/api/v1/otp-verifications')
      .send({ ...base, familyAndMiddleName: 'Nguyễn Văn', givenName: 'An', displayName: 'Người Khác' }).expect(422);
    await request(server).post('/api/v1/otp-verifications')
      .send({ ...base, familyAndMiddleName: 'Nguyễn Văn', givenName: 'An' }).expect(200);
    expect(otpService.verify).toHaveBeenCalledWith(expected);
  });

  test('registration reports every wrong field with its own code before any OTP work', async () => {
    const { server, otpService } = appFixture();
    const response = await request(server).post('/api/v1/otp-verifications').send({
      challengeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', channel: 'EMAIL', contact: 'not-an-email', purpose: 'REGISTER',
      code: '12', familyAndMiddleName: '', givenName: 'An2', birthDate: '2999-01-01', gender: 'X',
      secondaryContact: { channel: 'PHONE', contact: '12345' }
    }).expect(422);
    expect(response.body.error).toMatchObject({ code: 'VALIDATION_FAILED', fieldErrors: {
      familyAndMiddleName: 'MSG01', givenName: 'MSG12', birthDate: 'BIRTH_DATE_FUTURE', gender: 'GENDER_INVALID',
      email: 'MSG02', phone: 'MSG03', code: 'OTP_FORMAT', agreement: 'MSG01'
    } });
    expect(otpService.verify).not.toHaveBeenCalled();

    const challenge = await request(server).post('/api/v1/otp-challenges').send({
      channel: 'EMAIL', contact: '', purpose: 'REGISTER', secondaryContact: { channel: 'PHONE', contact: '+12025550123' }
    }).expect(422);
    expect(challenge.body.error.fieldErrors).toEqual({ email: 'MSG01', phone: 'MSG03' });
    expect(otpService.begin).not.toHaveBeenCalled();
  });

  test('protects contact changes and logout with same-origin CSRF checks', async () => {
    const { server, otpService, sessionService } = appFixture({ authenticated: true });
    const cookie = 'pwc_session=opaque-session-cookie-value';
    const headers = { Host: '127.0.0.1', Origin: 'http://127.0.0.1', Cookie: cookie, 'X-CSRF-Token': 'valid-csrf' };
    await request(server).post('/api/v1/me/contact-changes').set(headers).send({ channel: 'PHONE', contact: '+84912345678' }).expect(202);
    expect(otpService.begin).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'CONTACT_CHANGE', actor: auth }));
    await request(server).delete('/api/v1/sessions/current').set({ ...headers, 'X-CSRF-Token': 'invalid' }).expect(403);
    await request(server).delete('/api/v1/sessions/current').set(headers).expect(204);
    expect(sessionService.revoke).toHaveBeenCalledTimes(1);
  });
});

test('valid OTP for an unregistered contact returns registration guidance without a session cookie', async () => {
 const {server,otpService}=appFixture();
 otpService.verify.mockResolvedValue({status:'VERIFIED',authenticated:false,reason:'REGISTRATION_REQUIRED'});
 const response=await request(server).post('/api/v1/sessions').send({challengeId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',channel:'EMAIL',contact:'new@example.test',purpose:'LOGIN',code:'123456'}).expect(200);
 expect(response.body.data).toEqual({authenticated:false,reason:'REGISTRATION_REQUIRED'});
 expect(response.headers['set-cookie']).toBeUndefined();
});
