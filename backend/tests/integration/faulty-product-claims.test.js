import { afterAll, beforeAll, beforeEach, expect, test } from '@jest/globals';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/environment.js';
import { createSessionService } from '../../src/services/session.service.js';
import { userModel } from '../../src/models/user.model.js';
import { productSalesModels } from '../../src/models/product.model.js';
import { systemSettingVersionModel } from '../../src/models/system-setting-version.model.js';

let replica;
let connection;
let app;
let nowMs;
let testStartMs;
let customerSession;
let otherCustomerSession;
let saleSession;
let adminSession;
let models;

const oid = () => new mongoose.Types.ObjectId();
const col = name => connection.db.collection(name);
const baseHeaders = { Host: '127.0.0.1', Origin: 'http://127.0.0.1' };
const authHeaders = (session, key) => ({
  ...baseHeaders,
  Cookie: `pwc_session=${session.token}`,
  'X-CSRF-Token': session.csrfToken,
  ...(key ? { 'Idempotency-Key': key } : {})
});

const env = {
  NODE_ENV: 'test',
  AUTH_ENABLED: 'true',
  PRODUCT_SALES_ENABLED: 'true',
  R2_ENABLED: 'true',
  R2_ACCOUNT_ID: '0'.repeat(32),
  R2_BUCKET: 'pwc-r53-test',
  R2_ACCESS_KEY_ID: '1'.repeat(32),
  R2_SECRET_ACCESS_KEY: '2'.repeat(64),
  SESSION_TOKEN_SECRET: 'a'.repeat(48),
  SESSION_CSRF_SECRET: 'b'.repeat(48),
  OTP_HMAC_SECRET: 'c'.repeat(48),
  CONTACT_LOOKUP_SECRET: 'd'.repeat(48),
  CONTACT_ENCRYPTION_KEY: 'e'.repeat(32)
};

const memoryMedia = new Map();
let beforeMediaRead;
const fakePrivateMedia = {
  async upload({ storageRef, body, contentType }) {
    memoryMedia.set(storageRef, { body, contentType });
  },
  async read({ storageRef }) {
    await beforeMediaRead?.();
    const stored = memoryMedia.get(storageRef);
    if (!stored) throw new Error('missing');
    return stored;
  }
};

async function createActorSession(sessions, displayName, roles) {
  const user = await userModel(connection).create({ displayName, roles, state: 'ACTIVE' });
  return connection.transaction(session => sessions.issueInTransaction(user, session));
}

async function seedProduct({ code = 'SP-001', name = 'Hạt khô cao cấp', sellingPrice = 120000, stockOnHand = 5, quantityHeld = 0 } = {}) {
  return models.Product.create({
    code,
    name,
    category: 'FOOD',
    petType: 'DOG',
    sellingPrice,
    stockOnHand,
    quantityHeld,
    visible: true
  });
}

async function seedDeliveredOrder({ customerId, product, quantity = 2, status = 'DELIVERED', receiveMethod = 'DELIVERY', deliveredAt }) {
  const subtotal = product.sellingPrice * quantity;
  return models.ProductOrder.create({
    code: `DH-${Math.floor(Math.random() * 9000 + 1000)}`,
    channel: 'ONLINE',
    customerId: new mongoose.Types.ObjectId(customerId),
    lines: [{
      productId: product._id,
      productCode: product.code,
      productName: product.name,
      quantity,
      sellingPriceWhenOrdered: product.sellingPrice,
      unitDiscount: 0
    }],
    receiveMethod,
    subtotal,
    shippingFee: 0,
    total: subtotal,
    paymentMethod: 'COD',
    paid: true,
    status,
    deliveredAt,
    idempotencyKey: `order-${oid()}`,
    requestFingerprint: 'f'.repeat(64)
  });
}

