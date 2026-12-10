import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, test } from '@jest/globals';
import { createComplaintRouter } from '../../src/routes/complaint.routes.js';
import { createReviewRouter } from '../../src/routes/review.routes.js';
import { createComplaintService } from '../../src/services/complaints/complaint.service.js';
import { createReviewService } from '../../src/services/reviews/review.service.js';

const customer = { userId: 'customer-fe18', state: 'ACTIVE', roles: ['CUSTOMER'], expiresAt: Date.now() + 3600000 };
const staff = { userId: 'staff-fe18', state: 'ACTIVE', roles: ['STAFF'], expiresAt: Date.now() + 3600000 };
const admin = { userId: 'admin-fe18', state: 'ACTIVE', roles: ['ADMIN'], expiresAt: Date.now() + 3600000 };
const sessionPort = {
  authenticate: async req => req.get('x-test-role') === 'CUSTOMER' ? customer
    : req.get('x-test-role') === 'STAFF' ? staff
      : req.get('x-test-role') === 'ADMIN' ? admin : null,
  verifyCsrf: async (_actor, token) => token === 'synthetic-csrf'
};
const eligibleVisit = {
  id: 'visit-fe18', visitId: 'visit-fe18', customerId: 'customer-fe18', sitterId: 'sitter-fe18',
  bookingId: 'booking-rating-fe18', state: 'COMPLETED', version: 0,
  completedAt: new Date('2026-11-20T00:00:00Z'),
  bookingEndedAt: new Date('2026-11-21T00:00:00Z')
};
const visits = new Map();
const reviews = new Map();
const repository = {
  async runForVisitActor(_actor, visitId, work) {
    return work({
      getVisit: async () => visits.get(visitId),
      findReview: async ({ visitId: id }) => reviews.get(id),
      createReview: async value => { reviews.set(value.visitId, value); return value; },
      appendAuditAndOutbox: async () => undefined,
      getIdempotencyResult: async () => null,
      saveIdempotencyResult: async () => undefined
    });
  }
};

const complaintBooking = { id: 'booking-fe18', customerId: customer.userId, state: 'COMPLETED', version: 2,
  code: 'BK-FE18', billTotalVnd: 1000 };
const complaintVisit = { id: 'complaint-visit-fe18', bookingId: complaintBooking.id, customerId: customer.userId,
  sitterId: 'sitter-fe18', state: 'COMPLETED', version: 1, completedAt: new Date('2026-11-20T00:00:00.000Z') };
const complaintBookings = new Map([[complaintBooking.id, complaintBooking]]);
const complaintVisits = new Map([[complaintVisit.id, complaintVisit]]);
const complaintIncidents = new Map();
const complaintState = { records: [], events: [], commands: new Map(), holds: [], adjustments: [] };
const complaintTx = {
  getBooking: async id => complaintBookings.get(id) ?? null,
  getVisit: async id => complaintVisits.get(id) ?? null,
  getVisits: async booking => [...complaintVisits.values()].filter(visit => visit.bookingId === booking.id),
  bookingComplaints: async () => complaintState.records,
  bookingIncidents: async bookingId => complaintIncidents.get(bookingId) ?? [],
  getComplaint: async id => complaintState.records.find(record => record.id === id) ?? null,
  getCustomerName: async () => 'Khách hàng thử',
  getPhone: async () => null,
  assertEvidence: async () => undefined,
  changeHold: async (_booking, complaintId) => complaintState.holds.push(complaintId),
  createComplaint: async record => { complaintState.records.push(record); return record; },
  guardBooking: async booking => booking,
  updateComplaint: async ({ complaintId, expectedVersion, changes }) => {
    const index = complaintState.records.findIndex(record => record.id === complaintId && record.version === expectedVersion);
    if (index < 0) return null;
    complaintState.records[index] = { ...complaintState.records[index], ...changes, version: expectedVersion + 1 };
    return complaintState.records[index];
  },
  getCustomerName: async () => 'FE18 Customer',
  getPhone: async () => '+84123456789',
  listComplaints: async ({ actor, filter = {} }) => {
    const { q, proposals } = filter;
    let items = complaintState.records.filter(record => {
      if (proposals && record.proposal?.status !== 'PENDING') return false;
      if (actor.roles.includes('CUSTOMER') && record.customerId !== actor.userId) return false;
      return !q || [record.id, record.bookingId, record.customerId].some(value => String(value).includes(q));
    });
    items = [...items].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
    return { items, nextCursor: null };
  },
  getIdempotencyResult: async identity => complaintState.commands.get(JSON.stringify(identity)) ?? null,
  saveIdempotencyResult: async ({ identity, payloadHash, result }) =>
    complaintState.commands.set(JSON.stringify(identity), { payloadHash, result }),
  recordEvent: async ({ event }) => complaintState.events.push(event)
};
const complaintRepository = {
  run: async work => work(complaintTx),
  listComplaints: async options => complaintTx.listComplaints(options)
};
const billing = {
  read: async () => ({ basis: 'ISSUED', basisAmountVnd: 1000, billTotalVnd: 1000,
    approvedTotalVnd: 0, paidInFull: true }),
  applyAdjustment: async value => {
    complaintState.adjustments.push(value);
    return { applied: true };
  }
};
const readImage = async () => ({ contentType: 'image/jpeg', body: Buffer.from('fixture-image') });

