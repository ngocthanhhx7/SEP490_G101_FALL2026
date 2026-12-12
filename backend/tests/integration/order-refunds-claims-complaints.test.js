import { afterAll, beforeAll, beforeEach, expect, test } from '@jest/globals';
import mongoose, { Types } from 'mongoose';
import request from 'supertest';
import sharp from 'sharp';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/environment.js';
import { createSessionService } from '../../src/services/session.service.js';
import { userModel } from '../../src/models/user.model.js';
import { identityModels } from '../../src/models/identity.model.js';
import { petCareModels } from '../../src/models/pet-care.model.js';
import { createContactCrypto } from '../../src/services/contact-crypto.service.js';
import { provisionDemoCatalog } from '../../src/services/demo-catalog-provisioning.service.js';
import { provisionProductCatalog } from '../../src/services/product-sales/product-catalog-provisioning.service.js';
import { provisionFinanceSources } from '../../src/services/settlements/source-provisioning.js';

let replica;
let connection;
let app;
let nowMs;
let testStartMs;
let pngBuffer;
let customerSession;
let staffSession;
let saleSession;
let adminSession;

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
  FINANCE_SOURCES_ENABLED: 'true',
  PRODUCT_SALES_ENABLED: 'true',
  R2_ENABLED: 'true',
  R2_ACCOUNT_ID: '0'.repeat(32),
  R2_BUCKET: 'pwc-order-refunds-test',
  R2_ACCESS_KEY_ID: '1'.repeat(32),
  R2_SECRET_ACCESS_KEY: '2'.repeat(64),
  SESSION_TOKEN_SECRET: 'a'.repeat(48),
  SESSION_CSRF_SECRET: 'b'.repeat(48),
  OTP_HMAC_SECRET: 'c'.repeat(48),
  CONTACT_LOOKUP_SECRET: 'd'.repeat(48),
  CONTACT_ENCRYPTION_KEY: 'e'.repeat(32)
};

const memoryMedia = new Map();
const fakePrivateMedia = {
  async upload({ storageRef, body, contentType }) {
    memoryMedia.set(storageRef, { body, contentType });
  },
  async read({ storageRef }) {
    const stored = memoryMedia.get(storageRef);
    if (!stored) throw new Error('missing');
    return stored;
  }
};

async function createActorSession(sessions, crypto, displayName, roles, phone) {
  const user = await userModel(connection).create({ displayName, roles, state: 'ACTIVE' });
  if (phone) {
    const { Contact } = identityModels(connection);
    const lookup = crypto.lookup('PHONE', phone);
    await Contact.create({
      userId: user._id,
      channel: 'PHONE',
      lookupKey: lookup.lookupKey,
      canonicalCiphertext: crypto.encrypt(lookup.canonicalValue),
      state: 'VERIFIED',
      verifiedAt: new Date(nowMs)
    });
  }
  return connection.transaction(session => sessions.issueInTransaction(user, session));
}

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  env.MONGO_URI = replica.getUri();
  env.MONGO_DB = 'synthetic_it_n20_order_refunds';
  const config = loadConfig(env);
  connection = await mongoose.createConnection(replica.getUri(), {
    dbName: env.MONGO_DB,
    monitorCommands: true
  }).asPromise();
  testStartMs = Date.now();
  nowMs = testStartMs;
  pngBuffer = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#dcf2e8' } }).png().toBuffer();

  app = createApp({
    config,
    connection,
    env,
    clock: () => nowMs,
    portOverrides: { privateMedia: fakePrivateMedia },
    lifecycle: { draining: false }
  });

  await provisionDemoCatalog({ connection });
  await provisionProductCatalog({ connection });
  await provisionFinanceSources(connection);
  for (const model of Object.values(connection.models)) {
    await model.createCollection().catch(() => {});
    await model.createIndexes().catch(() => {});
  }

  const sessions = createSessionService({
    connection,
    clock: () => nowMs,
    tokenSecret: config.auth.tokenSecret,
    csrfSecret: config.auth.csrfSecret
  });
  const crypto = createContactCrypto({
    lookupSecret: config.auth.contactLookupSecret,
    encryptionKey: config.auth.contactEncryptionKey
  });

  customerSession = await createActorSession(sessions, crypto, 'Trần Thu Thảo', ['CUSTOMER'], '+84912345678');
  staffSession = await createActorSession(sessions, crypto, 'Nhân viên Xử lý', ['STAFF']);
  saleSession = await createActorSession(sessions, crypto, 'Nhân viên Bán hàng', ['SALE_STAFF']);
  adminSession = await createActorSession(sessions, crypto, 'Quản trị Hoàn tiền', ['ADMIN']);

  const { CustomerAddress } = petCareModels(connection);
  await CustomerAddress.create({
    ownerId: customerSession.user.id,
    label: 'Nhà riêng',
    location: '12 Nguyễn Huệ',
    point: { type: 'Point', coordinates: [105.85, 21.02] },
    pointConfirmedAt: new Date(nowMs),
    areaCode: 'DISTRICT_THANH_XUAN',
    version: 0
  });
}, 180000);

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
});