async function seedCustomerPhoto(customerId, photoId) {
  const body = Buffer.from('fake-jpeg-bytes');
  const { createHash } = await import('node:crypto');
  const contentDigest = createHash('sha256').update(body).digest('hex');
  const storageRef = `private-images/${photoId}`;
  memoryMedia.set(storageRef, { body, contentType: 'image/jpeg' });
  await col('privateimages').insertOne({
    _id: photoId,
    ownerId: new mongoose.Types.ObjectId(customerId),
    storageRef,
    state: 'READY',
    contentDigest,
    byteLength: body.length,
    contentType: 'image/jpeg'
  });
}

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  env.MONGO_URI = replica.getUri();
  env.MONGO_DB = 'faulty_product_claims_test';
  const config = loadConfig(env);
  connection = await mongoose.createConnection(replica.getUri(), { dbName: env.MONGO_DB }).asPromise();
  // Settings authentication also checks wall-clock expiry for staff sessions.
  testStartMs = Date.now();
  nowMs = testStartMs;
  app = createApp({
    config,
    connection,
    env,
    clock: () => nowMs,
    portOverrides: { privateMedia: fakePrivateMedia },
    lifecycle: { draining: false }
  });
  models = productSalesModels(connection);
  systemSettingVersionModel(connection);
  for (const model of Object.values(connection.models)) {
    await model.createCollection();
    await model.createIndexes();
  }
  const sessions = createSessionService({
    connection,
    clock: () => nowMs,
    tokenSecret: config.auth.tokenSecret,
    csrfSecret: config.auth.csrfSecret
  });
  customerSession = await createActorSession(sessions, 'Khách Hàng 01', ['CUSTOMER']);
  otherCustomerSession = await createActorSession(sessions, 'Khách Hàng 02', ['CUSTOMER']);
  saleSession = await createActorSession(sessions, 'Sale Staff 01', ['SALE_STAFF']);
  adminSession = await createActorSession(sessions, 'Admin 01', ['ADMIN']);
}, 180000);

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
});

beforeEach(async () => {
  nowMs = testStartMs;
  memoryMedia.clear();
  for (const name of [
    'products', 'productorders', 'faultyproductclaims', 'productcounters',
    'stockadjustments', 'goodsreceipts', 'notifications', 'privateimages',
    'systemsettingversions', 'cases'
  ]) {
    await col(name).deleteMany({});
  }
});

async function oneItemClaim({ deliveredAt = new Date(nowMs), orderedQuantity = 1, unitPrice } = {}) {
  const product = await seedProduct({ sellingPrice: unitPrice });
  const order = await seedDeliveredOrder({
    customerId: customerSession.user.id, product, quantity: orderedQuantity, deliveredAt
  });
  const photoId = 'f'.repeat(64);
  await seedCustomerPhoto(customerSession.user.id, photoId);
  const submit = (key, quantity = 1) => request(app).post(`/api/v1/product-orders/${order._id}/faulty-claims`)
    .set(authHeaders(customerSession, key))
    .send({ productId: String(product._id), quantity, problemType: 'FAULTY_PRODUCT', photoIds: [photoId] });
  return { order, photoId, submit };
}

test.each([
  ['uncollected delivered COD without a complaint', false, 4, 0, 0, 0, 0, 422],
  ['paid total below the gross claim but equal to the net amount', true, 1, 20000, 0, 0, 0, 200],
  ['prior faulty refund without a complaint', true, 4, 0, 0, 370000, 0, 422],
  ['prior order refund without a complaint', true, 4, 0, 0, 0, 370000, 422],
  ['refunds from order, complaint and faulty-item flows exceed the paid total', true, 4, 45000, 80000, 80000, 70000, 422],
  ['all refund flows exactly reach the discounted paid total', true, 4, 45000, 75000, 80000, 70000, 200],
  ['first undiscounted refund exactly reaches the collected total', true, 1, 0, 0, 0, 0, 200]
])('refund cap: %s', async (_label, paid, orderedQuantity, unitDiscount, complaintVnd, faultyVnd, orderRefundVnd, status) => {
  const { order, submit } = await oneItemClaim({ orderedQuantity });
  const tierDiscount = unitDiscount * orderedQuantity;
  await models.ProductOrder.updateOne({ _id: order._id }, { $set: {
    paid, total: order.subtotal - tierDiscount, tierDiscount, 'lines.0.unitDiscount': unitDiscount,
    deliveredBy: 'SYSTEM', refundMarked: orderRefundVnd > 0, refundAmountVnd: orderRefundVnd
  } });
  const created = await submit('refund-cap-claim').expect(201);
  const claimId = created.body.data.id;
  const path = `/api/v1/admin/faulty-product-claims/${claimId}`;
  await request(app).post(path + '/inspect').set(authHeaders(saleSession))
    .send({ expectedVersion: 0, inspectionResult: 'Synthetic inspection confirms faulty goods' }).expect(200);
  if (complaintVnd) await col('cases').insertOne({ _id: oid(), orderId: order._id,
    kind: 'COMPLAINT', moneyDecision: { amountVnd: complaintVnd } });
  if (faultyVnd) await col('faultyproductclaims').insertOne({ _id: oid(), orderId: order._id,
    status: 'REFUND_APPROVED', refundAmountVnd: faultyVnd });
  const beforeClaim = await models.FaultyProductClaim.findById(claimId).lean();
  const beforeOrder = await models.ProductOrder.findById(order._id).lean();
  const beforeNotifications = await col('notifications').countDocuments();
  const result = await request(app).post(path + '/decide').set(authHeaders(adminSession))
    .send({ expectedVersion: 1, decision: 'REFUND' }).expect(status);
  if (status === 422) {
    expect(result.body.error.code).toBe('REFUND_CAP_EXCEEDED');
    expect(await models.FaultyProductClaim.findById(claimId).lean()).toEqual(beforeClaim);
    expect(await models.ProductOrder.findById(order._id).lean()).toEqual(beforeOrder);
    expect(await col('notifications').countDocuments()).toBe(beforeNotifications);
  } else {
    expect(result.body.data).toMatchObject({
      status: 'REFUND_APPROVED', refundAmountVnd: 120000 - unitDiscount, compensationAmountVnd: unitDiscount, version: 2
    });
  }
});

