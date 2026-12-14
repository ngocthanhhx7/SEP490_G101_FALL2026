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

    const bookingDoc = {
      _id: bookingId,
      customerId: customer._id,
      state: 'ASSIGNED',
      createdAt: new Date(nowMs - 86400000)
    };
    if (bookingCode !== undefined) bookingDoc.bookingCode = bookingCode;
    await connection.collection('bookings').insertOne(bookingDoc);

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
      config: { auth: { enabled: true, tokenSecret: 'test-only-visit-note-signing-secret' } },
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

  test('IT-FE20-UC90-02 ghi nhật ký khi mở ghi chú chưa xác nhận đọc trong giờ, làm mới hồ sơ không ghi thêm', async () => {
    const visit = await seedAssignedVisit({
      customer: customerA,
      sitter: sitterA,
      bookingCode: 'PWC-AUD-003',
      startAt: new Date(nowMs + 45 * 60000),
      privateAccessNotes: 'Chìa khóa để trong hộp điện',
      acknowledged: false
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

  const boardItem = async (user, visitId) => {
    const result = await request(app).get('/api/v1/employee-scheduling/visit-board')
      .query({ tab: 'all', visitId: String(visitId) }).set('x-test-actor', user.userId).expect(200);
    return result.body.data.items[0];
  };
  const openNote = (user, visitId, token) => request(app)
    .get('/api/v1/employee-scheduling/visits/' + visitId + '/access-notes')
    .set('x-test-actor', user.userId).set('X-Visit-Context', token ?? '');

  test.each([
    ['Needs action', -35, false, 'STAFF'],
    ['late before Needs action', -15, false, 'ADMIN'],
    ['pending handover', 120, true, 'STAFF']
  ])('IT-FE20-UC90-07 allows %s, binds the visit to the handling session and audits the role', async (_reason, minutes, handoverRequired, role) => {
    const user = role === 'STAFF' ? staff : admin;
    const other = await seedUser('STAFF', 'Other staff');
    const visit = await seedAssignedVisit({ customer: customerA, sitter: sitterA, handoverRequired,
      startAt: new Date(nowMs + minutes * 60000), bookingCode: 'TEST1234' });
    const id = visit.visitId;
    const row = await boardItem(user, id);
    expect(JSON.stringify(row)).not.toContain(visit.privateAccessNotes);
    expect(row.accessNoteToken).toBeTruthy();
    await openNote(other, id, row.accessNoteToken).expect(403);
    await openNote(user, id).expect(403);
    await openNote(user, oid(), row.accessNoteToken).expect(403);
    const result = await openNote(user, id, row.accessNoteToken).expect(200);
    expect(result.body.data.privateAccessNotes).toBe(visit.privateAccessNotes);
    const logs = await connection.collection('employeescheduleevents').find({ visitId: String(id) }).toArray();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ actorId: user.userId, actorRole: role, type: 'VisitAccessNotesViewed' });
    expect(JSON.stringify(logs)).not.toContain(visit.privateAccessNotes);
    await connection.collection('visits').updateOne({ _id: id }, { $set: { handoverAccepted: true, startAt: new Date(nowMs + 3600000) } });
    await openNote(user, id, row.accessNoteToken).expect(403);
  });

  test.each([50, -14])('IT-FE20-UC90-08 an ordinary visit (%i minutes) gives Staff no access, while its sitter keeps the one-hour window', async minutes => {
    const { visitId } = await seedAssignedVisit({ customer: customerA, sitter: sitterA, startAt: new Date(nowMs + minutes * 60000) });
    expect(await boardItem(staff, visitId)).not.toHaveProperty('accessNoteToken');
    const denial = await openNote(staff, visitId).expect(403);
    expect(denial.body.error.message).toBe('You do not have permission to open this page.');
    await openNote(sitterA, visitId).expect(200);
    expect(await connection.collection('employeescheduleevents').findOne({ visitId: String(visitId) }))
      .toMatchObject({ actorRole: 'PET_SITTER' });
  });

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

  test('IT-FE20-UC90-10 searches Audit Log by explicit or derived display Booking Code (#XXXXXXXX, XXXXXXXX, full 24-hex)', async () => {
    const vExplicit = await seedAssignedVisit({
      customer: customerA,
      sitter: sitterA,
      bookingCode: 'PWC-FIND-777',
      startAt: new Date(nowMs + 20 * 60000)
    });
    const vDerived = await seedAssignedVisit({
      customer: customerB,
      sitter: sitterB,
      startAt: new Date(nowMs + 25 * 60000)
    });
    const vOther = await seedAssignedVisit({
      customer: customerA,
      sitter: sitterB,
      startAt: new Date(nowMs + 30 * 60000)
    });
    const derivedShort = String(vDerived.bookingId).slice(-8).toUpperCase();
    const derivedDisplay = `#${derivedShort}`;

    nowMs = Date.parse('2026-11-10T02:40:00.000Z');
    await request(app).get(`/api/v1/employee-scheduling/visits/${vExplicit.visitId}/access-notes`).set('x-test-actor', sitterA.userId).expect(200);
    nowMs = Date.parse('2026-11-10T02:45:00.000Z');
    await request(app).get(`/api/v1/employee-scheduling/visits/${vDerived.visitId}/access-notes`).set('x-test-actor', sitterB.userId).expect(200);
    nowMs = Date.parse('2026-11-10T02:50:00.000Z');
    await request(app).get(`/api/v1/employee-scheduling/visits/${vDerived.visitId}/access-notes`).set('x-test-actor', sitterB.userId).expect(200);
    nowMs = Date.parse('2026-11-10T02:55:00.000Z');
    await request(app).get(`/api/v1/employee-scheduling/visits/${vOther.visitId}/access-notes`).set('x-test-actor', sitterB.userId).expect(200);

    // Non-search list returns derived #XXXXXXXX display code for bookings without bookingCode
    const allRes = await request(app)
      .get('/api/v1/employee-scheduling/access-note-audit')
      .set('x-test-actor', admin.userId)
      .expect(200);
    expect(allRes.body.data.items).toHaveLength(4);
    expect(allRes.body.data.items[1].booking).toEqual({ id: String(vDerived.bookingId), code: derivedDisplay });
    expect(allRes.body.data.items[3].booking).toEqual({ id: String(vExplicit.bookingId), code: 'PWC-FIND-777' });

    // Explicit booking code substring
    const byExplicit = await request(app)
      .get('/api/v1/employee-scheduling/access-note-audit')
      .query({ search: 'find-777' })
      .set('x-test-actor', admin.userId)
      .expect(200);
    expect(byExplicit.body.data.items).toHaveLength(1);
    expect(byExplicit.body.data.items[0].booking.code).toBe('PWC-FIND-777');

    // Derived display code with #, without # (lowercase), and full 24-hex ObjectId
    for (const term of [derivedDisplay, derivedShort.toLowerCase(), String(vDerived.bookingId)]) {
      const res = await request(app)
        .get('/api/v1/employee-scheduling/access-note-audit')
        .query({ search: term })
        .set('x-test-actor', admin.userId)
        .expect(200);
      expect(res.body.data.items).toHaveLength(2);
      expect(res.body.data.items.every(row => row.booking.id === String(vDerived.bookingId))).toBe(true);
      expect(res.body.data.items.every(row => row.booking.code === derivedDisplay)).toBe(true);
    }
  });

  test('escapes regex metacharacters, handles orphaned visits safely, and paginates searched results with cursor without duplicates or gaps', async () => {
    const regexCustomer = await seedUser('CUSTOMER', 'Khách (VIP) [A]');
    const vTarget = await seedAssignedVisit({
      customer: regexCustomer,
      sitter: sitterA,
      startAt: new Date(nowMs + 20 * 60000)
    });
    const vNoise = await seedAssignedVisit({
      customer: customerB,
      sitter: sitterB,
      startAt: new Date(nowMs + 25 * 60000)
    });
    const targetDisplay = `#${String(vTarget.bookingId).slice(-8).toUpperCase()}`;

    // Interleave 5 matching events for vTarget, 4 non-matching events for vNoise, and 1 orphaned event (missing visit/booking)
    await connection.collection('employeescheduleevents').insertMany([
      { type: 'VisitAccessNotesViewed', actorId: sitterA.userId, actorRole: 'PET_SITTER', visitId: String(vTarget.visitId), at: new Date('2026-11-10T02:01:00.000Z') },
      { type: 'VisitAccessNotesViewed', actorId: sitterB.userId, actorRole: 'PET_SITTER', visitId: String(vNoise.visitId), at: new Date('2026-11-10T02:02:00.000Z') },
      { type: 'VisitAccessNotesViewed', actorId: sitterA.userId, actorRole: 'PET_SITTER', visitId: String(vTarget.visitId), at: new Date('2026-11-10T02:03:00.000Z') },
      { type: 'VisitAccessNotesViewed', actorId: sitterB.userId, actorRole: 'PET_SITTER', visitId: String(oid()), at: new Date('2026-11-10T02:04:00.000Z') },
      { type: 'VisitAccessNotesViewed', actorId: sitterA.userId, actorRole: 'PET_SITTER', visitId: String(vTarget.visitId), at: new Date('2026-11-10T02:05:00.000Z') },
      { type: 'VisitAccessNotesViewed', actorId: sitterB.userId, actorRole: 'PET_SITTER', visitId: String(vNoise.visitId), at: new Date('2026-11-10T02:06:00.000Z') },
      { type: 'VisitAccessNotesViewed', actorId: sitterA.userId, actorRole: 'PET_SITTER', visitId: String(vTarget.visitId), at: new Date('2026-11-10T02:07:00.000Z') },
      { type: 'VisitAccessNotesViewed', actorId: sitterB.userId, actorRole: 'PET_SITTER', visitId: String(vNoise.visitId), at: new Date('2026-11-10T02:08:00.000Z') },
      { type: 'VisitAccessNotesViewed', actorId: sitterA.userId, actorRole: 'PET_SITTER', visitId: String(vTarget.visitId), at: new Date('2026-11-10T02:09:00.000Z') },
      { type: 'VisitAccessNotesViewed', actorId: sitterB.userId, actorRole: 'PET_SITTER', visitId: String(vNoise.visitId), at: new Date('2026-11-10T02:10:00.000Z') }
    ]);

    // Regex metacharacters must never cause 500 or match everything
    const wildcard = await request(app)
      .get('/api/v1/employee-scheduling/access-note-audit')
      .query({ search: '.*' })
      .set('x-test-actor', admin.userId)
      .expect(200);
    expect(wildcard.body.data).toEqual({ items: [], nextCursor: null });

    for (const literal of ['(', '[']) {
      const matched = await request(app)
        .get('/api/v1/employee-scheduling/access-note-audit')
        .query({ search: literal })
        .set('x-test-actor', admin.userId)
        .expect(200);
      expect(matched.body.data.items).toHaveLength(5);
      expect(matched.body.data.items.every(row => row.customer.displayName === 'Khách (VIP) [A]')).toBe(true);
    }

    // Cursor pagination with limit=2 across 5 matching rows -> 2 + 2 + 1, newest first, no duplicates or gaps
    const collected = [];
    let cursor = '';
    const pageSizes = [];
    for (let i = 0; i < 4; i += 1) {
      const res = await request(app)
        .get('/api/v1/employee-scheduling/access-note-audit')
        .query({ search: targetDisplay, limit: 2, ...(cursor ? { cursor } : {}) })
        .set('x-test-actor', admin.userId)
        .expect(200);
      pageSizes.push(res.body.data.items.length);
      collected.push(...res.body.data.items);
      cursor = res.body.data.nextCursor;
      if (!cursor) break;
    }

    expect(pageSizes).toEqual([2, 2, 1]);
    expect(cursor).toBeNull();
    expect(new Set(collected.map(row => row.id)).size).toBe(5);
    expect(collected.map(row => row.openedAt)).toEqual([
      '2026-11-10T02:09:00.000Z',
      '2026-11-10T02:07:00.000Z',
      '2026-11-10T02:05:00.000Z',
      '2026-11-10T02:03:00.000Z',
      '2026-11-10T02:01:00.000Z'
    ]);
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

  test('uses _id_ index across all 4 $lookup joins without matching null/invalid IDs on 2,000 events with matches at the oldest tail', async () => {
    await connection.collection('users').insertOne({ _id: null, displayName: 'Khách Null', roles: ['CUSTOMER'], state: 'ACTIVE' });
    await connection.collection('bookings').insertOne({ _id: null, bookingCode: 'NULL-CODE', customerId: null, state: 'ASSIGNED' });
    await connection.collection('visits').insertOne({ _id: null, bookingId: null, state: 'ASSIGNED', snapshots: { serviceName: 'Null', pets: [] } });

    try {
      const targetVisit = await seedAssignedVisit({
        customer: customerA,
        sitter: sitterA,
        startAt: new Date(nowMs + 20 * 60000)
      });
      const targetDisplayCode = `#${String(targetVisit.bookingId).slice(-8).toUpperCase()}`;

      const nullBookingVisitId = oid();
      await connection.collection('visits').insertOne({
        _id: nullBookingVisitId,
        bookingId: null,
        sitterId: sitterB._id,
        state: 'ASSIGNED',
        snapshots: { serviceName: 'Chăm sóc tại nhà', pets: [] }
      });
      const noiseBookingDocs = [];
      const noiseVisitDocs = [];
      for (let i = 0; i < 300; i += 1) {
        const bId = oid();
        const vId = oid();
        noiseBookingDocs.push({ _id: bId, customerId: customerB._id, state: 'ASSIGNED', createdAt: new Date(nowMs - 86400000) });
        noiseVisitDocs.push({
          _id: vId,
          bookingId: bId,
          sitterId: sitterB._id,
          state: 'ASSIGNED',
          startAt: new Date(nowMs + 30 * 60000),
          endAt: new Date(nowMs + 90 * 60000),
          snapshots: { serviceName: 'Chăm sóc tại nhà', pets: [] }
        });
      }
      await connection.collection('bookings').insertMany(noiseBookingDocs);
      await connection.collection('visits').insertMany(noiseVisitDocs);

      const baseMs = Date.parse('2026-11-01T00:00:00.000Z');
      const eventDocs = [];
      for (let i = 0; i < 25; i += 1) {
        eventDocs.push({
          type: 'VisitAccessNotesViewed',
          actorId: sitterA.userId,
          actorRole: 'PET_SITTER',
          visitId: String(targetVisit.visitId),
          at: new Date(baseMs + i * 1000)
        });
      }
      const nullEdgeCases = [
        { visitId: null, actorId: sitterA.userId },
        { visitId: '', actorId: sitterA.userId },
        { visitId: 'invalid-visit-id', actorId: sitterA.userId },
        { visitId: String(oid()), actorId: sitterA.userId },
        { visitId: String(nullBookingVisitId), actorId: null },
        { visitId: String(nullBookingVisitId), actorId: 'invalid-actor-id' },
        { visitId: String(noiseVisitDocs[0]._id), actorId: null },
        { visitId: String(noiseVisitDocs[1]._id), actorId: '' },
        { visitId: null, actorId: null },
        { visitId: String(oid()), actorId: null }
      ];
      for (let i = 0; i < nullEdgeCases.length; i += 1) {
        eventDocs.push({
          type: 'VisitAccessNotesViewed',
          ...nullEdgeCases[i],
          actorRole: 'PET_SITTER',
          at: new Date(baseMs + (25 + i) * 1000)
        });
      }
      for (let i = 0; i < 1965; i += 1) {
        eventDocs.push({
          type: 'VisitAccessNotesViewed',
          actorId: sitterB.userId,
          actorRole: 'PET_SITTER',
          visitId: String(noiseVisitDocs[i % noiseVisitDocs.length]._id),
          at: new Date(baseMs + (35 + i) * 1000)
        });
      }
      await connection.collection('employeescheduleevents').insertMany(eventDocs);

      // Must never join null/invalid IDs to _id: null documents
      const nullBookingSearch = await request(app)
        .get('/api/v1/employee-scheduling/access-note-audit')
        .query({ search: 'NULL-CODE' })
        .set('x-test-actor', admin.userId)
        .expect(200);
      expect(nullBookingSearch.body.data).toEqual({ items: [], nextCursor: null });

      const nullCustomerSearch = await request(app)
        .get('/api/v1/employee-scheduling/access-note-audit')
        .query({ search: 'Khách Null' })
        .set('x-test-actor', admin.userId)
        .expect(200);
      expect(nullCustomerSearch.body.data).toEqual({ items: [], nextCursor: null });

      // Must return all 25 matching rows at the oldest tail with stable cursor pagination (10 + 10 + 5)
      const collected = [];
      let cursor = '';
      const pageSizes = [];
      for (let i = 0; i < 5; i += 1) {
        const res = await request(app)
          .get('/api/v1/employee-scheduling/access-note-audit')
          .query({ search: targetDisplayCode, limit: 10, ...(cursor ? { cursor } : {}) })
          .set('x-test-actor', admin.userId)
          .expect(200);
        pageSizes.push(res.body.data.items.length);
        collected.push(...res.body.data.items);
        cursor = res.body.data.nextCursor;
        if (!cursor) break;
      }
      expect(pageSizes).toEqual([10, 10, 5]);
      expect(cursor).toBeNull();
      expect(new Set(collected.map(row => row.id)).size).toBe(25);
      expect(collected.every(row => row.booking?.code === targetDisplayCode)).toBe(true);

      // Capture exact search aggregation pipeline and assert all 4 $lookup stages use _id_ index with 0 collection scans
      const EmployeeScheduleEvent = connection.models.EmployeeScheduleEvent;
      let capturedPipeline = null;
      const origAggregate = EmployeeScheduleEvent.aggregate.bind(EmployeeScheduleEvent);
      EmployeeScheduleEvent.aggregate = (pipeline, ...rest) => {
        if (!capturedPipeline) capturedPipeline = pipeline;
        return origAggregate(pipeline, ...rest);
      };
      try {
        await request(app)
          .get('/api/v1/employee-scheduling/access-note-audit')
          .query({ search: targetDisplayCode, limit: 25 })
          .set('x-test-actor', admin.userId)
          .expect(200);
      } finally {
        EmployeeScheduleEvent.aggregate = origAggregate;
      }
      expect(Array.isArray(capturedPipeline)).toBe(true);

      const explain = await connection.collection('employeescheduleevents')
        .aggregate(capturedPipeline, { maxTimeMS: 10000, allowDiskUse: false })
        .explain('executionStats');
      const lookupStages = (explain.stages ?? []).filter(stage => stage.$lookup);
      expect(lookupStages).toHaveLength(4);
      for (const stage of lookupStages) {
        expect(stage.collectionScans).toBe(0);
        expect(stage.indexesUsed).toEqual(['_id_']);
        expect(stage.totalDocsExamined).toBeLessThanOrEqual(2000);
      }
    } finally {
      await connection.collection('users').deleteOne({ _id: null });
      await connection.collection('bookings').deleteOne({ _id: null });
      await connection.collection('visits').deleteOne({ _id: null });
    }
  });
});
