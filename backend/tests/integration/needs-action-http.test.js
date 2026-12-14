import { beforeAll, afterAll, describe, test, expect, jest } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import { employeeSchedulingRuntimeModule } from '../../src/routes/employee-scheduling.routes.js';
import { provisionEmployeeScheduling } from '../../src/services/employee-scheduling/scheduling-storage.service.js';
import { createContactCrypto } from '../../src/services/contact-crypto.service.js';
import { requestId, errorHandler } from '../../src/middlewares/http.js';

const oid = () => new mongoose.Types.ObjectId();
const NOW = Date.parse('2026-11-04T01:40:00Z');
const REVIEWABLE_VISIT_START = NOW + 60 * 60000;
const clock = () => NOW;
const person = (role, displayName) => ({ _id: oid(), state: 'ACTIVE', roles: [role], displayName, authEpoch: 0 });
const users = { staff: person('STAFF', 'Đặng Thu Trang'), admin: person('ADMIN', 'Quản trị'), customer: person('CUSTOMER', 'Ngô Minh Đức'),
  sitter: person('PET_SITTER', 'Trịnh Văn Hoà'), noPhone: person('PET_SITTER', 'Không Số') };
const SITTER_PHONE = '0912345678', CUSTOMER_PHONE = '0987654321';
const auth = { enabled: true, tokenSecret: 'visit-board-token-secret-32-bytes!!', contactLookupSecret: 'visit-board-lookup-secret-32-bytes!', contactEncryptionKey: '0123456789abcdef0123456789abcdef' };
let replica, connection, app, bare, mount;
const col = name => connection.db.collection(name);
const log = jest.fn();

async function addPhone(user, local) {
  const crypto = createContactCrypto({ lookupSecret: auth.contactLookupSecret, encryptionKey: auth.contactEncryptionKey });
  const { canonicalValue, lookupKey } = crypto.lookup('PHONE', `+84${local.slice(1)}`);
  await col('contacts').insertOne({ userId: user._id, channel: 'PHONE', canonicalCiphertext: crypto.encrypt(canonicalValue), lookupKey, state: 'VERIFIED', verifiedAt: new Date(NOW) });
}
async function seedVisit({ sitter = users.sitter, startsAt = NOW - 40 * 60000 } = {}) {
  const visitId = oid(), bookingId = oid();
  await col('bookings').insertOne({ _id: bookingId, customerId: users.customer._id, state: 'ASSIGNED', carePlanState: 'APPROVED', paymentMode: 'POSTPAY', visitIds: [visitId] });
  await col('visits').insertOne({ _id: visitId, bookingId, customerId: users.customer._id, sitterId: sitter?._id ?? null, state: sitter ? 'ASSIGNED' : 'SCHEDULED', version: 1,
    areaCode: 'DISTRICT_CAU_GIAY', startAt: new Date(startsAt), endAt: new Date(startsAt + 30 * 60000), snapshots: { serviceName: 'Chăm sóc tại nhà' } });
  return String(visitId);
}
const call = (target, method, path, who, { csrf = true } = {}) => {
  let req = request(target)[method](`${mount}${path}`).set('Host', 'localhost').set('Origin', 'http://localhost');
  if (who) req = req.set('x-test-actor', String(users[who]._id));
  if (csrf) req = req.set('x-csrf-token', 'synthetic-csrf');
  return req;
};
function build(config) {
  const sessionService = { authenticate: async req => {
    const id = req.get('x-test-actor');
    const record = id && await col('users').findOne({ _id: new mongoose.Types.ObjectId(id) });
    return record ? { ...record, userId: id, expiresAt: clock() + 60000 } : null;
  }, verifyCsrf: async (_actor, token) => token === 'synthetic-csrf' };
  const module = employeeSchedulingRuntimeModule({ connection, config, clock, sessionService, env: { EMPLOYEE_SCHEDULING_ENABLED: 'true' } });
  mount = module.mount;
  const target = express(); target.use(express.json(), requestId); target.use(mount, module.router); target.use(errorHandler(log));
  return target;
}

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_needs_action_http' }).asPromise();
  await provisionEmployeeScheduling(connection);
  await col('users').insertMany(Object.values(users));
  await addPhone(users.sitter, SITTER_PHONE); await addPhone(users.customer, CUSTOMER_PHONE);
  app = build({ auth });
  bare = build({ auth: { enabled: true } });
}, 600000);
afterAll(async () => { await connection?.close(); await replica?.stop(); }, 30000);

