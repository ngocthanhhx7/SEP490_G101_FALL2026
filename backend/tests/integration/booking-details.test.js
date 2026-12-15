import { afterAll, beforeAll, expect, test } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import request from 'supertest';
import { customerReadRuntime } from '../../src/routes/customer-read-runtime.js';
import { bookingCheckoutRuntimeModule } from '../../src/routes/booking-checkout.routes.js';
import { errorHandler, notFound, requestId } from '../../src/middlewares/http.js';
import { provisionFinanceSources } from '../../src/services/settlements/source-provisioning.js';

const oid = () => new mongoose.Types.ObjectId();
const bookingId = oid(), owner = oid(), another = oid(), sitterId = oid();
const visitId = oid(), nextId = oid(), addressId = oid();
const originalTime = new Date('2026-11-11T00:00:00Z');
const endAt = new Date('2026-11-11T00:30:00Z');
const newTime = new Date('2026-11-11T02:00:00Z');
const now = () => Date.parse('2026-11-10T12:00:00Z');
let replica, connection;
const sessionService = {
  async authenticate(req) {
    const roles = { owner: 'CUSTOMER', other: 'CUSTOMER', staff: 'STAFF', admin: 'ADMIN', sitter: 'PET_SITTER' };
    const identity = req.get('x-test-actor');
    return roles[identity] ? { userId: String(identity === 'owner' ? owner : another), roles: [roles[identity]], state: 'ACTIVE', expiresAt: now() + 60000 } : null;
  },
  verifyCsrf: async () => false
};
function app({ checkout = true, auth = true, finance = true } = {}) {
  const config = { auth: { enabled: auth, tokenSecret: 'synthetic-cursor-secret-for-booking-tests' } };
  const context = { config, connection, sessionService, clock: now,
    env: { BOOKING_CHECKOUT_ENABLED: String(checkout), FINANCE_SOURCES_ENABLED: String(finance) } };
  const instance = express();
  instance.use(requestId);
  if (auth) instance.use('/api/v1', customerReadRuntime(context).router);
  const module = bookingCheckoutRuntimeModule(context);
  if (module) instance.use(module.mount, module.router);
  instance.use(notFound, errorHandler(() => {}));
  return instance;
}

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_booking_details' }).asPromise();
  await provisionFinanceSources(connection);
  const snapshot = { serviceName: 'Dắt chó đi dạo', serviceAddress: 'Địa chỉ lúc đặt', careMinutes: 30, baseVnd: 80000, surchargeVnd: 10000,
    pets: [{ name: 'Milo' }], care: { privateAccessNotes: 'DOOR_CODE_TEST', pets: [{ name: 'Milo',
      careProfile: { handling: { status: 'KNOWN', value: 'Milo hay kéo dây' }, emergencyContact: { status: 'KNOWN', value: 'PRIVATE_PHONE_TEST' } } }] } };
  const original = { _id: visitId, bookingId, addressId, requestedSitterId: sitterId, areaCode: 'DISTRICT_THANH_XUAN',
    startAt: originalTime, endAt, state: 'SCHEDULED', snapshots: snapshot };
  await connection.db.collection('bookings').insertOne({ _id: bookingId, customerId: owner, state: 'ASSIGNED', paymentMode: 'PREPAY',
    paymentState: 'PAID', paymentSnapshot: { amountVnd: 171000, currency: 'VND' }, visitIds: [visitId, nextId], originalVisitCount: 2,
    checkoutSnapshot: { consentAt: originalTime, customerVisits: [original, { ...original, _id: nextId }],
      quote: { visitCount: 2, discountVnd: 9000, totalVnd: 171000,
        items: [{ visitCount: 2, servicePolicyVersion: 3, servicePolicy: { title: 'Điều kiện đã đồng ý', body: 'Nội dung đã chốt khi đặt.' } }] } } });
  await connection.db.collection('visits').insertMany([
    { ...original, sitterId, startAt: newTime, endAt: new Date('2026-11-11T02:30:00Z'), state: 'COMPLETED' },
    { ...original, _id: nextId, startAt: new Date('2026-11-12T00:00:00Z'), endAt: new Date('2026-11-12T00:30:00Z') }
  ]);
  await connection.db.collection('users').insertMany([{ _id: sitterId, displayName: 'Lê Văn Minh' },
    { _id: owner, displayName: 'Trần Thị Lan', email: 'PRIVATE_EMAIL_TEST', phone: 'PRIVATE_PHONE_TEST' }]);
  await connection.db.collection('customeraddresses').insertOne({ _id: addressId, ownerId: owner, location: 'Địa chỉ lúc đặt' });
  await connection.db.collection('customeraddresses').updateOne({ _id: addressId }, { $set: { location: 'Địa chỉ mới' } });
}, 600000);

