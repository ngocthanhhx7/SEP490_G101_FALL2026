import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { createAdminDashboardRouter } from '../../src/routes/admin-dashboard.routes.js';
import { createAdminDashboardService } from '../../src/services/dashboards/admin-dashboard.service.js';
import { createMongoOperationalDashboardRepository } from '../../src/services/dashboards/mongo-operational-dashboard.repository.js';

let replica;
let connection;
let api;

const COLLECTIONS = [
  'visits',
  'bookings',
  'groomingappointments',
  'cases',
  'users',
  'payments',
  'paymentintents',
  'refunds',
  'productorders',
  'sitterapplications'
];

const FIXED_NOW = Date.parse('2026-11-24T03:00:00.000Z'); // 2026-11-24 10:00 +07:00
const adminId = new mongoose.Types.ObjectId();
const actor = role => ({
  userId: String(adminId),
  roles: [role],
  state: 'ACTIVE',
  expiresAt: Date.now() + 3600000
});

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'fe20_admin_dashboard_test' }).asPromise();
  for (const name of COLLECTIONS) await connection.db.createCollection(name);
  const repository = createMongoOperationalDashboardRepository({
    connection,
    cursorSecret: 'synthetic-fe20-dashboard-cursor-secret',
    clock: () => FIXED_NOW
  });
  const service = createAdminDashboardService({ repository });
  const sessionPort = {
    authenticate: async req => req.get('x-test-role') ? actor(req.get('x-test-role')) : null
  };
  api = express();
  api.use('/api/v1', createAdminDashboardRouter({ service, sessionPort }));
  api.use((error, _req, res, _next) => res.status(error.status ?? 500).json({ error: { code: error.code } }));
}, 180000);

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
});

beforeEach(async () => {
  for (const name of COLLECTIONS) await connection.db.collection(name).deleteMany({});
});

const getDashboard = (query = {}) => request(api).get('/api/v1/dashboards/admin').query(query).set('x-test-role', 'ADMIN');

