import { beforeAll, afterAll, test, expect } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import request from 'supertest';
import express from 'express';
import { createHmac } from 'node:crypto';
import { payrollRuntimeModule } from '../../src/routes/employee-payroll.routes.js';
import { errorHandler, requestId } from '../../src/middlewares/http.js';
import { createContactCrypto } from '../../src/services/contact-crypto.service.js';
import { createEmploymentDocumentService } from '../../src/services/payroll/employment-document.service.js';
import { replacementContractReference } from '../../src/services/payroll/contract-renewal.service.js';

const lookupSecret = 'synthetic-lookup-secret-for-contract-renewal-tests';
const encryptionKey = '0123456789abcdef0123456789abcdef';
const crypto = createContactCrypto({ lookupSecret, encryptionKey });
const oid = () => new mongoose.Types.ObjectId();
const identityNumber = '001095000001';
let replica, connection, app, payroll, at = new Date('2026-11-10T03:00:00Z');
const admin = { userId: String(oid()), roles: ['ADMIN'], state: 'ACTIVE' };
const sitterId = oid(), applicationId = oid();
const sitter = { userId: String(sitterId), roles: ['PET_SITTER'], state: 'ACTIVE' };

const terms = (over = {}) => ({
  employerName: 'Công ty Synthetic', employerAddress: '1 Đường Synthetic', employerPhone: '0900000000', employerEmail: 'hr@example.com',
  registrationNumber: '0101010101', representativeName: 'Admin Synthetic', representativeTitle: 'Giám đốc', authorityBasis: 'Điều lệ công ty',
  employeeName: 'Sitter Synthetic', employeePhone: '0911111111', employeeEmail: 'sitter@example.com', nationality: 'Việt Nam',
  dateOfBirth: '1995-01-01', gender: 'Nữ', residence: 'Cầu Giấy, Hà Nội', identityNumber, identityIssuedOn: '2020-01-01',
  identityIssuedBy: 'Cục Cảnh sát QLHC', jobTitle: 'Nhân viên chăm sóc thú cưng', duties: 'Chăm sóc thú cưng', workplace: 'Hà Nội',
  workplaceReference: 'Phường Dịch Vọng', signingPlace: 'Hà Nội', plannedSigningOn: '2026-11-10', effectiveOn: '2026-11-15',
  payMethod: 'Chuyển khoản', paySchedule: 'Ngày 15 hàng tháng', salaryReview: 'Hằng năm', restRules: 'Theo luật', protection: 'Đủ trang bị',
  insurance: 'Theo luật', training: 'Có hướng dẫn', monthlyBaseVnd: 10000000, monthlyAllowanceVnd: 500000, workplaceRegion: 1,
  employmentType: 'FULL_TIME', termType: 'FIXED', endsOn: '2027-11-15', ...over
});
const http = (method, path) => request(app)[method](path).set('x-test-actor', 'admin').set('X-CSRF-Token', 'test-csrf')
  .set('Origin', 'http://127.0.0.1').set('Host', '127.0.0.1');

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_contract_renewal' }).asPromise();
  const sessions = { authenticate: async req => {
    const actor = ({ admin, sitter })[req.get('x-test-actor')]; return actor ? { ...actor, expiresAt: at.getTime() + 60000 } : null;
  }, verifyCsrf: async (_actor, token) => token === 'test-csrf' };
  const module = payrollRuntimeModule({ config: { auth: { enabled: true, contactLookupSecret: lookupSecret, contactEncryptionKey: encryptionKey } },
    connection, sessionService: sessions, clock: () => at.getTime() });
  payroll = module.service;
  createEmploymentDocumentService({ connection, crypto, lookupSecret, clock: () => at.getTime() });
  for (const model of Object.values(connection.models)) { await model.createCollection(); await model.createIndexes(); }
  await connection.collection('users').insertMany([
    { _id: new mongoose.Types.ObjectId(admin.userId), displayName: 'Admin Synthetic', state: 'ACTIVE', roles: ['ADMIN'] },
    { _id: sitterId, displayName: 'Sitter Synthetic', state: 'ACTIVE', roles: ['PET_SITTER'] }
  ]);
  await connection.collection('sitterapplications').insertOne({
    _id: applicationId, state: 'APPROVED', version: 4, provisionedUserId: sitterId, displayName: 'Sitter Synthetic', employmentType: 'FULL_TIME',
    workAreas: ['Phường Dịch Vọng'], identityLookupKey: createHmac('sha256', lookupSecret).update('applicant-identity\0' + identityNumber).digest('hex'),
    applicantParticularsCiphertext: crypto.encrypt(JSON.stringify({ identityNumber, dateOfBirth: '1995-01-01', gender: 'Nữ',
      residence: 'Cầu Giấy, Hà Nội', identityIssuedOn: '2020-01-01', identityIssuedBy: 'Cục Cảnh sát QLHC' }))
  });
  app = express(); app.use(express.json(), requestId); app.use(module.mount, module.router); app.use(errorHandler(() => {}));
  // A contract recorded before this workflow existed: no stored signed document behind it.
  await payroll.recordContract(admin, { employeeId: String(sitterId), expectedVersion: 0, employmentType: 'FULL_TIME', salaryBasis: 'GROSS',
    monthlyBaseVnd: 10000000, monthlyAllowanceVnd: 200000, payCycle: 'MONTHLY', weeklyMinutes: 2640, signedAt: '2026-09-25T00:00:00+07:00',
    effectiveAt: '2026-10-01T00:00:00+07:00', contractReference: 'paper-15-2025', workplaceRegion: 1, workplaceReference: 'Phường Dịch Vọng' }, 'legacy-contract-001');
}, 600000);
afterAll(async () => { await connection?.close(); await replica?.stop(); }, 30000);

