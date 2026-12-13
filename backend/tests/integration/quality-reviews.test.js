import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import { createServer } from 'node:http';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import { createReviewRouter } from '../../src/routes/review.routes.js';
import { createReviewService } from '../../src/services/reviews/review.service.js';
import { createMongoCustomerReviewRepository } from '../../src/services/reviews/mongo-customer-review.repository.js';
import { createSitterReviewService } from '../../src/services/reviews/sitter-review.service.js';
import { productSalesRuntimeModules } from '../../src/routes/product-sales.routes.js';
import { productSalesModels } from '../../src/models/product.model.js';
import { customerReviewModels } from '../../src/models/customer-review.model.js';
import { payrollModels } from '../../src/models/payroll.model.js';
import { financeSourceModels } from '../../src/models/finance-source.model.js';
import { matchingModels } from '../../src/models/sitter-matching.model.js';
import { userModel } from '../../src/models/user.model.js';
import { requestId, errorHandler } from '../../src/middlewares/http.js';
import { registerModules } from '../../src/routes/module-registry.js';

const oid = () => new mongoose.Types.ObjectId();
const DAY_MS = 86_400_000;
const BASE_NOW = Date.parse('2026-12-01T10:00:00.000Z');

const actors = {
  customerA: { userId: String(oid()), roles: ['CUSTOMER'], state: 'ACTIVE', expiresAt: BASE_NOW + DAY_MS },
  customerB: { userId: String(oid()), roles: ['CUSTOMER'], state: 'ACTIVE', expiresAt: BASE_NOW + DAY_MS },
  sitterA: { userId: String(oid()), roles: ['PET_SITTER'], state: 'ACTIVE', expiresAt: BASE_NOW + DAY_MS },
  sitterB: { userId: String(oid()), roles: ['PET_SITTER'], state: 'ACTIVE', expiresAt: BASE_NOW + DAY_MS },
  staff: { userId: String(oid()), roles: ['STAFF'], state: 'ACTIVE', expiresAt: BASE_NOW + DAY_MS },
  saleStaff: { userId: String(oid()), roles: ['SALE_STAFF'], state: 'ACTIVE', expiresAt: BASE_NOW + DAY_MS },
  admin: { userId: String(oid()), roles: ['ADMIN'], state: 'ACTIVE', expiresAt: BASE_NOW + DAY_MS }
};

let replica, connection, server, base, models, ReviewModels, MatchingModels, User;

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'pwc_quality_reviews_test' }).asPromise();
  models = productSalesModels(connection);
  ReviewModels = customerReviewModels(connection);
  MatchingModels = matchingModels(connection);
  User = userModel(connection);
  await Promise.all([
    models.Product.syncIndexes(),
    models.ProductOrder.syncIndexes(),
    models.ProductRating.syncIndexes(),
    ReviewModels.CustomerVisitReview.syncIndexes(),
    MatchingModels.SitterVisitOutcome.syncIndexes(),
    User.syncIndexes()
  ]);

  const sessionPort = {
    authenticate: async (req) => actors[req.get('x-test-actor')] ?? null,
    verifyCsrf: async (_actor, token) => token === 'synthetic-csrf'
  };
  const clock = () => BASE_NOW;
  const reviewRepo = createMongoCustomerReviewRepository({ connection, clock });
  const reviewService = createReviewService({ repository: reviewRepo, clock });

  const app = express();
  app.use(express.json(), requestId);
  app.use('/api/v1/reviews', createReviewRouter({ service: reviewService, sessionPort, allowedOrigins: ['http://127.0.0.1'], clock }));
  const productModules = productSalesRuntimeModules({
    config: {
      auth: { enabled: true, tokenSecret: 'a'.repeat(32), csrfSecret: 'b'.repeat(32), contactLookupSecret: 'c'.repeat(32), contactEncryptionKey: 'd'.repeat(32) },
      lowStockThreshold: 5
    },
    connection,
    env: { PRODUCT_SALES_ENABLED: 'true', BOOKING_WEB_ORIGIN: 'http://127.0.0.1' },
    clock,
    sessionService: sessionPort
  });
  registerModules(app, productModules);
  app.use(errorHandler(() => {}));
  server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
}, 60000);

