import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/environment.js';
import { connectDatabase } from '../../src/config/database.js';
import { userModel } from '../../src/models/user.model.js';
import { identityModels } from '../../src/models/identity.model.js';
import { createContactCrypto } from '../../src/services/contact-crypto.service.js';
import { provisionInitialCatalog } from '../../src/services/initial-catalog-provisioning.service.js';
import { provisionServiceDetails } from '../../src/services/service-details-provisioning.service.js';
import { provisionDemoCatalog } from '../../src/services/demo-catalog-provisioning.service.js';
import { provisionProductCatalog } from '../../src/services/product-sales/product-catalog-provisioning.service.js';

const secret = () => randomBytes(16).toString('hex');
const users = Number(process.argv[2]);
assert(process.send && process.env.NODE_ENV === 'test' && process.env.PERF_METRICS === 'true');
const mongo = await MongoMemoryReplSet.create({
  binary: { version: '8.0.34' }, replSet: { count: 1, ip: '127.0.0.1' }
});
let connection, server;
try {
  // Never inherit provider settings, application credentials or a database URI.
  const env = {
    NODE_ENV: 'test', PERF_METRICS: 'true', AUTH_ENABLED: 'true',
    MONGO_URI: mongo.getUri(), MONGO_DB: 'pwc_perf_test',
    PRODUCT_SALES_ENABLED: 'true', BOOKING_CHECKOUT_ENABLED: 'true',
    RATE_LIMIT_WINDOW_MS: '1000', RATE_LIMIT_MAX: '10000',
    OTP_HMAC_SECRET: secret(), SESSION_TOKEN_SECRET: secret(), SESSION_CSRF_SECRET: secret(),
    CONTACT_LOOKUP_SECRET: secret(), CONTACT_ENCRYPTION_KEY: secret()
  };
  const config = loadConfig(env);
  connection = await connectDatabase(config);
  const codes = new Map();
  const portOverrides = { contactDelivery: { async send({ operationId, code }) {
    codes.set(operationId, code);
    return { status: 'ACCEPTED', code: 'LOCAL_ONLY' };
  } } };
  const options = { config, connection, portOverrides, lifecycle: { draining: false }, env };
  const setup = createApp({ ...options, env: { ...env, PERF_METRICS: 'false' } });
  await provisionInitialCatalog({ connection });
  await provisionServiceDetails(connection);
  await provisionDemoCatalog({ connection });
  await provisionProductCatalog({ connection });
  server = createServer(setup).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const api = request(server);
  await api.get('/internal/perf-metrics').expect(404);
  const services = (await api.get('/api/v1/services').expect(200)).body.data.services;
  const products = (await api.get('/api/v1/products').expect(200)).body.data.items;
  assert(services.length && products.length);
  await api.get('/api/v1/services?workflowFor=' + services[0].id).expect(200);
  await api.get('/api/v1/bookings').expect(401);

  const User = userModel(connection);
  const identity = identityModels(connection);
  for (const model of [User, ...Object.values(identity)]) {
    await model.createCollection();
    await model.createIndexes();
  }
  const crypto = createContactCrypto({
    lookupSecret: config.auth.contactLookupSecret, encryptionKey: config.auth.contactEncryptionKey
  });
  const customers = await User.insertMany(Array.from({ length: users + 1 }, (_, i) => ({
    displayName: 'Perf ' + i, roles: ['CUSTOMER'], state: 'ACTIVE', fixtureKey: 'perf-' + i
  })));
  const contacts = customers.map((_, i) => 'perf' + i + '@example.test');
  await identity.Contact.insertMany(customers.map(({ _id }, i) => ({
    userId: _id, channel: 'EMAIL', state: 'VERIFIED', verifiedAt: new Date(),
    lookupKey: crypto.lookup('EMAIL', contacts[i]).lookupKey, canonicalCiphertext: crypto.encrypt(contacts[i])
  })));
  // One historical read fixture per customer. No order or checkout API is involved.
  const bookings = connection.db.collection('bookings');
  await bookings.createIndex({ customerId: 1, _id: -1 });
  await bookings.insertMany(customers.map(({ _id }) => ({
    customerId: _id, state: 'COMPLETED', createdAt: new Date(), visitIds: [],
    checkoutSnapshot: { customerVisits: [{ startAt: new Date(), snapshots: { serviceName: services[0].name } }] }
  })));

  async function challenge(contact) {
    const body = { purpose: 'LOGIN', channel: 'EMAIL', contact };
    const response = await api.post('/api/v1/otp-challenges').send(body).expect(202);
    const { challengeId } = response.body.data;
    const code = codes.get(challengeId);
    assert(code);
    codes.delete(challengeId);
    return { ...body, challengeId, code };
  }
  const login = await api.post('/api/v1/sessions').send(await challenge(contacts.pop())).expect(200);
  assert(login.body.data.authenticated);
  const history = await api.get('/api/v1/bookings').set('Cookie', login.headers['set-cookie']).expect(200);
  assert.equal(history.body.data.items.length, 1);
  const logins = [];
  for (let i = 0; i < contacts.length; i += 12) {
    logins.push(...await Promise.all(contacts.slice(i, i + 12).map(challenge)));
  }

  await new Promise(resolve => server.close(resolve));
  // Fresh counters, the normal Express stack and Mongo pool, no background jobs.
  server = createServer(createApp(options));
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  server.setTimeout(30000);
  server.listen(0, '127.0.0.1', 2048);
  await once(server, 'listening');
  if (process.connected) {
    process.send({ port: server.address().port, logins, serviceIds: services.map(s => s.id),
      products: products.length, mongoVersion: (await connection.db.admin().command({ buildInfo: 1 })).version });
    await once(process, 'disconnect');
  }
} finally {
  server?.close();
  server?.closeAllConnections();
  await connection?.close();
  await mongo.stop();
}
