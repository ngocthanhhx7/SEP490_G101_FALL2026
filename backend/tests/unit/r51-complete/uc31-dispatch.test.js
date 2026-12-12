import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Types } from 'mongoose';
import { startMemoryMongo } from './support/memory-mongo.js';
import { DEMO_WORK_AREAS } from '../../../src/constants/demo-work-areas.js';
import { createDispatchWorkspaceService } from '../../../src/services/employee-scheduling/dispatch-workspace.service.js';
import { createEmployeeDispatchService } from '../../../src/services/employee-scheduling/employee-dispatch.service.js';
import { createEmployeeScheduleRepository } from '../../../src/services/employee-scheduling/employee-schedule.repository.js';
import { createEmployeeScheduleProposalService } from '../../../src/services/employee-scheduling/schedule-proposal.service.js';
import { provisionEmployeeScheduling } from '../../../src/services/employee-scheduling/scheduling-storage.service.js';
import { provisionFinanceSources } from '../../../src/services/settlements/source-provisioning.js';
import { createOperationalRanker } from '../../../src/services/sitter-matching/operational-ranker.service.js';
import { edgeKey } from '../../../src/services/sitter-matching/routing.service.js';

// R51 · UC-31 Assign Sitter to Visit. Expected results come from Report 3 (II.5.1, GBR-12/14/29/32, MSG180).
const NOW = Date.parse('2026-12-12T03:00:00Z'); // 10:00 in Vietnam.
const HOUR = 3600000, MINUTE = 60000;
const oid = () => new Types.ObjectId();
const staff = { userId: String(oid()), state: 'ACTIVE', roles: ['STAFF'] };
const sitter = { userId: String(oid()), state: 'ACTIVE', roles: ['PET_SITTER'] };
const customerId = oid();
let db, repository, dispatch, workspace, eligible, proposals;

beforeAll(async () => {
  db = await startMemoryMongo('synthetic_r51_uc31');
  await provisionFinanceSources(db.connection); await provisionEmployeeScheduling(db.connection);
  repository = createEmployeeScheduleRepository({ connection: db.connection, clock: () => NOW, coverageAreas: DEMO_WORK_AREAS });
  dispatch = createEmployeeDispatchService({ repository, clock: () => NOW });
  workspace = createDispatchWorkspaceService({ col: db.col, clock: () => NOW });
  eligible = jest.fn();
  // The GBR-12 checks have their own cases; here they are a test double that passes or refuses.
  proposals = createEmployeeScheduleProposalService({ clock: () => NOW, dispatch,
    repository: { ...repository, eligible, employeeGuard: async () => {}, find: async () => ({ version: 3 }) } });
  await db.ready();
}, 600000);
afterAll(async () => { await db?.stop(); }, 30000);
beforeEach(async () => {
  await db.clear(); eligible.mockReset().mockResolvedValue(undefined);
  await db.col('users').insertMany([{ _id: new Types.ObjectId(staff.userId), displayName: 'Nhân viên giả lập', state: 'ACTIVE', roles: ['STAFF'] },
    { _id: new Types.ObjectId(sitter.userId), displayName: 'Người chăm sóc giả lập', state: 'ACTIVE', roles: ['PET_SITTER'] },
    { _id: customerId, displayName: 'Khách giả lập', state: 'ACTIVE', roles: ['CUSTOMER'] }]);
});
async function visit(startAt, over = {}, booking = {}) {
  const bookingId = oid(), _id = oid(), start = new Date(startAt);
  const row = { _id, bookingId, customerId, serviceId: oid(), petIds: [oid()], sitterId: null, state: 'SCHEDULED', version: 0, sequence: 1, areaCode: 'DISTRICT_HAI_BA_TRUNG', location: 'HOME',
    startAt: start, endAt: new Date(+start + HOUR), snapshots: { serviceName: 'Chăm sóc tại nhà', serviceAddress: 'Địa chỉ riêng giả lập', point: { type: 'Point', coordinates: [105.86, 21.02] }, pets: [{ id: String(oid()), name: 'Mực', species: 'DOG', weightKg: 4, traits: [] }] }, ...over };
  await db.col('bookings').insertOne({ _id: bookingId, bookingCode: 'PWC-0001', customerId, version: 0, financeGuardVersion: 0, visitIds: [_id], carePlanState: 'APPROVED', state: 'DISPATCH_PENDING', paymentMode: 'PREPAY', paymentState: 'PAID', paymentSnapshot: { amountVnd: 300000, currency: 'VND' }, ...booking });
  await db.col('payments').insertOne({ bookingId, intentId: oid(), provider: 'PAYOS', providerEventId: String(_id), providerTransactionReference: String(_id), state: 'VERIFIED', receiptMoney: { amountVnd: 300000, currency: 'VND' }, verifiedAt: new Date(NOW), receivedAt: new Date(NOW), version: 0, storageContractVersion: 1 });
  await db.col('visits').insertOne(row); return row;
}

