import { createSessionService } from '../../src/services/session.service.js';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/environment.js';
import { requireCsrf, requireSession } from '../../src/middlewares/session.js';
import { identityModels } from '../../src/models/identity.model.js';
import { CUSTOMER_TIER_COLLECTIONS } from '../../src/models/customer-tier.model.js';
import { productSalesModels } from '../../src/models/product.model.js';
import { userModel } from '../../src/models/user.model.js';
import mongoose from 'mongoose';
import { connectDatabase } from '../../src/config/database.js';
import { createContactCrypto } from '../../src/services/contact-crypto.service.js';
import { customerProfileModule } from '../../src/routes/customer-profile.routes.js';

const SECRETS = {
  lookup: 'synthetic-customer-profile-lookup-secret-32-bytes',
  encryption: '0123456789abcdef0123456789abcdef'
};
const sessions = new Map([
  ['customer-a', { userId: 'aaaaaaaaaaaaaaaaaaaaaaaa', sessionId: 'session-a', state: 'ACTIVE', roles: ['CUSTOMER'], expiresAt: Date.now() + 3_600_000 }],
  ['customer-b', { userId: 'bbbbbbbbbbbbbbbbbbbbbbbb', sessionId: 'session-b', state: 'ACTIVE', roles: ['CUSTOMER'], expiresAt: Date.now() + 3_600_000 }],
  ['sitter', { userId: 'dddddddddddddddddddddddd', sessionId: 'session-sitter', state: 'ACTIVE', roles: ['PET_SITTER'], expiresAt: Date.now() + 3_600_000 }],
  ['admin', { userId: 'eeeeeeeeeeeeeeeeeeeeeeee', sessionId: 'session-admin', state: 'ACTIVE', roles: ['ADMIN'], expiresAt: Date.now() + 3_600_000 }],
  ['sale-staff', { userId: 'ffffffffffffffffffffffff', sessionId: 'session-sale', state: 'ACTIVE', roles: ['SALE_STAFF'], expiresAt: Date.now() + 3_600_000 }],
  ['staff', { userId: 'cccccccccccccccccccccccc', sessionId: 'session-staff', state: 'ACTIVE', roles: ['STAFF'], expiresAt: Date.now() + 3_600_000 }]
]);
let replica, connection, User, models, contactCrypto, app;

function customerRequest(name = 'customer-a') {
  return {
    'X-Synthetic-User': name,
    Host: '127.0.0.1',
    Origin: 'http://127.0.0.1',
    'X-CSRF-Token': 'synthetic-csrf'
  };
}

async function addVerifiedEmail(userId, value) {
  const canonical = contactCrypto.lookup('EMAIL', value);
  await models.Contact.create({ userId, channel: 'EMAIL',
    canonicalCiphertext: contactCrypto.encrypt(canonical.canonicalValue), lookupKey: canonical.lookupKey,
    state: 'VERIFIED', verifiedAt: new Date('2026-10-14T00:00:00.000Z') });
}

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' },
    replSet: { count: 1, storageEngine: 'wiredTiger' } });
  connection = await connectDatabase({ mongoUri: replica.getUri(), database: 'pwc_customer_profile_test', connectTimeoutMs: 3000 });
  User = userModel(connection);
  models = identityModels(connection);
  await Promise.all(Object.values(models).map(model => model.syncIndexes()));
  contactCrypto = createContactCrypto({ lookupSecret: SECRETS.lookup, encryptionKey: SECRETS.encryption });
  const config = loadConfig({ NODE_ENV: 'test', MONGO_URI: replica.getUri(), MONGO_DB: 'pwc_customer_profile_test', RATE_LIMIT_MAX: '1000' });
  app = createApp({ config, connection, lifecycle: { draining: false },
    portOverrides: { session: {
      authenticate: async req => sessions.get(req.get('X-Synthetic-User')) ?? null,
      verifyCsrf: async (_actor, token) => token === 'synthetic-csrf'
    } },
    moduleFactories: [({ ports }) => customerProfileModule({ connection, contactCrypto,
      requireAuthenticated: requireSession(ports.session), requireCsrf: requireCsrf(ports.session) })]
  });
}, 600000);

