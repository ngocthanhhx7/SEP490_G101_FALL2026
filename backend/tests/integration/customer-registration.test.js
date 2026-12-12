import { afterAll, beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/environment.js';
import { identityModels } from '../../src/models/identity.model.js';
import { userModel } from '../../src/models/user.model.js';
import { requireCsrf, requireSession } from '../../src/middlewares/session.js';
import { authModule } from '../../src/routes/auth.routes.js';
import { connectDatabase } from '../../src/config/database.js';
import { createContactCrypto } from '../../src/services/contact-crypto.service.js';
import { createAccountSettingsService } from '../../src/services/account-settings.service.js';
import { createCustomerRegistrationHandler } from '../../src/services/customer-registration.service.js';
import { createOtpService } from '../../src/services/otp-verification.service.js';
import { createCounterCustomerService } from '../../src/services/counter-booking/counter-customer.service.js';
import { createCustomerPhoneDirectory } from '../../src/services/product-sales/customer-phone-directory.service.js';
import { createSessionService } from '../../src/services/session.service.js';
import { AppError } from '../../src/utils/app-error.js';

const secret = 'synthetic-customer-registration-test-key';
const code = '004201';
const policyVersions = { terms: 'terms-2026-10-01', privacy: 'privacy-2026-10-01' };
let replica;
let connection;
let User;
let models;
let contactCrypto;
let clockNow;

function fixture({ deliveryResult = { status: 'ACCEPTED', code: 'SYNTHETIC_ACCEPTED' }, smsRegistrationEnabled = false, phoneOtp } = {}) {
  const sent = [];
  const contactDelivery = { phoneOtp, send: jest.fn(async command => { sent.push(command); return deliveryResult; }) };
  const sessionService = createSessionService({ connection, User, models,
    tokenSecret: `${secret}-token-secret`, csrfSecret: `${secret}-csrf-secret`, clock: () => clockNow });
  const registrationPolicyService = { validateAndBuildReceipt: jest.fn(async ({ policyVersions: accepted, now }) => {
    if (!accepted || accepted.terms !== policyVersions.terms || accepted.privacy !== policyVersions.privacy) {
      throw new AppError(409, 'POLICY_NOT_AVAILABLE', 'Required policies are not available for consent');
    }
    return Object.freeze([
    { slug: 'terms', versionId: policyVersions.terms, contentHash: 'terms-hash', effectiveAt: new Date('2026-10-01T00:00:00.000Z'), consentedAt: new Date(now), sourceRef: 'test-approved-source' },
    { slug: 'privacy', versionId: policyVersions.privacy, contentHash: 'privacy-hash', effectiveAt: new Date('2026-10-01T00:00:00.000Z'), consentedAt: new Date(now), sourceRef: 'test-approved-source' },
    ]);
  }) };
  const register = createCustomerRegistrationHandler({ connection, User, models, sessionService, contactCrypto, registrationPolicyService, clock: () => clockNow });
  const accountSettingsService = createAccountSettingsService({ connection, models, contactCrypto });
  const otpService = createOtpService({ connection, User, models, contactDelivery, sessionService, contactCrypto,
    otpSecret: `${secret}-otp-secret`, clock: () => clockNow, createCode: () => code,
    verificationHandlers: { REGISTER: register } });
  const config = loadConfig({ NODE_ENV: 'test', MONGO_URI: replica.getUri(), MONGO_DB: 'pwc_customer_registration_test' });
  const app = createApp({ config, connection, lifecycle: { draining: false }, moduleFactories: [() => authModule({
    otpService, sessionService, accountSettingsService, requireAuthenticated: requireSession(sessionService),
    requireCsrf: requireCsrf(sessionService), secureCookies: false, smsRegistrationEnabled,
  })] });
  return { app, sessionService, contactDelivery, sent, otpService };
}

async function startChallenge(app, { channel = 'EMAIL', contact = 'person@example.test' } = {}) {
  const response = await request(app).post('/api/v1/otp-challenges')
    .send({ channel, contact, purpose: 'REGISTER' }).expect(202);
  return { ...response.body.data, channel, contact };
}

function verificationBody(challenge, overrides = {}) {
  return {
    challengeId: challenge.challengeId,
    channel: challenge.channel,
    contact: challenge.contact,
    purpose: 'REGISTER',
    code,
    displayName: 'Nguyễn Văn A',
    policyVersions,
    birthDate: '1995-09-05',
    gender: 'FEMALE',
    secondaryContact: challenge.channel === 'EMAIL'
      ? { channel: 'PHONE', contact: '0987654321' }
      : { channel: 'EMAIL', contact: 'second-contact@example.test' },
    ...overrides,
  };
}

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1, storageEngine: 'wiredTiger' } });
  connection = await connectDatabase({ mongoUri: replica.getUri(), database: 'pwc_customer_registration_test', connectTimeoutMs: 3000 });
  User = userModel(connection);
  models = identityModels(connection);
  await Promise.all(Object.values(models).map(model => model.syncIndexes()));
  await User.syncIndexes();
  contactCrypto = createContactCrypto({ lookupSecret: `${secret}-lookup-secret`, encryptionKey: '0123456789abcdef0123456789abcdef' });
}, 600000);

