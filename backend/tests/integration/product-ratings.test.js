import { beforeAll, afterAll, beforeEach, describe, test, expect } from '@jest/globals';
import { createServer } from 'node:http';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import { productSalesRuntimeModules } from '../../src/routes/product-sales.routes.js';
import { productSalesModels } from '../../src/models/product.model.js';
import { userModel } from '../../src/models/user.model.js';
import { requestId, errorHandler } from '../../src/middlewares/http.js';
import { registerModules } from '../../src/routes/module-registry.js';
import { COUNTER_CHANNEL, COUNTER_PAYMENT_METHOD, COUNTER_RECEIVE_METHOD } from '../../src/constants/counter-sale-fields.js';
import { PRODUCT_RATING_WINDOW_MS } from '../../src/constants/product-rating-fields.js';

const oid = () => new mongoose.Types.ObjectId();
const DAY_MS = 86_400_000;
const BASE_NOW = Date.parse('2026-11-25T08:00:00.000Z');
let currentNow = BASE_NOW;

const actors = {
  customerA: { userId: String(oid()), roles: ['CUSTOMER'], state: 'ACTIVE' },
  customerB: { userId: String(oid()), roles: ['CUSTOMER'], state: 'ACTIVE' },
  admin: { userId: String(oid()), roles: ['ADMIN'], state: 'ACTIVE' },
  saleStaff: { userId: String(oid()), roles: ['SALE_STAFF'], state: 'ACTIVE' },
  staff: { userId: String(oid()), roles: ['STAFF'], state: 'ACTIVE' },
  sitter: { userId: String(oid()), roles: ['PET_SITTER'], state: 'ACTIVE' }
};

const CONTACT_KEYS = {
  contactLookupSecret: 'synthetic-contact-lookup-secret-0123',
  contactEncryptionKey: 'synthetic-contact-encryption-key'
};

let replica, connection, server, base, models, User, product1, product2, codeSeq = 0;
const nextOrderCode = () => `DH-${String(++codeSeq).padStart(4, '0')}`;
const nextKey = () => `synthetic-rating-order-${String(++codeSeq).padStart(6, '0')}`;

const api = (who = null) => {
  const call = (method, path) => {
    const req = request(base)[method](path);
    if (who) req.set('x-test-actor', who);
    if (method !== 'get') req.set('Origin', base).set('X-CSRF-Token', 'synthetic-csrf');
    return req;
  };
  return { get: (p) => call('get', p), post: (p) => call('post', p) };
};

async function createOnlineOrder({ customerId, lines, status = 'DELIVERED', receiveMethod = 'DELIVERY', deliveredAt = new Date(BASE_NOW - 2 * DAY_MS) }) {
  const orderLines = lines.map((p) => ({
    productId: p._id,
    productCode: p.code,
    productName: p.name,
    quantity: 1,
    sellingPriceWhenOrdered: p.sellingPrice,
    unitDiscount: 0
  }));
  const subtotal = orderLines.reduce((sum, l) => sum + l.sellingPriceWhenOrdered * l.quantity, 0);
  const shippingFee = receiveMethod === 'DELIVERY' ? 25000 : 0;
  return models.ProductOrder.create({
    code: nextOrderCode(),
    channel: 'ONLINE',
    customerId: new mongoose.Types.ObjectId(customerId),
    lines: orderLines,
    receiveMethod,
    paymentMethod: receiveMethod === 'DELIVERY' ? 'COD' : 'PAY_AT_SHOP',
    paid: status === 'DELIVERED' || status === 'PICKED_UP',
    status,
    ...(deliveredAt ? { deliveredAt } : {}),
    ...(status === 'DELIVERED' ? { deliveredBy: 'STAFF' } : {}),
    subtotal,
    shippingFee,
    total: subtotal + shippingFee,
    idempotencyKey: nextKey(),
    requestFingerprint: nextKey(),
    version: 0
  });
}