test('a claim may cover all 150 units of an online order', async () => {
  const { order, submit } = await oneItemClaim({ orderedQuantity: 150 });
  const oversize = await submit('synthetic-claim-oversize', 151).expect(422);
  expect(oversize.body.error.fieldErrors.quantity).toBe('Số lượng tối đa là 150.');
  const zero = await submit('synthetic-claim-zero', 0).expect(422);
  expect(zero.body.error.fieldErrors.quantity).toBeDefined();
  await submit('synthetic-claim-full-line', 150).expect(201);
  expect(await models.FaultyProductClaim.findOne({ orderId: order._id }).lean())
    .toMatchObject({ orderedQuantity: 150, quantity: 150 });
});

test('legacy partial pickup claim uses the purchased unit discount and records compensation separately', async () => {
  const { order, submit } = await oneItemClaim({ orderedQuantity: 3, unitPrice: 120019 });
  const unitDiscount = 12001;
  const other = await seedProduct({ code: 'SP-002', sellingPrice: 50000 });
  await models.ProductOrder.updateOne({ _id: order._id }, {
    $set: {
      receiveMethod: 'PICKUP', paymentMethod: 'PAY_AT_SHOP', status: 'PICKED_UP',
      subtotal: order.subtotal + 50000, total: order.subtotal + 50000 - unitDiscount * 3,
      tierDiscount: unitDiscount * 3, 'lines.0.unitDiscount': unitDiscount
    }
  });
  await models.ProductOrder.updateOne({ _id: order._id }, { $push: { lines: {
    productId: other._id, productCode: other.code, productName: other.name,
    quantity: 1, sellingPriceWhenOrdered: 50000, unitDiscount: 0
  } } });
  const key = 'legacy-discount-pickup-partial';
  const created = await submit(key, 2).expect(201);
  expect(created.body.data.refundEstimateVnd).toBe(216036);
  const claimId = new mongoose.Types.ObjectId(created.body.data.id);
  await models.FaultyProductClaim.collection.updateOne({ _id: claimId }, { $unset: { unitDiscountVnd: 1 } });
  const path = `/api/v1/admin/faulty-product-claims/${claimId}`;
  await request(app).post(path + '/inspect').set(authHeaders(saleSession))
    .send({ expectedVersion: 0, inspectionResult: 'Synthetic inspection confirms faulty goods' }).expect(200);
  const decide = () => request(app).post(path + '/decide').set(authHeaders(adminSession))
    .send({ expectedVersion: 1, decision: 'REFUND' });
  await decide().expect(200);
  await decide().expect(409);

  const replay = await submit(key, 2).expect(201);
  expect(replay.body.data).toMatchObject({
    id: String(claimId), status: 'REFUND_APPROVED', refundAmountVnd: 216036, compensationAmountVnd: 24002
  });
  const stored = await models.FaultyProductClaim.findById(claimId).lean();
  expect(stored).toMatchObject({ refundAmountVnd: 216036, compensationAmountVnd: 24002, version: 2 });
  expect(stored.unitDiscountVnd).toBeUndefined();
});

