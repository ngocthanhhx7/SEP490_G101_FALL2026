import { beforeAll, afterAll, beforeEach, describe, test, expect } from '@jest/globals';
import { createServer } from 'node:http';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import express from 'express';
import sharp from 'sharp';
import { productPhotoModels } from '../../src/models/product-photo.model.js';
import request from 'supertest';
import { productSalesRuntimeModules } from '../../src/routes/product-sales.routes.js';
import { provisionProductCatalog } from '../../src/services/product-sales/product-catalog-provisioning.service.js';
import { productSalesModels } from '../../src/models/product.model.js';
import { requestId, errorHandler } from '../../src/middlewares/http.js';
import { registerModules } from '../../src/routes/module-registry.js';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/environment.js';

const oid = () => new mongoose.Types.ObjectId();
const actors = {
  admin: { userId: String(oid()), roles: ['ADMIN'], state: 'ACTIVE' },
  customer: { userId: String(oid()), roles: ['CUSTOMER'], state: 'ACTIVE' },
  staff: { userId: String(oid()), roles: ['STAFF'], state: 'ACTIVE' },
  sitter: { userId: String(oid()), roles: ['PET_SITTER'], state: 'ACTIVE' }
};
const ADMIN_PRODUCTS = '/api/v1/admin/products';
// Synthetic keys only; the product routes share a runtime with the order routes, which need them.
const CONTACT_KEYS = { contactLookupSecret: 'synthetic-contact-lookup-secret-0123', contactEncryptionKey: 'synthetic-contact-encryption-key' };
let replica, connection, server, base, models;
const idem = (() => { let n = 0; return () => `synthetic-key-${String(++n).padStart(6, '0')}`; })();

const api = (who) => {
  const call = (method, path) => {
    const req = request(base)[method](path);
    if (who) req.set('x-test-actor', who);
    if (method !== 'get') req.set('Origin', base).set('X-CSRF-Token', 'synthetic-csrf');
    return req;
  };
  return { get: (p) => call('get', p), post: (p) => call('post', p), put: (p) => call('put', p), patch: (p) => call('patch', p), delete: (p) => call('delete', p) };
};
const admin = api('admin');
const valid = (over = {}) => ({ name: 'Synthetic bone toy', category: 'ACCESSORY', petType: 'DOG', sellingPrice: 80000, ...over });
const create = (body = valid()) => admin.post(ADMIN_PRODUCTS).send(body);
const byCode = (code) => models.Product.findOne({ code }).lean();
const publicCodes = async (query = '') => (await api().get(`/api/v1/products${query}`).expect(200)).body.data.items.map((item) => item.code);
const placePickup = async (code, quantity) => {
  const product = await byCode(code);
  await api('customer').post('/api/v1/product-cart/lines').send({ productId: String(product._id), quantity }).expect(201);
  const res = await api('customer').post('/api/v1/product-orders').set('Idempotency-Key', idem())
    .send({ receiveMethod: 'PICKUP', paymentMethod: 'PAY_AT_SHOP' });
  expect(res.status).toBe(201);
  return res.body.data;
};

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_product_management', monitorCommands: true }).asPromise();
  models = productSalesModels(connection);
  const session = { authenticate: async (req) => {
    const actor = actors[req.get('x-test-actor')];
    return actor ? { ...actor, expiresAt: Date.now() + 60000 } : null;
  }, verifyCsrf: async (_actor, token) => token === 'synthetic-csrf' };
  const modules = productSalesRuntimeModules({ config: { auth: { enabled: true, ...CONTACT_KEYS } }, connection, sessionService: session,
    env: { PRODUCT_SALES_ENABLED: 'true' } });
  const app = express(); app.use(express.json(), requestId); registerModules(app, modules); app.use(errorHandler(() => {}));
  server = createServer(app); await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
}, 600000);
afterAll(async () => {
  await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
  await connection?.close(); await replica?.stop();
}, 30000);
beforeEach(async () => {
  await productPhotoModels(connection).ProductPhoto.deleteMany({});
  for (const model of Object.values(models)) await model.deleteMany({});
  await provisionProductCatalog({ connection });
});

