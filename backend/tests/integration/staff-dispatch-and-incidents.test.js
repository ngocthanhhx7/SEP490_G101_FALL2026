import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { createHash } from 'node:crypto';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import request from 'supertest';
import { employeeSchedulingRuntimeModule } from '../../src/routes/employee-scheduling.routes.js';
import { financeSourceRuntime } from '../../src/routes/finance-source-runtime.js';
import { errorHandler, notFound, requestId } from '../../src/middlewares/http.js';
import { provisionFinanceSources } from '../../src/services/settlements/source-provisioning.js';
import { provisionEmployeeScheduling } from '../../src/services/employee-scheduling/scheduling-storage.service.js';

const oid = () => new mongoose.Types.ObjectId();
const NOW = Date.parse('2026-12-06T09:00:00Z');
const MINUTE = 60000;
const HOUR = 3600000;
const DAY = 24 * HOUR;

const customerId = oid();
const sitterId = oid();
const staffId = oid();
const adminId = oid();

let replica;
let connection;
let app;

const PNG_BYTES = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082',
  'hex'
);
const PNG_DIGEST = createHash('sha256').update(PNG_BYTES).digest('hex');

const actors = {
  customer: { userId: String(customerId), roles: ['CUSTOMER'], state: 'ACTIVE' },
  sitter: { userId: String(sitterId), roles: ['PET_SITTER'], state: 'ACTIVE' },
  staff: { userId: String(staffId), roles: ['STAFF'], state: 'ACTIVE' },
  admin: { userId: String(adminId), roles: ['ADMIN'], state: 'ACTIVE' }
};

const sessionService = {
  async authenticate(req) {
    const found = actors[req.get('x-test-actor')];
    return found ? { ...found, expiresAt: NOW + 60000 } : null;
  },
  verifyCsrf: async () => true
};

const mediaStore = new Map();
const privateMediaPort = {
  async upload({ storageRef, body, contentType }) {
    mediaStore.set(storageRef, { body: Buffer.from(body), contentType });
  },
  async read({ storageRef }) {
    const found = mediaStore.get(storageRef);
    if (!found) throw new Error('NOT_FOUND');
    return found;
  }
};

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'pwc_group2_test' }).asPromise();
  await provisionFinanceSources(connection);
  await provisionEmployeeScheduling(connection);

  const db = connection.db;
  await db.collection('users').insertMany([
    { _id: customerId, displayName: 'Nguyễn Minh Hương', roles: ['CUSTOMER'], state: 'ACTIVE', authEpoch: 0 },
    { _id: sitterId, displayName: 'Trần Quang Sitter', roles: ['PET_SITTER'], state: 'ACTIVE', authEpoch: 0 },
    { _id: staffId, displayName: 'Lê Nhân Viên', roles: ['STAFF'], state: 'ACTIVE', authEpoch: 0 },
    { _id: adminId, displayName: 'Phạm Quản Trị', roles: ['ADMIN'], state: 'ACTIVE', authEpoch: 0 }
  ]);
  await db.collection('sitterstatuses').insertOne({
    _id: oid(), userId: sitterId, status: 'ACTIVE', schedulingGuardVersion: 0
  });

  app = express();
  app.use(requestId, express.json());
  const config = {
    auth: {
      enabled: true,
      tokenSecret: 'group2-test-token-secret-32-bytes!!!!',
      csrfSecret: 'group2-test-csrf-secret-32-bytes!!!!!'
    }
  };
  const env = {
    EMPLOYEE_SCHEDULING_ENABLED: 'true',
    FINANCE_SOURCES_ENABLED: 'true',
    R2_ENABLED: 'true',
    R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
    R2_BUCKET: 'pwc-synthetic-bucket',
    R2_ACCESS_KEY_ID: 'fedcba9876543210fedcba9876543210',
    R2_SECRET_ACCESS_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
  };
  const sched = employeeSchedulingRuntimeModule({
    config,
    connection,
    env,
    clock: () => NOW,
    sessionService,
    coverageAreas: [{ code: 'HN-CG', label: 'Cầu Giấy', active: true }]
  });
  const finance = financeSourceRuntime({
    config,
    connection,
    ports: { privateMedia: privateMediaPort },
    env,
    clock: () => NOW,
    sessionService
  });
  app.use(sched.mount, sched.router);
  app.use('/api/v1', finance.router);
  app.use(notFound, errorHandler(() => {}));
}, 600000);

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
}, 30000);