describe('visit board routes', () => {
  test.each(['staff', 'admin'])('%s reads both lists, and the lists never contain a phone number', async who => {
    await seedVisit();
    const needs = await call(app, 'get', '/visit-board', who).expect(200);
    expect(needs.body.data).toMatchObject({ tab: 'needs-action', counts: { needsAction: expect.any(Number) } });
    expect(needs.body.data.items.find(item => item.sitterName === 'Trịnh Văn Hoà').reasons[0]).toMatchObject({ code: 'NOT_CHECKED_IN_30M', late: true });
    const all = await call(app, 'get', '/visit-board?tab=all', who).expect(200);
    expect(all.body.data.tab).toBe('all');
    for (const body of [needs.text, all.text]) expect(body).not.toMatch(new RegExp(`${SITTER_PHONE}|${CUSTOMER_PHONE}|84912345678|phone`, 'iu'));
  });

  test('requests without a session are 401 and other roles are 403', async () => {
    const visitId = await seedVisit();
    for (const path of ['/visit-board', `/visits/${visitId}/contact?party=sitter`]) {
      await call(app, 'get', path, null).expect(401);
      for (const who of ['customer', 'sitter']) await call(app, 'get', path, who).expect(403);
    }
  });

  test('a bad query is 422 with the standard error body', async () => {
    const response = await call(app, 'get', '/visit-board?reason=DEBT', 'staff').expect(422);
    expect(response.body.error?.code ?? response.body.code).toBe('VALIDATION_FAILED');
    await call(app, 'get', '/visit-board?tab=all&search=a', 'staff').expect(422);
  });

  test('reason=BOOKING_CHANGE_PENDING returns pending booking change requests over HTTP without phone numbers', async () => {
    const visitId = await seedVisit({ startsAt: NOW + 20 * 3600000 });
    const visitDoc = await col('visits').findOne({ _id: new mongoose.Types.ObjectId(visitId) });
    const changeId = oid();
    await col('bookingchangerequests').insertOne({
      _id: changeId, bookingId: visitDoc.bookingId, customerId: users.customer._id, scope: 'VISIT',
      items: [{ visitId, oldVersion: 1, oldStartAt: visitDoc.startAt, oldEndAt: visitDoc.endAt,
        newStartAt: new Date(+visitDoc.startAt + 24 * 3600000), newEndAt: new Date(+visitDoc.endAt + 24 * 3600000) }],
      pendingVisitIds: [visitId], keptVisitIds: [], removedVisitIds: [], state: 'PENDING', version: 0,
      sentAt: new Date(NOW - 3600000), expiresAt: new Date(+visitDoc.startAt - 6 * 3600000), recheckAt: new Date(NOW)
    });
    await col('visits').updateOne({ _id: visitDoc._id }, { $set: { 'careInstructions.homeAccessNote': 'Test entry note' } });
    const res = await call(app, 'get', '/visit-board?reason=BOOKING_CHANGE_PENDING', 'staff').expect(200);
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0]).toMatchObject({
      id: String(changeId), itemKind: 'BOOKING_CHANGE', bookingChangeRequestId: String(changeId),
      reasons: [{ code: 'BOOKING_CHANGE_PENDING', late: false, ms: 14 * 3600000 }]
    });
    expect(res.text).not.toMatch(new RegExp(`${SITTER_PHONE}|${CUSTOMER_PHONE}|phone`, 'iu'));
    expect(res.text).not.toContain('Test entry note');
    const { noteVisitId, accessNoteToken } = res.body.data.items[0];
    expect(noteVisitId).toBe(visitId);
    const read = () => call(app, 'get', `/visits/${visitId}/access-notes`, 'staff').set('X-Visit-Context', accessNoteToken);
    expect((await read().expect(200)).body.data.privateAccessNotes).toBe('Test entry note');
    await col('bookingchangerequests').updateOne({ _id: changeId }, { $set: { expiresAt: new Date(NOW) } });
    await read().expect(403);
  });

  test('supports server-side limit (10..50), fromDate/toDate filtering, and cursor binding', async () => {
    await call(app, 'get', '/visit-board?limit=9', 'staff').expect(422);
    await call(app, 'get', '/visit-board?limit=51', 'staff').expect(422);
    await call(app, 'get', '/visit-board?fromDate=2026-02-30', 'staff').expect(422);
    await call(app, 'get', '/visit-board?fromDate=2026-12-10&toDate=2026-12-09', 'staff').expect(422);

    const createdIds = [];
    const baseDay = Date.parse('2026-12-20T01:00:00Z');
    for (let i = 0; i < 12; i++) {
      const vid = oid();
      const bid = oid();
      await col('bookings').insertOne({ _id: bid, customerId: users.customer._id, state: 'ASSIGNED', carePlanState: 'APPROVED', paymentMode: 'POSTPAY', visitIds: [vid] });
      await col('visits').insertOne({
        _id: vid, bookingId: bid, customerId: users.customer._id, sitterId: users.sitter._id, state: 'ASSIGNED', version: 1,
        areaCode: 'DISTRICT_TAY_HO', startAt: new Date(baseDay + i * 3600000), endAt: new Date(baseDay + i * 3600000 + 1800000),
        snapshots: { serviceName: 'Chăm sóc tại nhà' }
      });
      createdIds.push(String(vid));
    }

    const p1 = await call(app, 'get', '/visit-board?tab=all&areaCode=DISTRICT_TAY_HO&fromDate=2026-12-20&toDate=2026-12-21&limit=10', 'staff').expect(200);
    expect(p1.body.data.items).toHaveLength(10);
    expect(p1.body.data.hasMore).toBe(true);
    expect(p1.body.data.nextCursor).toBeTruthy();

    const p2 = await call(app, 'get', `/visit-board?tab=all&areaCode=DISTRICT_TAY_HO&fromDate=2026-12-20&toDate=2026-12-21&limit=10&cursor=${encodeURIComponent(p1.body.data.nextCursor)}`, 'staff').expect(200);
    expect(p2.body.data.items).toHaveLength(2);
    expect(p2.body.data.hasMore).toBe(false);
    expect(p2.body.data.nextCursor).toBeNull();
    const allIds = [...p1.body.data.items.map(i => i.id), ...p2.body.data.items.map(i => i.id)];
    expect(allIds).toEqual(createdIds);

    // Changing limit or fromDate invalidates cursor
    await call(app, 'get', `/visit-board?tab=all&areaCode=DISTRICT_TAY_HO&fromDate=2026-12-20&toDate=2026-12-21&limit=20&cursor=${encodeURIComponent(p1.body.data.nextCursor)}`, 'staff').expect(422);
    await call(app, 'get', `/visit-board?tab=all&areaCode=DISTRICT_TAY_HO&fromDate=2026-12-19&toDate=2026-12-21&limit=10&cursor=${encodeURIComponent(p1.body.data.nextCursor)}`, 'staff').expect(422);
  });
});

