import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { employeeSchedulingRuntimeModule } from '../../src/routes/employee-scheduling.routes.js';
import { provisionEmployeeScheduling } from '../../src/services/employee-scheduling/scheduling-storage.service.js';
import { provisionFinanceSources } from '../../src/services/settlements/source-provisioning.js';
import { errorHandler, requestId } from '../../src/middlewares/http.js';
import { digest } from '../../src/validators/pet-care.validator.js';

const oid = () => new mongoose.Types.ObjectId();

describe('FE-20 UC-90 - View Audit Log', () => {
  let replica;
  let connection;
  let app;
  let nowMs = Date.parse('2026-11-10T03:00:00.000Z');
  const clock = () => nowMs;

  let admin;
  let staff;
  let customerA;
  let customerB;
  let sitterA;
  let sitterB;

  async function seedUser(role, displayName) {
    const _id = oid();
    const doc = {
      _id,
      userId: String(_id),
      displayName,
      state: 'ACTIVE',
      roles: [role],
      authEpoch: 0
    };
    await connection.collection('users').insertOne(doc);
    return doc;
  }

  function makeCareSnapshot(privateAccessNotes) {
    return {
      schemaVersion: 1,
      capturedAt: new Date(nowMs - 3600000),
      pets: [{ id: String(oid()), name: 'Milo', species: 'DOG', weightKg: 6, ageMonths: 24, careProfile: {} }],
      customerInstructions: 'Cho ăn đúng giờ',
      privateAccessNotes
    };
  }

  async function seedAssignedVisit({
    customer,
    sitter,
    bookingCode,
    startAt,
    state = 'ASSIGNED',
    privateAccessNotes = 'Mật khẩu cổng 8899#',
    acknowledged = true,
    handoverRequired = false,
    handoverAccepted = false,
    checkOutAt = null
  }) {
    const bookingId = oid();
    const visitId = oid();
    const care = makeCareSnapshot(privateAccessNotes);
    const careVersion = digest(care);

    await connection.collection('bookings').insertOne({
      _id: bookingId,
      customerId: customer._id,
      bookingCode,
      state: 'ASSIGNED',
      createdAt: new Date(nowMs - 86400000)
    });

    const visitDoc = {
      _id: visitId,
      bookingId,
      sitterId: sitter._id,
      state,
      version: 1,
      startAt,
      endAt: new Date(startAt.getTime() + 3600000),
      handoverRequired,
      handoverAccepted,
      checkOutAt,
      snapshots: {
        serviceName: 'Chăm sóc tại nhà',
        pets: [{ name: 'Milo' }],
        care
      },
      ...(acknowledged
        ? {
          careAcknowledgement: {
            sitterId: sitter.userId,
            version: careVersion,
            acknowledgedAt: new Date(nowMs - 1800000)
          }
        }
        : {})
    };
    await connection.collection('visits').insertOne(visitDoc);
    return { bookingId, visitId, careVersion, bookingCode, startAt, privateAccessNotes };
  }

  beforeAll(async () => {
    replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
    connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_fe20_audit_log' }).asPromise();
    await provisionFinanceSources(connection);
    await provisionEmployeeScheduling(connection);

    const sessionService = {
      authenticate: async req => {
        const userId = req.get('x-test-actor');
        if (!userId) return null;
        const record = await connection.collection('users').findOne({ _id: new mongoose.Types.ObjectId(userId) });
        return record ? { ...record, userId, expiresAt: clock() + 60000 } : null;
      },
      verifyCsrf: async (_actor, token) => token === 'synthetic-csrf'
    };

    const runtime = employeeSchedulingRuntimeModule({
      connection,
      config: { auth: { enabled: true } },
      clock,
      sessionService,
      env: { EMPLOYEE_SCHEDULING_ENABLED: 'true' }
    });
    app = express();
    app.use(express.json(), requestId);
    app.use(runtime.mount, runtime.router);
    app.use(errorHandler(() => {}));

    for (const model of Object.values(connection.models)) {
      await model.createCollection();
      await model.createIndexes();
    }

    admin = await seedUser('ADMIN', 'Quản trị Minh');
    staff = await seedUser('STAFF', 'Điều phối Hạnh');
    customerA = await seedUser('CUSTOMER', 'Nguyễn Thị Lan');
    customerB = await seedUser('CUSTOMER', 'Trần Quốc Bảo');
    sitterA = await seedUser('PET_SITTER', 'Lê Minh Tuấn');
    sitterB = await seedUser('PET_SITTER', 'Phạm Thu Hà');
  }, 600000);

  afterAll(async () => {
    await connection?.close();
    await replica?.stop();
  }, 30000);

  beforeEach(async () => {
    nowMs = Date.parse('2026-11-10T03:00:00.000Z');
    await connection.collection('employeescheduleevents').deleteMany({});
    await connection.collection('visits').deleteMany({});
    await connection.collection('bookings').deleteMany({});
  });

  test('IT-FE20-UC90-01 lists Home Access Notes access history newest first for Admin', async () => {
    const v1 = await seedAssignedVisit({
      customer: customerA,
      sitter: sitterA,
      bookingCode: 'PWC-AUD-001',
      startAt: new Date(nowMs + 30 * 60000)
    });
    const v2 = await seedAssignedVisit({
      customer: customerB,
      sitter: sitterB,
      bookingCode: 'PWC-AUD-002',
      startAt: new Date(nowMs + 40 * 60000)
    });

    nowMs = Date.parse('2026-11-10T02:45:00.000Z');
    await request(app)
      .get(`/api/v1/employee-scheduling/visits/${v1.visitId}/access-notes`)
      .set('x-test-actor', sitterA.userId)
      .expect(200);

    nowMs = Date.parse('2026-11-10T03:05:00.000Z');
    await request(app)
      .get(`/api/v1/employee-scheduling/visits/${v2.visitId}/access-notes`)
      .set('x-test-actor', sitterB.userId)
      .expect(200);

    await request(app).get('/api/v1/employee-scheduling/access-note-audit').expect(401);
    await request(app).get('/api/v1/employee-scheduling/access-note-audit').set('x-test-actor', staff.userId).expect(403);
    await request(app).get('/api/v1/employee-scheduling/access-note-audit').set('x-test-actor', sitterA.userId).expect(403);
    await request(app).get('/api/v1/employee-scheduling/access-note-audit').set('x-test-actor', customerA.userId).expect(403);

    const res = await request(app)
      .get('/api/v1/employee-scheduling/access-note-audit')
      .set('x-test-actor', admin.userId)
      .expect(200);

    expect(res.body.data.items).toHaveLength(2);
    expect(res.body.data.items[0]).toMatchObject({
      visitId: String(v2.visitId),
      actorId: sitterB.userId,
      actorName: 'Phạm Thu Hà',
      actorRole: 'PET_SITTER',
      openedAt: '2026-11-10T03:05:00.000Z',
      booking: { id: String(v2.bookingId), code: 'PWC-AUD-002' },
      customer: { id: customerB.userId, displayName: 'Trần Quốc Bảo' }
    });
    expect(res.body.data.items[1]).toMatchObject({
      visitId: String(v1.visitId),
      actorId: sitterA.userId,
      actorName: 'Lê Minh Tuấn',
      actorRole: 'PET_SITTER',
      openedAt: '2026-11-10T02:45:00.000Z',
      booking: { id: String(v1.bookingId), code: 'PWC-AUD-001' },
      customer: { id: customerA.userId, displayName: 'Nguyễn Thị Lan' }
    });
  });

  test('IT-FE20-UC90-02 records an assigned Pet Sitter access inside the allowed window and care refreshes record none', async () => {
    const visit = await seedAssignedVisit({
      customer: customerA,
      sitter: sitterA,
      bookingCode: 'PWC-AUD-003',
      startAt: new Date(nowMs + 45 * 60000),
      privateAccessNotes: 'Chìa khóa để trong hộp điện'
    });

    await request(app)
      .get(`/api/v1/employee-scheduling/visits/${visit.visitId}/care`)
      .set('x-test-actor', sitterA.userId)
      .expect(200);
    expect(await connection.collection('employeescheduleevents').countDocuments({ type: 'VisitAccessNotesViewed' })).toBe(0);

    const read = await request(app)
      .get(`/api/v1/employee-scheduling/visits/${visit.visitId}/access-notes`)
      .set('x-test-actor', sitterA.userId)
      .expect(200);
    expect(read.body.data.privateAccessNotes).toBe('Chìa khóa để trong hộp điện');

    await request(app)
      .get(`/api/v1/employee-scheduling/visits/${visit.visitId}/care`)
      .set('x-test-actor', sitterA.userId)
      .expect(200);

    const events = await connection.collection('employeescheduleevents')
      .find({ type: 'VisitAccessNotesViewed', visitId: String(visit.visitId) })
      .toArray();
    expect(events).toHaveLength(1);
    expect(events[0].actorId).toBe(sitterA.userId);
    expect(events[0].actorRole).toBe('PET_SITTER');
    expect(events[0]).not.toHaveProperty('detail');
  });

  test('IT-FE20-UC90-03 rejects Pet Sitter access before the allowed window without a successful audit entry', async () => {
    const visit = await seedAssignedVisit({
      customer: customerA,
      sitter: sitterA,
      bookingCode: 'PWC-AUD-004',
      startAt: new Date(nowMs + 61 * 60000)
    });

    const denied = await request(app)
      .get(`/api/v1/employee-scheduling/visits/${visit.visitId}/access-notes`)
      .set('x-test-actor', sitterA.userId)
      .expect(403);
    expect(denied.body.error.code).toBe('ACCESS_WINDOW_CLOSED');
    expect(await connection.collection('employeescheduleevents').countDocuments({ type: 'VisitAccessNotesViewed' })).toBe(0);
  });

  test('IT-FE20-UC90-04 rejects Pet Sitter access after Check Out without a new valid audit entry', async () => {
    const checkedOut = await seedAssignedVisit({
      customer: customerA,
      sitter: sitterA,
      bookingCode: 'PWC-AUD-005',
      startAt: new Date(nowMs - 30 * 60000),
      state: 'IN_PROGRESS',
      checkOutAt: new Date(nowMs - 5 * 60000)
    });
    const completed = await seedAssignedVisit({
      customer: customerA,
      sitter: sitterA,
      bookingCode: 'PWC-AUD-006',
      startAt: new Date(nowMs - 60 * 60000),
      state: 'COMPLETED',
      checkOutAt: new Date(nowMs - 10 * 60000)
    });

    const deniedCheckOut = await request(app)
      .get(`/api/v1/employee-scheduling/visits/${checkedOut.visitId}/access-notes`)
      .set('x-test-actor', sitterA.userId)
      .expect(403);
    expect(deniedCheckOut.body.error.code).toBe('ACCESS_WINDOW_CLOSED');

    await request(app)
      .get(`/api/v1/employee-scheduling/visits/${completed.visitId}/access-notes`)
      .set('x-test-actor', sitterA.userId)
      .expect(404);

    expect(await connection.collection('employeescheduleevents').countDocuments({ type: 'VisitAccessNotesViewed' })).toBe(0);
  });

  test('IT-FE20-UC90-05 rejects Replacement Pet Sitter access before confirmed handover', async () => {
    const visit = await seedAssignedVisit({
      customer: customerA,
      sitter: sitterB,
      bookingCode: 'PWC-AUD-007',
      startAt: new Date(nowMs + 20 * 60000),
      handoverRequired: true,
      handoverAccepted: false
    });

    const denied = await request(app)
      .get(`/api/v1/employee-scheduling/visits/${visit.visitId}/access-notes`)
      .set('x-test-actor', sitterB.userId)
      .expect(403);
    expect(denied.body.error.code).toBe('HANDOVER_REQUIRED');
    expect(await connection.collection('employeescheduleevents').countDocuments({ type: 'VisitAccessNotesViewed' })).toBe(0);
  });

  test('IT-FE20-UC90-06 records Replacement Pet Sitter access after confirmed handover', async () => {
    const visit = await seedAssignedVisit({
      customer: customerA,
      sitter: sitterB,
      bookingCode: 'PWC-AUD-008',
      startAt: new Date(nowMs + 20 * 60000),
      handoverRequired: true,
      handoverAccepted: true
    });

    const read = await request(app)
      .get(`/api/v1/employee-scheduling/visits/${visit.visitId}/access-notes`)
      .set('x-test-actor', sitterB.userId)
      .expect(200);
    expect(read.body.data.privateAccessNotes).toBe('Mật khẩu cổng 8899#');

    const audit = await request(app)
      .get('/api/v1/employee-scheduling/access-note-audit')
      .set('x-test-actor', admin.userId)
      .expect(200);
    expect(audit.body.data.items).toHaveLength(1);
    expect(audit.body.data.items[0]).toMatchObject({
      visitId: String(visit.visitId),
      actorId: sitterB.userId,
      actorRole: 'PET_SITTER'
    });
  });

  test.todo('IT-FE20-UC90-07 records Staff access for a Visit currently handled by that Staff member');
  test.todo('IT-FE20-UC90-08 rejects Staff access outside the Staff member handling scope');

  test('IT-FE20-UC90-09 records every repeated Home Access Notes read as a separate event', async () => {
    const visit = await seedAssignedVisit({
      customer: customerA,
      sitter: sitterA,
      bookingCode: 'PWC-AUD-009',
      startAt: new Date(nowMs + 20 * 60000)
    });

    nowMs = Date.parse('2026-11-10T02:50:00.000Z');
    await request(app)
      .get(`/api/v1/employee-scheduling/visits/${visit.visitId}/access-notes`)
      .set('x-test-actor', sitterA.userId)
      .expect(200);

    nowMs = Date.parse('2026-11-10T02:55:00.000Z');
    await request(app)
      .get(`/api/v1/employee-scheduling/visits/${visit.visitId}/access-notes`)
      .set('x-test-actor', sitterA.userId)
      .expect(200);

    const audit = await request(app)
      .get('/api/v1/employee-scheduling/access-note-audit')
      .set('x-test-actor', admin.userId)
      .expect(200);
    expect(audit.body.data.items).toHaveLength(2);
    expect(audit.body.data.items[0].id).not.toBe(audit.body.data.items[1].id);
    expect(audit.body.data.items[0].openedAt).toBe('2026-11-10T02:55:00.000Z');
    expect(audit.body.data.items[1].openedAt).toBe('2026-11-10T02:50:00.000Z');
  });

  test('IT-FE20-UC90-10 searches Audit Log by Booking Code', async () => {
    const v1 = await seedAssignedVisit({
      customer: customerA,
      sitter: sitterA,
      bookingCode: 'PWC-FIND-777',
      startAt: new Date(nowMs + 20 * 60000)
    });
    const v2 = await seedAssignedVisit({
      customer: customerB,
      sitter: sitterB,
      bookingCode: 'PWC-OTHER-999',
      startAt: new Date(nowMs + 20 * 60000)
    });
    await request(app).get(`/api/v1/employee-scheduling/visits/${v1.visitId}/access-notes`).set('x-test-actor', sitterA.userId).expect(200);
    await request(app).get(`/api/v1/employee-scheduling/visits/${v2.visitId}/access-notes`).set('x-test-actor', sitterB.userId).expect(200);

    const res = await request(app)
      .get('/api/v1/employee-scheduling/access-note-audit')
      .query({ search: 'find-777' })
      .set('x-test-actor', admin.userId)
      .expect(200);
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0].booking.code).toBe('PWC-FIND-777');
  });

  test('IT-FE20-UC90-11 searches Audit Log by Customer name', async () => {
    const v1 = await seedAssignedVisit({
      customer: customerA,
      sitter: sitterA,
      bookingCode: 'PWC-CUST-01',
      startAt: new Date(nowMs + 20 * 60000)
    });
    const v2 = await seedAssignedVisit({
      customer: customerB,
      sitter: sitterB,
      bookingCode: 'PWC-CUST-02',
      startAt: new Date(nowMs + 20 * 60000)
    });
    await request(app).get(`/api/v1/employee-scheduling/visits/${v1.visitId}/access-notes`).set('x-test-actor', sitterA.userId).expect(200);
    await request(app).get(`/api/v1/employee-scheduling/visits/${v2.visitId}/access-notes`).set('x-test-actor', sitterB.userId).expect(200);

    const res = await request(app)
      .get('/api/v1/employee-scheduling/access-note-audit')
      .query({ search: 'Quốc Bảo' })
      .set('x-test-actor', admin.userId)
      .expect(200);
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0].customer.displayName).toBe('Trần Quốc Bảo');
  });

  test('IT-FE20-UC90-12 searches Audit Log by accessor name', async () => {
    const v1 = await seedAssignedVisit({
      customer: customerA,
      sitter: sitterA,
      bookingCode: 'PWC-ACC-01',
      startAt: new Date(nowMs + 20 * 60000)
    });
    const v2 = await seedAssignedVisit({
      customer: customerB,
      sitter: sitterB,
      bookingCode: 'PWC-ACC-02',
      startAt: new Date(nowMs + 20 * 60000)
    });
    await request(app).get(`/api/v1/employee-scheduling/visits/${v1.visitId}/access-notes`).set('x-test-actor', sitterA.userId).expect(200);
    await request(app).get(`/api/v1/employee-scheduling/visits/${v2.visitId}/access-notes`).set('x-test-actor', sitterB.userId).expect(200);

    const res = await request(app)
      .get('/api/v1/employee-scheduling/access-note-audit')
      .query({ search: 'Minh Tuấn' })
      .set('x-test-actor', admin.userId)
      .expect(200);
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0].actorName).toBe('Lê Minh Tuấn');
  });

  test('IT-FE20-UC90-13 filters Audit Log by access timestamp range', async () => {
    const v1 = await seedAssignedVisit({
      customer: customerA,
      sitter: sitterA,
      bookingCode: 'PWC-DATE-01',
      startAt: new Date(Date.parse('2026-11-05T03:00:00.000Z'))
    });
    const v2 = await seedAssignedVisit({
      customer: customerB,
      sitter: sitterB,
      bookingCode: 'PWC-DATE-02',
      startAt: new Date(Date.parse('2026-11-10T03:00:00.000Z'))
    });
    await connection.collection('employeescheduleevents').insertMany([
      {
        type: 'VisitAccessNotesViewed',
        actorId: sitterA.userId,
        actorRole: 'PET_SITTER',
        visitId: String(v1.visitId),
        at: new Date('2026-11-05T16:30:00.000Z') // 2026-11-05 23:30 +07:00
      },
      {
        type: 'VisitAccessNotesViewed',
        actorId: sitterB.userId,
        actorRole: 'PET_SITTER',
        visitId: String(v2.visitId),
        at: new Date('2026-11-09T17:30:00.000Z') // 2026-11-10 00:30 +07:00
      }
    ]);

    const res = await request(app)
      .get('/api/v1/employee-scheduling/access-note-audit')
      .query({ from: '2026-11-10', to: '2026-11-10' })
      .set('x-test-actor', admin.userId)
      .expect(200);
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0].booking.code).toBe('PWC-DATE-02');

    await request(app)
      .get('/api/v1/employee-scheduling/access-note-audit')
      .query({ from: '2026-11-12', to: '2026-11-10' })
      .set('x-test-actor', admin.userId)
      .expect(422);
    await request(app)
      .get('/api/v1/employee-scheduling/access-note-audit')
      .query({ from: '2026-02-31' })
      .set('x-test-actor', admin.userId)
      .expect(422);
  });

  test('IT-FE20-UC90-14 filters Audit Log by Pet Sitter or Staff role including legacy records', async () => {
    const v1 = await seedAssignedVisit({
      customer: customerA,
      sitter: sitterA,
      bookingCode: 'PWC-ROLE-01',
      startAt: new Date(nowMs + 20 * 60000)
    });
    const v2 = await seedAssignedVisit({
      customer: customerB,
      sitter: sitterB,
      bookingCode: 'PWC-ROLE-02',
      startAt: new Date(nowMs + 20 * 60000)
    });
    await connection.collection('employeescheduleevents').insertMany([
      {
        type: 'VisitAccessNotesViewed',
        actorId: sitterA.userId,
        visitId: String(v1.visitId),
        at: new Date('2026-11-10T02:00:00.000Z')
      },
      {
        type: 'VisitAccessNotesViewed',
        actorId: staff.userId,
        actorRole: 'STAFF',
        visitId: String(v2.visitId),
        at: new Date('2026-11-10T03:00:00.000Z')
      }
    ]);

    const sittersOnly = await request(app)
      .get('/api/v1/employee-scheduling/access-note-audit')
      .query({ role: 'PET_SITTER' })
      .set('x-test-actor', admin.userId)
      .expect(200);
    expect(sittersOnly.body.data.items).toHaveLength(1);
    expect(sittersOnly.body.data.items[0]).toMatchObject({
      actorId: sitterA.userId,
      actorRole: 'PET_SITTER'
    });

    const staffOnly = await request(app)
      .get('/api/v1/employee-scheduling/access-note-audit')
      .query({ role: 'STAFF' })
      .set('x-test-actor', admin.userId)
      .expect(200);
    expect(staffOnly.body.data.items).toHaveLength(1);
    expect(staffOnly.body.data.items[0]).toMatchObject({
      actorId: staff.userId,
      actorRole: 'STAFF'
    });

    await request(app)
      .get('/api/v1/employee-scheduling/access-note-audit')
      .query({ role: 'CUSTOMER' })
      .set('x-test-actor', admin.userId)
      .expect(422);
  });

  test('IT-FE20-UC90-15 returns empty list when no Audit Log record matches', async () => {
    const res = await request(app)
      .get('/api/v1/employee-scheduling/access-note-audit')
      .query({ search: 'KHONG-TON-TAI-999' })
      .set('x-test-actor', admin.userId)
      .expect(200);
    expect(res.body.data).toEqual({ items: [], nextCursor: null });
  });

  test('IT-FE20-UC90-16 never exposes Home Access Notes content in Audit Log results', async () => {
    const secretNote = 'Mã khóa bí mật 9472-XYZ-PRIVATE';
    const visit = await seedAssignedVisit({
      customer: customerA,
      sitter: sitterA,
      bookingCode: 'PWC-SEC-01',
      startAt: new Date(nowMs + 20 * 60000),
      privateAccessNotes: secretNote
    });

    await request(app)
      .get(`/api/v1/employee-scheduling/visits/${visit.visitId}/access-notes`)
      .set('x-test-actor', sitterA.userId)
      .expect(200);

    const res = await request(app)
      .get('/api/v1/employee-scheduling/access-note-audit')
      .set('x-test-actor', admin.userId)
      .expect(200);
    expect(JSON.stringify(res.body)).not.toContain(secretNote);

    const stored = await connection.collection('employeescheduleevents').findOne({ type: 'VisitAccessNotesViewed' });
    expect(JSON.stringify(stored)).not.toContain(secretNote);
    expect(stored).not.toHaveProperty('detail');
  });

  test('IT-FE20-UC90-17 does not expose update or delete operations for Audit Log records', async () => {
    const id = String(oid());
    const headers = {
      'x-test-actor': admin.userId,
      'X-CSRF-Token': 'synthetic-csrf',
      Host: 'localhost',
      Origin: 'http://localhost'
    };
    await request(app).put(`/api/v1/employee-scheduling/access-note-audit/${id}`).set(headers).send({ actorName: 'Sửa' }).expect(404);
    await request(app).patch(`/api/v1/employee-scheduling/access-note-audit/${id}`).set(headers).send({ actorName: 'Sửa' }).expect(404);
    await request(app).delete(`/api/v1/employee-scheduling/access-note-audit/${id}`).set(headers).expect(404);
  });
});
