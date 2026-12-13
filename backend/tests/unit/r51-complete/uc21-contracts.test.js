import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { createHmac } from 'node:crypto';
import { Types } from 'mongoose';
import { knownDefect } from './support/known-defect.js';
import { startMemoryMongo } from './support/memory-mongo.js';
import { employmentTerms } from '../../fixtures/employment-terms.js';
import { employeePayrollPolicyResolver as policy } from '../../../src/constants/employee-payroll-policy.js';
import { createContactCrypto } from '../../../src/services/contact-crypto.service.js';
import { createContractRenewalService } from '../../../src/services/payroll/contract-renewal.service.js';
import { createEmploymentPrefillService } from '../../../src/services/payroll/employment-prefill.service.js';
import { createPayrollService } from '../../../src/services/payroll/payroll.service.js';
import { employmentTermsInput } from '../../../src/validators/employment-document.validator.js';

// R51 · UC-21 Manage Pet Sitter Contracts. Expected results come from Report 3
// (III.5.3.1, GBR-31/45/55, MSG01/86/189/190). Synthetic people and keys only.
const lookupSecret = 'synthetic-lookup-secret-for-r51-contracts';
const crypto = createContactCrypto({ lookupSecret, encryptionKey: '0123456789abcdef0123456789abcdef' });
const identityNumber = '012345678901';
const oid = () => new Types.ObjectId();
const admin = { userId: String(oid()), roles: ['ADMIN'], state: 'ACTIVE' };
const staff = { userId: String(oid()), roles: ['STAFF'], state: 'ACTIVE' };
let db, payroll, renewal, sitterId, now;
const key = () => `r51-contract-${String(oid())}`;
const terms = (over = {}) => employmentTerms({ dateOfBirth: '1995-01-01', termType: 'FIXED', plannedSigningOn: '2026-12-12', effectiveOn: '2026-12-20', endsOn: '2027-12-20', ...over });

beforeAll(async () => {
  db = await startMemoryMongo('synthetic_r51_uc21');
  payroll = createPayrollService({ connection: db.connection, policy, clock: () => new Date(now), cursorSecret: 'synthetic-r51-cursor-secret-0123456789' });
  renewal = createContractRenewalService({ connection: db.connection, crypto, lookupSecret, policy, clock: () => now, recordSignedReplacement: payroll.recordSignedReplacement });
  await db.ready();
}, 600000);
afterAll(async () => { await db?.stop(); }, 30000);
beforeEach(async () => {
  now = Date.parse('2026-12-12T03:00:00Z');
  await db.clear();
  sitterId = oid();
  await db.col('users').insertMany([{ _id: new Types.ObjectId(admin.userId), displayName: 'Quản trị giả lập', state: 'ACTIVE', roles: ['ADMIN'] },
    { _id: sitterId, displayName: 'Người chăm sóc giả lập', state: 'ACTIVE', roles: ['PET_SITTER'] }]);
  await db.col('sitterapplications').insertOne({ _id: oid(), state: 'APPROVED', version: 4, provisionedUserId: sitterId, displayName: 'Người chăm sóc giả lập', employmentType: 'FULL_TIME', workAreas: ['Khu vực A'],
    identityLookupKey: createHmac('sha256', lookupSecret).update('applicant-identity\0' + identityNumber).digest('hex'),
    applicantParticularsCiphertext: crypto.encrypt(JSON.stringify({ identityNumber, dateOfBirth: '1995-01-01', gender: 'Nam', residence: 'Địa chỉ giả lập', identityIssuedOn: '2020-01-01', identityIssuedBy: 'Cơ quan giả lập' })) });
  await payroll.recordContract(admin, { employeeId: String(sitterId), expectedVersion: 0, employmentType: 'FULL_TIME', salaryBasis: 'GROSS', monthlyBaseVnd: 10000000, monthlyAllowanceVnd: 200000,
    payCycle: 'MONTHLY', weeklyMinutes: 2400, signedAt: '2026-11-20T00:00:00+07:00', effectiveAt: '2026-12-01T00:00:00+07:00', contractReference: 'HDLD-CU', workplaceRegion: 1, workplaceReference: 'Khu vực A' }, key());
});
const save = (over, body = {}, actor = admin) => renewal.save(actor, String(sitterId), { expectedContractVersion: 1, expectedRevision: 0, terms: terms(over), ...body }, key());
const decide = (row, body) => renewal.decide(admin, String(sitterId), row.id, { termsHash: row.termsHash, ...body }, key());
const signature = { action: 'SIGN', signedOn: '2026-12-12', archiveReference: 'Tủ giả lập A1', bothPartiesSigned: true };

