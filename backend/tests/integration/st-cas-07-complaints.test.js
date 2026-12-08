import { afterAll, beforeAll, beforeEach, expect, test } from '@jest/globals';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { createBookingFinanceSourceService } from '../../src/services/settlements/booking-finance-source.service.js';
import { provisionFinanceSources } from '../../src/services/settlements/source-provisioning.js';
import { createBookingRefundBilling } from '../../src/services/complaints/booking-refund-billing.service.js';
import { createComplaintService } from '../../src/services/complaints/complaint.service.js';
import { createMongoComplaintRepository } from '../../src/services/complaints/mongo-complaint.repository.js';
import { notificationModels } from '../../src/models/notification.model.js';
import { payrollModels } from '../../src/models/payroll.model.js';

let replica, connection, complaints;
let now = new Date('2026-11-28T06:00:00Z');
const oid = () => new mongoose.Types.ObjectId();

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_st_cas_07' }).asPromise();
  for (const model of Object.values({ ...payrollModels(connection), ...notificationModels(connection) })) {
    await model.createCollection();
    await model.createIndexes();
  }
  await provisionFinanceSources(connection);
  for (const name of ['users', 'privateimages']) {
    await connection.db.createCollection(name).catch(() => {});
  }
  const finance = createBookingFinanceSourceService({ connection, clock: () => now, compensationModel: 'EMPLOYEE' });
  const repository = createMongoComplaintRepository({
    connection,
    finance,
    cursorSecret: 'synthetic-st-cas-07-cursor-secret-32',
    compensationModel: 'EMPLOYEE',
    clock: () => now.getTime()
  });
  complaints = createComplaintService({
    repository,
    billing: createBookingRefundBilling({ connection }),
    clock: () => now.getTime()
  });
}, 180000);

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
});

beforeEach(async () => {
  now = new Date('2026-11-28T06:00:00Z');
  for (const name of ['users', 'bookings', 'visits', 'productorders', 'cases', 'complaintcounters', 'financesourcecommands', 'financesourceevents', 'finance_source_commands', 'finance_source_events', 'notifications']) {
    await connection.db.collection(name).deleteMany({}).catch(() => {});
  }
});

test('ST-CAS-07 customer My complaints lists newly submitted OPEN complaints newest first even when booking.customerId is stored as string', async () => {
  const customerId = oid();
  const sitterId = oid();
  const staffId = oid();
  const bookingObjId = oid();
  const visitObjId = oid();
  const bookingStrId = oid();
  const visitStrId = oid();

  await connection.db.collection('users').insertMany([
    { _id: customerId, displayName: 'Khách hàng 01', roles: ['CUSTOMER'], state: 'ACTIVE' },
    { _id: sitterId, displayName: 'Người chăm sóc 01', roles: ['PET_SITTER'], state: 'ACTIVE' },
    { _id: staffId, displayName: 'Nhân viên 01', roles: ['STAFF'], state: 'ACTIVE' }
  ]);
  await connection.db.collection('bookings').insertMany([
    { _id: bookingObjId, customerId, state: 'COMPLETED', version: 1, bookingCode: 'BK-OBJ-01', visitIds: [visitObjId] },
    { _id: bookingStrId, customerId: String(customerId), state: 'COMPLETED', version: 1, bookingCode: 'BK-STR-01', visitIds: [visitStrId] }
  ]);
  await connection.db.collection('visits').insertMany([
    {
      _id: visitObjId, bookingId: bookingObjId, customerId, sitterId, state: 'COMPLETED', version: 1,
      startAt: new Date('2026-11-27T02:00:00Z'), endAt: new Date('2026-11-27T03:00:00Z'),
      completedAt: new Date('2026-11-27T03:00:00Z'), checkOutAt: new Date('2026-11-27T03:00:00Z'),
      snapshots: { serviceName: 'Chăm sóc tại nhà' }
    },
    {
      _id: visitStrId, bookingId: bookingStrId, customerId: String(customerId), sitterId, state: 'COMPLETED', version: 1,
      startAt: new Date('2026-11-27T04:00:00Z'), endAt: new Date('2026-11-27T05:00:00Z'),
      completedAt: new Date('2026-11-27T05:00:00Z'), checkOutAt: new Date('2026-11-27T05:00:00Z'),
      snapshots: { serviceName: 'Chăm sóc tại nhà' }
    }
  ]);

  const customer = { userId: String(customerId), roles: ['CUSTOMER'], state: 'ACTIVE', expiresAt: now.getTime() + 3600000 };
  const staff = { userId: String(staffId), roles: ['STAFF'], state: 'ACTIVE', expiresAt: now.getTime() + 3600000 };

  const first = await complaints.submit({
    actor: customer, scope: 'VISIT', bookingId: String(bookingObjId), visitId: String(visitObjId),
    expectedVersion: 1, description: 'Buổi 1 đến muộn', evidenceRefs: [], idempotencyKey: 'st-cas-07-first'
  });
  expect(first).toMatchObject({ messageCode: 'MSG128', state: 'OPEN' });
  expect(first.complaint.booking).toMatchObject({ id: String(bookingObjId), code: 'BK-OBJ-01' });
  expect(first.complaint.visit).toMatchObject({ id: String(visitObjId), startAt: '2026-11-27T02:00:00.000Z' });

  now = new Date(now.getTime() + 60_000);
  const second = await complaints.submit({
    actor: customer, scope: 'VISIT', bookingId: String(bookingStrId), visitId: String(visitStrId),
    expectedVersion: 1, description: 'Buổi 2 chưa chụp đủ ảnh', evidenceRefs: [], idempotencyKey: 'st-cas-07-second'
  });
  expect(second).toMatchObject({ messageCode: 'MSG128', state: 'OPEN' });
  expect(second.complaint.booking).toMatchObject({ id: String(bookingStrId), code: 'BK-STR-01' });
  expect(second.complaint.visit).toMatchObject({ id: String(visitStrId), startAt: '2026-11-27T04:00:00.000Z' });

  const staffList = await complaints.list({ actor: staff, query: { state: 'OPEN' } });
  expect(staffList.items.map(item => item.id)).toEqual([second.complaintId, first.complaintId]);

  const customerList = await complaints.list({ actor: customer, query: {} });
  expect(customerList.items.map(item => item.id)).toEqual([second.complaintId, first.complaintId]);
  expect(customerList.items[0]).toMatchObject({
    id: second.complaintId,
    code: second.complaint.code,
    state: 'OPEN',
    booking: { id: String(bookingStrId), code: 'BK-STR-01' },
    visit: { id: String(visitStrId), startAt: '2026-11-27T04:00:00.000Z' }
  });
});