test('a legacy discounted order with a missing unit allocation needs reconciliation', async () => {
  const { order, submit } = await oneItemClaim();
  await models.ProductOrder.collection.updateOne({ _id: order._id }, {
    $set: { tierDiscount: 20000, total: 100000 }, $unset: { 'lines.0.unitDiscount': 1 }
  });
  const created = await submit('legacy-missing-unit-discount').expect(201);
  expect(created.body.data.refundEstimateVnd).toBeNull();
  const path = `/api/v1/admin/faulty-product-claims/${created.body.data.id}`;
  await request(app).post(path + '/inspect').set(authHeaders(saleSession))
    .send({ expectedVersion: 0, inspectionResult: 'Synthetic inspection confirms faulty goods' }).expect(200);
  const result = await request(app).post(path + '/decide').set(authHeaders(adminSession))
    .send({ expectedVersion: 1, decision: 'REFUND' }).expect(422);
  expect(result.body.error.code).toBe('REFUND_BASIS_UNAVAILABLE');
  expect(await models.ProductOrder.findById(order._id).lean()).toMatchObject({ version: order.version });
  const stored = await models.FaultyProductClaim.findById(created.body.data.id).lean();
  expect(stored).toMatchObject({ status: 'WAITING_ADMIN', version: 1 });
  expect(stored.compensationAmountVnd).toBeUndefined();
});

test('concurrent faulty refunds share the paid cap even without a complaint', async () => {
  const { order, submit } = await oneItemClaim({ orderedQuantity: 2 });
  await models.ProductOrder.updateOne({ _id: order._id }, { $set: {
    total: 200000, tierDiscount: 40000, 'lines.0.unitDiscount': 20000, refundMarked: true, refundAmountVnd: 50000
  } });
  const claims = [];
  for (const key of ['refund-cap-concurrent-a', 'refund-cap-concurrent-b']) {
    const created = await submit(key).expect(201);
    claims.push(created.body.data.id);
    await request(app).post(`/api/v1/admin/faulty-product-claims/${created.body.data.id}/inspect`)
      .set(authHeaders(saleSession)).send({ expectedVersion: 0, inspectionResult: 'Synthetic faulty item' }).expect(200);
  }
  const results = await Promise.all(claims.map(id => request(app)
    .post(`/api/v1/admin/faulty-product-claims/${id}/decide`).set(authHeaders(adminSession))
    .send({ expectedVersion: 1, decision: 'REFUND' })));
  expect(results.map(row => row.status).sort()).toEqual([200, 422]);
  expect(results.find(row => row.status === 422).body.error.code).toBe('REFUND_CAP_EXCEEDED');
  expect(await models.FaultyProductClaim.countDocuments({ orderId: order._id, status: 'REFUND_APPROVED' })).toBe(1);
  expect(await models.FaultyProductClaim.countDocuments({ orderId: order._id, status: 'WAITING_ADMIN', version: 1 })).toBe(1);
});

test('concurrent claims with different idempotency keys cannot exceed the quantity bought', async () => {
  const { order, submit } = await oneItemClaim();
  const keys = ['synthetic-claim-concurrent-a', 'synthetic-claim-concurrent-b'];
  const results = await Promise.all(keys.map(key => submit(key)));
  expect(results.map(result => result.status).sort()).toEqual([201, 422]);
  const winner = results.findIndex(result => result.status === 201);
  expect(results[1 - winner].body.error.fieldErrors.quantity).toBeDefined();
  const repeated = await submit(keys[winner]).expect(201);
  expect(repeated.body.data.id).toBe(results[winner].body.data.id);
  await submit('synthetic-claim-after-capacity').expect(422);
  expect(await models.FaultyProductClaim.countDocuments({ orderId: order._id })).toBe(1);
});

test('customer and staff claim photo routes share the private image admission capacity', async () => {
  const { photoId, submit } = await oneItemClaim();
  const created = await submit('synthetic-claim-media-capacity').expect(201);
  const claimId = created.body.data.id;
  const customerPhoto = `/api/v1/product-orders/faulty-claims/${claimId}/photos/${photoId}`;
  const staffPhoto = `/api/v1/admin/faulty-product-claims/${claimId}/photos/${photoId}`;
  const { promise: entered, resolve: notifyEntered } = Promise.withResolvers();
  const { promise: hold, resolve: release } = Promise.withResolvers();
  let reading = 0;
  beforeMediaRead = () => {
    if (++reading === 4) notifyEntered(true);
    return hold;
  };
  const pending = Array.from({ length: 4 }, () => request(app).get(customerPhoto)
    .set(authHeaders(customerSession)).then(result => result));
  try {
    expect(await Promise.race([entered, ...pending.map(result => result.then(() => false))])).toBe(true);
    const saturated = await request(app).get(staffPhoto).set(authHeaders(saleSession)).timeout(5000);
    expect(saturated.status).toBe(503);
    expect(saturated.body.error.code).toBe('MEDIA_BUSY');
    expect(reading).toBe(4);
  } finally {
    beforeMediaRead = undefined;
    release();
    await Promise.all(pending);
  }
  await request(app).get(staffPhoto).set(authHeaders(saleSession)).expect(200);
});

