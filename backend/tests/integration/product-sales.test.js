import { beforeAll, afterAll, beforeEach, describe, test, expect } from '@jest/globals';
import { createServer } from 'node:http';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import { productSalesRuntimeModules } from '../../src/routes/product-sales.routes.js';
import { createProductOrderController } from '../../src/controllers/product-order.controller.js';
import { createProductOrderService } from '../../src/services/product-sales/product-order.service.js';
import { provisionProductCatalog } from '../../src/services/product-sales/product-catalog-provisioning.service.js';
import { productSalesModels } from '../../src/models/product.model.js';
import { petCareModels } from '../../src/models/pet-care.model.js';
import { serviceAreaModels } from '../../src/models/service-area.model.js';
import { AREA_POLICY_ID, createServiceAreaCatalog } from '../../src/services/service-area-catalog.service.js';
import { createServiceAreaManagement } from '../../src/services/service-area-management.service.js';
import { createPetCareManagement } from '../../src/services/pet-care-management.service.js';
import { requestId, errorHandler } from '../../src/middlewares/http.js';
import { registerModules } from '../../src/routes/module-registry.js';
import { provisionStorefrontCatalog, backfillStorefrontPhotos } from '../../src/services/product-sales/storefront-catalog-provisioning.service.js';

const oid = () => new mongoose.Types.ObjectId();
const actors = {
  a: { userId: String(oid()), roles: ['CUSTOMER'], state: 'ACTIVE' },
  b: { userId: String(oid()), roles: ['CUSTOMER'], state: 'ACTIVE' },
  admin: { userId: String(oid()), roles: ['ADMIN'], state: 'ACTIVE' }
};
// Synthetic keys only: the order router reads customer phones through the same contact crypto as sign-in.
const CONTACT_KEYS = { contactLookupSecret: 'synthetic-contact-lookup-secret-0123', contactEncryptionKey: 'synthetic-contact-encryption-key' };
let replica, connection, server, base, models, addressA, addressOutside, addressB;
const idem = (() => { let n = 0; return () => `synthetic-key-${String(++n).padStart(6, '0')}`; })();

const api = (who) => {
  const call = (method, path) => {
    const req = request(base)[method](path);
    if (who) req.set('x-test-actor', who);
    if (method !== 'get') req.set('Origin', base).set('X-CSRF-Token', 'synthetic-csrf');
    return req;
  };
  return { get: (p) => call('get', p), post: (p) => call('post', p), patch: (p) => call('patch', p), delete: (p) => call('delete', p) };
};
const product = (code) => models.Product.findOne({ code }).lean();
const idOf = async (code) => String((await product(code))._id);
const addToCart = async (who, code, quantity) => api(who).post('/api/v1/product-cart/lines').send({ productId: await idOf(code), quantity });
const placeDelivery = (who, addressId, key = idem()) => api(who).post('/api/v1/product-orders').set('Idempotency-Key', key)
  .send({ receiveMethod: 'DELIVERY', paymentMethod: 'COD', addressId: String(addressId) });
const placePickup = (who, key = idem()) => api(who).post('/api/v1/product-orders').set('Idempotency-Key', key)
  .send({ receiveMethod: 'PICKUP', paymentMethod: 'PAY_AT_SHOP' });