describe('CONTRACT-IN-01 employmentTermsInput', () => {
  const check = over => employmentTermsInput(terms(over), now);
  const rejected = fields => expect.objectContaining({ status: 422, details: { fields: expect.objectContaining(fields) } });
  it('CONTRACT-IN-01-UTCID01 accepts 12-month full-time contract with minimum 40 hours per week', () => {
    expect(check()).toMatchObject({ employmentType: 'FULL_TIME', endsOn: '2027-12-20', minimumWeeklyMinutes: 2400 });
  });
  it('CONTRACT-IN-01-UTCID02 accepts exact 1-month and 36-month terms', () => {
    expect(check({ endsOn: '2027-01-20' }).endsOn).toBe('2027-01-20');
    expect(check({ endsOn: '2029-12-20' }).endsOn).toBe('2029-12-20');
  });
  it('CONTRACT-IN-01-UTCID03 rejects term under 1 month or over 36 months per MSG189', () => {
    for (const endsOn of ['2027-01-19', '2029-12-21']) expect(() => check({ endsOn })).toThrow(rejected({ endsOn: 'FIXED_TERM_RANGE' }));
  });
  it('CONTRACT-IN-01-UTCID04 blank required field returns MSG01', () => {
    expect(() => check({ duties: ' ' })).toThrow(expect.objectContaining({ code: 'CONTRACT_INFORMATION_REQUIRED', message: 'Trường này là bắt buộc.' }));
  });
  it('CONTRACT-IN-01-UTCID05 rejects non-whole-month term (1 month 5 days)', knownDefect({
    report3: () => { expect(() => check({ endsOn: '2027-01-25' })).toThrow(expect.objectContaining({ status: 422 })); },
    current: () => { expect(check({ endsOn: '2027-01-25' })).toMatchObject({ termType: 'FIXED', endsOn: '2027-01-25' }); }
  }));
  it('CONTRACT-IN-01-UTCID06 rejects indefinite contract since fixed term must be 1 to 36 months', knownDefect({
    report3: () => { expect(() => check({ termType: 'INDEFINITE', endsOn: undefined })).toThrow(expect.objectContaining({ status: 422 })); },
    current: () => { expect(check({ termType: 'INDEFINITE', endsOn: undefined })).toMatchObject({ termType: 'INDEFINITE' }); }
  }));
});

describe('CONTRACT-REN-01 get', () => {
  it('CONTRACT-REN-01-UTCID01 returns active contract and prefills data for replacement contract', async () => {
    const result = await renewal.get(admin, String(sitterId));
    expect(result).toMatchObject({ subject: { version: 1, editable: true }, latestContract: { version: 1, effectiveOn: '2026-12-01', monthlyBaseVnd: 10000000 }, prefill: { terms: { identityNumber } }, current: null });
    expect(result.prefill.terms).not.toHaveProperty('effectiveOn');
  });
  it('CONTRACT-REN-01-UTCID02 non-Admin staff cannot view contract details', async () => {
    await expect(renewal.get(staff, String(sitterId))).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
  });
  it('CONTRACT-REN-01-UTCID03 non-existent sitter returns 404', async () => {
    await expect(renewal.get(admin, String(oid()))).rejects.toMatchObject({ status: 404 });
  });
});

describe('CONTRACT-REN-02 save', () => {
  it('CONTRACT-REN-02-UTCID01 saves draft with system-generated second contract reference', async () => {
    await expect(save()).resolves.toMatchObject({ state: 'DRAFT', targetVersion: 2, reference: expect.stringMatching(/^HDLD-2026-\d{6}-02$/), replacesReference: 'HDLD-CU' });
  });
  it('CONTRACT-REN-02-UTCID02 rejects effective date equal to current contract per MSG86; accepts 1 day later', async () => {
    const dates = effectiveOn => ({ plannedSigningOn: '2026-12-01', effectiveOn, endsOn: effectiveOn.replace('2026', '2027') });
    await expect(save(dates('2026-12-01'))).rejects.toMatchObject({ status: 422, details: { fields: { effectiveOn: 'AFTER_CURRENT_CONTRACT' } } });
    await expect(save(dates('2026-12-02'))).resolves.toMatchObject({ state: 'DRAFT' });
  });
  it('CONTRACT-REN-02-UTCID03 rejects base salary mismatching approved payroll policy without saving', async () => {
    await expect(save({ monthlyBaseVnd: 12000000 })).rejects.toMatchObject({ status: 422, details: { fields: { monthlyBaseVnd: 'POLICY_MISMATCH' } } });
    expect(await db.col('employmentdocuments').countDocuments()).toBe(0);
  });
  it('CONTRACT-REN-02-UTCID04 rejects stale expectedContractVersion with version conflict', async () => {
    await expect(save({}, { expectedContractVersion: 0 })).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
  });
});

