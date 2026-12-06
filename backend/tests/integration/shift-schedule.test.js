import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { sitterManagementModule } from '../../src/routes/sitter-management.routes.js';

let replica;
let connection;
let app;

const COLLECTIONS = [
  'users',
  'sitterstatuses',
  'employmentcontracts',
  'employeeavailabilities',
  'employeeavailabilityrevisions',
  'employeedayoffrequests',
  'aisitterprofiles'
];

// 2026-11-25 is Wednesday in Asia/Ho_Chi_Minh -> week is Mon 2026-11-23 .. Sun 2026-11-29
const FIXED_NOW = Date.parse('2026-11-25T03:00:00.000Z');
const config = {
  auth: {
    tokenSecret: 'synthetic-shift-schedule-token-secret-32b',
    contactLookupSecret: 'synthetic-shift-schedule-lookup-secret-32',
    contactEncryptionKey: 'synthetic-shift-schedule-key-32b'
  }
};

const actor = role => ({
  userId: String(new mongoose.Types.ObjectId()),
  roles: [role],
  state: 'ACTIVE',
  expiresAt: Date.now() + 3600000
});

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'shift_schedule_test' }).asPromise();
  for (const name of COLLECTIONS) await connection.db.createCollection(name);
  const sessionService = {
    authenticate: async req => req.get('x-test-role') ? actor(req.get('x-test-role')) : null,
    verifyCsrf: async () => true
  };
  const mod = sitterManagementModule({ connection, sessionService, config, clock: () => FIXED_NOW });
  app = express();
  app.use(mod.mount, mod.router);
  app.use((error, _req, res, _next) => res.status(error.status ?? 500).json({ error: { code: error.code } }));
}, 180000);

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
});

beforeEach(async () => {
  for (const name of COLLECTIONS) await connection.db.collection(name).deleteMany({});
});

describe('UC-80 Shift Schedule (IT-N25, IT-SHS-01)', () => {
  test('requires Staff or Admin role and rejects Customer or Pet Sitter', async () => {
    await request(app).get('/api/v1/sitter-management/shift-schedule').expect(401);
    await request(app).get('/api/v1/sitter-management/shift-schedule').set('x-test-role', 'CUSTOMER').expect(403);
    await request(app).get('/api/v1/sitter-management/shift-schedule').set('x-test-role', 'PET_SITTER').expect(403);
    await request(app).get('/api/v1/sitter-management/shift-schedule').set('x-test-role', 'STAFF').expect(200);
    await request(app).get('/api/v1/sitter-management/shift-schedule').set('x-test-role', 'ADMIN').expect(200);
  });

  test('IT-SHS-01 returns active sitters with Mon-Sun hours, work locations, approved days off, and place filter', async () => {
    const homeSitterId = new mongoose.Types.ObjectId();
    const shopSitterId = new mongoose.Types.ObjectId();
    const suspendedSitterId = new mongoose.Types.ObjectId();

    await connection.db.collection('users').insertMany([
      { _id: homeSitterId, displayName: 'Nguyễn An', roles: ['PET_SITTER'], state: 'ACTIVE' },
      { _id: shopSitterId, displayName: 'Trần Bình', roles: ['PET_SITTER'], state: 'ACTIVE' },
      { _id: suspendedSitterId, displayName: 'Lê Tạm Ngưng', roles: ['PET_SITTER'], state: 'ACTIVE' }
    ]);
    await connection.db.collection('sitterstatuses').insertMany([
      { userId: homeSitterId, status: 'ACTIVE' },
      { userId: shopSitterId, status: 'ACTIVE' },
      { userId: suspendedSitterId, status: 'SUSPENDED' }
    ]);
    await connection.db.collection('employmentcontracts').insertMany([
      {
        employeeId: homeSitterId, employeeCode: 'NV-001', employmentType: 'PART_TIME',
        effectiveAt: new Date('2026-10-01T00:00:00.000Z'), signedAt: new Date('2026-09-25T00:00:00.000Z'),
        verifiedBy: new mongoose.Types.ObjectId(), supersededAt: null, version: 1
      },
      {
        employeeId: shopSitterId, employeeCode: 'NV-002', employmentType: 'FULL_TIME',
        effectiveAt: new Date('2026-10-01T00:00:00.000Z'), signedAt: new Date('2026-09-25T00:00:00.000Z'),
        verifiedBy: new mongoose.Types.ObjectId(), supersededAt: null, version: 1
      }
    ]);
    await connection.db.collection('employeeavailabilityrevisions').insertMany([
      {
        sitterId: String(homeSitterId), effectiveFrom: '2026-11-01', version: 1,
        workingWindows: [
          { weekday: 1, startLocalTime: '08:00', endLocalTime: '12:00' },
          { weekday: 3, startLocalTime: '14:00', endLocalTime: '18:00' }
        ]
      },
      {
        sitterId: String(shopSitterId), effectiveFrom: '2026-11-01', version: 1,
        workingWindows: [
          { weekday: 2, startLocalTime: '09:00', endLocalTime: '17:00', workLocation: 'SHOP' },
          { weekday: 5, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'HOME' }
        ]
      }
    ]);
    await connection.db.collection('employeedayoffrequests').insertMany([
      {
        sitterId: String(homeSitterId), state: 'APPROVED',
        startDate: '2026-11-25', endDate: '2026-11-25'
      },
      {
        sitterId: String(shopSitterId), state: 'PENDING',
        startDate: '2026-11-24', endDate: '2026-11-24'
      }
    ]);

    const all = (await request(app).get('/api/v1/sitter-management/shift-schedule').set('x-test-role', 'STAFF').expect(200)).body.data;
    expect(all.weekStart).toBe('2026-11-23');
    expect(all.weekEnd).toBe('2026-11-29');
    expect(all.days).toHaveLength(7);
    expect(all.days[0]).toEqual({ weekday: 1, label: 'Thứ Hai', date: '2026-11-23' });
    expect(all.days[6]).toEqual({ weekday: 7, label: 'Chủ Nhật', date: '2026-11-29' });
    expect(all.items).toEqual([
      {
        id: String(homeSitterId),
        code: 'NV-001',
        displayName: 'Nguyễn An',
        employmentType: 'PART_TIME',
        workingWindows: [
          { weekday: 1, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'HOME' },
          { weekday: 3, startLocalTime: '14:00', endLocalTime: '18:00', workLocation: 'HOME' }
        ],
        approvedDaysOff: ['2026-11-25']
      },
      {
        id: String(shopSitterId),
        code: 'NV-002',
        displayName: 'Trần Bình',
        employmentType: 'FULL_TIME',
        workingWindows: [
          { weekday: 2, startLocalTime: '09:00', endLocalTime: '17:00', workLocation: 'SHOP' },
          { weekday: 5, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'HOME' }
        ],
        approvedDaysOff: []
      }
    ]);

    const shopOnly = (await request(app)
      .get('/api/v1/sitter-management/shift-schedule')
      .query({ workLocation: 'SHOP' })
      .set('x-test-role', 'ADMIN')
      .expect(200)).body.data;
    expect(shopOnly.items).toHaveLength(1);
    expect(shopOnly.items[0]).toMatchObject({
      id: String(shopSitterId),
      workingWindows: [{ weekday: 2, startLocalTime: '09:00', endLocalTime: '17:00', workLocation: 'SHOP' }]
    });

    await request(app)
      .get('/api/v1/sitter-management/shift-schedule')
      .query({ workLocation: 'INVALID' })
      .set('x-test-role', 'STAFF')
      .expect(422);
  });
});
