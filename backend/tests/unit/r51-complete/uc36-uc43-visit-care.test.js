import { describe, expect, it, jest } from '@jest/globals';
import { projectVisitCareReport } from '../../../src/services/care/visit-care-report.service.js';

// R51 · UC-36 View Visit Details, UC-37 View Home Access Notes, UC-43 Check Out (care report).
// Expected results come from Report 3 (II and III.3.3 Private access notes, GBR-13/16/23, UC-90).
function chain(value) {
  const q = { select: () => q, session: () => q, maxTimeMS: () => q, lean: async () => value, then: (ok, bad) => Promise.resolve(value).then(ok, bad) };
  return q;
}
const catalog = { pets: [], breeds: [] };
jest.unstable_mockModule('../../../src/models/pet-care.model.js', () => ({ petCareModels: () => ({ Pet: { find: () => chain(catalog.pets) } }) }));
jest.unstable_mockModule('../../../src/services/reference-catalog.service.js', () => ({
  createReferenceCatalogFacade: () => ({ source: 'legacy', models: { PetBreed: { find: () => chain(catalog.breeds) } }, findTraitLabels: async () => [] })
}));
const { createAssignedCareService } = await import('../../../src/services/care/assigned-care.service.js');
const HOUR = 3600000;
const START = new Date('2026-12-12T09:00:00Z');
const ids = { visit: '1'.repeat(24), booking: '2'.repeat(24), sitter: '3'.repeat(24), other: '4'.repeat(24), customer: '5'.repeat(24), pet: '6'.repeat(24) };
const sitter = { userId: ids.sitter, roles: ['PET_SITTER'], state: 'ACTIVE' };

function setup({ visit: over = {}, at = new Date(+START - HOUR) } = {}) {
  const visit = { _id: ids.visit, bookingId: ids.booking, sitterId: ids.sitter, state: 'ASSIGNED', startAt: START, endAt: new Date(+START + HOUR), version: 1,
    snapshots: { care: { schemaVersion: 1, capturedAt: new Date(+START - 48 * HOUR), privateAccessNotes: 'Mã cổng giả lập 0000', customerInstructions: 'Cho ăn 1 bát',
      pets: [{ id: ids.pet, name: 'Milo', traits: [] }] } }, ...over };
  const booking = { _id: ids.booking, customerId: ids.customer, state: 'ASSIGNED' };
  const matches = (row, filter) => Object.entries(filter).every(([key, wanted]) => wanted?.$in ? wanted.$in.includes(row[key]) : String(row[key]) === String(wanted));
  const create = jest.fn(async () => {});
  const commands = [];
  const updateOne = jest.fn(async (filter, { $set }) => { Object.assign(visit, $set); return { matchedCount: 1 }; });
  const models = { EmployeeScheduleEvent: { create }, EmployeeScheduleCommand: { findById: id => chain(commands.find(row => row._id === id) ?? null), create: jest.fn(async rows => { commands.push(...rows); }) } };
  catalog.pets = [{ _id: ids.pet, breedCode: 'POODLE' }];
  catalog.breeds = [{ code: 'POODLE', name: 'Poodle' }];
  const repository = { models, uow: { run: work => work({ synthetic: true }) }, employeeGuard: jest.fn(),
    col: name => ({ findOne: async filter => (matches(name === 'visits' ? visit : booking, filter) ? (name === 'visits' ? visit : booking) : null), updateOne }) };
  return { create, updateOne, visit, service: createAssignedCareService({ connection: {}, repository, clock: () => +at }) };
}