describe('DISPATCH-BOARD-01 read', () => {
  it('DISPATCH-BOARD-01-UTCID01 counts and lists today visits ordered by start time', async () => {
    await visit(NOW + HOUR); await visit(NOW - HOUR, { state: 'IN_PROGRESS', sitterId: new Types.ObjectId(sitter.userId), checkInAt: new Date(NOW - HOUR) }); await visit(NOW - 2 * HOUR, { state: 'COMPLETED' });
    const result = await workspace.read();
    expect(result).toMatchObject({ date: '2026-12-12', summary: { total: 3, completed: 1, inProgress: 1, late: 0 }, hasMore: false });
    expect(result.items.map(row => row.state)).toEqual(['COMPLETED', 'IN_PROGRESS', 'SCHEDULED']);
    expect(result.items[1]).toMatchObject({ customerName: 'Khách giả lập', sitterName: 'Người chăm sóc giả lập', bookingCode: 'PWC-0001' });
  });
  it('DISPATCH-BOARD-01-UTCID02 marks visit late at exactly 15 minutes past start without check-in; not late at 14m59s', async () => {
    const assigned = { state: 'ASSIGNED', sitterId: new Types.ObjectId(sitter.userId) };
    await visit(NOW - 15 * MINUTE, assigned); await visit(NOW - 15 * MINUTE + 1000, assigned);
    const result = await workspace.read();
    expect(result.summary.late).toBe(1);
    expect(result.items.map(row => row.late)).toEqual([true, false]);
  });
  it('DISPATCH-BOARD-01-UTCID03 filters by Vietnam local day: includes 00:00 today and excludes 00:00 tomorrow', async () => {
    await visit('2026-12-11T17:00:00Z'); await visit('2026-12-12T17:00:00Z'); await visit('2026-12-11T16:59:59.999Z');
    expect((await workspace.read()).summary.total).toBe(1);
  });
  it('DISPATCH-BOARD-01-UTCID04 returns all zero counts when no visits exist', async () => {
    await expect(workspace.read()).resolves.toMatchObject({ summary: { total: 0, completed: 0, inProgress: 0, late: 0 }, items: [] });
  });
  it('DISPATCH-BOARD-01-UTCID05 excludes superseded visits from counts and list', async () => {
    await visit(NOW + HOUR); await visit(NOW + HOUR, { state: 'SUPERSEDED' });
    await expect(workspace.read()).resolves.toMatchObject({ summary: { total: 1 }, items: [{ state: 'SCHEDULED' }] });
  });
});

describe('DISPATCH-BOARD-02 queue', () => {
  it('DISPATCH-BOARD-02-UTCID01 paid unassigned visit with over 24 hours left is marked SYSTEM_SEARCHING without leaking private address', async () => {
    const row = await visit(NOW + 24 * HOUR + 1);
    const result = await dispatch.queue(staff);
    expect(result.items).toEqual([expect.objectContaining({ id: String(row._id), customerName: 'Khách giả lập', dispatchState: 'SYSTEM_SEARCHING', pendingInvitation: null })]);
    expect(JSON.stringify(result)).not.toContain('Địa chỉ riêng giả lập');
  });
  it('DISPATCH-BOARD-02-UTCID02 unassigned visit at exactly 24 hours remaining switches to NEEDS_STAFF', async () => {
    await visit(NOW + 24 * HOUR);
    expect((await dispatch.queue(staff)).items[0].dispatchState).toBe('NEEDS_STAFF');
  });
  it('DISPATCH-BOARD-02-UTCID03 active pending invitation shows AWAITING_RESPONSE with response deadline', async () => {
    const row = await visit(NOW + 30 * HOUR), deadline = new Date(NOW + 2 * HOUR);
    await db.col(repository.models.EmployeeVisitOffer.collection.name).insertOne({ visitId: row._id, sitterId: sitter.userId, state: 'PENDING', version: 0, deadline, startAt: row.startAt, endAt: row.endAt });
    expect((await dispatch.queue(staff)).items[0]).toMatchObject({ dispatchState: 'AWAITING_RESPONSE', pendingInvitationCount: 1, pendingInvitation: { sitterId: sitter.userId, deadline } });
  });
  it('DISPATCH-BOARD-02-UTCID04 unpaid bookings are excluded from dispatch queue', async () => {
    await visit(NOW + 30 * HOUR, {}, { state: 'AWAITING_PAYMENT', paymentState: 'UNPAID' });
    expect((await dispatch.queue(staff)).items).toEqual([]);
  });
  it('DISPATCH-BOARD-02-UTCID05 pet sitter cannot view dispatch queue', async () => {
    await expect(dispatch.queue(sitter)).rejects.toMatchObject({ status: 403 });
  });
});