test('customer submit, replay and eligibility return a customer claim view without staff notes or identities', async () => {
  const { order, photoId, submit } = await oneItemClaim();
  const key = 'synthetic-claim-view-scope';
  const { body: { data: customerClaim } } = await submit(key).expect(201);
  const customerFields = ['code', 'compensationAmountVnd', 'createdAt', 'description', 'exchangeSentAt', 'id', 'orderCode', 'orderId',
    'photoIds', 'problemType', 'productId', 'productName', 'quantity', 'refundAmountVnd', 'refundEstimateVnd', 'status'];
  expect(Object.keys(customerClaim).sort()).toEqual(customerFields);
  expect(customerClaim.photoIds).toEqual([photoId]);

  const staffPath = `/api/v1/admin/faulty-product-claims/${customerClaim.id}`;
  await request(app).post(staffPath + '/inspect').set(authHeaders(saleSession))
    .send({ expectedVersion: 0, inspectionResult: 'Synthetic internal inspection' }).expect(200);
  await request(app).post(staffPath + '/decide').set(authHeaders(adminSession))
    .send({ expectedVersion: 1, decision: 'REJECT', note: 'Synthetic internal decision' }).expect(200);
  const staffRead = await request(app).get(staffPath).set(authHeaders(saleSession)).expect(200);
  expect(staffRead.body.data).toMatchObject({
    inspectionResult: 'Synthetic internal inspection', decisionNote: 'Synthetic internal decision',
    inspectedBy: saleSession.user.id, decidedBy: adminSession.user.id
  });

  const eligibility = `/api/v1/product-orders/${order._id}/faulty-claim-eligibility`;
  const customerRead = await request(app).get(eligibility).set(authHeaders(customerSession)).expect(200);
  const [listed] = customerRead.body.data.claims;
  expect(Object.keys(listed).sort()).toEqual(customerFields);
  expect(listed.status).toBe('REJECTED');
  expect((await submit(key).expect(201)).body.data).toEqual(listed);
  await request(app).get(eligibility).set(authHeaders(otherCustomerSession)).expect(404);
});

test('policy changes apply to new submissions without rewriting the deadline of an existing claim', async () => {
  const day = 86_400_000;
  const changeDays = (expectedVersion, days) => request(app).put('/api/v1/system-settings/faulty-product-report-days')
    .set(authHeaders(adminSession)).send({ expectedVersion, days }).expect(200);
  const deliveredAt = new Date(nowMs - 3 * day);
  const { order, submit } = await oneItemClaim({ deliveredAt });
  const initial = await changeDays(0, 10);
  const key = 'synthetic-claim-with-policy-snapshot';
  const created = await submit(key).expect(201);
  const claimId = created.body.data.id;
  const deadlineAt = new Date(+deliveredAt + 10 * day);
  const initialPolicy = { version: initial.body.data.version, days: 10, deadlineAt };

  nowMs += 1;
  await changeDays(1, 2);
  const eligibility = await request(app).get(`/api/v1/product-orders/${order._id}/faulty-claim-eligibility`)
    .set(authHeaders(customerSession)).expect(200);
  expect(eligibility.body.data).toMatchObject({ reportDays: 2, reason: 'CLAIM_DEADLINE_PASSED' });
  await submit('synthetic-claim-under-new-policy').expect(409);
  await submit(key).expect(201);
  const stored = await models.FaultyProductClaim.findById(claimId).lean();
  expect(stored.reportPolicy).toEqual(initialPolicy);
  const staff = await request(app).get(`/api/v1/admin/faulty-product-claims/${claimId}`)
    .set(authHeaders(saleSession)).expect(200);
  expect(staff.body.data.reportPolicy).toEqual({ ...initialPolicy, deadlineAt: deadlineAt.toISOString() });
});