describe('durable product photos', () => {
  const image = color => sharp({ create: { width: 24, height: 18, channels: 3, background: color } }).png().toBuffer();
  const upload = (id, version, body, index) => (index === undefined ? admin.post(`${ADMIN_PRODUCTS}/${id}/photos`)
    : admin.put(`${ADMIN_PRODUCTS}/${id}/photos/${index}`)).set('X-Product-Version', String(version)).set('Content-Type', 'image/png').send(body);
  test('IT-FE21-UC57-07 stores product images and serves them on public catalogue reads without changing stock', async () => {
    const created = (await create()).body.data, bytes = await image('red');
    const saved = (await upload(created.id, 0, bytes).expect(200)).body.data;
    expect(saved.version).toBe(1); expect(saved.photos).toHaveLength(1);
    const { ProductPhoto } = productPhotoModels(connection);
    const stored = await ProductPhoto.findOne({ productId: created.id }).select('+content').lean();
    expect(stored).toMatchObject({ uploadedBy: new mongoose.Types.ObjectId(actors.admin.userId), width: 24, height: 18 });
    expect(stored.byteLength).toBeGreaterThan(0);
    const adminPath = saved.photos[0].replace('/products/', '/admin/products/');
    await api().get(saved.photos[0]).expect(404);
    await admin.get(adminPath).expect(200).expect('Content-Type', /image\/webp/).expect('Cache-Control', 'private, no-store');
    await api('customer').get(adminPath).expect(403);
    await admin.patch(`${ADMIN_PRODUCTS}/${created.id}`).send({ version: 1, visible: true }).expect(200);
    const commands = [], client = connection.getClient(), listener = event => {
      if (['products', 'productphotos'].includes(event.command[event.commandName])) commands.push(event.commandName);
    };
    client.on('commandStarted', listener);
    try { await api().get(saved.photos[0]).expect(200).expect('X-Content-Type-Options', 'nosniff'); }
    finally { client.off('commandStarted', listener); }
    expect(commands).toEqual(['aggregate']);
    const replaced = (await upload(created.id, 2, await image('blue'), 0).expect(200)).body.data;
    expect(replaced.photos[0]).not.toBe(saved.photos[0]);
    await api().get(saved.photos[0]).expect(404);
    expect(await ProductPhoto.countDocuments()).toBe(1);
    const removed = (await admin.delete(`${ADMIN_PRODUCTS}/${created.id}/photos/0`).set('X-Product-Version', '3').expect(200)).body.data;
    expect(removed).toMatchObject({ version: 4, photos: [] });
    expect(await ProductPhoto.countDocuments()).toBe(0);
    expect(await byCode(created.code)).toMatchObject({ stockOnHand: 0, quantityHeld: 0, sellingPrice: 80000, visible: true });
  });
  test('rechecks version atomically; a lost reply retry cannot append twice or leave orphan bytes', async () => {
    const created = (await create()).body.data, bytes = await image('green');
    const results = await Promise.all([upload(created.id, 0, bytes), admin.patch(`${ADMIN_PRODUCTS}/${created.id}`).send({ version: 0, name: 'Concurrent edit' })]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    const record = await models.Product.findById(created.id).lean();
    expect(record.detailsVersion).toBe(1);
    expect(await productPhotoModels(connection).ProductPhoto.countDocuments()).toBe(record.photos.length);
    await upload(created.id, 0, bytes).expect(409);
  });
  test('rejects oversized, spoofed, animated/pixel-bomb and untrusted inputs before persistence', async () => {
    const created = (await create()).body.data;
    const endpoint = `${ADMIN_PRODUCTS}/${created.id}/photos`;
    await api().post(endpoint).set('Content-Type', 'image/png').send(await image('red')).expect(401);
    await api('customer').post(endpoint).set('Content-Type', 'image/png').send(await image('red')).expect(403);
    await request(base).post(endpoint).set('x-test-actor', 'admin').set('Content-Type', 'image/png').send(await image('red')).expect(403);
    await upload(created.id, 0, Buffer.from('<svg onload="alert(1)"></svg>')).expect(422);
    await upload(created.id, 0, Buffer.alloc(5 * 1024 * 1024 + 1)).expect(413);
    const tooManyPixels = await sharp({ create: { width: 2100, height: 2000, channels: 3, background: 'white' } }).png().toBuffer();
    await upload(created.id, 0, tooManyPixels).expect(422);
    await admin.post(endpoint).set('Content-Type', 'image/jpeg').set('X-Product-Version', '0').send(await image('red')).expect(422);
    await admin.post(endpoint).set('Content-Type', 'image/png').send(await image('red')).expect(422);
    await upload(created.id, 0, await image('red'), 4).expect(404);
    expect(await productPhotoModels(connection).ProductPhoto.countDocuments()).toBe(0);
    expect((await models.Product.findById(created.id).lean()).photos).toEqual([]);
  });
  test('limits the gallery to five and cannot overwrite another product or remove static files', async () => {
    const created = (await create()).body.data;
    for (let i = 0; i < 5; i++) await upload(created.id, i, await image({ r: i * 40, g: 20, b: 30 })).expect(200);
    await upload(created.id, 5, await image('white')).expect(422);
    await upload(created.id, 5, await image({ r: 0, g: 20, b: 30 }), 1).expect(422);
    const first = (await admin.get(`${ADMIN_PRODUCTS}/${created.id}`)).body.data;
    const other = (await create()).body.data;
    await api().get(first.photos[0].replace(created.id, other.id)).expect(404);
    const staticProduct = await byCode('SP-0012');
    await admin.delete(`${ADMIN_PRODUCTS}/${staticProduct._id}/photos/0`).set('X-Product-Version', '0').expect(200);
    expect(await productPhotoModels(connection).ProductPhoto.countDocuments()).toBe(5);
  });
});

describe('access (AC-34)', () => {
  test('AC-34 a guest gets 401 and a Customer, Staff or Pet Sitter gets 403 on every product management call', async () => {
    const id = String((await byCode('SP-0012'))._id);
    const calls = [['get', ADMIN_PRODUCTS], ['get', `${ADMIN_PRODUCTS}/${id}`], ['post', ADMIN_PRODUCTS], ['patch', `${ADMIN_PRODUCTS}/${id}`]];
    for (const [method, path] of calls) {
      const call = (who) => (method === 'get' ? api(who).get(path) : api(who)[method](path).send({}));
      expect((await call()).status).toBe(401);
      for (const who of ['customer', 'staff', 'sitter']) expect((await call(who)).status).toBe(403);
    }
    expect(await models.Product.countDocuments()).toBe(9);
  });

  test('AC-34 only Admin may use it, and a write needs the CSRF token', async () => {
    await admin.get(ADMIN_PRODUCTS).expect(200);
    await request(base).post(ADMIN_PRODUCTS).set('x-test-actor', 'admin').set('Origin', base).send(valid()).expect(403);
    expect(await models.Product.countDocuments()).toBe(9);
  });

  test('AC-34 an unknown product is 404, a malformed id is 422, and deleting a product is not offered (ST-GRN-06)', async () => {
    await admin.get(`${ADMIN_PRODUCTS}/${oid()}`).expect(404);
    await admin.patch(`${ADMIN_PRODUCTS}/${oid()}`).send({ version: 0, name: 'Synthetic' }).expect(404);
    await admin.get(`${ADMIN_PRODUCTS}/not-an-id`).expect(422);
    const id = String((await byCode('SP-0012'))._id);
    expect((await admin.delete(`${ADMIN_PRODUCTS}/${id}`)).status).toBe(404);
    expect(await models.Product.countDocuments()).toBe(9);
  });
});

describe('product hide only and overview (UC-57, ST-GRN-06)', () => {
  test('ST-GRN-06 DELETE /api/v1/admin/products/:productId is unavailable; Admin hides product instead without changing orders', async () => {
    const p = (await create()).body.data;
    const path = `${ADMIN_PRODUCTS}/${p.id}`;
    await models.Product.updateOne({ _id: p.id }, { $set: { visible: true, stockOnHand: 3 } });
    const order = await placePickup(p.code, 1);

    await admin.delete(path).send({ version: 0, reason: 'Không được phép xóa sản phẩm theo UC-57.' }).expect(404);
    expect(await models.Product.findById(p.id).lean()).toMatchObject({ visible: true });

    const hidden = await admin.patch(path).send({ version: 0, visible: false }).expect(200);
    expect(hidden.body.data.visible).toBe(false);
    await api().get(`/api/v1/products/${p.id}`).expect(404);
    expect((await api('customer').get(`/api/v1/product-orders/${order.id}`).expect(200)).body.data).toMatchObject({
      status: 'PLACED'
    });
  });

  test('reports global database counts even for empty filters', async () => {
    const summary = (await admin.get(`${ADMIN_PRODUCTS}?search=does-not-exist`).expect(200)).body.data;
    const active = await models.Product.find({ deletedAt: null }).lean();
    expect(summary.items).toEqual([]);
    expect(summary.summary).toEqual({
      total: active.length,
      visible: active.filter((p) => p.visible).length,
      hidden: active.filter((p) => !p.visible).length,
      outOfStock: active.filter((p) => p.stockOnHand - p.quantityHeld <= 0).length
    });
  });
});

describe('list (UC-57)', () => {
  test('IT-FE21-UC57-12 returns the persisted product data and visibility state in the Admin list', async () => {
    const res = await admin.get(ADMIN_PRODUCTS).expect(200);
    const { items, total, page, limit } = res.body.data;
    expect([total, page, limit, items.length]).toEqual([9, 1, 20, 9]);
    expect(items.map((item) => item.code)).toEqual([...items.map((item) => item.code)].sort());
    expect(items.find((item) => item.code === 'SP-0036')).toMatchObject({ visible: false, sellingPrice: 120000, category: 'ACCESSORY', petType: 'DOG' });
    expect(Object.keys(items[0]).sort()).toEqual(['category', 'code', 'description', 'id', 'name', 'petType', 'photos', 'sellingPrice', 'updatedAt', 'version', 'visible']);
  });

  test('IT-FE21-UC57-10 searches Admin products by a partial product name or code', async () => {
    const codes = async (query) => (await admin.get(ADMIN_PRODUCTS).query(query).expect(200)).body.data.items.map((item) => item.code);
    expect(await codes({ search: 'xương' })).toEqual(['SP-0020']);
    expect(await codes({ search: 'XƯƠNG' })).toEqual(['SP-0020']);
    expect(await codes({ search: 'sp-003' })).toEqual(['SP-0031', 'SP-0035', 'SP-0036', 'SP-0037']);
    expect(await codes({ search: '0036' })).toEqual(['SP-0036']);
    expect(await codes({ search: ' dây  dắt ' })).toEqual(['SP-0031']);
    expect(await codes({ search: 'zzz' })).toEqual([]);
    // Regex characters are matched literally.
    expect(await codes({ search: '.*' })).toEqual([]);
  });

  test('IT-FE21-UC57-11 filters Admin products by category and pet type together', async () => {
    const codes = async (query) => (await admin.get(ADMIN_PRODUCTS).query(query).expect(200)).body.data.items.map((item) => item.code);
    expect(await codes({ category: 'FOOD', petType: 'CAT' })).toEqual(['SP-0014', 'SP-0016']);
    expect(await codes({ category: 'ACCESSORY', petType: 'DOG', search: 'sp-003' })).toEqual(['SP-0031', 'SP-0035', 'SP-0036']);
  });

  test('pages through the list with a total, and a page past the end is empty', async () => {
    const page = async (query) => (await admin.get(ADMIN_PRODUCTS).query(query).expect(200)).body.data;
    const first = await page({ limit: 4 });
    const second = await page({ limit: 4, page: 2 });
    const third = await page({ limit: 4, page: 3 });
    expect([first.items.length, second.items.length, third.items.length]).toEqual([4, 4, 1]);
    expect([first.total, second.total, third.total]).toEqual([9, 9, 9]);
    expect(new Set([...first.items, ...second.items, ...third.items].map((item) => item.code)).size).toBe(9);
    const past = await page({ limit: 4, page: 4 });
    expect(past).toMatchObject({ items: [], total: 9, page: 4, limit: 4 });
    expect((await page({ limit: 50 })).items).toHaveLength(9);
  });

  test('rejects a bad page, limit, filter or key', async () => {
    for (const query of [{ page: 0 }, { page: 'x' }, { page: '1.5' }, { page: 100001 }, { limit: 0 }, { limit: 51 }, { limit: 'x' },
      { category: 'TOYS' }, { petType: 'BIRD' }, { status: 'x' }, { search: 'a'.repeat(101) }]) {
      expect((await admin.get(ADMIN_PRODUCTS).query(query)).status).toBe(422);
    }
  });
});

describe('create (UC-57, AC-29)', () => {
  const failure = async (body) => {
    const res = await create(body);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    return res.body.error.fields;
  };

  test('IT-FE21-UC57-01 creates a product with a generated code, Hidden state and no stock', async () => {
    const res = await create();
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ code: 'SP-0038', name: 'Synthetic bone toy', category: 'ACCESSORY', petType: 'DOG',
      sellingPrice: 80000, visible: false, description: '', photos: [], version: 0 });
    expect(await byCode('SP-0038')).toMatchObject({ stockOnHand: 0, quantityHeld: 0, visible: false });
    expect((await create(valid({ name: 'Synthetic second' }))).body.data.code).toBe('SP-0039');
    await models.Product.create({ code: 'SP-0100', name: 'Synthetic late', category: 'FOOD', petType: 'CAT', sellingPrice: 1000, stockOnHand: 1 });
    expect((await create()).body.data.code).toBe('SP-0101');
  });

  test('AC-29 a new product is not on the public Products page until it is shown', async () => {
    const created = (await create()).body.data;
    expect(await publicCodes()).not.toContain(created.code);
    await api().get(`/api/v1/products/${created.id}`).expect(404);
  });

  test('AC-29 simultaneous saves never share a code', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => create(valid({ name: `Synthetic parallel ${i}` }))));
    expect(results.map((res) => res.status)).toEqual(Array(6).fill(201));
    const codes = results.map((res) => res.body.data.code);
    expect(new Set(codes).size).toBe(6);
    expect(codes.sort()).toEqual(['SP-0038', 'SP-0039', 'SP-0040', 'SP-0041', 'SP-0042', 'SP-0043']);
  });

  test('AC-29 the same name may be used twice, the code is what is unique', async () => {
    const first = (await create()).body.data;
    const second = (await create()).body.data;
    expect(second.name).toBe(first.name);
    expect(second.code).not.toBe(first.code);
  });

  test('IT-FE21-UC57-02 rejects a missing product name with MSG01', async () => {
    for (const name of [undefined, '', '   ', null]) expect(await failure(valid({ name }))).toEqual({ name: 'REQUIRED' });
    expect(await failure({ category: 'FOOD', petType: 'CAT', sellingPrice: 1000 })).toEqual({ name: 'REQUIRED' });
    expect(await failure({ name: '', sellingPrice: 'x' })).toMatchObject({ name: 'REQUIRED', sellingPrice: 'WHOLE_NUMBER', category: 'REQUIRED', petType: 'REQUIRED' });
    expect(await models.Product.countDocuments()).toBe(9);
  });

  test('IT-FE21-UC57-03 rejects a zero or negative selling price with MSG113', async () => {
    for (const sellingPrice of [0, '0', -5, '-5']) {
      expect(await failure(valid({ sellingPrice }))).toEqual({ sellingPrice: 'WHOLE_NUMBER' });
    }
    expect(await models.Product.countDocuments()).toBe(9);
  });

  test('IT-FE21-UC57-04 rejects a decimal selling price because VND must be a positive whole number', async () => {
    for (const sellingPrice of [1.5, '1.5', '12.5', '12.50', '1.00']) {
      expect(await failure(valid({ sellingPrice }))).toEqual({ sellingPrice: 'WHOLE_NUMBER' });
    }
    expect(await models.Product.countDocuments()).toBe(9);
  });

  test('AC-29 rejects other malformed selling price values with MSG113', async () => {
    for (const sellingPrice of [undefined, '', '  ', 'abc', null, {}, [], true, '250,000', 'e5', '0250']) {
      expect(await failure(valid({ sellingPrice }))).toEqual({ sellingPrice: 'WHOLE_NUMBER' });
    }
  });

  test('AC-29 accepts a price as 250000 or 250.000, and refuses one above the limit with 422 but not MSG113', async () => {
    for (const sellingPrice of [250000, '250000', '250.000', ' 250.000 ']) {
      expect((await create(valid({ sellingPrice }))).body.data.sellingPrice).toBe(250000);
    }
    expect((await create(valid({ sellingPrice: '1.000.000' }))).body.data.sellingPrice).toBe(1000000);
    expect((await create(valid({ sellingPrice: 100000000 }))).status).toBe(201);
    for (const sellingPrice of [100000001, '100.000.001', '999999999999999', 99999999999999]) {
      const res = await create(valid({ sellingPrice }));
      expect(res.status).toBe(422);
      expect(res.body.error.fields).toEqual({ sellingPrice: 'TOO_LARGE' });
    }
  });

  test('AC-29 rejects an unknown category or pet, over-long text, a code, stock or Hidden state sent by the caller', async () => {
    const fields = async (body) => (await create(body)).body.error;
    expect((await fields(valid({ category: 'TOYS' }))).fields).toEqual({ category: 'INVALID' });
    expect((await fields(valid({ petType: 'BIRD' }))).fields).toEqual({ petType: 'INVALID' });
    expect((await fields(valid({ name: 'x'.repeat(201) }))).fields).toEqual({ name: 'TOO_LONG' });
    expect((await fields(valid({ description: 'x'.repeat(4001) }))).fields).toEqual({ description: 'TOO_LONG' });
    expect((await fields(valid({ name: 'bad\u0007name' }))).fields).toEqual({ name: 'INVALID' });
    for (const extra of [{ code: 'SP-9000' }, { stockOnHand: 10 }, { quantityHeld: 1 }, { visible: true }, { photos: ['x'] }, { version: 3 }]) {
      expect((await create(valid(extra))).status).toBe(422);
    }
    expect((await create(valid({ name: 'x'.repeat(200), description: `${'y'.repeat(3990)}\nline` }))).status).toBe(201);
    expect(await models.Product.countDocuments()).toBe(10);
  });

  test('AC-29 a failed save leaves no gap in the codes', async () => {
    await create(valid({ sellingPrice: 0 }));
    await create(valid({ name: '' }));
    expect((await create()).body.data.code).toBe('SP-0038');
  });

  test('AC-29 stops with 409 when SP-9999 is used, and saves nothing', async () => {
    await models.ProductCounter.create({ _id: 'PRODUCT_CODE', value: 9999 });
    const res = await create();
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PRODUCT_CODES_EXHAUSTED');
    expect(await models.Product.countDocuments()).toBe(9);
  });
});