beforeEach(async () => {
  clockNow = Date.parse('2026-10-14T00:00:00.000Z');
  await Promise.all(Object.values(models).map(model => model.deleteMany({})));
  await User.deleteMany({});
});

afterAll(async () => { await connection?.close(); await replica?.stop(); }, 30000);

describe('P07 Customer registration over P06 OTP with isolated MongoDB', () => {
  test('REGISTER returns the remaining resend cooldown without sending another code or creating an account', async () => {
    // Keep synthetic challenge expiration ahead of MongoDB's TTL clock.
    clockNow = Date.now() + 3600000;
    const { app, sent } = fixture();
    const first = await startChallenge(app);
    const resend = () => request(app).post('/api/v1/otp-challenges')
      .send({ channel: first.channel, contact: first.contact, purpose: 'REGISTER' });

    clockNow += 59001;
    const limited = await resend().expect(429).expect('Retry-After', '1');
    expect(limited.body.error).toMatchObject({ code: 'OTP_RATE_LIMITED', retryAfterSeconds: 1 });
    expect(sent).toHaveLength(1);
    expect(await models.OtpChallenge.countDocuments()).toBe(1);

    clockNow += 999;
    const second = await resend().expect(202);
    expect(second.body.data.challengeId).not.toBe(first.challengeId);
    expect(sent).toHaveLength(2);
    const replaced = await request(app).post('/api/v1/otp-verifications').send(verificationBody(first)).expect(400);
    expect(replaced.body.error.code).toBe('OTP_REPLACED');
    expect(await User.countDocuments()).toBe(0);
    expect(await models.Contact.countDocuments()).toBe(0);
    expect(await models.AuthSession.countDocuments()).toBe(0);
  });

  test.each([false, true])('email login rememberDevice=%s survives reload and logs out with resumed CSRF', async rememberDevice => {
    // Keep synthetic expiry ahead of the real MongoDB TTL monitor's wall clock.
    clockNow = Date.now() + 24 * 60 * 60 * 1000;
    const { app } = fixture();
    const registration = await startChallenge(app);
    await request(app).post('/api/v1/otp-verifications').send(verificationBody(registration)).expect(200);
    clockNow += 60000;
    const challenge = await request(app).post('/api/v1/otp-challenges')
      .send({ channel: 'EMAIL', contact: registration.contact, purpose: 'LOGIN' }).expect(202);
    const login = await request(app).post('/api/v1/sessions').send({
      challengeId: challenge.body.data.challengeId, channel: 'EMAIL', contact: registration.contact,
      purpose: 'LOGIN', code, rememberDevice,
    }).expect(200);
    const cookieHeader = login.headers['set-cookie'][0];
    if (rememberDevice) expect(cookieHeader).toMatch(/Max-Age=2592000/i);
    else expect(cookieHeader).not.toMatch(/Max-Age|Expires=/i);
    const headers = { Host: '127.0.0.1', Origin: 'http://127.0.0.1', Cookie: cookieHeader.split(';')[0] };
    const resumed = await request(app).get('/api/v1/me').set(headers).expect(200);
    expect(resumed.headers['cache-control']).toBe('private, no-store');
    expect(resumed.body.data.csrfToken).toBe(login.body.data.csrfToken);
    await request(app).delete('/api/v1/sessions/current').set(headers).expect(403);
    await request(app).delete('/api/v1/sessions/current')
      .set({ ...headers, 'X-CSRF-Token': resumed.body.data.csrfToken }).expect(204);
    await request(app).get('/api/v1/me').set(headers).expect(401);
    expect(await models.AuthSession.countDocuments({ revokedAt: { $ne: null } })).toBe(1);
  });

  test.each([
    ['EMAIL', ' PERSON@Example.Test ', 'person@example.test'],
  ])('verifies one %s contact and creates exactly one active Customer with an HttpOnly session', async (channel, contact, canonical) => {
    const { app, sessionService, sent } = fixture();
    const challenge = await startChallenge(app, { channel, contact });
    expect(sent[0]).toMatchObject({ kind: 'OTP', purpose: 'REGISTER', channel, to: canonical, code });
    const response = await request(app).post('/api/v1/otp-verifications')
      .send(verificationBody(challenge, { displayName: '  Nguyễn   Văn A  ' })).expect(200);

    expect(response.headers['set-cookie'][0]).toMatch(/pwc_session=/);
    expect(response.headers['set-cookie'][0]).toMatch(/HttpOnly/i);
    expect(response.body.data).toMatchObject({ verified: true, authenticated: true,
      user: { displayName: 'Nguyễn Văn A', roles: ['CUSTOMER'] } });
    expect(response.body.data.expiresAt).toBe(new Date(clockNow + 12 * 60 * 60 * 1000).toISOString());
    expect(JSON.stringify(response.body)).not.toContain(code);
    expect(JSON.stringify(response.body)).not.toContain(canonical);
    expect(JSON.stringify(response.body)).not.toMatch(/password/i);
    expect(response.body.data).not.toHaveProperty('token');
    expect(response.body.data).not.toHaveProperty('sessionToken');

    const users = await User.find({}).lean();
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ displayName: 'Nguyễn Văn A', roles: ['CUSTOMER'], state: 'ACTIVE', synthetic: false });
    expect(users[0].policyConsents).toEqual(expect.arrayContaining([
      expect.objectContaining({ slug: 'terms', versionId: policyVersions.terms, contentHash: 'terms-hash' }),
      expect.objectContaining({ slug: 'privacy', versionId: policyVersions.privacy, contentHash: 'privacy-hash' }),
    ]));
    expect(users[0]).not.toHaveProperty('password');
    expect(await models.Contact.countDocuments({ userId: users[0]._id, channel, state: 'VERIFIED' })).toBe(1);
    const contactRecord = await models.Contact.findOne({ userId: users[0]._id }).select('+canonicalCiphertext +lookupKey').lean();
    expect(contactCrypto.decrypt(contactRecord.canonicalCiphertext)).toBe(canonical);

    const sessionToken = response.headers['set-cookie'][0].match(/pwc_session=([^;]+)/)[1];
    await expect(sessionService.authenticate({ headers: { cookie: `pwc_session=${sessionToken}` } }))
      .resolves.toMatchObject({ userId: users[0]._id.toString(), roles: ['CUSTOMER'] });
    expect(await models.AuthSession.countDocuments({ userId: users[0]._id, revokedAt: null })).toBe(1);
  });

  test('wrong or expired OTP never creates a User, Contact or Session', async () => {
    const { app } = fixture();
    const challenge = await startChallenge(app);
    await request(app).post('/api/v1/otp-verifications')
      .send(verificationBody(challenge, { code: '999999' })).expect(400);
    expect(await User.countDocuments({})).toBe(0);
    expect(await models.Contact.countDocuments({})).toBe(0);
    expect(await models.AuthSession.countDocuments({})).toBe(0);

    const next = await startChallenge(app, { contact: 'second@example.test' });
    clockNow += 5 * 60 * 1000;
    await request(app).post('/api/v1/otp-verifications').send(verificationBody(next)).expect(400);
    expect(await User.countDocuments({})).toBe(0);
    expect(await models.AuthSession.countDocuments({})).toBe(0);
  });

  test('missing policy consent is a field error and stale policy versions fail closed after OTP without an account', async () => {
    const { app } = fixture();
    const challenge = await startChallenge(app, { contact: 'no-policy@example.test' });
    const missing = await request(app).post('/api/v1/otp-verifications')
      .send(verificationBody(challenge, { policyVersions: null })).expect(422);
    expect(missing.body.error.fieldErrors).toEqual({ agreement: 'MSG01' });
    await request(app).post('/api/v1/otp-verifications')
      .send(verificationBody(challenge, { policyVersions: { terms: 'retired', privacy: 'retired' } })).expect(409);
    expect(await User.countDocuments({})).toBe(0);
    expect(await models.Contact.countDocuments({})).toBe(0);
    expect(await models.AuthSession.countDocuments({})).toBe(0);
  });

  test('invalid name and unknown password fields are rejected without consuming a valid OTP', async () => {
    const { app } = fixture();
    const challenge = await startChallenge(app);
    await request(app).post('/api/v1/otp-verifications')
      .send(verificationBody(challenge, { displayName: '   ' })).expect(422);
    await request(app).post('/api/v1/otp-verifications')
      .send(verificationBody(challenge, { password: 'must-not-be-accepted' })).expect(422);
    expect(await User.countDocuments({})).toBe(0);
    await request(app).post('/api/v1/otp-verifications').send(verificationBody(challenge)).expect(200);
    expect(await User.countDocuments({ roles: ['CUSTOMER'] })).toBe(1);
  });

  test('IT-FE01-UC05-04: provider failure rejects with 503 and leaves no usable registration challenge or account', async () => {
    const { app, sent } = fixture({ deliveryResult: { status: 'FAILED', code: 'PROVIDER_UNAVAILABLE' } });
    const response = await request(app).post('/api/v1/otp-challenges')
      .send({ channel: 'EMAIL', contact: 'person@example.test', purpose: 'REGISTER' }).expect(503);
    expect(response.body.error.code).toBe('PROVIDER_UNAVAILABLE');
    const stored = await models.OtpChallenge.findOne({ purpose: 'REGISTER' }).lean();
    expect(stored).toMatchObject({ invalidationReason: 'DELIVERY_FAILED' });
    await request(app).post('/api/v1/otp-verifications').send(verificationBody({
      challengeId: stored.challengeId, channel: 'EMAIL', contact: 'person@example.test'
    })).expect(400);
    expect(sent).toHaveLength(1);
    expect(await User.countDocuments({})).toBe(0);
    expect(await models.Contact.countDocuments({})).toBe(0);
    expect(await models.AuthSession.countDocuments({})).toBe(0);
  });

  test('a verified contact cannot create a second account and a consumed code cannot replay', async () => {
    const { app, sent } = fixture();
    const first = await startChallenge(app);
    await request(app).post('/api/v1/otp-verifications').send(verificationBody(first)).expect(200);
    await request(app).post('/api/v1/otp-verifications').send(verificationBody(first)).expect(400);

    clockNow += 60000;
    const duplicate = await request(app).post('/api/v1/otp-challenges')
      .send({ channel: 'EMAIL', contact: 'person@example.test', purpose: 'REGISTER' }).expect(409);
    expect(duplicate.body.error.code).toBe('CONTACT_ALREADY_LINKED');
    expect(sent).toHaveLength(1);
    expect(await models.OtpChallenge.countDocuments({ purpose: 'REGISTER' })).toBe(1);
    expect(await User.countDocuments({})).toBe(1);
    expect(await models.Contact.countDocuments({ state: 'VERIFIED' })).toBe(1);
    expect(await models.AuthSession.countDocuments({ revokedAt: null })).toBe(1);
  });

  test('concurrent submissions consume one challenge and create one account/session', async () => {
    const { app } = fixture();
    const challenge = await startChallenge(app);
    const body = verificationBody(challenge);
    const responses = await Promise.all([
      request(app).post('/api/v1/otp-verifications').send(body),
      request(app).post('/api/v1/otp-verifications').send(body),
    ]);
    expect(responses.filter(response => response.status === 200)).toHaveLength(1);
    expect(responses.filter(response => response.status === 400)).toHaveLength(1);
    expect(await User.countDocuments({})).toBe(1);
    expect(await models.Contact.countDocuments({ state: 'VERIFIED' })).toBe(1);
    expect(await models.AuthSession.countDocuments({ revokedAt: null })).toBe(1);
  });

  test('persists Option 2 split names alongside normalized displayName at registration', async () => {
    const { app } = fixture();
    const challenge = await startChallenge(app, 'EMAIL', 'split-name@example.test');
    const body = verificationBody(challenge, {
      familyAndMiddleName: '  Nguyễn   Thị ',
      givenName: ' Lan ',
      displayName: undefined,
    });
    delete body.displayName;
    const response = await request(app).post('/api/v1/otp-verifications').send(body).expect(200);
    expect(response.body.data.user.displayName).toBe('Nguyễn Thị Lan');
    const stored = await User.findById(response.body.data.user.id).select('+familyAndMiddleName +givenName displayName').lean();
    expect(stored).toMatchObject({
      displayName: 'Nguyễn Thị Lan',
      familyAndMiddleName: 'Nguyễn Thị',
      givenName: 'Lan',
    });
  });

  test('IT-FE01-UC01-02: registers a Customer by PHONE after eOTP verifies the code', async () => {
    const requestId = 'c1'.repeat(16);
    const phoneOtp = {
      send: jest.fn(async () => ({ status: 'ACCEPTED', requestId, expiresInSeconds: 180 })),
      verify: jest.fn(async () => 'VERIFIED'),
    };
    const { app, sessionService, sent } = fixture({ smsRegistrationEnabled: true, phoneOtp });
    const challenge = await startChallenge(app, { channel: 'PHONE', contact: '+84912345678' });
    expect(sent).toHaveLength(0);
    expect(phoneOtp.send).toHaveBeenCalledWith({ phone: '+84912345678' });

    const response = await request(app).post('/api/v1/otp-verifications')
      .send(verificationBody(challenge, { familyAndMiddleName: 'Trần Thị', givenName: 'Bình', displayName: 'Trần Thị Bình' }))
      .expect(200);

    expect(response.headers['set-cookie'][0]).toMatch(/pwc_session=/);
    expect(response.body.data).toMatchObject({
      verified: true,
      authenticated: true,
      user: { displayName: 'Trần Thị Bình', roles: ['CUSTOMER'] },
    });
    const users = await User.find({}).lean();
    expect(users).toHaveLength(1);
    expect(phoneOtp.verify).toHaveBeenCalledWith({ phone: '+84912345678', requestId, code });
    expect(await models.Contact.countDocuments({ userId: users[0]._id, channel: 'PHONE', state: 'VERIFIED' })).toBe(1);
    const sessionToken = response.headers['set-cookie'][0].match(/pwc_session=([^;]+)/)[1];
    await expect(sessionService.authenticate({ headers: { cookie: `pwc_session=${sessionToken}` } }))
      .resolves.toMatchObject({ userId: users[0]._id.toString(), roles: ['CUSTOMER'] });
  });
  test('UC-01 3-phase: stores birth date, gender and the second contact as an unproven sign-up claim', async () => {
    const { app } = fixture();
    const challenge = await startChallenge(app, { contact: 'three-phase@example.test' });
    const response = await request(app).post('/api/v1/otp-verifications')
      .send(verificationBody(challenge, { secondaryContact: { channel: 'PHONE', contact: '0987 654 321' } })).expect(200);
    const userId = response.body.data.user.id;
    const stored = await User.findById(userId).select('+birthDate gender').lean();
    expect(stored).toMatchObject({ birthDate: '1995-09-05', gender: 'FEMALE' });
    const contacts = await models.Contact.find({ userId }).select('+lookupKey channel state').lean();
    expect(contacts.map(({ channel, state }) => ({ channel, state })).sort((a, b) => a.channel.localeCompare(b.channel)))
      .toEqual([{ channel: 'EMAIL', state: 'VERIFIED' }, { channel: 'PHONE', state: 'SECONDARY_UNVERIFIED' }]);
    expect(contacts.find(contact => contact.channel === 'PHONE').lookupKey)
      .toBe(contactCrypto.lookup('PHONE', '+84987654321').lookupKey);
  });

  test('UC-01 3-phase: an unproven second contact never blocks another customer, and registering it as primary ends the claim', async () => {
    clockNow = Date.now() + 3600000;
    const { app } = fixture({ smsRegistrationEnabled: true });
    const first = await startChallenge(app, { contact: 'first@example.test' });
    await request(app).post('/api/v1/otp-verifications')
      .send(verificationBody(first, { secondaryContact: { channel: 'PHONE', contact: '0911222333' } })).expect(200);

    // The same unproven phone as someone else's second contact.
    const second = await startChallenge(app, { contact: 'second@example.test' });
    await request(app).post('/api/v1/otp-verifications')
      .send(verificationBody(second, { secondaryContact: { channel: 'PHONE', contact: '0911222333' } })).expect(200);
    expect(await models.Contact.countDocuments({ channel: 'PHONE', state: 'SECONDARY_UNVERIFIED' })).toBe(2);

    // And as a third customer's own phone, proven by OTP.
    const third = await request(app).post('/api/v1/otp-challenges').send({ channel: 'PHONE', contact: '+84911222333',
      purpose: 'REGISTER', secondaryContact: { channel: 'EMAIL', contact: 'third@example.test' } }).expect(202);
    await request(app).post('/api/v1/otp-verifications')
      .send(verificationBody({ ...third.body.data, channel: 'PHONE', contact: '+84911222333' },
        { secondaryContact: { channel: 'EMAIL', contact: 'third@example.test' } })).expect(200);
    expect(await models.Contact.countDocuments({ channel: 'PHONE', state: 'SECONDARY_UNVERIFIED' })).toBe(0);
    expect(await models.Contact.countDocuments({ channel: 'PHONE', state: 'VERIFIED' })).toBe(1);
    expect(await User.countDocuments({ roles: ['CUSTOMER'] })).toBe(3);
  });

  test('MSG05 names the field whose value belongs to another account before any code is sent', async () => {
    clockNow = Date.now() + 3600000;
    const { app, sent } = fixture();
    const owner = await startChallenge(app, { contact: 'owner@example.test' });
    await request(app).post('/api/v1/otp-verifications').send(verificationBody(owner)).expect(200);
    const phone = await User.findOne({}).lean();
    await models.Contact.create({ userId: phone._id, channel: 'PHONE', state: 'VERIFIED', verifiedAt: new Date(clockNow),
      lookupKey: contactCrypto.lookup('PHONE', '+84933444555').lookupKey, canonicalCiphertext: contactCrypto.encrypt('+84933444555') });
    sent.length = 0;

    const primaryTaken = await request(app).post('/api/v1/otp-challenges').send({ channel: 'EMAIL', contact: 'OWNER@example.test',
      purpose: 'REGISTER', secondaryContact: { channel: 'PHONE', contact: '0900111222' } }).expect(409);
    expect(primaryTaken.body.error).toMatchObject({ code: 'CONTACT_ALREADY_LINKED', fieldErrors: { email: 'MSG05' } });
    const secondaryTaken = await request(app).post('/api/v1/otp-challenges').send({ channel: 'EMAIL', contact: 'new@example.test',
      purpose: 'REGISTER', secondaryContact: { channel: 'PHONE', contact: '0933.444.555' } }).expect(409);
    expect(secondaryTaken.body.error.fieldErrors).toEqual({ phone: 'MSG05' });
    // The account's own unproven second contact (0987654321 from verificationBody) does not block.
    await request(app).post('/api/v1/otp-challenges').send({ channel: 'EMAIL', contact: 'new@example.test',
      purpose: 'REGISTER', secondaryContact: { channel: 'PHONE', contact: '0987654321' } }).expect(202);
    expect(sent).toHaveLength(1);
  });

  test('UC-01 3-phase: the first OTP sign-in with the second contact opens that account and proves the contact', async () => {
    clockNow = Date.now() + 24 * 60 * 60 * 1000;
    const { app } = fixture({ smsRegistrationEnabled: true });
    const challenge = await startChallenge(app, { channel: 'PHONE', contact: '+84944555666' });
    const registered = await request(app).post('/api/v1/otp-verifications')
      .send(verificationBody(challenge, { secondaryContact: { channel: 'EMAIL', contact: 'Later@Example.test' } })).expect(200);
    clockNow += 61000;

    const login = await request(app).post('/api/v1/otp-challenges')
      .send({ channel: 'EMAIL', contact: 'later@example.test', purpose: 'LOGIN' }).expect(202);
    const session = await request(app).post('/api/v1/sessions').send({ challengeId: login.body.data.challengeId,
      channel: 'EMAIL', contact: 'later@example.test', purpose: 'LOGIN', code }).expect(200);
    expect(session.body.data).toMatchObject({ authenticated: true, user: { id: registered.body.data.user.id } });
    expect(await models.Contact.findOne({ channel: 'EMAIL' }).lean()).toMatchObject({ state: 'VERIFIED' });

    // A locked account is told so instead of being sent to registration.
    await User.updateOne({ _id: registered.body.data.user.id }, { $set: { state: 'LOCKED' } });
    await models.Contact.updateOne({ channel: 'EMAIL' }, { $set: { state: 'SECONDARY_UNVERIFIED' }, $unset: { verifiedAt: 1 } });
    clockNow += 61000;
    const locked = await request(app).post('/api/v1/otp-challenges')
      .send({ channel: 'EMAIL', contact: 'later@example.test', purpose: 'LOGIN' }).expect(403);
    expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');
  });
});