const app = express();
app.use(express.json());
app.use('/api/v1/reviews', createReviewRouter({
  service: createReviewService({ repository, clock: () => new Date('2026-11-25T00:00:00.000Z') }),
  sessionService: sessionPort,
  allowedOrigins: ['http://localhost']
}));
app.use('/api/v1/complaints', createComplaintRouter({
  service: createComplaintService({ repository: complaintRepository, billing, readImage,
    clock: () => new Date('2026-11-25T00:00:00.000Z') }),
  sessionService: sessionPort,
  allowedOrigins: ['http://localhost']
}));
app.use((error, _req, res, _next) => res.status(error.status ?? 500).json({ error: { code: error.code } }));

const csrf = key => request(app).post('/api/v1/reviews/visits/visit-fe18/ratings')
  .set('x-test-role', 'CUSTOMER').set('Origin', 'http://localhost').set('Host', 'localhost')
  .set('X-CSRF-Token', 'synthetic-csrf').set('Idempotency-Key', key);

const complaintRequest = (role, path, key) => request(app).post(`/api/v1/complaints${path}`)
  .set('x-test-role', role).set('Origin', 'http://localhost').set('Host', 'localhost')
  .set('X-CSRF-Token', 'synthetic-csrf').set('Idempotency-Key', key);

function resetComplaintState() {
  complaintState.records.length = 0;
  complaintState.events.length = 0;
  complaintState.commands.clear();
  complaintState.holds.length = 0;
  complaintState.adjustments.length = 0;
  complaintBookings.clear();
  complaintBookings.set(complaintBooking.id, complaintBooking);
  complaintVisits.clear();
  complaintVisits.set(complaintVisit.id, complaintVisit);
  complaintIncidents.clear();
}

const complaintGet = (role, path) => request(app).get(`/api/v1/complaints${path}`)
  .set('x-test-role', role).set('Origin', 'http://localhost').set('Host', 'localhost');
const complaintCommand = (role, path, key, body) => complaintRequest(role, path, key).send(body);
const openComplaint = async (key = `fe18-open-${Date.now()}`) => {
  const response = await complaintCommand('CUSTOMER', `/visits/${complaintVisit.id}`, key,
    { expectedVersion: complaintVisit.version, description: 'Complaint fixture' }).expect(201);
  return response.body.data.complaintId;
};
const createStaffClosedVisit = () => {
  const visit = { ...complaintVisit, id: 'staff-closed-visit-fe18', state: 'STAFF_CLOSED',
    closureVerification: { outcome: 'SERVICE_PERFORMED' }, closedAt: new Date('2026-11-20T00:00:00.000Z') };
  complaintVisits.set(visit.id, visit);
  return visit;
};

