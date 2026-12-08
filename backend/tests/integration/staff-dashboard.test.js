import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { createStaffDashboardRouter } from '../../src/routes/staff-dashboard.routes.js';
import { createStaffDashboardService } from '../../src/services/dashboards/staff-dashboard.service.js';
import { createMongoOperationalDashboardRepository } from '../../src/services/dashboards/mongo-operational-dashboard.repository.js';

let replica;
let connection;
let api;

const COLLECTIONS = [
  'visits',
  'bookings',
  'employeevisitoffers',
  'bookingchangerequests',
  'groomingappointments',
  'cases',
  'users',
  'productorders'
];

const FIXED_NOW = Date.parse('2026-11-24T03:00:00.000Z'); // 2026-11-24 10:00 +07:00
const staffId = new mongoose.Types.ObjectId();
const actor = role => ({
  userId: String(staffId),
  roles: [role],
  state: 'ACTIVE',
  expiresAt: Date.now() + 3600000
});

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'staff_dashboard_r3_test' }).asPromise();
  for (const name of COLLECTIONS) await connection.db.createCollection(name);
  const repository = createMongoOperationalDashboardRepository({
    connection,
    cursorSecret: 'synthetic-staff-dashboard-cursor-secret',
    clock: () => FIXED_NOW
  });
  const service = createStaffDashboardService({ repository });
  const sessionPort = {
    authenticate: async req => req.get('x-test-role') ? actor(req.get('x-test-role')) : null
  };
  api = express();
  api.use('/api/v1', createStaffDashboardRouter({ service, sessionPort }));
  api.use((error, _req, res, _next) => res.status(error.status ?? 500).json({ error: { code: error.code } }));
}, 180000);

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
});

beforeEach(async () => {
  for (const name of COLLECTIONS) await connection.db.collection(name).deleteMany({});
});

const getStaffDashboard = (role = 'STAFF') => request(api).get('/api/v1/dashboards/staff').set('x-test-role', role);