describe('shop notifications and paged order history', () => {
  test('UC-63 filters own orders by literal code or product, Vietnam day and status before paging', async () => {
    for (const who of ['a', 'a', 'b']) {
      await addToCart(who, 'SP-0012', 1);
      await placePickup(who).expect(201);
    }
    const [first, second] = await models.ProductOrder.find({ customerId: actors.a.userId }).lean();
    await models.ProductOrder.collection.updateMany({}, { $set: { createdAt: new Date('2026-12-01T17:00:00Z') } });
    await models.ProductOrder.collection.updateOne({ _id: second._id }, { $set: { createdAt: new Date('2026-12-02T17:00:00Z') } });
    const list = query => api('a').get('/api/v1/product-orders').query(query);
    const result = await list({ search: 'HẠT CHO CHÓ', date: '2026-12-02', status: 'PLACED', limit: 1 }).expect(200);
    expect(result.body.data).toMatchObject({ total: 1, items: [{ code: first.code }] });
    expect((await list({ search: second.code.toLowerCase() }).expect(200)).body.data.total).toBe(1);
    for (const query of [{ search: '.*' }, { status: 'CANCELLED' }, { search: 'no match' }]) {
      expect((await list(query).expect(200)).body.data.total).toBe(0);
    }
    for (const query of [{ date: '2026-02-30' }, { status: 'PAID' }, { search: 'x'.repeat(101) }]) {
      await list(query).expect(422);
    }
  });

  beforeEach(async () => {
    await connection.db.collection('notifications').deleteMany({});
    await connection.db.collection('users').updateOne({ _id: new mongoose.Types.ObjectId(actors.admin.userId) },
      { $set: { state: 'ACTIVE', roles: ['ADMIN'], synthetic: false, displayName: 'Synthetic shop Admin' } }, { upsert: true });
  });
  test('persists recipient-scoped notifications once and rolls back notifications with failed stock transitions', async () => {
    await addToCart('a', 'SP-0012', 1);
    const key = idem(), placed = (await placePickup('a', key).expect(201)).body.data;
    await placePickup('a', key).expect(201);
    const notifications = connection.db.collection('notifications');
    expect(await notifications.countDocuments()).toBe(2);
    expect(await notifications.findOne({ recipientId: actors.a.userId })).toMatchObject({
      eventType: 'ProductOrderPlaced', role: 'CUSTOMER', channel: 'IN_APP', deepLink: `/customer/product-orders?order=${placed.id}` });
    expect(await notifications.countDocuments({ recipientId: actors.b.userId })).toBe(0);
    const path = `/api/v1/admin/product-orders/${placed.id}`;
    await api('admin').post(`${path}/hand-to-customer`).send({}).expect(409);
    expect(await notifications.countDocuments()).toBe(2);
    await api('admin').post(`${path}/mark-ready`).send({}).expect(200);
    expect(await notifications.findOne({ eventId: `product-order:${placed.id}:1` })).toMatchObject({ message: expect.stringContaining('sẵn sàng') });
    await api('admin').post(`${path}/record-payment`).send({}).expect(200);
    const before = await notifications.countDocuments();
    await models.Product.updateOne({ code: 'SP-0012' }, { $set: { quantityHeld: 0 } });
    await api('admin').post(`${path}/hand-to-customer`).send({}).expect(409);
    expect(await notifications.countDocuments()).toBe(before);
    expect((await models.ProductOrder.findById(placed.id)).status).toBe('READY');
    await models.Product.updateOne({ code: 'SP-0012' }, { $set: { quantityHeld: 1 } });
    await api('admin').post(`${path}/hand-to-customer`).send({}).expect(200);
    expect(await notifications.countDocuments()).toBe(before + 1);
  });
  test('a notification persistence error cannot leave a placed order or reserved stock behind', async () => {
    await addToCart('a', 'SP-0012', 1);
    const before = await product('SP-0012');
    await connection.db.command({ collMod: 'notifications', validator: { eventType: { $eq: 'SYNTHETIC_REJECT_ALL' } }, validationAction: 'error' });
    try {
      await placePickup('a').expect(422);
      expect(await models.ProductOrder.countDocuments()).toBe(0);
      expect((await product('SP-0012')).quantityHeld).toBe(before.quantityHeld);
      expect((await api('a').get('/api/v1/product-cart').expect(200)).body.data.lineCount).toBe(1);
    } finally { await connection.db.command({ collMod: 'notifications', validator: {} }); }
  });
  test('pages all own orders and Admin filtered orders with stable counts and rejects invalid page input', async () => {
    for (let i = 0; i < 3; i++) { await addToCart('a', 'SP-0012', 1); await placePickup('a').expect(201); }
    await addToCart('b', 'SP-0012', 1); await placePickup('b').expect(201);
    const ordered = await models.ProductOrder.find({ customerId: actors.a.userId }).sort({ createdAt: -1, _id: -1 }).lean();
    const page = (await api('a').get('/api/v1/product-orders?page=2&limit=1').expect(200)).body.data;
    expect(page).toMatchObject({ page: 2, limit: 1, total: 3 });
    expect(page.items.map(row => row.id)).toEqual([String(ordered[1]._id)]);
    const adminPage = (await api('admin').get('/api/v1/admin/product-orders?page=2&limit=2').expect(200)).body.data;
    expect(adminPage.items).toHaveLength(2); expect(adminPage.total).toBe(4);
    const filtered = (await api('admin').get(`/api/v1/admin/product-orders?search=${ordered[0].code}`).expect(200)).body.data;
    expect(filtered.total).toBe(1); expect(filtered.counts.PREPARE).toBe(4);
    await api('a').get('/api/v1/product-orders?page=0').expect(422);
    await api('admin').get('/api/v1/admin/product-orders?page=2.5').expect(422);
  });
});

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_product_sales' }).asPromise();
  models = productSalesModels(connection);
  const { CustomerAddress } = petCareModels(connection);
  await CustomerAddress.createCollection(); await CustomerAddress.createIndexes();
  const make = (ownerId, areaCode) => CustomerAddress.create({ ownerId: ownerId, label: 'Synthetic home', location: 'Synthetic private address',
    point: { type: 'Point', coordinates: [105.85, 21.02] }, pointConfirmedAt: new Date(), areaCode, version: 0 });
  addressA = await make(actors.a.userId, 'DISTRICT_THANH_XUAN');
  addressOutside = await make(actors.a.userId, 'DISTRICT_UNKNOWN');
  addressB = await make(actors.b.userId, 'DISTRICT_DONG_DA');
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
  for (const model of Object.values(models)) await model.deleteMany({});
  await provisionProductCatalog({ connection });
});

describe('seed', () => {
  test('is idempotent and keeps edited stock', async () => {
    await models.Product.updateOne({ code: 'SP-0012' }, { $set: { stockOnHand: 3 } });
    expect(await provisionProductCatalog({ connection })).toEqual({ state: 'APPLIED', inserted: 0, existing: 9 });
    expect((await product('SP-0012')).stockOnHand).toBe(3);
  });
});