afterAll(async () => { await connection?.close(); await replica?.stop(); }, 30000);

const path = scope => `/api/v1/${scope}/bookings/${bookingId}`;

test.each(['staff', 'admin'])('UC-27 / GBR-02 / GBR-20: %s reads safe saved terms, live visits and quoted price', async actor => {
  const response = await request(app()).get(path('staff')).set('x-test-actor', actor).expect(200);
  expect(response.headers['cache-control']).toBe('private, no-store');
  expect(response.body.data).toMatchObject({
    customerName: 'Trần Thị Lan', paymentMode: 'PREPAY', paymentState: 'PAID',
    details: {
      terms: [{ serviceAddress: 'Địa chỉ lúc đặt', startAt: originalTime.toISOString(), requestedSitterName: 'Lê Văn Minh' },
        { serviceAddress: 'Địa chỉ lúc đặt' }],
      visits: [{
        id: String(visitId),
        startAt: newTime.toISOString(),
        endAt: '2026-11-11T02:30:00.000Z',
        sitterName: 'Lê Văn Minh',
        sitterId: String(sitterId),
        serviceName: 'Dắt chó đi dạo',
        pets: [{ name: 'Milo' }],
        state: 'COMPLETED'
      },
      { id: String(nextId), state: 'SCHEDULED' }],
      price: { visitCount: 2, visitPricesVnd: [90000], discountVnd: 9000, totalVnd: 171000 }
    }
  });
  expect(response.text).not.toMatch(/privateAccessNotes|DOOR_CODE_TEST|PRIVATE_PHONE_TEST|PRIVATE_EMAIL_TEST|Địa chỉ mới/);
});

test('UC-27 / GBR-02: Customer retains ownership, other roles and missing sessions are denied', async () => {
  const instance = app();
  const result = await request(instance).get(path('checkout')).set('x-test-actor', 'owner').expect(200);
  expect(result.body.data.details.terms[0].serviceAddress).toBe('Địa chỉ lúc đặt');
  expect(result.body.data.details.servicePolicies).toEqual([
    { item: 1, version: 3, visitCount: 2, title: 'Điều kiện đã đồng ý', body: 'Nội dung đã chốt khi đặt.' }
  ]);
  expect(result.body.data).not.toHaveProperty('customerName');
  expect(result.text).not.toMatch(/privateAccessNotes|DOOR_CODE_TEST/);
  await request(instance).get(path('checkout')).set('x-test-actor', 'other').expect(404);
  await request(instance).get(path('checkout')).set('x-test-actor', 'staff').expect(403);
  await request(instance).get(path('checkout')).expect(401);
  await request(instance).get(path('staff')).set('x-test-actor', 'owner').expect(403);
  await request(instance).get(path('staff')).set('x-test-actor', 'sitter').expect(403);
  await request(instance).get(path('staff')).expect(401);
});