describe('VISIT-CARE-01 accessNotes', () => {
  it('VISIT-CARE-01-UTCID01 assigned sitter can view home access notes and writes audit log without secret', async () => {
    const { service, create } = setup({ at: START });
    await expect(service.accessNotes(sitter, ids.visit)).resolves.toMatchObject({ visitId: ids.visit, privateAccessNotes: 'Mã cổng giả lập 0000' });
    expect(create).toHaveBeenCalledWith([expect.objectContaining({ actorId: ids.sitter, visitId: ids.visit, at: START })], expect.anything());
    expect(JSON.stringify(create.mock.calls)).not.toContain('0000');
  });
  it('VISIT-CARE-01-UTCID02 unassigned sitter cannot view home access notes', async () => {
    const { service, create } = setup({ at: START });
    await expect(service.accessNotes({ ...sitter, userId: ids.other }, ids.visit)).rejects.toMatchObject({ status: 404 });
    expect(create).not.toHaveBeenCalled();
  });
  it('VISIT-CARE-01-UTCID03 allows access at exactly 1 hour before visit start', async () => {
    await expect(setup({ at: new Date(+START - HOUR) }).service.accessNotes(sitter, ids.visit)).resolves.toMatchObject({ privateAccessNotes: 'Mã cổng giả lập 0000' });
  });
  it('VISIT-CARE-01-UTCID04 denies access 1 ms before the 1-hour pre-visit window', async () => {
    const { service, create } = setup({ at: new Date(+START - HOUR - 1) });
    await expect(service.accessNotes(sitter, ids.visit)).rejects.toMatchObject({ status: 403, code: 'ACCESS_WINDOW_CLOSED' });
    expect(create).not.toHaveBeenCalled();
  });
  it('VISIT-CARE-01-UTCID05 denies access after check-out', async () => {
    const { service } = setup({ at: new Date(+START + HOUR), visit: { state: 'IN_PROGRESS', checkOutAt: new Date(+START + HOUR / 2) } });
    await expect(service.accessNotes(sitter, ids.visit)).rejects.toMatchObject({ status: 403, code: 'ACCESS_WINDOW_CLOSED' });
  });
  it('VISIT-CARE-01-UTCID06 denies replacement sitter before handover acceptance', async () => {
    const { service } = setup({ at: START, visit: { handoverRequired: true, handoverAccepted: false } });
    await expect(service.accessNotes(sitter, ids.visit)).rejects.toMatchObject({ status: 403, code: 'HANDOVER_REQUIRED' });
  });
  it('VISIT-CARE-01-UTCID07 allows replacement sitter after handover acceptance', async () => {
    const { service } = setup({ at: START, visit: { handoverRequired: true, handoverAccepted: true } });
    await expect(service.accessNotes(sitter, ids.visit)).resolves.toMatchObject({ privateAccessNotes: 'Mã cổng giả lập 0000' });
  });
  it('VISIT-CARE-01-UTCID08 Staff role cannot use sitter access notes endpoint', async () => {
    await expect(setup({ at: START }).service.accessNotes({ userId: ids.sitter, roles: ['STAFF'], state: 'ACTIVE' }, ids.visit)).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
  });
});

describe('VISIT-CARE-02 get', () => {
  it('VISIT-CARE-02-UTCID01 returns pet profile, care instructions, and access window without leaking access notes', async () => {
    const result = await setup().service.get(sitter, ids.visit);
    expect(result).toMatchObject({ visitId: ids.visit, pets: [{ name: 'Milo', breedName: 'Poodle' }], careInstructions: { customerInstructions: 'Cho ăn 1 bát' }, accessOpensAt: new Date(+START - HOUR) });
    expect(JSON.stringify(result)).not.toContain('Mã cổng giả lập');
  });
  it('VISIT-CARE-02-UTCID02 another sitter cannot open visit details', async () => {
    await expect(setup().service.get({ ...sitter, userId: ids.other }, ids.visit)).rejects.toMatchObject({ status: 404, code: 'RESOURCE_NOT_FOUND' });
  });
  it('VISIT-CARE-02-UTCID03 requires re-acknowledgement when instructions changed after assignment', async () => {
    const { service } = setup({ visit: { currentInstructionVersion: 2, acknowledgedInstructionVersion: 1 } });
    await expect(service.get(sitter, ids.visit)).resolves.toMatchObject({ acknowledged: false, careInstructions: { requiresAcknowledgement: true, acknowledgedAt: null } });
  });
  it('VISIT-CARE-02-UTCID04 does not require acknowledgement when latest instruction version is already acknowledged', async () => {
    const { service } = setup({ visit: { currentInstructionVersion: 2, acknowledgedInstructionVersion: 2 } });
    await expect(service.get(sitter, ids.visit)).resolves.toMatchObject({ careInstructions: { requiresAcknowledgement: false } });
  });
});