describe('FE-18 UC-87 - Rate Visit', () => {
  beforeEach(() => {
    reviews.clear();
    visits.clear();
    visits.set(eligibleVisit.id, { ...eligibleVisit });
  });
  test('IT-FE18-UC87-01 Customer rates a completed Visit with a valid score and comment', async () => {
    const response = await csrf('fe18-rating-01').send({ rating: 5, comment: 'Great care' }).expect(201);
    expect(response.body.data.review).toMatchObject({ rating: 5, comment: 'Great care', state: 'SUBMITTED' });
  });

  test('IT-FE18-UC87-02 rejects a rating outside the 1-5 range', async () => {
    await request(app).post('/api/v1/reviews/visits/visit-invalid/ratings').set('x-test-role', 'CUSTOMER')
      .set('Origin', 'http://localhost').set('Host', 'localhost').set('X-CSRF-Token', 'synthetic-csrf')
      .set('Idempotency-Key', 'fe18-rating-02').send({ rating: 6 }).expect(422);
  });

  test('IT-FE18-UC87-04 rejects a duplicate rating for the same Visit', async () => {
    await csrf('fe18-rating-seed').send({ rating: 4 }).expect(201);
    await csrf('fe18-rating-04').send({ rating: 4 }).expect(409);
  });

  test('IT-FE18-UC87-03 rejects rating after the seven-day review window', async () => {
    visits.set(eligibleVisit.id, { ...eligibleVisit, completedAt: new Date('2026-11-16T00:00:00Z'),
      bookingEndedAt: new Date('2026-11-17T00:00:00Z') });
    const response = await csrf('fe18-rating-expired').send({ rating: 5 }).expect(409);
    expect(response.body.error.code).toBe('REVIEW_WINDOW_EXPIRED');
    expect(reviews.size).toBe(0);
  });
  test('IT-FE18-UC87-05 rejects a sitter with no completed Visit in the Booking', async () => {
    visits.set(eligibleVisit.id, { ...eligibleVisit, state: 'CANCELLED', completedAt: null });
    const response = await csrf('fe18-rating-cancelled').send({ rating: 5 }).expect(409);
    expect(response.body.error.code).toBe('VISIT_NOT_ELIGIBLE');
    expect(reviews.size).toBe(0);
  });
  // UC87-06/07 use the real Mongo review and profile/list projections in employee-scheduling.test.js.
});