describe('catalog', () => {
  test('UC56 counts completed units of only the requested product without changing stock or exposing order data', async () => {
    const p = await product('SP-0012'), other = await product('SP-0014');
    const before = await product('SP-0012');
    const detail = () => api().get('/api/v1/products/' + p._id).expect(200);
    expect((await detail()).body.data.soldQuantity).toBe(0);
    let n = 0;
    for (const [channel, status, quantity, paid] of [
      ['ONLINE', 'DELIVERED', 3, true], ['ONLINE', 'PICKED_UP', 2, true],
      ['COUNTER', 'COMPLETED', 4, true], ['ONLINE', 'PLACED', 20, true],
      ['ONLINE', 'HANDED_TO_CARRIER', 20, true], ['ONLINE', 'RETURNED', 20, true],
      ['ONLINE', 'CANCELLED', 20, true], ['COUNTER', 'PAID', 20, true],
      ['COUNTER', 'COMPLETED', 20, false]
    ]) {
      const lines = [{ productId: p._id, productCode: p.code, productName: p.name, quantity, sellingPriceWhenOrdered: p.sellingPrice, unitDiscount: 0 },
        { productId: other._id, productCode: other.code, productName: other.name, quantity: 7, sellingPriceWhenOrdered: other.sellingPrice, unitDiscount: 0 }];
      const subtotal = lines.reduce((sum, line) => sum + line.quantity * line.sellingPriceWhenOrdered, 0);
      const counter = channel === 'COUNTER';
      await models.ProductOrder.create({ code: 'DH-UC56-' + (++n), channel, status, paid,
        customerId: actors.a.userId, ...(counter ? { counterCreatedBy: actors.admin.userId } : {}),
        receiveMethod: counter ? 'COUNTER' : 'PICKUP', paymentMethod: counter ? 'COUNTER_CASH' : 'PAY_AT_SHOP',
        lines, subtotal, shippingFee: 0, total: subtotal, idempotencyKey: idem(), requestFingerprint: idem() });
    }
    const result = (await detail()).body.data;
    expect(result.soldQuantity).toBe(9);
    expect(result.available).toBe(before.stockOnHand - before.quantityHeld);
    expect(result).not.toHaveProperty('lines');
    expect(result).not.toHaveProperty('customerId');
    expect(await product('SP-0012')).toEqual(before);
    expect((await api().get('/api/v1/products').expect(200)).body.data.items[0]).not.toHaveProperty('soldQuantity');
  });
  test('persists missing sample photos once, protects Admin edits and serves database changes', async () => {
    await models.Product.deleteMany({});
    await provisionStorefrontCatalog({ connection });
    const codes = ['SP-0012', 'SP-0014', 'SP-0016', 'SP-0020', 'SP-0021', 'SP-0031', 'SP-0035', 'SP-0036', 'SP-0037'];
    await models.Product.updateMany({ code: { $in: codes } }, { $set: { photos: [] } });
    await models.Product.updateOne({ code: 'SP-0012' }, { $set: { photos: ['/assets/admin-photo.webp'] } });
    await models.Product.updateOne({ code: 'SP-0014' }, { $set: { detailsVersion: 2 } });
    await models.Product.updateOne({ code: 'SP-0037' }, { $unset: { catalogSource: 1 } });
    const financial = async () => models.Product.find({}).sort({ code: 1 }).select('code sellingPrice stockOnHand quantityHeld visible version').lean();
    const before = await financial();
    expect(await backfillStorefrontPhotos({ connection })).toEqual({ state: 'DRY_RUN', eligible: 6, updated: 0 });
    expect((await product('SP-0016')).photos).toEqual([]);
    expect(await backfillStorefrontPhotos({ connection, apply: true })).toEqual({ state: 'APPLIED', eligible: 6, updated: 6 });
    expect(await backfillStorefrontPhotos({ connection, apply: true })).toEqual({ state: 'APPLIED', eligible: 0, updated: 0 });
    expect(await financial()).toEqual(before);
    expect((await product('SP-0012')).photos).toEqual(['/assets/admin-photo.webp']);
    expect((await product('SP-0014')).photos).toEqual([]);
    expect((await product('SP-0037')).photos).toEqual([]);
    const updated = await product('SP-0016');
    expect(updated).toMatchObject({ photos: ['/assets/products/demo-pwc/cat-wet-food.svg'], detailsVersion: 1 });
    await models.Product.updateOne({ _id: updated._id }, { $set: { name: 'Tên được sửa trong database', sellingPrice: 31000 } });
    const response = await api().get(`/api/v1/products/${updated._id}`).expect(200);
    expect(response.body.data).toMatchObject({ name: 'Tên được sửa trong database', sellingPrice: 31000, photos: updated.photos });
  });
  test('pages the inherited catalogue and provisioning preserves Admin edits', async () => {
    expect((await provisionStorefrontCatalog({ connection })).inserted).toBe(20);
    await models.Product.updateOne({ code: 'SP-0038' }, { $set: { sellingPrice: 123000, stockOnHand: 2 } });
    expect((await provisionStorefrontCatalog({ connection })).inserted).toBe(0);
    expect(await product('SP-0038')).toMatchObject({ sellingPrice: 123000, stockOnHand: 2, sampleCatalog: true });
    const first = await api().get('/api/v1/products').expect(200);
    const second = await api().get('/api/v1/products?page=2').expect(200);
    expect(first.body.data).toMatchObject({ page: 1, limit: 20, total: 28 });
    expect(second.body.data.items).toHaveLength(8);
    expect(new Set([...first.body.data.items, ...second.body.data.items].map(row => row.id)).size).toBe(28);
    await api().get('/api/v1/products?page=0').expect(422);
  });
  test('IT-FE21-UC55-01 lets a Guest list only Shown products with catalogue summary fields', async () => {
    const all = await api().get('/api/v1/products').expect(200);
    expect(all.body.data.items).toHaveLength(8);
    expect(all.body.data.items.map((item) => item.code)).not.toContain('SP-0036');
    expect(all.body.data.items[0]).toEqual(expect.objectContaining({
      photos: expect.any(Array), name: expect.any(String), description: expect.any(String), sellingPrice: expect.any(Number)
    }));
  });

  test('IT-FE21-UC55-02 returns database-backed Shown products to a Customer', async () => {
    const data = (await api('a').get('/api/v1/products').expect(200)).body.data;
    const stored = await product(data.items[0].code);
    expect(data.items[0]).toMatchObject({ id: String(stored._id), name: stored.name, category: stored.category,
      petType: stored.petType, sellingPrice: stored.sellingPrice, photos: stored.photos });
  });

  test('IT-FE21-UC55-03 searches Shown products by a partial name', async () => {
    const search = await api().get('/api/v1/products').query({ search: 'pate' }).expect(200);
    expect(search.body.data.items.map((item) => item.code)).toEqual(['SP-0016']);
  });

  test('IT-FE21-UC55-04 filters Shown products by pet type and category together', async () => {
    const dogFood = await api().get('/api/v1/products?category=FOOD&petType=DOG').expect(200);
    expect(dogFood.body.data.items.map((item) => item.code)).toEqual(['SP-0012', 'SP-0020']);
  });

  test('IT-FE21-UC55-05 returns a successful empty page for an unmatched catalogue search', async () => {
    const response = await api().get('/api/v1/products?search=zzz').expect(200);
    expect(response.body.data.items).toEqual([]);
  });

  test('IT-FE21-UC55-06 reports Out of stock when physical stock minus held quantity is zero', async () => {
    const stored = await product('SP-0035');
    expect(stored.stockOnHand - stored.quantityHeld).toBe(0);
    const collar = await api().get(`/api/v1/products/${await idOf('SP-0035')}`).expect(200);
    expect(collar.body.data).toMatchObject({ inStock: false, available: 0, sellingPrice: 60000 });
    const rejected = await addToCart('a', 'SP-0035', 1);
    expect(rejected.status).toBe(409);
    expect(rejected.body.error.code).toBe('PRODUCT_OUT_OF_STOCK');
    await api().get(`/api/v1/products/${await idOf('SP-0036')}`).expect(404);
    await api().get('/api/v1/products?category=NOPE').expect(422);
  });

  test('IT-FE21-UC56-01 shows database-backed product details to a Customer', async () => {
    const summary = (await api('a').get('/api/v1/products?search=hạt').expect(200)).body.data.items[0];
    const detail = (await api('a').get(`/api/v1/products/${summary.id}`).expect(200)).body.data;
    const stored = await models.Product.findById(summary.id).lean();
    expect(detail).toMatchObject({ photos: stored.photos, name: stored.name, category: stored.category,
      petType: stored.petType, description: stored.description, sellingPrice: stored.sellingPrice });
  });

  test('IT-FE21-UC56-04 shows a Guest the public price without member pricing', async () => {
    const detail = (await api().get(`/api/v1/products/${await idOf('SP-0012')}`).expect(200)).body.data;
    expect(detail).toMatchObject({ sellingPrice: 250000, inStock: true });
    expect(detail).not.toHaveProperty('discountedUnitPrice');
    expect(detail).not.toHaveProperty('tierCode');
  });
});