test('UC-27 / GBR-17: checkout and auth gates govern details independently of the finance flag', async () => {
  await request(app({ checkout: false })).get(path('staff')).set('x-test-actor', 'staff').expect(404);
  await request(app({ auth: false })).get(path('staff')).set('x-test-actor', 'staff').expect(404);
  await request(app({ finance: false })).get(path('staff')).set('x-test-actor', 'staff').expect(200);
});

test('saved terms resolve official commune labels even after an area closes, without changing snapshots', async () => {
  const code = 'COMMUNE_SYNTHETIC', label = 'Phường thử nghiệm';
  const copy = await connection.db.collection('bookings').findOne({ _id: bookingId });
  const id = oid();
  await connection.db.collection('serviceareas').insertOne({ _id: code, label, level: 'COMMUNE', enabled: false });
  await connection.db.collection('bookings').insertOne({ ...copy, _id: id,
    checkoutSnapshot: { ...copy.checkoutSnapshot, customerVisits: copy.checkoutSnapshot.customerVisits.map(visit => ({ ...visit, areaCode: code })) } });
  const before = await connection.db.collection('bookings').findOne({ _id: id });
  const result = await request(app()).get(`/api/v1/staff/bookings/${id}`).set('x-test-actor', 'staff').expect(200);
  expect(result.body.data.details.terms.map(term => term.areaName)).toEqual([label, label]);
  expect(await connection.db.collection('bookings').findOne({ _id: id })).toEqual(before);
});

