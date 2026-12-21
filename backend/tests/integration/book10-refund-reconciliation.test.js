import { beforeAll, afterAll, beforeEach, describe, test, expect } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { createSessionService } from '../../src/services/session.service.js';
import { provisionDeploymentStorage } from '../../src/services/deployment-storage.service.js';
import { provisionFinanceSources } from '../../src/services/settlements/source-provisioning.js';
import { BOOKING_OWNER_INDEX } from '../../src/services/booking-read-storage.service.js';

const HOST = 'localhost:3000';
const ORIGIN = 'http://localhost:3000';
const BASE_NOW = Date.now();

let replica;
let connection;
let currentNow = BASE_NOW;
let app;
let sessionService;

let adminId;
let staffId;
let customerId;
let fixtureCustomerId;
let realBookingId;
let fixtureBookingId;
let realRefundId;
let fixtureRefundId;

const ENV_FLAGS = Object.freeze({
  AUTH_ENABLED: 'true',
  BOOKING_CHECKOUT_ENABLED: 'true',
  FINANCE_SOURCES_ENABLED: 'true',
  EMPLOYEE_SCHEDULING_ENABLED: 'true',
  BOOKING_WEB_ORIGIN: ORIGIN
});

async function issueSession(userId) {
  const user = await connection.db.collection('users').findOne({ _id: userId });
  return connection.transaction((mongoSession) => sessionService.issueInTransaction(user, mongoSession));
}

function authHeaders(session, { includeCsrf = true, idempotencyKey = null } = {}) {
  return {
    Host: HOST,
    Origin: ORIGIN,
    Cookie: `${sessionService.cookieName}=${session.token}`,
    ...(includeCsrf ? { 'X-CSRF-Token': session.csrfToken } : {}),
    ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {})
  };
}

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'book10_refund_reconcile_test' }).asPromise();

  const config = {
    env: 'test',
    app: { name: 'paw-world-care-test', version: '0.1.0' },
    rateLimitWindowMs: 60000,
    rateLimitMax: 1000,
    auth: {
      enabled: true,
      tokenSecret: 't'.repeat(32),
      csrfSecret: 'c'.repeat(32),
      otpSecret: 'o'.repeat(32),
      contactLookupSecret: 'l'.repeat(32),
      contactEncryptionKey: 'e'.repeat(32)
    }
  };
  const clock = () => currentNow;
  sessionService = createSessionService({
    connection,
    clock,
    tokenSecret: config.auth.tokenSecret,
    csrfSecret: config.auth.csrfSecret
  });

  app = createApp({
    config,
    connection,
    clock,
    env: ENV_FLAGS
  });
  await provisionFinanceSources(connection);
  await connection.db.collection('bookings').createIndex(BOOKING_OWNER_INDEX.key, { name: BOOKING_OWNER_INDEX.name });
  await provisionDeploymentStorage({ connection, env: ENV_FLAGS });
}, 120000);

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
}, 30000);