describe('cart', () => {
  test('CART-IN-01-UTCID07 adds exactly 100 from an empty cart and rejects 101 without saving', async () => {
    const code = 'SP-0012';
    await models.Product.updateOne({ code }, { $set: { stockOnHand: 102, quantityHeld: 2 } });
    const rejected = await addToCart('a', code, 101);
    expect(rejected.status).toBe(409);
    expect(rejected.body.error).toMatchObject({ code: 'PRODUCT_QUANTITY_EXCEEDS_AVAILABLE', available: 100 });
    expect((await api('a').get('/api/v1/product-cart').expect(200)).body.data.lines).toEqual([]);
    expect((await addToCart('a', code, 100)).status).toBe(201);
    expect((await api('a').get('/api/v1/product-cart').expect(200)).body.data.lines[0])
      .toMatchObject({ quantity: 100, available: 100, exceedsAvailable: false });
    expect(await product(code)).toMatchObject({ stockOnHand: 102, quantityHeld: 2 });
  });

  test('CART-IN-01-UTCID07 adds 1 to 99 and rejects an increment of 2', async () => {
    const code = 'SP-0012';
    await models.Product.updateOne({ code }, { $set: { stockOnHand: 102, quantityHeld: 2 } });
    expect((await addToCart('a', code, 99)).status).toBe(201);
    const rejected = await addToCart('a', code, 2);
    expect(rejected.status).toBe(409);
    expect(rejected.body.error).toMatchObject({ code: 'PRODUCT_QUANTITY_EXCEEDS_AVAILABLE', available: 100 });
    expect((await api('a').get('/api/v1/product-cart').expect(200)).body.data.lines[0].quantity).toBe(99);
    expect((await addToCart('a', code, 1)).status).toBe(201);
    expect((await api('a').get('/api/v1/product-cart').expect(200)).body.data.lines[0].quantity).toBe(100);
    expect(await product(code)).toMatchObject({ stockOnHand: 102, quantityHeld: 2 });
  });

  test('CART-IN-02-UTCID07 sets the quantity to 100 and rejects 101 without changing the cart', async () => {
    const code = 'SP-0012';
    await models.Product.updateOne({ code }, { $set: { stockOnHand: 102, quantityHeld: 2 } });
    expect((await addToCart('a', code, 99)).status).toBe(201);
    const path = '/api/v1/product-cart/lines/' + await idOf(code);
    const rejected = await api('a').patch(path).send({ quantity: 101 }).expect(409);
    expect(rejected.body.error).toMatchObject({ code: 'PRODUCT_QUANTITY_EXCEEDS_AVAILABLE', available: 100 });
    expect((await api('a').get('/api/v1/product-cart').expect(200)).body.data.lines[0].quantity).toBe(99);
    await api('a').patch(path).send({ quantity: 100 }).expect(200);
    expect((await api('a').get('/api/v1/product-cart').expect(200)).body.data.lines[0])
      .toMatchObject({ quantity: 100, available: 100, exceedsAvailable: false });
    expect(await product(code)).toMatchObject({ stockOnHand: 102, quantityHeld: 2 });
  });

  test('rejects invalid quantities through both cart endpoints without editing the cart', async () => {
    const code = 'SP-0012';
    expect((await addToCart('a', code, 1)).status).toBe(201);
    const productId = await idOf(code);
    for (const quantity of [0, -1, 1.5, '100', null, Number.MAX_SAFE_INTEGER + 1]) {
      const added = await api('a').post('/api/v1/product-cart/lines').send({ productId, quantity }).expect(422);
      const changed = await api('a').patch('/api/v1/product-cart/lines/' + productId).send({ quantity }).expect(422);
      expect(added.body.error.code).toBe('VALIDATION_FAILED');
      expect(changed.body.error.code).toBe('VALIDATION_FAILED');
    }
    expect((await api('a').get('/api/v1/product-cart').expect(200)).body.data.lines[0].quantity).toBe(1);
  });

  test('add and set roll back when the resulting cart subtotal would overflow', async () => {
    const code = 'SP-0012';
    const unitPrice = 100_000_000;
    const safeQuantity = Math.floor(Number.MAX_SAFE_INTEGER / unitPrice);
    await models.Product.updateOne({ code }, { $set: { stockOnHand: safeQuantity + 1, sellingPrice: unitPrice } });
    expect((await addToCart('a', code, safeQuantity)).status).toBe(201);
    const differentCode = 'SP-0014';
    await models.Product.updateOne({ code: differentCode }, { $set: { sellingPrice: unitPrice } });
    const added = await addToCart('a', differentCode, 1);
    expect(added.status).toBe(422);
    expect(added.body.error.code).toBe('PRODUCT_ORDER_AMOUNT_OUT_OF_RANGE');
    const path = '/api/v1/product-cart/lines/' + await idOf(code);
    const set = await api('a').patch(path).send({ quantity: safeQuantity + 1 }).expect(422);
    expect(set.body.error.code).toBe('PRODUCT_ORDER_AMOUNT_OUT_OF_RANGE');

    const cart = (await api('a').get('/api/v1/product-cart').expect(200)).body.data;
    expect(cart.lineCount).toBe(1);
    expect(cart.lines[0].quantity).toBe(safeQuantity);
    expect(await product(code)).toMatchObject({ stockOnHand: safeQuantity + 1, quantityHeld: 0 });
  });

  test('two concurrent additions preserve both increments', async () => {
    await addToCart('a', 'SP-0012', 1);
    const added = await Promise.all([addToCart('a', 'SP-0012', 1), addToCart('a', 'SP-0012', 1)]);
    expect(added.map(response => response.status)).toEqual([201, 201]);
    expect((await api('a').get('/api/v1/product-cart')).body.data.lines[0].quantity).toBe(3);
  });
  test('IT-FE23-UC61-01 / IT-FE21-UC55-07 adds an in-stock product with its current details and price', async () => {
    await api().get('/api/v1/product-cart').expect(401);
    await api('admin').get('/api/v1/product-cart').expect(403);
    const added = await addToCart('a', 'SP-0012', 1);
    expect(added.status).toBe(201);
    expect(added.body.data).toMatchObject({
      lineCount: 1, subtotal: 250000, deliveryFee: 25000,
      lines: [{ productId: await idOf('SP-0012'), code: 'SP-0012', name: 'Thức ăn hạt cho chó trưởng thành, túi 2 kg',
        unitPrice: 250000, quantity: 1, lineTotal: 250000 }]
    });
    expect((await product('SP-0012')).quantityHeld).toBe(0);
  });

  test('IT-FE21-UC56-05 adds a valid requested quantity after checking sellable stock', async () => {
    const added = await addToCart('a', 'SP-0014', 4);
    expect(added.status).toBe(201);
    expect(added.body.data.lines).toEqual([expect.objectContaining({ productId: await idOf('SP-0014'), quantity: 4, available: 6 })]);
  });

  test('IT-FE21-UC56-06 rejects a quantity greater than the sellable quantity with MSG58', async () => {
    const tooMany = await addToCart('a', 'SP-0014', 7);
    expect(tooMany.status).toBe(409);
    expect(tooMany.body.error).toMatchObject({ code: 'PRODUCT_QUANTITY_EXCEEDS_AVAILABLE', available: 6 });
    await addToCart('a', 'SP-0014', 4);
    expect((await addToCart('a', 'SP-0014', 3)).body.error.code).toBe('PRODUCT_QUANTITY_EXCEEDS_AVAILABLE');
  });

  test('IT-FE21-UC56-07 rejects an out-of-stock product with MSG98', async () => {
    const response = await addToCart('a', 'SP-0035', 1);
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('PRODUCT_OUT_OF_STOCK');
    expect((await addToCart('a', 'SP-0036', 1)).status).toBe(404);
  });

  test('IT-FE21-UC56-08 requires a Guest to sign in before adding a product to the cart', async () => {
    const response = await api().post('/api/v1/product-cart/lines').send({ productId: await idOf('SP-0012'), quantity: 1 });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
    expect(await models.ProductCart.countDocuments()).toBe(0);
  });

  test('IT-FE23-UC61-02 changes or removes a cart line and recalculates totals', async () => {
    await addToCart('a', 'SP-0012', 1);
    const productId = await idOf('SP-0012');
    const changed = await api('a').patch(`/api/v1/product-cart/lines/${productId}`).send({ quantity: 3 }).expect(200);
    expect(changed.body.data).toMatchObject({ lineCount: 1, subtotal: 750000, total: 750000,
      lines: [{ quantity: 3, lineTotal: 750000 }] });
    await api('a').patch(`/api/v1/product-cart/lines/${productId}`).send({ quantity: 99 }).expect(409);
    const removed = await api('a').delete(`/api/v1/product-cart/lines/${productId}`).expect(200);
    expect(removed.body.data.lineCount).toBe(0);
    await api('b').patch(`/api/v1/product-cart/lines/${productId}`).send({ quantity: 1 }).expect(404);
  });

  test('UC-61 removes selected lines atomically, preserves other carts and stock, and safely repeats absent IDs', async () => {
    const first = await idOf('SP-0012'), second = await idOf('SP-0014'), third = await idOf('SP-0031');
    await addToCart('a', 'SP-0012', 1).then(response => expect(response.status).toBe(201));
    await addToCart('a', 'SP-0014', 1).then(response => expect(response.status).toBe(201));
    await addToCart('a', 'SP-0031', 1).then(response => expect(response.status).toBe(201));
    await addToCart('b', 'SP-0012', 1).then(response => expect(response.status).toBe(201));
    const before = await api('a').get('/api/v1/product-cart').expect(200);
    const stock = await product('SP-0012');
    const path = '/api/v1/product-cart/lines/remove';
    await api().post(path).send({ productIds: [first] }).expect(401);
    await api('admin').post(path).send({ productIds: [first] }).expect(403);
    await api('a').post(path).send({ productIds: [first, 'bad'] }).expect(422);
    expect((await api('a').get('/api/v1/product-cart').expect(200)).body.data).toEqual(before.body.data);
    const one = await api('a').post(path).send({ productIds: [first, third] }).expect(200);
    expect(one.body.data).toMatchObject({ lineCount: 1, lines: [{ productId: second }] });
    expect(one.body.data.total).toBe(one.body.data.subtotal - one.body.data.tierDiscount);
    const repeated = await api('a').post(path).send({ productIds: [first, third] }).expect(200);
    expect(repeated.body.data).toEqual(one.body.data);
    const remaining = await api('a').post(path).send({ productIds: [second] }).expect(200);
    expect(remaining.body.data).toMatchObject({ lines: [], lineCount: 0, subtotal: 0, total: 0 });
    const retry = await api('a').post(path).send({ productIds: [first, second] }).expect(200);
    expect(retry.body.data).toEqual(remaining.body.data);
    expect((await api('b').get('/api/v1/product-cart').expect(200)).body.data.lines).toMatchObject([{ productId: first, quantity: 1 }]);
    expect(await product('SP-0012')).toMatchObject({ stockOnHand: stock.stockOnHand, quantityHeld: stock.quantityHeld });
  });
});

