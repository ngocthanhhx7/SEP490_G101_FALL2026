import { afterAll, beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import express from 'express';
import request from 'supertest';
import { connectDatabase } from '../../src/config/database.js';
import { identityModels } from '../../src/models/identity.model.js';
import { userModel } from '../../src/models/user.model.js';
import { userAdminAuditModel } from '../../src/models/user-admin-audit.model.js';
import { createUserAdminService } from '../../src/services/user-admin.service.js';
import { createContactCrypto } from '../../src/services/contact-crypto.service.js';
import { createCounterCustomerService } from '../../src/services/counter-booking/counter-customer.service.js';
import { createCustomerPhoneDirectory } from '../../src/services/product-sales/customer-phone-directory.service.js';
import { createContactDelivery } from '../../src/services/contact-delivery.service.js';
import { createEotpPhoneOtp } from '../../src/services/eotp-phone-otp.service.js';
import { createOtpService } from '../../src/services/otp-verification.service.js';
import { createSessionService, lockUserAndRevokeSessions } from '../../src/services/session.service.js';
import { createAccountSettingsService } from '../../src/services/account-settings.service.js';
import { authModule } from '../../src/routes/auth.routes.js';
import { errorHandler, requestId } from '../../src/middlewares/http.js';

const key = 'synthetic-auth-test-secret-at-least-32-bytes';
let replica, connection, User, models, contactCrypto, clockNow;

function fixture({ deliveryResult = { status: 'ACCEPTED', code: 'SYNTHETIC_ACCEPTED' }, logger = () => {}, verificationHandlers, phoneOtp } = {}) {
  const sent = [];
  const contactDelivery = { phoneOtp, send: jest.fn(async command => { sent.push(command); return deliveryResult; }) };
  const sessionService = createSessionService({ connection, User, models,
    tokenSecret: `${key}-token`, csrfSecret: `${key}-csrf`, clock: () => clockNow });
  const otpService = createOtpService({ connection, User, models, contactDelivery, sessionService, contactCrypto,
    otpSecret: `${key}-otp`, clock: () => clockNow, createCode: () => '004201', logger,
    ...(verificationHandlers ? { verificationHandlers } : {}) });
  return { otpService, sessionService, contactDelivery, sent };
}

async function createActiveUser({ channel = 'EMAIL', contact = 'person@example.test', role = 'CUSTOMER' } = {}) {
  const canonical = contactCrypto.lookup(channel, contact);
  const user = await User.create({ displayName: 'Synthetic User', roles: [role], state: 'ACTIVE', authEpoch: 0, version: 0, synthetic: false });
  await models.Contact.create({ userId: user._id, channel, canonicalCiphertext: contactCrypto.encrypt(canonical.canonicalValue),
    lookupKey: canonical.lookupKey, state: 'VERIFIED', verifiedAt: new Date(clockNow) });
  return { user, canonical };
}

async function counterFixture() {
  const { user } = await createActiveUser({ role: 'SALE_STAFF' });
  const actor = { userId: String(user._id), state: 'ACTIVE', roles: ['SALE_STAFF'] };
  const service = createCounterCustomerService({ connection, User, Contact: models.Contact, contactCrypto,
    contacts: createCustomerPhoneDirectory({ connection, contactCrypto }) });
  return { actor, service };
}

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1, storageEngine: 'wiredTiger' } });
  connection = await connectDatabase({ mongoUri: replica.getUri(), database: 'pwc_auth_test', connectTimeoutMs: 3000 });
  User = userModel(connection);
  models = identityModels(connection);
  await Promise.all(Object.values(models).map(model => model.syncIndexes()));
  contactCrypto = createContactCrypto({ lookupSecret: `${key}-lookup`, encryptionKey: '0123456789abcdef0123456789abcdef' });
}, 600000);

beforeEach(async () => {
  clockNow = Date.now() + 24 * 60 * 60 * 1000;
  await Promise.all(Object.values(models).map(model => model.deleteMany({})));
  await connection.collection('account_contact_audit_events').deleteMany({});
  await User.deleteMany({});
});

afterAll(async () => { await connection?.close(); await replica?.stop(); }, 30000);


