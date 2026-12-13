import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { Types } from 'mongoose';
import request from 'supertest';
import { connectDatabase } from '../../src/config/database.js';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/environment.js';
import { createSessionService } from '../../src/services/session.service.js';
import { createContactCrypto } from '../../src/services/contact-crypto.service.js';
import { identityModels } from '../../src/models/identity.model.js';
import { userModel } from '../../src/models/user.model.js';
import { provisionFinanceSources } from '../../src/services/settlements/source-provisioning.js';
import { createSchedulingNotifications } from '../../src/services/notifications/scheduling-notifications.service.js';
import { createVisitRemindersService } from '../../src/services/employee-scheduling/visit-reminders.service.js';

let replica;
let connection;
let app;
let config;
let sessions;
let contactCrypto;
let staffUser;
let adminUser;
let customerA;
let customerB;
let sitterUser;

const base = { Host: '127.0.0.1', Origin: 'http://127.0.0.1' };
const env = {
  NODE_ENV: 'test',
  AUTH_ENABLED: 'true',
  BOOKING_CHECKOUT_ENABLED: 'true',
  FINANCE_SOURCES_ENABLED: 'true',
  SESSION_TOKEN_SECRET: 'a'.repeat(48),
  SESSION_CSRF_SECRET: 'b'.repeat(48),
  OTP_HMAC_SECRET: 'c'.repeat(48),
  CONTACT_LOOKUP_SECRET: 'd'.repeat(48),
  CONTACT_ENCRYPTION_KEY: 'e'.repeat(32)
};

const cookieFor = session => ({ ...base, Cookie: `pwc_session=${session.token}` });
const col = name => connection.db.collection(name);

async function makeUser({ displayName, roles, phone }) {
  const User = userModel(connection);
  const { Contact } = identityModels(connection);
  const user = await User.create({
    displayName,
    roles,
    state: 'ACTIVE'
  });
  if (phone) {
    const { lookupKey } = contactCrypto.lookup('PHONE', phone);
    await Contact.create({
      userId: user._id,
      channel: 'PHONE',
      state: 'VERIFIED',
      lookupKey,
      canonicalCiphertext: contactCrypto.encrypt(phone),
      verifiedAt: new Date()
    });
  }
  const issued = await connection.transaction(session => sessions.issueInTransaction(user, session));
  return { id: String(user._id), oid: user._id, displayName, token: issued.token, csrfToken: issued.csrfToken };
}

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  config = loadConfig({ ...env, MONGO_URI: replica.getUri(), MONGO_DB: 'pwc_staff_bookings_notif_test' });
  connection = await connectDatabase(config);
  await provisionFinanceSources(connection);
  sessions = createSessionService({
    connection,
    tokenSecret: config.auth.tokenSecret,
    csrfSecret: config.auth.csrfSecret
  });
  contactCrypto = createContactCrypto({
    lookupSecret: config.auth.contactLookupSecret,
    encryptionKey: config.auth.contactEncryptionKey
  });
  app = createApp({ config, connection, env: { ...env, MONGO_URI: replica.getUri(), MONGO_DB: 'pwc_staff_bookings_notif_test' }, lifecycle: { draining: false } });
  for (const model of Object.values(connection.models)) {
    await model.createCollection();
  }
  staffUser = await makeUser({ displayName: 'Nhân viên Điều phối', roles: ['STAFF'] });
  adminUser = await makeUser({ displayName: 'Quản trị Hệ thống', roles: ['ADMIN'] });
  customerA = await makeUser({ displayName: 'Nguyễn Minh Anh', roles: ['CUSTOMER'], phone: '+84912345678' });
  customerB = await makeUser({ displayName: 'Trần Quốc Bảo', roles: ['CUSTOMER'], phone: '+84987654321' });
  sitterUser = await makeUser({ displayName: 'Lê Thu Hà', roles: ['PET_SITTER'] });
}, 120000);

beforeEach(async () => {
  for (const name of ['bookings', 'visits', 'notifications', 'employeevisitoffers']) {
    await col(name).deleteMany({});
  }
});

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
}, 30000);

