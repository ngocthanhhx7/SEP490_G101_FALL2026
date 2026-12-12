import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Types } from 'mongoose';
import { startMemoryMongo } from './support/memory-mongo.js';
import { identityModels } from '../../../src/models/identity.model.js';
import { sitterApplicationModels } from '../../../src/models/sitter-application.model.js';
import { userModel } from '../../../src/models/user.model.js';
import { createSitterApplicationService } from '../../../src/services/sitter-application.service.js';

// R51 · UC-17 View Sitter Applications, UC-18 Approve or Reject Sitter Application (details, documents, checklist).
// Expected results come from Report 3 (III.5.2.1, III.5.2.2, GBR-02). Applicants and documents are synthetic; no storage is called.
const NOW = Date.parse('2026-12-12T03:00:00Z');
const oid = () => new Types.ObjectId();
const admin = { userId: String(oid()), roles: ['ADMIN'], state: 'ACTIVE' };
const staff = { userId: String(oid()), roles: ['STAFF'], state: 'ACTIVE' };
const checklist = { validIdentity: true, adult: true, portrait: true, petExperience: true };
const image = { body: Buffer.from('anh-gia-lap'), contentType: 'image/png' };
let db, Applicant, Audit, service, readFile, number;

beforeAll(async () => {
  db = await startMemoryMongo('synthetic_r51_applications');
  const User = userModel(db.connection), models = sitterApplicationModels(db.connection);
  identityModels(db.connection);
  ({ SitterApplication: Applicant, SitterApplicationAudit: Audit } = models);
  readFile = jest.fn();
  service = createSitterApplicationService({ connection: db.connection, User, Applicant, Audit, SitterStatus: models.SitterStatus,
    contactCrypto: { lookup: value => value, encrypt: value => value, decrypt: value => value }, privateMedia: { readDocument: readFile },
    lookupSecret: 'gia-lap-'.repeat(5), cursorSecret: 'gia-lap-'.repeat(5), employmentDocuments: { activate: async () => {} }, clock: () => NOW });
  await db.ready();
}, 600000);
afterAll(async () => { await db?.stop(); }, 30000);
beforeEach(async () => { number = 0; readFile.mockReset().mockResolvedValue(image); await db.clear(); });

async function application(over = {}) {
  const _id = oid(), n = ++number;
  await db.col(Applicant.collection.name).insertOne({ _id, displayName: `Ứng viên ${n}`, contactChannel: 'EMAIL', contactCiphertext: `ung-vien-${n}@example.test`, contactLookupKey: `lien-he-${n}`, phoneCiphertext: `+8490000000${n}`,
    identityLookupKey: `giay-to-${n}`, ageEligible: true, ageCheckedAt: new Date(NOW), experience: 'Ba năm chăm mèo', employmentType: 'FULL_TIME', requestedServices: ['Dắt chó đi dạo'], workAreas: ['Quận 1'],
    privateDocuments: [{ documentId: 'mat-truoc', documentType: 'IDENTITY_FRONT', storageRef: `kho-rieng-${n}` }], state: 'PENDING', version: 0, submissionKeyDigest: `khoa-gui-${n}`,
    createdAt: new Date(NOW - 86400000 * (10 - n)), updatedAt: new Date(NOW), ...over });
  return String(_id);
}

describe('APPLICATION-08 list', () => {
  const list = (query = {}, actor = admin) => service.list({ query: { sortOrder: 'asc', ...query }, actor });
  it('APPLICATION-08-UTCID01 Pending tab lists oldest pending application first with per-tab counts', async () => {
    await application(); await application(); await application({ state: 'INTERVIEW' });
    const result = await list({ state: 'PENDING' });
    expect(result.applications.map(row => row.displayName)).toEqual(['Ứng viên 1', 'Ứng viên 2']);
    expect(result.summary).toMatchObject({ total: 3, byState: { PENDING: 2, INTERVIEW: 1, APPROVED: 0 } });
  });
  it('APPLICATION-08-UTCID02 searches by full name, phone number, or application code', async () => {
    await application({ displayName: 'Trần Giả Lập' }); await application({ displayName: 'Lê Mô Phỏng' });
    const [{ applicationCode }] = (await list({ search: 'trần' })).applications;
    for (const search of ['trần', '0900000001', applicationCode]) expect((await list({ search })).applications.map(row => row.displayName)).toEqual(['Trần Giả Lập']);
  });
  it('APPLICATION-08-UTCID03 search box accepts 50 characters and rejects 51 characters', async () => {
    await expect(list({ search: 'a'.repeat(50) })).resolves.toMatchObject({ applications: [] });
    await expect(list({ search: 'a'.repeat(51) })).rejects.toMatchObject({ status: 422 });
  });
  it('APPLICATION-08-UTCID04 Staff account cannot view applications list', async () => {
    await expect(list({}, staff)).rejects.toMatchObject({ status: 403 });
  });
  it('APPLICATION-08-UTCID05 with 21 applications, first page returns 20 and next page returns 1', async () => {
    for (let count = 0; count < 21; count += 1) await application({ createdAt: new Date(NOW - 1000 * (30 - count)) });
    const first = await list();
    expect(first.applications).toHaveLength(20);
    expect((await list({ cursor: first.nextCursor })).applications.map(row => row.displayName)).toEqual(['Ứng viên 21']);
  });
});