describe('eOTP phone challenges using an isolated MongoDB replica set', () => {
  const contact = '+84901888484';
  const command = { channel: 'PHONE', contact, purpose: 'LOGIN' };
  const requestId = 'b1'.repeat(16);

  function provider({ sendStatus = 'sent', onVerify } = {}) {
    let verified = false;
    const fetchImpl = jest.fn(async (url, options) => {
      const body = JSON.parse(options.body);
      if (url.endsWith('/otp/send')) {
        expect(body).toEqual({ phone: contact, channel: 'sms', sandbox: true });
        return globalThis.Response.json({ ok: true, sandbox: true, cost: 0, status: sendStatus,
          phone_e164: contact, request_id: requestId, sandbox_code: '456789', expires_in: 120 });
      }
      expect(url).toBe('https://eotp.com.vn/api/v1/otp/verify');
      expect(body).toMatchObject({ request_id: requestId, phone: contact });
      if (onVerify) await onVerify();
      if (verified) return globalThis.Response.json({ ok: false, error: 'expired' }, { status: 410 });
      if (body.code !== '456789') return globalThis.Response.json({ ok: false, error: 'wrong_code' }, { status: 400 });
      verified = true;
      return globalThis.Response.json({ ok: true, verified: true });
    });
    const phoneOtp = createEotpPhoneOtp({ fetchImpl, env: {
      EOTP_ENABLED: 'true', EOTP_SANDBOX: 'true', EASYOTP_API_KEY: 'eo_live_' + '1'.repeat(16),
      EASYOTP_API_SECRET: 'eo_sec_' + '2'.repeat(32)
    } });
    return { phoneOtp, fetchImpl };
  }

  test('binds the hidden request ID to the phone challenge and issues one session under concurrent verification', async () => {
    await createActiveUser(command);
    const { phoneOtp, fetchImpl } = provider();
    const { otpService, contactDelivery } = fixture({ phoneOtp });
    const challenge = await otpService.begin(command);
    expect(challenge).toEqual({ status: 'PENDING', challengeId: expect.any(String),
      expiresInSeconds: 120, resendAfterSeconds: 60, maskedContact: expect.any(String) });
    expect(contactDelivery.send).not.toHaveBeenCalled();
    const stored = await models.OtpChallenge.findOne({ challengeId: challenge.challengeId })
      .select('+eotpRequestId').lean();
    expect(stored.eotpRequestId).toBe(requestId);
    await expect(otpService.verify({ ...command, ...challenge, contact: '+84912345678', code: '456789' }))
      .rejects.toMatchObject({ code: 'OTP_INVALID_OR_EXPIRED' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await expect(otpService.verify({ ...command, ...challenge, code: '000000' }))
      .rejects.toMatchObject({ code: 'OTP_INCORRECT' });
    const attempts = await Promise.allSettled(Array.from({ length: 2 }, () =>
      otpService.verify({ ...command, ...challenge, code: '456789' })));
    expect(attempts.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(await models.AuthSession.countDocuments()).toBe(1);
    await expect(otpService.verify({ ...command, ...challenge, code: '456789' }))
      .rejects.toMatchObject({ code: 'OTP_ALREADY_USED' });
  });

  test('rechecks challenge after a resend during the provider call', async () => {
    await createActiveUser(command);
    let release, started;
    const pending = new Promise(resolve => { release = resolve; });
    const verifying = new Promise(resolve => { started = resolve; });
    const { phoneOtp } = provider({ onVerify: () => { started(); return pending; } });
    const { otpService } = fixture({ phoneOtp });
    const first = await otpService.begin(command);
    const result = otpService.verify({ ...command, ...first, code: '456789' }).catch(error => error);
    await verifying;
    clockNow += 61000;
    try { await otpService.begin(command); } finally { release(); }
    await expect(result).resolves.toMatchObject({ code: 'OTP_REPLACED' });
    expect(await models.AuthSession.countDocuments()).toBe(0);
  });





  test('keeps an email tracking code usable when SMTP delivery is uncertain', async () => {
    const tracking = { channel: 'EMAIL', contact: 'applicant@example.test', purpose: 'APPLICATION_STATUS',
      applicationId: 'c'.repeat(24) };
    const uncertain = fixture({ deliveryResult: { status: 'FAILED', code: 'TIMEOUT', uncertain: true } });
    const challenge = await uncertain.otpService.begin(tracking);
    await expect(uncertain.otpService.verify({ ...tracking, ...challenge, code: '004201' }))
      .resolves.toMatchObject({ verified: true });
    const rejected = fixture({ deliveryResult: { status: 'FAILED', code: 'INVALID_ADDRESS', uncertain: false } });
    const other = { ...tracking, applicationId: 'd'.repeat(24) };
    const otherChallenge = await rejected.otpService.begin(other);
    await expect(rejected.otpService.verify({ ...other, ...otherChallenge, code: '004201' }))
      .rejects.toMatchObject({ code: 'OTP_INCORRECT' });
  });

  test('verifies a tracking challenge through eOTP while retaining the public lifetime', async () => {
    const { phoneOtp, fetchImpl } = provider();
    const { otpService, sent } = fixture({ phoneOtp });
    const tracking = { channel: 'PHONE', contact, purpose: 'APPLICATION_STATUS', applicationId: 'a'.repeat(24) };
    const challenge = await otpService.begin(tracking);
    expect(challenge).toMatchObject({ expiresInSeconds: 300, resendAfterSeconds: 60 });
    expect(sent).toHaveLength(0);
    await expect(otpService.verify({ ...tracking, ...challenge, code: '456789' }))
      .resolves.toMatchObject({ verified: true, applicationId: tracking.applicationId });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  test.each(['expired', 'unavailable', 'failed send', 'provider lock'])(
    'keeps the local tracking attempt budget for %s and synthetic unknown applications', async upstream => {
      const phoneOtp = {
        send: jest.fn(async () => upstream === 'failed send' ? { status: 'FAILED' }
          : { status: 'ACCEPTED', requestId, expiresInSeconds: 60 }),
        verify: jest.fn(async () => ({ expired: 'EXPIRED', unavailable: 'UNAVAILABLE', 'provider lock': 'LOCKED' })[upstream]),
      };
      const { otpService } = fixture({ phoneOtp });
      const purpose = 'APPLICATION_STATUS';
      const real = { channel: 'PHONE', contact, purpose, applicationId: 'a'.repeat(24) };
      const unknown = { channel: 'EMAIL', contact: 'unknown@tracking.invalid', purpose, applicationId: 'b'.repeat(24) };
      const realChallenge = await otpService.begin(real);
      const unknownChallenge = await otpService.begin(unknown);
      expect(realChallenge).toMatchObject({ expiresInSeconds: unknownChallenge.expiresInSeconds, resendAfterSeconds: 60 });
      clockNow += 61000;
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        for (const [scope, challenge] of [[real, realChallenge], [unknown, unknownChallenge]]) {
          await expect(otpService.verify({ ...scope, ...challenge, code: '999999' }))
            .rejects.toMatchObject({ code: attempt === 5 ? 'OTP_RATE_LIMITED' : 'OTP_INCORRECT' });
        }
      }
    }
  );

  test('keeps legacy challenges verifiable and rejects failed upstream issuance without falling back', async () => {
    await createActiveUser(command);
    const previous = await fixture().otpService.begin(command);
    const { phoneOtp, fetchImpl } = provider({ sendStatus: 'failed' });
    const { otpService, contactDelivery } = fixture({ phoneOtp });
    await expect(otpService.verify({ ...command, ...previous, code: '004201' }))
      .resolves.toMatchObject({ authenticated: true });
    expect(fetchImpl).not.toHaveBeenCalled();
    clockNow += 61000;
    await expect(otpService.begin(command)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    expect(contactDelivery.send).not.toHaveBeenCalled();
    expect(await models.OtpChallenge.countDocuments({ invalidationReason: 'DELIVERY_FAILED' })).toBe(1);
  });
});

describe('P06 OTP policy using an isolated MongoDB replica set', () => {
  test.each([
    ['EMAIL', 'Person@example.test', 'p*****@example.test'],
    ['PHONE', '+84912345678', '+•••••••5678']
  ])('%s login challenge masks the registered destination and resend response (%s)', async (channel, contact, maskedContact) => {
    const { otpService, sessionService } = fixture();
    const passThrough = (_req, _res, next) => next();
    const runtime = authModule({
      otpService, sessionService,
      accountSettingsService: createAccountSettingsService({ models, contactCrypto }),
      requireAuthenticated: passThrough, requireCsrf: passThrough
    });
    const app = express();
    app.use(express.json(), requestId);
    app.use(runtime.mount, runtime.router);
    app.use(errorHandler(() => {}));
    const begin = async () => {
      const response = await request(app).post('/api/v1/otp-challenges')
        .send({ channel, contact, purpose: 'LOGIN' }).expect(202);
      expect(response.body.data).toEqual({
        challengeId: expect.stringMatching(/^[a-f0-9-]{36}$/i),
        expiresInSeconds: 300, resendAfterSeconds: 60, maskedContact
      });
      expect(JSON.stringify(response.body)).not.toContain(contact);
      return response.body.data;
    };

    await createActiveUser({ channel, contact });
    const first = await begin();
    clockNow += 61000;
    const resent = await begin();
    expect(resent).toEqual({ ...first, challengeId: expect.any(String) });
  });

  test.each(['EMAIL', 'PHONE'])('register rejects an existing %s contact before reserving or delivering OTP', async (channel) => {
    const contact = channel === 'EMAIL' ? 'person@example.test' : '+84912345678';
    await createActiveUser({ channel, contact });
    const { otpService, contactDelivery } = fixture();

    await expect(otpService.begin({ channel, contact, purpose: 'REGISTER' }))
      .rejects.toMatchObject({ status: 409, code: 'CONTACT_ALREADY_LINKED' });
    expect(contactDelivery.send).not.toHaveBeenCalled();
    expect(await models.OtpChallenge.countDocuments()).toBe(0);
    expect(await models.OtpThrottle.countDocuments()).toBe(0);
  });

  test.each(['CUSTOMER', 'STAFF', 'SALE_STAFF', 'ADMIN'])('IT-FE01-UC02-08/-09/-10: locked %s is rejected with ACCOUNT_LOCKED before sending any OTP', async role => {
    const { user } = await createActiveUser({ role });
    await User.updateOne({ _id: user._id }, { $set: { state: 'LOCKED' } });
    const { otpService, contactDelivery } = fixture();
    await expect(otpService.begin({ channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN' }))
      .rejects.toMatchObject({ code: 'ACCOUNT_LOCKED', status: 403 });
    expect(contactDelivery.send).not.toHaveBeenCalled();
    expect(await models.OtpChallenge.countDocuments({})).toBe(0);
    expect(await models.OtpThrottle.countDocuments({})).toBe(0);
    expect(await models.AuthSession.countDocuments({})).toBe(0);
  });

  test('account locked after OTP was issued is still rejected with ACCOUNT_LOCKED on verify without issuing a session', async () => {
    const { user } = await createActiveUser({ role: 'CUSTOMER' });
    const { otpService } = fixture();
    const challenge = await otpService.begin({ channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN' });
    await User.updateOne({ _id: user._id }, { $set: { state: 'LOCKED' } });
    const verification = { ...challenge, channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN' };
    await expect(otpService.verify({ ...verification, code: '004201' })).rejects.toMatchObject({ code: 'ACCOUNT_LOCKED', status: 403 });
    expect(await models.AuthSession.countDocuments({})).toBe(0);
    await expect(otpService.verify({ ...verification, code: '004201' })).rejects.toMatchObject({ code: 'OTP_ALREADY_USED' });
  });

  test('GBR-04: suspended PET_SITTER can still request login OTP and sign in normally', async () => {
    const { user } = await createActiveUser({ role: 'PET_SITTER', contact: 'suspended-sitter@example.test' });
    await connection.collection('sitterstatuses').insertOne({ userId: user._id, status: 'SUSPENDED', updatedAt: new Date(clockNow) });
    const { otpService, sent } = fixture();
    const challenge = await otpService.begin({ channel: 'EMAIL', contact: 'suspended-sitter@example.test', purpose: 'LOGIN' });
    expect(sent).toHaveLength(1);
    const verified = await otpService.verify({ ...challenge, channel: 'EMAIL', contact: 'suspended-sitter@example.test', purpose: 'LOGIN', code: '004201' });
    expect(verified).toMatchObject({ status: 'VERIFIED', authenticated: true, session: { user: { roles: ['PET_SITTER'] } } });
  });
  test.each([['EMAIL', 'person@example.test'], ['PHONE', '+84912345678']])('%s login persists a session and logout revokes it', async (channel, contact) => {
    const { user } = await createActiveUser({ channel, contact });
    const { otpService, sessionService, sent } = fixture();
    const challenge = await otpService.begin({ channel, contact, purpose: 'LOGIN' });
    expect(sent[0]).toMatchObject({ channel, purpose: 'LOGIN', code: '004201' });
    await expect(otpService.verify({ ...challenge, channel, contact, purpose: 'LOGIN', code: '999999' }))
      .rejects.toMatchObject({ code: 'OTP_INCORRECT' });
    const verified = await otpService.verify({ ...challenge, channel, contact, purpose: 'LOGIN', code: '004201', rememberDevice: true });
    const req = { headers: { cookie: `${sessionService.cookieName}=${verified.session.token}` } };
    await expect(sessionService.authenticate(req)).resolves.toMatchObject({ userId: user._id.toString(), roles: ['CUSTOMER'] });
    await expect(otpService.verify({ ...challenge, channel, contact, purpose: 'LOGIN', code: '004201' }))
      .rejects.toMatchObject({ code: 'OTP_ALREADY_USED' });
    await sessionService.revoke(req);
    await expect(sessionService.authenticate(req)).resolves.toBeNull();
  });
  test('counter-created Customer owns the same account on first phone OTP login, converting UNVERIFIED contact exactly once', async () => {
    const channel = 'PHONE', contact = '+84912345678';
    const identity = contactCrypto.lookup(channel, contact);
    const { actor, service } = await counterFixture();
    const { customer } = await service.createCustomer(actor, { displayName: ' Counter  Customer ', phone: '0912345678' });
    const user = await User.findById(customer.id).lean();
    expect(user).toMatchObject({ displayName: 'Counter Customer', roles: ['CUSTOMER'], state: 'ACTIVE',
      createdChannel: 'COUNTER', synthetic: false });
    expect(String(user.createdBy)).toBe(actor.userId);
    const pending = await models.Contact.findOne({ userId: user._id, channel }).select('+lookupKey +canonicalCiphertext').lean();
    expect(pending).toMatchObject({ state: 'UNVERIFIED', lookupKey: identity.lookupKey });
    expect(pending.verifiedAt).toBeUndefined();
    expect(pending.canonicalCiphertext).not.toBe(contact);
    expect(contactCrypto.decrypt(pending.canonicalCiphertext)).toBe(contact);
    await expect(service.lookup(actor, { phone: contact })).resolves.toEqual({
      customer: { ...customer, displayName: 'C****** Customer' }
    });
    const { otpService, sessionService } = fixture();
    const challenge = await otpService.begin({ channel, contact, purpose: 'LOGIN' });
    await expect(otpService.verify({ ...challenge, channel, contact, purpose: 'LOGIN', code: '999999' }))
      .rejects.toMatchObject({ code: 'OTP_INCORRECT' });
    expect((await models.Contact.findById(pending._id)).state).toBe('UNVERIFIED');
    expect(await models.AuthSession.countDocuments({})).toBe(0);
    const issued = await otpService.verify({ ...challenge, channel, contact, purpose: 'LOGIN', code: '004201' });
    expect(issued).toMatchObject({ authenticated: true, session: { user: { id: String(user._id) } } });
    expect(await models.Contact.countDocuments({ userId: user._id, channel, state: 'VERIFIED' })).toBe(1);
    expect(await models.Contact.countDocuments({ userId: user._id, state: 'UNVERIFIED' })).toBe(0);
    const verified = await models.Contact.findById(pending._id).lean();
    expect(verified.state).toBe('VERIFIED');
    expect(verified.verifiedAt).toEqual(new Date(clockNow));
    expect(await User.countDocuments({ roles: 'CUSTOMER' })).toBe(1);
    const req = { headers: { cookie: sessionService.cookieName + '=' + issued.session.token } };
    await expect(sessionService.authenticate(req)).resolves.toMatchObject({ userId: String(user._id) });
    await expect(otpService.verify({ ...challenge, channel, contact, purpose: 'LOGIN', code: '004201' }))
      .rejects.toMatchObject({ code: 'OTP_ALREADY_USED' });
  });
  test.each(['CUSTOMER', 'PET_SITTER', 'STAFF', 'SALE_STAFF', 'ADMIN'])(
    'counter creation rejects a phone already verified by a %s account', async role => {
      const { actor, service } = await counterFixture();
      const { user } = await createActiveUser({ channel: 'PHONE', contact: '+84912345678', role });
      await expect(service.createCustomer(actor, { displayName: 'Another Customer', phone: '0912345678' }))
        .rejects.toMatchObject({ status: 409, code: 'CONTACT_ALREADY_LINKED' });
      expect(await User.countDocuments()).toBe(2);
      expect(await models.Contact.countDocuments({ channel: 'PHONE' })).toBe(1);
      expect(String((await models.Contact.findOne({ channel: 'PHONE' })).userId)).toBe(String(user._id));
    });
  test('concurrent counter creation with equivalent phone formats leaves one customer and one pending identity', async () => {
    const { actor, service } = await counterFixture();
    const results = await Promise.allSettled(['0912345678', '+84912345678'].map(phone =>
      service.createCustomer(actor, { displayName: 'Counter Customer', phone })));
    const winners = results.filter(result => result.status === 'fulfilled');
    expect(winners).toHaveLength(1);
    expect(results.find(result => result.status === 'rejected').reason)
      .toMatchObject({ status: 409, code: 'CONTACT_ALREADY_LINKED' });
    const { customer } = winners[0].value;
    expect(await User.countDocuments({ roles: 'CUSTOMER' })).toBe(1);
    expect(await models.Contact.countDocuments({ channel: 'PHONE' })).toBe(1);
    const pending = await models.Contact.findOne({ channel: 'PHONE' }).select('+lookupKey +canonicalCiphertext').lean();
    expect(String(pending.userId)).toBe(customer.id);
    const { user: other } = await createActiveUser({ contact: 'other@example.test' });
    await expect(models.Contact.create({ userId: other._id, channel: 'PHONE', lookupKey: pending.lookupKey,
      canonicalCiphertext: pending.canonicalCiphertext, state: 'VERIFIED', verifiedAt: new Date(clockNow) }))
      .rejects.toMatchObject({ code: 11000 });
    expect(await models.Contact.countDocuments({ channel: 'PHONE' })).toBe(1);
    await expect(service.lookup(actor, { phone: '0912345678' })).resolves.toEqual({
      customer: { ...customer, displayName: 'C****** Customer' }
    });
  });
  test('stores only digests, sends six digits, and expires at five minutes', async () => {
    await createActiveUser();
    const { otpService, sent } = fixture();
    const started = await otpService.begin({ channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN' });
    expect(started).toMatchObject({ status: 'PENDING', expiresInSeconds: 300, resendAfterSeconds: 60 });
    expect(sent[0]).toMatchObject({ code: '004201', purpose: 'LOGIN', channel: 'EMAIL' });
    expect(sent[0].expiresAt).toBe(new Date(clockNow + 300000).toISOString());
    const stored = await models.OtpChallenge.findOne({ challengeId: started.challengeId }).select('+codeDigest +contactLookup').lean();
    expect(stored.codeDigest).not.toBe('004201');
    expect(JSON.stringify(stored)).not.toContain('004201');
    expect(JSON.stringify(stored)).not.toContain('person@example.test');

    clockNow += 300000;
    await expect(otpService.verify({ ...started, channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN', code: '004201' }))
      .rejects.toMatchObject({ status: 400, code: 'OTP_EXPIRED' });
  });

  test('enforces resend cooldown and invalidates the previous challenge', async () => {
    await createActiveUser();
    const { otpService } = fixture();
    const first = await otpService.begin({ channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN' });
    await expect(otpService.begin({ channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN' }))
      .rejects.toMatchObject({
        status: 429,
        code: 'OTP_RATE_LIMITED',
        details: {
          reason: 'RESEND_COOLDOWN',
          retryAfterSeconds: 60,
          retryAfterAt: new Date(clockNow + 60000).toISOString()
        }
      });
    clockNow += 60000;
    const second = await otpService.begin({ channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN' });
    await expect(otpService.verify({ ...first, channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN', code: '004201' }))
      .rejects.toMatchObject({ code: 'OTP_REPLACED' });
    await expect(otpService.verify({ ...second, channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN', code: '004201' }))
      .resolves.toMatchObject({ status: 'VERIFIED', authenticated: true });
  });

  test('limits a contact to five sent codes per rolling hour', async () => {
    const { otpService } = fixture();
    const firstSentAt = clockNow;
    const first = await otpService.begin({ channel: 'PHONE', contact: '+84912345678', purpose: 'REGISTER' });
    for (let index = 0; index < 4; index += 1) {
      clockNow += 60000;
      await otpService.begin({ channel: 'PHONE', contact: '+84912345678', purpose: 'REGISTER' });
    }
    clockNow += 60000;
    await expect(otpService.begin({ channel: 'PHONE', contact: '+84912345678', purpose: 'REGISTER' }))
      .rejects.toMatchObject({
        status: 429,
        code: 'OTP_RATE_LIMITED',
        details: {
          reason: 'HOURLY_LIMIT',
          retryAfterSeconds: 3300,
          retryAfterAt: new Date(firstSentAt + 60 * 60 * 1000).toISOString()
        }
      });
    expect(first.challengeId).toBeTruthy();
  });

  test('serializes concurrent first sends for the same contact', async () => {
    const { otpService } = fixture();
    const attempts = await Promise.allSettled([
      otpService.begin({ channel: 'PHONE', contact: '+84912345678', purpose: 'REGISTER' }),
      otpService.begin({ channel: 'PHONE', contact: '+84912345678', purpose: 'REGISTER' })
    ]);
    expect(attempts.filter(attempt => attempt.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter(attempt => attempt.status === 'rejected')).toHaveLength(1);
    expect(attempts.find(attempt => attempt.status === 'rejected').reason).toMatchObject({ status: 429, code: 'OTP_RATE_LIMITED' });
    expect(await models.OtpChallenge.countDocuments({ usedAt: null })).toBe(1);
  });

  test('locks a contact after five wrong codes and recovers after fifteen minutes', async () => {
    await createActiveUser();
    const { otpService } = fixture();
    const challenge = await otpService.begin({ channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN' });
    for (let index = 0; index < 4; index += 1) {
      await expect(otpService.verify({ ...challenge, channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN', code: '999999' }))
        .rejects.toMatchObject({
          status: 400,
          code: 'OTP_INCORRECT',
          details: { remainingAttempts: 4 - index }
        });
    }
    const lockedUntilIso = new Date(clockNow + 15 * 60 * 1000).toISOString();
    await expect(otpService.verify({ ...challenge, channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN', code: '999999' }))
      .rejects.toMatchObject({
        status: 429,
        code: 'OTP_RATE_LIMITED',
        details: { reason: 'TOO_MANY_WRONG_CODES', retryAfterSeconds: 900, retryAfterAt: lockedUntilIso }
      });
    const throttle = await models.OtpThrottle.findOne({}).lean();
    expect(throttle.failedCount).toBe(5);
    expect(throttle.lockedUntil.getTime()).toBe(clockNow + 15 * 60 * 1000);
    await expect(otpService.verify({ ...challenge, channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN', code: '004201' }))
      .rejects.toMatchObject({
        status: 429,
        code: 'OTP_RATE_LIMITED',
        details: { reason: 'TOO_MANY_WRONG_CODES', retryAfterSeconds: 900, retryAfterAt: lockedUntilIso }
      });
    await expect(otpService.begin({ channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN' }))
      .rejects.toMatchObject({
        status: 429,
        code: 'OTP_RATE_LIMITED',
        details: { reason: 'TOO_MANY_WRONG_CODES', retryAfterSeconds: 900, retryAfterAt: lockedUntilIso }
      });
    clockNow += 15 * 60 * 1000;
    const recovered = await otpService.begin({ channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN' });
    await expect(otpService.verify({ ...recovered, channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN', code: '004201' }))
      .resolves.toMatchObject({ authenticated: true });
  });

  test('binds challenges to purpose and initiating contact-change session, and prevents replay', async () => {
    const { user } = await createActiveUser();
    const { otpService, sessionService } = fixture();
    const issued = await connection.transaction(session => sessionService.issueInTransaction(user, session));
    const owner = { userId: user._id.toString(), sessionId: issued.sessionId };
    const challenge = await otpService.begin({ channel: 'PHONE', contact: '+84987654321', purpose: 'CONTACT_CHANGE', actor: owner });
    await expect(otpService.verify({ ...challenge, channel: 'PHONE', contact: '+84987654321', purpose: 'LOGIN', code: '004201', actor: owner }))
      .rejects.toMatchObject({ code: 'OTP_INVALID_OR_EXPIRED' });
    await expect(otpService.verify({ ...challenge, channel: 'PHONE', contact: '+84987654321', purpose: 'CONTACT_CHANGE', code: '004201', actor: { ...owner, sessionId: 'session-b' } }))
      .rejects.toMatchObject({ code: 'OTP_INVALID_OR_EXPIRED' });
    await expect(otpService.verify({ ...challenge, channel: 'PHONE', contact: '+84987654321', purpose: 'CONTACT_CHANGE', code: '004201', actor: owner }))
      .resolves.toMatchObject({ status: 'VERIFIED', authenticated: false });

    clockNow += 60000;
    const login = await otpService.begin({ channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN' });
    await otpService.verify({ ...login, channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN', code: '004201' });
    await expect(otpService.verify({ ...login, channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN', code: '004201' }))
      .rejects.toMatchObject({ code: 'OTP_ALREADY_USED' });
    expect(await models.AuthSession.countDocuments({})).toBe(2);
  });

  test('replaces a verified contact only after its new contact is verified', async () => {
    const { user } = await createActiveUser({ channel: 'PHONE', contact: '+84912345678' });
    const { otpService, sessionService } = fixture();
    const issued = await connection.transaction(session => sessionService.issueInTransaction(user, session));
    const actor = { userId: user._id.toString(), sessionId: issued.sessionId };
    const challenge = await otpService.begin({ channel: 'PHONE', contact: '+84987654321', purpose: 'CONTACT_CHANGE', actor });
    const oldContact = contactCrypto.lookup('PHONE', '+84912345678');
    expect(await models.Contact.countDocuments({ userId: user._id, channel: 'PHONE', state: 'VERIFIED' })).toBe(1);
    await expect(otpService.verify({ ...challenge, channel: 'PHONE', contact: '+84987654321', purpose: 'CONTACT_CHANGE', code: '999999', actor }))
      .rejects.toMatchObject({ status: 400, code: 'OTP_INCORRECT' });
    expect(await models.Contact.countDocuments({ userId: user._id, channel: 'PHONE', state: 'VERIFIED' })).toBe(1);
    await otpService.verify({ ...challenge, channel: 'PHONE', contact: '+84987654321', purpose: 'CONTACT_CHANGE', code: '004201', actor });
    const contacts = await models.Contact.find({ userId: user._id, channel: 'PHONE' }).select('+canonicalCiphertext +lookupKey').lean();
    expect(contacts.find(contact => contact.state === 'REPLACED').lookupKey).toBe(oldContact.lookupKey);
    const current = contacts.find(contact => contact.state === 'VERIFIED');
    expect(contactCrypto.decrypt(current.canonicalCiphertext)).toBe('+84987654321');
    const auditEvents = await connection.collection('account_contact_audit_events').find({}).toArray();
    expect(auditEvents).toHaveLength(1);
    expect(auditEvents[0]).toMatchObject({
      eventId: challenge.challengeId,
      logicalOperationId: challenge.challengeId,
      correlationId: challenge.challengeId,
      schemaVersion: 1,
      type: 'CONTACT_REPLACED',
      aggregateType: 'CONTACT',
      actorRef: { userId: user._id },
      payload: { channel: 'PHONE' }
    });
    expect(JSON.stringify(auditEvents[0])).not.toMatch(/\+84912345678|\+84987654321|004201|contactLookup|canonicalCiphertext/);
  });

  test('records an audit event when linking the second contact channel', async () => {
    const { user } = await createActiveUser({ channel: 'EMAIL', contact: 'person@example.test' });
    const { otpService, sessionService } = fixture();
    const issued = await connection.transaction(session => sessionService.issueInTransaction(user, session));
    const actor = { userId: user._id.toString(), sessionId: issued.sessionId };
    const challenge = await otpService.begin({ channel: 'PHONE', contact: '+84987654321', purpose: 'CONTACT_CHANGE', actor });

    await otpService.verify({ ...challenge, channel: 'PHONE', contact: '+84987654321', purpose: 'CONTACT_CHANGE', code: '004201', actor });

    expect(await models.Contact.countDocuments({ userId: user._id, state: 'VERIFIED' })).toBe(2);
    const event = await connection.collection('account_contact_audit_events').findOne({ eventId: challenge.challengeId });
    expect(event).toMatchObject({ type: 'CONTACT_LINKED', payload: { channel: 'PHONE' } });
  });

  test('links a contact only once when its OTP is verified concurrently', async () => {
    const { user } = await createActiveUser({ channel: 'EMAIL', contact: 'person@example.test' });
    const { otpService, sessionService } = fixture();
    const issued = await connection.transaction(session => sessionService.issueInTransaction(user, session));
    const actor = { userId: user._id.toString(), sessionId: issued.sessionId };
    const challenge = await otpService.begin({ channel: 'PHONE', contact: '+84987654321', purpose: 'CONTACT_CHANGE', actor });
    const verify = () => otpService.verify({ ...challenge, channel: 'PHONE', contact: '+84987654321', purpose: 'CONTACT_CHANGE', code: '004201', actor });

    const attempts = await Promise.allSettled([verify(), verify()]);

    expect(attempts.filter(attempt => attempt.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter(attempt => attempt.status === 'rejected')).toHaveLength(1);
    expect(await models.Contact.countDocuments({ userId: user._id, state: 'VERIFIED' })).toBe(2);
    expect(await connection.collection('account_contact_audit_events').countDocuments({})).toBe(1);
  });

  test('rejects another account contact without merging or replacing either account', async () => {
    const { user: firstUser } = await createActiveUser({ channel: 'EMAIL', contact: 'first@example.test' });
    const { otpService, sessionService, contactDelivery } = fixture();
    const issued = await connection.transaction(session => sessionService.issueInTransaction(firstUser, session));
    const actor = { userId: firstUser._id.toString(), sessionId: issued.sessionId };
    const challenge = await otpService.begin({ channel: 'PHONE', contact: '+84987654321', purpose: 'CONTACT_CHANGE', actor });
    const { user: secondUser } = await createActiveUser({ channel: 'PHONE', contact: '+84987654321' });
    await expect(otpService.begin({ channel: 'PHONE', contact: '+84987654321', purpose: 'CONTACT_CHANGE', actor }))
      .rejects.toMatchObject({ status: 409, code: 'CONTACT_UNAVAILABLE' });
    expect(contactDelivery.send).toHaveBeenCalledTimes(1);

    await expect(otpService.verify({ ...challenge, channel: 'PHONE', contact: '+84987654321', purpose: 'CONTACT_CHANGE', code: '004201', actor }))
      .rejects.toMatchObject({ status: 409, code: 'CONTACT_UNAVAILABLE' });

    expect(await models.Contact.countDocuments({ userId: firstUser._id, state: 'VERIFIED' })).toBe(1);
    expect(await models.Contact.countDocuments({ userId: secondUser._id, state: 'VERIFIED' })).toBe(1);
    expect(await User.countDocuments({})).toBe(2);
    expect(await connection.collection('account_contact_audit_events').countDocuments({})).toBe(0);
    expect(await models.OtpChallenge.countDocuments({ challengeId: challenge.challengeId, usedAt: { $ne: null } })).toBe(1);
  });

  describe('UC-04 contact change checks the new value before any code is sent (MSG04, MSG05, GBR-05, GBR-06)', () => {
    async function signedIn(options) {
      const created = await createActiveUser(options);
      const { sessionService, ...rest } = fixture();
      const issued = await connection.transaction(session => sessionService.issueInTransaction(created.user, session));
      return { ...created, ...rest, sessionService, actor: { userId: created.user._id.toString(), sessionId: issued.sessionId } };
    }
    const nothingSent = async ({ contactDelivery }) => {
      expect(contactDelivery.send).not.toHaveBeenCalled();
      expect(await models.OtpChallenge.countDocuments({})).toBe(0);
      expect(await models.OtpThrottle.countDocuments({})).toBe(0);
    };

    test.each([
      ['EMAIL', 'Person@Example.Test', 'person@example.test'],
      ['EMAIL', '  person@example.test  ', 'person@example.test'],
      ['PHONE', '+84912345678', '+84912345678']
    ])('%s %j equal to the current contact is refused with CONTACT_UNCHANGED and sends no code', async (channel, typed, current) => {
      const ctx = await signedIn({ channel, contact: current });
      await expect(ctx.otpService.begin({ channel, contact: typed, purpose: 'CONTACT_CHANGE', actor: ctx.actor }))
        .rejects.toMatchObject({ status: 409, code: 'CONTACT_UNCHANGED' });
      await nothingSent(ctx);
    });

    test.each([['EMAIL', 'taken@example.test'], ['PHONE', '+84987654321']])('%s of another account is refused with CONTACT_UNAVAILABLE and sends no code', async (channel, contact) => {
      await createActiveUser({ channel, contact });
      const ctx = await signedIn({ channel: 'EMAIL', contact: 'mine@example.test' });
      await expect(ctx.otpService.begin({ channel, contact, purpose: 'CONTACT_CHANGE', actor: ctx.actor }))
        .rejects.toMatchObject({ status: 409, code: 'CONTACT_UNAVAILABLE' });
      await nothingSent(ctx);
    });

    test('a blocked value does not count toward the hourly code limit, so a valid value is still sent afterwards', async () => {
      const ctx = await signedIn({ channel: 'EMAIL', contact: 'person@example.test' });
      for (let i = 0; i < 6; i += 1) {
        await expect(ctx.otpService.begin({ channel: 'EMAIL', contact: 'person@example.test', purpose: 'CONTACT_CHANGE', actor: ctx.actor }))
          .rejects.toMatchObject({ code: 'CONTACT_UNCHANGED' });
      }
      await expect(ctx.otpService.begin({ channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN' })).resolves.toMatchObject({ status: 'PENDING' });
      const challenge = await ctx.otpService.begin({ channel: 'EMAIL', contact: 'new@example.test', purpose: 'CONTACT_CHANGE', actor: ctx.actor });
      expect(challenge.status).toBe('PENDING');
    });

    test('a valid new email still gets a code and replaces the old one only after the code is confirmed', async () => {
      const ctx = await signedIn({ channel: 'EMAIL', contact: 'person@example.test' });
      const challenge = await ctx.otpService.begin({ channel: 'EMAIL', contact: 'New@Example.Test', purpose: 'CONTACT_CHANGE', actor: ctx.actor });
      expect(ctx.sent).toHaveLength(1);
      expect(ctx.sent[0]).toMatchObject({ channel: 'EMAIL', to: 'new@example.test', purpose: 'CONTACT_CHANGE' });
      expect(await models.Contact.countDocuments({ userId: ctx.user._id, state: 'VERIFIED' })).toBe(1);
      await ctx.otpService.verify({ ...challenge, channel: 'EMAIL', contact: 'new@example.test', purpose: 'CONTACT_CHANGE', code: '004201', actor: ctx.actor });
      const current = await models.Contact.find({ userId: ctx.user._id, state: 'VERIFIED' }).select('+lookupKey').lean();
      expect(current).toHaveLength(1);
      expect(current[0].lookupKey).toBe(contactCrypto.lookup('EMAIL', 'new@example.test').lookupKey);
      expect(await models.Contact.countDocuments({ userId: ctx.user._id, state: 'REPLACED' })).toBe(1);
    });
  });

  test('expired contact verification leaves the current login method unchanged', async () => {
    const { user } = await createActiveUser({ channel: 'EMAIL', contact: 'person@example.test' });
    const { otpService, sessionService } = fixture();
    const issued = await connection.transaction(session => sessionService.issueInTransaction(user, session));
    const actor = { userId: user._id.toString(), sessionId: issued.sessionId };
    const challenge = await otpService.begin({ channel: 'PHONE', contact: '+84987654321', purpose: 'CONTACT_CHANGE', actor });
    clockNow += 5 * 60 * 1000;

    await expect(otpService.verify({ ...challenge, channel: 'PHONE', contact: '+84987654321', purpose: 'CONTACT_CHANGE', code: '004201', actor }))
      .rejects.toMatchObject({ status: 400, code: 'OTP_EXPIRED' });
    expect(await models.Contact.countDocuments({ userId: user._id, state: 'VERIFIED' })).toBe(1);
    expect(await connection.collection('account_contact_audit_events').countDocuments({})).toBe(0);
  });

  test('provider failure rejects contact enrollment and leaves existing login contact unchanged', async () => {
    const { user } = await createActiveUser({ channel: 'EMAIL', contact: 'person@example.test' });
    const { otpService, sessionService } = fixture({ deliveryResult: { status: 'FAILED', code: 'PROVIDER_ERROR' } });
    const issued = await connection.transaction(session => sessionService.issueInTransaction(user, session));
    const actor = { userId: user._id.toString(), sessionId: issued.sessionId };

    await expect(otpService.begin({ channel: 'PHONE', contact: '+84987654321', purpose: 'CONTACT_CHANGE', actor }))
      .rejects.toMatchObject({ status: 503, code: 'PROVIDER_UNAVAILABLE' });
    expect(await models.Contact.countDocuments({ userId: user._id, state: 'VERIFIED' })).toBe(1);
    expect(await connection.collection('account_contact_audit_events').countDocuments({})).toBe(0);
    expect(await models.OtpChallenge.countDocuments({ purpose: 'CONTACT_CHANGE', usedAt: null })).toBe(0);
  });

  test('does not apply a contact change after its initiating session is revoked', async () => {
    const { user } = await createActiveUser({ channel: 'PHONE', contact: '+84912345678' });
    const { otpService, sessionService } = fixture();
    const issued = await connection.transaction(session => sessionService.issueInTransaction(user, session));
    const actor = { userId: user._id.toString(), sessionId: issued.sessionId };
    const challenge = await otpService.begin({ channel: 'PHONE', contact: '+84987654321', purpose: 'CONTACT_CHANGE', actor });
    await models.AuthSession.updateOne({ sessionId: issued.sessionId }, { $set: { revokedAt: new Date(clockNow) } });
    await expect(otpService.verify({ ...challenge, channel: 'PHONE', contact: '+84987654321', purpose: 'CONTACT_CHANGE', code: '004201', actor }))
      .rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
    expect(await models.Contact.countDocuments({ userId: user._id, channel: 'PHONE', state: 'VERIFIED' })).toBe(1);
    expect(await models.AuthSession.countDocuments({})).toBe(1);
  });

  test('allows only one session when two requests verify the same challenge concurrently', async () => {
    await createActiveUser();
    const { otpService } = fixture();
    const challenge = await otpService.begin({ channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN' });
    const attempts = await Promise.allSettled([
      otpService.verify({ ...challenge, channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN', code: '004201' }),
      otpService.verify({ ...challenge, channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN', code: '004201' })
    ]);
    expect(attempts.filter(attempt => attempt.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter(attempt => attempt.status === 'rejected')).toHaveLength(1);
    expect(await models.AuthSession.countDocuments({ revokedAt: null })).toBe(1);
  });

  test('issues role-based server sessions and revokes them on logout or account lock', async () => {
    const { user } = await createActiveUser({ role: 'STAFF' });
    const { otpService, sessionService } = fixture();
    const login = await otpService.begin({ channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN' });
    const verified = await otpService.verify({ ...login, channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN', code: '004201' });
    expect(verified.session.expiresAt).toBe(clockNow + 12 * 60 * 60 * 1000);
    const req = { headers: { cookie: `${sessionService.cookieName}=${verified.session.token}` } };
    await expect(sessionService.authenticate(req)).resolves.toMatchObject({ roles: ['STAFF'], userId: user._id.toString() });
    await expect(sessionService.verifyCsrf(await sessionService.authenticate(req), verified.session.csrfToken)).resolves.toBe(true);
    await expect(sessionService.verifyCsrf(await sessionService.authenticate(req), 'wrong-token')).resolves.toBe(false);
    expect(await sessionService.revoke(req)).toBe(true);
    await expect(sessionService.authenticate(req)).resolves.toBeNull();

    clockNow += 60000;
    const next = await otpService.begin({ channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN' });
    const nextLogin = await otpService.verify({ ...next, channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN', code: '004201' });
    const authorize = jest.fn(async () => true);
    const audit = jest.fn(async () => {});
    await expect(lockUserAndRevokeSessions({ connection, userModel: User, models,
      userId: user._id.toString(), expectedVersion: 0,
      actor: { userId: 'admin-1', state: 'ACTIVE', roles: ['ADMIN'] }, reason: 'Synthetic test lock',
      authorize: async () => false, audit, clock: () => clockNow }))
      .rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    expect(await User.findById(user._id).select('state').lean()).toMatchObject({ state: 'ACTIVE' });
    const locked = await lockUserAndRevokeSessions({ connection, userModel: User, models,
      userId: user._id.toString(), expectedVersion: 0,
      actor: { userId: 'admin-1', state: 'ACTIVE', roles: ['ADMIN'] }, reason: 'Synthetic test lock',
      authorize, audit, clock: () => clockNow });
    expect(locked.state).toBe('LOCKED');
    expect(authorize).toHaveBeenCalledWith(expect.objectContaining({ action: 'DECIDE', resourceType: 'user' }));
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'USER_LOCKED' }), expect.objectContaining({ session: expect.anything() }));
    await expect(sessionService.authenticate({ headers: { cookie: `${sessionService.cookieName}=${nextLogin.session.token}` } })).resolves.toBeNull();
    expect(await models.AuthSession.countDocuments({ revokedAt: null })).toBe(0);
  });

  test('uses thirty days for customer sessions and does not create sessions for unverified accounts', async () => {
    const { user, canonical } = await createActiveUser({ role: 'CUSTOMER' });
    const { sessionService } = fixture();
    const issued = await connection.transaction(session => sessionService.issueInTransaction(user, session));
    expect(issued.expiresAt).toBe(clockNow + 30 * 24 * 60 * 60 * 1000);
    const { otpService } = fixture();
    const challenge = await otpService.begin({ channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN' });
    await models.Contact.deleteOne({ userId: user._id });
    await expect(otpService.verify({ ...challenge, channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN', code: '004201' }))
      .resolves.toMatchObject({ authenticated: false });
    expect(await models.AuthSession.countDocuments({})).toBe(1);
    expect(canonical.lookupKey).toBeTruthy();
  });

  test.each([
    ['EMAIL', 'person@example.test', 'LOGIN'],
    ['PHONE', '+84912345678', 'LOGIN'],
    ['EMAIL', 'new-register@example.test', 'REGISTER'],
    ['PHONE', '+84912345679', 'REGISTER']
  ])('IT-FE01-UC05-04/-06: %s %s delivery failure rejects with 503 and invalidates challenge without leaking OTP', async (channel, contact, purpose) => {
    if (purpose === 'LOGIN') await createActiveUser({ channel, contact });
    const logger = jest.fn();
    const { otpService } = fixture({
      deliveryResult: { status: 'FAILED', code: 'PROVIDER_ERROR' },
      logger,
      ...(purpose === 'REGISTER' ? { verificationHandlers: { REGISTER: jest.fn() } } : {})
    });
    await expect(otpService.begin({ channel, contact, purpose }))
      .rejects.toMatchObject({ status: 503, code: 'PROVIDER_UNAVAILABLE' });
    expect(JSON.stringify(logger.mock.calls)).not.toContain('004201');
    expect(JSON.stringify(logger.mock.calls)).not.toContain(contact);
    expect(JSON.stringify(logger.mock.calls)).toContain('OTP_DELIVERY');
    const stored = await models.OtpChallenge.findOne({ purpose }).lean();
    expect(stored).toMatchObject({ invalidationReason: 'DELIVERY_FAILED' });
    expect(stored.usedAt).toBeInstanceOf(Date);
    await expect(otpService.verify({ challengeId: stored.challengeId, channel, contact, purpose, code: '004201' }))
      .rejects.toMatchObject({ code: 'OTP_DELIVERY_UNAVAILABLE' });
  });

  test('IT-FE01-UC02-21/-22: classifyUnauthenticated distinguishes ACCOUNT_LOCKED on both sessions, SESSION_EXPIRED, and explicit logout', async () => {
    const { user } = await createActiveUser({ role: 'CUSTOMER', contact: 'two-devices@example.test' });
    const { sessionService } = fixture();
    const device1 = await connection.transaction(session => sessionService.issueInTransaction(user, session, { rememberDevice: false }));
    const device2 = await connection.transaction(session => sessionService.issueInTransaction(user, session, { rememberDevice: true }));
    const req1 = { headers: { cookie: `${sessionService.cookieName}=${device1.token}` } };
    const req2 = { headers: { cookie: `${sessionService.cookieName}=${device2.token}` } };

    // Natural expiry on device1 (12h) classifies as SESSION_EXPIRED both before and after TTL cleanup
    clockNow += 12 * 60 * 60 * 1000;
    await expect(sessionService.authenticate(req1)).resolves.toBeNull();
    await expect(sessionService.classifyUnauthenticated(req1)).resolves.toBe('SESSION_EXPIRED');
    await models.AuthSession.deleteOne({ sessionId: device1.sessionId });
    await expect(sessionService.classifyUnauthenticated(req1)).resolves.toBe('SESSION_EXPIRED');

    // Explicit logout on a fresh session classifies as null (no MSG16)
    const device3 = await connection.transaction(session => sessionService.issueInTransaction(user, session, { rememberDevice: false }));
    const req3 = { headers: { cookie: `${sessionService.cookieName}=${device3.token}` } };
    await sessionService.revoke(req3);
    await expect(sessionService.authenticate(req3)).resolves.toBeNull();
    await expect(sessionService.classifyUnauthenticated(req3)).resolves.toBeNull();

    // Admin locks account while device2 and a new device4 are signed in -> both sessions immediately return ACCOUNT_LOCKED
    const device4 = await connection.transaction(session => sessionService.issueInTransaction(user, session, { rememberDevice: false }));
    const req4 = { headers: { cookie: `${sessionService.cookieName}=${device4.token}` } };
    await lockUserAndRevokeSessions({
      connection, userModel: User, models,
      userId: user._id.toString(), expectedVersion: 0,
      actor: { userId: 'admin-1', state: 'ACTIVE', roles: ['ADMIN'] }, reason: 'Lock active sessions',
      authorize: async () => true, audit: async () => {}, clock: () => clockNow
    });
    await expect(sessionService.authenticate(req2)).resolves.toBeNull();
    await expect(sessionService.authenticate(req4)).resolves.toBeNull();
    await expect(sessionService.classifyUnauthenticated(req2)).resolves.toBe('ACCOUNT_LOCKED');
    await expect(sessionService.classifyUnauthenticated(req4)).resolves.toBe('ACCOUNT_LOCKED');
  });
});

test.each([['CUSTOMER',true,30*24],['PET_SITTER',true,30*24],['CUSTOMER',false,12],['ADMIN',true,12]])('remembered session lifetime and cookie options for %s (%s)', async (role, rememberDevice, hours) => {
  const {user}=await createActiveUser({role});
  const {sessionService}=fixture();
  const issued=await connection.transaction(session=>sessionService.issueInTransaction(user,session,{rememberDevice}));
  expect(issued.expiresAt-clockNow).toBe(hours*60*60*1000);
  const response={cookie:jest.fn()}; sessionService.setCookie(response,issued,{secure:true,persistent:rememberDevice});
  const options=response.cookie.mock.calls[0][2];
  expect(options).toMatchObject({httpOnly:true,secure:true,sameSite:'lax'});
  if(rememberDevice) expect(options.maxAge).toBe(hours*60*60*1000); else expect(options).not.toHaveProperty('maxAge');
  const req={headers:{cookie:`pwc_session=${issued.token}`}};
  const auth=await sessionService.authenticate(req);
  const csrf=await sessionService.resumeCsrf(req,auth);
  expect(await sessionService.resumeCsrf(req,auth)).toBe(csrf);
  expect(await sessionService.verifyCsrf(auth,csrf)).toBe(true);
  await sessionService.revoke(req);
  expect(await sessionService.authenticate(req)).toBe(null);
  await expect(sessionService.resumeCsrf(req,auth)).rejects.toMatchObject({status:401});
});

test('CSRF resume migrates legacy sessions once and rejects expiry and mismatched cookies', async () => {
  const { user } = await createActiveUser();
  const { sessionService } = fixture();
  const issued = await connection.transaction(session => sessionService.issueInTransaction(user, session, { rememberDevice: false }));
  const req = { headers: { cookie: `pwc_session=${issued.token}` } };
  const auth = await sessionService.authenticate(req);
  await models.AuthSession.updateOne({ sessionId: issued.sessionId }, { $set: { csrfDigest: 'a'.repeat(64) } });
  const update = jest.spyOn(models.AuthSession, 'updateOne');
  try {
    const token = await sessionService.resumeCsrf(req, auth);
    expect(await sessionService.verifyCsrf(auth, token)).toBe(true);
    await sessionService.resumeCsrf(req, auth);
    expect(update).toHaveBeenCalledTimes(1);
    await expect(sessionService.resumeCsrf({ headers: { cookie: `pwc_session=${'b'.repeat(43)}` } }, auth))
      .rejects.toMatchObject({ status: 401 });
    clockNow = issued.expiresAt;
    expect(await sessionService.authenticate(req)).toBeNull();
    await expect(sessionService.resumeCsrf(req, auth)).rejects.toMatchObject({ status: 401 });
  } finally { update.mockRestore(); }
});

test('a contact replaced after sending still requires registration after OTP and cannot replay it', async () => {
 await createActiveUser({contact:'unregistered@example.test'});
 const {otpService}=fixture();
 const input={channel:'EMAIL',contact:'unregistered@example.test',purpose:'LOGIN'};
 const challenge=await otpService.begin(input);
 await models.Contact.updateMany({},{$set:{state:'REPLACED'}});
 expect(challenge).not.toHaveProperty('reason');
 await expect(otpService.verify({...input,...challenge,code:'999999'})).rejects.toMatchObject({code:'OTP_INCORRECT'});
 await expect(otpService.verify({...input,...challenge,code:'004201'})).resolves.toMatchObject({authenticated:false,reason:'REGISTRATION_REQUIRED'});
 expect(await models.AuthSession.countDocuments({})).toBe(0);
 await expect(otpService.verify({...input,...challenge,code:'004201'})).rejects.toMatchObject({code:'OTP_ALREADY_USED'});
});

test('GBR-08 Sale Staff OTP issues a 12-hour session and honors account lock and unlock', async () => {
  const contact = 'person@example.test';
  const { user } = await createActiveUser({ role: 'SALE_STAFF', contact });
  const { otpService, sessionService } = fixture();
  const login = async () => {
    const input = { channel: 'EMAIL', contact, purpose: 'LOGIN' };
    const challenge = await otpService.begin(input);
    return otpService.verify({ ...input, ...challenge, code: '004201', rememberDevice: true });
  };
  const result = await login();
  expect(result.session.expiresAt).toBe(clockNow + 12 * 60 * 60 * 1000);
  const req = { headers: { cookie: sessionService.cookieName + '=' + result.session.token } };
  await expect(sessionService.authenticate(req)).resolves.toMatchObject({ roles: ['SALE_STAFF'] });
  const { user: admin } = await createActiveUser({ role: 'ADMIN', contact: 'admin@example.test' });
  const Audit = userAdminAuditModel(connection);
  const userAdmin = createUserAdminService({ connection, User, Contact: models.Contact, Audit,
    sessionService, contactCrypto, cursorSecret: `${key}-cursor`, clock: () => clockNow });
  const decide = (action, expectedVersion) => userAdmin.decide({ userId: user.id,
    actor: { userId: admin.id, state: 'ACTIVE', roles: ['ADMIN'] },
    body: { action, reason: 'Synthetic account decision', expectedVersion } });
  await decide('LOCK', 0);
  await expect(sessionService.authenticate(req)).resolves.toBeNull();
  clockNow += 60000;
  await expect(login()).rejects.toMatchObject({ code: 'ACCOUNT_LOCKED', status: 403 });
  await decide('UNLOCK', 1);
  expect(await Audit.countDocuments({ resourceId: user._id })).toBe(2);
  clockNow += 60000;
  await expect(login()).resolves.toMatchObject({ authenticated: true });
});

test.each([['EMAIL', 'new@example.test'], ['PHONE', '+84988888888']])('%s unregistered login never sends or persists an OTP', async (channel, contact) => {
  const { otpService, contactDelivery } = fixture();
  await expect(otpService.begin({ channel, contact, purpose: 'LOGIN' }))
    .rejects.toMatchObject({ status: 409, code: 'REGISTRATION_REQUIRED' });
  expect(contactDelivery.send).not.toHaveBeenCalled();
  expect(await models.OtpChallenge.countDocuments({})).toBe(0);
  expect(await models.OtpThrottle.countDocuments({})).toBe(0);
  expect(await models.AuthSession.countDocuments({})).toBe(0);
});

test('a replaced contact cannot start login while its current replacement can', async () => {
  await createActiveUser();
  await models.Contact.updateMany({}, { $set: { state: 'REPLACED' } });
  const { otpService, contactDelivery } = fixture();
  await expect(otpService.begin({ channel: 'EMAIL', contact: 'person@example.test', purpose: 'LOGIN' }))
    .rejects.toMatchObject({ code: 'REGISTRATION_REQUIRED' });
  expect(contactDelivery.send).not.toHaveBeenCalled();
  await createActiveUser({ contact: 'current@example.test' });
  await expect(otpService.begin({ channel: 'EMAIL', contact: ' CURRENT@EXAMPLE.TEST ', purpose: 'LOGIN' }))
    .resolves.toMatchObject({ status: 'PENDING' });
});

test('FIXTURE_OTP_ALLOWED_EMAILS allows LOGIN OTP through real delivery gate while skipping non-LOGIN OTP purposes', async () => {
  const emailAdapter = { send: jest.fn(async (cmd) => ({ status: 'ACCEPTED', command: cmd })) };
  const smsAdapter = { send: jest.fn(async (cmd) => ({ status: 'ACCEPTED', command: cmd })) };
  const fallbackAdapter = { send: jest.fn() };
  const contactDelivery = createContactDelivery({
    email: emailAdapter,
    sms: smsAdapter,
    fallback: fallbackAdapter,
    allowedFixtureOtpEmails: 'owner.demo@example.test, owner2.demo@example.test'
  });
  const sessionService = createSessionService({
    connection,
    User,
    models,
    tokenSecret: `${key}-token`,
    csrfSecret: `${key}-csrf`,
    clock: () => clockNow
  });
  const otpService = createOtpService({
    connection,
    User,
    models,
    contactDelivery,
    sessionService,
    contactCrypto,
    otpSecret: `${key}-otp`,
    clock: () => clockNow,
    createCode: () => '004201'
  });

  const canonical = contactCrypto.lookup('EMAIL', 'owner.demo@example.test');
  const fixtureUser = await User.create({
    displayName: 'Tài Khoản Mẫu Đăng Nhập',
    roles: ['CUSTOMER'],
    state: 'ACTIVE',
    authEpoch: 0,
    version: 0,
    synthetic: false,
    fixtureKey: 'unified-fixture-2026:cust-otp-login'
  });
  await models.Contact.create({
    userId: fixtureUser._id,
    channel: 'EMAIL',
    canonicalCiphertext: contactCrypto.encrypt(canonical.canonicalValue),
    lookupKey: canonical.lookupKey,
    state: 'VERIFIED',
    verifiedAt: new Date(clockNow)
  });

  const loginChallenge = await otpService.begin({
    channel: 'EMAIL',
    contact: 'owner.demo@example.test',
    purpose: 'LOGIN'
  });
  expect(loginChallenge).toMatchObject({ status: 'PENDING' });
  expect(emailAdapter.send).toHaveBeenCalledTimes(1);
  expect(emailAdapter.send.mock.calls[0][0]).toMatchObject({
    kind: 'OTP',
    purpose: 'LOGIN',
    channel: 'EMAIL',
    to: 'owner.demo@example.test',
    isFixture: true
  });
  await expect(otpService.verify({
    ...loginChallenge,
    channel: 'EMAIL',
    contact: 'owner.demo@example.test',
    purpose: 'LOGIN',
    code: '004201'
  })).resolves.toMatchObject({ authenticated: true });

  await expect(otpService.begin({
    channel: 'EMAIL',
    contact: 'owner2.demo@example.test',
    purpose: 'CONTACT_CHANGE',
    actor: { sessionId: 'sess-fixture-1', userId: String(fixtureUser._id) }
  })).resolves.toMatchObject({ status: 'PENDING' });
  expect(emailAdapter.send).toHaveBeenCalledTimes(1);
});