function planStages(plan, stages = []) {
  if (!plan || typeof plan !== 'object') return stages;
  if (plan.stage) stages.push({ stage: plan.stage, indexName: plan.indexName });
  for (const child of [plan.inputStage, ...(plan.inputStages ?? [])]) planStages(child, stages);
  return stages;
}

const phoneLookup = phone => contactCrypto.lookup('PHONE', phone).lookupKey;
const liveClaims = phone => models.Contact.countDocuments({ channel: 'PHONE', lookupKey: phoneLookup(phone), state: 'SECONDARY_UNVERIFIED' });

async function registerWithSecondPhone(app, email, phone) {
  const challenge = await startChallenge(app, { contact: email });
  const response = await request(app).post('/api/v1/otp-verifications')
    .send(verificationBody(challenge, { secondaryContact: { channel: 'PHONE', contact: phone } })).expect(200);
  return response.body.data.user.id;
}

async function counterService() {
  const staff = await User.create({ displayName: 'Nhân Viên Quầy', roles: ['SALE_STAFF'], state: 'ACTIVE', authEpoch: 0, version: 0, synthetic: false });
  const service = createCounterCustomerService({ connection, User, Contact: models.Contact, contactCrypto,
    contacts: createCustomerPhoneDirectory({ connection, contactCrypto }) });
  return { service, actor: { userId: String(staff._id), state: 'ACTIVE', roles: ['SALE_STAFF'] } };
}