describe('FE-18 UC-52 - Submit Complaint', () => {
  beforeEach(resetComplaintState);
  test('IT-FE18-UC52-01 submits a timely completed-Visit complaint and notifies Staff', async () => {
    const response = await complaintRequest('CUSTOMER', `/visits/${complaintVisit.id}`, 'fe18-complaint-01')
      .send({ expectedVersion: 1, description: 'Complaint for the completed Visit' }).expect(201);
    expect(response.body.data).toMatchObject({ visitId: complaintVisit.id, state: 'OPEN', version: 0 });
    expect(complaintState.records).toHaveLength(1);
    expect(complaintState.records[0]).toMatchObject({ bookingId: complaintBooking.id,
      visitId: complaintVisit.id, customerId: customer.userId, state: 'OPEN', billState: 'ON_HOLD' });
    expect(complaintState.holds).toEqual([response.body.data.complaintId]);
    expect(complaintState.events).toEqual(['ComplaintOpened']);
  });
  test('IT-FE18-UC52-02 submits a complaint for a Staff-closed Visit within seven days', async () => {
    const visit = createStaffClosedVisit();
    const response = await complaintCommand('CUSTOMER', `/visits/${visit.id}`, 'fe18-complaint-02',
      { expectedVersion: visit.version, description: 'Staff closed Visit complaint' }).expect(201);
    expect(response.body.data).toMatchObject({ visitId: visit.id, state: 'OPEN' });
  });
  test('IT-FE18-UC52-03 rejects a complaint after the seven-day window', async () => {
    const visit = { ...complaintVisit, id: 'expired-complaint-visit-fe18', visitId: 'expired-complaint-visit-fe18', completedAt: new Date('2026-11-01T00:00:00.000Z') };
    complaintVisits.set(visit.id, visit);
    await complaintCommand('CUSTOMER', `/visits/${visit.id}`, 'fe18-complaint-03',
      { expectedVersion: visit.version, description: 'Expired complaint' }).expect(409);
  });
  test('IT-FE18-UC52-04 submits a whole-Booking complaint within seven days', async () => {
    const booking = { ...complaintBooking, id: 'whole-booking-fe18' };
    complaintBookings.set(booking.id, booking);
    const visit = { ...complaintVisit, id: 'whole-booking-visit-fe18', bookingId: booking.id };
    complaintVisits.set(visit.id, visit);
    const response = await complaintCommand('CUSTOMER', '/', 'fe18-complaint-04',
      { expectedVersion: booking.version, scope: 'BOOKING', bookingId: booking.id, description: 'Whole booking complaint' }).expect(201);
    expect(response.body.data).toMatchObject({ visitId: null, state: 'OPEN' });
  });
  test('IT-FE18-UC52-05 rejects a cancelled Booking without a late-cancellation hold', async () => {
    const booking = { ...complaintBooking, id: 'cancelled-booking-fe18', state: 'CANCELLED' };
    complaintBookings.set(booking.id, booking);
    const visit = { ...complaintVisit, id: 'cancelled-visit-fe18', bookingId: booking.id, state: 'CANCELLED', cancelledAt: new Date('2026-11-20T00:00:00.000Z') };
    complaintVisits.set(visit.id, visit);
    await complaintCommand('CUSTOMER', `/visits/${visit.id}`, 'fe18-complaint-05',
      { expectedVersion: visit.version, description: 'Cancelled booking complaint' }).expect(409);
  });
  test.todo('IT-FE18-UC52-06 allows cancelled Booking with a late-cancellation hold [runtime has no late-cancellation eligibility contract]');
  test('IT-FE18-UC52-07 rejects a second Open complaint for the same Visit', async () => {
    await openComplaint('fe18-complaint-07-first');
    await complaintCommand('CUSTOMER', `/visits/${complaintVisit.id}`, 'fe18-complaint-07-second',
      { expectedVersion: complaintVisit.version, description: 'Duplicate Visit complaint' }).expect(409);
  });
  test('IT-FE18-UC52-08 rejects another whole-Booking Open complaint', async () => {
    await complaintCommand('CUSTOMER', '/', 'fe18-complaint-08-first',
      { expectedVersion: complaintBooking.version, scope: 'BOOKING', bookingId: complaintBooking.id, description: 'First booking complaint' }).expect(201);
    await complaintCommand('CUSTOMER', '/', 'fe18-complaint-08-second',
      { expectedVersion: complaintBooking.version, scope: 'BOOKING', bookingId: complaintBooking.id, description: 'Second booking complaint' }).expect(409);
  });
  test('IT-FE18-UC52-09 stores valid complaint evidence and exposes it to Staff', async () => {
    const mediaId = 'a'.repeat(64);
    const opened = await complaintCommand('CUSTOMER', `/visits/${complaintVisit.id}`, 'fe18-complaint-09',
      { expectedVersion: complaintVisit.version, description: 'Complaint with evidence', evidenceRefs: [{ mediaId, kind: 'PHOTO' }] }).expect(201);
    expect(complaintState.records[0].evidenceRefs).toEqual([{ mediaId, kind: 'COMPLAINT', caption: null }]);
    await complaintGet('STAFF', `/${opened.body.data.complaintId}/evidence/${mediaId}/content`).expect(200);
  });
  test.todo('IT-FE18-UC52-10 routes an in-Visit issue to Report Incident [router has no incident creation endpoint]');
  test('IT-FE18-UC52-11 lists the Customer My Complaints view newest first', async () => {
    await openComplaint('fe18-complaint-11-old');
    complaintState.records[0].createdAt = new Date('2026-11-20T00:00:00.000Z');
    complaintVisits.set('newer-visit-fe18', { ...complaintVisit, id: 'newer-visit-fe18' });
    await complaintCommand('CUSTOMER', '/visits/newer-visit-fe18', 'fe18-complaint-11-new',
      { expectedVersion: complaintVisit.version, description: 'Newer complaint' }).expect(201);
    const response = await complaintGet('CUSTOMER', '/').expect(200);
    expect(response.body.data.items).toHaveLength(2);
    expect(new Date(response.body.data.items[0].createdAt).getTime()).toBeGreaterThan(new Date(response.body.data.items[1].createdAt).getTime());
  });
  test('IT-FE18-UC52-12 escalates one objection within 72 hours', async () => {
    const id = await openComplaint('fe18-complaint-12-open');
    await complaintCommand('STAFF', `/${id}/resolution`, 'fe18-complaint-12-resolve',
      { expectedVersion: 0, handlingNotes: 'Reviewed evidence', customerResult: 'Resolved result' }).expect(200);
    const response = await complaintCommand('CUSTOMER', `/${id}/objections`, 'fe18-complaint-12-object',
      { expectedVersion: 1, reason: 'I disagree with the result' }).expect(200);
    expect(response.body.data).toMatchObject({ complaintId: id, state: 'ESCALATED' });
  });
  test('IT-FE18-UC52-13 rejects a second objection for the same result', async () => {
    const id = await openComplaint('fe18-complaint-13-open');
    await complaintCommand('STAFF', `/${id}/resolution`, 'fe18-complaint-13-resolve',
      { expectedVersion: 0, handlingNotes: 'Reviewed evidence', customerResult: 'Resolved result' }).expect(200);
    await complaintCommand('CUSTOMER', `/${id}/objections`, 'fe18-complaint-13-object',
      { expectedVersion: 1, reason: 'First objection' }).expect(200);
    await complaintCommand('CUSTOMER', `/${id}/objections`, 'fe18-complaint-13-object-2',
      { expectedVersion: 2, reason: 'Second objection' }).expect(409);
  });
  test('IT-FE18-UC52-14 rejects an objection after 72 hours and keeps Final state', async () => {
    const id = await openComplaint('fe18-complaint-14-open');
    await complaintCommand('STAFF', `/${id}/resolution`, 'fe18-complaint-14-resolve',
      { expectedVersion: 0, handlingNotes: 'Reviewed evidence', customerResult: 'Resolved result' }).expect(200);
    complaintState.records[0].appealUntil = new Date('2026-11-24T00:00:00.000Z');
    const response = await complaintCommand('CUSTOMER', `/${id}/objections`, 'fe18-complaint-14-object',
      { expectedVersion: 1, reason: 'Late objection' }).expect(409);
    expect(response.body.error.code).toBe('OBJECTION_WINDOW_EXPIRED');
    expect(complaintState.records[0].state).toBe('RESOLVED');
  });
});