describe('placing an order', () => {
  test('checks out all 150 sellable units and only reserves stock when the order is placed', async () => {
    const code = 'SP-0012';
    await models.Product.updateOne({ code }, { $set: { stockOnHand: 152, quantityHeld: 2 } });
    expect((await addToCart('a', code, 150)).status).toBe(201);
    expect(await product(code)).toMatchObject({ stockOnHand: 152, quantityHeld: 2 });
    const placed = (await placePickup('a').expect(201)).body.data;
    expect(placed.lines[0]).toMatchObject({ quantity: 150 });
    expect(await models.ProductOrder.findById(placed.id).lean())
      .toMatchObject({ lines: [expect.objectContaining({ quantity: 150 })] });
    expect(await product(code)).toMatchObject({ stockOnHand: 152, quantityHeld: 152 });
    expect((await api('a').get('/api/v1/product-cart').expect(200)).body.data.lines).toEqual([]);
  });

  test('shipping that would overflow the order amount rolls back checkout and keeps the cart', async () => {
    const code = 'SP-0012';
    const quantity = Number.MAX_SAFE_INTEGER - 1000;
    await models.Product.updateOne({ code }, { $set: { stockOnHand: quantity, sellingPrice: 1 } });
    expect((await addToCart('a', code, quantity)).status).toBe(201);
    const rejected = await placeDelivery('a', addressA._id).expect(422);
    expect(rejected.body.error.code).toBe('PRODUCT_ORDER_AMOUNT_OUT_OF_RANGE');
    expect(await models.ProductOrder.countDocuments()).toBe(0);
    expect(await product(code)).toMatchObject({ stockOnHand: quantity, quantityHeld: 0 });
    expect((await api('a').get('/api/v1/product-cart').expect(200)).body.data.lines[0].quantity).toBe(quantity);
  });

  test('concurrent identical retries return the same order even after the winner empties the cart', async () => {
    await addToCart('a', 'SP-0012', 2);
    const key = idem();
    const results = await Promise.all([placePickup('a', key), placePickup('a', key)]);
    expect(results.map(row => row.status)).toEqual([201, 201]);
    expect(results[0].body.data.id).toBe(results[1].body.data.id);
    expect(await models.ProductOrder.countDocuments()).toBe(1);
    expect((await product('SP-0012')).quantityHeld).toBe(2);
  });
  test('returns the winning receipt when coverage closes during an identical delivery retry', async () => {
    const { ServiceArea } = serviceAreaModels(connection);
    const areaCode = 'DISTRICT_THANH_XUAN', productCode = 'SP-0012', key = idem();
    const users = connection.db.collection('users');
    const { insertedId: adminId } = await users.insertOne({ state: 'ACTIVE', roles: ['ADMIN'] });
    const admin = { ...actors.admin, userId: String(adminId) };
    await ServiceArea.create([{ _id: AREA_POLICY_ID, level: 'CONTROL' },
      { _id: areaCode, level: 'DISTRICT', label: 'Thanh Xuân', enabled: true }]);

    const enteredPreflight = Promise.withResolvers();
    const resumePreflight = Promise.withResolvers();
    const areaCatalog = createServiceAreaCatalog(connection);
    const controller = createProductOrderController(createProductOrderService({
      connection,
      areaCatalog: {
        async assertOpen(code, session) {
          enteredPreflight.resolve();
          await resumePreflight.promise;
          return areaCatalog.assertOpen(code, session);
        }
      }
    }));
    const retryApp = express();
    retryApp.use(express.json(), requestId, (req, _res, next) => { req.auth = actors.a; next(); });
    retryApp.post('/api/v1/product-orders', controller.place);
    retryApp.use(errorHandler(() => {}));

    let pending;
    try {
      expect((await addToCart('a', productCode, 2)).status).toBe(201);
      pending = request(retryApp).post('/api/v1/product-orders').set('Idempotency-Key', key)
        .send({ receiveMethod: 'DELIVERY', paymentMethod: 'COD', addressId: String(addressA._id) })
        .then(response => response);
      await Promise.race([enteredPreflight.promise, pending.then(response => {
        throw new Error(`Request completed before it reached preflight (HTTP ${response.status})`);
      })]);
      const winner = await placeDelivery('a', addressA._id, key).expect(201);
      await createServiceAreaManagement({ connection }).change(admin, {
        codes: [areaCode], enabled: false, expectedVersion: 0, reason: 'Synthetic closure during checkout'
      }, idem());
      resumePreflight.resolve();

      const replayed = await pending;
      expect(replayed.status).toBe(201);
      expect(replayed.body.data).toEqual(winner.body.data);
      expect(await models.ProductOrder.countDocuments()).toBe(1);
      expect(await product(productCode)).toMatchObject({ stockOnHand: 15, quantityHeld: 2 });
    } finally {
      resumePreflight.resolve();
      await pending?.catch(() => {});
      await ServiceArea.deleteMany({ _id: { $in: [AREA_POLICY_ID, areaCode] } });
      await users.deleteOne({ _id: adminId });
    }
  });

  test('IT-FE23-UC62-01 creates an order and holds the ordered quantities', async () => {
    await addToCart('a', 'SP-0012', 2); await addToCart('a', 'SP-0031', 1);
    const placed = await placeDelivery('a', addressA._id);
    expect(placed.status).toBe(201);
    expect(placed.body.data).toMatchObject({ code: 'DH-0001', status: 'PLACED', receiveMethod: 'DELIVERY', paymentMethod: 'COD',
      paid: false, subtotal: 600000, shippingFee: 25000, total: 625000, trackingCode: null });
    expect(placed.body.data.deliveryAddress).toMatchObject({ areaCode: 'DISTRICT_THANH_XUAN' });
    expect(placed.body.data.lines.map((line) => line.unitPrice).sort()).toEqual([100000, 250000]);
    expect(await product('SP-0012')).toMatchObject({ stockOnHand: 15, quantityHeld: 2 });
    expect(await product('SP-0031')).toMatchObject({ stockOnHand: 9, quantityHeld: 1 });
    expect((await api('a').get('/api/v1/product-cart').expect(200)).body.data.lineCount).toBe(0);
  });

  test('an empty-cart attempt does not use up an order number', async () => {
    expect((await placePickup('a')).body.error.code).toBe('CART_EMPTY');
    await addToCart('a', 'SP-0020', 1);
    expect((await placePickup('a')).body.data.code).toBe('DH-0001');
  });

  test('pickup orders carry no address or fee', async () => {
    await addToCart('a', 'SP-0020', 2);
    const placed = await placePickup('a');
    expect(placed.status).toBe(201);
    expect(placed.body.data).toMatchObject({ receiveMethod: 'PICKUP', paymentMethod: 'PAY_AT_SHOP', shippingFee: 0, total: 90000, deliveryAddress: null });
  });

  test('replaying the same key returns the same order without holding twice', async () => {
    await addToCart('a', 'SP-0012', 2);
    const key = idem();
    const first = await placeDelivery('a', addressA._id, key);
    const again = await placeDelivery('a', addressA._id, key);
    expect(again.body.data.id).toBe(first.body.data.id);
    expect((await product('SP-0012')).quantityHeld).toBe(2);
    await addToCart('a', 'SP-0012', 1);
    const other = await placePickup('a', key);
    expect(other.status).toBe(409);
    expect(other.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  test('IT-FE23-UC62-03 validates the delivery service area and calculates its shipping fee', async () => {
    expect((await placeDelivery('a', addressA._id)).body.error.code).toBe('CART_EMPTY');
    await addToCart('a', 'SP-0012', 1);
    const noAddress = await api('a').post('/api/v1/product-orders').set('Idempotency-Key', idem())
      .send({ receiveMethod: 'DELIVERY', paymentMethod: 'COD' });
    expect(noAddress.status).toBe(422); expect(noAddress.body.error.code).toBe('ADDRESS_REQUIRED');
    expect((await placeDelivery('a', addressOutside._id)).body.error.code).toBe('ADDRESS_OUT_OF_SERVICE_AREA');
    expect((await placeDelivery('a', addressB._id)).status).toBe(404);
    await api('a').post('/api/v1/product-orders').send({ receiveMethod: 'PICKUP', paymentMethod: 'PAY_AT_SHOP' }).expect(422);
    await api('a').post('/api/v1/product-orders').set('Idempotency-Key', idem())
      .send({ receiveMethod: 'DELIVERY', paymentMethod: 'PAY_AT_SHOP', addressId: String(addressA._id) }).expect(422);
    expect((await product('SP-0012')).quantityHeld).toBe(0);
    const placed = await placeDelivery('a', addressA._id).expect(201);
    expect(placed.body.data).toMatchObject({ shippingFee: 25000, total: 275000,
      deliveryAddress: { areaCode: 'DISTRICT_THANH_XUAN' } });
  });

  test('ST-ORD-09 rejects a saved delivery address after Admin closes its area and allows pickup and reopened delivery', async () => {
    const { ServiceArea } = serviceAreaModels(connection);
    const { CustomerAddress } = petCareModels(connection);
    const areaCode = 'DISTRICT_BA_DINH', productCode = 'SP-0012';
    const customerId = new mongoose.Types.ObjectId(actors.a.userId);
    await connection.db.collection('users').insertOne({ _id: customerId, displayName: 'Synthetic delivery customer',
      state: 'ACTIVE', roles: ['CUSTOMER'], authEpoch: 0, version: 0 });
    const { insertedId: adminId } = await connection.db.collection('users').insertOne({ state: 'ACTIVE', roles: ['ADMIN'] });
    const admin = { ...actors.admin, userId: String(adminId) };
    const areaManagement = createServiceAreaManagement({ connection });
    const areaCatalog = createServiceAreaCatalog(connection);
    const addresses = createPetCareManagement({ repository: { connection, models: petCareModels(connection) },
      coverageAreas: () => areaCatalog.list() });
    await ServiceArea.create([{ _id: AREA_POLICY_ID, level: 'CONTROL' },
      { _id: areaCode, level: 'DISTRICT', label: 'Ba Đình', enabled: true }]);
    try {
      const address = await addresses.createAddress(actors.a.userId, {
        label: 'Nhà tại Ba Đình', location: 'Địa chỉ tổng hợp, Ba Đình', areaCode,
        contactName: 'Synthetic delivery contact', contactPhone: '0912345678',
        coordinates: [105.82, 21.04], pointConfirmed: true
      }, idem());
      const saved = async () => (await addresses.listAddresses(actors.a.userId)).find(row => String(row._id) === address.id);
      expect(await saved()).toMatchObject({ areaCode, served: true });
      const changeArea = (enabled, expectedVersion) => areaManagement.change(admin, {
        codes: [areaCode], enabled, expectedVersion, reason: 'Synthetic coverage change'
      }, idem());
      await changeArea(false, 0);
      expect(await saved()).toMatchObject({ areaCode, served: false });

      await addToCart('a', productCode, 1).then(response => expect(response.status).toBe(201));
      const stock = await product(productCode);
      const before = await models.ProductOrder.countDocuments();
      const blocked = await api('a').post('/api/v1/product-orders').set('Idempotency-Key', idem())
        .send({ receiveMethod: 'DELIVERY', paymentMethod: 'PREPAID', addressId: address.id });
      expect(blocked.status).toBe(422);
      expect(blocked.body.error.code).toBe('ADDRESS_OUT_OF_SERVICE_AREA');
      expect(await models.ProductOrder.countDocuments()).toBe(before);
      expect(await product(productCode)).toMatchObject({ stockOnHand: stock.stockOnHand, quantityHeld: stock.quantityHeld });
      expect((await api('a').get('/api/v1/product-cart').expect(200)).body.data.lines[0].available)
        .toBe(stock.stockOnHand - stock.quantityHeld);

      const pickup = await placePickup('a').expect(201);
      expect(pickup.body.data).toMatchObject({ receiveMethod: 'PICKUP', shippingFee: 0, deliveryAddress: null });

      await changeArea(true, 1);
      expect(await saved()).toMatchObject({ areaCode, served: true });
      await addToCart('a', productCode, 1).then(response => expect(response.status).toBe(201));
      const delivery = await placeDelivery('a', address.id).expect(201);
      expect(delivery.body.data).toMatchObject({ shippingFee: 25000, deliveryAddress: { areaCode } });
    } finally {
      await ServiceArea.deleteMany({ _id: { $in: [AREA_POLICY_ID, areaCode] } });
      await CustomerAddress.deleteOne({ ownerId: actors.a.userId, areaCode });
      await connection.db.collection('users').deleteOne({ _id: adminId });
      await connection.db.collection('users').deleteOne({ _id: customerId });
    }
  });

  test('creates no order and holds nothing when one line no longer fits', async () => {
    await addToCart('a', 'SP-0012', 2); await addToCart('a', 'SP-0014', 5);
    await models.Product.updateOne({ code: 'SP-0014' }, { $set: { stockOnHand: 3 } });
    const failed = await placeDelivery('a', addressA._id);
    expect(failed.status).toBe(409);
    expect(failed.body.error).toMatchObject({ code: 'PRODUCT_QUANTITY_EXCEEDS_AVAILABLE', available: 3 });
    expect(await models.ProductOrder.countDocuments()).toBe(0);
    expect((await product('SP-0012')).quantityHeld).toBe(0);
    expect((await api('a').get('/api/v1/product-cart').expect(200)).body.data.lineCount).toBe(2);
  });

  test('two concurrent orders can never hold more than the sellable quantity', async () => {
    await models.Product.updateOne({ code: 'SP-0031' }, { $set: { stockOnHand: 5 } });
    await addToCart('a', 'SP-0031', 3); await addToCart('b', 'SP-0031', 3);
    const results = await Promise.all([placeDelivery('a', addressA._id), placeDelivery('b', addressB._id)]);
    expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
    expect((await product('SP-0031')).quantityHeld).toBe(3);
    expect(await models.ProductOrder.countDocuments()).toBe(1);
  });

  test('price changes after ordering do not touch the placed order', async () => {
    await addToCart('a', 'SP-0012', 1);
    const placed = await placePickup('a');
    await models.Product.updateOne({ code: 'SP-0012' }, { $set: { sellingPrice: 999000 } });
    const read = await api('a').get(`/api/v1/product-orders/${placed.body.data.id}`).expect(200);
    expect(read.body.data).toMatchObject({ subtotal: 250000, total: 250000 });
  });
});

describe('reading orders', () => {
  test('IT-FE23-UC63-01 returns the Customer order list and complete owned order details', async () => {
    await addToCart('a', 'SP-0012', 1);
    const placed = await placePickup('a');
    await addToCart('b', 'SP-0020', 1); await placePickup('b');
    const mine = await api('a').get('/api/v1/product-orders').expect(200);
    expect(mine.body.data.items).toHaveLength(1);
    const detail = await api('a').get(`/api/v1/product-orders/${placed.body.data.id}`).expect(200);
    expect(detail.body.data).toMatchObject({ id: placed.body.data.id, code: placed.body.data.code,
      status: 'PLACED', paymentMethod: 'PAY_AT_SHOP', paid: false,
      lines: [{ productCode: 'SP-0012', quantity: 1 }] });
    await api('b').get(`/api/v1/product-orders/${placed.body.data.id}`).expect(404);
    await api().get('/api/v1/product-orders').expect(401);
    await api('admin').get('/api/v1/product-orders').expect(403);
  });
});

test.todo('IT-FE23-UC62-04 creates a payOS payment link for a prepaid product order (covered separately from the FE23 cart fixtures)');
test.todo('IT-FE23-UC62-05 verifies and records a payOS product-order webhook exactly once (covered separately from the FE23 cart fixtures)');
test.todo('IT-FE23-UC62-06 cancels an overdue unpaid prepaid order and releases its hold (expiry job not run by this suite)');

describe('feature flag', () => {
  test('mounts nothing unless explicitly enabled and rejects invalid values', () => {
    const context = { config: { auth: { enabled: true } }, connection };
    expect(productSalesRuntimeModules({ ...context, env: {} })).toEqual([]);
    expect(productSalesRuntimeModules({ ...context, env: { PRODUCT_SALES_ENABLED: 'false' } })).toEqual([]);
    expect(() => productSalesRuntimeModules({ ...context, env: { PRODUCT_SALES_ENABLED: 'yes' } })).toThrow(TypeError);
  });
});