beforeEach(async () => {
  currentNow = BASE_NOW;
  for (const name of [
    'users', 'sessions', 'bookings', 'refunds',
    'financesourcecommands', 'financesourceevents'
  ]) {
    const existing = await connection.db.listCollections({ name }, { nameOnly: true }).toArray();
    if (existing.length > 0) {
      await connection.db.collection(name).deleteMany({});
    }
  }

  adminId = new mongoose.Types.ObjectId();
  staffId = new mongoose.Types.ObjectId();
  customerId = new mongoose.Types.ObjectId();
  fixtureCustomerId = new mongoose.Types.ObjectId();
  realBookingId = new mongoose.Types.ObjectId();
  fixtureBookingId = new mongoose.Types.ObjectId();
  realRefundId = `cancel:${String(realBookingId)}`;
  fixtureRefundId = `cancel:${String(fixtureBookingId)}`;

  await connection.db.collection('users').insertMany([
    { _id: adminId, displayName: 'Quản trị viên', roles: ['ADMIN'], state: 'ACTIVE', authEpoch: 0, version: 0 },
    { _id: staffId, displayName: 'Nhân viên', roles: ['STAFF'], state: 'ACTIVE', authEpoch: 0, version: 0 },
    { _id: customerId, displayName: 'Khách thật', roles: ['CUSTOMER'], state: 'ACTIVE', authEpoch: 0, version: 0 },
    {
      _id: fixtureCustomerId,
      displayName: 'Khách mô phỏng BOOK10',
      roles: ['CUSTOMER'],
      state: 'ACTIVE',
      authEpoch: 0,
      version: 0,
      fixtureKey: 'fixture:BOOK10:customer',
      simulated: true
    }
  ]);

  await connection.db.collection('bookings').insertMany([
    {
      _id: realBookingId,
      customerId,
      state: 'CANCELLED',
      paymentMode: 'PREPAY',
      paymentState: 'PAID',
      version: 1,
      createdAt: new Date(BASE_NOW - 7200000)
    },
    {
      _id: fixtureBookingId,
      customerId: fixtureCustomerId,
      fixtureKey: 'fixture:BOOK10:booking',
      simulated: true,
      state: 'CANCELLED',
      paymentMode: 'PREPAY',
      paymentState: 'PAID',
      payment: { simulated: true, provider: 'COURSEWORK_SIMULATION_ONLY' },
      version: 1,
      createdAt: new Date(BASE_NOW - 3600000)
    }
  ]);

  await connection.db.collection('refunds').insertMany([
    {
      _id: realRefundId,
      bookingId: realBookingId,
      customerId,
      sourceType: 'BOOKING_CANCELLATION',
      reason: 'Khách hủy lịch thực tế',
      amountVnd: 150000,
      state: 'RECORDED',
      version: 0,
      recordedAt: new Date(BASE_NOW - 3600000),
      createdAt: new Date(BASE_NOW - 3600000)
    },
    {
      _id: fixtureRefundId,
      bookingId: fixtureBookingId,
      customerId: fixtureCustomerId,
      fixtureKey: 'fixture:BOOK10:refund',
      simulated: true,
      sourceType: 'BOOKING_CANCELLATION',
      reason: 'Hoàn tiền mô phỏng BOOK10',
      amountVnd: 240000,
      state: 'RECORDED',
      version: 0,
      recordedAt: new Date(BASE_NOW - 1800000),
      createdAt: new Date(BASE_NOW - 1800000)
    }
  ]);
});