describe('DISPATCH-PROP-01 propose', () => {
  const needsStaff = over => visit(NOW + 30 * HOUR, { dispatchReview: { code: 'NO_ELIGIBLE_SITTER', at: new Date(NOW) }, ...over });
  const propose = (row, over = {}, actor = staff, key = 'r51-proposal-01') => proposals.propose(actor, String(row._id), { expectedVersion: 0, startAt: row.startAt.toISOString(), sitterId: sitter.userId, ...over }, key);
  it('DISPATCH-PROP-01-UTCID01 sends alternate sitter proposal keeping time and price, awaiting customer confirmation for 24 hours', async () => {
    const row = await needsStaff();
    await expect(propose(row)).resolves.toMatchObject({ state: 'PENDING_CUSTOMER_CONFIRMATION', sitterId: sitter.userId, expiresAt: new Date(NOW + 24 * HOUR).toISOString(), priceSnapshot: { amountVnd: 300000 }, slots: [{ startAt: row.startAt.toISOString() }] });
    expect(await db.col('notifications').countDocuments({ recipientId: String(customerId) })).toBe(1);
    expect(await repository.models.EmployeeVisitOffer.countDocuments()).toBe(0);
  });
  it('DISPATCH-PROP-01-UTCID02 rejects proposal for visit not yet escalated for staff review', async () => {
    await expect(propose(await needsStaff({ dispatchReview: undefined }))).rejects.toMatchObject({ status: 409, code: 'SYSTEM_DISPATCH_IN_PROGRESS' });
  });
  it('DISPATCH-PROP-01-UTCID03 does not save proposal when chosen sitter fails eligibility check', async () => {
    eligible.mockRejectedValue(Object.assign(new Error('Overlap'), { status: 409, code: 'VISIT_OVERLAP' }));
    await expect(propose(await needsStaff())).rejects.toMatchObject({ code: 'VISIT_OVERLAP' });
    expect(await repository.models.EmployeeScheduleProposal.countDocuments()).toBe(0);
  });
  it('DISPATCH-PROP-01-UTCID04 rejects stale visit version with version conflict', async () => {
    await expect(propose(await needsStaff(), { expectedVersion: 1 })).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
  });
  it('DISPATCH-PROP-01-UTCID05 duplicate proposal submit with same idempotency key creates only one proposal', async () => {
    const row = await needsStaff(), first = await propose(row), second = await propose(row);
    expect(second.id).toBe(first.id);
    expect(await repository.models.EmployeeScheduleProposal.countDocuments()).toBe(1);
  });
  it('DISPATCH-PROP-01-UTCID06 pet sitter cannot submit dispatch proposal', async () => {
    await expect(propose(await needsStaff(), {}, sitter)).rejects.toMatchObject({ status: 403 });
  });
  it('DISPATCH-PROP-01-UTCID07 cannot re-propose sitter who already withdrew from this visit', async () => {
    await expect(propose(await needsStaff({ withdrawalDispatch: { sitterId: new Types.ObjectId(sitter.userId) } }))).rejects.toMatchObject({ status: 409, code: 'SITTER_WITHDREW' });
  });
});