describe('FE-20 UC-54 - View Admin Dashboard', () => {
  test('numbered visit pages expose total and allow first/last navigation without changing scoped metrics', async () => {
    const times = ['01:00', '02:00', '03:00', '04:00', '05:00'];
    await connection.db.collection('visits').insertMany(times.map(time => ({
      state: 'ASSIGNED', startAt: new Date(`2026-11-24T${time}:00.000Z`)
    })));
    const first = (await getDashboard({ page: 1, limit: 2 }).expect(200)).body.data;
    const second = (await getDashboard({ page: 2, limit: 2 }).expect(200)).body.data;
    const last = (await getDashboard({ page: 3, limit: 2 }).expect(200)).body.data;
    expect(first).toMatchObject({ page: 1, total: 5 });
    expect([first.items.length, second.items.length, last.items.length]).toEqual([2, 2, 1]);
    expect(new Set([...first.items, ...second.items, ...last.items].map(row => row.id)).size).toBe(5);
    expect(second.page).toBe(2);
    expect(last.page).toBe(3);
    expect(last.total).toBe(5);
    const empty = (await getDashboard({ page: 4, limit: 2 }).expect(200)).body.data;
    expect(empty).toMatchObject({ page: 4, total: 5, items: [] });
    await getDashboard({ page: 0 }).expect(422);
    await getDashboard({ page: -1 }).expect(422);
    await getDashboard({ page: 10000 }).expect(422);
    await getDashboard({ page: 2, cursor: 'abc' }).expect(422);
  });

  test('IT-FE20-UC54-01 requires an Admin session and returns dashboard overview', async () => {
    await request(api).get('/api/v1/dashboards/admin').expect(401);
    await request(api).get('/api/v1/dashboards/admin').set('x-test-role', 'CUSTOMER').expect(403);
    await request(api).get('/api/v1/dashboards/admin').set('x-test-role', 'STAFF').expect(403);
    const response = await getDashboard().expect(200);

    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.body.data).toMatchObject({
      kind: 'admin-dashboard',
      overview: {
        visitsToday: 0,
        shopAppointmentsToday: 0,
        unassignedVisits: 0,
        openIncidents: 0,
        openComplaints: 0,
        openIncidentsOver3Days: 0,
        openComplaintsOver3Days: 0,
        serviceRevenueMonthVnd: 0,
        productSalesMonthVnd: 0,
        productSalesMonthUnits: 0
      },
      openOverThreeDays: []
    });
  });

  test('IT-FE20-UC54-02 counts today visits across booking and visit states', async () => {
    await connection.db.collection('visits').insertMany([
      { state: 'SCHEDULED', sitterId: null, startAt: new Date('2026-11-23T17:00:00.000Z') }, // 00:00 +07:00 today
      { state: 'ASSIGNED', sitterId: new mongoose.Types.ObjectId(), startAt: new Date('2026-11-24T02:00:00.000Z') },
      { state: 'IN_PROGRESS', sitterId: new mongoose.Types.ObjectId(), startAt: new Date('2026-11-24T04:00:00.000Z') },
      { state: 'COMPLETED', sitterId: new mongoose.Types.ObjectId(), startAt: new Date('2026-11-24T16:59:59.000Z') }, // 23:59:59 +07:00 today
      { state: 'SUPERSEDED', sitterId: null, startAt: new Date('2026-11-24T03:00:00.000Z') }, // excluded
      { state: 'ASSIGNED', sitterId: new mongoose.Types.ObjectId(), startAt: new Date('2026-11-23T16:59:59.000Z') }, // yesterday
      { state: 'SCHEDULED', sitterId: null, startAt: new Date('2026-11-24T17:00:00.000Z') } // tomorrow
    ]);
    const data = (await getDashboard().expect(200)).body.data;
    expect(data.overview.visitsToday).toBe(4);
  });

  test('IT-FE20-UC54-03 counts today shop grooming appointments', async () => {
    await connection.db.collection('groomingappointments').insertMany([
      { code: 'SPA-01', status: 'BOOKED', slot: { startAt: new Date('2026-11-24T01:00:00.000Z') } },
      { code: 'SPA-02', status: 'IN_PROGRESS', slot: { startAt: new Date('2026-11-24T06:00:00.000Z') } },
      { code: 'SPA-03', status: 'BOOKED', counterProfileHidden: true, slot: { startAt: new Date('2026-11-24T05:00:00.000Z') } },
      { code: 'SPA-04', status: 'BOOKED', slot: { startAt: new Date('2026-11-25T01:00:00.000Z') } }
    ]);
    const data = (await getDashboard().expect(200)).body.data;
    expect(data.overview.shopAppointmentsToday).toBe(2);
  });

  test('IT-FE20-UC54-04 counts visits without an assigned Pet Sitter', async () => {
    await connection.db.collection('visits').insertMany([
      { state: 'SCHEDULED', sitterId: null, startAt: new Date('2026-11-24T04:00:00.000Z') },
      { state: 'SCHEDULED', startAt: new Date('2026-11-26T04:00:00.000Z') },
      { state: 'ASSIGNED', sitterId: new mongoose.Types.ObjectId(), startAt: new Date('2026-11-24T05:00:00.000Z') },
      { state: 'CANCELLED', sitterId: null, startAt: new Date('2026-11-24T06:00:00.000Z') }
    ]);
    const data = (await getDashboard().expect(200)).body.data;
    expect(data.overview.unassignedVisits).toBe(2);
  });

  test('IT-FE20-UC54-05 counts open Incidents (3 OPEN + 4 UNDER_REVIEW = 7) and IT-FE20-UC54-06 counts open Complaints', async () => {
    await connection.db.collection('cases').insertMany([
      { kind: 'INCIDENT', state: 'OPEN', createdAt: new Date('2026-11-24T01:00:00.000Z') },
      { kind: 'INCIDENT', state: 'OPEN', createdAt: new Date('2026-11-23T12:00:00.000Z') },
      { kind: 'INCIDENT', state: 'OPEN', createdAt: new Date('2026-11-23T08:00:00.000Z') },
      { kind: 'INCIDENT', state: 'UNDER_REVIEW', createdAt: new Date('2026-11-23T01:00:00.000Z') },
      { kind: 'INCIDENT', state: 'UNDER_REVIEW', createdAt: new Date('2026-11-22T20:00:00.000Z') },
      { kind: 'INCIDENT', state: 'UNDER_REVIEW', createdAt: new Date('2026-11-22T15:00:00.000Z') },
      { kind: 'INCIDENT', state: 'UNDER_REVIEW', createdAt: new Date('2026-11-22T10:00:00.000Z') },
      { kind: 'INCIDENT', state: 'RESOLVED', createdAt: new Date('2026-11-22T01:00:00.000Z') },
      { kind: 'INCIDENT', state: 'CLOSED', createdAt: new Date('2026-11-21T01:00:00.000Z') },
      { kind: 'COMPLAINT', state: 'OPEN', createdAt: new Date('2026-11-24T01:00:00.000Z') },
      { kind: 'COMPLAINT', state: 'ESCALATED', createdAt: new Date('2026-11-22T01:00:00.000Z') },
      { kind: 'COMPLAINT', state: 'UNDER_REVIEW', createdAt: new Date('2026-11-22T02:00:00.000Z') },
      { kind: 'COMPLAINT', state: 'RESOLVED', createdAt: new Date('2026-11-22T01:00:00.000Z') },
      { kind: 'COMPLAINT', state: 'CLOSED', createdAt: new Date('2026-11-22T01:00:00.000Z') }
    ]);
    const data = (await getDashboard().expect(200)).body.data;
    expect(data.overview.openIncidents).toBe(7);
    expect(data.overview.openComplaints).toBe(3);
  });

  test('IT-FE20-UC54-07 lists Incidents and Complaints open for more than three days with display booking/order codes', async () => {
    const customerId = new mongoose.Types.ObjectId();
    const bookingWithCodeId = new mongoose.Types.ObjectId();
    const bookingWithoutCodeId = new mongoose.Types.ObjectId();
    const visitOnlyBookingId = new mongoose.Types.ObjectId();
    const visitId = new mongoose.Types.ObjectId();
    const orderId = new mongoose.Types.ObjectId();
    const expectedDerivedBookingCode = `#${String(bookingWithoutCodeId).slice(-8).toUpperCase()}`;
    const expectedVisitBookingCode = `#${String(visitOnlyBookingId).slice(-8).toUpperCase()}`;

    await connection.db.collection('users').insertOne({ _id: customerId, displayName: 'Nguyễn Minh Anh' });
    await connection.db.collection('bookings').insertMany([
      { _id: bookingWithCodeId, customerId, bookingCode: 'PWC-OLD-01' },
      { _id: bookingWithoutCodeId, customerId },
      { _id: visitOnlyBookingId, customerId }
    ]);
    await connection.db.collection('visits').insertOne({
      _id: visitId,
      bookingId: visitOnlyBookingId,
      customerId,
      state: 'ASSIGNED',
      startAt: new Date('2026-11-18T03:00:00.000Z')
    });
    await connection.db.collection('productorders').insertOne({ _id: orderId, customerId, orderCode: 'DH-OLD-02' });

    const oldIncidentViaVisitId = new mongoose.Types.ObjectId();
    const oldIncidentExplicitId = new mongoose.Types.ObjectId();
    const oldComplaintDerivedId = new mongoose.Types.ObjectId();
    const oldComplaintOrderId = new mongoose.Types.ObjectId();
    const oldUnlinkedIncidentId = new mongoose.Types.ObjectId();
    await connection.db.collection('cases').insertMany([
      {
        _id: oldIncidentViaVisitId, kind: 'INCIDENT', code: 'SC-VISIT01', state: 'UNDER_REVIEW',
        visitId, createdAt: new Date('2026-11-18T02:00:00.000Z'),
        description: 'Private incident text should not leak'
      },
      {
        _id: oldIncidentExplicitId, kind: 'INCIDENT', code: 'SC-OLD01', state: 'OPEN',
        customerId, bookingId: bookingWithCodeId, createdAt: new Date('2026-11-19T02:00:00.000Z'),
        description: 'Private incident text should not leak'
      },
      {
        _id: oldComplaintDerivedId, kind: 'COMPLAINT', code: 'KN-DER01', state: 'ESCALATED',
        customerId, bookingId: bookingWithoutCodeId, openedAt: new Date('2026-11-19T12:00:00.000Z')
      },
      {
        _id: oldComplaintOrderId, kind: 'COMPLAINT', code: 'KN-OLD02', state: 'OPEN',
        customerId, orderId, openedAt: new Date('2026-11-20T01:00:00.000Z'),
        description: 'Private complaint text should not leak'
      },
      {
        _id: oldUnlinkedIncidentId, kind: 'INCIDENT', code: 'SC-NOLINK', state: 'OPEN',
        customerId, createdAt: new Date('2026-11-20T02:00:00.000Z')
      },
      // Exactly 2 days old -> must not appear
      {
        kind: 'COMPLAINT', code: 'KN-NEW03', state: 'OPEN',
        customerId, bookingId: bookingWithCodeId, createdAt: new Date('2026-11-22T03:00:00.000Z')
      },
      // Older than 3 days but already resolved -> must not appear
      {
        kind: 'INCIDENT', code: 'SC-DONE04', state: 'RESOLVED',
        customerId, bookingId: bookingWithCodeId, createdAt: new Date('2026-11-18T01:00:00.000Z')
      }
    ]);

    const data = (await getDashboard().expect(200)).body.data;
    expect(data.overview.openIncidentsOver3Days).toBe(3);
    expect(data.overview.openComplaintsOver3Days).toBe(2);
    expect(data.openOverThreeDays).toEqual([
      expect.objectContaining({
        id: String(oldIncidentViaVisitId),
        kind: 'INCIDENT',
        code: 'SC-VISIT01',
        customerName: 'Nguyễn Minh Anh',
        bookingId: String(visitOnlyBookingId),
        referenceCode: expectedVisitBookingCode,
        openDays: 6
      }),
      expect.objectContaining({
        id: String(oldIncidentExplicitId),
        kind: 'INCIDENT',
        code: 'SC-OLD01',
        customerName: 'Nguyễn Minh Anh',
        bookingId: String(bookingWithCodeId),
        referenceCode: 'PWC-OLD-01',
        openDays: 5
      }),
      expect.objectContaining({
        id: String(oldComplaintDerivedId),
        kind: 'COMPLAINT',
        code: 'KN-DER01',
        customerName: 'Nguyễn Minh Anh',
        bookingId: String(bookingWithoutCodeId),
        referenceCode: expectedDerivedBookingCode,
        openDays: 4
      }),
      expect.objectContaining({
        id: String(oldComplaintOrderId),
        kind: 'COMPLAINT',
        code: 'KN-OLD02',
        customerName: 'Nguyễn Minh Anh',
        orderId: String(orderId),
        referenceCode: 'DH-OLD-02',
        openDays: 4
      }),
      expect.objectContaining({
        id: String(oldUnlinkedIncidentId),
        kind: 'INCIDENT',
        code: 'SC-NOLINK',
        customerName: 'Nguyễn Minh Anh',
        bookingId: null,
        orderId: null,
        referenceCode: null,
        openDays: 4
      })
    ]);
    expect(expectedVisitBookingCode).toMatch(/^#[0-9A-F]{8}$/);
    expect(expectedDerivedBookingCode).toMatch(/^#[0-9A-F]{8}$/);
    expect(JSON.stringify(data)).not.toContain('should not leak');
  });

  test('IT-FE20-UC54-08 calculates monthly service revenue after recorded refunds', async () => {
    const bookingId = new mongoose.Types.ObjectId();
    const prevMonthBookingId = new mongoose.Types.ObjectId();
    await connection.db.collection('payments').insertMany([
      {
        bookingId, orderId: null, productOrderId: null, state: 'VERIFIED',
        provider: 'PAYOS', receivedAt: new Date('2026-11-05T03:00:00.000Z'),
        receiptMoney: { currency: 'VND', amountVnd: 500000 }
      },
      {
        bookingId: prevMonthBookingId, orderId: null, productOrderId: null, state: 'VERIFIED',
        provider: 'PAYOS', receivedAt: new Date('2026-10-31T10:00:00.000Z'), // last month -> excluded
        receiptMoney: { currency: 'VND', amountVnd: 900000 }
      }
    ]);
    await connection.db.collection('groomingappointments').insertOne({
      code: 'SPA-REV-01', status: 'HANDED_BACK_PAID',
      slot: { startAt: new Date('2026-11-10T02:00:00.000Z') },
      shopPayments: [{ amountVnd: 200000, tipVnd: 0, method: 'CASH', paidAt: new Date('2026-11-10T04:00:00.000Z') }]
    });
    await connection.db.collection('refunds').insertMany([
      {
        bookingId, orderId: null, productOrderId: null, state: 'RECORDED',
        currency: 'VND', amountVnd: 150000, recordedAt: new Date('2026-11-12T04:00:00.000Z')
      },
      {
        bookingId: prevMonthBookingId, orderId: null, productOrderId: null, state: 'PAID',
        currency: 'VND', amountVnd: 100000, recordedAt: new Date('2026-10-31T12:00:00.000Z') // last month -> excluded
      }
    ]);

    const data = (await getDashboard().expect(200)).body.data;
    expect(data.overview.serviceRevenueMonthVnd).toBe(550000);
  });

  test('IT-FE20-UC54-09 aggregates product sales from online orders and counter sales', async () => {
    await connection.db.collection('productorders').insertMany([
      // Online delivered this month
      {
        code: 'DH-001', channel: 'ONLINE', status: 'DELIVERED', paid: true,
        total: 320000, deliveredAt: new Date('2026-11-10T04:00:00.000Z'),
        lines: [{ quantity: 2 }, { quantity: 1 }]
      },
      // Counter completed this month
      {
        code: 'DH-002', channel: 'COUNTER', status: 'COMPLETED', paid: true,
        total: 180000, completedAt: new Date('2026-11-15T05:00:00.000Z'),
        lines: [{ quantity: 4 }]
      },
      // Cancelled order -> excluded
      {
        code: 'DH-003', channel: 'ONLINE', status: 'CANCELLED', paid: true,
        total: 999000, createdAt: new Date('2026-11-16T05:00:00.000Z'),
        lines: [{ quantity: 9 }]
      },
      // Unpaid placed order -> excluded
      {
        code: 'DH-004', channel: 'ONLINE', status: 'PLACED', paid: false,
        total: 400000, createdAt: new Date('2026-11-18T05:00:00.000Z'),
        lines: [{ quantity: 2 }]
      },
      // Last month -> excluded
      {
        code: 'DH-005', channel: 'COUNTER', status: 'COMPLETED', paid: true,
        total: 500000, completedAt: new Date('2026-10-20T05:00:00.000Z'),
        lines: [{ quantity: 5 }]
      }
    ]);

    const data = (await getDashboard().expect(200)).body.data;
    expect(data.overview.productSalesMonthVnd).toBe(500000);
    expect(data.overview.productSalesMonthUnits).toBe(7);
  });

  test('IT-FE20-UC54-11 returns zeros for an empty database', async () => {
    const data = (await getDashboard().expect(200)).body.data;
    expect(data.overview).toEqual({
      visitsToday: 0,
      shopAppointmentsToday: 0,
      unassignedVisits: 0,
      openIncidents: 0,
      openComplaints: 0,
      openIncidentsOver3Days: 0,
      openComplaintsOver3Days: 0,
      serviceRevenueMonthVnd: 0,
      productSalesMonthVnd: 0,
      productSalesMonthUnits: 0
    });
    expect(data.openOverThreeDays).toEqual([]);
  });

  test('IT-FE20-UC54-12 reflects Incident and Complaint state changes when dashboard is reloaded', async () => {
    const incidentId = new mongoose.Types.ObjectId();
    const complaintId = new mongoose.Types.ObjectId();
    await connection.db.collection('cases').insertMany([
      { _id: incidentId, kind: 'INCIDENT', code: 'SC-REF1', state: 'OPEN', createdAt: new Date('2026-11-19T01:00:00.000Z') },
      { _id: complaintId, kind: 'COMPLAINT', code: 'KN-REF2', state: 'OPEN', createdAt: new Date('2026-11-19T02:00:00.000Z') }
    ]);

    const before = (await getDashboard().expect(200)).body.data;
    expect(before.overview.openIncidents).toBe(1);
    expect(before.overview.openComplaints).toBe(1);
    expect(before.openOverThreeDays).toHaveLength(2);

    await connection.db.collection('cases').updateOne({ _id: incidentId }, { $set: { state: 'RESOLVED' } });
    await connection.db.collection('cases').updateOne({ _id: complaintId }, { $set: { state: 'RESOLVED' } });

    const after = (await getDashboard().expect(200)).body.data;
    expect(after.overview.openIncidents).toBe(0);
    expect(after.overview.openComplaints).toBe(0);
    expect(after.overview.openIncidentsOver3Days).toBe(0);
    expect(after.overview.openComplaintsOver3Days).toBe(0);
    expect(after.openOverThreeDays).toEqual([]);
  });
});