async function createCounterOrder({ customerId = null, product }) {
  return models.ProductOrder.create({
    code: nextOrderCode(),
    channel: COUNTER_CHANNEL,
    ...(customerId ? { customerId: new mongoose.Types.ObjectId(customerId) } : {}),
    counterCreatedBy: new mongoose.Types.ObjectId(actors.saleStaff.userId),
    counterCreatedByName: 'Sale Staff Test',
    counterCustomerName: customerId ? 'Nguyễn Văn An' : undefined,
    lines: [{
      productId: product._id,
      productCode: product.code,
      productName: product.name,
      quantity: 1,
      sellingPriceWhenOrdered: product.sellingPrice,
      unitDiscount: 0
    }],
    receiveMethod: COUNTER_RECEIVE_METHOD,
    paymentMethod: COUNTER_PAYMENT_METHOD,
    paid: true,
    status: 'COMPLETED',
    completedAt: new Date(BASE_NOW - DAY_MS),
    subtotal: product.sellingPrice,
    shippingFee: 0,
    total: product.sellingPrice,
    idempotencyKey: nextKey(),
    requestFingerprint: nextKey(),
    version: 0
  });
}

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_product_ratings' }).asPromise();
  models = productSalesModels(connection);
  User = userModel(connection);
  await Promise.all([
    models.Product.createCollection(),
    models.ProductOrder.createCollection(),
    models.ProductRating.createCollection(),
    User.createCollection()
  ]);
  await Promise.all([
    models.Product.createIndexes(),
    models.ProductOrder.createIndexes(),
    models.ProductRating.createIndexes(),
    User.createIndexes()
  ]);

  const session = {
    authenticate: async (req) => {
      const actor = actors[req.get('x-test-actor')];
      return actor ? { ...actor, expiresAt: currentNow + 60_000 } : null;
    },
    verifyCsrf: async (_actor, token) => token === 'synthetic-csrf'
  };

  const app = express();
  app.use(requestId);
  app.use(express.json());
  registerModules(app, productSalesRuntimeModules({
    config: { auth: { enabled: true, tokenSecret: 'synthetic-token', csrfSecret: 'synthetic-csrf', ...CONTACT_KEYS } },
    connection,
    env: { PRODUCT_SALES_ENABLED: 'true' },
    clock: () => currentNow,
    sessionService: session
  }));
  app.use(errorHandler(() => {}));
  server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server?.close(resolve));
  await connection?.close();
  await replica?.stop();
});

beforeEach(async () => {
  currentNow = BASE_NOW;
  await Promise.all([
    models.ProductRating.deleteMany({}),
    models.ProductOrder.deleteMany({}),
    models.Product.deleteMany({}),
    User.deleteMany({}),
    connection.db.collection('notifications').deleteMany({})
  ]);
  await User.insertMany([
    { _id: new mongoose.Types.ObjectId(actors.customerA.userId), displayName: 'Nguyễn Văn An', roles: ['CUSTOMER'], state: 'ACTIVE' },
    { _id: new mongoose.Types.ObjectId(actors.customerB.userId), displayName: 'Trần Thị Mai Linh', roles: ['CUSTOMER'], state: 'ACTIVE' },
    { _id: new mongoose.Types.ObjectId(actors.admin.userId), displayName: 'Quản Trị Viên', roles: ['ADMIN'], state: 'ACTIVE' },
    { _id: new mongoose.Types.ObjectId(actors.saleStaff.userId), displayName: 'Nhân Viên Bán Hàng', roles: ['SALE_STAFF'], state: 'ACTIVE' },
    { _id: new mongoose.Types.ObjectId(actors.staff.userId), displayName: 'Nhân Viên Vận Hành', roles: ['STAFF'], state: 'ACTIVE' },
    { _id: new mongoose.Types.ObjectId(actors.sitter.userId), displayName: 'Người Chăm Sóc', roles: ['PET_SITTER'], state: 'ACTIVE' }
  ]);
  [product1, product2] = await models.Product.create([
    { code: 'SP-0001', name: 'Thức ăn hạt cho chó', category: 'FOOD', petType: 'DOG', description: 'Hạt dinh dưỡng', photos: ['/assets/products/sp1.webp'], sellingPrice: 250000, stockOnHand: 20, visible: true },
    { code: 'SP-0002', name: 'Vòng cổ chuông cho mèo', category: 'ACCESSORY', petType: 'CAT', description: 'Vòng cổ mềm mại', photos: ['/assets/products/sp2.webp'], sellingPrice: 85000, stockOnHand: 15, visible: true }
  ]);
});

