import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { Types } from 'mongoose';
import { startMemoryMongo } from './support/memory-mongo.js';
import { knownDefect } from './support/known-defect.js';
import { DEMO_WORK_AREAS } from '../../../src/constants/demo-work-areas.js';
import { createEmployeeDispatchService } from '../../../src/services/employee-scheduling/employee-dispatch.service.js';
import { createEmployeeScheduleRepository } from '../../../src/services/employee-scheduling/employee-schedule.repository.js';
import { provisionEmployeeScheduling } from '../../../src/services/employee-scheduling/scheduling-storage.service.js';
import { createBookingFinanceSourceService } from '../../../src/services/settlements/booking-finance-source.service.js';
import { provisionFinanceSources } from '../../../src/services/settlements/source-provisioning.js';
import { payrollModels } from '../../../src/models/payroll.model.js';
import { privateImageModels } from '../../../src/models/private-image.model.js';
import { sitterApplicationModels } from '../../../src/models/sitter-application.model.js';

// R51 · Report 5.1 Round 2 of cases whose November test doubles no longer match the code:
// UC-31 (GBR-12/32) and UC-43 (GBR-16). Same case codes and expected results as the workbook.
const NOW = Date.parse('2026-12-14T03:00:00Z'), HOUR = 3600000;
const oid = () => new Types.ObjectId();
const staff = { userId: String(oid()), state: 'ACTIVE', roles: ['STAFF'] }, sitter = { userId: String(oid()), state: 'ACTIVE', roles: ['PET_SITTER'] };
const sitterId = new Types.ObjectId(sitter.userId), customerId = oid();
let db, dispatch, offers, finance;

beforeAll(async () => {
  db = await startMemoryMongo('synthetic_r51_rerun_dispatch');
  await provisionFinanceSources(db.connection); await provisionEmployeeScheduling(db.connection); payrollModels(db.connection);
  privateImageModels(db.connection); sitterApplicationModels(db.connection);
  const repository = createEmployeeScheduleRepository({ connection: db.connection, clock: () => NOW, coverageAreas: DEMO_WORK_AREAS });
  offers = repository.models.EmployeeVisitOffer;
  // Eligibility has its own cases; the chosen part-time sitter passes every check here.
  dispatch = createEmployeeDispatchService({ clock: () => NOW, repository: { ...repository, employeeGuard: async () => {}, contractAt: async () => ({ employmentType: 'PART_TIME' }),
    eligible: async () => ({ weeklyWorkMinutes: 60, arrivalTravelMinutes: 5, adjacentTravelMinutes: 5 }) } });
  finance = createBookingFinanceSourceService({ connection: db.connection, clock: () => NOW });
  await db.ready();
}, 600000);
afterAll(async () => { await db?.stop(); }, 30000);
beforeEach(async () => {
  await db.clear();
  await db.col('users').insertMany([[staff.userId, 'STAFF'], [sitter.userId, 'PET_SITTER'], [String(customerId), 'CUSTOMER']].map(([id, role]) => ({ _id: new Types.ObjectId(id), displayName: 'Người dùng giả lập', roles: [role], state: 'ACTIVE' })));
  await db.col('sitterstatuses').insertOne({ userId: sitterId, status: 'ACTIVE' });
});
async function visit(over = {}, bookingOver = {}) {
  const _id = oid(), bookingId = oid(), startAt = new Date(NOW + 36 * HOUR);
  await db.col('bookings').insertOne({ _id: bookingId, customerId, version: 0, financeGuardVersion: 0, visitIds: [_id], originalVisitCount: 1, carePlanState: 'APPROVED', state: 'DISPATCH_PENDING', paymentMode: 'PREPAY', paymentState: 'PAID', paymentSnapshot: { amountVnd: 100000, currency: 'VND' }, ...bookingOver });
  await db.col('payments').insertOne({ bookingId, intentId: oid(), provider: 'PAYOS', providerEventId: String(_id), providerTransactionReference: String(_id), state: 'VERIFIED', receiptMoney: { amountVnd: 100000, currency: 'VND' }, verifiedAt: new Date(NOW), receivedAt: new Date(NOW), version: 0, storageContractVersion: 1 });
  const row = { _id, bookingId, customerId, serviceId: oid(), petIds: [], sitterId: null, state: 'SCHEDULED', version: 0, sequence: 1, areaCode: 'DISTRICT_HAI_BA_TRUNG', location: 'HOME', startAt, endAt: new Date(+startAt + HOUR), dispatchReview: { code: 'NO_ELIGIBLE_SITTER' }, snapshots: { serviceName: 'Chăm sóc giả lập', pets: [] }, ...over };
  await db.col('visits').insertOne(row); return row;
}

