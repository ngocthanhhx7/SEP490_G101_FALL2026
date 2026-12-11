import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { createOperationalReportService } from '../../src/services/dashboards/operational-report.service.js';
import { createGroomingHandBack } from '../../src/services/grooming/grooming-hand-back.service.js';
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

// Use the actual UC-60 writer on a ready pet in the isolated report replica.
// Only the prerequisite appointment and counter receipt are synthetic.
async function readyGrooming({ serviceAmount, prepaidAmount = 0, surcharge = 0 } = {}) {
  const staff = actor('STAFF');
  await insert('users', { _id: new mongoose.Types.ObjectId(staff.userId), state: 'ACTIVE', roles: ['STAFF'] });
  const previous = new Date('2026-12-02T01:00:00Z');
  const prepaid = prepaidAmount ? {
    createdChannel: 'COUNTER', prepaid: { amountVnd: prepaidAmount, paidAt: previous, receiptId: 'basket-uc96', method: 'COUNTER_CASH' },
    payment: { amountVnd: prepaidAmount, paidAt: previous, method: 'CASH' }
  } : { createdChannel: 'ONLINE' };
  await insert('groomingappointments', { _id: spaId, customerId, code: 'GR-UC60', status: 'CHECKED_IN', version: 0,
    slot: { startAt: previous }, pricing: { totalVnd: serviceAmount, currency: 'VND' },
    pets: [{ _id: oid(), status: 'READY', finalPriceVnd: serviceAmount, assignedSitterId: sitterId,
      surchargeConsent: surcharge > 0, surchargeVnd: surcharge }], ...prepaid });
  let time = +previous;
  const writer = createGroomingHandBack({ connection, clock: () => time });
  return { async collect(amountVnd, tipVnd, expectedVersion, paidAt) {
    time = +paidAt;
    return writer.recordCashPayment(staff, String(spaId), { amountVnd, tipVnd, cashGivenVnd: amountVnd + tipVnd,
      expectedVersion });
  } };
}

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
  test('UC60 actual writer: multiple payments use their own Vietnam date, not last summary date', async () => {
    const previous = new Date('2026-12-02T01:00:00Z');
    const writer = await readyGrooming({ serviceAmount: 400000 });
    await writer.collect(300000, 0, 0, previous);
    await writer.collect(100000, 0, 1, at);
    const stored = await connection.db.collection('groomingappointments').findOne({ _id: spaId });
    expect(stored.payment).toMatchObject({ amountVnd: 400000, paidAt: at });
    expect(stored.shopPayments).toMatchObject([{ amountVnd: 300000, paidAt: previous }, { amountVnd: 100000, paidAt: at }]);
    expect(await read(day)).toMatchObject({ counts: { payments: 1 }, totals: { receivedVnd: 100000 },
      items: [expect.objectContaining({ reference: 'GR-UC60', at: at.toISOString(), amountVnd: 100000 })] });
    expect(await read({ from: '2026-12-02', to: '2026-12-02' })).toMatchObject({
      counts: { payments: 1 }, totals: { receivedVnd: 300000 }, items: [expect.objectContaining({ at: previous.toISOString(), amountVnd: 300000 })] });
    const period = { from: '2026-12-02', to: '2026-12-04', limit: 1 };
    const first = await read(period);
    const second = await read({ ...period, cursor: first.nextCursor });
    expect(first.totals.receivedVnd).toBe(400000);
    expect(second.totals.receivedVnd).toBe(400000);
    expect([first.items[0].amountVnd, second.items[0].amountVnd]).toEqual([100000, 300000]);
    expect(first.items[0].id).not.toBe(second.items[0].id);
    expect(second.nextCursor).toBeNull();
  });
  test.each([[300000, 50000], [10000, 50000], [0, 50000]])('UC60 actual writer: service %i and tip %i are added exactly once', async (serviceAmount, tipVnd) => {
    const writer = await readyGrooming({ serviceAmount });
    await writer.collect(serviceAmount, tipVnd, 0, at);
    const stored = await connection.db.collection('groomingappointments').findOne({ _id: spaId });
    expect(stored.payment).toMatchObject({ amountVnd: serviceAmount, tipVnd });
    expect(stored.tips).toMatchObject([{ amountVnd: tipVnd }]);
    expect(await read(day)).toMatchObject({ counts: { payments: 1 }, totals: { receivedVnd: serviceAmount + tipVnd, tipVnd },
      items: [expect.objectContaining({ amountVnd: serviceAmount + tipVnd, tipVnd, method: 'CASH' })] });
  });
  test('UC60 actual writer: counter prepaid basket and later additional collection stay disjoint', async () => {
    const previous = new Date('2026-12-02T01:00:00Z');
    const writer = await readyGrooming({ serviceAmount: 200000, prepaidAmount: 200000, surcharge: 50000 });
    await insert('payments', receipt({ bookingId: null, counterReceiptId: 'basket-uc96', groomingAppointmentId: spaId,
      state: 'COUNTER_VERIFIED', provider: 'COUNTER_CASH', counterTotalVnd: 200000,
      receiptMoney: { amountVnd: 200000, currency: 'VND' }, receivedAt: previous, verifiedAt: previous }));
    await writer.collect(50000, 20000, 0, at);
    expect(await read(day)).toMatchObject({ counts: { payments: 1 }, totals: { receivedVnd: 70000, tipVnd: 20000 },
      items: [expect.objectContaining({ reference: 'GR-UC60', amountVnd: 70000 })] });
    expect(await read({ from: '2026-12-02', to: '2026-12-02' })).toMatchObject({ counts: { payments: 1 },
      totals: { receivedVnd: 200000, tipVnd: 0 } });
    expect(await read({ from: '2026-12-02', to: '2026-12-04' })).toMatchObject({ counts: { payments: 2 },
      totals: { receivedVnd: 270000, tipVnd: 20000 } });
  });
  test('IT-FE22-UC60-18: legacy tip recipient and intent metadata do not affect payment report rows', async () => {
    await insert('groomingappointments', { _id: spaId, customerId, code: 'GR-LEGACY-TIP', status: 'HANDED_BACK_PAID',
      shopPayments: [{ paymentId: 'legacy-tip-payment', paidAt: at, method: 'VIETQR', amountVnd: 0, tipVnd: 50000 }],
      tips: [{ tipId: 'legacy-tip', sitterId, amountVnd: 50000, paidAt: at, method: 'VIETQR', paymentId: 'legacy-tip-payment' }] });
    await insert('paymentintents', { groomingAppointmentId: spaId, provider: 'PAYOS', providerReference: 'legacy-uc60',
      state: 'PAID', amountVnd: 50000, billAmountVnd: 0, tipVnd: 50000, tipSitterId: sitterId });
    expect(await read(day)).toMatchObject({ counts: { payments: 1 }, totals: { receivedVnd: 50000, tipVnd: 50000 },
      items: [expect.objectContaining({ reference: 'GR-LEGACY-TIP', amountVnd: 50000, tipVnd: 50000 })] });
  });
  test('itemized VietQR and matching receipt are not double counted; distinct late receipt is retained', async () => {
    await insert('groomingappointments', { _id: spaId, customerId, code: 'GR-QR',
      shopPayments: [{ paymentId: 'vietqr:123', paidAt: at, method: 'VIETQR', amountVnd: 300000,
        tipVnd: 50000, providerTransactionReference: 'synthetic-verified-shop' }],
      tips: [{ amountVnd: 50000 }], payment: { paidAt: at, amountVnd: 300000, tipVnd: 50000 } });
    await insert('payments', receipt({ bookingId: null, groomingAppointmentId: spaId,
      providerTransactionReference: 'synthetic-verified-shop', receiptMoney: { amountVnd: 350000, currency: 'VND' } }));
    await insert('payments', receipt({ bookingId: null, groomingAppointmentId: spaId,
      state: 'RECONCILIATION_REQUIRED', providerTransactionReference: 'synthetic-distinct-late', lateRefundId: 'late-1',
      receiptMoney: { amountVnd: 10000, currency: 'VND' } }));
    const report = await read(day);
    expect(report).toMatchObject({ counts: { payments: 2 }, totals: { receivedVnd: 360000, tipVnd: 50000, reconciliationCount: 1 } });
    expect(report.items).toEqual(expect.arrayContaining([expect.objectContaining({ method: 'VIETQR', amountVnd: 350000, tipVnd: 50000 }),
      expect.objectContaining({ reconciliation: true, amountVnd: 10000 })]));
    expect(JSON.stringify(report)).not.toContain('synthetic-verified-shop');
  });
  test('itemized payments at the same timestamp have stable separate rows across pages', async () => {
    const writer = await readyGrooming({ serviceAmount: 100000 });
    await writer.collect(40000, 1000, 0, at);
    await writer.collect(60000, 2000, 1, at);
    const first = await read({ ...day, limit: 1 });
    const second = await read({ ...day, limit: 1, cursor: first.nextCursor });
    expect(first.counts.payments).toBe(2);
    expect(first.totals).toMatchObject({ receivedVnd: 103000, tipVnd: 3000 });
    expect(new Set([first.items[0].id, second.items[0].id]).size).toBe(2);
    expect(second.nextCursor).toBeNull();
  });
  test.each([{ amountVnd: -1, tipVnd: 0 }, { amountVnd: 100, tipVnd: '50' },
    { amountVnd: Number.MAX_SAFE_INTEGER, tipVnd: 1 }])('invalid itemized receipt fails closed: %j', async fields => {
    await insert('groomingappointments', { customerId, shopPayments: [{ paymentId: 'invalid', paidAt: at, method: 'CASH', ...fields }],
      payment: { amountVnd: 100, paidAt: at } });
    await expect(read(day)).rejects.toMatchObject({ status: 503, code: 'INVALID_REPORT_MONEY' });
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