beforeEach(async () => {
  nowMs = testStartMs;
  memoryMedia.clear();
  for (const name of [
    'products', 'productcarts', 'productorders', 'faultyproductclaims',
    'productcounters', 'stockadjustments', 'goodsreceipts', 'suppliers',
    'notifications', 'privateimages', 'cases'
  ]) {
    await connection.db.collection(name).deleteMany({}).catch(() => {});
  }
});

async function createDeliveredCodOrderOverApi({ productName, sellingPrice, quantity, keyPrefix }) {
  const supplier = (await request(app)
    .post('/api/v1/admin/suppliers')
    .set(authHeaders(adminSession, `${keyPrefix}-sup`))
    .send({ name: `Nhà cung cấp ${keyPrefix}`, phone: '0909123456', email: `${keyPrefix}@example.test` })
    .expect(201)).body.data;

  const product = (await request(app)
    .post('/api/v1/admin/products')
    .set(authHeaders(adminSession, `${keyPrefix}-prod`))
    .send({
      name: productName,
      category: 'FOOD',
      petType: 'DOG',
      sellingPrice,
      description: 'Sản phẩm kiểm thử hoàn tiền'
    })
    .expect(201)).body.data;

  await request(app)
    .patch(`/api/v1/admin/products/${product.id}`)
    .set(authHeaders(adminSession))
    .send({ version: product.version, visible: true })
    .expect(200);

  await request(app)
    .post('/api/v1/admin/goods-receipts')
    .set(authHeaders(saleSession, `${keyPrefix}-gr`))
    .send({
      supplierId: supplier.id,
      lines: [{ productId: product.id, quantityReceived: 10, quantityAccepted: 10 }]
    })
    .expect(201);

  const addresses = (await request(app)
    .get('/api/v1/pet-care/addresses')
    .set(authHeaders(customerSession))
    .expect(200)).body.data;

  await request(app)
    .post('/api/v1/product-cart/lines')
    .set(authHeaders(customerSession))
    .send({ productId: product.id, quantity })
    .expect(201);

  const order = (await request(app)
    .post('/api/v1/product-orders')
    .set(authHeaders(customerSession, `${keyPrefix}-ord`))
    .send({
      receiveMethod: 'DELIVERY',
      paymentMethod: 'COD',
      addressId: addresses[0].id ?? addresses[0]._id
    })
    .expect(201)).body.data;

  await request(app)
    .post(`/api/v1/admin/product-orders/${order.id}/hand-to-carrier`)
    .set(authHeaders(saleSession))
    .send({ trackingCode: `VD-${keyPrefix.toUpperCase()}` })
    .expect(200);

  const delivered = (await request(app)
    .post(`/api/v1/admin/product-orders/${order.id}/mark-delivered`)
    .set(authHeaders(saleSession))
    .send({})
    .expect(200)).body.data;

  return { product, order: delivered };
}