test('UC-28 / GBR-22: returns previous time only for visits moved by an approved change request, pending offer flag without sitter leak, and denies other customers', async () => {
  const scheduleBookingId = oid();
  const movedVisitId = oid();
  const keptVisitId = oid();
  const offeredVisitId = oid();
  const expiredOfferVisitId = oid();
  const approvedChangeId = oid();
  const rejectedChangeId = oid();
  const invitedSitterId = oid();

  const movedOldStart = new Date('2026-11-14T00:00:00Z');
  const movedOldEnd = new Date('2026-11-14T00:30:00Z');
  const movedNewStart = new Date('2026-11-14T02:00:00Z');
  const movedNewEnd = new Date('2026-11-14T02:30:00Z');
  const keptStart = new Date('2026-11-15T00:00:00Z');
  const keptEnd = new Date('2026-11-15T00:30:00Z');
  const offeredStart = new Date('2026-11-16T00:00:00Z');
  const offeredEnd = new Date('2026-11-16T00:30:00Z');
  const expiredStart = new Date('2026-11-17T00:00:00Z');
  const expiredEnd = new Date('2026-11-17T00:30:00Z');

  const baseSnapshot = {
    serviceName: 'Dắt chó đi dạo',
    serviceAddress: 'Địa chỉ lúc đặt',
    careMinutes: 30,
    baseVnd: 80000,
    surchargeVnd: 10000,
    pets: [{ name: 'Milo' }],
    care: { pets: [] }
  };
  const makeCustomerVisit = (_id, startAt, endAt) => ({
    _id, bookingId: scheduleBookingId, addressId, areaCode: 'DISTRICT_THANH_XUAN',
    startAt, endAt, state: 'SCHEDULED', snapshots: baseSnapshot
  });

  await connection.db.collection('users').insertOne({ _id: invitedSitterId, displayName: 'Trần Minh Anh', phone: '0909888777', email: 'invited-private@example.com' });
  await connection.db.collection('bookings').insertOne({
    _id: scheduleBookingId,
    bookingCode: 'BK-0042',
    customerId: owner,
    state: 'ASSIGNED',
    paymentMode: 'PREPAY',
    paymentState: 'PAID',
    paymentSnapshot: { amountVnd: 360000, currency: 'VND' },
    visitIds: [movedVisitId, keptVisitId, offeredVisitId, expiredOfferVisitId],
    originalVisitCount: 4,
    checkoutSnapshot: {
      consentAt: originalTime,
      customerVisits: [
        makeCustomerVisit(movedVisitId, movedOldStart, movedOldEnd),
        makeCustomerVisit(keptVisitId, keptStart, keptEnd),
        makeCustomerVisit(offeredVisitId, offeredStart, offeredEnd),
        makeCustomerVisit(expiredOfferVisitId, expiredStart, expiredEnd)
      ],
      quote: { visitCount: 4, discountVnd: 0, totalVnd: 360000 }
    }
  });
  await connection.db.collection('bookingchangerequests').insertMany([
    {
      _id: approvedChangeId,
      bookingId: scheduleBookingId,
      customerId: owner,
      scope: 'BOOKING',
      state: 'APPROVED',
      items: [
        { visitId: String(movedVisitId), oldVersion: 0, oldStartAt: movedOldStart, oldEndAt: movedOldEnd, newStartAt: movedNewStart, newEndAt: movedNewEnd },
        { visitId: String(keptVisitId), oldVersion: 0, oldStartAt: keptStart, oldEndAt: keptEnd, newStartAt: keptStart, newEndAt: keptEnd }
      ],
      keptVisitIds: [String(keptVisitId)],
      removedVisitIds: []
    },
    {
      _id: rejectedChangeId,
      bookingId: scheduleBookingId,
      customerId: owner,
      scope: 'VISIT',
      state: 'REJECTED',
      items: [
        { visitId: String(expiredOfferVisitId), oldVersion: 0, oldStartAt: new Date('2026-11-17T03:00:00Z'), oldEndAt: new Date('2026-11-17T03:30:00Z'), newStartAt: expiredStart, newEndAt: expiredEnd }
      ]
    }
  ]);
  await connection.db.collection('visits').insertMany([
    { ...makeCustomerVisit(movedVisitId, movedNewStart, movedNewEnd), sitterId, state: 'ASSIGNED', bookingChangeRequestId: approvedChangeId },
    { ...makeCustomerVisit(keptVisitId, keptStart, keptEnd), sitterId, state: 'ASSIGNED' },
    { ...makeCustomerVisit(offeredVisitId, offeredStart, offeredEnd), sitterId: null, state: 'SCHEDULED' },
    { ...makeCustomerVisit(expiredOfferVisitId, expiredStart, expiredEnd), sitterId: null, state: 'SCHEDULED', bookingChangeRequestId: rejectedChangeId }
  ]);
  await connection.db.collection('employeevisitoffers').insertMany([
    { visitId: offeredVisitId, sitterId: String(invitedSitterId), state: 'PENDING', deadline: new Date(now() + 3600000) },
    { visitId: expiredOfferVisitId, sitterId: String(invitedSitterId), state: 'PENDING', deadline: new Date(now() - 1000) }
  ]);

  const instance = app();
  const response = await request(instance).get(`/api/v1/checkout/bookings/${scheduleBookingId}`).set('x-test-actor', 'owner').expect(200);
  expect(response.body.data.bookingCode).toBe('BK-0042');
  const visitsById = new Map(response.body.data.details.visits.map(v => [v.id, v]));

  expect(visitsById.get(String(movedVisitId))).toMatchObject({
    startAt: movedNewStart.toISOString(),
    endAt: movedNewEnd.toISOString(),
    previousStartAt: movedOldStart.toISOString(),
    previousEndAt: movedOldEnd.toISOString(),
    sitterName: 'Lê Văn Minh'
  });
  expect(visitsById.get(String(movedVisitId))).not.toHaveProperty('hasPendingOffer');

  expect(visitsById.get(String(keptVisitId))).not.toHaveProperty('previousStartAt');
  expect(visitsById.get(String(keptVisitId))).not.toHaveProperty('previousEndAt');
  expect(visitsById.get(String(keptVisitId))).not.toHaveProperty('hasPendingOffer');

  expect(visitsById.get(String(offeredVisitId))).toMatchObject({
    state: 'SCHEDULED',
    sitterName: null,
    hasPendingOffer: true,
    invitedSitterNames: ['Trần Minh Anh']
  });
  expect(visitsById.get(String(offeredVisitId))).not.toHaveProperty('previousStartAt');

  expect(visitsById.get(String(expiredOfferVisitId))).not.toHaveProperty('previousStartAt');
  expect(visitsById.get(String(expiredOfferVisitId))).not.toHaveProperty('hasPendingOffer');
  expect(visitsById.get(String(expiredOfferVisitId))).not.toHaveProperty('invitedSitterNames');
  expect(response.text).not.toContain('0909888777');
  expect(response.text).not.toContain('invited-private@example.com');

  await request(instance).get(`/api/v1/checkout/bookings/${scheduleBookingId}`).set('x-test-actor', 'other').expect(404);
});