describe('IT-N03: GET /api/v1/staff/bookings', () => {
  async function seedBookings() {
    const b1Id = new Types.ObjectId('675000000000000000000001');
    const b2Id = new Types.ObjectId('675000000000000000000002');
    const b3Id = new Types.ObjectId('675000000000000000000003');
    const hiddenId = new Types.ObjectId('675000000000000000000004');
    const v1 = new Types.ObjectId();
    const v2 = new Types.ObjectId();
    const v3 = new Types.ObjectId();

    await col('bookings').insertMany([
      {
        _id: b1Id,
        bookingCode: 'BK-2026-0001',
        customerId: customerA.oid,
        state: 'AWAITING_PAYMENT',
        paymentMode: 'PREPAY',
        paymentState: 'UNPAID',
        paymentDeadlineAt: new Date('2026-12-10T02:15:00Z'),
        visitIds: [v1],
        createdAt: new Date('2026-12-10T02:00:00Z'),
        checkoutSnapshot: {
          customerVisits: [{
            _id: v1,
            startAt: new Date('2026-12-11T02:00:00Z'),
            endAt: new Date('2026-12-11T03:00:00Z'),
            snapshots: { serviceName: 'Chăm sóc tại nhà', careMinutes: 60, pets: [{ name: 'Milo' }] }
          }]
        }
      },
      {
        _id: b2Id,
        bookingCode: 'BK-2026-0002',
        customerId: customerB.oid,
        state: 'ASSIGNED',
        paymentMode: 'PREPAY',
        paymentState: 'PAID',
        visitIds: [v2],
        createdAt: new Date('2026-12-10T03:00:00Z'),
        checkoutSnapshot: {
          customerVisits: [{
            _id: v2,
            startAt: new Date('2026-12-12T07:00:00Z'),
            endAt: new Date('2026-12-12T07:30:00Z'),
            snapshots: { serviceName: 'Dắt chó đi dạo', careMinutes: 30, pets: [{ name: 'Bơ' }] }
          }]
        }
      },
      {
        _id: b3Id,
        bookingCode: 'BK-2026-0003',
        customerId: customerA.oid,
        state: 'CANCELLED',
        paymentMode: 'PREPAY',
        paymentState: 'PAID',
        visitIds: [v3],
        createdAt: new Date('2026-12-10T04:00:00Z'),
        checkoutSnapshot: {
          customerVisits: [{
            _id: v3,
            startAt: new Date('2026-12-15T01:00:00Z'),
            endAt: new Date('2026-12-15T02:00:00Z'),
            snapshots: { serviceName: 'Trông giữ theo ngày', careMinutes: 60, pets: [{ name: 'Miu' }] }
          }]
        }
      },
      {
        _id: hiddenId,
        bookingCode: 'BK-HIDDEN-0004',
        customerId: customerA.oid,
        state: 'CANCELLED',
        counterProfileHidden: true,
        visitIds: [],
        createdAt: new Date('2026-12-10T05:00:00Z')
      }
    ]);

    await col('visits').insertMany([
      {
        _id: v1, bookingId: b1Id, customerId: customerA.oid, state: 'SCHEDULED',
        startAt: new Date('2026-12-11T02:00:00Z'), endAt: new Date('2026-12-11T03:00:00Z'),
        snapshots: { serviceName: 'Chăm sóc tại nhà', careMinutes: 60, pets: [{ name: 'Milo' }] }
      },
      {
        _id: v2, bookingId: b2Id, customerId: customerB.oid, sitterId: sitterUser.oid, state: 'ASSIGNED',
        startAt: new Date('2026-12-12T07:00:00Z'), endAt: new Date('2026-12-12T07:30:00Z'),
        snapshots: { serviceName: 'Dắt chó đi dạo', careMinutes: 30, pets: [{ name: 'Bơ' }] }
      },
      {
        _id: v3, bookingId: b3Id, customerId: customerA.oid, state: 'CANCELLED',
        cancellationFeeVnd: 0, cancellationReason: 'Khách yêu cầu huỷ sớm',
        startAt: new Date('2026-12-15T01:00:00Z'), endAt: new Date('2026-12-15T02:00:00Z'),
        snapshots: { serviceName: 'Trông giữ theo ngày', careMinutes: 60, pets: [{ name: 'Miu' }] }
      }
    ]);
    return { b1Id, b2Id, b3Id };
  }

  test('enforces role access (401 guest, 403 customer/sitter, 200 staff/admin)', async () => {
    await request(app).get('/api/v1/staff/bookings').set(base).expect(401);
    await request(app).get('/api/v1/staff/bookings').set(cookieFor(customerA)).expect(403);
    await request(app).get('/api/v1/staff/bookings').set(cookieFor(sitterUser)).expect(403);
    await request(app).get('/api/v1/staff/bookings').set(cookieFor(staffUser)).expect(200);
    await request(app).get('/api/v1/staff/bookings').set(cookieFor(adminUser)).expect(200);
  });

  test('lists newest first with cursor pagination, search by name/phone/code, date and state filters', async () => {
    const { b1Id, b2Id, b3Id } = await seedBookings();

    const firstPage = await request(app)
      .get('/api/v1/staff/bookings?limit=2')
      .set(cookieFor(staffUser))
      .expect(200);
    expect(firstPage.body.data.items.map(item => item.id)).toEqual([String(b3Id), String(b2Id)]);
    expect(firstPage.body.data.items[0]).toMatchObject({
      bookingCode: 'BK-2026-0003',
      customerName: 'Nguyễn Minh Anh',
      serviceName: 'Trông giữ theo ngày',
      durationMinutes: 60,
      petNames: ['Miu'],
      visitCount: 1,
      state: 'CANCELLED',
      closeReason: 'Khách yêu cầu huỷ sớm'
    });
    expect(firstPage.body.data.nextCursor).toBeTruthy();

    const secondPage = await request(app)
      .get('/api/v1/staff/bookings?limit=2&cursor=' + encodeURIComponent(firstPage.body.data.nextCursor))
      .set(cookieFor(staffUser))
      .expect(200);
    expect(secondPage.body.data.items.map(item => item.id)).toEqual([String(b1Id)]);
    expect(secondPage.body.data.items[0].paymentDeadlineAt).toBe('2026-12-10T02:15:00.000Z');
    expect(secondPage.body.data.nextCursor).toBeNull();

    const byName = await request(app)
      .get('/api/v1/staff/bookings?search=' + encodeURIComponent('Quốc Bảo'))
      .set(cookieFor(staffUser))
      .expect(200);
    expect(byName.body.data.items.map(item => item.id)).toEqual([String(b2Id)]);

    const byPhone = await request(app)
      .get('/api/v1/staff/bookings?search=0912345678')
      .set(cookieFor(staffUser))
      .expect(200);
    expect(byPhone.body.data.items.map(item => item.id)).toEqual([String(b3Id), String(b1Id)]);

    const byCode = await request(app)
      .get('/api/v1/staff/bookings?search=BK-2026-0002')
      .set(cookieFor(staffUser))
      .expect(200);
    expect(byCode.body.data.items.map(item => item.id)).toEqual([String(b2Id)]);

    const shortCode = String(b1Id).slice(-8).toUpperCase();
    for (const queryCode of [`#${shortCode}`, shortCode, shortCode.toLowerCase()]) {
      const byDerivedCode = await request(app)
        .get('/api/v1/staff/bookings?search=' + encodeURIComponent(queryCode))
        .set(cookieFor(staffUser))
        .expect(200);
      expect(byDerivedCode.body.data.items.map(item => item.id)).toEqual([String(b1Id)]);

      const byDerivedCodeUnified = await request(app)
        .get('/api/v1/staff/bookings?sortBy=startAt&search=' + encodeURIComponent(queryCode))
        .set(cookieFor(staffUser))
        .expect(200);
      expect(byDerivedCodeUnified.body.data.items.map(item => item.id)).toEqual([String(b1Id)]);
    }

    const noExplicitCodeId = new Types.ObjectId('6750000000000000000000aa');
    await col('bookings').insertOne({
      _id: noExplicitCodeId,
      customerId: customerB.oid,
      state: 'DISPATCH_PENDING',
      paymentMode: 'PREPAY',
      paymentState: 'PAID',
      visitIds: [],
      createdAt: new Date('2026-12-10T05:00:00Z'),
      checkoutSnapshot: {
        customerVisits: [{
          _id: new Types.ObjectId(),
          startAt: new Date('2026-12-13T02:00:00Z'),
          endAt: new Date('2026-12-13T03:00:00Z'),
          snapshots: { serviceName: 'Chăm sóc tại nhà', careMinutes: 60, pets: [{ name: 'Bơ' }] }
        }]
      }
    });
    const derivedOnlyCode = String(noExplicitCodeId).slice(-8).toUpperCase();
    for (const queryCode of [`#${derivedOnlyCode}`, derivedOnlyCode, derivedOnlyCode.toLowerCase()]) {
      const foundUnified = await request(app)
        .get('/api/v1/staff/bookings?sortBy=startAt&search=' + encodeURIComponent(queryCode))
        .set(cookieFor(staffUser))
        .expect(200);
      expect(foundUnified.body.data.items.map(item => item.id)).toEqual([String(noExplicitCodeId)]);
    }
    await col('bookings').deleteOne({ _id: noExplicitCodeId });

    const byDateRange = await request(app)
      .get('/api/v1/staff/bookings?from=2026-12-11&to=2026-12-12')
      .set(cookieFor(staffUser))
      .expect(200);
    expect(byDateRange.body.data.items.map(item => item.id)).toEqual([String(b2Id), String(b1Id)]);

    const byState = await request(app)
      .get('/api/v1/staff/bookings?state=AWAITING_PAYMENT')
      .set(cookieFor(staffUser))
      .expect(200);
    expect(byState.body.data.items.map(item => item.id)).toEqual([String(b1Id)]);

    await request(app)
      .get('/api/v1/staff/bookings?from=2026-12-15&to=2026-12-11')
      .set(cookieFor(staffUser))
      .expect(422);
  });

  test('date filter handles >500 rescheduled visits without dropping newest booking, excludes stale snapshot dates, and paginates stably', async () => {
    const baseHex = '67600000000000000000';
    const bookingDocs = [];
    const visitDocs = [];
    const oldDate = new Date('2026-12-10T02:00:00Z');
    const oldEnd = new Date('2026-12-10T03:00:00Z');
    const targetDate = new Date('2026-12-20T02:00:00Z');
    const targetEnd = new Date('2026-12-20T03:00:00Z');

    // 1 legacy snapshot-only booking (no live visit docs) on targetDate — oldest _id
    const legacyId = new Types.ObjectId(`${baseHex}0000`);
    bookingDocs.push({
      _id: legacyId,
      bookingCode: 'LEGACY-SNAP-001',
      customerId: customerA.oid,
      state: 'CONFIRMED',
      paymentMode: 'PREPAY',
      paymentState: 'PAID',
      visitIds: [],
      createdAt: new Date('2026-12-01T00:00:00Z'),
      checkoutSnapshot: {
        customerVisits: [{
          _id: new Types.ObjectId(),
          startAt: targetDate,
          endAt: targetEnd,
          snapshots: { serviceName: 'Chăm sóc tại nhà', careMinutes: 60, pets: [{ name: 'Miu' }] }
        }]
      }
    });

    // 501 bookings rescheduled from oldDate (snapshot) to targetDate (live visit)
    const expectedIds = [];
    for (let i = 0; i < 501; i += 1) {
      const bookingId = new Types.ObjectId(`${baseHex}${String(i + 1).padStart(4, '0')}`);
      const visitId = new Types.ObjectId();
      expectedIds.push(String(bookingId));
      bookingDocs.push({
        _id: bookingId,
        bookingCode: `REVIEW-${String(i).padStart(3, '0')}`,
        customerId: customerB.oid,
        state: 'ASSIGNED',
        paymentMode: 'PREPAY',
        paymentState: 'PAID',
        visitIds: [visitId],
        createdAt: new Date(Date.parse('2026-12-02T00:00:00Z') + i * 1000),
        checkoutSnapshot: {
          customerVisits: [{
            _id: visitId,
            startAt: oldDate,
            endAt: oldEnd,
            snapshots: { serviceName: 'Dắt chó đi dạo', careMinutes: 30, pets: [{ name: 'Bơ' }] }
          }]
        }
      });
      visitDocs.push({
        _id: visitId,
        bookingId,
        customerId: customerB.oid,
        sitterId: sitterUser.oid,
        state: 'ASSIGNED',
        startAt: targetDate,
        endAt: targetEnd,
        snapshots: { serviceName: 'Dắt chó đi dạo', careMinutes: 30, pets: [{ name: 'Bơ' }] }
      });
    }

    // 1 booking with SUPERSEDED visit on oldDate and live visit on 2026-12-21
    const supersededBookingId = new Types.ObjectId(`${baseHex}0999`);
    const oldVisitId = new Types.ObjectId();
    const liveVisitId = new Types.ObjectId();
    bookingDocs.push({
      _id: supersededBookingId,
      bookingCode: 'RESCHED-SUP-001',
      customerId: customerA.oid,
      state: 'ASSIGNED',
      paymentMode: 'PREPAY',
      paymentState: 'PAID',
      visitIds: [liveVisitId],
      createdAt: new Date('2026-12-03T00:00:00Z'),
      checkoutSnapshot: {
        customerVisits: [{
          _id: oldVisitId,
          startAt: oldDate,
          endAt: oldEnd,
          snapshots: { serviceName: 'Chăm sóc tại nhà', careMinutes: 60, pets: [{ name: 'Milo' }] }
        }]
      }
    });
    visitDocs.push(
      {
        _id: oldVisitId,
        bookingId: supersededBookingId,
        customerId: customerA.oid,
        state: 'SUPERSEDED',
        startAt: oldDate,
        endAt: oldEnd,
        snapshots: { serviceName: 'Chăm sóc tại nhà', careMinutes: 60, pets: [{ name: 'Milo' }] }
      },
      {
        _id: liveVisitId,
        bookingId: supersededBookingId,
        customerId: customerA.oid,
        sitterId: sitterUser.oid,
        state: 'ASSIGNED',
        startAt: new Date('2026-12-21T02:00:00Z'),
        endAt: new Date('2026-12-21T03:00:00Z'),
        snapshots: { serviceName: 'Chăm sóc tại nhà', careMinutes: 60, pets: [{ name: 'Milo' }] }
      }
    );

    await col('bookings').insertMany(bookingDocs);
    await col('visits').insertMany(visitDocs);

    // Query targetDate across all cursor pages (limit=50)
    const collected = [];
    let nextCursor = null;
    let pageCount = 0;
    do {
      const url = '/api/v1/staff/bookings?from=2026-12-20&to=2026-12-20&limit=50'
        + (nextCursor ? '&cursor=' + encodeURIComponent(nextCursor) : '');
      const res = await request(app).get(url).set(cookieFor(staffUser)).expect(200);
      collected.push(...res.body.data.items);
      nextCursor = res.body.data.nextCursor;
      pageCount += 1;
      expect(pageCount).toBeLessThanOrEqual(20);
    } while (nextCursor);

    // Page 1 must start with newest booking REVIEW-500, no duplicates, no dropped items
    expect(collected[0].bookingCode).toBe('REVIEW-500');
    expect(collected.at(-1).bookingCode).toBe('LEGACY-SNAP-001');
    expect(collected).toHaveLength(502);
    expect(new Set(collected.map(item => item.id)).size).toBe(502);
    expect(collected.map(item => item.id)).toEqual([...expectedIds.reverse(), String(legacyId)]);

    // Stale oldDate (2026-12-10) must NOT match any rescheduled booking or superseded visit
    const oldDateRes = await request(app)
      .get('/api/v1/staff/bookings?from=2026-12-10&to=2026-12-10')
      .set(cookieFor(staffUser))
      .expect(200);
    expect(oldDateRes.body.data.items).toEqual([]);

    // Live replacement visit on 2026-12-21 matches RESCHED-SUP-001
    const dec21Res = await request(app)
      .get('/api/v1/staff/bookings?from=2026-12-21&to=2026-12-21')
      .set(cookieFor(staffUser))
      .expect(200);
    expect(dec21Res.body.data.items.map(item => item.bookingCode)).toEqual(['RESCHED-SUP-001']);
  });

  test('name search handles >200 matching customers without truncation, paginates stably, combines with date/state, and escapes regex characters', async () => {
    const bulkUserIds = [];
    const bulkUsers = [];
    const baseUserHex = '67700000000000000000';
    for (let i = 0; i < 201; i += 1) {
      const uid = new Types.ObjectId(`${baseUserHex}${String(i).padStart(4, '0')}`);
      bulkUserIds.push(uid);
      bulkUsers.push({
        _id: uid,
        displayName: `Khách Trùng Tên ${String(i).padStart(3, '0')}`,
        roles: ['CUSTOMER'],
        state: 'ACTIVE'
      });
    }
    const regexUserId = new Types.ObjectId(`${baseUserHex}0900`);
    bulkUsers.push({
      _id: regexUserId,
      displayName: 'Lê (VIP) Hương',
      roles: ['CUSTOMER'],
      state: 'ACTIVE'
    });
    const pageUserIds = [
      new Types.ObjectId(`${baseUserHex}0901`),
      new Types.ObjectId(`${baseUserHex}0902`),
      new Types.ObjectId(`${baseUserHex}0903`)
    ];
    for (let i = 0; i < pageUserIds.length; i += 1) {
      bulkUsers.push({
        _id: pageUserIds[i],
        displayName: `Nhóm Phân Trang ${i + 1}`,
        roles: ['CUSTOMER'],
        state: 'ACTIVE'
      });
    }

    await col('users').insertMany(bulkUsers);

    const targetCustomer201 = bulkUserIds[200];
    const b201Id = new Types.ObjectId('677100000000000000000201');
    const v201Id = new Types.ObjectId();
    const regexBookingId = new Types.ObjectId('677100000000000000000900');
    const regexVisitId = new Types.ObjectId();

    const bookingsToInsert = [
      {
        _id: b201Id,
        bookingCode: 'BK-NAME-201',
        customerId: targetCustomer201,
        state: 'ASSIGNED',
        paymentMode: 'PREPAY',
        paymentState: 'PAID',
        visitIds: [v201Id],
        createdAt: new Date('2026-12-05T00:00:00Z'),
        checkoutSnapshot: {
          customerVisits: [{
            _id: v201Id,
            startAt: new Date('2026-12-22T02:00:00Z'),
            endAt: new Date('2026-12-22T03:00:00Z'),
            snapshots: { serviceName: 'Chăm sóc tại nhà', careMinutes: 60, pets: [{ name: 'Miu' }] }
          }]
        }
      },
      {
        _id: regexBookingId,
        bookingCode: 'BK-REGEX-001',
        customerId: regexUserId,
        state: 'COMPLETED',
        paymentMode: 'PREPAY',
        paymentState: 'PAID',
        visitIds: [regexVisitId],
        createdAt: new Date('2026-12-05T01:00:00Z'),
        checkoutSnapshot: {
          customerVisits: [{
            _id: regexVisitId,
            startAt: new Date('2026-12-23T02:00:00Z'),
            endAt: new Date('2026-12-23T03:00:00Z'),
            snapshots: { serviceName: 'Dắt chó đi dạo', careMinutes: 30, pets: [{ name: 'Bơ' }] }
          }]
        }
      }
    ];
    const visitsToInsert = [
      {
        _id: v201Id,
        bookingId: b201Id,
        customerId: targetCustomer201,
        sitterId: sitterUser.oid,
        state: 'ASSIGNED',
        startAt: new Date('2026-12-22T02:00:00Z'),
        endAt: new Date('2026-12-22T03:00:00Z'),
        snapshots: { serviceName: 'Chăm sóc tại nhà', careMinutes: 60, pets: [{ name: 'Miu' }] }
      },
      {
        _id: regexVisitId,
        bookingId: regexBookingId,
        customerId: regexUserId,
        sitterId: sitterUser.oid,
        state: 'COMPLETED',
        startAt: new Date('2026-12-23T02:00:00Z'),
        endAt: new Date('2026-12-23T03:00:00Z'),
        snapshots: { serviceName: 'Dắt chó đi dạo', careMinutes: 30, pets: [{ name: 'Bơ' }] }
      }
    ];

    // 3 matching customers x 3 bookings each = 9 bookings across multiple dates/states
    const expectedPageBookingIds = [];
    let seq = 1;
    for (let u = 0; u < pageUserIds.length; u += 1) {
      for (let k = 0; k < 3; k += 1) {
        const bid = new Types.ObjectId(`67720000000000000000${String(seq).padStart(4, '0')}`);
        const vid = new Types.ObjectId();
        const day = k === 0 ? '2026-12-24' : '2026-12-25';
        const state = k === 0 ? 'ASSIGNED' : 'COMPLETED';
        expectedPageBookingIds.push(String(bid));
        bookingsToInsert.push({
          _id: bid,
          bookingCode: `BK-PAGE-${String(seq).padStart(2, '0')}`,
          customerId: pageUserIds[u],
          state,
          paymentMode: 'PREPAY',
          paymentState: 'PAID',
          visitIds: [vid],
          createdAt: new Date(Date.parse('2026-12-06T00:00:00Z') + seq * 1000),
          checkoutSnapshot: {
            customerVisits: [{
              _id: vid,
              startAt: new Date(`${day}T02:00:00Z`),
              endAt: new Date(`${day}T03:00:00Z`),
              snapshots: { serviceName: 'Chăm sóc tại nhà', careMinutes: 60, pets: [{ name: 'Milo' }] }
            }]
          }
        });
        visitsToInsert.push({
          _id: vid,
          bookingId: bid,
          customerId: pageUserIds[u],
          sitterId: sitterUser.oid,
          state,
          startAt: new Date(`${day}T02:00:00Z`),
          endAt: new Date(`${day}T03:00:00Z`),
          snapshots: { serviceName: 'Chăm sóc tại nhà', careMinutes: 60, pets: [{ name: 'Milo' }] }
        });
        seq += 1;
      }
    }

    await col('bookings').insertMany(bookingsToInsert);
    await col('visits').insertMany(visitsToInsert);

    try {
      // 1. 201 customers share the same name; only customer #201 has a booking -> found on page 1
      const res201 = await request(app)
        .get('/api/v1/staff/bookings?search=' + encodeURIComponent('Khách Trùng Tên'))
        .set(cookieFor(staffUser))
        .expect(200);
      expect(res201.body.data.items.map(item => item.bookingCode)).toEqual(['BK-NAME-201']);

      // 2. Multiple customers matching name, multiple bookings each, small limit=3 -> all 9 without dupes/drops
      const paged = [];
      let nextCursor = null;
      let hops = 0;
      do {
        const url = '/api/v1/staff/bookings?limit=3&search=' + encodeURIComponent('Nhóm Phân Trang')
          + (nextCursor ? '&cursor=' + encodeURIComponent(nextCursor) : '');
        const pageRes = await request(app).get(url).set(cookieFor(staffUser)).expect(200);
        paged.push(...pageRes.body.data.items);
        nextCursor = pageRes.body.data.nextCursor;
        hops += 1;
        expect(hops).toBeLessThanOrEqual(5);
      } while (nextCursor);
      expect(paged).toHaveLength(9);
      expect(new Set(paged.map(item => item.id)).size).toBe(9);
      expect(paged.map(item => item.id)).toEqual([...expectedPageBookingIds].reverse());

      // 3. Name + date (+ state) combined returns only bookings matching all filters
      const comboRes = await request(app)
        .get('/api/v1/staff/bookings?search=' + encodeURIComponent('Nhóm Phân Trang') + '&from=2026-12-24&to=2026-12-24&state=ASSIGNED')
        .set(cookieFor(staffUser))
        .expect(200);
      expect(comboRes.body.data.items.map(item => item.bookingCode)).toEqual(['BK-PAGE-07', 'BK-PAGE-04', 'BK-PAGE-01']);

      const comboMiss = await request(app)
        .get('/api/v1/staff/bookings?search=' + encodeURIComponent('Nhóm Phân Trang') + '&from=2026-12-24&to=2026-12-24&state=COMPLETED')
        .set(cookieFor(staffUser))
        .expect(200);
      expect(comboMiss.body.data.items).toEqual([]);

      // 4. Regex special characters like "(" do not break query and match literal name
      const regexRes = await request(app)
        .get('/api/v1/staff/bookings?search=' + encodeURIComponent('('))
        .set(cookieFor(staffUser))
        .expect(200);
      expect(regexRes.body.data.items.map(item => item.bookingCode)).toEqual(['BK-REGEX-001']);
    } finally {
      await col('users').deleteMany({ _id: { $in: [...bulkUserIds, regexUserId, ...pageUserIds] } });
    }
  });
});

