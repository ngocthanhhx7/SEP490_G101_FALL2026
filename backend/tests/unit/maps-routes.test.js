import { createApp } from '../../src/app.js';
import { test, expect, jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import { mapsRuntimeModule } from '../../src/routes/maps.routes.js';
import { errorHandler, requestId } from '../../src/middlewares/http.js';

test('maps search requires active session and CSRF, has private responses and a per-account provider budget', async () => {
  const service = { search: jest.fn(async () => ({ provider: 'GOOGLE', items: [] })) };
  const sessionService = {
    authenticate: async req => req.get('x-test-actor') ? { userId: req.get('x-test-actor'), roles: ['CUSTOMER'], state: 'ACTIVE', expiresAt: Date.now() + 60000 } : null,
    verifyCsrf: async (_actor, token) => token === 'synthetic-csrf'
  };
  const module = mapsRuntimeModule({ config: { auth: { enabled: true } }, env: { MAPS_ENABLED: 'true' }, sessionService, service });
  const app = express(); app.use(express.json(), requestId); app.use(module.mount, module.router); app.use(errorHandler(() => {}));
  const path = '/api/v1/maps/search';
  const post = () => request(app).post(path).set('Host', 'localhost').set('Origin', 'http://localhost');
  await post().send({ query: 'Hanoi' }).expect(401);
  await post().set('x-test-actor', 'customer-a').send({ query: 'Hanoi' }).expect(403);
  expect(service.search).not.toHaveBeenCalled();
  for (let index = 0; index < 10; index++) await post().set('x-test-actor', 'customer-a').set('x-csrf-token', 'synthetic-csrf')
    .send({ query: 'Hanoi' }).expect(200).expect('Cache-Control', 'private, no-store');
  await post().set('x-test-actor', 'customer-a').set('x-csrf-token', 'synthetic-csrf').send({ query: 'Hanoi' }).expect(429);
  await post().set('x-test-actor', 'customer-b').set('x-csrf-token', 'synthetic-csrf').send({ query: 'Hanoi' }).expect(200);
  expect(service.search).toHaveBeenCalledTimes(11);
});

test('maps is opt-in and does not mount without authentication', () => {
  expect(mapsRuntimeModule({ config: {}, env: { MAPS_ENABLED: 'true' } })).toBeNull();
  expect(mapsRuntimeModule({ config: { auth: { enabled: true } } })).toBeNull();
});
test('Sale Staff can search and resolve a map location while unauthorized roles cannot', async () => {
  const service = {
    search: jest.fn(async () => ({ provider: 'GOOGLE', items: [] })),
    resolve: jest.fn(async () => ({ label: 'Synthetic place', coordinates: [105.85, 21.03] })),
    reverse: jest.fn(async () => ({ label: 'Synthetic place', coordinates: [105.85, 21.03], commune: 'Xã Mẫu', areaCode: null }))
  };
  const sessionService = {
    authenticate: async req => req.get('x-test-role')
      ? { userId: 'synthetic-staff', roles: [req.get('x-test-role')], state: 'ACTIVE', expiresAt: Date.now() + 60000 }
      : null,
    verifyCsrf: async (_actor, token) => token === 'synthetic-csrf'
  };
  const module = mapsRuntimeModule({ config: { auth: { enabled: true } },
    env: { MAPS_ENABLED: 'true' }, sessionService, service });
  const app = express(); app.use(express.json(), requestId); app.use(module.mount, module.router); app.use(errorHandler(() => {}));
  const post = (role, path, body) => request(app).post('/api/v1/maps' + path)
    .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-test-role', role)
    .set('x-csrf-token', 'synthetic-csrf').send(body);
  await post('SALE_STAFF', '/search', { query: 'Synthetic place' }).expect(200);
  await post('SALE_STAFF', '/places/resolve', { provider: 'GOOGLE', refId: 'synthetic' }).expect(200);
  await post('PET_SITTER', '/search', { query: 'Synthetic place' }).expect(200);
  await post('CUSTOMER', '/reverse', { coordinates: [105.85, 21.03] }).expect(200).expect('Cache-Control', 'private, no-store');
  await post('GUEST', '/reverse', { coordinates: [105.85, 21.03] }).expect(401);
  await post('GUEST', '/search', { query: 'Synthetic place' }).expect(401);
  expect(service.search).toHaveBeenCalledTimes(2);
  expect(service.resolve).toHaveBeenCalledTimes(1);
  expect(service.reverse).toHaveBeenCalledTimes(1);
});

test('map rendering requires a session but no CSRF for read-only resources; keeps the search budget separate', async () => {
  const renderService = { resource: jest.fn(async () => ({ body: Buffer.from('{}'), type: 'application/json' })) };
  const sessionService = { verifyCsrf: async () => false, authenticate: async req => req.get('x-test-actor') ? { userId: 'a', roles: ['CUSTOMER'], state: 'ACTIVE', expiresAt: Date.now() + 60000 } : null };
  const module = mapsRuntimeModule({ config: { auth: { enabled: true } }, env: { MAPS_ENABLED: 'true' }, sessionService, renderService });
  const app = express(); app.use(requestId); app.use(module.mount, module.router); app.use(errorHandler(() => {}));
  const path = '/api/v1/maps/render/maps/styles/tm/style.json';
  await request(app).get(path).expect(401);
  await request(app).get(path).set('x-test-actor', 'a').expect(200).expect('Cache-Control', 'private, no-store');
  expect(renderService.resource).toHaveBeenCalledWith('/maps/styles/tm/style.json', expect.any(Object));
});

test('render traffic has its own IP budget while search shares the general limit', async () => {
  const app = createApp({ config: { trustProxyHops: 0, rateLimitWindowMs: 60000,
    rateLimitMax: 1, auth: { enabled: false } }, connection: {}, lifecycle: {}, env: {}, moduleFactories: [] });
  const asset = '/api/v1/maps/render/maps/test';
  await request(app).get(asset).expect(404);
  await request(app).get(asset).expect(404);
  await request(app).post('/api/v1/maps/search').expect(404);
  await request(app).get('/api/v1/me').expect(429);
  await request(app).get(asset).expect(404);
});