describe('DISPATCH-RANK-01 createOperationalRanker', () => {
  const at = Date.parse('2026-12-15T01:00:00Z'); // Tuesday 08:00 in Vietnam.
  const weights = { fit: 30, travel: 25, quality: 20, reliability: 15, workload: 10 };
  const strong = { similarVisits: 10, ratingSum: 96, ratingCount: 20, completed: 25, faults: 1, onTime: 22, late: 2 };
  const none = { similarVisits: 0, ratingSum: 0, ratingCount: 0, completed: 0, faults: 0, onTime: 0, late: 0 };
  const profile = (userId, over = {}) => ({ userId: new Types.ObjectId(userId), windows: [{ weekday: 2, startMinute: 480, endMinute: 1080 }], dayOffDates: [],
    starts: [{ localDate: '2026-12-15', point: { type: 'Point', coordinates: [105.81, 21.02] }, availableFrom: new Date(at), availableUntil: new Date(at + 10 * HOUR) }], ...over });
  const request = { serviceId: String(oid()), areaCode: 'DISTRICT_CAU_GIAY', location: 'HOME', startAt: new Date(at + HOUR), endAt: new Date(at + 2 * HOUR),
    point: { type: 'Point', coordinates: [105.82, 21.03] }, pets: [{ id: String(oid()), species: 'DOG', weightKg: 8, traits: [] }] };
  const rank = (profiles, stats, { minutes = 10, visit: over = {} } = {}) => createOperationalRanker({ clock: () => at,
    repository: { models: { RoutingMatrixCache: { find: jest.fn(), bulkWrite: jest.fn() } }, ranking: async () => ({ policy: { version: 2, weights } }),
      candidates: async () => ({ profiles, blocks: [], truncated: false, statisticsSnapshot: {} }), statistics: async row => ({ stats: stats[String(row.userId)], historyCounts: [0], asOf: new Date(at) }) },
    routingProvider: { cacheTtlMs: 0, validatePoints: jest.fn(), matrix: async points => ({ map: new Map(points.flatMap(a => points.map(b => [edgeKey(a, b), a === b ? 0 : minutes]))), recordedAt: new Date(at), source: 'SYNTHETIC' }) } })({ visit: { ...request, ...over }, sitterIds: profiles.map(row => String(row.userId)) });
  const first = String(oid()), second = String(oid());
  it('DISPATCH-RANK-01-UTCID01 ranks sitters by 5 weighted factors (30-25-20-15-10) placing more experienced sitter first', async () => {
    const result = await rank([profile(first), profile(second)], { [first]: none, [second]: strong });
    expect(result.sitterIds).toEqual([second, first]);
    expect(result.evaluationsBySitterId[second].breakdown.map(row => [row.key, row.maximum])).toEqual(Object.entries(weights));
    expect(result.evaluationsBySitterId[second].rank).toBe(1);
  });
  it('DISPATCH-RANK-01-UTCID02 tied scores receive the same rank', async () => {
    const result = await rank([profile(first), profile(second)], { [first]: strong, [second]: strong });
    expect([first, second].map(id => result.evaluationsBySitterId[id].rank)).toEqual([1, 1]);
  });
  it('DISPATCH-RANK-01-UTCID03 scores travel leg of exactly 45 minutes and excludes 46 minutes', async () => {
    const late = { visit: { startAt: new Date(at + 2 * HOUR), endAt: new Date(at + 3 * HOUR) } };
    expect((await rank([profile(first)], { [first]: strong }, { minutes: 45, ...late })).evaluationsBySitterId[first].status).toBe('SCORED');
    expect((await rank([profile(first)], { [first]: strong }, { minutes: 46, ...late })).evaluationsBySitterId[first]).toMatchObject({ status: 'UNAVAILABLE', score: null });
  });
  it('DISPATCH-RANK-01-UTCID04 sitter without daily starting point is marked unavailable and unranked', async () => {
    const result = await rank([profile(first, { starts: [] }), profile(second)], { [first]: strong, [second]: none });
    expect(result.sitterIds).toEqual([second, first]);
    expect(result.evaluationsBySitterId[first]).toMatchObject({ status: 'UNAVAILABLE', rank: null });
  });
  it('DISPATCH-RANK-01-UTCID05 returns unavailable when visit lacks location or pets', async () => {
    await expect(rank([profile(first)], { [first]: strong }, { visit: { pets: [] } })).resolves.toMatchObject({ unavailableReason: 'VISIT_CONTEXT_INCOMPLETE', scoresBySitterId: {} });
  });
});