describe('IT-N24: Visit notification deepLinks and intent resolution', () => {
  test('scheduling notifications and visit reminders link Customer to Visit Status Tracker and Sitter to visit/invitation', async () => {
    const bookingId = new Types.ObjectId();
    const visitId = new Types.ObjectId();
    const offerId = new Types.ObjectId();
    const proposalId = new Types.ObjectId();
    const now = Date.parse('2026-12-10T01:00:00Z');

    await col('bookings').insertOne({
      _id: bookingId,
      customerId: customerA.oid,
      state: 'ASSIGNED',
      paymentState: 'PAID',
      visitIds: [visitId]
    });
    await col('visits').insertOne({
      _id: visitId,
      bookingId,
      customerId: customerA.oid,
      sitterId: sitterUser.oid,
      state: 'ASSIGNED',
      version: 0,
      startAt: new Date(now + 60 * 60000),
      endAt: new Date(now + 120 * 60000),
      snapshots: { serviceName: 'Chăm sóc tại nhà', serviceAddress: '123 Cầu Giấy', pets: [{ name: 'Milo' }] }
    });
    await col('employeevisitoffers').insertOne({
      _id: offerId,
      visitId,
      sitterId: sitterUser.id,
      state: 'PENDING'
    });

    const sched = createSchedulingNotifications({ col, clock: () => now });
    await connection.transaction(async session => {
      await sched.publish({ type: 'OfferCreated', visitId: String(visitId), offerId: String(offerId), sitterId: sitterUser.id }, session);
      await sched.publish({ type: 'OfferAccepted', visitId: String(visitId), offerId: String(offerId), sitterId: sitterUser.id }, session);
      await sched.publish({ type: 'VisitAssignedDirectly', visitId: String(visitId), sitterId: sitterUser.id, detail: { version: 1 } }, session);
      await sched.publish({ type: 'VisitReassigned', visitId: String(visitId), detail: { previousSitterId: sitterUser.id, version: 2 } }, session);
      await sched.publish({ type: 'VisitPetPickedUp', visitId: String(visitId), detail: { version: 3 } }, session);
      await sched.publish({ type: 'VisitWithdrawalRequested', visitId: String(visitId), sitterId: sitterUser.id, detail: { version: 4 } }, session);
      await sched.publish({ type: 'ScheduleProposed', visitId: String(visitId), detail: { proposalId: String(proposalId) } }, session);
    });
    await createVisitRemindersService({ connection, clock: () => now }).runBatch();

    const expectedCustomerVisitLink = `/account/bookings/${bookingId}/visits/${visitId}`;
    const customerRows = await col('notifications').find({ recipientId: customerA.id, role: 'CUSTOMER' }).toArray();
    for (const type of ['OfferAccepted', 'VisitAssignedDirectly', 'VisitReassigned', 'VisitPetPickedUp', 'VisitWithdrawalRequested', 'VISIT_REMINDER']) {
      const match = customerRows.find(row => row.eventType === type);
      expect(match?.deepLink).toBe(expectedCustomerVisitLink);
      const intentRes = await request(app)
        .get(`/api/v1/notifications/${match._id}/intent`)
        .set(cookieFor(customerA))
        .expect(200);
      expect(intentRes.body.data).toEqual({ to: expectedCustomerVisitLink });
    }
    const proposalRow = customerRows.find(row => row.eventType === 'ScheduleProposed');
    expect(proposalRow?.deepLink).toBe(`/account/schedule-proposals/${proposalId}`);

    const sitterRows = await col('notifications').find({ recipientId: sitterUser.id, role: 'PET_SITTER' }).toArray();
    const offerRow = sitterRows.find(row => row.eventType === 'OfferCreated');
    expect(offerRow?.deepLink).toBe(`/sitter/invitations?offerId=${offerId}`);
    const offerIntent = await request(app)
      .get(`/api/v1/notifications/${offerRow._id}/intent`)
      .set(cookieFor(sitterUser))
      .expect(200);
    expect(offerIntent.body.data).toEqual({ to: `/sitter/invitations?offerId=${offerId}` });

    const assignedRow = sitterRows.find(row => row.eventType === 'VisitAssignedDirectly');
    expect(assignedRow?.deepLink).toBe(`/sitter/visits/${visitId}`);
    const assignedIntent = await request(app)
      .get(`/api/v1/notifications/${assignedRow._id}/intent`)
      .set(cookieFor(sitterUser))
      .expect(200);
    expect(assignedIntent.body.data).toEqual({ to: `/sitter/visits/${visitId}` });
  });
});