describe('UC-01 3-phase: second-contact claims end when someone else owns the value', () => {
  test('first-login lookup and claim release use contact_secondary_claims without an in-memory sort', async () => {
    const { app } = fixture();
    await registerWithSecondPhone(app, 'plan@example.test', '0911000111');
    const filter = { channel: 'PHONE', lookupKey: phoneLookup('+84911000111'), state: 'SECONDARY_UNVERIFIED' };

    const found = await models.Contact.find(filter).sort({ createdAt: -1, _id: -1 }).limit(1).explain('queryPlanner');
    const findStages = planStages(found.queryPlanner.winningPlan);
    expect(findStages).toContainEqual({ stage: 'IXSCAN', indexName: 'contact_secondary_claims' });
    expect(findStages.map(({ stage }) => stage)).not.toEqual(expect.arrayContaining(['SORT']));

    const released = await connection.db.command({ explain: { update: models.Contact.collection.collectionName,
      updates: [{ q: filter, u: { $set: { state: 'REPLACED' } }, multi: true }] }, verbosity: 'queryPlanner' });
    const updateStages = planStages(released.queryPlanner.winningPlan);
    expect(updateStages).toContainEqual({ stage: 'IXSCAN', indexName: 'contact_secondary_claims' });
    expect(updateStages.map(({ stage }) => stage)).not.toEqual(expect.arrayContaining(['COLLSCAN']));
  });

  test('a counter account on the number ends the claim, and a later contact change cannot hand the number back to the claimant', async () => {
    clockNow = Date.now() + 3600000;
    const { app, otpService, sessionService } = fixture();
    const claimant = await registerWithSecondPhone(app, 'claimant@example.test', '0922000111');
    expect(await liveClaims('+84922000111')).toBe(1);

    const { service, actor } = await counterService();
    const { customer } = await service.createCustomer(actor, { displayName: 'Trần Thị Quầy', phone: '0922000111' });
    expect(await liveClaims('+84922000111')).toBe(0);

    // The counter customer signs in with the number (UNVERIFIED → VERIFIED).
    const login = await otpService.begin({ channel: 'PHONE', contact: '+84922000111', purpose: 'LOGIN' });
    await expect(otpService.verify({ ...login, channel: 'PHONE', contact: '+84922000111', purpose: 'LOGIN', code }))
      .resolves.toMatchObject({ authenticated: true });

    // A claim left over from before this fix, made while the counter customer held the number.
    await models.Contact.create({ userId: claimant, channel: 'PHONE', state: 'SECONDARY_UNVERIFIED',
      lookupKey: phoneLookup('+84922000111'), canonicalCiphertext: contactCrypto.encrypt('+84922000111') });

    const owner = await User.findById(customer.id);
    const issued = await connection.transaction(session => sessionService.issueInTransaction(owner, session));
    const changer = { userId: customer.id, sessionId: issued.sessionId };
    const change = await otpService.begin({ channel: 'PHONE', contact: '+84933000111', purpose: 'CONTACT_CHANGE', actor: changer });
    await otpService.verify({ ...change, channel: 'PHONE', contact: '+84933000111', purpose: 'CONTACT_CHANGE', code, actor: changer });
    expect(await liveClaims('+84922000111')).toBe(0);

    clockNow += 61000;
    await expect(otpService.begin({ channel: 'PHONE', contact: '+84922000111', purpose: 'LOGIN' }))
      .rejects.toMatchObject({ status: 409, code: 'REGISTRATION_REQUIRED' });
  });

  test('a staff sign-in that proves its pending number ends claims made on it', async () => {
    clockNow = Date.now() + 3600000;
    const { app, otpService } = fixture();
    const claimant = await registerWithSecondPhone(app, 'staff-claim@example.test', '0944000111');
    const staff = await User.create({ displayName: 'Lê Văn Nhân', roles: ['STAFF'], state: 'ACTIVE', authEpoch: 0, version: 0, synthetic: false });
    // A pending staff number next to an older claim, as data written before this fix could hold.
    await models.Contact.create({ userId: staff._id, channel: 'PHONE', state: 'UNVERIFIED',
      lookupKey: phoneLookup('+84944000111'), canonicalCiphertext: contactCrypto.encrypt('+84944000111') });
    expect(await liveClaims('+84944000111')).toBe(1);

    const login = await otpService.begin({ channel: 'PHONE', contact: '+84944000111', purpose: 'LOGIN' });
    const result = await otpService.verify({ ...login, channel: 'PHONE', contact: '+84944000111', purpose: 'LOGIN', code });
    expect(result).toMatchObject({ authenticated: true });
    expect(await models.Contact.findOne({ userId: claimant, channel: 'PHONE' }).lean()).toMatchObject({ state: 'REPLACED' });
  });

  test('registrations racing for one number never leave a claim beside its verified owner', async () => {
    clockNow = Date.now() + 3600000;
    const { app } = fixture({ smsRegistrationEnabled: true });
    for (let round = 0; round < 4; round += 1) {
      const phone = `+8495500011${round}`;
      const owner = await request(app).post('/api/v1/otp-challenges').send({ channel: 'PHONE', contact: phone,
        purpose: 'REGISTER', secondaryContact: { channel: 'EMAIL', contact: `owner-${round}@example.test` } }).expect(202);
      const claimant = await startChallenge(app, { contact: `claimant-${round}@example.test` });
      const [ownerResult, claimantResult] = await Promise.all([
        request(app).post('/api/v1/otp-verifications').send(verificationBody({ ...owner.body.data, channel: 'PHONE', contact: phone },
          { secondaryContact: { channel: 'EMAIL', contact: `owner-${round}@example.test` } })),
        request(app).post('/api/v1/otp-verifications').send(verificationBody(claimant,
          { secondaryContact: { channel: 'PHONE', contact: phone } })),
      ]);
      expect(ownerResult.status).toBe(200);
      expect([200, 409]).toContain(claimantResult.status);
      if (claimantResult.status === 409) expect(claimantResult.body.error.fieldErrors).toEqual({ phone: 'MSG05' });
      expect(await models.Contact.countDocuments({ channel: 'PHONE', lookupKey: phoneLookup(phone), state: 'VERIFIED' })).toBe(1);
      expect(await liveClaims(phone)).toBe(0);
    }
  });

  test('a sign-in that loses the number to a concurrent owner answers 409 and uses up the code', async () => {
    clockNow = Date.now() + 3600000;
    const { app, otpService } = fixture();
    await registerWithSecondPhone(app, 'race-login@example.test', '0966000111');
    const login = await otpService.begin({ channel: 'PHONE', contact: '+84966000111', purpose: 'LOGIN' });
    const duplicate = Object.assign(new Error('E11000 duplicate key error'), { code: 11000 });
    const promote = jest.spyOn(models.Contact, 'findOneAndUpdate').mockImplementationOnce(() => { throw duplicate; });
    try {
      await expect(otpService.verify({ ...login, channel: 'PHONE', contact: '+84966000111', purpose: 'LOGIN', code }))
        .rejects.toMatchObject({ status: 409, code: 'CONTACT_UNAVAILABLE' });
    } finally { promote.mockRestore(); }
    await expect(otpService.verify({ ...login, channel: 'PHONE', contact: '+84966000111', purpose: 'LOGIN', code }))
      .rejects.toMatchObject({ code: 'OTP_ALREADY_USED' });
  });

  test('MSG03: sign-up takes only mobile numbers (03, 05, 07, 08, 09)', async () => {
    const { app, sent } = fixture();
    const landline = await request(app).post('/api/v1/otp-challenges').send({ channel: 'EMAIL', contact: 'landline@example.test',
      purpose: 'REGISTER', secondaryContact: { channel: 'PHONE', contact: '0212345678' } }).expect(422);
    expect(landline.body.error.fieldErrors).toEqual({ phone: 'MSG03' });
    expect(sent).toHaveLength(0);
  });
});