describe('EMP-DISPATCH-01 previewCandidates', () => {
  it('EMP-DISPATCH-01-SRS2123-PREVIEW lists eligible candidates for paid visit without creating an offer', async () => {
    await db.col('employeeavailabilities').insertOne({ _id: sitter.userId, areas: ['DISTRICT_HAI_BA_TRUNG'], version: 1 });
    const row = await visit();
    const result = await dispatch.previewCandidates(staff, String(row._id), { startAt: row.startAt.toISOString(), mode: 'MANUAL' });
    expect(result.items.map(item => item.sitterId)).toEqual([sitter.userId]);
    expect(await offers.countDocuments()).toBe(0);
  });
});
describe('EMP-DISPATCH-02 invite', () => {
  it('EMP-DISPATCH-02-SRS2123-MANUAL staff invites selected sitter with 36 hours left: offer pending for 2 hours', async () => {
    const row = await visit();
    await expect(dispatch.invite(staff, String(row._id), { expectedVersion: 0, sitterId: sitter.userId }, 'r51-manual-invite')).resolves.toMatchObject({ state: 'PENDING', sitterId: sitter.userId });
    expect(await offers.findOne({ visitId: row._id }).lean()).toMatchObject({ sitterId: sitter.userId, deadline: new Date(NOW + 2 * HOUR) });
  });
});
describe('EXEC-VISIT-04 checkOut', () => {
  it('EXEC-VISIT-04-SRS2243-DOUBLE duplicate check-out submission records completion only once', async () => {
    const mediaId = 'a'.repeat(64);
    const row = await visit({ state: 'IN_PROGRESS', sitterId, startAt: new Date(NOW - HOUR), endAt: new Date(NOW), checkInAt: new Date(NOW - HOUR), evidenceRefs: [], customerNote: 'Bé ăn uống bình thường.',
      checklist: [{ itemId: 'feed', status: 'DONE' }], snapshots: { serviceName: 'Chăm sóc giả lập', pets: [], checklistItemIds: ['feed'], employeeServiceNetVnd: 100000 } }, { state: 'IN_PROGRESS' });
    await db.col('privateimages').insertOne({ _id: mediaId, ownerId: sitterId, state: 'READY', contentDigest: 'c'.repeat(64), byteLength: 1024 });
    const input = { actor: sitter, visitId: String(row._id), expectedVersion: 0, idempotencyKey: 'r51-double-checkout', mediaId };
    const first = await finance.checkOut(input);
    expect(first).toMatchObject({ state: 'COMPLETED' });
    await expect(finance.checkOut(input)).resolves.toEqual(first);
    const saved = await db.col('visits').findOne({ _id: row._id });
    expect(saved.evidenceRefs.filter(ref => ref.kind === 'CHECK_OUT')).toHaveLength(1);
    expect(saved.version).toBe(first.version);
  });
  // Only visits saved by an older version have the empty checklistPhotoIds list; the current code never writes it.
  const legacyCheckOut = async () => {
    const mediaId = 'b'.repeat(64);
    const row = await visit({ state: 'IN_PROGRESS', sitterId, startAt: new Date(NOW - HOUR), endAt: new Date(NOW), checkInAt: new Date(NOW - HOUR), evidenceRefs: [], checklistPhotoIds: [], customerNote: 'Bé ăn uống bình thường.',
      checklist: [{ itemId: 'feed', status: 'DONE' }], snapshots: { serviceName: 'Chăm sóc giả lập', pets: [], checklistItemIds: ['feed'], employeeServiceNetVnd: 100000 } }, { state: 'IN_PROGRESS' });
    await db.col('privateimages').insertOne({ _id: mediaId, ownerId: sitterId, state: 'READY', contentDigest: 'd'.repeat(64), byteLength: 1024 });
    return { row, result: finance.checkOut({ actor: sitter, visitId: String(row._id), expectedVersion: 0, idempotencyKey: 'r51-legacy-checkout', mediaId }) };
  };
  it('EXEC-VISIT-04-UTCID07 legacy visit with completed checklist, check-out photo, and customer note completes without per-item photos', knownDefect({
    report3: async () => { await expect((await legacyCheckOut()).result).resolves.toMatchObject({ state: 'COMPLETED' }); },
    current: async () => {
      const { row, result } = await legacyCheckOut();
      await expect(result).rejects.toMatchObject({ status: 409, code: 'CHECKLIST_PHOTO_REQUIRED' });
      expect(await db.col('visits').findOne({ _id: row._id })).toMatchObject({ state: 'IN_PROGRESS' });
    }
  }));
});