afterAll(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (connection) await connection.close();
  if (replica) await replica.stop();
});

beforeEach(async () => {
  await Promise.all([
    connection.collection('users').deleteMany({}),
    connection.collection('products').deleteMany({}),
    connection.collection('productorders').deleteMany({}),
    connection.collection('productratings').deleteMany({}),
    connection.collection('bookings').deleteMany({}),
    connection.collection('visits').deleteMany({}),
    connection.collection('reviews').deleteMany({}),
    connection.collection('aivisitoutcomes').deleteMany({}),
    payrollModels(connection).PayrollServiceCredit.deleteMany({}),
    financeSourceModels(connection).FinanceSourceEvent.deleteMany({})
  ]);

  await User.insertMany([
    { _id: new mongoose.Types.ObjectId(actors.customerA.userId), displayName: 'Nguyễn Văn An', roles: ['CUSTOMER'], state: 'ACTIVE' },
    { _id: new mongoose.Types.ObjectId(actors.customerB.userId), displayName: 'Trần Thị Bình', roles: ['CUSTOMER'], state: 'ACTIVE' },
    { _id: new mongoose.Types.ObjectId(actors.sitterA.userId), displayName: 'Lê Hoàng Sitter A', roles: ['PET_SITTER'], state: 'ACTIVE' },
    { _id: new mongoose.Types.ObjectId(actors.sitterB.userId), displayName: 'Phạm Minh Sitter B', roles: ['PET_SITTER'], state: 'ACTIVE' },
    { _id: new mongoose.Types.ObjectId(actors.admin.userId), displayName: 'Quản Trị Viên', roles: ['ADMIN'], state: 'ACTIVE' }
  ]);
});

const call = (who, method, path) => {
  const req = request(base)[method](path);
  if (who) req.set('x-test-actor', who);
  if (method !== 'get') req.set('Origin', 'http://127.0.0.1').set('X-CSRF-Token', 'synthetic-csrf');
  return req;
};

test('quality counts all delivered pairs and excludes reviews from orders outside the selected cohort', async () => {
  const customerId = oid(), productId = oid();
  const sample = Array.from({ length: 501 }, (_, n) => ({
    _id: oid(), customerId, code: 'QC-' + n, idempotencyKey: 'QC-' + n, channel: 'ONLINE', status: 'DELIVERED',
    deliveredAt: new Date(BASE_NOW - DAY_MS), lines: [{ productId }]
  }));
  sample[0].lines.push({ productId });
  const old = { ...sample[0], _id: oid(), code: 'QC-old', idempotencyKey: 'QC-old', deliveredAt: new Date(BASE_NOW - 35 * DAY_MS) };
  await connection.collection('productorders').insertMany([...sample, old]);
  await connection.collection('productratings').insertOne({
    orderId: old._id, productId, status: 'SHOWN', rating: 5, submittedAt: new Date(BASE_NOW)
  });
  const out = await call('admin', 'get', '/api/v1/reviews/quality-overview?days=30').expect(200);
  expect(out.body.data.product).toMatchObject({ eligibleCount: 501, totalCount: 1, cohortSubmittedCount: 0, responseRate: 0 });
});