describe('Product Ratings (R3 GBR-54, UC-97, UC-98)', () => {
  test('allows rating delivered and picked-up online orders within 30 days and updates My Orders + public summary', async () => {
    const delivered = await createOnlineOrder({
      customerId: actors.customerA.userId,
      lines: [product1, product2],
      status: 'DELIVERED',
      receiveMethod: 'DELIVERY',
      deliveredAt: new Date(BASE_NOW - 5 * DAY_MS)
    });
    const pickedUpBoundary = await createOnlineOrder({
      customerId: actors.customerB.userId,
      lines: [product1],
      status: 'PICKED_UP',
      receiveMethod: 'PICKUP',
      deliveredAt: new Date(BASE_NOW - PRODUCT_RATING_WINDOW_MS)
    });

    const beforeOrder = (await api('customerA').get(`/api/v1/product-orders/${delivered._id}`).expect(200)).body.data;
    expect(beforeOrder.lines[0]).toMatchObject({ productId: String(product1._id), rated: false, canRate: true, productPhoto: '/assets/products/sp1.webp' });
    expect(Date.parse(beforeOrder.lines[0].ratingDeadlineAt)).toBe(delivered.deliveredAt.getTime() + PRODUCT_RATING_WINDOW_MS);

    const created1 = (await api('customerA').post(`/api/v1/product-orders/${delivered._id}/ratings`)
      .send({ productId: String(product1._id), rating: 5, comment: 'Cún nhà mình rất thích!' }).expect(201)).body.data;
    expect(created1).toMatchObject({ rating: 5, comment: 'Cún nhà mình rất thích!', reviewerName: 'Nguyễn V. A.', status: 'SHOWN' });

    const created2 = (await api('customerB').post(`/api/v1/product-orders/${pickedUpBoundary._id}/ratings`)
      .send({ productId: String(product1._id), rating: 4 }).expect(201)).body.data;
    expect(created2).toMatchObject({ rating: 4, comment: '', reviewerName: 'Trần T. M. L.', status: 'SHOWN' });

    const afterOrder = (await api('customerA').get(`/api/v1/product-orders/${delivered._id}`).expect(200)).body.data;
    expect(afterOrder.lines.find((l) => l.productId === String(product1._id))).toMatchObject({ rated: true, canRate: false });
    expect(afterOrder.lines.find((l) => l.productId === String(product2._id))).toMatchObject({ rated: false, canRate: true });

    // Guest reads public catalog and ratings; full customer names NEVER appear
    const listRes = (await api(null).get('/api/v1/products').expect(200)).body.data;
    const p1Card = listRes.items.find((item) => item.id === String(product1._id));
    const p2Card = listRes.items.find((item) => item.id === String(product2._id));
    expect(p1Card).toMatchObject({ ratingAverage: 4.5, ratingCount: 2 });
    expect(p2Card).toMatchObject({ ratingAverage: null, ratingCount: 0 });

    const detailRes = (await api(null).get(`/api/v1/products/${product1._id}`).expect(200)).body.data;
    expect(detailRes).toMatchObject({ ratingAverage: 4.5, ratingCount: 2 });

    const publicRatingsRes = await api(null).get(`/api/v1/products/${product1._id}/ratings`).expect(200);
    expect(publicRatingsRes.body.data.summary).toEqual({ average: 4.5, count: 2 });
    expect(publicRatingsRes.body.data.items.map((row) => row.reviewerName)).toEqual(['Trần T. M. L.', 'Nguyễn V. A.']);
    const rawPublicJson = JSON.stringify(publicRatingsRes.body);
    expect(rawPublicJson).not.toContain('Nguyễn Văn An');
    expect(rawPublicJson).not.toContain('Trần Thị Mai Linh');
    expect(rawPublicJson).not.toContain('customerName');
    expect(rawPublicJson).not.toContain('customerId');
    expect(rawPublicJson).not.toContain('orderCode');
  });

  test('rejects ratings past 30 days, counter orders, other customers, non-delivered/picked-up orders, duplicates, and concurrent duplicates', async () => {
    const expired = await createOnlineOrder({
      customerId: actors.customerA.userId,
      lines: [product1],
      status: 'DELIVERED',
      deliveredAt: new Date(BASE_NOW - PRODUCT_RATING_WINDOW_MS - 1000)
    });
    const expiredRes = await api('customerA').post(`/api/v1/product-orders/${expired._id}/ratings`)
      .send({ productId: String(product1._id), rating: 5 }).expect(409);
    expect(expiredRes.body.error).toMatchObject({ code: 'PRODUCT_RATING_WINDOW_EXPIRED', messageCode: 'MSG185' });
    const expiredOrderView = (await api('customerA').get(`/api/v1/product-orders/${expired._id}`).expect(200)).body.data;
    expect(expiredOrderView.lines[0]).toMatchObject({ rated: false, canRate: false });

    const counterSameCustomer = await createCounterOrder({ customerId: actors.customerA.userId, product: product1 });
    const counterRes = await api('customerA').post(`/api/v1/product-orders/${counterSameCustomer._id}/ratings`)
      .send({ productId: String(product1._id), rating: 5 }).expect(409);
    expect(counterRes.body.error.code).toBe('PRODUCT_RATING_COUNTER_ORDER');

    const otherCustomerOrder = await createOnlineOrder({
      customerId: actors.customerB.userId,
      lines: [product1],
      status: 'DELIVERED',
      deliveredAt: new Date(BASE_NOW - DAY_MS)
    });
    await api('customerA').post(`/api/v1/product-orders/${otherCustomerOrder._id}/ratings`)
      .send({ productId: String(product1._id), rating: 5 }).expect(403);

    for (const badStatus of ['PLACED', 'HANDED_TO_CARRIER', 'READY', 'CANCELLED', 'RETURNED']) {
      const order = await createOnlineOrder({
        customerId: actors.customerA.userId,
        lines: [product1],
        status: badStatus,
        receiveMethod: badStatus === 'READY' ? 'PICKUP' : 'DELIVERY',
        deliveredAt: null
      });
      const res = await api('customerA').post(`/api/v1/product-orders/${order._id}/ratings`)
        .send({ productId: String(product1._id), rating: 5 }).expect(409);
      expect(res.body.error.code).toBe('PRODUCT_RATING_ORDER_NOT_ELIGIBLE');
    }

    // Duplicate sequential submission
    const validOrder = await createOnlineOrder({
      customerId: actors.customerA.userId,
      lines: [product1, product2],
      status: 'DELIVERED',
      deliveredAt: new Date(BASE_NOW - DAY_MS)
    });
    await api('customerA').post(`/api/v1/product-orders/${validOrder._id}/ratings`)
      .send({ productId: String(product1._id), rating: 4 }).expect(201);
    const secondRes = await api('customerA').post(`/api/v1/product-orders/${validOrder._id}/ratings`)
      .send({ productId: String(product1._id), rating: 5 }).expect(409);
    expect(secondRes.body.error).toMatchObject({ code: 'PRODUCT_RATING_ALREADY_SUBMITTED', messageCode: 'MSG185' });

    // Concurrent duplicate submission (relies on DB unique index { orderId: 1, productId: 1 })
    const [r1, r2] = await Promise.all([
      api('customerA').post(`/api/v1/product-orders/${validOrder._id}/ratings`).send({ productId: String(product2._id), rating: 5, comment: 'Lần 1' }),
      api('customerA').post(`/api/v1/product-orders/${validOrder._id}/ratings`).send({ productId: String(product2._id), rating: 3, comment: 'Lần 2' })
    ]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);
    const rejected = r1.status === 409 ? r1 : r2;
    expect(rejected.body.error).toMatchObject({ code: 'PRODUCT_RATING_ALREADY_SUBMITTED', messageCode: 'MSG185' });
    expect(await models.ProductRating.countDocuments({ orderId: validOrder._id, productId: product2._id })).toBe(1);
  });

  test('Admin hides rating with mandatory reason (excluded from average/public, no customer notification) and shows it again', async () => {
    const o1 = await createOnlineOrder({ customerId: actors.customerA.userId, lines: [product1], status: 'DELIVERED' });
    const o2 = await createOnlineOrder({ customerId: actors.customerB.userId, lines: [product1], status: 'PICKED_UP', receiveMethod: 'PICKUP' });

    const ratingA = (await api('customerA').post(`/api/v1/product-orders/${o1._id}/ratings`)
      .send({ productId: String(product1._id), rating: 5, comment: 'Hàng chuẩn!' }).expect(201)).body.data;
    await api('customerB').post(`/api/v1/product-orders/${o2._id}/ratings`)
      .send({ productId: String(product1._id), rating: 1, comment: 'Liên hệ 0912345678 mua rẻ hơn' }).expect(201);

    // Before hide: average = (5 + 1)/2 = 3.0, count = 2
    expect((await api(null).get(`/api/v1/products/${product1._id}`).expect(200)).body.data).toMatchObject({ ratingAverage: 3, ratingCount: 2 });

    // Admin list shows full customer names
    const adminList = (await api('admin').get('/api/v1/admin/product-ratings').expect(200)).body.data;
    expect(adminList.total).toBe(2);
    const ratingB = adminList.items.find((row) => row.customerName === 'Trần Thị Mai Linh');
    expect(ratingB).toMatchObject({ status: 'SHOWN', rating: 1, productCode: 'SP-0001' });

    // Empty reason is rejected (MSG01)
    const missingReason = await api('admin').post(`/api/v1/admin/product-ratings/${ratingB.id}/hide`).send({ reason: '   ' }).expect(422);
    expect(missingReason.body.error).toMatchObject({ code: 'VALIDATION_FAILED', messageCode: 'MSG01', fields: { reason: 'REQUIRED' } });

    // Admin hides ratingB with valid reason
    const hidden = (await api('admin').post(`/api/v1/admin/product-ratings/${ratingB.id}/hide`)
      .send({ reason: 'Chứa số điện thoại cá nhân và nội dung quảng cáo.' }).expect(200)).body.data;
    expect(hidden).toMatchObject({
      id: ratingB.id,
      status: 'HIDDEN',
      hiddenReason: 'Chứa số điện thoại cá nhân và nội dung quảng cáo.',
      hiddenBy: actors.admin.userId,
      hiddenByName: 'Quản Trị Viên'
    });
    expect(hidden.hiddenAt).toBeTruthy();

    // Customer is NOT notified
    expect(await connection.db.collection('notifications').countDocuments()).toBe(0);

    // Public average & ratings exclude the hidden rating
    expect((await api(null).get(`/api/v1/products/${product1._id}`).expect(200)).body.data).toMatchObject({ ratingAverage: 5, ratingCount: 1 });
    const pubAfterHide = (await api(null).get(`/api/v1/products/${product1._id}/ratings`).expect(200)).body.data;
    expect(pubAfterHide.summary).toEqual({ average: 5, count: 1 });
    expect(pubAfterHide.items.map((r) => r.id)).toEqual([ratingA.id]);

    // Customer B still sees rated: true, canRate: false on My Orders and cannot submit again
    const orderBView = (await api('customerB').get(`/api/v1/product-orders/${o2._id}`).expect(200)).body.data;
    expect(orderBView.lines[0]).toMatchObject({ rated: true, canRate: false });

    // Admin filter checks (product code/name, stars, status)
    expect((await api('admin').get('/api/v1/admin/product-ratings?status=HIDDEN').expect(200)).body.data.items.map((r) => r.id)).toEqual([ratingB.id]);
    expect((await api('admin').get('/api/v1/admin/product-ratings?status=SHOWN&rating=5').expect(200)).body.data.items.map((r) => r.id)).toEqual([ratingA.id]);
    expect((await api('admin').get('/api/v1/admin/product-ratings?product=SP-0001').expect(200)).body.data.total).toBe(2);
    expect((await api('admin').get('/api/v1/admin/product-ratings?product=khong-ton-tai').expect(200)).body.data.total).toBe(0);

    // Admin restores ("Hiện lại") ratingB -> recalculated into average and reappears publicly
    const restored = (await api('admin').post(`/api/v1/admin/product-ratings/${ratingB.id}/show`).send({}).expect(200)).body.data;
    expect(restored).toMatchObject({ id: ratingB.id, status: 'SHOWN', hiddenReason: null, hiddenBy: null, hiddenByName: null, hiddenAt: null });

    expect((await api(null).get(`/api/v1/products/${product1._id}`).expect(200)).body.data).toMatchObject({ ratingAverage: 3, ratingCount: 2 });
    expect((await api(null).get(`/api/v1/products/${product1._id}/ratings`).expect(200)).body.data.items).toHaveLength(2);
  });

  test('enforces role permissions: Admin API is Admin-only; submit is Customer-only; public ratings work for guest', async () => {
    const order = await createOnlineOrder({ customerId: actors.customerA.userId, lines: [product1], status: 'DELIVERED' });
    const rating = (await api('customerA').post(`/api/v1/product-orders/${order._id}/ratings`)
      .send({ productId: String(product1._id), rating: 5 }).expect(201)).body.data;

    // Public ratings open to guest
    await api(null).get(`/api/v1/products/${product1._id}/ratings`).expect(200);

    // Submit is Customer-only
    await api(null).post(`/api/v1/product-orders/${order._id}/ratings`).send({ productId: String(product1._id), rating: 5 }).expect(401);
    for (const nonCustomer of ['admin', 'saleStaff', 'staff', 'sitter']) {
      await api(nonCustomer).post(`/api/v1/product-orders/${order._id}/ratings`).send({ productId: String(product1._id), rating: 5 }).expect(403);
    }

    // Admin API is Admin-only
    await api(null).get('/api/v1/admin/product-ratings').expect(401);
    await api(null).post(`/api/v1/admin/product-ratings/${rating.id}/hide`).send({ reason: 'test' }).expect(401);
    for (const nonAdmin of ['customerA', 'saleStaff', 'staff', 'sitter']) {
      await api(nonAdmin).get('/api/v1/admin/product-ratings').expect(403);
      await api(nonAdmin).post(`/api/v1/admin/product-ratings/${rating.id}/hide`).send({ reason: 'test' }).expect(403);
      await api(nonAdmin).post(`/api/v1/admin/product-ratings/${rating.id}/show`).send({}).expect(403);
    }
    await api('admin').get('/api/v1/admin/product-ratings').expect(200);
  });

  test('paginates public ratings 10 per page newest first', async () => {
    for (let i = 0; i < 12; i += 1) {
      currentNow = BASE_NOW + i * 60_000;
      const o = await createOnlineOrder({
        customerId: actors.customerA.userId,
        lines: [product1],
        status: 'DELIVERED',
        deliveredAt: new Date(BASE_NOW - DAY_MS)
      });
      await api('customerA').post(`/api/v1/product-orders/${o._id}/ratings`)
        .send({ productId: String(product1._id), rating: 5, comment: `Nhận xét #${i + 1}` }).expect(201);
    }
    const page1 = (await api(null).get(`/api/v1/products/${product1._id}/ratings?page=1`).expect(200)).body.data;
    expect(page1).toMatchObject({ page: 1, limit: 10, total: 12 });
    expect(page1.items).toHaveLength(10);
    expect(page1.items[0].comment).toBe('Nhận xét #12');
    const page2 = (await api(null).get(`/api/v1/products/${product1._id}/ratings?page=2`).expect(200)).body.data;
    expect(page2).toMatchObject({ page: 2, limit: 10, total: 12 });
    expect(page2.items).toHaveLength(2);
    expect(page2.items[1].comment).toBe('Nhận xét #1');
  });
});
