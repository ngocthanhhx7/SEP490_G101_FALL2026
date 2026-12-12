import { expect, jest, test } from '@jest/globals';
import mongoose from 'mongoose';
import { createBookingChangeController } from '../../src/controllers/booking-change.controller.js';
import { createServiceWorkflowController } from '../../src/controllers/service-workflow.controller.js';
import { hasChanged } from '../../src/services/booking-change/booking-change-assignments.js';
import { createBookingChangeStore } from '../../src/services/booking-change/booking-change-store.js';
import { bookingChangeInput } from '../../src/validators/booking-change.validator.js';
import { createNotificationService } from '../../src/services/notifications/notification.service.js';
import { createVisitWorkflowService } from '../../src/services/care/visit-workflow.service.js';
import { workflowProjection } from '../../src/services/care/workflow-snapshot.service.js';

const id = 'a'.repeat(24);
const customer = { state: 'ACTIVE', userId: id, roles: ['CUSTOMER'] };
const notificationId = 'b'.repeat(64);

function notifications(result) {
  const resolve = jest.fn().mockResolvedValue(result);
  const service = createNotificationService({ repository: { resolve, list: jest.fn(), markRead: jest.fn(), createEvent: jest.fn() } });
  return { resolve, service };
}

test('NOTIFY-06-UTCID01 resolves the signed-in recipient’s booking', async () => {
  const target = { to: '/account/bookings/B' };
  const { resolve, service } = notifications(target);
  await expect(service.resolveIntent({ actor: customer, notificationId })).resolves.toEqual(target);
  expect(resolve).toHaveBeenCalledWith({ notificationId, recipientId: id, roles: ['CUSTOMER'] });
});

test('NOTIFY-06-UTCID02 rejects a locked account before lookup', async () => {
  const { service, resolve } = notifications(null);
  await expect(service.resolveIntent({ actor: { ...customer, state: 'LOCKED' }, notificationId }))
    .rejects.toMatchObject({ code: 'UNAUTHENTICATED', status: 401 });
  expect(resolve).not.toHaveBeenCalled();
});

test('NOTIFY-06-UTCID03 hides another recipient’s notification', async () => {
  await expect(notifications(null).service.resolveIntent({ actor: customer, notificationId }))
    .rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
});

for (const [code, role, action] of [['BCH-CTL-04', 'STAFF', 'detail'], ['WF-CTL-04', 'PET_SITTER', 'task']]) {
  const req = { auth: { roles: [role] }, params: { id }, body: { taskKey: 'food:visit' }, get: () => 'test-key' };
  const controller = fn => action === 'detail' ? createBookingChangeController({ detail: fn }).detail
    : createServiceWorkflowController({ execution: { task: fn } }).task;
  test(code + '-UTCID01 returns the service response', async () => {
    const data = { id };
    const fn = jest.fn().mockResolvedValue(data);
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    await controller(fn)(req, res);
    expect(fn.mock.calls[0]).toEqual(action === 'detail' ? [id] : [req.auth, id, req.body, 'test-key']);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ data }));
  });
  test(code + '-UTCID02 forwards the error without a success response', async () => {
    const error = Object.assign(new Error('Denied'), { status: 403, code: 'FORBIDDEN' });
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    await expect(controller(jest.fn().mockRejectedValue(error))(req, res)).rejects.toBe(error);
    expect(res.json).not.toHaveBeenCalled();
  });
}

const now = new Date('2027-01-11T02:00:00Z');
const startAt = new Date('2027-01-13T02:00:00Z');
const endAt = new Date('2027-01-13T03:00:00Z');
const visit = { _id: id, bookingId: id, startAt, endAt, version: 0, state: 'ASSIGNED' };
const item = { oldStartAt: startAt, oldEndAt: endAt, oldVersion: 0 };
test('BCH-ASG-02-UTCID01 unchanged visit', () => expect(hasChanged(visit, item, now)).toBe(false));
test('BCH-ASG-02-UTCID02 start moved two hours', () =>
  expect(hasChanged({ ...visit, startAt: new Date(+startAt + 7200000) }, item, now)).toBe(true));
test('BCH-ASG-02-UTCID03 already checked in', () =>
  expect(hasChanged({ ...visit, checkInAt: now }, item, now)).toBe(true));