describe('Phase 1 Quality Management & Multi-role Review Integration', () => {
  test('REV-04 & OWASP BOLA: Sitter self-read succeeds without PII; cross-sitter & cross-customer reads return 404', async () => {
    const bookingId = oid();
    const visitId = oid();
    const serviceId = oid();
    const petId = oid();
    await connection.collection('bookings').insertOne({
      _id: bookingId,
      bookingCode: 'BK-9001',
      customerId: new mongoose.Types.ObjectId(actors.customerA.userId),
      state: 'COMPLETED',
      completedAt: new Date(BASE_NOW - 2 * DAY_MS),
      visitIds: [visitId]
    });
    await connection.collection('visits').insertOne({
      _id: visitId,
      bookingId,
      customerId: new mongoose.Types.ObjectId(actors.customerA.userId),
      sitterId: new mongoose.Types.ObjectId(actors.sitterA.userId),
      state: 'COMPLETED',
      startAt: new Date(BASE_NOW - 3 * DAY_MS),
      endAt: new Date(BASE_NOW - 2 * DAY_MS),
      snapshots: { serviceName: 'Chăm sóc tại nhà', pets: [{ _id: petId, species: 'DOG' }] }
    });
    await ReviewModels.CustomerVisitReview.create({
      _id: 'rev-sitter-a-1',
      bookingId: String(bookingId),
      visitId: String(visitId),
      customerId: actors.customerA.userId,
      sitterId: actors.sitterA.userId,
      direction: 'CUSTOMER_TO_SITTER',
      rating: 5,
      comment: 'Bé rất thích, chăm sóc chu đáo.',
      tags: ['Đúng giờ'],
      state: 'PUBLISHED',
      visibility: 'ROLE_SCOPED',
      version: 0,
      createdAt: new Date(BASE_NOW - DAY_MS)
    });
    await MatchingModels.SitterVisitOutcome.create({
      visitId,
      sitterId: new mongoose.Types.ObjectId(actors.sitterA.userId),
      serviceId,
      petIds: [petId],
      species: ['DOG'],
      occurredAt: new Date(BASE_NOW - DAY_MS),
      resolution: 'COMPLETED',
      rating: 5,
      onTime: true,
      verifiedBy: new mongoose.Types.ObjectId(actors.customerA.userId),
      sourceRef: 'customer-review:rev-sitter-a-1:0'
    });

    // Sitter A reads own review via /:reviewId
    const resA = await call('sitterA', 'get', '/api/v1/reviews/rev-sitter-a-1').expect(200);
    expect(resA.body.data).toMatchObject({ id: 'rev-sitter-a-1', rating: 5, comment: 'Bé rất thích, chăm sóc chu đáo.' });
    expect(resA.body.data).not.toHaveProperty('customerId');

    // Sitter B & Customer B get 404 (BOLA)
    await call('sitterB', 'get', '/api/v1/reviews/rev-sitter-a-1').expect(404);
    await call('customerB', 'get', '/api/v1/reviews/rev-sitter-a-1').expect(404);

    // Admin reads review via /:reviewId
    await call('admin', 'get', '/api/v1/reviews/rev-sitter-a-1').expect(200);

    // Sitter A reads /sitter/me
    const meA = await call('sitterA', 'get', '/api/v1/reviews/sitter/me').expect(200);
    expect(meA.body.data.summary.average).toBe(5);
    expect(meA.body.data.summary.count).toBe(1);
    expect(meA.body.data.performance).toMatchObject({
      completedVisits: 1,
      onTimeCount: 1,
      onTimeRate: 100,
      confidence: 'LIMITED_HISTORY'
    });
    expect(meA.body.data.items[0]).toMatchObject({
      id: 'rev-sitter-a-1',
      bookingCode: 'BK-9001',
      serviceName: 'Chăm sóc tại nhà',
      reviewerLabel: 'Nguyễn V. A.'
    });
    expect(meA.body.data.items[0]).not.toHaveProperty('customerId');

    // Sitter B sees 0 reviews on /sitter/me
    const meB = await call('sitterB', 'get', '/api/v1/reviews/sitter/me').expect(200);
    expect(meB.body.data.items).toHaveLength(0);
    expect(meB.body.data.summary.average).toBeNull();

    // Non-sitters get 403 on /sitter/me
    await call('customerA', 'get', '/api/v1/reviews/sitter/me').expect(403);
    await call('staff', 'get', '/api/v1/reviews/sitter/me').expect(403);
    await call('saleStaff', 'get', '/api/v1/reviews/sitter/me').expect(403);
  });

  test('Only Admin can read hidden product ratings and withheld sitter feedback', async () => {
    const customerId = new mongoose.Types.ObjectId(actors.customerA.userId), productId = oid(), orderId = oid();
    await connection.collection('productorders').insertOne({
      _id: orderId, customerId, channel: 'ONLINE', status: 'DELIVERED',
      deliveredAt: new Date(BASE_NOW - DAY_MS), lines: [{ productId }]
    });
    const hidden = await connection.collection('productratings').insertOne({
      customerId, productId, orderId,
      status: 'HIDDEN', rating: 1, comment: 'Restricted', submittedAt: new Date(BASE_NOW)
    });
    await ReviewModels.CustomerVisitReview.create({
      _id: 'rev-held-1', visitId: String(oid()), customerId: actors.customerA.userId,
      sitterId: actors.sitterA.userId, direction: 'CUSTOMER_TO_SITTER', rating: 1,
      state: 'WITHHELD', comment: 'Restricted', createdAt: new Date(BASE_NOW)
    });
    for (const [role, path] of [['saleStaff', 'sale-staff/product-ratings'], ['staff', 'reviews/admin'], ['sitterA', 'reviews/sitter/me']]) {
      const list = await call(role, 'get', '/api/v1/' + path).expect(200);
      expect(list.body.data).toMatchObject({ items: [], total: 0, summary: { count: 0 } });
    }
    await call('saleStaff', 'get', '/api/v1/sale-staff/product-ratings?status=HIDDEN').expect(403);
    await call('staff', 'get', '/api/v1/reviews/admin?state=WITHHELD').expect(403);
    for (const role of ['staff', 'customerA', 'sitterA']) {
      await call(role, 'get', '/api/v1/reviews/rev-held-1').expect(404);
    }
    for (const role of ['staff', 'saleStaff', 'customerA', 'sitterA']) {
      for (const action of ['hide', 'show']) {
        await call(role, 'post', '/api/v1/admin/product-ratings/' + hidden.insertedId + '/' + action)
          .send({ reason: 'Restricted action' }).expect(403);
      }
    }
    const mine = await call('customerA', 'get', '/api/v1/reviews/my').expect(200);
    expect(mine.body.data.submitted).toEqual([]);
    expect(mine.body.data.pending).toEqual([]);
    const staff = await call('staff', 'get', '/api/v1/reviews/quality-overview').expect(200);
    expect(staff.body.data.sitter.totalCount).toBe(0);
    const sale = await call('saleStaff', 'get', '/api/v1/reviews/quality-overview').expect(200);
    expect(sale.body.data.product).toMatchObject({ totalCount: 0, hiddenCount: 0, cohortSubmittedCount: 0 });
    const admin = await call('admin', 'get', '/api/v1/reviews/quality-overview').expect(200);
    expect(admin.body.data.product).toMatchObject({ hiddenCount: 1, cohortSubmittedCount: 1 });
    await call('admin', 'get', '/api/v1/reviews/rev-held-1').expect(200);
    const all = await call('admin', 'get', '/api/v1/reviews/admin?state=WITHHELD').expect(200);
    expect(all.body.data.items.map(row => row.comment)).toEqual(['Restricted']);
  });

  test('Customer /my classifies pending, submitted, and expired across products & sitters with strict ownership', async () => {
    const product = await models.Product.create({
      code: 'SP-0100', name: 'Hạt dinh dưỡng cho mèo', category: 'FOOD', petType: 'CAT',
      sellingPrice: 120000, stockOnHand: 10, quantityHeld: 0, visible: true
    });
    const pendingOrder = await models.ProductOrder.create({
      code: 'DH-1001', channel: 'ONLINE', customerId: new mongoose.Types.ObjectId(actors.customerA.userId),
      lines: [{ productId: product._id, productCode: product.code, productName: product.name, quantity: 1, sellingPriceWhenOrdered: 120000, unitDiscount: 0 }],
      receiveMethod: 'DELIVERY', paymentMethod: 'COD', paid: true, status: 'DELIVERED',
      deliveredAt: new Date(BASE_NOW - 2 * DAY_MS), subtotal: 120000, shippingFee: 0, total: 120000,
      idempotencyKey: 'k-pending-order', requestFingerprint: 'f-pending-order', version: 0
    });
    const expiredOrder = await models.ProductOrder.create({
      code: 'DH-1002', channel: 'ONLINE', customerId: new mongoose.Types.ObjectId(actors.customerA.userId),
      lines: [{ productId: product._id, productCode: product.code, productName: product.name, quantity: 1, sellingPriceWhenOrdered: 120000, unitDiscount: 0 }],
      receiveMethod: 'DELIVERY', paymentMethod: 'COD', paid: true, status: 'DELIVERED',
      deliveredAt: new Date(BASE_NOW - 40 * DAY_MS), subtotal: 120000, shippingFee: 0, total: 120000,
      idempotencyKey: 'k-expired-order', requestFingerprint: 'f-expired-order', version: 0
    });
    const ratedOrder = await models.ProductOrder.create({
      code: 'DH-1003', channel: 'ONLINE', customerId: new mongoose.Types.ObjectId(actors.customerA.userId),
      lines: [{ productId: product._id, productCode: product.code, productName: product.name, quantity: 1, sellingPriceWhenOrdered: 120000, unitDiscount: 0 }],
      receiveMethod: 'DELIVERY', paymentMethod: 'COD', paid: true, status: 'DELIVERED',
      deliveredAt: new Date(BASE_NOW - 5 * DAY_MS), subtotal: 120000, shippingFee: 0, total: 120000,
      idempotencyKey: 'k-rated-order', requestFingerprint: 'f-rated-order', version: 0
    });
    await models.ProductRating.create({
      orderId: ratedOrder._id, orderCode: ratedOrder.code, productId: product._id, productCode: product.code, productName: product.name,
      customerId: new mongoose.Types.ObjectId(actors.customerA.userId), customerName: 'Nguyễn Văn An',
      rating: 4, comment: 'Tốt', submittedAt: new Date(BASE_NOW - 3 * DAY_MS), status: 'SHOWN', version: 0
    });

    const bookingId = oid(), visitId = oid(), noServiceId = oid(), unverifiedId = oid(), petId = oid();
    const completedAt = new Date(BASE_NOW - 2 * DAY_MS);
    const customerId = new mongoose.Types.ObjectId(actors.customerA.userId);
    const sitterId = new mongoose.Types.ObjectId(actors.sitterA.userId);
    await connection.collection('bookings').insertOne({
      _id: bookingId, bookingCode: 'BK-1001', customerId, state: 'COMPLETED', completedAt,
      visitIds: [visitId, noServiceId, unverifiedId]
    });
    const visitBase = { bookingId, customerId, sitterId, version: 2,
      snapshots: { serviceName: 'Tắm chó', pets: [{ species: 'DOG' }] }, serviceId: oid(), petIds: [petId] };
    await connection.collection('visits').insertMany([
      { ...visitBase, _id: visitId, state: 'COMPLETED', completedAt },
      { ...visitBase, _id: unverifiedId, state: 'COMPLETED', completedAt: new Date(BASE_NOW - DAY_MS) },
      { ...visitBase, _id: noServiceId, state: 'STAFF_CLOSED',
        closureVerification: { outcome: 'NO_SERVICE', byUserId: oid(), at: completedAt } }
    ]);
    await payrollModels(connection).PayrollServiceCredit.create({
      visitId, bookingId, employeeId: sitterId, completedAt, sourceVersion: 2,
      serviceNetVnd: 100000, careMinutes: 60, onTime: true, reportsComplete: true, policyVersion: 'fixture'
    });
    await financeSourceModels(connection).FinanceSourceEvent.create({
      _id: 'quality-booking-completed', bookingId: String(bookingId), type: 'BookingCompleted', at: completedAt
    });

    const myA = await call('customerA', 'get', '/api/v1/reviews/my').expect(200);
    expect(myA.body.data.counts).toEqual({ pending: 2, submitted: 1, expired: 1 });
    expect(myA.body.data.pending.map((x) => x.orderCode ?? x.bookingCode)).toEqual(expect.arrayContaining([pendingOrder.code, 'BK-1001']));
    expect(myA.body.data.pending.find(row => row.targetType === 'SITTER').visitId).toBe(String(visitId));
    expect(myA.body.data.expired[0].orderCode).toBe(expiredOrder.code);
    expect(myA.body.data.submitted[0]).toMatchObject({ targetType: 'PRODUCT', orderCode: 'DH-1003', rating: 4 });

    // Customer B sees 0 items
    const myB = await call('customerB', 'get', '/api/v1/reviews/my').expect(200);
    expect(myB.body.data.counts).toEqual({ pending: 0, submitted: 0, expired: 0 });
  });

  test('Staff, Sale Staff, and Admin RBAC boundaries across quality-overview, /reviews/admin, and /sale-staff/product-ratings', async () => {
    const product = await models.Product.create({
      code: 'SP-0200', name: 'Sữa tắm thú cưng', category: 'FOOD', petType: 'DOG',
      sellingPrice: 95000, stockOnHand: 5, quantityHeld: 0, visible: true
    });
    const order = await models.ProductOrder.create({
      code: 'DH-2001', channel: 'ONLINE', customerId: new mongoose.Types.ObjectId(actors.customerA.userId),
      lines: [{ productId: product._id, productCode: product.code, productName: product.name, quantity: 1, sellingPriceWhenOrdered: 95000, unitDiscount: 0 }],
      receiveMethod: 'DELIVERY', paymentMethod: 'COD', paid: true, status: 'DELIVERED',
      deliveredAt: new Date(BASE_NOW - 2 * DAY_MS), subtotal: 95000, shippingFee: 0, total: 95000,
      idempotencyKey: 'k-rbac-order', requestFingerprint: 'f-rbac-order', version: 0
    });
    await models.ProductRating.create({
      orderId: order._id, orderCode: order.code, productId: product._id, productCode: product.code, productName: product.name,
      customerId: new mongoose.Types.ObjectId(actors.customerA.userId), customerName: 'Nguyễn Văn An',
      rating: 2, comment: 'Hơi khô da', submittedAt: new Date(BASE_NOW - DAY_MS), status: 'SHOWN', version: 0
    });

    // Sale Staff reads /sale-staff/product-ratings (masked customer name, no customerId) and product-only quality overview
    const saleRatings = await call('saleStaff', 'get', '/api/v1/sale-staff/product-ratings').expect(200);
    expect(saleRatings.body.data.items).toHaveLength(1);
    expect(saleRatings.body.data.items[0].customerName).toBe('Nguyễn V. A.');
    expect(saleRatings.body.data.items[0]).not.toHaveProperty('customerId');
    expect(saleRatings.body.data.summary).toMatchObject({ average: 2, count: 1, negativeCount: 1 });

    const saleOverview = await call('saleStaff', 'get', '/api/v1/reviews/quality-overview?days=30').expect(200);
    expect(saleOverview.body.data.product).toMatchObject({ average: 2, count: 1 });
    expect(saleOverview.body.data.sitter).toBeNull();

    // Sale Staff cannot moderate or read sitter operational reviews
    await call('saleStaff', 'get', '/api/v1/admin/product-ratings').expect(403);
    await call('saleStaff', 'post', `/api/v1/admin/product-ratings/${saleRatings.body.data.items[0].id}/hide`).send({ reason: 'Spam' }).expect(403);
    await call('saleStaff', 'get', '/api/v1/reviews/admin').expect(403);

    // Staff reads sitter reviews & sitter-only overview; cannot read product ratings
    const staffOverview = await call('staff', 'get', '/api/v1/reviews/quality-overview?days=30').expect(200);
    expect(staffOverview.body.data.product).toBeNull();
    expect(staffOverview.body.data.sitter).not.toBeNull();
    await call('staff', 'get', '/api/v1/reviews/admin').expect(200);
    await call('staff', 'get', '/api/v1/sale-staff/product-ratings').expect(403);
    await call('staff', 'get', '/api/v1/admin/product-ratings').expect(403);

    // Admin gets both separated metrics
    const adminOverview = await call('admin', 'get', '/api/v1/reviews/quality-overview?days=30').expect(200);
    expect(adminOverview.body.data.product).toMatchObject({ average: 2, count: 1 });
    expect(adminOverview.body.data.sitter).not.toBeNull();

    // Sitter-to-Customer rating remains fail-closed 403 per GBR-48
    const retired = createSitterReviewService();
    await expect(retired.rateCustomer()).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
  });
});
