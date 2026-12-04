import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { createOperationalReportService } from '../../src/services/dashboards/operational-report.service.js';
import { reportFilters } from '../../src/validators/operational-report.validator.js';
import { dashboardReadRuntimeModule } from '../../src/routes/dashboard-runtime.routes.js';
import express from 'express';
import request from 'supertest';

const now = Date.parse('2026-12-04T03:00:00Z');
const at = new Date('2026-12-04T01:00:00Z');
const day = { from: '2026-12-04', to: '2026-12-04' };
const oid = () => new mongoose.Types.ObjectId();
const actor = role => ({ userId: String(oid()), roles: [role], state: 'ACTIVE', expiresAt: Date.now() + 3600000 });
const admin = actor('ADMIN');
const collections = ['bookings', 'visits', 'groomingappointments', 'payments', 'paymentintents', 'refunds', 'users'];
let replica, connection, service, customerId, bookingId, spaId, sitterId;
const insert = (name, row) => connection.db.collection(name).insertOne(row);
const read = async (query = {}, who = admin) => (await service.read({ actor: who, query })).data;

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'uc89_report_test' }).asPromise();
  for (const name of collections) await connection.db.createCollection(name);
  service = createOperationalReportService({ connection, cursorSecret: 'synthetic-report-cursor-secret-32', clock: () => now });
}, 180000);
afterAll(async () => { await connection?.close(); await replica?.stop(); });
beforeEach(async () => {
  for (const name of collections) await connection.db.collection(name).deleteMany({});
  customerId = oid(); bookingId = oid(); spaId = oid(); sitterId = oid();
  await insert('users', { _id: customerId, displayName: 'Demo customer', privateContact: 'never-expose-contact' });
  await insert('users', { _id: sitterId, displayName: 'Demo sitter' });
  await insert('bookings', { _id: bookingId, customerId, bookingCode: 'BK-DEMO', createdAt: at,
    state: 'CONFIRMED', paymentSnapshot: { amountVnd: 500000, currency: 'VND' } });
});
const receipt = (extra = {}) => ({ bookingId, state: 'VERIFIED', provider: 'PAYOS', receivedAt: at, verifiedAt: at,
  receiptMoney: { amountVnd: 500000, currency: 'VND' }, ...extra });
const refund = (extra = {}) => ({ bookingId, currency: 'VND', amountVnd: 50000, state: 'RECORDED', recordedAt: at, ...extra });
const visit = state => ({ bookingId, customerId, sitterId, state, startAt: at, endAt: new Date(+at + 3600000),
  snapshots: { serviceName: 'Demo care', privateAccessNotes: 'never-expose-notes' } });

