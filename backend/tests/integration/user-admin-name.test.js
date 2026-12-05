import { afterAll, beforeAll, beforeEach, expect, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import request from 'supertest';
import { startRuntime } from '../../src/runtime.js';
import { userModel } from '../../src/models/user.model.js';
import { createSessionService } from '../../src/services/session.service.js';

const origin = { Host: '127.0.0.1', Origin: 'http://127.0.0.1' };
const editableRoles = ['PET_SITTER', 'STAFF', 'SALE_STAFF'];
const allRoles = [...editableRoles, 'CUSTOMER', 'ADMIN'];
let replica, runtime, User, sessions;
const accounts = new Map();

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  runtime = await startRuntime({ env: {
    NODE_ENV: 'test', PORT: '0', MONGO_URI: replica.getUri(), MONGO_DB: 'user_admin_name_test',
    AUTH_ENABLED: 'true', OTP_HMAC_SECRET: 'o'.repeat(32), SESSION_TOKEN_SECRET: 't'.repeat(32),
    SESSION_CSRF_SECRET: 'c'.repeat(32), CONTACT_LOOKUP_SECRET: 'l'.repeat(32), CONTACT_ENCRYPTION_KEY: 'e'.repeat(32)
  } });
  User = userModel(runtime.connection);
  sessions = createSessionService({ connection: runtime.connection, tokenSecret: 't'.repeat(32), csrfSecret: 'c'.repeat(32) });
}, 600000);

beforeEach(async () => {
  await User.deleteMany({});
  for (const role of allRoles) {
    const user = await User.create({
      displayName: 'Nguyễn An', familyAndMiddleName: 'Nguyễn', givenName: 'An', roles: [role], state: 'ACTIVE'
    });
    const issued = await runtime.connection.transaction(session => sessions.issueInTransaction(user, session));
    accounts.set(role, { id: user.id, headers: { ...origin, Cookie: 'pwc_session=' + issued.token, 'X-CSRF-Token': issued.csrfToken } });
  }
});

afterAll(async () => { await runtime?.stop(); await replica?.stop(); }, 30000);

function save(targetRole, body, headers = accounts.get('ADMIN').headers) {
  return request(runtime.server).post(`/api/v1/users/${accounts.get(targetRole).id}/name-corrections`).set(headers).send(body);
}

function stored(role) {
  return User.findById(accounts.get(role).id).select('+familyAndMiddleName +givenName').lean();
}

test.each(editableRoles)('Admin corrects the full name of %s and both profile readers see it', async role => {
  const response = await save(role, { fullName: '  Trần  Hoài  ', expectedVersion: 0 }).expect(200);
  expect(response.body.data).toMatchObject({ userId: accounts.get(role).id, fullName: 'Trần Hoài', version: 1 });
  expect(await stored(role)).toMatchObject({ displayName: 'Trần Hoài', version: 1, roles: [role], authEpoch: 0 });
  const detail = await request(runtime.server).get(`/api/v1/users/${accounts.get(role).id}`).set(accounts.get('ADMIN').headers).expect(200);
  expect(detail.body.data).toMatchObject({ displayName: 'Trần Hoài', fullName: 'Trần Hoài', version: 1 });
  const path = { PET_SITTER: 'sitter', STAFF: 'staff', SALE_STAFF: 'sale-staff' }[role];
  const personal = await request(runtime.server).get(`/api/v1/me/${path}-personal-profile`).set(accounts.get(role).headers).expect(200);
  expect(personal.body.data).toMatchObject({ displayName: 'Trần Hoài', version: 1 });
});

test('requires Admin and CSRF, with read-only Customer and Admin targets', async () => {
  const body = { fullName: 'Trần Hoài', expectedVersion: 0 };
  await save('STAFF', body, origin).expect(401);
  for (const role of [...editableRoles, 'CUSTOMER']) await save('STAFF', body, accounts.get(role).headers).expect(403);
  const { Cookie } = accounts.get('ADMIN').headers;
  await save('STAFF', body, { ...origin, Cookie }).expect(403);
  for (const role of ['CUSTOMER', 'ADMIN']) await save(role, body).expect(403);
  for (const role of allRoles) expect(await stored(role)).toMatchObject({ displayName: 'Nguyễn An', version: 0 });
});

test('validates the required full name at 1, 2, 50 and 51 characters, digits and symbols', async () => {
  for (const fullName of ['', ' ', 'Á', 'Á'.repeat(51), 'An 2', 'An!']) {
    await save('STAFF', { fullName, expectedVersion: 0 }).expect(422)
      .expect(res => expect(res.body.error.code).toBe('MSG12'));
  }
  expect(await stored('STAFF')).toMatchObject({ displayName: 'Nguyễn An', version: 0 });
  await save('STAFF', { fullName: 'Án', expectedVersion: 0 }).expect(200);
  await save('STAFF', { fullName: 'Á'.repeat(50), expectedVersion: 1 }).expect(200);
  expect(await stored('STAFF')).toMatchObject({ displayName: 'Á'.repeat(50), version: 2 });
});

test('same-version saves from two tabs and a repeated request write the target only once', async () => {
  const first = { fullName: 'Trần Hoài', expectedVersion: 0 };
  const second = { fullName: 'Phạm Bảo', expectedVersion: 0 };
  const results = await Promise.all([save('STAFF', first), save('STAFF', second)]);
  expect(results.map(result => result.status).sort()).toEqual([200, 409]);
  const winner = results.find(result => result.status === 200).body.data;
  await save('STAFF', { ...first, fullName: winner.fullName }).expect(409);
  expect(await stored('STAFF')).toMatchObject({ displayName: winner.fullName, version: 1 });
});