test('IT-FE23-UC93-03 IT-N20 (IT-FE17-UC51-16 & IT-FE17-UC51-17): Order refunds lists approved faulty product claim refunds (including COD) and approved order complaint refunds alongside cancelled paid orders', async () => {
  // 1. IT-FE17-UC51-16: Delivered COD order -> Customer submits faulty product claim -> Sale Staff inspects -> Admin approves REFUND
  const { product: prod1, order: orderClaim } = await createDeliveredCodOrderOverApi({
    productName: 'Hạt dinh dưỡng hữu cơ',
    sellingPrice: 120000,
    quantity: 2,
    keyPrefix: 'claim16'
  });

  const uploadedPhoto = (await request(app)
    .post('/api/v1/private-images')
    .set(authHeaders(customerSession, 'claim16-photo-01'))
    .set('Content-Type', 'image/png')
    .send(pngBuffer)
    .expect(201)).body.data;

  const createdClaim = (await request(app)
    .post(`/api/v1/product-orders/${orderClaim.id}/faulty-claims`)
    .set(authHeaders(customerSession, 'claim16-submit-01'))
    .send({
      productId: prod1.id,
      quantity: 1,
      problemType: 'FAULTY_PRODUCT',
      description: 'Bao bì bị rách khi mở thùng',
      photoIds: [uploadedPhoto.id]
    })
    .expect(201)).body.data;

  await request(app)
    .post(`/api/v1/admin/faulty-product-claims/${createdClaim.id}/inspect`)
    .set(authHeaders(saleSession))
    .send({ expectedVersion: 0, inspectionResult: 'Đã kiểm tra ảnh, xác nhận lỗi bao bì 1 túi' })
    .expect(200);

  nowMs += 60_000;
  const approvedClaim = (await request(app)
    .post(`/api/v1/admin/faulty-product-claims/${createdClaim.id}/decide`)
    .set(authHeaders(adminSession))
    .send({ expectedVersion: 1, decision: 'REFUND', note: 'Duyệt hoàn tiền 1 túi lỗi' })
    .expect(200)).body.data;
  expect(approvedClaim).toMatchObject({ status: 'REFUND_APPROVED', refundAmountVnd: 120000 });

  // Also create an EXCHANGE_APPROVED claim on the remaining 1 item -> MUST NOT appear in Order refunds
  const exchangeClaim = (await request(app)
    .post(`/api/v1/product-orders/${orderClaim.id}/faulty-claims`)
    .set(authHeaders(customerSession, 'claim16-exchange-01'))
    .send({
      productId: prod1.id,
      quantity: 1,
      problemType: 'WRONG_PRODUCT',
      photoIds: [uploadedPhoto.id]
    })
    .expect(201)).body.data;
  await request(app)
    .post(`/api/v1/admin/faulty-product-claims/${exchangeClaim.id}/inspect`)
    .set(authHeaders(saleSession))
    .send({ expectedVersion: 0, inspectionResult: 'Giao nhầm vị cho 1 túi' })
    .expect(200);
  await request(app)
    .post(`/api/v1/admin/faulty-product-claims/${exchangeClaim.id}/decide`)
    .set(authHeaders(adminSession))
    .send({ expectedVersion: 1, decision: 'EXCHANGE', note: 'Đổi hàng mới' })
    .expect(200);

  // 2. IT-FE17-UC51-17: Delivered order -> Customer opens order complaint -> Staff proposes refund -> Admin approves (REDUCE)
  nowMs += 60_000;
  const { order: orderComplaint } = await createDeliveredCodOrderOverApi({
    productName: 'Bát ăn chống gù',
    sellingPrice: 90000,
    quantity: 2,
    keyPrefix: 'comp17'
  });

  const openedComplaint = (await request(app)
    .post(`/api/v1/complaints/orders/${orderComplaint.id}`)
    .set(authHeaders(customerSession, 'comp17-open-01'))
    .send({ description: 'Đơn báo đã giao nhưng chưa nhận được kiện hàng.' })
    .expect(201)).body.data;

  const proposedComplaint = (await request(app)
    .post(`/api/v1/complaints/${openedComplaint.complaintId}/resolution`)
    .set(authHeaders(staffSession, 'comp17-propose-01'))
    .send({
      expectedVersion: 0,
      handlingNotes: 'Đã đối chiếu đơn vị vận chuyển, thất lạc 1 kiện phụ.',
      customerResult: 'Paw World đề xuất hoàn tiền phần hàng thất lạc.',
      proposal: { amountVnd: 180000, reason: 'Thất lạc hàng khi vận chuyển' }
    })
    .expect(200)).body.data;

  nowMs += 60_000;
  const decidedComplaint = (await request(app)
    .post(`/api/v1/complaints/${openedComplaint.complaintId}/refund-decision`)
    .set(authHeaders(adminSession, 'comp17-decide-01'))
    .send({
      expectedVersion: proposedComplaint.version,
      outcome: 'REDUCE',
      amountVnd: 150000,
      reason: 'Duyệt hoàn phần hàng thiếu theo biên bản đối soát'
    })
    .expect(200)).body.data;
  expect(decidedComplaint.complaint.moneyDecision).toMatchObject({ outcome: 'REDUCE', amountVnd: 150000 });

  // 3. Query GET /api/v1/admin/product-orders/refunds as Admin
  const res = await request(app)
    .get('/api/v1/admin/product-orders/refunds')
    .set(authHeaders(adminSession))
    .expect(200);

  expect(res.body.data.total).toBe(2);
  expect(res.body.data.items).toHaveLength(2);

  // Newest first: order complaint refund (decided later), then faulty product claim refund
  const [complaintRefundRow, faultyClaimRefundRow] = res.body.data.items;

  expect(complaintRefundRow).toMatchObject({
    id: openedComplaint.complaintId,
    refundSource: 'ORDER_COMPLAINT',
    sourceCode: openedComplaint.complaint.code,
    code: orderComplaint.code,
    orderId: orderComplaint.id,
    refundMarked: true,
    refundAmountVnd: 150000,
    customer: expect.objectContaining({ displayName: 'Trần Thu Thảo', phone: '0912345678' })
  });

  expect(faultyClaimRefundRow).toMatchObject({
    id: createdClaim.id,
    refundSource: 'FAULTY_PRODUCT_CLAIM',
    sourceCode: createdClaim.code,
    code: orderClaim.code,
    orderId: orderClaim.id,
    paymentMethod: 'COD',
    productName: 'Hạt dinh dưỡng hữu cơ',
    quantity: 1,
    refundMarked: true,
    refundAmountVnd: 120000,
    customer: expect.objectContaining({ displayName: 'Trần Thu Thảo', phone: '0912345678' })
  });
});