beforeEach(async () => {
  await Promise.all(Object.values(models).map(model => model.deleteMany({})));
  await User.deleteMany({});
  await connection.db.collection(CUSTOMER_TIER_COLLECTIONS.tiers).deleteMany({});
  await connection.db.collection(CUSTOMER_TIER_COLLECTIONS.policies).deleteMany({});
  await connection.db.collection('bookings').deleteMany({});
  await connection.db.collection('groomingappointments').deleteMany({});
  await productSalesModels(connection).ProductCustomerRefusal.deleteMany({});
  await User.create([
    { _id: sessions.get('customer-a').userId, displayName: 'Linh Customer', roles: ['CUSTOMER'], state: 'ACTIVE', authEpoch: 0, version: 0 },
    { _id: sessions.get('customer-b').userId, displayName: 'Minh Customer', roles: ['CUSTOMER'], state: 'ACTIVE', authEpoch: 0, version: 0 },
    { _id: sessions.get('staff').userId, displayName: 'Staff User', roles: ['STAFF'], state: 'ACTIVE', authEpoch: 0, version: 0 }
  ]);
  await addVerifiedEmail(sessions.get('customer-a').userId, 'linh@example.test');
  await addVerifiedEmail(sessions.get('customer-b').userId, 'minh@example.test');
});

afterAll(async () => { await connection?.close(); await replica?.stop(); }, 30000);