test('contract numbers follow the employee code and the signing count', () => {
  expect(replacementContractReference('NV-2026-000012', 1)).toBe('HDLD-2026-000012');
  expect(replacementContractReference('NV-2026-000012', 2)).toBe('HDLD-2026-000012-02');
  expect(replacementContractReference('NV-2026-000012', 11)).toBe('HDLD-2026-000012-11');
  expect(() => replacementContractReference('legacy', 2)).toThrow();
});

test('replacement contract goes draft -> printed -> signed and records the next version with a system number', async () => {
  const path = `/api/v1/payroll/contracts/${sitterId}/renewal`;
  await request(app).get(path).expect(401);
  await request(app).get(path).set('x-test-actor', 'sitter').expect(403);
  await request(app).post(path).set('x-test-actor', 'admin').send({}).expect(403);
  await request(app).post('/api/v1/payroll/contracts').set('x-test-actor', 'admin').set('X-CSRF-Token', 'test-csrf').send({}).expect(404);

  const first = (await http('get', path).expect(200).expect('Cache-Control', 'private, no-store')).body.data;
  // A contract recorded before the signing workflow is shown without an invented signed copy.
  expect(first.latestContract).toMatchObject({ version: 1, contractReference: 'paper-15-2025', signedOn: '2026-09-25', monthlyBaseVnd: 10000000,
    monthlyAllowanceVnd: 200000, weeklyMinutes: 2640, workplaceRegion: 1, workplaceReference: 'Phường Dịch Vọng', document: null });
  expect(first.subject).toMatchObject({ id: String(sitterId), displayName: 'Sitter Synthetic', version: 1, employmentType: 'FULL_TIME', editable: true });
  expect(first.current).toBeNull();
  // Without a stored signed contract the private particulars come from the approved application.
  expect(first.prefill.terms).toMatchObject({ identityNumber, residence: 'Cầu Giấy, Hà Nội', monthlyAllowanceVnd: '200000', workplaceRegion: '1' });
  expect(first.prefill.warnings.join(' ')).toMatch(/chưa có bản ký lưu trong hệ thống/);
  expect(first.prefill.terms).not.toHaveProperty('effectiveOn');

  // The new start date must be after the current contract's start date.
  await http('post', path).set('Idempotency-Key', 'renewal-too-early').send({ expectedContractVersion: 1, expectedRevision: 0,
    terms: terms({ plannedSigningOn: '2026-09-30', effectiveOn: '2026-10-01' }) }).expect(422);
  await http('post', path).set('Idempotency-Key', 'renewal-wrong-identity').send({ expectedContractVersion: 1, expectedRevision: 0,
    terms: terms({ identityNumber: '001095999999' }) }).expect(409);

  const draft = (await http('post', path).set('Idempotency-Key', 'renewal-draft-001')
    .send({ expectedContractVersion: 1, expectedRevision: 0, terms: terms() }).expect(201)).body.data;
  const code = (await payroll.models.EmploymentContract.findOne({ employeeId: sitterId, version: 1 }).lean()).employeeCode;
  expect(draft).toMatchObject({ state: 'DRAFT', targetVersion: 2, replacesReference: 'paper-15-2025',
    reference: replacementContractReference(code, 2) });
  expect(draft.reference).toMatch(/^HDLD-2026-\d{6}-02$/);
  expect(draft.terms.weeklyMinutes).toBe(2400);

  // Editing keeps one document and one number; a stale revision is rejected.
  const edited = (await http('post', path).set('Idempotency-Key', 'renewal-draft-002')
    .send({ expectedContractVersion: 1, expectedRevision: draft.revision, terms: terms({ monthlyAllowanceVnd: 700000 }) }).expect(201)).body.data;
  expect(edited).toMatchObject({ id: draft.id, reference: draft.reference, revision: draft.revision + 1, state: 'DRAFT' });
  await http('post', path).set('Idempotency-Key', 'renewal-draft-stale')
    .send({ expectedContractVersion: 1, expectedRevision: draft.revision, terms: terms() }).expect(409);
  // A -> B -> replay A: the retry returns the original result A, not the document as B left it.
  const replayedDraft = (await http('post', path).set('Idempotency-Key', 'renewal-draft-001')
    .send({ expectedContractVersion: 1, expectedRevision: 0, terms: terms() })).body.data;
  expect(replayedDraft).toEqual(draft);
  expect(replayedDraft).toMatchObject({ revision: draft.revision, terms: { monthlyAllowanceVnd: 500000 } });
  await http('post', path).set('Idempotency-Key', 'renewal-draft-001')
    .send({ expectedContractVersion: 1, expectedRevision: 0, terms: terms({ monthlyAllowanceVnd: 600000 }) }).expect(409);

  const decisions = `${path}/${draft.id}/decisions`;
  const issued = (await http('post', decisions).set('Idempotency-Key', 'renewal-issue-001')
    .send({ action: 'ISSUE', termsHash: edited.termsHash }).expect(200)).body.data;
  expect(issued.state).toBe('ISSUED');
  const signBody = { action: 'SIGN', termsHash: edited.termsHash, signedOn: '2026-11-10', archiveReference: 'Tủ hồ sơ A1', bothPartiesSigned: true };
  await http('post', decisions).set('Idempotency-Key', 'renewal-sign-wrong-day').send({ ...signBody, signedOn: '2026-11-09' }).expect(422);

  const signed = (await http('post', decisions).set('Idempotency-Key', 'renewal-sign-001').send(signBody).expect(200)).body.data;
  expect(signed).toMatchObject({ state: 'ACTIVATED', archiveReference: 'Tủ hồ sơ A1' });
  // Same key and the same normalized payload replays the original result; any other signing payload is refused.
  const replay = (await http('post', decisions).set('Idempotency-Key', 'renewal-sign-001').send(signBody).expect(200)).body.data;
  expect(replay).toEqual(signed);
  const padded = (await http('post', decisions).set('Idempotency-Key', 'renewal-sign-001')
    .send({ ...signBody, archiveReference: '  Tủ hồ sơ A1 ' }).expect(200)).body.data;
  expect(padded).toEqual(signed);
  await http('post', decisions).set('Idempotency-Key', 'renewal-sign-001').send({ ...signBody, archiveReference: 'Tủ hồ sơ B2' }).expect(409);
  await http('post', decisions).set('Idempotency-Key', 'renewal-issue-001').send(signBody).expect(409);
  const archived = await connection.collection('employmentdocuments').findOne({ _id: new mongoose.Types.ObjectId(signed.id) });
  expect(archived.archiveReference).toBe('Tủ hồ sơ A1');

  const contracts = await payroll.models.EmploymentContract.find({ employeeId: sitterId }).sort({ version: 1 }).select('+contractReference').lean();
  expect(contracts).toHaveLength(2);
  expect(contracts[1]).toMatchObject({ version: 2, contractReference: draft.reference, monthlyAllowanceVnd: 700000, weeklyMinutes: 2400,
    workScheduleMode: 'SELF_REGISTERED', minimumWeeklyMinutes: 2400 });
  expect(String(contracts[1].documentId)).toBe(draft.id);
  expect(contracts[0].endsAt).toEqual(new Date('2026-11-15T00:00:00+07:00'));
  const stored = await connection.collection('employmentdocuments').findOne({ _id: new mongoose.Types.ObjectId(draft.id) });
  expect(String(stored.contractId)).toBe(String(contracts[1]._id));

  // The next signing starts from the terms that were signed, with fresh dates.
  const next = (await http('get', path).expect(200)).body.data;
  expect(next.current).toBeNull();
  expect(next.latestContract).toMatchObject({ version: 2, contractReference: draft.reference, effectiveOn: '2026-11-15' });
  expect(next.latestContract).toMatchObject({ signedOn: '2026-11-10', monthlyAllowanceVnd: 700000 });
  expect(next.latestContract.document).toMatchObject({ id: draft.id, reference: draft.reference, state: 'ACTIVATED',
    archiveReference: 'Tủ hồ sơ A1', replacesReference: 'paper-15-2025', terms: { employerName: 'Công ty Synthetic', effectiveOn: '2026-11-15' } });
  expect(next.prefill.sources.identityNumber).toBe('PREVIOUS_SIGNED_CONTRACT');
  expect(next.prefill.terms).toMatchObject({ employerName: 'Công ty Synthetic', monthlyAllowanceVnd: '700000' });
  expect(next.prefill.terms).not.toHaveProperty('plannedSigningOn');
  expect(next.prefill.terms).not.toHaveProperty('effectiveOn');
  expect(next.prefill.previousTerm).toEqual({ effectiveOn: '2026-11-15', endsOn: '2027-11-15' });

  // A later contract recorded without a signed copy still prefills from the newest signed contract, not the application.
  await payroll.recordContract(admin, { employeeId: String(sitterId), expectedVersion: 2, employmentType: 'FULL_TIME', salaryBasis: 'GROSS',
    monthlyBaseVnd: 10000000, monthlyAllowanceVnd: 900000, payCycle: 'MONTHLY', weeklyMinutes: 2400, signedAt: '2026-11-10T00:00:00+07:00',
    effectiveAt: '2026-12-01T00:00:00+07:00', contractReference: 'paper-recorded-v3', workplaceRegion: 2, workplaceReference: 'Phường Láng' }, 'manual-contract-v3');
  const afterManual = (await http('get', path).expect(200)).body.data;
  expect(afterManual.latestContract).toMatchObject({ version: 3, contractReference: 'paper-recorded-v3', document: null });
  expect(afterManual.prefill.sources).toMatchObject({ employerName: 'PREVIOUS_SIGNED_CONTRACT', identityNumber: 'PREVIOUS_SIGNED_CONTRACT',
    monthlyAllowanceVnd: 'CURRENT_CONTRACT', workplaceRegion: 'CURRENT_CONTRACT' });
  expect(afterManual.prefill.terms).toMatchObject({ employerName: 'Công ty Synthetic', registrationNumber: '0101010101', authorityBasis: 'Điều lệ công ty',
    representativeTitle: 'Giám đốc', monthlyAllowanceVnd: '900000', workplaceRegion: '2', workplaceReference: 'Phường Láng' });
  expect(afterManual.prefill.warnings.join(' ')).toContain(`hợp đồng đã ký số ${draft.reference}`);
});

test('onboarding contract reads ignore replacement documents of the same application', async () => {
  const onboarding = createEmploymentDocumentService({ connection, crypto, lookupSecret, clock: () => at.getTime() });
  const view = await onboarding.get(admin, String(applicationId));
  expect(view.current).toBeNull();
  expect(view.history).toEqual([]);
  expect(await connection.collection('employmentdocuments').countDocuments({ applicationId, kind: 'RENEWAL' })).toBe(1);
});