test('UC-52/UC-53 generates atomic KN-YYMM-NNN codes in Vietnam time, prevents concurrent duplicates, resets on new month, and searches legacy + new codes', async () => {
  const customerId = oid();
  const sitterId = oid();
  const staffId = oid();
  const bookingIds = [oid(), oid(), oid()];
  const visitIds = [oid(), oid(), oid()];
  const orderId = oid();

  await connection.db.collection('users').insertMany([
    { _id: customerId, displayName: 'Khách hàng 02', roles: ['CUSTOMER'], state: 'ACTIVE' },
    { _id: sitterId, displayName: 'Người chăm sóc 02', roles: ['PET_SITTER'], state: 'ACTIVE' },
    { _id: staffId, displayName: 'Nhân viên 02', roles: ['STAFF'], state: 'ACTIVE' }
  ]);
  await connection.db.collection('bookings').insertMany(bookingIds.map((_id, index) => ({
    _id, customerId, state: 'COMPLETED', version: 1, bookingCode: `LD-2611-00${index + 1}`, visitIds: [visitIds[index]]
  })));
  await connection.db.collection('visits').insertMany(visitIds.map((_id, index) => ({
    _id, bookingId: bookingIds[index], customerId, sitterId, state: 'COMPLETED', version: 1,
    startAt: new Date('2026-11-29T02:00:00Z'), endAt: new Date('2026-11-29T03:00:00Z'),
    completedAt: new Date('2026-11-29T03:00:00Z'), checkOutAt: new Date('2026-11-29T03:00:00Z'),
    snapshots: { serviceName: 'Chăm sóc tại nhà' }
  })));
  await connection.db.collection('productorders').insertOne({
    _id: orderId, customerId, code: 'DH-2612', receiveMethod: 'DELIVERY', status: 'DELIVERED',
    deliveredBy: 'STAFF', deliveredAt: new Date('2026-11-29T04:00:00Z'), trackingCode: 'VN123456',
    paid: true, total: 150000, version: 0
  });

  // Seed legacy complaints: one with explicit old hex code, one without stored code field.
  await connection.db.collection('cases').insertMany([
    {
      _id: '2d0921d8-fa08-4abc-9def-0123456789ab', kind: 'COMPLAINT', complaintSchemaVersion: 2,
      code: 'KN-2D0921D8FA08', scope: 'BOOKING', bookingId: bookingIds[0], visitId: null,
      customerId, description: 'Khiếu nại cũ đã lưu mã', state: 'RESOLVED', version: 1,
      objectionCount: 0, createdAt: new Date('2026-11-20T03:00:00Z'), updatedAt: new Date('2026-11-21T03:00:00Z'),
      finalAt: new Date('2026-11-24T03:00:00Z')
    },
    {
      _id: '99aa11bb-22cc-4ddd-8eee-000000000001', kind: 'COMPLAINT', complaintSchemaVersion: 2,
      scope: 'BOOKING', bookingId: bookingIds[1], visitId: null,
      customerId, description: 'Khiếu nại cũ không lưu trường code', state: 'RESOLVED', version: 1,
      objectionCount: 0, createdAt: new Date('2026-11-21T03:00:00Z'), updatedAt: new Date('2026-11-22T03:00:00Z'),
      finalAt: new Date('2026-11-25T03:00:00Z')
    }
  ]);

  // 2026-11-30 23:59:59 Vietnam time (+07:00) is still 2611.
  now = new Date('2026-11-30T16:59:59Z');
  const customer = () => ({ userId: String(customerId), roles: ['CUSTOMER'], state: 'ACTIVE', expiresAt: now.getTime() + 3600000 });
  const staff = () => ({ userId: String(staffId), roles: ['STAFF'], state: 'ACTIVE', expiresAt: now.getTime() + 3600000 });

  // Concurrent creation in the same month must never produce duplicate codes.
  const [c1, c2] = await Promise.all([
    complaints.submit({
      actor: customer(), scope: 'VISIT', bookingId: String(bookingIds[0]), visitId: String(visitIds[0]),
      expectedVersion: 1, description: 'Khiếu nại đồng thời 1', evidenceRefs: [], idempotencyKey: 'concurrent-nov-1'
    }),
    complaints.submit({
      actor: customer(), scope: 'VISIT', bookingId: String(bookingIds[1]), visitId: String(visitIds[1]),
      expectedVersion: 1, description: 'Khiếu nại đồng thời 2', evidenceRefs: [], idempotencyKey: 'concurrent-nov-2'
    })
  ]);
  expect([c1.complaint.code, c2.complaint.code].sort()).toEqual(['KN-2611-001', 'KN-2611-002']);

  // Notification contains the readable KN-YYMM-NNN code.
  const notices = await connection.db.collection('notifications').find({ eventType: 'ComplaintOpened' }).toArray();
  expect(notices.map(row => row.message)).toEqual(expect.arrayContaining([
    'KN-2611-001 đang chờ xử lý.',
    'KN-2611-002 đang chờ xử lý.'
  ]));

  // One second later: 2026-12-01 00:00:00 Vietnam time -> month rolls over to 2612 and resets sequence to 001.
  now = new Date('2026-11-30T17:00:00Z');
  const decVisit = await complaints.submit({
    actor: customer(), scope: 'VISIT', bookingId: String(bookingIds[2]), visitId: String(visitIds[2]),
    expectedVersion: 1, description: 'Khiếu nại đầu tháng 12', evidenceRefs: [], idempotencyKey: 'dec-visit-1'
  });
  expect(decVisit.complaint.code).toBe('KN-2612-001');

  const decOrder = await complaints.submitOrder({
    actor: customer(), orderId: String(orderId),
    description: 'Chưa nhận được đơn hàng', evidenceRefs: [], idempotencyKey: 'dec-order-1'
  });
  expect(decOrder.complaint.code).toBe('KN-2612-002');

  // Unique index rejects duplicate complaint code directly on cases.
  await expect(connection.db.collection('cases').insertOne({
    _id: 'dup-code-test', kind: 'COMPLAINT', code: 'KN-2612-001', state: 'OPEN', version: 0, objectionCount: 0
  })).rejects.toMatchObject({ code: 11000 });

  // Search finds both legacy codes and new codes without rewriting old records.
  const searchLegacyStored = await complaints.list({ actor: staff(), query: { state: 'RESOLVED', q: 'KN-2D0921D8FA08' } });
  expect(searchLegacyStored.items.map(row => row.code)).toEqual(['KN-2D0921D8FA08']);

  const searchLegacyComputed = await complaints.list({ actor: staff(), query: { state: 'RESOLVED', q: 'KN-99AA11BB22CC' } });
  expect(searchLegacyComputed.items.map(row => row.code)).toEqual(['KN-99AA11BB22CC']);

  const searchNew = await complaints.list({ actor: staff(), query: { state: 'OPEN', q: 'KN-2612-001' } });
  expect(searchNew.items.map(row => row.code)).toEqual(['KN-2612-001']);

  // Search also matches derived #XXXXXXXX display booking code (with and without #).
  const derivedBookingSuffix = String(bookingIds[2]).slice(-8).toUpperCase();
  for (const bookingQuery of [`#${derivedBookingSuffix}`, derivedBookingSuffix]) {
    const byBookingCode = await complaints.list({ actor: staff(), query: { state: 'OPEN', q: bookingQuery } });
    expect(byBookingCode.items.map(row => row.code)).toEqual(['KN-2612-001']);
  }
});