test.each([['01', 'ASSIGNED'], ['02', 'CANCELLED']])('BCH-STORE-07-UTCID%s filters %s visits', async (_, state) => {
  const connection = mongoose.createConnection();
  const row = { ...visit, state };
  connection.db = { collection: () => ({
    find(query) {
      expect(query.bookingId).toBe(id);
      expect(query._id.$in).toEqual([id]);
      return {
        sort(order) { expect(order.startAt).toBe(1); return this; },
        limit() { return this; },
        toArray: async () => query.state.$nin.includes(state) ? [] : [row]
      };
    }
  }) };
  const store = createBookingChangeStore(connection);
  await expect(store.readVisits({ _id: id, visitIds: [id] })).resolves.toEqual(state === 'CANCELLED' ? [] : [row]);
});

const single = { scope: 'VISIT', visitId: id };
const whole = { scope: 'BOOKING', times: ['08:00', '14:00'] };
test('BCH-INPUT-01-UTCID01 parses the new start', () =>
  expect(bookingChangeInput({ ...single, startAt: startAt.toISOString() })).toEqual({ ...single, startAt }));
test('BCH-INPUT-01-UTCID02 keeps both times', () =>
  expect(bookingChangeInput({ ...whole, firstDay: '2027-01-13' })).toMatchObject(whole));
test('BCH-INPUT-01-UTCID03 requires startAt', () => expect(() => bookingChangeInput(single)).toThrow(expect.objectContaining({ code: 'VALIDATION_FAILED', status: 422 })));
test('BCH-INPUT-01-UTCID04 requires firstDay', () => expect(() => bookingChangeInput(whole)).toThrow(expect.objectContaining({ code: 'VALIDATION_FAILED', status: 422 })));

const step = { stepId: 'food', title: 'Cho ăn', customerVisible: true, locations: [], species: [], photoSlots: [] };
const care = {
  ...visit,
  snapshots: { workflow: { definition: { steps: [step] } }, pets: [{ id }] },
  workflowResults: [{ taskKey: 'food:visit', status: 'COMPLETED', note: 'Đã cho ăn' }]
};
function workflow(rows = {}) {
  const connection = {
    transaction: callback => callback({}),
    db: { collection: name => ({
      findOne: async () => ({ visits: care, bookings: { customerId: id } })[name],
      find: () => ({ limit: () => ({ toArray: async () => rows[name] ?? [] }) })
    }) }
  };
  return createVisitWorkflowService({ connection });
}
test('WF-VISIT-01-UTCID01 owner can read the feeding step', async () => {
  const result = await workflow().read(customer, id);
  expect(result.tasks[0].step.title).toBe('Cho ăn');
});
test('WF-VISIT-01-UTCID02 hides the visit from other customers', async () => {
  await expect(workflow().read({ ...customer, userId: 'c'.repeat(24) }, id)).rejects.toMatchObject({ status: 404 });
});
test('WF-VISIT-01-UTCID03 staff can read the visit checklist', async () => {
  const staff = { state: 'ACTIVE', userId: 'd'.repeat(24), roles: ['STAFF'] };
  await expect(workflow().read(staff, id)).resolves.toMatchObject({ visitId: id, total: 1 });
});
test('WF-SNAP-06-UTCID01 report includes progress and notes', () => {
  expect(workflowProjection(care)).toMatchObject({ completed: 1, total: 1, tasks: [{ note: 'Đã cho ăn' }] });
});
const photo = { mediaId: 'a'.repeat(64), kind: 'WF:food:care', contentDigest: 'b'.repeat(64), uploadedBy: id };
const evidence = { ...care, workflowResults: [{ evidence: [photo] }] };
test('WF-VISIT-04-UTCID01 accepts a matching image and binding', async () => {
  const record = { _id: photo.mediaId, contentDigest: photo.contentDigest, ownerId: id };
  const service = workflow({
    privateimages: [{ ...record, state: 'READY', careVisitId: id, careKind: photo.kind }],
    caremediabindings: [{ ...record, visitId: id, kind: photo.kind }]
  });
  await expect(service.verifyEvidence(evidence)).resolves.toBeUndefined();
});
test('WF-VISIT-04-UTCID02 rejects missing evidence', async () => {
  await expect(workflow().verifyEvidence(evidence)).rejects.toMatchObject({ code: 'EVIDENCE_NOT_READY' });
});