describe('Call: phone number of one visit', () => {
  test.each([['staff', 'sitter', SITTER_PHONE, 'Trịnh Văn Hoà'], ['admin', 'customer', CUSTOMER_PHONE, 'Ngô Minh Đức']])(
    '%s gets the %s phone number only for this request, and the audit event has no number', async (who, party, phone, name) => {
      const visitId = await seedVisit();
      const spies = ['log', 'info', 'warn', 'error', 'debug'].map(method => jest.spyOn(console, method).mockImplementation(() => {}));
      log.mockClear();
      const response = await call(app, 'get', `/visits/${visitId}/contact?party=${party}`, who).expect(200);
      const printed = JSON.stringify([...spies.flatMap(spy => spy.mock.calls), ...log.mock.calls]);
      spies.forEach(spy => spy.mockRestore());
      expect(response.body.data).toEqual({ party, displayName: name, phone });
      expect(response.headers['cache-control']).toMatch(/no-store/u);
      expect(printed).not.toContain(phone.slice(1));
      const event = await col('employeescheduleevents').findOne({ type: 'VisitContactViewed', visitId });
      expect(event).toMatchObject({ actorId: String(users[who]._id), actorRole: who.toUpperCase(), detail: { party, found: true } });
      expect(JSON.stringify(event)).not.toContain(phone.slice(1));
    });

  test('a pet sitter without a verified phone number gets phone null and the lookup is recorded as not found', async () => {
    const visitId = await seedVisit({ sitter: users.noPhone });
    const response = await call(app, 'get', `/visits/${visitId}/contact?party=sitter`, 'staff').expect(200);
    expect(response.body.data).toEqual({ party: 'sitter', displayName: 'Không Số', phone: null });
    expect(await col('employeescheduleevents').findOne({ type: 'VisitContactViewed', visitId })).toMatchObject({ detail: { party: 'sitter', found: false } });
  });

  test('a visit without a pet sitter has no sitter phone (404) but its customer can still be called; an unknown visit is 404', async () => {
    const visitId = await seedVisit({ sitter: null });
    await call(app, 'get', `/visits/${visitId}/contact?party=sitter`, 'staff').expect(404);
    expect((await call(app, 'get', `/visits/${visitId}/contact?party=customer`, 'staff').expect(200)).body.data.phone).toBe(CUSTOMER_PHONE);
    await call(app, 'get', `/visits/${oid()}/contact?party=sitter`, 'staff').expect(404);
  });

  test.each(['', '?party=owner', '?party=sitter&extra=1', '?party=sitter&party=customer'])('the query "%s" is 422', async query => {
    const visitId = await seedVisit();
    await call(app, 'get', `/visits/${visitId}/contact${query}`, 'staff').expect(422);
  });

  test('without the contact keys configured the module still starts and Call answers 503', async () => {
    const visitId = await seedVisit();
    const response = await call(bare, 'get', `/visits/${visitId}/contact?party=sitter`, 'staff').expect(503);
    expect(response.body.error?.code ?? response.body.code).toBe('CONTACT_LOOKUP_UNAVAILABLE');
    await call(bare, 'get', '/visit-board', 'staff').expect(200);
    await call(bare, 'get', '/visit-board?tab=all', 'staff').expect(200);
  });

  test.each(['staff', 'admin'])('%s sees the booking code and address only in dispatch details, without private contact data', async role => {
    const visitId = await seedVisit({ sitter: null, startsAt: NOW + 3600000 });
    const filter = { _id: new mongoose.Types.ObjectId(visitId) };
    const { bookingId } = await col('visits').findOne(filter);
    await col('bookings').updateOne({ _id: bookingId }, { $set: { code: 'BK-0042', contactPhone: '0900000000' } });
    await col('visits').updateOne(filter, { $set: {
      'snapshots.serviceAddress': '45 Thái Hà', 'snapshots.privateAccessNotes': 'private instruction', 'snapshots.contactPhone': '0900000000'
    } });
    const detail = await call(app, 'get', `/visits/${visitId}/dispatch`, role).expect(200);
    expect(detail.body.data).toMatchObject({ bookingCode: 'BK-0042', serviceAddress: '45 Thái Hà' });
    expect(JSON.stringify(detail.body.data)).not.toMatch(/privateAccessNotes|private instruction|contactPhone|0900000000/);
    const queue = await call(app, 'get', '/dispatch', role).expect(200);
    expect(queue.body.data.items.find(row => row.id === visitId)).not.toHaveProperty('serviceAddress');
  });

  test('Staff opens dispatch details beyond the first queue page with the same role and booking gates', async () => {
    const created = [];
    for (let index = 0; index < 56; index++) {
      const visitId = await seedVisit({ sitter: null });
      await col('visits').updateOne({ _id: new mongoose.Types.ObjectId(visitId) }, { $set: {
        startAt: new Date(NOW + (index + 1) * 60000), endAt: new Date(NOW + (index + 31) * 60000)
      } });
      created.push(visitId);
    }
    const target = created.at(-1);
    const queue = await call(app, 'get', '/dispatch', 'staff').expect(200);
    expect(queue.body.data.items.map(row => row.id)).not.toContain(target);
    const detail = await call(app, 'get', `/visits/${target}/dispatch`, 'staff').expect(200);
    expect(detail.body.data).toMatchObject({ id: target, version: 1 });
    await call(app, 'get', `/visits/${target}/dispatch`, 'customer').expect(403);
    await call(app, 'get', `/visits/${target}/dispatch`, 'sitter').expect(403);
    await call(app, 'get', `/visits/${target}/dispatch`, null).expect(401);
    await call(app, 'get', `/visits/${oid()}/dispatch`, 'staff').expect(404);
  });

  test('late withdrawal review preserves assignment until an audited decision, with replay and role/CSRF guards', async () => {
    const visitId = await seedVisit({ startsAt: REVIEWABLE_VISIT_START });
    await col('visits').updateOne({ _id: new mongoose.Types.ObjectId(visitId) }, { $set: {
      withdrawalRequest: { sitterId: users.sitter._id, assignedAt: null, reasonCode: 'SICK', at: new Date(NOW) }
    } });
    await call(app, 'get', `/visits/${visitId}/withdrawal-review`, 'staff').expect(200);
    expect((await col('visits').findOne({ _id: new mongoose.Types.ObjectId(visitId) })).state).toBe('ASSIGNED');
    const body = { expectedVersion: 1, decision: 'RELEASE', reason: 'Đã liên hệ xác nhận không thể tiếp tục ca.' };
    const decide = who => call(app, 'post', `/visits/${visitId}/withdrawal-decisions`, who)
      .set('Idempotency-Key', 'synthetic-review-late-withdrawal').send(body);
    await decide('customer').expect(403);
    await call(app, 'post', `/visits/${visitId}/withdrawal-decisions`, 'staff', { csrf: false })
      .set('Idempotency-Key', 'synthetic-review-late-withdrawal').send(body).expect(403);
    const first = await decide('staff').expect(200), replay = await decide('staff').expect(200);
    expect(first.body.data).toEqual(replay.body.data);
    expect(first.body.data).toMatchObject({ decision: 'RELEASE', state: 'SCHEDULED', version: 2 });
    const saved = await col('visits').findOne({ _id: new mongoose.Types.ObjectId(visitId) });
    expect(saved.sitterId).toBeNull();
    expect(saved.withdrawalDispatch.sitterId).toEqual(users.sitter._id);
    expect(saved.handoverRequired).toBe(true);
    expect(await col('employeescheduleevents').countDocuments({ type: 'VisitWithdrawalApproved', visitId })).toBe(1);
    const notices = await col('notifications').find({ eventType: 'VisitWithdrawalApproved', 'metadata.visitId': visitId }).toArray();
    expect(notices.map(row => row.recipientId).sort()).toEqual([users.sitter, users.customer, users.staff, users.admin].map(row => String(row._id)).sort());
    expect(notices.every(row => row.emailDelivery.state === 'PENDING')).toBe(true);
    await call(app, 'get', `/visits/${visitId}/withdrawal-review`, 'staff').expect(409);
  });

  test('a release still works for an employee whose account was locked after requesting withdrawal', async () => {
    const lockedSitter = { ...person('PET_SITTER', 'Nhân viên ngưng hoạt động'), state: 'LOCKED' };
    await col('users').insertOne(lockedSitter);
    const visitId = await seedVisit({ sitter: lockedSitter, startsAt: REVIEWABLE_VISIT_START });
    await col('visits').updateOne({ _id: new mongoose.Types.ObjectId(visitId) }, { $set: {
      withdrawalRequest: { sitterId: lockedSitter._id, assignedAt: null, reasonCode: 'SICK', at: new Date(NOW) }
    } });
    await call(app, 'post', `/visits/${visitId}/withdrawal-decisions`, 'admin')
      .set('Idempotency-Key', 'synthetic-review-locked-withdrawal')
      .send({ expectedVersion: 1, decision: 'RELEASE', reason: 'Đã đối chiếu ca hiện có.' }).expect(200);
    expect((await col('users').findOne({ _id: lockedSitter._id })).state).toBe('LOCKED');
  });

  test('concurrent review decisions commit once and preserve the customer nominee and financial snapshot', async () => {
    const visitId = await seedVisit({ startsAt: REVIEWABLE_VISIT_START });
    const visit = await col('visits').findOne({ _id: new mongoose.Types.ObjectId(visitId) });
    await col('visits').updateOne({ _id: visit._id }, { $set: { requestedSitterId: users.sitter._id,
      snapshots: { serviceName: 'Dịch vụ đã đặt', employeeServiceNetVnd: 123456 },
      withdrawalRequest: { sitterId: users.sitter._id, assignedAt: null, reasonCode: 'SICK', at: new Date(NOW) }
    } });
    const results = await Promise.all(['RELEASE', 'REJECT'].map(decision =>
      call(app, 'post', `/visits/${visitId}/withdrawal-decisions`, 'staff')
        .set('Idempotency-Key', 'synthetic-race-withdraw-' + decision)
        .send({ expectedVersion: 1, decision, reason: 'Đã xác minh yêu cầu.' })));
    expect(results.map(response => response.status).sort()).toEqual([200, 409]);
    const after = await col('visits').findOne({ _id: visit._id });
    expect(after.requestedSitterId).toEqual(users.sitter._id);
    expect(after.snapshots.employeeServiceNetVnd).toBe(123456);
    expect(await col('employeescheduleevents').countDocuments({ visitId, type: { $in: ['VisitWithdrawalApproved', 'VisitWithdrawalRejected'] } })).toBe(1);
  });

  test('TN-UC82-05 refuses a manual release once the visit reaches its scheduled start', async () => {
    const visitId = await seedVisit({ startsAt: NOW });
    const filter = { _id: new mongoose.Types.ObjectId(visitId) };
    await col('visits').updateOne(filter, { $set: {
      withdrawalRequest: { sitterId: users.sitter._id, assignedAt: null, reasonCode: 'SICK', at: new Date(NOW - 60000) }
    } });
    const response = await call(app, 'post', `/visits/${visitId}/withdrawal-decisions`, 'staff')
      .set('Idempotency-Key', 'synthetic-review-at-visit-start')
      .send({ expectedVersion: 1, decision: 'RELEASE', reason: 'Đã đối chiếu yêu cầu.' }).expect(409);
    expect(response.body.error.code).toBe('INVALID_STATE');
    expect(await col('visits').findOne(filter)).toMatchObject({ sitterId: users.sitter._id, state: 'ASSIGNED', version: 1 });
  });

  test('Call is limited to 30 requests a minute for each user', async () => {
    const visitId = await seedVisit();
    const statuses = [];
    for (let index = 0; index < 32; index++) statuses.push((await call(app, 'get', `/visits/${visitId}/contact?party=customer`, 'admin')).status);
    expect(statuses.filter(status => status === 429).length).toBeGreaterThan(0);
    expect(statuses[0]).toBe(200);
  });
});