describe('P14 customer profile service against isolated MongoDB', () => {
  test('reveals only the signed-in owner verified contact on demand', async () => {
    const phone = contactCrypto.lookup('PHONE', '+84912345678');
    await models.Contact.create({ userId: sessions.get('customer-a').userId, channel: 'PHONE',
      canonicalCiphertext: contactCrypto.encrypt(phone.canonicalValue), lookupKey: phone.lookupKey,
      state: 'VERIFIED', verifiedAt: new Date('2026-10-14T00:00:00.000Z') });
    const path = '/api/v1/me/profile/contacts/';
    const masked = await request(app).get('/api/v1/me/profile').set(customerRequest()).expect(200);
    expect(JSON.stringify(masked.body)).not.toContain('linh@example.test');
    const email = await request(app).get(`${path}EMAIL`).set(customerRequest()).expect(200);
    expect(email.body.data).toEqual({ channel: 'EMAIL', value: 'linh@example.test' });
    expect(email.headers['cache-control']).toBe('private, no-store');
    const phoneResponse = await request(app).get(`${path}PHONE`).set(customerRequest()).expect(200);
    expect(phoneResponse.body.data).toEqual({ channel: 'PHONE', value: '+84912345678' });
    expect((await request(app).get(`${path}EMAIL`).set(customerRequest('customer-b')).expect(200)).body.data.value)
      .toBe('minh@example.test');
    await request(app).get(`${path}OTHER`).set(customerRequest()).expect(404);
    await request(app).get(`${path}EMAIL`).expect(401);
  });
  test('preserves the legacy name, stores explicit personal fields and rejects a stale write', async () => {
    const path = '/api/v1/me/profile';
    const { data: initial } = (await request(app).get(path).set(customerRequest()).expect(200)).body;
    expect(initial).toMatchObject({ displayName: 'Linh Customer', familyAndMiddleName: null, givenName: null, birthDate: null, gender: null });
    const fields = { familyAndMiddleName: 'Nguyễn  Ngọc', givenName: 'An Nhiên', birthDate: '2000-02-29', gender: 'UNDISCLOSED', expectedVersion: 0 };
    await request(app).patch(path).set(customerRequest()).send({ ...fields, birthDate: '1899-12-31' }).expect(422);
    await request(app).patch(path).set(customerRequest()).send({ ...fields, birthDate: '2001-02-29' }).expect(422);
    await request(app).patch(path).set(customerRequest()).send(fields).expect(200);
    await request(app).patch(path).set(customerRequest()).send(fields).expect(409);
    const { data } = (await request(app).get(path).set(customerRequest()).expect(200)).body;
    expect(data).toMatchObject({ displayName: 'Nguyễn Ngọc An Nhiên', familyAndMiddleName: 'Nguyễn Ngọc', givenName: 'An Nhiên',
      birthDate: '2000-02-29', gender: 'UNDISCLOSED', version: 1 });
    await request(app).patch(path).set(customerRequest()).send({ birthDate: null, gender: null, expectedVersion: 1 }).expect(200);
    const renamed = await request(app).patch(path).set(customerRequest())
      .send({ displayName: 'Trần Minh Bình', expectedVersion: 2 }).expect(200);
    expect(renamed.body.data).toMatchObject({ displayName: 'Trần Minh Bình', familyAndMiddleName: null, givenName: null, version: 3 });
    const reloaded = await request(app).get(path).set(customerRequest()).expect(200);
    expect(reloaded.body.data).toMatchObject({ displayName: 'Trần Minh Bình', familyAndMiddleName: null, givenName: null });

  });

  test('uses a separate owner-only Pet Sitter profile capability', async () => {
    await User.create({ _id: sessions.get('sitter').userId, displayName: 'Sitter demo', roles: ['PET_SITTER'], state: 'ACTIVE' });
    const path = '/api/v1/me/sitter-personal-profile';
    await request(app).get('/api/v1/me/profile').set(customerRequest('sitter')).expect(403);
    await request(app).get(path).set(customerRequest()).expect(403);
    await request(app).patch(path).set(customerRequest('staff')).send({ gender: 'OTHER', expectedVersion: 0 }).expect(403);
    const { data } = (await request(app).patch(path).set(customerRequest('sitter'))
      .send({ birthDate: '1998-07-03', expectedVersion: 0 }).expect(200)).body;
    expect(data).toMatchObject({ displayName: 'Sitter demo', birthDate: '1998-07-03', version: 1 });
  });
  test.each([
    ['admin', 'ADMIN', 'staff'], ['staff', 'STAFF', 'admin'],
    ['sale-staff', 'SALE_STAFF', 'staff'], ['sitter', 'PET_SITTER', 'staff']
  ])('%s can edit other personal fields but cannot change its name', async (name, role, wrongRole) => {
    const actorId = sessions.get(name).userId;
    if (role !== 'STAFF') await User.create({ _id: actorId, displayName: 'Legacy Name', roles: [role], state: 'ACTIVE' });
    const path = '/api/v1/me/' + name + '-personal-profile';
    await request(app).get(path).expect(401);
    await request(app).get(path).set(customerRequest(wrongRole)).expect(403);
    const fields = { birthDate: '2000-02-29', gender: 'OTHER', expectedVersion: 0 };
    await request(app).patch(path).send(fields).expect(401);
    await request(app).patch(path).set(customerRequest(wrongRole)).send(fields).expect(403);
    const withCsrf = customerRequest(name);
    const withoutCsrf = { ...withCsrf, 'X-CSRF-Token': 'invalid' };
    await request(app).patch(path).set(withoutCsrf).send(fields).expect(403);
    await request(app).patch(path).set(withCsrf).send({ ...fields, userId: sessions.get('customer-a').userId }).expect(422);
    await request(app).patch(path).set(withCsrf).send({ ...fields, roles: ['ADMIN'] }).expect(422);
    const readStoredProfile = () => User.findById(actorId).select('+familyAndMiddleName +givenName +birthDate +gender').lean();
    const before = await readStoredProfile();
    for (const nameFields of [{ familyAndMiddleName: 'Nguyễn' }, { givenName: 'An' },
      { familyAndMiddleName: 'Nguyễn', givenName: 'An' }, { displayName: 'Nguyễn An' }]) {
      await request(app).patch(path).set(withCsrf).send({ ...fields, ...nameFields }).expect(403);
      expect(await readStoredProfile()).toEqual(before);
    }
    await request(app).patch(path).set(withCsrf).send(fields).expect(200);
    await request(app).patch(path).set(withCsrf).send(fields).expect(409);
    const result = await request(app).get(path).set(withCsrf).expect(200);
    expect(result.headers['cache-control']).toBe('private, no-store');
    expect(result.body.data).toMatchObject({
      id: actorId, displayName: before.displayName, version: 1, birthDate: fields.birthDate, gender: fields.gender
    });
    expect(result.body.data).not.toHaveProperty('roles');
    expect(await User.findById(actorId).select('roles').lean()).toMatchObject({ roles: [role] });
    expect(await User.findById(sessions.get('customer-a').userId).select('displayName').lean()).toMatchObject({ displayName: 'Linh Customer' });
  });

  test('returns only the authenticated customer projection and masks verified contacts', async () => {
    const response = await request(app).get('/api/v1/me/profile').set(customerRequest()).expect(200);
    expect(response.body.data).toMatchObject({
      id: sessions.get('customer-a').userId,
      displayName: 'Linh Customer',
      version: 0,
      contacts: [{ channel: 'EMAIL', maskedValue: 'li•••nh@example.test' }]
    });
    expect(JSON.stringify(response.body)).not.toContain('linh@example.test');
    expect(response.body.data).not.toHaveProperty('roles');
    expect(response.body.data).not.toHaveProperty('authEpoch');
  });

  test('requires an active customer session and CSRF for writes', async () => {
    await request(app).get('/api/v1/me/profile').expect(401);
    await request(app).get('/api/v1/me/profile').set(customerRequest('staff')).expect(403);
    await request(app).patch('/api/v1/me/profile')
      .set({ 'X-Synthetic-User': 'customer-a', Host: '127.0.0.1', Origin: 'http://127.0.0.1' })
      .send({ displayName: 'Changed Name', expectedVersion: 0 }).expect(403);
  });

  test('normalizes and updates only the session owner with optimistic versioning', async () => {
    const response = await request(app).patch('/api/v1/me/profile').set(customerRequest())
      .send({ displayName: '  Lê   Văn\tAn  ', expectedVersion: 0 }).expect(200);
    expect(response.body.data).toMatchObject({ displayName: 'Lê Văn An', version: 1 });
    expect(await User.findById(sessions.get('customer-a').userId).select('displayName version').lean())
      .toMatchObject({ displayName: 'Lê Văn An', version: 1 });
    expect(await User.findById(sessions.get('customer-b').userId).select('displayName version').lean())
      .toMatchObject({ displayName: 'Minh Customer', version: 0 });
  });

  test('rejects missing fields, unsupported fields, invalid names and stale versions', async () => {
    await request(app).patch('/api/v1/me/profile').set(customerRequest())
      .send({ displayName: '   ', expectedVersion: 0 }).expect(422);
    await request(app).patch('/api/v1/me/profile').set(customerRequest())
      .send({ displayName: 'Allowed Name', roles: ['ADMIN'], expectedVersion: 0 }).expect(422);
    await request(app).patch('/api/v1/me/profile').set(customerRequest())
      .send({ displayName: 'Allowed Name' }).expect(422);
    await request(app).patch('/api/v1/me/profile').set(customerRequest())
      .send({ displayName: 'New Name', expectedVersion: 1 }).expect(409);
    expect(await User.findById(sessions.get('customer-a').userId).select('displayName roles version').lean())
      .toMatchObject({ displayName: 'Linh Customer', roles: ['CUSTOMER'], version: 0 });
  });

  test('serializes concurrent edits and exposes a version conflict instead of overwriting', async () => {
    const results = await Promise.all([
      request(app).patch('/api/v1/me/profile').set(customerRequest()).send({ displayName: 'First Name', expectedVersion: 0 }),
      request(app).patch('/api/v1/me/profile').set(customerRequest()).send({ displayName: 'Second Name', expectedVersion: 0 })
    ]);
    expect(results.map(result => result.status).sort()).toEqual([200, 409]);
    expect(await User.findById(sessions.get('customer-a').userId).select('version').lean()).toMatchObject({ version: 1 });
  });

  test('fails closed on unreadable contact ciphertext without returning stored values', async () => {
    await models.Contact.updateOne({ userId: sessions.get('customer-a').userId }, { $set: { canonicalCiphertext: 'invalid' } });
    const response = await request(app).get('/api/v1/me/profile').set(customerRequest()).expect(503);
    expect(response.body.error.code).toBe('PROFILE_UNAVAILABLE');
    expect(JSON.stringify(response.body)).not.toContain('invalid');
  });

  describe('UC-11 and GBR-42 customer membership tier on /api/v1/me/profile', () => {
    const approvedPolicy = {
      _id: 'current',
      version: 3,
      state: 'APPROVED',
      approvedAt: new Date('2026-11-15T00:00:00.000Z'),
      approvedBy: 'synthetic-owner',
      approvalReference: 'synthetic-prof11-policy',
      thresholds: { MEMBER: 0, SILVER: 1_800_000, GOLD: 6_200_000 },
      discountsBps: { MEMBER: 0, SILVER: 400, GOLD: 700 }
    };

    test('returns tier: null when no approved policy exists or policy is DRAFT', async () => {
      const noPolicy = await request(app).get('/api/v1/me/profile').set(customerRequest()).expect(200);
      expect(noPolicy.body.data.tier).toBeNull();

      await connection.db.collection(CUSTOMER_TIER_COLLECTIONS.policies).insertOne({
        ...approvedPolicy,
        state: 'DRAFT'
      });
      const draftPolicy = await request(app).get('/api/v1/me/profile').set(customerRequest()).expect(200);
      expect(draftPolicy.body.data.tier).toBeNull();
    });

    test('returns default MEMBER and stored SILVER tiers with all three tiers from the active policy', async () => {
      await connection.db.collection(CUSTOMER_TIER_COLLECTIONS.policies).insertOne(approvedPolicy);
      await connection.db.collection(CUSTOMER_TIER_COLLECTIONS.tiers).insertOne({
        _id: new mongoose.Types.ObjectId(sessions.get('customer-b').userId),
        tier: 'SILVER'
      });

      const member = await request(app).get('/api/v1/me/profile').set(customerRequest('customer-a')).expect(200);
      expect(member.body.data.tier).toEqual({
        code: 'MEMBER',
        discountBps: 0,
        policyVersion: 3,
        discountBlocked: false,
        tiers: [
          { code: 'MEMBER', minSpendVnd: 0, discountBps: 0 },
          { code: 'SILVER', minSpendVnd: 1_800_000, discountBps: 400 },
          { code: 'GOLD', minSpendVnd: 6_200_000, discountBps: 700 }
        ]
      });

      const silver = await request(app).get('/api/v1/me/profile').set(customerRequest('customer-b')).expect(200);
      expect(silver.body.data.tier).toEqual({
        code: 'SILVER',
        discountBps: 400,
        policyVersion: 3,
        discountBlocked: false,
        tiers: [
          { code: 'MEMBER', minSpendVnd: 0, discountBps: 0 },
          { code: 'SILVER', minSpendVnd: 1_800_000, discountBps: 400 },
          { code: 'GOLD', minSpendVnd: 6_200_000, discountBps: 700 }
        ]
      });
    });

    test('flags discountBlocked for GBR-36 prepaid-only and GBR-11 unpaid grooming while ignoring legacy OVERDUE bookings', async () => {
      const customerBId = new mongoose.Types.ObjectId(sessions.get('customer-b').userId);
      await connection.db.collection(CUSTOMER_TIER_COLLECTIONS.policies).insertOne(approvedPolicy);
      await connection.db.collection(CUSTOMER_TIER_COLLECTIONS.tiers).insertOne({ _id: customerBId, tier: 'SILVER' });

      const { ProductCustomerRefusal } = productSalesModels(connection);
      await ProductCustomerRefusal.create([
        { customerId: customerBId, orderId: new mongoose.Types.ObjectId(), reason: 'REFUSED_DELIVERY', occurredAt: new Date() },
        { customerId: customerBId, orderId: new mongoose.Types.ObjectId(), reason: 'REFUSED_DELIVERY', occurredAt: new Date() },
        { customerId: customerBId, orderId: new mongoose.Types.ObjectId(), reason: 'REFUSED_DELIVERY', occurredAt: new Date() }
      ]);

      const blockedByRefusal = await request(app).get('/api/v1/me/profile').set(customerRequest('customer-b')).expect(200);
      expect(blockedByRefusal.body.data.tier).toMatchObject({
        code: 'SILVER',
        discountBps: 400,
        discountBlocked: true
      });
      const unaffectedCustomer = await request(app).get('/api/v1/me/profile').set(customerRequest('customer-a')).expect(200);
      expect(unaffectedCustomer.body.data.tier).toMatchObject({ code: 'MEMBER', discountBlocked: false });

      await ProductCustomerRefusal.deleteMany({});
      await connection.db.collection('groomingappointments').insertOne({
        customerId: customerBId,
        handedBackAt: new Date('2026-11-28T10:00:00.000Z'),
        pricing: { totalVnd: 250_000 },
        payment: { amountVnd: 100_000 }
      });

      const blockedByGrooming = await request(app).get('/api/v1/me/profile').set(customerRequest('customer-b')).expect(200);
      expect(blockedByGrooming.body.data.tier).toMatchObject({
        code: 'SILVER',
        discountBps: 400,
        discountBlocked: true
      });

      await connection.db.collection('groomingappointments').updateOne(
        { customerId: customerBId },
        { $set: { payment: { amountVnd: 250_000 } } }
      );
      await connection.db.collection('bookings').insertOne({
        customerId: customerBId,
        paymentState: 'OVERDUE',
        state: 'OVERDUE'
      });

      const legacyOverdueNotBlocked = await request(app).get('/api/v1/me/profile').set(customerRequest('customer-b')).expect(200);
      expect(legacyOverdueNotBlocked.body.data.tier).toMatchObject({
        code: 'SILVER',
        discountBps: 400,
        discountBlocked: false
      });
    });

    test('denies unauthenticated or non-customer access and omits tier from non-customer personal profiles', async () => {
      await connection.db.collection(CUSTOMER_TIER_COLLECTIONS.policies).insertOne(approvedPolicy);
      await request(app).get('/api/v1/me/profile').expect(401);
      await request(app).get('/api/v1/me/profile').set(customerRequest('staff')).expect(403);

      const staffProfile = await request(app).get('/api/v1/me/staff-personal-profile').set(customerRequest('staff')).expect(200);
      expect(staffProfile.body.data).not.toHaveProperty('tier');
    });
  });

  describe('UC-11 emergency contact validation and persistence', () => {
    test('saves valid emergency contact, validates partial or malformed input, and clears when emptied', async () => {
      const path = '/api/v1/me/profile';

      const partial = await request(app).patch(path).set(customerRequest())
        .send({ emergencyContact: { name: 'Nguyễn Minh', phone: '', relationship: '' }, expectedVersion: 0 })
        .expect(422);
      expect(partial.body.error.fieldErrors).toEqual({
        'emergencyContact.phone': 'MSG01',
        'emergencyContact.relationship': 'MSG01'
      });

      const badPhone = await request(app).patch(path).set(customerRequest())
        .send({ emergencyContact: { name: 'Nguyễn Minh', phone: '+84912345678', relationship: 'SPOUSE' }, expectedVersion: 0 })
        .expect(422);
      expect(badPhone.body.error.fieldErrors).toEqual({ 'emergencyContact.phone': 'MSG03' });

      const badName = await request(app).patch(path).set(customerRequest())
        .send({ emergencyContact: { name: 'A1', phone: '0912345678', relationship: 'PARENT' }, expectedVersion: 0 })
        .expect(422);
      expect(badName.body.error.fieldErrors).toEqual({ 'emergencyContact.name': 'MSG12' });

      const badRel = await request(app).patch(path).set(customerRequest())
        .send({ emergencyContact: { name: 'Nguyễn Minh', phone: '0912345678', relationship: 'UNKNOWN_REL' }, expectedVersion: 0 })
        .expect(422);
      expect(badRel.body.error.fieldErrors).toEqual({ 'emergencyContact.relationship': 'INVALID' });

      const saved = await request(app).patch(path).set(customerRequest())
        .send({
          familyAndMiddleName: 'Nguyễn Thị',
          givenName: 'Linh',
          emergencyContact: { name: 'Nguyễn Minh', phone: '0912345678', relationship: 'SPOUSE' },
          expectedVersion: 0
        })
        .expect(200);
      expect(saved.body.data).toMatchObject({
        displayName: 'Nguyễn Thị Linh',
        emergencyContact: { name: 'Nguyễn Minh', phone: '0912345678', relationship: 'SPOUSE' },
        version: 1
      });

      const unchanged = await request(app).patch(path).set(customerRequest())
        .send({
          emergencyContact: { name: 'Nguyễn Minh', phone: '0912345678', relationship: 'SPOUSE' },
          expectedVersion: 1
        })
        .expect(200);
      expect(unchanged.body.data.version).toBe(1);

      const cleared = await request(app).patch(path).set(customerRequest())
        .send({
          emergencyContact: { name: '', phone: '', relationship: '' },
          expectedVersion: 1
        })
        .expect(200);
      expect(cleared.body.data.emergencyContact).toBeNull();
      expect(cleared.body.data.version).toBe(2);
    });
  });
});