test('UC-27 exposes reportReady only for checked-out visits with a saved care report on customer and staff endpoints', async () => {
  const reportBookingId = oid();
  const withChecklistId = oid();
  const withWorkflowId = oid();
  const missingReportId = oid();
  const missingCheckoutId = oid();
  const inProgressId = oid();
  const assignedId = oid();
  const scheduledId = oid();
  const cancelledId = oid();
  const baseSnapshot = {
    serviceName: 'Chăm sóc tại nhà',
    serviceAddress: '12 Cầu Giấy',
    careMinutes: 60,
    baseVnd: 120000,
    surchargeVnd: 0,
    pets: [{ name: 'Milo' }],
    care: { pets: [] }
  };
  const visitAt = hour => ({
    startAt: new Date(`2026-11-09T0${hour}:00:00Z`),
    endAt: new Date(`2026-11-09T0${hour + 1}:00:00Z`)
  });
  const checkoutCases = [
    { _id: oid(), checkOutAt: '2026-11-09T09:01:00+07:00', expected: '2026-11-09T02:01:00.000Z' },
    { _id: oid(), checkOutAt: '2026-02-30T02:01:00Z', expected: null },
    { _id: oid(), checkOutAt: new Date(now() + 1), expected: null }
  ];
  const visitSpecs = [
    { _id: withChecklistId, ...visitAt(1), state: 'COMPLETED', sitterId, checkInAt: new Date('2026-11-09T01:01:00Z'), checkOutAt: new Date('2026-11-09T02:01:00Z'), customerNote: 'Milo ăn hết khẩu phần.', checklist: [{ itemId: 'feed', status: 'DONE' }], snapshots: baseSnapshot },
    { _id: withWorkflowId, ...visitAt(2), state: 'COMPLETED', sitterId, checkInAt: new Date('2026-11-09T02:01:00Z'), checkOutAt: new Date('2026-11-09T03:01:00Z'), snapshots: { ...baseSnapshot, workflow: { revision: 1, hash: 'h', definition: { title: 'Quy trình chuẩn', steps: [] } } } },
    { _id: missingReportId, ...visitAt(3), state: 'COMPLETED', sitterId, checkInAt: new Date('2026-11-09T03:01:00Z'), checkOutAt: new Date('2026-11-09T04:01:00Z'), checklist: null, snapshots: baseSnapshot },
    { _id: missingCheckoutId, ...visitAt(4), state: 'COMPLETED', sitterId, checkInAt: new Date('2026-11-09T04:01:00Z'), checklist: [{ itemId: 'feed', status: 'DONE' }], snapshots: baseSnapshot },
    { _id: inProgressId, ...visitAt(5), state: 'IN_PROGRESS', sitterId, checkInAt: new Date('2026-11-09T05:01:00Z'), checklist: [], snapshots: baseSnapshot },
    { _id: assignedId, ...visitAt(6), state: 'ASSIGNED', sitterId, snapshots: baseSnapshot },
    { _id: scheduledId, ...visitAt(7), state: 'SCHEDULED', sitterId: null, snapshots: baseSnapshot },
    { _id: cancelledId, ...visitAt(8), state: 'CANCELLED', sitterId: null, snapshots: baseSnapshot },
    ...checkoutCases.map(({ _id, checkOutAt }) => ({ _id, checkOutAt, ...visitAt(1), state: 'COMPLETED',
      sitterId, checklist: [{ itemId: 'feed', status: 'DONE' }], snapshots: baseSnapshot }))
  ];

  await connection.db.collection('bookings').insertOne({
    _id: reportBookingId,
    customerId: owner,
    state: 'CONFIRMED',
    paymentMode: 'PREPAY',
    paymentState: 'PAID',
    paymentSnapshot: { amountVnd: 960000, currency: 'VND' },
    visitIds: visitSpecs.map(v => v._id),
    originalVisitCount: visitSpecs.length,
    checkoutSnapshot: {
      consentAt: originalTime,
      customerVisits: visitSpecs.map(v => ({ _id: v._id, bookingId: reportBookingId, addressId, areaCode: 'DISTRICT_THANH_XUAN', startAt: v.startAt, endAt: v.endAt, state: 'SCHEDULED', snapshots: baseSnapshot })),
      quote: { visitCount: visitSpecs.length, discountVnd: 0, totalVnd: 960000 }
    }
  });
  await connection.db.collection('visits').insertMany(visitSpecs.map(v => ({
    bookingId: reportBookingId, addressId, areaCode: 'DISTRICT_THANH_XUAN', ...v
  })));

  const instance = app();
  for (const [scope, actor] of [['checkout', 'owner'], ['staff', 'staff'], ['staff', 'admin']]) {
    const response = await request(instance).get(`/api/v1/${scope}/bookings/${reportBookingId}`).set('x-test-actor', actor).expect(200);
    const byId = new Map(response.body.data.details.visits.map(v => [v.id, v]));
    expect(byId.get(String(withChecklistId)).reportReady).toBe(true);
    expect(byId.get(String(withChecklistId)).customerNote).toBe('Milo ăn hết khẩu phần.');
    expect(byId.get(String(withWorkflowId)).reportReady).toBe(true);
    expect(byId.get(String(missingReportId)).reportReady).toBe(false);
    expect(byId.get(String(missingCheckoutId)).reportReady).toBe(false);
    expect(byId.get(String(inProgressId)).reportReady).toBe(false);
    expect(byId.get(String(assignedId)).reportReady).toBe(false);
    expect(byId.get(String(scheduledId)).reportReady).toBe(false);
    expect(byId.get(String(cancelledId)).reportReady).toBe(false);
    expect(byId.get(String(withChecklistId)).checkOutAt).toBe('2026-11-09T02:01:00.000Z');
    for (const { _id, expected } of checkoutCases) {
      expect(byId.get(String(_id))).toMatchObject({ checkOutAt: expected, reportReady: expected !== null });
    }
  }
});