describe('APPLICATION-09 get', () => {
  const get = (applicationId, actor = admin) => service.get({ applicationId, actor });
  it('APPLICATION-09-UTCID01 views applicant profile with timeline and writes view audit log', async () => {
    const id = await application({ state: 'UNDER_REVIEW', version: 1 });
    await Audit.create({ actorId: admin.userId, actorRoles: ['ADMIN'], action: 'APPLICATION_REVIEW_STARTED', resourceId: id, occurredAt: new Date(NOW - 3600000), state: 'UNDER_REVIEW' });
    await expect(get(id)).resolves.toMatchObject({ state: 'UNDER_REVIEW', phoneNumber: '+84900000001', experience: 'Ba năm chăm mèo', timeline: [{ state: 'PENDING' }, { state: 'UNDER_REVIEW', occurredAt: new Date(NOW - 3600000).toISOString() }] });
    expect(await Audit.countDocuments({ action: 'APPLICATION_VIEWED', resourceId: id })).toBe(1);
  });
  it('APPLICATION-09-UTCID02 Staff account cannot view applicant profile', async () => {
    await expect(get(await application(), staff)).rejects.toMatchObject({ status: 403 });
  });
  it('APPLICATION-09-UTCID03 non-existent or malformed application ID returns 404', async () => {
    for (const id of [String(oid()), 'ma-sai']) await expect(get(id)).rejects.toMatchObject({ status: 404 });
  });
});

describe('APPLICATION-10 readDocument', () => {
  const read = (applicationId, over = {}) => service.readDocument({ applicationId, documentId: 'mat-truoc', actor: admin, ...over });
  it('APPLICATION-10-UTCID01 Admin opens identity document and records document access audit log', async () => {
    const id = await application();
    await expect(read(id)).resolves.toEqual(image);
    expect(readFile).toHaveBeenCalledWith({ storageRef: 'kho-rieng-1' });
    expect(await Audit.countDocuments({ action: 'APPLICATION_DOCUMENT_REQUESTED', documentId: 'mat-truoc' })).toBe(1);
  });
  it('APPLICATION-10-UTCID02 Staff account cannot open identity document', async () => {
    const id = await application();
    await expect(read(id, { actor: staff })).rejects.toMatchObject({ status: 403 });
    expect(readFile).not.toHaveBeenCalled();
  });
  it('APPLICATION-10-UTCID03 document not belonging to this application returns 404', async () => {
    await expect(read(await application(), { documentId: 'giay-to-khac' })).rejects.toMatchObject({ status: 404 });
    expect(readFile).not.toHaveBeenCalled();
  });
  it('APPLICATION-10-UTCID04 returns 503 when private document storage fails', async () => {
    const id = await application(); readFile.mockRejectedValue(new Error('kho giả lập lỗi'));
    await expect(read(id)).rejects.toMatchObject({ status: 503, code: 'PROVIDER_UNAVAILABLE' });
  });
});

describe('APPLICATION-11 saveAssessment', () => {
  const KEY = 'r51-assessment-0001';
  const save = (applicationId, over = {}, { actor = admin, key = KEY } = {}) => service.saveAssessment({ applicationId, idempotencyKey: key, actor,
    body: { expectedVersion: 0, expectedAssessmentVersion: 0, checklist, callAt: null, outcome: null, ...over } });
  const interview = { callAt: '2026-12-12T09:30:00+07:00', outcome: 'PASSED', interviewNote: 'Trả lời tốt' };
  const saved = id => Applicant.findById(id).lean();
  it('APPLICATION-11-UTCID01 saves four checklist items, call time, outcome, and note at Interview stage', async () => {
    const id = await application({ state: 'INTERVIEW' });
    await expect(save(id, interview)).resolves.toMatchObject({ state: 'INTERVIEW', assessmentVersion: 1, replayed: false });
    expect(await saved(id)).toMatchObject({ interviewNote: 'Trả lời tốt', assessment: { checklist, outcome: 'PASSED', callAt: new Date('2026-12-12T02:30:00Z') } });
  });
  it('APPLICATION-11-UTCID02 rejects interview outcome before reaching Interview stage', async () => {
    const id = await application({ state: 'UNDER_REVIEW' });
    await expect(save(id, interview)).rejects.toMatchObject({ status: 409, code: 'APPLICATION_STAGE_REQUIRED' });
    expect((await saved(id)).assessment).toBeUndefined();
  });
  it('APPLICATION-11-UTCID03 rejects invalid interview outcome or malformed call timestamp', async () => {
    const id = await application({ state: 'INTERVIEW' });
    for (const over of [{ outcome: 'TAM_DUOC' }, { callAt: '12/12/2026 09:30' }]) await expect(save(id, { ...interview, ...over })).rejects.toMatchObject({ status: 422 });
  });
  it('APPLICATION-11-UTCID04 Staff account cannot save assessment', async () => {
    await expect(save(await application({ state: 'INTERVIEW' }), interview, { actor: staff })).rejects.toMatchObject({ status: 403 });
  });
  it('APPLICATION-11-UTCID05 concurrent Admin updates fail with version conflict requiring reload', async () => {
    const id = await application({ state: 'INTERVIEW' }); await save(id, interview);
    await expect(save(id, { ...interview, outcome: 'NOT_PASSED' }, { key: 'r51-assessment-0002' })).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
    expect((await saved(id)).assessment.outcome).toBe('PASSED');
  });
  it('APPLICATION-11-UTCID06 allows saving partial checklist during Under Review stage', async () => {
    const id = await application({ state: 'UNDER_REVIEW' }), partial = { ...checklist, portrait: false };
    await save(id, { checklist: partial });
    expect((await saved(id)).assessment).toMatchObject({ checklist: partial, callAt: null, outcome: null });
  });
});