test('actual runtime uses signed session cookie, ownership and CSRF without injected module or synthetic headers', async () => {
  const tokenSecret = 'synthetic-profile-runtime-token-secret-32';
  const csrfSecret = 'synthetic-profile-runtime-csrf-secret-32';
  const config = loadConfig({ NODE_ENV: 'test', MONGO_URI: replica.getUri(), MONGO_DB: 'pwc_customer_profile_test',
    AUTH_ENABLED: 'true', SESSION_TOKEN_SECRET: tokenSecret, SESSION_CSRF_SECRET: csrfSecret,
    OTP_HMAC_SECRET: 'synthetic-profile-runtime-otp-secret-32', CONTACT_LOOKUP_SECRET: SECRETS.lookup,
    CONTACT_ENCRYPTION_KEY: SECRETS.encryption });
  const runtime = createApp({ config, connection, lifecycle: { draining: false }, env: {} });
  const sessionService = createSessionService({ connection, tokenSecret, csrfSecret });
  async function issue(userId) {
    const user = await User.findById(userId);
    let issued;
    await connection.transaction(async session => { issued = await sessionService.issueInTransaction(user, session); });
    return issued;
  }
  const customer = await issue(sessions.get('customer-a').userId);
  const cookie = `pwc_session=${customer.token}`;
  await request(runtime).get('/api/v1/me/profile').set(customerRequest()).expect(401);
  const view = await request(runtime).get('/api/v1/me/profile').set('Cookie', cookie).expect(200);
  expect(view.body.data.id).toBe(sessions.get('customer-a').userId);
  expect(view.headers['cache-control']).toBe('private, no-store');
  expect(JSON.stringify(view.body)).not.toContain('linh@example.test');
  await request(runtime).patch('/api/v1/me/profile').set('Cookie', cookie)
    .send({ displayName: 'Runtime Name', expectedVersion: 0 }).expect(403);
  const save = input => request(runtime).patch('/api/v1/me/profile').set('Cookie', cookie)
    .set('X-CSRF-Token', customer.csrfToken).set('Origin', 'http://127.0.0.1').set('Host', '127.0.0.1').send(input);
  await save({ displayName: 'Runtime Name', expectedVersion: 0, userId: sessions.get('customer-b').userId }).expect(422);
  await save({ displayName: 'Runtime Name', expectedVersion: 0 }).expect(200);
  await save({ displayName: 'Stale Update', expectedVersion: 0 }).expect(409);
  expect((await User.findById(sessions.get('customer-b').userId)).displayName).toBe('Minh Customer');
  const staff = await issue(sessions.get('staff').userId);
  await request(runtime).get('/api/v1/me/profile').set('Cookie', `pwc_session=${staff.token}`).expect(403);
  await User.updateOne({ _id: sessions.get('customer-a').userId }, { $set: { state: 'LOCKED' }, $inc: { authEpoch: 1 } });
  await request(runtime).get('/api/v1/me/profile').set('Cookie', cookie).expect(401);
});