describe('BOOK10 booking refund transfer reconciliation', () => {
  test('enforces authentication, ADMIN role and CSRF protections', async () => {
    const customerSession = await issueSession(customerId);
    const staffSession = await issueSession(staffId);
    const adminSession = await issueSession(adminId);

    const unauthList = await request(app).get('/api/v1/admin/booking-refunds').set({ Host: HOST });
    expect(unauthList.status).toBe(401);

    const unauthPost = await request(app)
      .post(`/api/v1/refunds/${fixtureRefundId}/transfer-records`)
      .set({ Host: HOST, Origin: ORIGIN, 'Idempotency-Key': 'book10-unauth-01' })
      .send({ outcome: 'UNKNOWN', expectedVersion: 0 });
    expect(unauthPost.status).toBe(401);

    const payload = {
      outcome: 'CONFIRMED',
      amountVnd: 240000,
      transferReference: 'COURSEWORK_SIMULATION_ONLY:BOOK10-RBAC',
      evidenceReference: 'COURSEWORK_SIMULATION_ONLY:BOOK10-EVID',
      paidAt: new Date(BASE_NOW - 60000).toISOString(),
      expectedVersion: 0
    };

    const customerRes = await request(app)
      .post(`/api/v1/refunds/${fixtureRefundId}/transfer-records`)
      .set(authHeaders(customerSession, { idempotencyKey: 'book10-cust-01' }))
      .send(payload);
    expect(customerRes.status).toBe(403);

    const staffRes = await request(app)
      .post(`/api/v1/refunds/${fixtureRefundId}/transfer-records`)
      .set(authHeaders(staffSession, { idempotencyKey: 'book10-staff-01' }))
      .send(payload);
    expect(staffRes.status).toBe(403);

    const noCsrfRes = await request(app)
      .post(`/api/v1/refunds/${fixtureRefundId}/transfer-records`)
      .set(authHeaders(adminSession, { includeCsrf: false, idempotencyKey: 'book10-nocsrf-01' }))
      .send(payload);
    expect(noCsrfRes.status).toBe(403);
  });

  test('isolates real historical refunds from simulated references and requires simulation prefix on fixture refunds', async () => {
    const adminSession = await issueSession(adminId);

    const blockedRealRes = await request(app)
      .post(`/api/v1/refunds/${realRefundId}/transfer-records`)
      .set(authHeaders(adminSession, { idempotencyKey: 'book10-real-blocked-01' }))
      .send({
        outcome: 'CONFIRMED',
        amountVnd: 150000,
        transferReference: 'COURSEWORK_SIMULATION_ONLY:MUST-BLOCK',
        evidenceReference: 'COURSEWORK_SIMULATION_ONLY:MUST-BLOCK-EVID',
        paidAt: new Date(BASE_NOW - 60000).toISOString(),
        expectedVersion: 0
      });
    expect(blockedRealRes.status).toBe(403);
    expect(blockedRealRes.body.error.code).toBe('SIMULATED_REFUND_FIXTURE_ONLY');

    const realDoc = await connection.db.collection('refunds').findOne({ _id: realRefundId });
    expect(realDoc.state).toBe('RECORDED');
    expect(realDoc.version).toBe(0);

    const missingPrefixRes = await request(app)
      .post(`/api/v1/refunds/${fixtureRefundId}/transfer-records`)
      .set(authHeaders(adminSession, { idempotencyKey: 'book10-missing-prefix-01' }))
      .send({
        outcome: 'CONFIRMED',
        amountVnd: 240000,
        transferReference: 'VCB-REAL-REF-999',
        evidenceReference: 'RECEIPT-REAL-999',
        paidAt: new Date(BASE_NOW - 60000).toISOString(),
        expectedVersion: 0
      });
    expect(missingPrefixRes.status).toBe(422);
    expect(missingPrefixRes.body.error.code).toBe('SIMULATED_TRANSFER_REFERENCE_REQUIRED');
  });

  test('reconciles RECORDED -> TRANSFER_PENDING (202) -> PAID (200) idempotently and exposes updated metadata in admin listing', async () => {
    const adminSession = await issueSession(adminId);

    const pendingRes = await request(app)
      .post(`/api/v1/refunds/${fixtureRefundId}/transfer-records`)
      .set(authHeaders(adminSession, { idempotencyKey: 'book10-pending-01' }))
      .send({
        outcome: 'UNKNOWN',
        transferReference: 'COURSEWORK_SIMULATION_ONLY:PENDING-01',
        expectedVersion: 0
      });
    expect(pendingRes.status).toBe(202);
    expect(pendingRes.body.data).toMatchObject({
      id: fixtureRefundId,
      status: 'TRANSFER_PENDING',
      version: 1
    });

    const staleVersionRes = await request(app)
      .post(`/api/v1/refunds/${fixtureRefundId}/transfer-records`)
      .set(authHeaders(adminSession, { idempotencyKey: 'book10-stale-01' }))
      .send({
        outcome: 'CONFIRMED',
        amountVnd: 240000,
        transferReference: 'COURSEWORK_SIMULATION_ONLY:BOOK10-PAID-01',
        evidenceReference: 'COURSEWORK_SIMULATION_ONLY:BOOK10-EVID-01',
        paidAt: new Date(BASE_NOW - 60000).toISOString(),
        expectedVersion: 0
      });
    expect(staleVersionRes.status).toBe(409);
    expect(staleVersionRes.body.error.code).toBe('VERSION_CONFLICT');

    const futurePaidAtRes = await request(app)
      .post(`/api/v1/refunds/${fixtureRefundId}/transfer-records`)
      .set(authHeaders(adminSession, { idempotencyKey: 'book10-future-paid-01' }))
      .send({
        outcome: 'CONFIRMED',
        amountVnd: 240000,
        transferReference: 'COURSEWORK_SIMULATION_ONLY:BOOK10-PAID-01',
        evidenceReference: 'COURSEWORK_SIMULATION_ONLY:BOOK10-EVID-01',
        paidAt: new Date(BASE_NOW + 600000).toISOString(),
        expectedVersion: 1
      });
    expect(futurePaidAtRes.status).toBe(422);

    for (const [index, paidAt] of ['2026-02-30T10:00:00+07:00', '2000', new Date(BASE_NOW - 7200000).toISOString()].entries()) {
      const invalid = await request(app)
        .post(`/api/v1/refunds/${fixtureRefundId}/transfer-records`)
        .set(authHeaders(adminSession, { idempotencyKey: `book10-invalid-time-${index}` }))
        .send({ outcome: 'CONFIRMED', amountVnd: 240000, expectedVersion: 1, paidAt,
          transferReference: 'COURSEWORK_SIMULATION_ONLY:BOOK10-PAID-01',
          evidenceReference: 'COURSEWORK_SIMULATION_ONLY:BOOK10-EVID-01' });
      expect(invalid.status).toBe(422);
      expect(invalid.body.error.code).toBe('VALIDATION_FAILED');
    }

    const confirmBody = {
      outcome: 'CONFIRMED',
      amountVnd: 240000,
      transferReference: 'COURSEWORK_SIMULATION_ONLY:BOOK10-PAID-01',
      evidenceReference: 'COURSEWORK_SIMULATION_ONLY:BOOK10-EVID-01',
      paidAt: new Date(BASE_NOW - 60000).toISOString(),
      expectedVersion: 1
    };

    const paidRes = await request(app)
      .post(`/api/v1/refunds/${fixtureRefundId}/transfer-records`)
      .set(authHeaders(adminSession, { idempotencyKey: 'book10-confirm-01' }))
      .send(confirmBody);
    expect(paidRes.status).toBe(200);
    expect(paidRes.body.data).toMatchObject({
      id: fixtureRefundId,
      status: 'PAID',
      version: 2,
      transfer: {
        reference: 'COURSEWORK_SIMULATION_ONLY:BOOK10-PAID-01',
        evidenceReference: 'COURSEWORK_SIMULATION_ONLY:BOOK10-EVID-01',
        amountVnd: 240000
      }
    });

    const replayRes = await request(app)
      .post(`/api/v1/refunds/${fixtureRefundId}/transfer-records`)
      .set(authHeaders(adminSession, { idempotencyKey: 'book10-confirm-01' }))
      .send(confirmBody);
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.data).toMatchObject({
      id: fixtureRefundId,
      status: 'PAID',
      version: 2
    });

    const secondTransferRes = await request(app)
      .post(`/api/v1/refunds/${fixtureRefundId}/transfer-records`)
      .set(authHeaders(adminSession, { idempotencyKey: 'book10-after-paid-01' }))
      .send({
        outcome: 'CONFIRMED',
        amountVnd: 240000,
        transferReference: 'COURSEWORK_SIMULATION_ONLY:BOOK10-PAID-02',
        evidenceReference: 'COURSEWORK_SIMULATION_ONLY:BOOK10-EVID-02',
        paidAt: new Date(BASE_NOW - 30000).toISOString(),
        expectedVersion: 2
      });
    expect(secondTransferRes.status).toBe(409);

    const listRes = await request(app)
      .get('/api/v1/admin/booking-refunds')
      .set({ Host: HOST, Cookie: `${sessionService.cookieName}=${adminSession.token}` });
    expect(listRes.status).toBe(200);
    const items = listRes.body.data.items;
    const paidItem = items.find((item) => item.id === fixtureRefundId);
    const realItem = items.find((item) => item.id === realRefundId);
    expect(paidItem).toMatchObject({
      id: fixtureRefundId,
      state: 'PAID',
      version: 2,
      simulated: true,
      transfer: {
        reference: 'COURSEWORK_SIMULATION_ONLY:BOOK10-PAID-01',
        evidenceReference: 'COURSEWORK_SIMULATION_ONLY:BOOK10-EVID-01',
        amountVnd: 240000
      }
    });
    expect(realItem).toMatchObject({
      id: realRefundId,
      state: 'RECORDED',
      simulated: false
    });
  });

  test('validates FAILED evidence requirements and blocks non-confirmed FAILED transition while TRANSFER_PENDING', async () => {
    const adminSession = await issueSession(adminId);

    const missingEvidenceRes = await request(app)
      .post(`/api/v1/refunds/${fixtureRefundId}/transfer-records`)
      .set(authHeaders(adminSession, { idempotencyKey: 'book10-fail-no-evid-01' }))
      .send({
        outcome: 'FAILED',
        expectedVersion: 0
      });
    expect(missingEvidenceRes.status).toBe(422);

    const mismatchRes = await request(app)
      .post(`/api/v1/refunds/${fixtureRefundId}/transfer-records`)
      .set(authHeaders(adminSession, { idempotencyKey: 'book10-mismatch-01' }))
      .send({
        outcome: 'CONFIRMED',
        amountVnd: 200000,
        transferReference: 'COURSEWORK_SIMULATION_ONLY:BOOK10-MISMATCH',
        evidenceReference: 'COURSEWORK_SIMULATION_ONLY:BOOK10-EVID-MISMATCH',
        paidAt: new Date(BASE_NOW - 60000).toISOString(),
        expectedVersion: 0
      });
    expect(mismatchRes.status).toBe(202);
    expect(mismatchRes.body.data).toMatchObject({
      id: fixtureRefundId,
      status: 'TRANSFER_PENDING',
      version: 1
    });

    const failWhilePendingRes = await request(app)
      .post(`/api/v1/refunds/${fixtureRefundId}/transfer-records`)
      .set(authHeaders(adminSession, { idempotencyKey: 'book10-fail-pending-01' }))
      .send({
        outcome: 'FAILED',
        evidenceReference: 'COURSEWORK_SIMULATION_ONLY:BOOK10-FAIL-EVID',
        expectedVersion: 1
      });
    expect(failWhilePendingRes.status).toBe(409);
  });
});