describe('VISIT-CARE-03 acknowledge', () => {
  const KEY = 'r51-care-ack-0001';
  const changed = { currentInstructionVersion: 2, acknowledgedInstructionVersion: 1 };
  it('VISIT-CARE-03-UTCID01 acknowledges updated instructions, records timestamp, and clears prompt', async () => {
    const { service, visit, create } = setup({ visit: changed });
    const { version } = await service.get(sitter, ids.visit);
    await expect(service.acknowledge(sitter, ids.visit, { version }, KEY)).resolves.toMatchObject({ acknowledged: true, acknowledgedAt: new Date(+START - HOUR), instructionVersion: 2 });
    expect(visit).toMatchObject({ acknowledgedInstructionVersion: 2, careAcknowledgement: { sitterId: ids.sitter } });
    expect(create).toHaveBeenCalledTimes(1);
    await expect(service.get(sitter, ids.visit)).resolves.toMatchObject({ acknowledged: true, careInstructions: { requiresAcknowledgement: false } });
  });
  it('VISIT-CARE-03-UTCID02 rejects acknowledgement with version conflict if instructions changed after page load', async () => {
    const { service, visit, updateOne } = setup({ visit: changed });
    const { version } = await service.get(sitter, ids.visit);
    visit.snapshots.care.customerInstructions = 'Cho ăn 2 bát';
    await expect(service.acknowledge(sitter, ids.visit, { version }, KEY)).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
    expect(updateOne).not.toHaveBeenCalled();
  });
  it('VISIT-CARE-03-UTCID03 another sitter cannot acknowledge on behalf of assigned sitter', async () => {
    const { service, updateOne } = setup({ visit: changed });
    await expect(service.acknowledge({ ...sitter, userId: ids.other }, ids.visit, { version: 'a'.repeat(64) }, KEY)).rejects.toMatchObject({ status: 404 });
    expect(updateOne).not.toHaveBeenCalled();
  });
  it('VISIT-CARE-03-UTCID04 duplicate acknowledgement submission records read timestamp only once', async () => {
    const { service, updateOne } = setup({ visit: changed });
    const { version } = await service.get(sitter, ids.visit);
    const first = await service.acknowledge(sitter, ids.visit, { version }, KEY);
    await expect(service.acknowledge(sitter, ids.visit, { version }, KEY)).resolves.toEqual(first);
    expect(updateOne).toHaveBeenCalledTimes(1);
  });
});

describe('VISIT-REPORT-01 projectVisitCareReport', () => {
  const asOf = new Date('2026-12-12T12:00:00Z');
  const visit = (over = {}) => ({ _id: ids.visit, state: 'COMPLETED', sitterId: ids.sitter, startAt: START, endAt: new Date(+START + HOUR), checkInAt: START, checkOutAt: new Date(+START + HOUR),
    customerNote: 'Bé ăn tốt.', checklist: [{ itemId: 'feed', status: 'DONE' }, { itemId: 'walk', status: 'SKIPPED', reason: 'Trời mưa' }],
    snapshots: { serviceName: 'Trông tại nhà', checklistItems: [{ itemId: 'feed', label: 'Cho ăn' }], pets: [{ id: ids.pet, name: 'Milo' }] },
    evidenceRefs: [{ kind: 'CHECK_IN', mediaId: 'a'.repeat(64) }, { kind: 'CHECK_OUT', mediaId: 'b'.repeat(64) }], ...over });
  it('VISIT-REPORT-01-UTCID01 includes check-in/check-out photos, checklist, and customer note', () => {
    expect(projectVisitCareReport(visit(), { asOf, sitterName: 'Người chăm sóc giả lập' })).toMatchObject({ reportReady: true, customerNote: 'Bé ăn tốt.',
      checklist: [{ label: 'Cho ăn', status: 'DONE' }, { status: 'SKIPPED', reason: 'Trời mưa' }], evidence: [{ kind: 'CHECK_IN' }, { kind: 'CHECK_OUT' }], sitterName: 'Người chăm sóc giả lập' });
  });
  it('VISIT-REPORT-01-UTCID02 report is not ready before check-out', () => {
    expect(projectVisitCareReport(visit({ state: 'IN_PROGRESS', checkOutAt: null }), { asOf })).toMatchObject({ reportReady: false, checkOutAt: null });
  });
  it('VISIT-REPORT-01-UTCID03 report is ready when checkOutAt equals asOf and not ready 1 ms later', () => {
    expect(projectVisitCareReport(visit({ checkOutAt: asOf }), { asOf }).reportReady).toBe(true);
    expect(projectVisitCareReport(visit({ checkOutAt: new Date(+asOf + 1) }), { asOf }).reportReady).toBe(false);
  });
  it('VISIT-REPORT-01-UTCID04 filters to valid check-in/check-out photos without leaking private access notes', () => {
    const report = projectVisitCareReport(visit({ evidenceRefs: [{ kind: 'OTHER', mediaId: 'c'.repeat(64) }, { kind: 'CHECK_IN', mediaId: 'sai-ma' }],
      snapshots: { care: { privateAccessNotes: 'Mã cổng giả lập' } } }), { asOf });
    expect(report.evidence).toEqual([]);
    expect(JSON.stringify(report)).not.toContain('Mã cổng giả lập');
  });
});