describe('edit (UC-57, AC-29)', () => {
  const edit = (product, body) => admin.patch(`${ADMIN_PRODUCTS}/${product.id}`).send(body);
  const first = async (code = 'SP-0012') => (await admin.get(ADMIN_PRODUCTS).query({ search: code }).expect(200)).body.data.items[0];

  test('IT-FE21-UC57-05 updates persisted product details without changing its code or stock', async () => {
    const product = await first();
    const before = await byCode('SP-0012');
    const res = await edit(product, { version: product.version, name: '  Thức ăn hạt mới  ', sellingPrice: '260.000', description: 'Mô tả mới' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ code: 'SP-0012', name: 'Thức ăn hạt mới', sellingPrice: 260000, description: 'Mô tả mới',
      category: 'FOOD', petType: 'DOG', visible: true, version: product.version + 1 });
    const after = await byCode('SP-0012');
    expect([after.stockOnHand, after.quantityHeld]).toEqual([before.stockOnHand, before.quantityHeld]);
    expect((await edit(res.body.data, { version: res.body.data.version, category: 'ACCESSORY', petType: 'CAT' })).body.data)
      .toMatchObject({ category: 'ACCESSORY', petType: 'CAT', name: 'Thức ăn hạt mới' });
  });

  test('AC-29 applies the same checks as saving a new product', async () => {
    const product = await first();
    const failure = async (body) => (await edit(product, { version: product.version, ...body })).body.error.fields;
    expect(await failure({ name: '  ' })).toEqual({ name: 'REQUIRED' });
    expect(await failure({ sellingPrice: 0 })).toEqual({ sellingPrice: 'WHOLE_NUMBER' });
    expect(await failure({ sellingPrice: 100000001 })).toEqual({ sellingPrice: 'TOO_LARGE' });
    expect(await failure({ category: 'TOYS' })).toEqual({ category: 'INVALID' });
    for (const bad of [{ code: 'SP-0001' }, { stockOnHand: 5 }, { quantityHeld: 0 }, { photos: [] }, { visible: 'yes' }, {}, { version: 'x' }]) {
      expect((await edit(product, { version: product.version, ...bad })).status).toBe(422);
    }
    expect((await edit(product, { name: 'No version' })).status).toBe(422);
    expect(await byCode('SP-0012')).toMatchObject({ name: 'Thức ăn hạt cho chó trưởng thành, túi 2 kg', sellingPrice: 250000, version: 0 });
  });

  test('IT-FE21-UC57-09 hides a Shown product from public Product List and Details', async () => {
    const product = await first('SP-0012');
    expect(await publicCodes()).toContain('SP-0012');
    const hidden = (await edit(product, { version: product.version, visible: false })).body.data;
    expect(hidden.visible).toBe(false);
    expect(await publicCodes()).not.toContain('SP-0012');
    await api().get(`/api/v1/products/${product.id}`).expect(404);
    const shown = (await edit(hidden, { version: hidden.version, visible: true })).body.data;
    expect(await publicCodes()).toContain('SP-0012');
    expect(shown.version).toBe(product.version + 2);
    // The Admin list still shows a hidden product.
    expect((await first('SP-0036')).visible).toBe(false);
  });

  test('IT-FE21-UC57-08 publishes a Hidden product to the public Product List', async () => {
    const created = (await create(valid({ name: 'Synthetic public toy' }))).body.data;
    await edit(created, { version: created.version, visible: true }).expect(200);
    expect(await publicCodes('?search=public')).toEqual([created.code]);
  });

  test('IT-FE21-UC57-06 applies a new selling price only to orders placed after the update', async () => {
    const product = await first('SP-0020');
    const before = await placePickup('SP-0020', 1);
    await edit(product, { version: product.version, sellingPrice: 50000 }).expect(200);
    const mine = await api('customer').get(`/api/v1/product-orders/${before.id}`).expect(200);
    expect(mine.body.data.lines[0].unitPrice).toBe(45000);
    expect(mine.body.data.total).toBe(45000);
    const after = await placePickup('SP-0020', 1);
    expect(after.lines[0].unitPrice).toBe(50000);
  });

  test('IT-FE21-UC57-14 hides the product without changing an order placed before the update', async () => {
    const product = await first('SP-0020');
    const order = await placePickup('SP-0020', 2);
    await edit(product, { version: product.version, visible: false }).expect(200);
    const mine = await api('customer').get(`/api/v1/product-orders/${order.id}`).expect(200);
    expect(mine.body.data).toMatchObject({ status: 'PLACED', total: 90000 });
    expect(await byCode('SP-0020')).toMatchObject({ stockOnHand: 32, quantityHeld: 2 });
  });

  test('AC-29 two Admins saving the same product: one is saved, the other is refused with 409 and changes nothing', async () => {
    const product = await first();
    const results = await Promise.all([edit(product, { version: product.version, name: 'Synthetic one' }),
      edit(product, { version: product.version, name: 'Synthetic two' })]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(results.find((res) => res.status === 409).body.error.code).toBe('VERSION_CONFLICT');
    const saved = results.find((res) => res.status === 200).body.data;
    expect((await byCode('SP-0012')).name).toBe(saved.name);
    const stale = await edit(product, { version: product.version, name: 'Synthetic late' });
    expect(stale.status).toBe(409);
    expect((await byCode('SP-0012')).name).toBe(saved.name);
  });
});

describe('public product photo caching and rate limit regression', () => {
  test('public photo endpoint returns public Cache-Control max-age=600 and is skipped by tight global rateLimitMax', async () => {
    const png = await sharp({
      create: { width: 120, height: 120, channels: 3, background: { r: 96, g: 50, b: 139 } }
    }).png().toBuffer();

    const webp = await sharp({
      create: { width: 120, height: 120, channels: 3, background: { r: 96, g: 50, b: 139 } }
    }).webp().toBuffer();

    const created = (await create().expect(201)).body.data;
    const uploaded = (await admin.post(`${ADMIN_PRODUCTS}/${created.id}/photos`)
      .set('X-Product-Version', String(created.version))
      .set('Content-Type', 'image/png')
      .send(png).expect(200)).body.data;
    const publicPhotoPath = uploaded.photos[0];
    const digest = publicPhotoPath.split('/').pop();
    const adminPhotoPath = `${ADMIN_PRODUCTS}/${created.id}/photos/${digest}`;

    await admin.get(adminPhotoPath)
      .expect(200)
      .expect('Content-Type', /image\/webp/)
      .expect('Cache-Control', 'private, no-store');

    await admin.patch(`${ADMIN_PRODUCTS}/${created.id}`)
      .send({ version: uploaded.version, visible: true })
      .expect(200);

    await api().get(publicPhotoPath)
      .expect(200)
      .expect('Content-Type', /image\/webp/)
      .expect('Cache-Control', 'public, max-age=600');

    const isolatedEnv = {
      NODE_ENV: 'test',
      AUTH_ENABLED: 'true',
      PRODUCT_SALES_ENABLED: 'true',
      RATE_LIMIT_WINDOW_MS: '60000',
      RATE_LIMIT_MAX: '2',
      SESSION_TOKEN_SECRET: 'a'.repeat(48),
      SESSION_CSRF_SECRET: 'b'.repeat(48),
      OTP_HMAC_SECRET: 'c'.repeat(48),
      CONTACT_LOOKUP_SECRET: CONTACT_KEYS.contactLookupSecret.padEnd(48, '0'),
      CONTACT_ENCRYPTION_KEY: CONTACT_KEYS.contactEncryptionKey.padEnd(32, '0'),
      MONGO_URI: replica.getUri(),
      MONGO_DB: 'synthetic_public_photo_ratelimit'
    };
    const conn2 = await mongoose.createConnection(isolatedEnv.MONGO_URI, { dbName: isolatedEnv.MONGO_DB }).asPromise();
    try {
      await provisionProductCatalog({ connection: conn2 });
      const photoModels2 = productPhotoModels(conn2);
      const salesModels2 = productSalesModels(conn2);
      const p2Id = oid();
      const photoUrl2 = `/api/v1/products/${p2Id}/photos/${digest}`;
      await salesModels2.Product.create({
        _id: p2Id,
        code: 'SP-9991', name: 'Synthetic Photo Product',
        category: 'FOOD', petType: 'CAT', sellingPrice: 90000, stockOnHand: 5, visible: true,
        photos: [photoUrl2]
      });
      await photoModels2.ProductPhoto.create({
        productId: p2Id,
        digest,
        content: webp,
        byteLength: webp.length,
        width: 120,
        height: 120,
        uploadedBy: oid()
      });

      const app2 = createApp({ config: loadConfig(isolatedEnv), connection: conn2, env: isolatedEnv, lifecycle: { draining: false } });
      for (let i = 0; i < 4; i += 1) {
        await request(app2).get(photoUrl2)
          .expect(200)
          .expect('Cache-Control', 'public, max-age=600');
      }
      await request(app2).get('/api/v1/products').expect(200);
      await request(app2).get('/api/v1/products').expect(200);
      const limited = await request(app2).get('/api/v1/products').expect(429);
      expect(limited.body.error.code).toBe('RATE_LIMITED');
    } finally {
      await conn2.close();
    }
  });
});