describe('CONTRACT-REN-03 decide', () => {
  it('CONTRACT-REN-03-UTCID01 issuing then confirming both signatures activates replacement contract', async () => {
    const issued = await decide(await save(), { action: 'ISSUE' });
    expect(issued.state).toBe('ISSUED');
    await expect(decide(issued, signature)).resolves.toMatchObject({ state: 'ACTIVATED', archiveReference: 'Tủ giả lập A1' });
    expect(await db.col('employmentcontracts').countDocuments({ employeeId: sitterId })).toBe(2);
  });
  it('CONTRACT-REN-03-UTCID02 cannot confirm signature before issuing print copy', async () => {
    await expect(decide(await save(), signature)).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
    expect(await db.col('employmentcontracts').countDocuments({ employeeId: sitterId })).toBe(1);
  });
  it('CONTRACT-REN-03-UTCID03 rejects missing archive reference or missing both-party signatures', async () => {
    const issued = await decide(await save(), { action: 'ISSUE' });
    await expect(decide(issued, { ...signature, archiveReference: ' ', bothPartiesSigned: false })).rejects.toMatchObject({ status: 422, details: { fields: { archiveReference: 'REQUIRED', bothPartiesSigned: 'REQUIRED_SIGNATURES' } } });
  });
  it('CONTRACT-REN-03-UTCID04 archive reference accepts 160 characters and rejects 161 characters', async () => {
    const issued = await decide(await save(), { action: 'ISSUE' });
    await expect(decide(issued, { ...signature, archiveReference: 'a'.repeat(161) })).rejects.toMatchObject({ status: 422, details: { fields: { archiveReference: 'ARCHIVE_REQUIRED' } } });
    await expect(decide(issued, { ...signature, archiveReference: 'a'.repeat(160) })).resolves.toMatchObject({ state: 'ACTIVATED' });
  });
});

describe('CONTRACT-PREFILL-01 get', () => {
  const prefill = async (over = {}) => {
    const application = await db.col('sitterapplications').findOne({ provisionedUserId: sitterId });
    return createEmploymentPrefillService({ connection: db.connection, crypto, lookupSecret }).get(admin, { ...application, ...over });
  };
  it('CONTRACT-PREFILL-01-UTCID01 prefills sitter particulars from approved application', async () => {
    await expect(prefill()).resolves.toMatchObject({ terms: { employeeName: 'Người chăm sóc giả lập', identityNumber, dateOfBirth: '1995-01-01', gender: 'Nam' }, warnings: [] });
  });
  it('CONTRACT-PREFILL-01-UTCID02 aborts prefill when identity lookup key mismatches approved application', async () => {
    await expect(prefill({ identityLookupKey: 'khoa-khac' })).rejects.toMatchObject({ status: 503, code: 'CONTRACT_PREFILL_UNAVAILABLE' });
  });
  it('CONTRACT-PREFILL-01-UTCID03 leaves identity blank with warning for legacy application without particulars', async () => {
    const result = await prefill({ applicantParticularsCiphertext: null });
    expect(result.terms).not.toHaveProperty('identityNumber');
    expect(result.warnings).toHaveLength(1);
  });
});

describe('CONTRACT-DIR-01 listContracts', () => {
  const list = (query = {}) => payroll.listContracts(admin, query);
  const replace = async effectiveOn => decide(await decide(await save({ effectiveOn, endsOn: effectiveOn.replace('2026', '2027') }), { action: 'ISSUE' }), signature);
  it('CONTRACT-DIR-01-UTCID01 shows one row per sitter with previous contract in history', async () => {
    await replace('2026-12-20');
    now = Date.parse('2026-12-21T03:00:00Z');
    const result = await list();
    expect(result.items).toEqual([expect.objectContaining({ version: 2, status: 'ACTIVE', history: [expect.objectContaining({ version: 1, status: 'ENDED', endsOn: '2026-12-19' })] })]);
    expect(result.counts).toEqual({ active: 1, ended: 0, all: 1 });
  });
  it('CONTRACT-DIR-01-UTCID02 new contract takes effect at 00:00 effective date; old contract stays active before then', async () => {
    await replace('2026-12-20');
    now = Date.parse('2026-12-19T16:59:59.999Z');
    expect((await list()).items[0]).toMatchObject({ version: 1, status: 'ACTIVE' });
    now += 1;
    expect((await list()).items[0]).toMatchObject({ version: 2, status: 'ACTIVE' });
  });
  it('CONTRACT-DIR-01-UTCID03 invalid filter tab is rejected', async () => {
    await expect(list({ tab: 'KHAC' })).rejects.toMatchObject({ status: 422 });
  });
  it('CONTRACT-DIR-01-UTCID04 non-matching name search returns empty list', async () => {
    await expect(list({ search: 'Không tồn tại' })).resolves.toMatchObject({ items: [], counts: { all: 0 } });
  });
});