test('PR #805 review: DB-level pagination handles multi-page reads, identical timestamps, corrupt cases.orderId and never pulls full history', async () => {
  const customerOid = new Types.ObjectId(customerSession.user.id);
  const adminOid = new Types.ObjectId(adminSession.user.id);
  const productOid = new Types.ObjectId();
  const baseMs = Date.parse('2026-12-06T08:00:00.000Z');
  const tiedAt = new Date(baseMs + 50_000);

  const makeOrderDoc = ({ code, channel = 'ONLINE', status = 'DELIVERED', paymentMethod = 'PREPAID', paid = true, refundMarked = false, refundAmountVnd, cancelledAt, returnedAt, updatedAt, createdAt }) => ({
    _id: new Types.ObjectId(),
    code,
    number: Number(code.replace(/\D/gu, '')),
    channel,
    customerId: customerOid,
    receiveMethod: 'DELIVERY',
    paymentMethod,
    status,
    paid,
    lines: [{
      productId: productOid,
      code: 'SP-0001',
      name: 'Sản phẩm kiểm thử phân trang',
      unitPriceVnd: 100000,
      quantity: 1,
      lineTotalVnd: 100000
    }],
    subtotalVnd: 100000,
    discountVnd: 0,
    totalVnd: 100000,
    refundMarked,
    ...(refundAmountVnd !== undefined ? { refundAmountVnd } : {}),
    ...(cancelledAt ? { cancelledAt } : {}),
    ...(returnedAt ? { returnedAt } : {}),
    idempotencyKey: `idem-${code}`,
    requestFingerprint: `fp-${code}`,
    version: 1,
    createdAt,
    updatedAt
  });

  const ordersToInsert = [];
  const claimsToInsert = [];
  const casesToInsert = [];
  const expectedEntries = [];

  // 1. Six cancelled/returned prepaid online orders (2 share exact tiedAt timestamp).
  for (let i = 0; i < 6; i += 1) {
    const isTied = i === 2 || i === 3;
    const stamp = isTied ? tiedAt : new Date(baseMs + (i + 1) * 10_000);
    const useReturned = i % 2 === 1;
    const doc = makeOrderDoc({
      code: `DH-${String(100 + i).padStart(4, '0')}`,
      status: useReturned ? 'RETURNED' : 'CANCELLED',
      refundMarked: true,
      refundAmountVnd: 100000,
      ...(useReturned ? { returnedAt: stamp } : { cancelledAt: stamp }),
      createdAt: new Date(baseMs),
      updatedAt: new Date(baseMs + 1000)
    });
    ordersToInsert.push(doc);
    expectedEntries.push({
      id: String(doc._id),
      refundSource: 'ORDER',
      recordedAtMs: stamp.getTime()
    });
  }

  // 2. Six approved faulty product claims on online COD orders (2 share exact tiedAt timestamp).
  for (let i = 0; i < 6; i += 1) {
    const isTied = i === 2 || i === 3;
    const stamp = isTied ? tiedAt : new Date(baseMs + (i + 1) * 10_000 + 2000);
    const parent = makeOrderDoc({
      code: `DH-${String(200 + i).padStart(4, '0')}`,
      paymentMethod: 'COD',
      status: 'DELIVERED',
      paid: true,
      refundMarked: false,
      createdAt: new Date(baseMs),
      updatedAt: new Date(baseMs + 1000)
    });
    ordersToInsert.push(parent);
    const claimId = new Types.ObjectId();
    claimsToInsert.push({
      _id: claimId,
      code: `KN-${String(200 + i).padStart(4, '0')}`,
      number: 200 + i,
      orderId: parent._id,
      orderCode: parent.code,
      orderDeliveredAt: new Date(baseMs + 500),
      customerId: customerOid,
      customerName: 'Trần Thu Thảo',
      productId: productOid,
      productCode: 'SP-0001',
      productName: `Sản phẩm lỗi #${i + 1}`,
      orderedQuantity: 1,
      unitPriceVnd: 100000,
      quantity: 1,
      problemType: 'FAULTY_PRODUCT',
      description: 'Lỗi kiểm thử phân trang',
      photoIds: ['synthetic-photo-id'],
      status: 'REFUND_APPROVED',
      decision: 'REFUND',
      refundAmountVnd: 80000,
      decidedBy: adminOid,
      decidedAt: stamp,
      idempotencyKey: `claim-idem-${i}`,
      requestFingerprint: `claim-fp-${i}`,
      version: 2,
      createdAt: new Date(baseMs),
      updatedAt: stamp
    });
    expectedEntries.push({
      id: String(claimId),
      refundSource: 'FAULTY_PRODUCT_CLAIM',
      recordedAtMs: stamp.getTime()
    });
  }

  // 3. Six approved order complaints (2 share exact tiedAt timestamp; mix Date and ISO string decidedAt).
  for (let i = 0; i < 6; i += 1) {
    const isTied = i === 2 || i === 3;
    const stamp = isTied ? tiedAt : new Date(baseMs + (i + 1) * 10_000 + 4000);
    const parent = makeOrderDoc({
      code: `DH-${String(300 + i).padStart(4, '0')}`,
      paymentMethod: 'COD',
      status: 'DELIVERED',
      paid: true,
      refundMarked: false,
      createdAt: new Date(baseMs),
      updatedAt: new Date(baseMs + 1000)
    });
    ordersToInsert.push(parent);
    const complaintId = new Types.ObjectId();
    casesToInsert.push({
      _id: complaintId,
      kind: 'COMPLAINT',
      code: `KN-2612-${String(300 + i).padStart(3, '0')}`,
      orderId: parent._id,
      customerId: customerOid,
      state: 'RESOLVED',
      moneyDecision: {
        outcome: 'REDUCE',
        amountVnd: 60000,
        decidedAt: i % 2 === 0 ? stamp.toISOString() : stamp
      },
      createdAt: new Date(baseMs),
      updatedAt: stamp
    });
    expectedEntries.push({
      id: String(complaintId),
      refundSource: 'ORDER_COMPLAINT',
      recordedAtMs: stamp.getTime()
    });
  }

  // 4. Noise rows that MUST be excluded without failing the query:
  //    - Counter order marked refundMarked: true
  //    - Complaint pointing to a counter order
  //    - Complaints with corrupt / non-ObjectId orderId (string and number)
  //    - Complaint with moneyDecision.amountVnd = 0
  const counterOrder = makeOrderDoc({
    code: 'DH-0999',
    channel: 'COUNTER',
    status: 'CANCELLED',
    refundMarked: true,
    refundAmountVnd: 100000,
    cancelledAt: new Date(baseMs + 999_000),
    createdAt: new Date(baseMs),
    updatedAt: new Date(baseMs + 999_000)
  });
  ordersToInsert.push(counterOrder);
  casesToInsert.push(
    {
      _id: new Types.ObjectId(),
      kind: 'COMPLAINT',
      code: 'KN-CORRUPT-STR',
      orderId: 'not-a-valid-object-id',
      customerId: customerOid,
      state: 'RESOLVED',
      moneyDecision: { outcome: 'APPROVE', amountVnd: 50000, decidedAt: new Date(baseMs + 998_000) },
      createdAt: new Date(baseMs),
      updatedAt: new Date(baseMs + 998_000)
    },
    {
      _id: new Types.ObjectId(),
      kind: 'COMPLAINT',
      code: 'KN-CORRUPT-NUM',
      orderId: 12345,
      customerId: customerOid,
      state: 'RESOLVED',
      moneyDecision: { outcome: 'APPROVE', amountVnd: 50000, decidedAt: new Date(baseMs + 997_000) },
      createdAt: new Date(baseMs),
      updatedAt: new Date(baseMs + 997_000)
    },
    {
      _id: new Types.ObjectId(),
      kind: 'COMPLAINT',
      code: 'KN-COUNTER-ORD',
      orderId: counterOrder._id,
      customerId: customerOid,
      state: 'RESOLVED',
      moneyDecision: { outcome: 'APPROVE', amountVnd: 50000, decidedAt: new Date(baseMs + 996_000) },
      createdAt: new Date(baseMs),
      updatedAt: new Date(baseMs + 996_000)
    },
    {
      _id: new Types.ObjectId(),
      kind: 'COMPLAINT',
      code: 'KN-ZERO-AMT',
      orderId: ordersToInsert[0]._id,
      customerId: customerOid,
      state: 'RESOLVED',
      moneyDecision: { outcome: 'REJECT', amountVnd: 0, decidedAt: new Date(baseMs + 995_000) },
      createdAt: new Date(baseMs),
      updatedAt: new Date(baseMs + 995_000)
    }
  );

  await connection.db.collection('productorders').insertMany(ordersToInsert);
  await connection.db.collection('faultyproductclaims').insertMany(claimsToInsert);
  await connection.db.collection('cases').insertMany(casesToInsert);

  expectedEntries.sort((a, b) =>
    (b.recordedAtMs - a.recordedAtMs)
    || b.id.localeCompare(a.id)
    || b.refundSource.localeCompare(a.refundSource)
  );
  const expectedOrderKeys = expectedEntries.map((row) => `${row.refundSource}:${row.id}`);

  // 5. Monitor actual MongoDB wire commands on page 1 with limit=2 to prove bounded DB pagination.
  const started = [];
  const succeeded = new Map();
  const client = connection.getClient();
  const onStarted = (event) => {
    if (['find', 'aggregate'].includes(event.commandName)) started.push(event);
  };
  const onSucceeded = (event) => {
    if (['find', 'aggregate'].includes(event.commandName)) succeeded.set(event.requestId, event);
  };
  client.on('commandStarted', onStarted);
  client.on('commandSucceeded', onSucceeded);

  let page1;
  try {
    page1 = (await request(app)
      .get('/api/v1/admin/product-orders/refunds?page=1&limit=2')
      .set(authHeaders(adminSession))
      .expect(200)).body.data;
  } finally {
    client.off('commandStarted', onStarted);
    client.off('commandSucceeded', onSucceeded);
  }

  expect(page1.total).toBe(18);
  expect(page1.items).toHaveLength(2);
  expect(page1.items.map((row) => `${row.refundSource}:${row.id}`)).toEqual(expectedOrderKeys.slice(0, 2));

  // Verify no unbounded find on refund source collections (every find on orders/claims/cases must hydrate <= limit IDs).
  const sourceCollections = new Set(['productorders', 'faultyproductclaims', 'cases']);
  const sourceFinds = started.filter((ev) => ev.commandName === 'find' && sourceCollections.has(ev.command.find));
  for (const ev of sourceFinds) {
    const inIds = ev.command.filter?._id?.$in;
    expect(Array.isArray(inIds)).toBe(true);
    expect(inIds.length).toBeLessThanOrEqual(2);
    const reply = succeeded.get(ev.requestId)?.reply;
    expect((reply?.cursor?.firstBatch ?? []).length).toBeLessThanOrEqual(2);
  }

  // Verify the page aggregate uses $unionWith + DB-level $skip/$limit and returns <= 2 rows.
  const unionAgg = started.find((ev) =>
    ev.commandName === 'aggregate'
    && ev.command.aggregate === 'productorders'
    && Array.isArray(ev.command.pipeline)
    && ev.command.pipeline.some((stage) => Object.hasOwn(stage, '$unionWith'))
  );
  expect(unionAgg).toBeDefined();
  expect(unionAgg.command.pipeline.some((stage) => stage.$skip === 0)).toBe(true);
  expect(unionAgg.command.pipeline.some((stage) => stage.$limit === 2)).toBe(true);
  const unionReply = succeeded.get(unionAgg.requestId)?.reply;
  expect((unionReply?.cursor?.firstBatch ?? []).length).toBeLessThanOrEqual(2);

  // 6. Paginate across ALL pages with limit=2 (crossing identical timestamps) and verify zero duplicates/gaps.
  const collected = [];
  for (let p = 1; p <= 9; p += 1) {
    const res = (await request(app)
      .get(`/api/v1/admin/product-orders/refunds?page=${p}&limit=2`)
      .set(authHeaders(adminSession))
      .expect(200)).body.data;
    expect(res.total).toBe(18);
    expect(res.page).toBe(p);
    expect(res.limit).toBe(2);
    expect(res.items).toHaveLength(2);
    collected.push(...res.items.map((row) => `${row.refundSource}:${row.id}`));
  }
  expect(collected).toEqual(expectedOrderKeys);
  expect(new Set(collected).size).toBe(18);

  // 7. Out-of-range page returns empty items while preserving exact total.
  const beyond = (await request(app)
    .get('/api/v1/admin/product-orders/refunds?page=10&limit=2')
    .set(authHeaders(adminSession))
    .expect(200)).body.data;
  expect(beyond).toEqual({ items: [], page: 10, limit: 2, total: 18 });
});