test('UC-27 exposes each visit location for customer and staff reads and returns null for legacy visits without location', async () => {
  const locBookingId = oid();
  const outdoorId = oid();
  const homeId = oid();
  const facilityId = oid();
  const legacyId = oid();
  const baseSnapshot = {
    serviceName: 'Dắt chó đi dạo',
    serviceAddress: '28 Thái Hà, Đống Đa, Hà Nội',
    careMinutes: 30,
    baseVnd: 80000,
    surchargeVnd: 10000,
    pets: [{ name: 'Milo' }],
    care: { pets: [] }
  };
  const slot = hour => ({
    startAt: new Date(`2026-11-18T0${hour}:00:00Z`),
    endAt: new Date(`2026-11-18T0${hour}:30:00Z`)
  });
  const customerVisits = [
    { _id: outdoorId, bookingId: locBookingId, addressId, areaCode: 'DISTRICT_DONG_DA', location: 'OUTDOOR', ...slot(1), state: 'SCHEDULED', snapshots: baseSnapshot },
    { _id: homeId, bookingId: locBookingId, addressId, areaCode: 'DISTRICT_DONG_DA', location: 'HOME', ...slot(2), state: 'SCHEDULED', snapshots: baseSnapshot },
    { _id: facilityId, bookingId: locBookingId, areaCode: 'DISTRICT_HAI_BA_TRUNG', location: 'FACILITY', ...slot(3), state: 'SCHEDULED', snapshots: baseSnapshot },
    { _id: legacyId, bookingId: locBookingId, addressId, areaCode: 'DISTRICT_DONG_DA', ...slot(4), state: 'SCHEDULED', snapshots: baseSnapshot }
  ];
  await connection.db.collection('bookings').insertOne({
    _id: locBookingId,
    customerId: owner,
    state: 'DISPATCH_PENDING',
    paymentMode: 'PREPAY',
    paymentState: 'PAID',
    paymentSnapshot: { amountVnd: 360000, currency: 'VND' },
    visitIds: [outdoorId, homeId, facilityId, legacyId],
    originalVisitCount: 4,
    checkoutSnapshot: {
      consentAt: originalTime,
      customerVisits,
      quote: { visitCount: 4, discountVnd: 0, totalVnd: 360000 }
    }
  });
  await connection.db.collection('visits').insertMany(customerVisits.map(v => ({
    ...v,
    customerVisitId: String(v._id),
    sitterId: null
  })));

  const instance = app();
  for (const [scope, actor] of [['checkout', 'owner'], ['staff', 'staff'], ['staff', 'admin']]) {
    const response = await request(instance).get(`/api/v1/${scope}/bookings/${locBookingId}`).set('x-test-actor', actor).expect(200);
    const byId = new Map(response.body.data.details.visits.map(v => [v.id, v]));
    expect(byId.get(String(outdoorId)).location).toBe('OUTDOOR');
    expect(byId.get(String(homeId)).location).toBe('HOME');
    expect(byId.get(String(facilityId)).location).toBe('FACILITY');
    expect(byId.get(String(legacyId)).location).toBeNull();
  }
});