describe('UC-81 Staff Dashboard (IT-AAJ-08, IT-SDB-01..03)', () => {
  test('IT-SDB-01 returns today visits, shop appointments, needs action, late visits, open incidents and open complaints', async () => {
    const customerId = new mongoose.Types.ObjectId();
    const sitterId = new mongoose.Types.ObjectId();
    const bookingId = new mongoose.Types.ObjectId();
    await connection.db.collection('users').insertOne({ _id: customerId, displayName: 'Trần Thu Hà' });
    await connection.db.collection('bookings').insertOne({
      _id: bookingId, customerId, bookingCode: 'PWC-STF-01',
      state: 'DISPATCH_PENDING', carePlanState: 'APPROVED', paymentMode: 'PREPAY', paymentState: 'PAID'
    });

    await connection.db.collection('visits').insertMany([
      // Today, scheduled without sitter within 24h -> visitsToday + needsAction
      {
        bookingId, customerId, sitterId: null, state: 'SCHEDULED',
        startAt: new Date('2026-11-24T05:00:00.000Z'), endAt: new Date('2026-11-24T06:00:00.000Z')
      },
      // Today, assigned, 20 min past start without check-in -> visitsToday + lateVisits (JOB-07 > 15m)
      {
        bookingId, customerId, sitterId, state: 'ASSIGNED', checkInAt: null,
        startAt: new Date('2026-11-24T02:40:00.000Z'), endAt: new Date('2026-11-24T04:00:00.000Z')
      },
      // Today, assigned, 35 min past start without check-in -> visitsToday + lateVisits + needsAction (NOT_CHECKED_IN_30M)
      {
        bookingId, customerId, sitterId, state: 'ASSIGNED', checkInAt: null,
        startAt: new Date('2026-11-24T02:25:00.000Z'), endAt: new Date('2026-11-24T04:00:00.000Z')
      },
      // Today, assigned, only 10 min past start -> visitsToday, NOT lateVisits
      {
        bookingId, customerId, sitterId, state: 'ASSIGNED', checkInAt: null,
        startAt: new Date('2026-11-24T02:50:00.000Z'), endAt: new Date('2026-11-24T04:00:00.000Z')
      },
      // Today, already checked in -> visitsToday, NOT lateVisits
      {
        bookingId, customerId, sitterId, state: 'IN_PROGRESS', checkInAt: new Date('2026-11-24T02:05:00.000Z'),
        startAt: new Date('2026-11-24T02:00:00.000Z'), endAt: new Date('2026-11-24T04:00:00.000Z')
      }
    ]);

    await connection.db.collection('groomingappointments').insertMany([
      { code: 'SPA-T1', status: 'BOOKED', slot: { startAt: new Date('2026-11-24T02:00:00.000Z') } },
      { code: 'SPA-T2', status: 'CHECKED_IN', slot: { startAt: new Date('2026-11-24T08:00:00.000Z') } }
    ]);

    await connection.db.collection('cases').insertMany([
      { kind: 'INCIDENT', code: 'SC-101', state: 'OPEN', customerId, bookingId, createdAt: new Date('2026-11-24T01:00:00.000Z') },
      { kind: 'COMPLAINT', code: 'KN-102', state: 'OPEN', customerId, bookingId, createdAt: new Date('2026-11-24T02:00:00.000Z') }
    ]);

    const res = await getStaffDashboard().expect(200);
    expect(res.body.data.overview).toEqual({
      visitsToday: 5,
      shopAppointmentsToday: 2,
      needsAction: 2,
      lateVisits: 2,
      openIncidents: 1,
      openComplaints: 1,
      openIncidentsOver3Days: 0,
      openComplaintsOver3Days: 0
    });
  });

  test('IT-SDB-03 lists cases open more than 3 days separately and removes them once resolved on reload', async () => {
    const customerId = new mongoose.Types.ObjectId();
    const bookingId = new mongoose.Types.ObjectId();
    const oldIncidentId = new mongoose.Types.ObjectId();
    const oldComplaintId = new mongoose.Types.ObjectId();
    await connection.db.collection('users').insertOne({ _id: customerId, displayName: 'Lê Quốc Bảo' });
    await connection.db.collection('bookings').insertOne({ _id: bookingId, customerId, bookingCode: 'PWC-SDB-03' });
    await connection.db.collection('cases').insertMany([
      {
        _id: oldIncidentId, kind: 'INCIDENT', code: 'SC-SDB03', state: 'OPEN',
        customerId, bookingId, createdAt: new Date('2026-11-20T00:00:00.000Z')
      },
      {
        _id: oldComplaintId, kind: 'COMPLAINT', code: 'KN-SDB03', state: 'ESCALATED',
        customerId, bookingId, openedAt: new Date('2026-11-18T00:00:00.000Z')
      },
      {
        kind: 'COMPLAINT', code: 'KN-FRESH', state: 'OPEN',
        customerId, bookingId, createdAt: new Date('2026-11-23T00:00:00.000Z')
      }
    ]);

    const first = (await getStaffDashboard().expect(200)).body.data;
    expect(first.overview.openIncidentsOver3Days).toBe(1);
    expect(first.overview.openComplaintsOver3Days).toBe(1);
    expect(first.openOverThreeDays).toEqual([
      expect.objectContaining({
        id: String(oldComplaintId),
        kind: 'COMPLAINT',
        code: 'KN-SDB03',
        customerName: 'Lê Quốc Bảo',
        bookingId: String(bookingId),
        referenceCode: 'PWC-SDB-03',
        openDays: 6
      }),
      expect.objectContaining({
        id: String(oldIncidentId),
        kind: 'INCIDENT',
        code: 'SC-SDB03',
        customerName: 'Lê Quốc Bảo',
        bookingId: String(bookingId),
        referenceCode: 'PWC-SDB-03',
        openDays: 4
      })
    ]);

    await connection.db.collection('cases').updateOne({ _id: oldIncidentId }, { $set: { state: 'CLOSED' } });
    const second = (await getStaffDashboard().expect(200)).body.data;
    expect(second.overview.openIncidents).toBe(0);
    expect(second.overview.openIncidentsOver3Days).toBe(0);
    expect(second.openOverThreeDays.map(row => row.id)).toEqual([String(oldComplaintId)]);
  });

  test('resolves derived display booking code via visit or booking without bookingCode and returns null when unlinked', async () => {
    const customerId = new mongoose.Types.ObjectId();
    const visitBookingId = new mongoose.Types.ObjectId();
    const directBookingId = new mongoose.Types.ObjectId();
    const visitId = new mongoose.Types.ObjectId();
    const orderId = new mongoose.Types.ObjectId();

    await connection.db.collection('users').insertOne({ _id: customerId, displayName: 'Phạm Lan Anh' });
    await connection.db.collection('bookings').insertMany([
      { _id: visitBookingId, customerId },
      { _id: directBookingId, customerId }
    ]);
    await connection.db.collection('visits').insertOne({
      _id: visitId,
      bookingId: visitBookingId,
      customerId,
      state: 'COMPLETED',
      startAt: new Date('2026-11-18T02:00:00.000Z')
    });
    await connection.db.collection('productorders').insertOne({ _id: orderId, customerId, orderCode: 'DH-STF-09' });

    await connection.db.collection('cases').insertMany([
      { kind: 'INCIDENT', code: 'SC-VIS-1', state: 'UNDER_REVIEW', visitId, createdAt: new Date('2026-11-18T01:00:00.000Z') },
      { kind: 'COMPLAINT', code: 'KN-BKG-2', state: 'OPEN', customerId, bookingId: directBookingId, createdAt: new Date('2026-11-19T01:00:00.000Z') },
      { kind: 'COMPLAINT', code: 'KN-ORD-3', state: 'OPEN', customerId, orderId, createdAt: new Date('2026-11-19T12:00:00.000Z') },
      { kind: 'INCIDENT', code: 'SC-NON-4', state: 'OPEN', customerId, createdAt: new Date('2026-11-20T01:00:00.000Z') }
    ]);

    const res = await getStaffDashboard().expect(200);
    expect(res.body.data.openOverThreeDays).toEqual([
      expect.objectContaining({
        code: 'SC-VIS-1',
        customerName: 'Phạm Lan Anh',
        bookingId: String(visitBookingId),
        referenceCode: `#${String(visitBookingId).slice(-8).toUpperCase()}`
      }),
      expect.objectContaining({
        code: 'KN-BKG-2',
        customerName: 'Phạm Lan Anh',
        bookingId: String(directBookingId),
        referenceCode: `#${String(directBookingId).slice(-8).toUpperCase()}`
      }),
      expect.objectContaining({
        code: 'KN-ORD-3',
        customerName: 'Phạm Lan Anh',
        orderId: String(orderId),
        referenceCode: 'DH-STF-09'
      }),
      expect.objectContaining({
        code: 'SC-NON-4',
        customerName: 'Phạm Lan Anh',
        bookingId: null,
        orderId: null,
        referenceCode: null
      })
    ]);
  });
});