test('IT-FE23-UC93-04 / IT-FE23-UC92-01 / UC93-01 / UC93-02 / UC94-03 (ST-ORD-14): submit, notify Staff, decide, count claims and deduct replacement stock once', async () => {
  // Admin can read default 7 days and update setting to 10 days; non-admin gets 403
  await request(app)
    .put('/api/v1/system-settings/faulty-product-report-days')
    .set(authHeaders(saleSession))
    .send({ expectedVersion: 0, days: 10 })
    .expect(403);
  const defaultSetting = await request(app)
    .get('/api/v1/system-settings/faulty-product-report-days')
    .set(authHeaders(adminSession))
    .expect(200);
  expect(defaultSetting.body.data.days).toBe(7);

  const savedSetting = await request(app)
    .put('/api/v1/system-settings/faulty-product-report-days')
    .set(authHeaders(adminSession))
    .send({ expectedVersion: 0, days: 10 })
    .expect(200);
  expect(savedSetting.body.data.days).toBe(10);

  const product = await seedProduct({ stockOnHand: 5, quantityHeld: 1, sellingPrice: 120000 });
  const order = await seedDeliveredOrder({
    customerId: customerSession.user.id,
    product,
    quantity: 2,
    deliveredAt: new Date(nowMs - 2 * 86_400_000)
  });
  const photoId = 'a'.repeat(64);
  await seedCustomerPhoto(customerSession.user.id, photoId);

  // Role isolation: customer cannot access admin claims routes
  await request(app).get('/api/v1/admin/faulty-product-claims').set(authHeaders(customerSession)).expect(403);
  await request(app).get(`/api/v1/product-orders/${order._id}/faulty-claim-eligibility`).set(authHeaders(otherCustomerSession)).expect(404);

  // Customer eligibility & submit claim
  const elig = await request(app)
    .get(`/api/v1/product-orders/${order._id}/faulty-claim-eligibility`)
    .set(authHeaders(customerSession))
    .expect(200);
  expect(elig.body.data.eligible).toBe(true);
  expect(elig.body.data.reportDays).toBe(10);

  const submitted = await request(app)
    .post(`/api/v1/product-orders/${order._id}/faulty-claims`)
    .set(authHeaders(customerSession, 'claim-submit-001'))
    .send({
      productId: String(product._id),
      quantity: 2,
      problemType: 'FAULTY_PRODUCT',
      description: 'Túi hạt bị rách niêm phong',
      photoIds: [photoId]
    })
    .expect(201);
  const claim = submitted.body.data;
  expect(claim.status).toBe('WAITING_CHECK');
  expect(claim.refundEstimateVnd).toBe(240000);

  // Sale Staff notification inbox loads cleanly (no SENSITIVE_KEY crash) & dashboard counts claim
  const saleNotifs = await request(app).get('/api/v1/notifications').set(authHeaders(saleSession)).expect(200);
  expect(saleNotifs.body.data.items.some(item => item.eventType === 'FaultyProductClaimSubmitted')).toBe(true);
  const dash = await request(app).get('/api/v1/dashboards/sale-staff').set(authHeaders(saleSession)).expect(200);
  expect(dash.body.data.counts.CLAIMS_TO_CHECK).toBe(1);

  // Sale Staff can read the claim photo
  await request(app)
    .get(`/api/v1/admin/faulty-product-claims/${claim.id}/photos/${photoId}`)
    .set(authHeaders(saleSession))
    .expect(200);

  const staffPath = `/api/v1/admin/faulty-product-claims/${claim.id}`;
  await request(app).get(staffPath).set(authHeaders(adminSession)).expect(200);
  await request(app).post(staffPath + '/inspect').set(authHeaders(adminSession))
    .send({ expectedVersion: 0, inspectionResult: 'Synthetic admin attempt' }).expect(403);

  // Sale Staff tries to send without inspection result -> MSG107 (422 INSPECTION_RESULT_REQUIRED)
  const emptyInspect = await request(app)
    .post(`/api/v1/admin/faulty-product-claims/${claim.id}/inspect`)
    .set(authHeaders(saleSession))
    .send({ expectedVersion: 0, inspectionResult: '   ' })
    .expect(422);
  expect(emptyInspect.body.error.code).toBe('INSPECTION_RESULT_REQUIRED');

  // Sale Staff submits inspection result -> WAITING_ADMIN
  const inspected = await request(app)
    .post(`/api/v1/admin/faulty-product-claims/${claim.id}/inspect`)
    .set(authHeaders(saleSession))
    .send({ expectedVersion: 0, inspectionResult: 'Ảnh cho thấy túi bị rách đúng như khách báo.' })
    .expect(200);
  expect(inspected.body.data.status).toBe('WAITING_ADMIN');

  // Sale Staff cannot decide (Admin only)
  await request(app)
    .post(`/api/v1/admin/faulty-product-claims/${claim.id}/decide`)
    .set(authHeaders(saleSession))
    .send({ expectedVersion: 1, decision: 'EXCHANGE' })
    .expect(403);

  // Admin approves exchange -> EXCHANGE_APPROVED
  const decided = await request(app)
    .post(`/api/v1/admin/faulty-product-claims/${claim.id}/decide`)
    .set(authHeaders(adminSession))
    .send({ expectedVersion: 1, decision: 'EXCHANGE', note: 'Đổi mới 2 túi cùng loại' })
    .expect(200);
  expect(decided.body.data.status).toBe('EXCHANGE_APPROVED');
  expect(decided.body.data.canSendExchange).toBe(true); // available = 5 - 1 = 4 >= 2
  // Approving the claim must not return defective units to sellable stock.
  expect(await models.Product.findById(product._id).lean()).toMatchObject({ stockOnHand: 5, quantityHeld: 1 });

  await request(app).post(staffPath + '/exchange-sent').set(authHeaders(adminSession))
    .send({ expectedVersion: 2 }).expect(403);

  // Sale Staff clicks "Đã gửi hàng đổi" -> stockOnHand 5 -> 3 (quantityHeld stays 1)
  const sent = await request(app)
    .post(`/api/v1/admin/faulty-product-claims/${claim.id}/exchange-sent`)
    .set(authHeaders(saleSession))
    .send({ expectedVersion: 2 })
    .expect(200);
  expect(sent.body.data.status).toBe('EXCHANGE_SENT');
  expect(sent.body.data.exchangeSentByName).toBe('Sale Staff 01');

  // Clicking "Đã gửi hàng đổi" a second time MUST NOT deduct stock twice
  const duplicate = await request(app)
    .post(`/api/v1/admin/faulty-product-claims/${claim.id}/exchange-sent`)
    .set(authHeaders(saleSession))
    .send({ expectedVersion: 2 })
    .expect(409);
  expect(duplicate.body.error.code).toBe('EXCHANGE_ALREADY_SENT');

  // Verify stockOnHand deducted exactly once, no StockAdjustment created, stock history shows FAULTY_EXCHANGE
  const dbProduct = await models.Product.findById(product._id).lean();
  expect(dbProduct.stockOnHand).toBe(3);
  expect(dbProduct.quantityHeld).toBe(1);
  expect(await models.StockAdjustment.countDocuments()).toBe(0);

  const history = await request(app)
    .get(`/api/v1/admin/stock-levels/${product._id}/history`)
    .set(authHeaders(saleSession))
    .expect(200);
  const exchangeRow = history.body.data.items.find(row => row.kind === 'FAULTY_EXCHANGE');
  expect(exchangeRow).toMatchObject({
    kind: 'FAULTY_EXCHANGE',
    referenceCode: claim.code,
    quantityChange: -2,
    recorderName: 'Sale Staff 01'
  });

  // Customer inbox received notifications cleanly
  const custNotifs = await request(app).get('/api/v1/notifications').set(authHeaders(customerSession)).expect(200);
  expect(custNotifs.body.data.items.some(item => item.eventType === 'FaultyProductClaimDecided')).toBe(true);
  expect(custNotifs.body.data.items.some(item => item.eventType === 'FaultyProductExchangeSent')).toBe(true);
});