test('IT-N26: returns previousStartAt and previousEndAt for schedule-proposal reschedules and approved changes missing bookingChangeRequestId', async () => {
  const itN26BookingId = oid();
  const proposalMovedId = oid();
  const proposalExplicitPrevId = oid();
  const approvedBackfillId = oid();
  const untouchedId = oid();
  const approvedChangeId = oid();
  const proposalIdA = oid();
  const proposalIdB = oid();

  const origStartA = new Date('2026-11-20T01:00:00Z');
  const origEndA = new Date('2026-11-20T02:00:00Z');
  const newStartA = new Date('2026-11-20T03:00:00Z');
  const newEndA = new Date('2026-11-20T04:00:00Z');

  const origStartB = new Date('2026-11-21T01:00:00Z');
  const origEndB = new Date('2026-11-21T02:00:00Z');
  const prevStartB = new Date('2026-11-21T02:00:00Z');
  const prevEndB = new Date('2026-11-21T03:00:00Z');
  const newStartB = new Date('2026-11-21T05:00:00Z');
  const newEndB = new Date('2026-11-21T06:00:00Z');

  const origStartC = new Date('2026-11-22T01:00:00Z');
  const origEndC = new Date('2026-11-22T02:00:00Z');
  const newStartC = new Date('2026-11-22T04:00:00Z');
  const newEndC = new Date('2026-11-22T05:00:00Z');

  const stayStart = new Date('2026-11-23T01:00:00Z');
  const stayEnd = new Date('2026-11-23T02:00:00Z');

  const baseSnapshot = {
    serviceName: 'Chăm sóc tại nhà',
    serviceAddress: '28 Thái Hà, Đống Đa, Hà Nội',
    careMinutes: 60,
    baseVnd: 100000,
    surchargeVnd: 0,
    pets: [{ name: 'Milo' }],
    care: { pets: [] }
  };
  const makeOrig = (_id, startAt, endAt) => ({
    _id, bookingId: itN26BookingId, addressId, areaCode: 'DISTRICT_DONG_DA',
    location: 'HOME', startAt, endAt, state: 'SCHEDULED', snapshots: baseSnapshot
  });

  await connection.db.collection('bookings').insertOne({
    _id: itN26BookingId,
    bookingCode: 'BK-ITN26',
    customerId: owner,
    state: 'ASSIGNED',
    paymentMode: 'PREPAY',
    paymentState: 'PAID',
    paymentSnapshot: { amountVnd: 400000, currency: 'VND' },
    visitIds: [proposalMovedId, proposalExplicitPrevId, approvedBackfillId, untouchedId],
    originalVisitCount: 4,
    checkoutSnapshot: {
      consentAt: originalTime,
      customerVisits: [
        makeOrig(proposalMovedId, origStartA, origEndA),
        makeOrig(proposalExplicitPrevId, origStartB, origEndB),
        makeOrig(approvedBackfillId, origStartC, origEndC),
        makeOrig(untouchedId, stayStart, stayEnd)
      ],
      quote: { visitCount: 4, discountVnd: 0, totalVnd: 400000 }
    }
  });
  await connection.db.collection('bookingchangerequests').insertOne({
    _id: approvedChangeId,
    bookingId: itN26BookingId,
    customerId: owner,
    scope: 'VISIT',
    state: 'APPROVED',
    resolvedAt: new Date('2026-11-19T10:00:00Z'),
    items: [
      { visitId: String(approvedBackfillId), oldVersion: 0, oldStartAt: origStartC, oldEndAt: origEndC, newStartAt: newStartC, newEndAt: newEndC }
    ]
  });
  await connection.db.collection('visits').insertMany([
    { ...makeOrig(proposalMovedId, newStartA, newEndA), customerVisitId: String(proposalMovedId), sitterId, state: 'ASSIGNED', customerScheduleConsent: proposalIdA },
    { ...makeOrig(proposalExplicitPrevId, newStartB, newEndB), customerVisitId: String(proposalExplicitPrevId), sitterId, state: 'ASSIGNED', customerScheduleConsent: proposalIdB, previousStartAt: prevStartB, previousEndAt: prevEndB },
    { ...makeOrig(approvedBackfillId, newStartC, newEndC), customerVisitId: String(approvedBackfillId), sitterId, state: 'ASSIGNED' },
    { ...makeOrig(untouchedId, stayStart, stayEnd), customerVisitId: String(untouchedId), sitterId, state: 'ASSIGNED' }
  ]);

  const instance = app();
  const response = await request(instance).get(`/api/v1/checkout/bookings/${itN26BookingId}`).set('x-test-actor', 'owner').expect(200);
  const byId = new Map(response.body.data.details.visits.map(v => [v.id, v]));

  expect(byId.get(String(proposalMovedId))).toMatchObject({
    startAt: newStartA.toISOString(),
    endAt: newEndA.toISOString(),
    previousStartAt: origStartA.toISOString(),
    previousEndAt: origEndA.toISOString()
  });
  expect(byId.get(String(proposalExplicitPrevId))).toMatchObject({
    startAt: newStartB.toISOString(),
    endAt: newEndB.toISOString(),
    previousStartAt: prevStartB.toISOString(),
    previousEndAt: prevEndB.toISOString()
  });
  expect(byId.get(String(approvedBackfillId))).toMatchObject({
    startAt: newStartC.toISOString(),
    endAt: newEndC.toISOString(),
    previousStartAt: origStartC.toISOString(),
    previousEndAt: origEndC.toISOString()
  });
  expect(byId.get(String(untouchedId))).not.toHaveProperty('previousStartAt');
  expect(byId.get(String(untouchedId))).not.toHaveProperty('previousEndAt');
});