async function seedBookingVisit({ code, state = 'ASSIGNED', startAt, endAt, assignedSitter = sitterId }) {
  const bookingId = oid();
  const visitId = oid();
  await connection.db.collection('bookings').insertOne({
    _id: bookingId,
    bookingCode: code,
    customerId,
    state: 'ASSIGNED',
    carePlanState: 'APPROVED',
    paymentMode: 'PREPAY',
    paymentState: 'PAID',
    visitIds: [visitId],
    originalVisitCount: 1,
    careVisitCount: 1,
    version: 0
  });
  await connection.db.collection('visits').insertOne({
    _id: visitId,
    bookingId,
    customerId,
    sitterId: assignedSitter,
    state,
    startAt,
    endAt,
    checkInAt: null,
    checkOutAt: null,
    areaCode: 'HN-CG',
    snapshots: {
      serviceName: 'Chăm sóc tại nhà',
      serviceScope: 'HOME_CARE',
      pets: [{ name: 'Bông' }],
      baseVnd: 200000,
      surchargeVnd: 0,
      discountVnd: 0,
      employeeServiceNetVnd: 200000
    },
    version: 0
  });
  return { bookingId: String(bookingId), visitId: String(visitId) };
}

describe('Group 2 — Late highlight (IT-N34), Incident notification (IT-N18), Incident List & R2 evidence (ST3-17)', () => {
  test('IT-LVA-01 (IT-N34): Marks visit as late at exact 15 minutes past start on Today and All tabs', async () => {
    const exact15 = await seedBookingVisit({
      code: 'BK-LATE-15M',
      state: 'ASSIGNED',
      startAt: new Date(NOW - 15 * MINUTE),
      endAt: new Date(NOW + 45 * MINUTE)
    });
    const at14 = await seedBookingVisit({
      code: 'BK-LATE-14M',
      state: 'ASSIGNED',
      startAt: new Date(NOW - 14 * MINUTE),
      endAt: new Date(NOW + 46 * MINUTE)
    });

    const dispatchRes = await request(app)
      .get('/api/v1/employee-scheduling/dispatch')
      .set('x-test-actor', 'staff')
      .expect(200);
    expect(dispatchRes.body.data.today.summary.late).toBe(1);
    const today15 = dispatchRes.body.data.today.items.find(row => row.id === exact15.visitId);
    const today14 = dispatchRes.body.data.today.items.find(row => row.id === at14.visitId);
    expect(today15.late).toBe(true);
    expect(today14.late).toBe(false);

    const allRes = await request(app)
      .get('/api/v1/employee-scheduling/visit-board?tab=all')
      .set('x-test-actor', 'staff')
      .expect(200);
    const all15 = allRes.body.data.items.find(row => row.id === exact15.visitId);
    const all14 = allRes.body.data.items.find(row => row.id === at14.visitId);
    expect(all15.late).toBe(true);
    expect(all14.late).toBe(false);
  });

  test('IT-FE15-UC47-06 (IT-N18): Reporting an incident notifies Staff & Admin in Vietnamese with type and incident code, no MSG/GBR codes, and supports R2 evidence read', async () => {
    const { visitId } = await seedBookingVisit({
      code: 'BK-INC-N18',
      state: 'ASSIGNED',
      startAt: new Date(NOW - 5 * MINUTE),
      endAt: new Date(NOW + 55 * MINUTE)
    });

    const mediaId = 'a'.repeat(64);
    const storageRef = `private-images/${mediaId}`;
    mediaStore.set(storageRef, { body: PNG_BYTES, contentType: 'image/png' });
    await connection.db.collection('privateimages').insertOne({
      _id: mediaId,
      ownerId: sitterId,
      state: 'READY',
      storageRef,
      contentType: 'image/png',
      contentDigest: PNG_DIGEST,
      byteLength: PNG_BYTES.length,
      createdAt: new Date(NOW - MINUTE)
    });

    const created = await request(app)
      .post('/api/v1/incidents')
      .set('Host', '127.0.0.1')
      .set('Origin', 'http://127.0.0.1')
      .set('x-test-actor', 'sitter')
      .set('X-CSRF-Token', 'synthetic-csrf')
      .set('Idempotency-Key', 'inc-report-n18-001')
      .send({
        visitId,
        category: 'HEALTH_OBSERVATION',
        urgency: 'URGENT',
        severity: 'HIGH',
        description: 'Thú cưng có dấu hiệu mệt và nôn nhẹ.',
        evidenceRefs: [{ mediaId, kind: 'INCIDENT' }]
      })
      .expect(201);

    const incidentId = created.body.data.id;
    const code = created.body.data.incident.code;
    expect(code).toMatch(/^SC-/);

    const staffNotices = await connection.db.collection('notifications').find({
      eventType: 'IncidentReported',
      recipientId: { $in: [String(staffId), String(adminId)] },
      deepLink: `/cases/${incidentId}`
    }).toArray();
    expect(staffNotices).toHaveLength(2);
    for (const notice of staffNotices) {
      expect(notice.channel).toBe('IN_APP');
      expect(notice.message).toContain(code);
      expect(notice.message).toContain('Thú cưng ốm hoặc bị thương');
      expect(notice.message).not.toMatch(/\b(MSG|GBR)[0-9-]/i);
    }

    // R2/private media read verification for ST3-17
    const photoRes = await request(app)
      .get(`/api/v1/cases/${incidentId}/evidence/${mediaId}/content`)
      .set('x-test-actor', 'staff')
      .expect(200);
    expect(photoRes.headers['content-type']).toContain('image/png');
    expect(Buffer.compare(photoRes.body, PNG_BYTES)).toBe(0);
  });

  test('ST-CAS-01 (ST3-17): Incident List returns 20/page, tab counts, unresolved-first, >3d overdue flag, category filter, and free-text search', async () => {
    await connection.db.collection('cases').deleteMany({ kind: 'INCIDENT' });

    const { bookingId, visitId } = await seedBookingVisit({
      code: 'BK-ST317-99',
      state: 'ASSIGNED',
      startAt: new Date(NOW - 10 * MINUTE),
      endAt: new Date(NOW + 50 * MINUTE)
    });

    const docs = [];
    // 1. Overdue OPEN incident (5 days old, ACCESS)
    const overdueId = oid();
    docs.push({
      _id: overdueId,
      id: String(overdueId),
      code: 'SC-OVERDUE-001',
      kind: 'INCIDENT',
      visitId,
      bookingId: new mongoose.Types.ObjectId(bookingId),
      customerId: String(customerId),
      sitterId: String(sitterId),
      category: 'ACCESS',
      severity: 'HIGH',
      urgency: 'URGENT',
      state: 'OPEN',
      description: 'Không vào được nhà khách đã 5 ngày.',
      evidenceRefs: [],
      timeline: [{ type: 'INCIDENT_REPORTED', note: 'Không vào được nhà', occurredAt: new Date(NOW - 5 * DAY).toISOString(), actorId: String(sitterId), actorRole: 'PET_SITTER' }],
      createdAt: new Date(NOW - 5 * DAY).toISOString(),
      openedAt: new Date(NOW - 5 * DAY).toISOString(),
      version: 0
    });

    // 2. 10 UNDER_REVIEW (PROPERTY) + 12 RESOLVED (OTHER) = 23 total incidents
    for (let i = 0; i < 10; i++) {
      const cid = oid();
      const ts = new Date(NOW - (2 * HOUR) - i * MINUTE).toISOString();
      docs.push({
        _id: cid,
        id: String(cid),
        code: `SC-REV-${String(i + 1).padStart(3, '0')}`,
        kind: 'INCIDENT',
        visitId,
        bookingId: new mongoose.Types.ObjectId(bookingId),
        customerId: String(customerId),
        sitterId: String(sitterId),
        category: 'PROPERTY',
        severity: 'MEDIUM',
        urgency: 'ROUTINE',
        state: 'UNDER_REVIEW',
        description: `Sự cố đang xử lý số ${i + 1}`,
        evidenceRefs: [],
        timeline: [{ type: 'INCIDENT_REPORTED', note: 'Báo cáo', occurredAt: ts, actorId: String(customerId), actorRole: 'CUSTOMER' }],
        createdAt: ts,
        openedAt: ts,
        version: 0
      });
    }
    for (let i = 0; i < 12; i++) {
      const cid = oid();
      const ts = new Date(NOW - (10 * MINUTE) - i * MINUTE).toISOString();
      docs.push({
        _id: cid,
        id: String(cid),
        code: `SC-RES-${String(i + 1).padStart(3, '0')}`,
        kind: 'INCIDENT',
        visitId,
        bookingId: new mongoose.Types.ObjectId(bookingId),
        customerId: String(customerId),
        sitterId: String(sitterId),
        category: 'OTHER',
        severity: 'LOW',
        urgency: 'ROUTINE',
        state: i === 0 ? 'CLOSED' : 'RESOLVED',
        description: `Sự cố đã xử lý số ${i + 1}`,
        evidenceRefs: [],
        timeline: [{ type: 'INCIDENT_REPORTED', note: 'Báo cáo', occurredAt: ts, actorId: String(sitterId), actorRole: 'PET_SITTER' }],
        createdAt: ts,
        openedAt: ts,
        version: 1
      });
    }
    await connection.db.collection('cases').insertMany(docs);

    // Page 1: 20 items, unresolved first, tab counts present
    const page1 = await request(app)
      .get('/api/v1/incidents')
      .set('x-test-actor', 'staff')
      .expect(200);
    expect(page1.body.data.items).toHaveLength(20);
    expect(page1.body.data.nextCursor).toBeTruthy();
    expect(page1.body.data.counts).toEqual({
      open: 1,
      underReview: 10,
      resolved: 12,
      all: 23
    });

    // Unresolved (11 items) come before resolved (9 items on page 1)
    const first11States = page1.body.data.items.slice(0, 11).map(row => row.state);
    expect(first11States.every(s => ['OPEN', 'UNDER_REVIEW'].includes(s))).toBe(true);
    const next9States = page1.body.data.items.slice(11).map(row => row.state);
    expect(next9States.every(s => ['RESOLVED', 'CLOSED'].includes(s))).toBe(true);

    // Overdue incident has >3 days indicator and enriched fields
    const overdueRow = page1.body.data.items.find(row => row.code === 'SC-OVERDUE-001');
    expect(overdueRow).toMatchObject({
      code: 'SC-OVERDUE-001',
      overdueOver3Days: true,
      booking: { code: 'BK-ST317-99' },
      customer: { displayName: 'Nguyễn Minh Hương' },
      sitter: { displayName: 'Trần Quang Sitter' },
      reporter: { displayName: 'Trần Quang Sitter', role: 'PET_SITTER' }
    });
    expect(overdueRow.openDays).toBeGreaterThanOrEqual(5);

    // Page 2 returns remaining 3 items without duplicates
    const page2 = await request(app)
      .get(`/api/v1/incidents?cursor=${encodeURIComponent(page1.body.data.nextCursor)}`)
      .set('x-test-actor', 'staff')
      .expect(200);
    expect(page2.body.data.items).toHaveLength(3);
    expect(page2.body.data.nextCursor).toBeNull();
    const seen = new Set([...page1.body.data.items, ...page2.body.data.items].map(r => r.id));
    expect(seen.size).toBe(23);

    // Free-text search by incident code, booking code, customer name, sitter name
    for (const q of ['SC-OVERDUE-001', 'BK-ST317-99', 'Minh Hương', 'Quang Sitter']) {
      const res = await request(app)
        .get(`/api/v1/incidents?search=${encodeURIComponent(q)}`)
        .set('x-test-actor', 'staff')
        .expect(200);
      expect(res.body.data.items.length).toBeGreaterThanOrEqual(1);
    }

    // Category filter (ACCESS -> 1 item)
    const accessOnly = await request(app)
      .get('/api/v1/incidents?category=ACCESS')
      .set('x-test-actor', 'staff')
      .expect(200);
    expect(accessOnly.body.data.items).toHaveLength(1);
    expect(accessOnly.body.data.items[0].code).toBe('SC-OVERDUE-001');

    // Tab RESOLVED includes both RESOLVED and CLOSED (12 items)
    const resolvedTab = await request(app)
      .get('/api/v1/incidents?tab=RESOLVED')
      .set('x-test-actor', 'staff')
      .expect(200);
    expect(resolvedTab.body.data.items).toHaveLength(12);
  });
});
