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

  test('resolves availability revisions per day for mid-week changes, weekStart 00:00 +07:00 boundary, and no leakage before first revision', async () => {
    const midWeekSitterId = new mongoose.Types.ObjectId();
    const mondayBoundarySitterId = new mongoose.Types.ObjectId();
    const firstMidWeekSitterId = new mongoose.Types.ObjectId();

    await connection.db.collection('users').insertMany([
      { _id: midWeekSitterId, displayName: 'An Đổi Giữa Tuần', roles: ['PET_SITTER'], state: 'ACTIVE' },
      { _id: mondayBoundarySitterId, displayName: 'Bình Đổi Đầu Tuần', roles: ['PET_SITTER'], state: 'ACTIVE' },
      { _id: firstMidWeekSitterId, displayName: 'Chi Mới Đăng Ký', roles: ['PET_SITTER'], state: 'ACTIVE' }
    ]);
    await connection.db.collection('sitterstatuses').insertMany([
      { userId: midWeekSitterId, status: 'ACTIVE' },
      { userId: mondayBoundarySitterId, status: 'ACTIVE' },
      { userId: firstMidWeekSitterId, status: 'ACTIVE' }
    ]);
    await connection.db.collection('employeeavailabilities').insertOne({
      _id: String(firstMidWeekSitterId),
      effectiveFrom: '2026-11-25',
      workingWindows: [
        { weekday: 1, startLocalTime: '09:00', endLocalTime: '12:00', workLocation: 'HOME' },
        { weekday: 3, startLocalTime: '09:00', endLocalTime: '12:00', workLocation: 'HOME' }
      ],
      dayOffDates: []
    });
    await connection.db.collection('employeeavailabilityrevisions').insertMany([
      {
        sitterId: String(midWeekSitterId), effectiveFrom: '2026-11-01', version: 1,
        workingWindows: [
          { weekday: 1, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'HOME' },
          { weekday: 2, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'HOME' },
          { weekday: 4, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'HOME' }
        ]
      },
      {
        sitterId: String(midWeekSitterId), effectiveFrom: '2026-11-25', version: 2,
        workingWindows: [
          { weekday: 1, startLocalTime: '14:00', endLocalTime: '18:00', workLocation: 'HOME' },
          { weekday: 2, startLocalTime: '14:00', endLocalTime: '18:00', workLocation: 'HOME' },
          { weekday: 3, startLocalTime: '09:00', endLocalTime: '17:00', workLocation: 'HOME' },
          { weekday: 5, startLocalTime: '13:00', endLocalTime: '17:00', workLocation: 'HOME' }
        ]
      },
      {
        sitterId: String(midWeekSitterId), effectiveFrom: '2026-12-01', version: 3,
        workingWindows: [
          { weekday: 1, startLocalTime: '07:00', endLocalTime: '11:00', workLocation: 'HOME' },
          { weekday: 2, startLocalTime: '07:00', endLocalTime: '11:00', workLocation: 'HOME' }
        ]
      },
      {
        sitterId: String(mondayBoundarySitterId), effectiveFrom: '2026-11-01', version: 1,
        workingWindows: [{ weekday: 1, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'HOME' }]
      },
      {
        sitterId: String(mondayBoundarySitterId), effectiveFrom: '2026-11-23', version: 2,
        workingWindows: [{ weekday: 1, startLocalTime: '10:00', endLocalTime: '16:00', workLocation: 'HOME' }]
      },
      {
        sitterId: String(mondayBoundarySitterId), effectiveFrom: '2026-11-23', version: 3,
        workingWindows: [{ weekday: 1, startLocalTime: '11:00', endLocalTime: '15:00', workLocation: 'HOME' }]
      },
      {
        sitterId: String(firstMidWeekSitterId), effectiveFrom: '2026-11-25', version: 1,
        workingWindows: [
          { weekday: 1, startLocalTime: '09:00', endLocalTime: '12:00', workLocation: 'HOME' },
          { weekday: 3, startLocalTime: '09:00', endLocalTime: '12:00', workLocation: 'HOME' }
        ]
      }
    ]);

    const currentWeek = (await request(app)
      .get('/api/v1/sitter-management/shift-schedule')
      .set('x-test-role', 'STAFF')
      .expect(200)).body.data;
    const byId = new Map(currentWeek.items.map(item => [item.id, item]));

    // Mon & Tue use rev 1 (08:00-12:00); Wed & Fri use rev 2; Thu is off under rev 2
    expect(byId.get(String(midWeekSitterId)).workingWindows).toEqual([
      { weekday: 1, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'HOME' },
      { weekday: 2, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'HOME' },
      { weekday: 3, startLocalTime: '09:00', endLocalTime: '17:00', workLocation: 'HOME' },
      { weekday: 5, startLocalTime: '13:00', endLocalTime: '17:00', workLocation: 'HOME' }
    ]);
    // Effective at 00:00 +07:00 on weekStart 2026-11-23 picks highest version (v3)
    expect(byId.get(String(mondayBoundarySitterId)).workingWindows).toEqual([
      { weekday: 1, startLocalTime: '11:00', endLocalTime: '15:00', workLocation: 'HOME' }
    ]);
    // Before first-ever revision (2026-11-25), Monday stays off instead of leaking from availability doc
    expect(byId.get(String(firstMidWeekSitterId)).workingWindows).toEqual([
      { weekday: 3, startLocalTime: '09:00', endLocalTime: '12:00', workLocation: 'HOME' }
    ]);

    // Previous week (before 2026-11-23) uses rev 1 throughout
    const prevWeek = (await request(app)
      .get('/api/v1/sitter-management/shift-schedule')
      .query({ weekStart: '2026-11-16' })
      .set('x-test-role', 'STAFF')
      .expect(200)).body.data;
    const prevById = new Map(prevWeek.items.map(item => [item.id, item]));
    expect(prevById.get(String(midWeekSitterId)).workingWindows).toEqual([
      { weekday: 1, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'HOME' },
      { weekday: 2, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'HOME' },
      { weekday: 4, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'HOME' }
    ]);
    expect(prevById.get(String(mondayBoundarySitterId)).workingWindows).toEqual([
      { weekday: 1, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'HOME' }
    ]);
    expect(prevById.get(String(firstMidWeekSitterId)).workingWindows).toEqual([]);

    // Next week (2026-11-30 Mon uses rev 2; 2026-12-01 Tue uses rev 3)
    const nextWeek = (await request(app)
      .get('/api/v1/sitter-management/shift-schedule')
      .query({ weekStart: '2026-11-30' })
      .set('x-test-role', 'STAFF')
      .expect(200)).body.data;
    const nextById = new Map(nextWeek.items.map(item => [item.id, item]));
    expect(nextById.get(String(midWeekSitterId)).workingWindows).toEqual([
      { weekday: 1, startLocalTime: '14:00', endLocalTime: '18:00', workLocation: 'HOME' },
      { weekday: 2, startLocalTime: '07:00', endLocalTime: '11:00', workLocation: 'HOME' }
    ]);
  });

  test('applies workLocation filter after per-day revision resolution when HOME and SHOP revisions change on different dates', async () => {
    const mixedSitterId = new mongoose.Types.ObjectId();
    const futureShopOnlyMondayId = new mongoose.Types.ObjectId();

    await connection.db.collection('users').insertMany([
      { _id: mixedSitterId, displayName: 'Dũng Hai Nơi', roles: ['PET_SITTER'], state: 'ACTIVE' },
      { _id: futureShopOnlyMondayId, displayName: 'Hà Đổi Cửa Hàng', roles: ['PET_SITTER'], state: 'ACTIVE' }
    ]);
    await connection.db.collection('sitterstatuses').insertMany([
      { userId: mixedSitterId, status: 'ACTIVE' },
      { userId: futureShopOnlyMondayId, status: 'ACTIVE' }
    ]);
    await connection.db.collection('employeeavailabilityrevisions').insertMany([
      {
        sitterId: String(mixedSitterId), effectiveFrom: '2026-11-01', version: 1,
        workingWindows: [
          { weekday: 1, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'HOME' },
          { weekday: 2, startLocalTime: '09:00', endLocalTime: '13:00', workLocation: 'SHOP' }
        ]
      },
      {
        sitterId: String(mixedSitterId), effectiveFrom: '2026-11-25', version: 2,
        workingWindows: [
          { weekday: 1, startLocalTime: '14:00', endLocalTime: '18:00', workLocation: 'SHOP' },
          { weekday: 3, startLocalTime: '09:00', endLocalTime: '17:00', workLocation: 'SHOP' },
          { weekday: 5, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'HOME' }
        ]
      },
      {
        sitterId: String(futureShopOnlyMondayId), effectiveFrom: '2026-11-01', version: 1,
        workingWindows: [
          { weekday: 1, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'HOME' }
        ]
      },
      {
        sitterId: String(futureShopOnlyMondayId), effectiveFrom: '2026-11-25', version: 2,
        workingWindows: [
          { weekday: 1, startLocalTime: '13:00', endLocalTime: '17:00', workLocation: 'SHOP' }
        ]
      }
    ]);

    const shopView = (await request(app)
      .get('/api/v1/sitter-management/shift-schedule')
      .query({ workLocation: 'SHOP' })
      .set('x-test-role', 'ADMIN')
      .expect(200)).body.data;
    expect(shopView.items).toHaveLength(1);
    expect(shopView.items[0]).toMatchObject({
      id: String(mixedSitterId),
      workingWindows: [
        { weekday: 2, startLocalTime: '09:00', endLocalTime: '13:00', workLocation: 'SHOP' },
        { weekday: 3, startLocalTime: '09:00', endLocalTime: '17:00', workLocation: 'SHOP' }
      ]
    });

    const homeView = (await request(app)
      .get('/api/v1/sitter-management/shift-schedule')
      .query({ workLocation: 'HOME' })
      .set('x-test-role', 'STAFF')
      .expect(200)).body.data;
    expect(homeView.items.map(item => ({ id: item.id, workingWindows: item.workingWindows }))).toEqual([
      {
        id: String(mixedSitterId),
        workingWindows: [
          { weekday: 1, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'HOME' },
          { weekday: 5, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'HOME' }
        ]
      },
      {
        id: String(futureShopOnlyMondayId),
        workingWindows: [
          { weekday: 1, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'HOME' }
        ]
      }
    ]);
  });

  test('buckets same-day revisions by Vietnam calendar day and never drops sitters across many multi-revision sitters', async () => {
    const sameDaySitterId = new mongoose.Types.ObjectId();
    const batchSitters = Array.from({ length: 12 }, (_, index) => ({
      _id: new mongoose.Types.ObjectId(),
      displayName: `Người chăm sóc ${String(index + 1).padStart(2, '0')}`,
      roles: ['PET_SITTER'],
      state: 'ACTIVE'
    }));

    await connection.db.collection('users').insertMany([
      { _id: sameDaySitterId, displayName: 'Khánh Ba Bản Thứ Tư', roles: ['PET_SITTER'], state: 'ACTIVE' },
      ...batchSitters
    ]);
    await connection.db.collection('sitterstatuses').insertMany([
      { userId: sameDaySitterId, status: 'ACTIVE' },
      ...batchSitters.map(sitter => ({ userId: sitter._id, status: 'ACTIVE' }))
    ]);

    const revisionDocs = [
      {
        sitterId: String(sameDaySitterId),
        effectiveFrom: '2026-11-01',
        version: 1,
        workingWindows: [{ weekday: 1, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'HOME' }]
      },
      // Three revisions on Wednesday 2026-11-25 at different times in Asia/Ho_Chi_Minh
      {
        sitterId: String(sameDaySitterId),
        effectiveFrom: new Date('2026-11-25T08:00:00+07:00'),
        version: 2,
        workingWindows: [{ weekday: 3, startLocalTime: '08:00', endLocalTime: '10:00', workLocation: 'HOME' }]
      },
      {
        sitterId: String(sameDaySitterId),
        effectiveFrom: '2026-11-25T12:30:00+07:00',
        version: 3,
        workingWindows: [{ weekday: 3, startLocalTime: '10:00', endLocalTime: '13:00', workLocation: 'HOME' }]
      },
      {
        sitterId: String(sameDaySitterId),
        effectiveFrom: new Date('2026-11-25T16:45:00+07:00'),
        version: 4,
        workingWindows: [{ weekday: 3, startLocalTime: '14:00', endLocalTime: '18:00', workLocation: 'SHOP' }]
      }
    ];

    for (const [index, sitter] of batchSitters.entries()) {
      const sitterId = String(sitter._id);
      const startHour = String(8 + (index % 4)).padStart(2, '0');
      const endHour = String(12 + (index % 4)).padStart(2, '0');
      // 15 revisions per sitter: 9 older + 3 on Wednesday + 3 on Friday
      for (let v = 1; v <= 9; v += 1) {
        revisionDocs.push({
          sitterId,
          effectiveFrom: `2026-10-${String(10 + v).padStart(2, '0')}`,
          version: v,
          workingWindows: [{ weekday: 1, startLocalTime: `${startHour}:00`, endLocalTime: `${endHour}:00`, workLocation: 'HOME' }]
        });
      }
      for (let k = 0; k < 3; k += 1) {
        const hh = String(8 + k).padStart(2, '0');
        revisionDocs.push({
          sitterId,
          effectiveFrom: new Date(`2026-11-25T${hh}:00:00+07:00`),
          version: 10 + k,
          workingWindows: [{ weekday: 3, startLocalTime: `${hh}:00`, endLocalTime: `${String(12 + k).padStart(2, '0')}:00`, workLocation: 'HOME' }]
        });
      }
      for (let k = 0; k < 3; k += 1) {
        revisionDocs.push({
          sitterId,
          effectiveFrom: new Date(`2026-11-27T1${k}:00:00+07:00`),
          version: 13 + k,
          workingWindows: [{ weekday: 5, startLocalTime: `${13 + k}:00`, endLocalTime: `${17 + k}:00`, workLocation: 'SHOP' }]
        });
      }
    }

    await connection.db.collection('employeeavailabilityrevisions').insertMany(revisionDocs);

    const res = (await request(app)
      .get('/api/v1/sitter-management/shift-schedule')
      .set('x-test-role', 'STAFF')
      .expect(200)).body.data;

    expect(res.items).toHaveLength(13);
    const byId = new Map(res.items.map(item => [item.id, item]));

    // Wednesday uses the latest revision of 2026-11-25 (16:45 +07:00, v4); Monday retains v1
    expect(byId.get(String(sameDaySitterId)).workingWindows).toEqual([
      { weekday: 1, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'HOME' },
      { weekday: 3, startLocalTime: '14:00', endLocalTime: '18:00', workLocation: 'SHOP' }
    ]);

    // Every one of the 12 multi-revision sitters is preserved with exact Mon, Wed (last), and Fri (last) windows
    for (const [index, sitter] of batchSitters.entries()) {
      const startHour = String(8 + (index % 4)).padStart(2, '0');
      const endHour = String(12 + (index % 4)).padStart(2, '0');
      expect(byId.get(String(sitter._id)).workingWindows).toEqual([
        { weekday: 1, startLocalTime: `${startHour}:00`, endLocalTime: `${endHour}:00`, workLocation: 'HOME' },
        { weekday: 3, startLocalTime: '10:00', endLocalTime: '14:00', workLocation: 'HOME' },
        { weekday: 5, startLocalTime: '15:00', endLocalTime: '19:00', workLocation: 'SHOP' }
      ]);
    }
  });
});