describe('FE-20 UC-89 - View Operational Reports', () => {
  test('01 default seven inclusive Vietnam days', async () => {
    expect(await read()).toMatchObject({ from: '2026-11-28', to: '2026-12-04', tab: 'payments' });
  });
  test.each([
    ['02 Today', '2026-12-04', '2026-12-04'],
    ['03 Last 7 days', '2026-11-28', '2026-12-04'],
    ['04 This month', '2026-12-01', '2026-12-31'],
    ['05 Last month', '2026-11-01', '2026-11-30'],
    ['06 custom dates', '2026-12-02', '2026-12-05']
  ])('%s accepts inclusive dates', async (_name, from, to) => {
    const result = await read({ from, to });
    expect(result).toMatchObject({ from, to });
    expect(reportFilters({ from, to }).start.toISOString()).toBe(new Date(from + 'T00:00:00+07:00').toISOString());
  });
  test('07 empty period returns genuine zero counts', async () => {
    expect(await read({ from: '2026-10-01', to: '2026-10-02' })).toMatchObject({
      counts: { bookings: 0, visits: 0, payments: 0, refunds: 0 }, items: [], nextCursor: null,
      totals: { newBookings: 0, receivedVnd: 0, refundsVnd: 0 }
    });
  });
  test('08 booking creation uses Vietnam boundary independently of visits', async () => {
    for (const createdAt of ['2026-12-03T16:59:59.999Z', '2026-12-03T17:00:00Z', '2026-12-04T17:00:00Z'])
      await insert('bookings', { customerId, createdAt: new Date(createdAt), state: 'CONFIRMED' });
    expect((await read(day)).totals.newBookings).toBe(2);
  });
  test('09 groups visit and shop states; excludes superseded', async () => {
    for (const state of ['COMPLETED', 'CANCELLED', 'SCHEDULED', 'ASSIGNED', 'IN_PROGRESS', 'STAFF_CLOSED', 'SUPERSEDED'])
      await insert('visits', visit(state));
    for (const status of ['HANDED_BACK_PAID', 'CLOSED_NO_CHARGE', 'CANCELLED', 'NO_SHOW', 'BOOKED'])
      await insert('groomingappointments', { customerId, status, slot: { startAt: at } });
    expect((await read(day)).totals).toMatchObject({
      visits: { total: 6, done: 1, cancelled: 1, notStarted: 2, inProgress: 1, other: 1 },
      appointments: { total: 5, done: 2, cancelled: 1, noShow: 1, other: 1 }
    });
  });
  test('10 verified payments, counter basket once, shop additional amount and tip', async () => {
    await insert('payments', receipt());
    await insert('payments', receipt({ counterReceiptId: 'basket-1', counterTotalVnd: 900000, groomingAppointmentId: spaId }));
    await insert('groomingappointments', { _id: spaId, customerId, code: 'GR-001', status: 'HANDED_BACK_PAID',
      slot: { startAt: at }, prepaid: { amountVnd: 400000 }, payment: { paidAt: at, amountVnd: 450000, tipVnd: 20000, method: 'CASH' } });
    await insert('groomingappointments', { customerId, status: 'BOOKED', prepaid: { amountVnd: 300000 },
      payment: { paidAt: at, amountVnd: 300000, method: 'CASH' } });
    await insert('payments', receipt({ orderId: oid(), receiptMoney: { amountVnd: 999999, currency: 'VND' } }));
    expect(await read(day)).toMatchObject({ counts: { payments: 3 }, totals: { receivedVnd: 1450000, tipVnd: 20000 } });
  });
  test('11 refunds include automatic and approved, exclude proposals/rejected/replaced/product orders', async () => {
    await insert('refunds', refund());
    await insert('refunds', refund({ state: 'APPROVED', amountVnd: 20000 }));
    for (const state of ['PROPOSED', 'REJECTED', 'REPLACED']) await insert('refunds', refund({ state }));
    await insert('refunds', refund({ orderId: oid() }));
    expect(await read(day)).toMatchObject({ counts: { refunds: 2 }, totals: { refundsVnd: 70000 } });
  });
  test('12 booking rows expose only safe fields', async () => {
    const result = await read({ ...day, tab: 'bookings' });
    expect(result.items).toEqual([expect.objectContaining({ reference: 'BK-DEMO', customerName: 'Demo customer', amountVnd: 500000 })]);
    expect(JSON.stringify(result)).not.toContain('never-expose');
  });
  test('13 cancelled visits retained and private care notes excluded', async () => {
    await insert('visits', visit('CANCELLED'));
    const result = await read({ ...day, tab: 'visits' });
    expect(result.items).toEqual([expect.objectContaining({ state: 'CANCELLED', sitterName: 'Demo sitter', serviceName: 'Demo care' })]);
    expect(JSON.stringify(result)).not.toContain('never-expose');
  });
  test('14 paid, failed and reconciliation events remain distinct', async () => {
    await insert('payments', receipt());
    await insert('paymentintents', { bookingId, customerId, provider: 'PAYOS', state: 'FAILED', failedAt: at, amountVnd: 100000, currency: 'VND' });
    await insert('payments', receipt({ state: 'RECONCILIATION_REQUIRED', reconcileReason: 'AMOUNT_MISMATCH' }));
    const result = await read(day);
    expect(result.items.map(row => row.state).sort()).toEqual(['FAILED', 'PAID', 'RECONCILIATION_REQUIRED']);
    expect(result.totals).toMatchObject({ receivedVnd: 500000, failedCount: 1, reconciliationCount: 1 });
  });
  test('15 shop-only payment includes tip and method', async () => {
    await insert('groomingappointments', { customerId, code: 'GR-002', payment: { paidAt: at, method: 'VIETQR', amountVnd: 220000, tipVnd: 20000 } });
    expect((await read(day)).items).toEqual([expect.objectContaining({ reference: 'GR-002', tipVnd: 20000, amountVnd: 220000, method: 'VIETQR' })]);
  });
  test('verified counter cash fallback receipt is received once even before refund is recorded', async () => {
    const intentId = oid();
    await insert('paymentintents', { _id: intentId, kind: 'COUNTER_BOOKING', counterReceiptId: 'basket-waiting', customerId });
    await insert('payments', receipt({ intentId, bookingId: null, counterReceiptId: 'basket-waiting',
      state: 'RECONCILIATION_REQUIRED', reconcileReason: 'COUNTER_CASH_PENDING', providerTransactionReference: 'verified-bank-ref' }));
    expect(await read(day)).toMatchObject({ totals: { receivedVnd: 500000, reconciliationCount: 1 },
      items: [expect.objectContaining({ state: 'PAID', reconciliation: true })] });
  });
  test('HTTP composition enforces session/role and no-store, returns report envelope for Admin', async () => {
    let authenticated = null;
    const app = express();
    const runtime = dashboardReadRuntimeModule({ connection, clock: () => now,
      config: { auth: { enabled: true, tokenSecret: 'synthetic-report-cursor-secret-32' } },
      sessionService: { authenticate: async () => authenticated } });
    app.use(runtime.mount, runtime.router);
    app.use((error, _req, res, _next) => res.status(error.status ?? 500).json({ code: error.code }));
    const path = '/api/v1/admin/operational-reports?from=2026-12-04&to=2026-12-04';
    await request(app).get(path).expect(401);
    authenticated = actor('STAFF');
    await request(app).get(path).expect(403);
    authenticated = admin;
    const response = await request(app).get(path).expect(200);
    expect(response.headers['cache-control']).toContain('no-store');
    expect(response.body.data).toMatchObject({ counts: { bookings: 1 }, from: day.from, to: day.to });
  });
  test('16 refund uses recorded time, not booking date or payment date', async () => {
    await insert('refunds', refund({ recordedAt: new Date('2026-12-03T16:59:00Z') }));
    await insert('refunds', refund({ reason: 'Demo cancellation' }));
    expect((await read({ ...day, tab: 'refunds' })).items).toEqual([expect.objectContaining({ amountVnd: 50000, reason: 'Demo cancellation' })]);
  });
  test('17 all tab counts and summaries change with period', async () => {
    await insert('visits', visit('COMPLETED')); await insert('payments', receipt()); await insert('refunds', refund());
    for (const tab of ['bookings', 'visits', 'payments', 'refunds']) {
      expect((await read({ ...day, tab })).counts).toEqual({ bookings: 1, visits: 1, payments: 1, refunds: 1 });
      expect((await read({ from: '2026-10-01', to: '2026-10-02', tab })).counts).toEqual({ bookings: 0, visits: 0, payments: 0, refunds: 0 });
    }
  });
  test('18 refresh reads newly recorded data without mutating sources', async () => {
    const first = await read(day);
    await insert('payments', receipt()); await insert('refunds', refund());
    const second = await read(day);
    expect(second.totals.receivedVnd - first.totals.receivedVnd).toBe(500000);
    expect(second.totals.refundsVnd - first.totals.refundsVnd).toBe(50000);
    expect(await connection.db.collection('payments').countDocuments()).toBe(1);
  });
  test('signed cursor binds admin and filters and merges source rows without duplicates', async () => {
    await insert('payments', receipt()); await insert('payments', receipt());
    await insert('paymentintents', { bookingId, provider: 'PAYOS', state: 'FAILED', failedAt: at, amountVnd: 500000, currency: 'VND' });
    const first = await read({ ...day, limit: 1 });
    const second = await read({ ...day, limit: 1, cursor: first.nextCursor });
    const third = await read({ ...day, limit: 1, cursor: second.nextCursor });
    expect(new Set([first, second, third].map(page => page.items[0].id)).size).toBe(3);
    expect(third.nextCursor).toBeNull();
    expect(third.totals.receivedVnd).toBe(first.totals.receivedVnd);
    await expect(read({ ...day, limit: 1, cursor: first.nextCursor, tab: 'refunds' })).rejects.toMatchObject({ status: 422 });
    await expect(read({ ...day, limit: 1, cursor: first.nextCursor }, actor('ADMIN'))).rejects.toMatchObject({ status: 422 });
  });
  test.each(['STAFF', 'SALE_STAFF', 'PET_SITTER', 'CUSTOMER'])('rejects %s at service boundary', async role => {
    await expect(read(day, actor(role))).rejects.toMatchObject({ status: 403 });
  });
  test('invalid dates, query fields and limits rejected', async () => {
    for (const query of [{from:'2026-02-30',to:'2026-03-01'}, {from:'2026-12-04'}, {from:'2026-12-05',to:'2026-12-04'}, {limit:'51'}, {tab:'products'}, {ownerId:'fake'}])
      await expect(read(query)).rejects.toMatchObject({ status: 422 });
  });
  test('invalid money fails closed rather than treating it as zero', async () => {
    await insert('payments', receipt({ receiptMoney: { amountVnd: -10, currency: 'VND' } }));
    await expect(read(day)).rejects.toMatchObject({ status: 503, code: 'INVALID_REPORT_MONEY' });
  });
  test('missing collection is not a genuine empty period', async () => {
    await connection.db.collection('refunds').drop();
    try { await expect(read(day)).rejects.toMatchObject({ status: 503, code: 'REPORT_SOURCE_UNAVAILABLE' }); }
    finally { await connection.db.createCollection('refunds'); }
  });
});