test('deadline enforcement (MSG61), refund amount read-only, reject, and insufficient stock switch to refund (GBR-35, GBR-49)', async () => {
  const product = await seedProduct({ code: 'SP-002', sellingPrice: 85000, stockOnHand: 2, quantityHeld: 1 }); // available = 1
  const photoId = 'b'.repeat(64);
  await seedCustomerPhoto(customerSession.user.id, photoId);

  // 1. Expired order (delivered 8 days ago, default limit 7 days) -> blocked with CLAIM_DEADLINE_PASSED
  const expiredOrder = await seedDeliveredOrder({
    customerId: customerSession.user.id,
    product,
    quantity: 1,
    deliveredAt: new Date(nowMs - 8 * 86_400_000)
  });
  const eligExpired = await request(app)
    .get(`/api/v1/product-orders/${expiredOrder._id}/faulty-claim-eligibility`)
    .set(authHeaders(customerSession))
    .expect(200);
  expect(eligExpired.body.data.eligible).toBe(false);
  expect(eligExpired.body.data.reason).toBe('CLAIM_DEADLINE_PASSED');
  expect(eligExpired.body.data.deadlineDate).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);

  const submitExpired = await request(app)
    .post(`/api/v1/product-orders/${expiredOrder._id}/faulty-claims`)
    .set(authHeaders(customerSession, 'claim-expired-001'))
    .send({
      productId: String(product._id),
      quantity: 1,
      problemType: 'WRONG_PRODUCT',
      photoIds: [photoId]
    })
    .expect(409);
  expect(submitExpired.body.error.code).toBe('CLAIM_DEADLINE_PASSED');

  // 2. Approved exchange with insufficient available stock (need 2, available 1) -> exchange-sent blocked, Admin switches to REFUND
  const activeOrder = await seedDeliveredOrder({
    customerId: customerSession.user.id,
    product,
    quantity: 3,
    status: 'PICKED_UP',
    receiveMethod: 'PICKUP',
    deliveredAt: new Date(nowMs - 1 * 86_400_000)
  });
  const claimRes = await request(app)
    .post(`/api/v1/product-orders/${activeOrder._id}/faulty-claims`)
    .set(authHeaders(customerSession, 'claim-lowstock-001'))
    .send({
      productId: String(product._id),
      quantity: 2,
      problemType: 'WRONG_PRODUCT',
      description: 'Giao nhầm vị',
      photoIds: [photoId]
    })
    .expect(201);
  const claimId = claimRes.body.data.id;

  await request(app)
    .post(`/api/v1/admin/faulty-product-claims/${claimId}/inspect`)
    .set(authHeaders(saleSession))
    .send({ expectedVersion: 0, inspectionResult: 'Đã xác nhận giao nhầm vị.' })
    .expect(200);

  const approvedEx = await request(app)
    .post(`/api/v1/admin/faulty-product-claims/${claimId}/decide`)
    .set(authHeaders(adminSession))
    .send({ expectedVersion: 1, decision: 'EXCHANGE' })
    .expect(200);
  expect(approvedEx.body.data.canSendExchange).toBe(false); // available 1 < 2

  const blockedSend = await request(app)
    .post(`/api/v1/admin/faulty-product-claims/${claimId}/exchange-sent`)
    .set(authHeaders(saleSession))
    .send({ expectedVersion: 2 })
    .expect(409);
  expect(blockedSend.body.error.code).toBe('EXCHANGE_INSUFFICIENT_STOCK');
  expect((await models.Product.findById(product._id).lean()).stockOnHand).toBe(2);

  // Admin switches approved exchange to refund -> refundAmountVnd = 85000 * 2 = 170000 (read-only)
  const switchedRefund = await request(app)
    .post(`/api/v1/admin/faulty-product-claims/${claimId}/decide`)
    .set(authHeaders(adminSession))
    .send({ expectedVersion: 2, decision: 'REFUND', note: 'Hết hàng đổi, chuyển hoàn tiền' })
    .expect(200);
  expect(switchedRefund.body.data.status).toBe('REFUND_APPROVED');
  expect(switchedRefund.body.data.refundAmountVnd).toBe(170000);

  // 3. Reject decision flow
  const claim2 = await request(app)
    .post(`/api/v1/product-orders/${activeOrder._id}/faulty-claims`)
    .set(authHeaders(customerSession, 'claim-reject-001'))
    .send({
      productId: String(product._id),
      quantity: 1,
      problemType: 'FAULTY_PRODUCT',
      description: 'Báo lỗi thử từ chối',
      photoIds: [photoId]
    })
    .expect(201);
  await request(app)
    .post(`/api/v1/admin/faulty-product-claims/${claim2.body.data.id}/inspect`)
    .set(authHeaders(saleSession))
    .send({ expectedVersion: 0, inspectionResult: 'Sản phẩm bình thường' })
    .expect(200);
  const rejected = await request(app)
    .post(`/api/v1/admin/faulty-product-claims/${claim2.body.data.id}/decide`)
    .set(authHeaders(adminSession))
    .send({ expectedVersion: 1, decision: 'REJECT', note: 'Không phải lỗi nhà sản xuất' })
    .expect(200);
  expect(rejected.body.data.status).toBe('REJECTED');
  expect(rejected.body.data.refundAmountVnd).toBeNull();
  await request(app)
    .post(`/api/v1/product-orders/${activeOrder._id}/faulty-claims`)
    .set(authHeaders(customerSession, 'claim-after-rejection'))
    .send({ productId: String(product._id), quantity: 1, problemType: 'FAULTY_PRODUCT', photoIds: [photoId] })
    .expect(201);
});