describe('FE-18 UC-53 - Handle Complaint', () => {
  beforeEach(resetComplaintState);
  test('IT-FE18-UC53-01 Staff opens an Open complaint with related records', async () => {
    const id = await openComplaint('fe18-complaint-53-01');
    const response = await complaintGet('STAFF', `/${id}`).expect(200);
    expect(response.body.data).toMatchObject({ id, booking: { id: complaintBooking.id }, visit: { id: complaintVisit.id },
      customer: { displayName: 'FE18 Customer' }, state: 'OPEN' });
  });
  test('IT-FE18-UC53-02 Staff searches complaints by complaint, Booking, or Customer', async () => {
    const id = await openComplaint('fe18-complaint-53-02');
    const response = await complaintGet('STAFF', `/?q=${id}`).expect(200);
    expect(response.body.data.items.map(item => item.id)).toContain(id);
  });
  test('IT-FE18-UC53-03 Staff resolves a complaint without a refund proposal', async () => {
    const opened = await complaintRequest('CUSTOMER', `/visits/${complaintVisit.id}`, 'fe18-complaint-53-03')
      .send({ expectedVersion: 1, description: 'Complaint that Staff can resolve' }).expect(201);
    const complaintId = opened.body.data.complaintId;
    expect(complaintState.records[0]).toMatchObject({ state: 'OPEN', version: 0 });

    await complaintRequest('CUSTOMER', `/${complaintId}/resolution`, 'fe18-resolution-denied')
      .send({ expectedVersion: 0, handlingNotes: 'Private handling', customerResult: 'Resolved' }).expect(403);
    expect(complaintState.records[0]).toMatchObject({ state: 'OPEN', version: 0 });

    const resolved = await complaintRequest('STAFF', `/${complaintId}/resolution`, 'fe18-resolution-53-03')
      .send({ expectedVersion: 0, handlingNotes: 'Verified the Visit evidence',
        customerResult: 'The complaint was handled without a refund' }).expect(200);
    expect(resolved.body.data).toMatchObject({ complaintId, state: 'RESOLVED', version: 1,
      complaint: { state: 'RESOLVED', customerResult: 'The complaint was handled without a refund' } });
    expect(complaintState.records[0]).toMatchObject({ state: 'RESOLVED', version: 1,
      handlingNotes: 'Verified the Visit evidence' });
    expect(complaintState.events).toEqual(['ComplaintOpened', 'ComplaintResolved']);
  });
  test('IT-FE18-UC53-04 Staff proposes a valid refund and keeps the complaint Open', async () => {
    const id = await openComplaint('fe18-complaint-53-04');
    const response = await complaintCommand('STAFF', `/${id}/resolution`, 'fe18-resolution-53-04',
      { expectedVersion: 0, handlingNotes: 'Reviewed evidence', customerResult: 'Refund proposed', proposal: { amountVnd: 500, reason: 'Partial service issue' } }).expect(200);
    expect(response.body.data).toMatchObject({ complaintId: id, state: 'OPEN', complaint: { proposal: { status: 'PENDING', amountVnd: 500 } } });
  });
  test('IT-FE18-UC53-05 rejects a refund above the Customer payment total', async () => {
    const id = await openComplaint('fe18-complaint-53-05');
    await complaintCommand('STAFF', `/${id}/resolution`, 'fe18-resolution-53-05',
      { expectedVersion: 0, handlingNotes: 'Reviewed evidence', customerResult: 'Refund proposed', proposal: { amountVnd: 1001, reason: 'Too high' } }).expect(422);
  });
  const proposeRefund = async key => {
    const id = await openComplaint(`${key}-open`);
    await complaintCommand('STAFF', `/${id}/resolution`, `${key}-proposal`,
      { expectedVersion: 0, handlingNotes: 'Reviewed evidence', customerResult: 'Refund proposed', proposal: { amountVnd: 500, reason: 'Service issue' } }).expect(200);
    return id;
  };
  test('IT-FE18-UC53-06 Admin approves the full proposed refund', async () => {
    const id = await proposeRefund('fe18-complaint-53-06');
    const response = await complaintCommand('ADMIN', `/${id}/refund-decision`, 'fe18-refund-53-06',
      { expectedVersion: 1, outcome: 'APPROVE' }).expect(200);
    expect(response.body.data).toMatchObject({ state: 'RESOLVED', complaint: { proposal: { status: 'APPROVED' }, approvedAmountVnd: 500 } });
    expect(complaintState.adjustments).toHaveLength(1);
  });
  test('IT-FE18-UC53-07 Admin approves a reduced refund amount', async () => {
    const id = await proposeRefund('fe18-complaint-53-07');
    const response = await complaintCommand('ADMIN', `/${id}/refund-decision`, 'fe18-refund-53-07',
      { expectedVersion: 1, outcome: 'REDUCE', amountVnd: 200 }).expect(200);
    expect(response.body.data.complaint).toMatchObject({ proposal: { status: 'REDUCED' }, approvedAmountVnd: 200 });
  });
  test('IT-FE18-UC53-08 Admin rejects a refund proposal with a reason', async () => {
    const id = await proposeRefund('fe18-complaint-53-08');
    const response = await complaintCommand('ADMIN', `/${id}/refund-decision`, 'fe18-refund-53-08',
      { expectedVersion: 1, outcome: 'REJECT', reason: 'Evidence does not support a refund' }).expect(200);
    expect(response.body.data.complaint).toMatchObject({ proposal: { status: 'REJECTED' }, state: 'RESOLVED' });
  });
  test('IT-FE18-UC53-09 Admin reviews an Escalated complaint and the objection reason', async () => {
    const id = await openComplaint('fe18-complaint-53-09');
    await complaintCommand('STAFF', `/${id}/resolution`, 'fe18-resolution-53-09',
      { expectedVersion: 0, handlingNotes: 'Reviewed evidence', customerResult: 'Resolved result' }).expect(200);
    await complaintCommand('CUSTOMER', `/${id}/objections`, 'fe18-objection-53-09',
      { expectedVersion: 1, reason: 'Customer objection reason' }).expect(200);
    const response = await complaintGet('STAFF', `/${id}`).expect(200);
    expect(response.body.data).toMatchObject({ state: 'ESCALATED', objectionReason: 'Customer objection reason' });
  });
  test('IT-FE18-UC53-10 recalculates Refund after an Admin amount change', async () => {
    const id = await proposeRefund('fe18-complaint-53-10');
    const response = await complaintCommand('ADMIN', `/${id}/refund-decision`, 'fe18-refund-53-10',
      { expectedVersion: 1, outcome: 'REDUCE', amountVnd: 250 }).expect(200);
    expect(response.body.data.complaint.approvedAmountVnd).toBe(250);
    expect(complaintState.adjustments[0]).toMatchObject({ amountVnd: 250 });
  });
  test('IT-FE18-UC53-11 Admin makes the final decision for an Escalated complaint', async () => {
    const id = await openComplaint('fe18-complaint-53-11');
    await complaintCommand('STAFF', `/${id}/resolution`, 'fe18-resolution-53-11',
      { expectedVersion: 0, handlingNotes: 'Reviewed evidence', customerResult: 'Resolved result' }).expect(200);
    await complaintCommand('CUSTOMER', `/${id}/objections`, 'fe18-objection-53-11',
      { expectedVersion: 1, reason: 'Please review again' }).expect(200);
    const response = await complaintCommand('ADMIN', `/${id}/decision`, 'fe18-decision-53-11',
      { expectedVersion: 2, customerResult: 'Final Admin decision' }).expect(200);
    expect(response.body.data).toMatchObject({ state: 'RESOLVED', complaint: { isFinal: true, customerResult: 'Final Admin decision' } });
    expect(complaintState.holds).toHaveLength(2);
  });
  test('IT-FE18-UC53-13 keeps Escalated complaints in the Admin decision flow', async () => {
    const id = await openComplaint('fe18-complaint-53-13');
    await complaintCommand('STAFF', `/${id}/resolution`, 'fe18-resolution-53-13',
      { expectedVersion: 0, handlingNotes: 'Reviewed evidence', customerResult: 'Resolved result' }).expect(200);
    await complaintCommand('CUSTOMER', `/${id}/objections`, 'fe18-objection-53-13',
      { expectedVersion: 1, reason: 'Escalate to Admin' }).expect(200);
    const response = await complaintGet('ADMIN', '/refund-proposals').expect(200);
    expect(response.body.data.items).toEqual([]);
    expect(complaintState.records[0]).toMatchObject({ id, state: 'ESCALATED' });
  });
  test('IT-FE18-UC53-14 keeps a pending-refund complaint Open until Admin decides', async () => {
    const id = await proposeRefund('fe18-complaint-53-14');
    await complaintCommand('STAFF', `/${id}/resolution`, 'fe18-resolution-53-14-again',
      { expectedVersion: 1, handlingNotes: 'Reviewed again', customerResult: 'Second proposal' }).expect(409);
    expect(complaintState.records[0]).toMatchObject({ state: 'OPEN', proposal: { status: 'PENDING' } });
  });
  test('IT-FE18-UC53-12 marks complaints open for more than three days for Staff and Admin Dashboards', async () => {
    const oldId = 'complaint-over-3-days';
    const freshId = 'complaint-fresh';
    complaintState.records.push(
      {
        id: oldId, kind: 'COMPLAINT', code: 'KN-OVER3D', state: 'OPEN', version: 0,
        bookingId: complaintBooking.id, visitId: complaintVisit.id, customerId: customer.userId,
        description: 'Open for four days', createdAt: new Date('2026-11-20T00:00:00.000Z'),
        openedAt: new Date('2026-11-20T00:00:00.000Z')
      },
      {
        id: freshId, kind: 'COMPLAINT', code: 'KN-FRESH2D', state: 'OPEN', version: 0,
        bookingId: complaintBooking.id, visitId: complaintVisit.id, customerId: customer.userId,
        description: 'Open for two days', createdAt: new Date('2026-11-23T00:00:00.000Z'),
        openedAt: new Date('2026-11-23T00:00:00.000Z')
      }
    );

    const oldDetail = await request(app).get(`/api/v1/complaints/${oldId}`).set('x-test-role', 'STAFF').expect(200);
    expect(oldDetail.body.data).toMatchObject({ id: oldId, state: 'OPEN', openDays: 5 });

    const freshDetail = await request(app).get(`/api/v1/complaints/${freshId}`).set('x-test-role', 'STAFF').expect(200);
    expect(freshDetail.body.data).toMatchObject({ id: freshId, state: 'OPEN', openDays: null });
  });
});
