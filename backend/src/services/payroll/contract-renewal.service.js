import { createHash, createHmac } from 'node:crypto';
import { Types } from 'mongoose';
import { employmentDocumentModels } from '../../models/employment-document.model.js';
import { payrollModels } from '../../models/payroll.model.js';
import { sitterApplicationModels } from '../../models/sitter-application.model.js';
import { employeePayrollPolicyResolver } from '../../constants/employee-payroll-policy.js';
import { CONTRACT_TEXT_FIELDS, contractDate, contractFieldError, employmentTermsInput, normalizeContractGender } from '../../validators/employment-document.validator.js';
import { exact, fail, id, number } from '../../validators/pet-care.validator.js';
import { vietnamDate } from '../../utils/vietnam-date.js';
import { createUnitOfWork } from '../unit-of-work.service.js';
import { createEmploymentPrefillService } from './employment-prefill.service.js';
import { EMPLOYEE_CODE_PATTERN, cleanEmployeeCode, resolveOrCreateEmployeeCode } from './employee-code.service.js';
import { TEMPLATE, formatPayPolicy, policyBaseFor } from './employment-document.service.js';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const OPEN_STATES = ['DRAFT', 'ISSUED'];
// Dates of the previous signing never carry over: a replacement contract is planned, printed and signed anew.
const FRESH_FIELDS = new Set(['plannedSigningOn', 'effectiveOn', 'endsOn']);

/**
 * Contract number of a signing (UC-21): the first contract is HDLD-<year>-<sequence> (same sequence as the
 * NV-<year>-<sequence> employee code); every replacement adds the signing count, e.g. HDLD-2026-000012-02.
 */
export function replacementContractReference(employeeCode, targetVersion) {
  const match = EMPLOYEE_CODE_PATTERN.exec(employeeCode ?? '');
  if (!match) fail('EMPLOYEE_CODE_REQUIRED', 'Employee code required to number the contract', 409);
  const base = `HDLD-${match[1]}-${match[2]}`;
  return targetVersion <= 1 ? base : `${base}-${String(targetVersion).padStart(2, '0')}`;
}

/**
 * Replacement contract workflow for an approved pet sitter (UC-21): Draft -> Fixed for printing -> Signed, where
 * confirming both signatures records the next EmploymentContract version in the same transaction.
 * Documents are stored in `employmentdocuments` with kind RENEWAL; one document per signing, edited in place.
 */
export function createContractRenewalService({ connection, crypto, lookupSecret, clock = Date.now, policy = employeePayrollPolicyResolver, recordSignedReplacement }) {
  if (typeof lookupSecret !== 'string' || lookupSecret.length < 32 || typeof crypto?.encrypt !== 'function' || typeof crypto?.decrypt !== 'function')
    throw new TypeError('Private crypto and identity lookup key required');
  if (typeof recordSignedReplacement !== 'function') throw new TypeError('Contract recorder required');
  const { EmploymentDocument: Document, EmploymentDocumentCommand: Command } = employmentDocumentModels(connection);
  const { SitterApplication: Application } = sitterApplicationModels(connection);
  const { EmploymentContract: Contract, PayrollEvent: Event } = payrollModels(connection);
  const prefillService = createEmploymentPrefillService({ connection, crypto, lookupSecret });
  const uow = createUnitOfWork(connection);
  const at = () => new Date(clock());
  const oid = value => new Types.ObjectId(value);
  const admin = actor => { if (actor?.state !== 'ACTIVE' || !actor.roles?.includes('ADMIN')) fail('FORBIDDEN', 'Admin required', 403); id(actor.userId); };
  const openFilter = employeeId => ({ employeeId: oid(employeeId), kind: 'RENEWAL', state: { $in: OPEN_STATES } });
  const decrypt = row => {
    const terms = JSON.parse(crypto.decrypt(row.encryptedTerms));
    if (hash(terms) !== row.termsHash) fail('CONTRACT_INTEGRITY_FAILED', 'Contract integrity failed', 409);
    return terms;
  };
  const view = row => ({ id: String(row._id), employeeId: String(row.employeeId), revision: row.revision, reference: row.reference,
    employeeCode: row.employeeCode, targetVersion: row.targetVersion, replacesReference: row.replacesReference ?? null,
    archiveReference: row.archiveReference ?? null, state: row.state, templateVersion: row.templateVersion, termsHash: row.termsHash,
    terms: decrypt(row), signedAt: row.signedAt ?? null, createdAt: row.createdAt });
  const SNAPSHOT_FIELDS = ['_id', 'employeeId', 'revision', 'reference', 'employeeCode', 'targetVersion', 'replacesReference', 'archiveReference',
    'state', 'templateVersion', 'termsHash', 'encryptedTerms', 'signedAt', 'createdAt'];
  const snapshotOf = row => Object.fromEntries(SNAPSHOT_FIELDS.filter(key => row[key] !== undefined).map(key => [key, row[key]]));
  const commandIdFor = (actor, employeeId, key) => hash([actor.userId, 'contract-renewal', employeeId, key]);
  const validKey = key => { if (typeof key !== 'string' || !/^[A-Za-z0-9_:-]{8,128}$/.test(key)) fail('VALIDATION_FAILED', 'Operation key required'); };
  // A retry returns the result of the original command; the same key with another payload is refused.
  const replay = async (prior, fingerprint, session = null) => {
    if (prior.fingerprint !== fingerprint) fail('IDEMPOTENCY_CONFLICT', 'Operation key reused', 409);
    return view(prior.snapshot ?? await Document.findById(prior.documentId).select('+encryptedTerms +archiveReference').session(session).lean());
  };

  async function loadSubject(employeeId, session = null) {
    const user = await connection.collection('users').findOne({ _id: oid(employeeId), roles: 'PET_SITTER', synthetic: { $ne: true } },
      { projection: { displayName: 1, state: 1 }, session });
    if (!user) fail('RESOURCE_NOT_FOUND', 'Sitter not found', 404);
    const application = await Application.findOne({ provisionedUserId: oid(employeeId), state: 'APPROVED' }).sort({ updatedAt: -1, _id: -1 })
      .select('+applicantParticularsCiphertext +identityLookupKey +contactCiphertext +phoneCiphertext').session(session).lean();
    const latest = await Contract.findOne({ employeeId: oid(employeeId) }).sort({ version: -1 }).select('+contractReference').session(session).lean();
    return { user, application, latest };
  }

  async function command(actor, employeeId, body, key, work) {
    validKey(key);
    const commandId = commandIdFor(actor, employeeId, key), fingerprint = hash(body);
    for (let attempt = 0; ; attempt++) try {
      return await uow.run(async session => {
        const current = await connection.collection('users').findOneAndUpdate({ _id: oid(actor.userId), roles: 'ADMIN', state: 'ACTIVE', synthetic: { $ne: true },
          ...(actor.authEpoch !== undefined ? { authEpoch: actor.authEpoch } : {}) }, { $inc: { contractGuard: 1 } }, { session, returnDocument: 'after' });
        if (!current) fail('FORBIDDEN', 'Current Admin required', 403);
        const prior = await Command.findById(commandId).session(session).lean();
        if (prior) return replay(prior, fingerprint, session);
        const row = await work(session);
        await Command.create([{ _id: commandId, fingerprint, documentId: row._id, snapshot: snapshotOf(row) }], { session });
        return view(row);
      });
    } catch (error) { if (error.code !== 11000 || attempt >= 2) throw error; }
  }

  // Signed document behind a recorded contract; null for contracts recorded before the signing workflow.
  const signedDocument = contract => contract?.documentId
    ? Document.findOne({ _id: contract.documentId, state: 'ACTIVATED' }).select('+encryptedTerms +archiveReference').lean() : null;
  const signedView = row => row ? ({ id: String(row._id), reference: row.reference, employeeCode: row.employeeCode,
    replacesReference: row.replacesReference ?? null, archiveReference: row.archiveReference ?? null, state: row.state,
    templateVersion: row.templateVersion, revision: row.revision, termsHash: row.termsHash, terms: decrypt(row),
    signedAt: row.signedAt ?? null }) : null;

  // Newest document signed by this employee: an activated replacement or the onboarding contract of the application.
  const latestSignedOf = (employeeId, application) => Document.findOne({ state: 'ACTIVATED', $or: [
    { employeeId: oid(employeeId) }, ...(application ? [{ applicationId: application._id, kind: { $exists: false } }] : [])
  ] }).sort({ signedAt: -1, _id: -1 }).select('+encryptedTerms +archiveReference').lean();

  // Terms of the previous signing. When the current contract was recorded without a signed copy (before this
  // workflow), the newest earlier signing still carries the employer and Bên B particulars; only without any signed
  // copy do the particulars come from the approved application.
  async function prefill(actor, application, latest, signed, employeeId) {
    let result;
    const basis = signed ?? await latestSignedOf(employeeId, application);
    if (basis) {
      const terms = decrypt(basis), sources = {};
      result = { terms: {}, sources, warnings: [] };
      for (const key of CONTRACT_TEXT_FIELDS) {
        if (FRESH_FIELDS.has(key) || typeof terms[key] !== 'string' || !terms[key].trim()) continue;
        result.terms[key] = terms[key]; sources[key] = 'PREVIOUS_SIGNED_CONTRACT';
      }
      // The term of the previous signing, so the form can suggest the same number of months for the new one.
      if (terms.termType === 'FIXED' && terms.effectiveOn && terms.endsOn) result.previousTerm = { effectiveOn: terms.effectiveOn, endsOn: terms.endsOn };
      if (!signed) result.warnings.push(`Hợp đồng hiện tại chưa có bản ký lưu trong hệ thống. Thông tin được điền từ hợp đồng đã ký số ${basis.reference}; đối chiếu lại trước khi chốt bản in.`);
    } else {
      result = await prefillService.get(actor, application);
      result.warnings = [...result.warnings, 'Hợp đồng hiện tại chưa có bản ký lưu trong hệ thống. Thông tin được điền từ hồ sơ ứng viên đã duyệt; đối chiếu giấy tờ và bổ sung các ô còn thiếu trước khi chốt bản in.'];
    }
    if (latest) {
      const put = (key, value) => { if (value !== undefined && value !== null && String(value).trim()) { result.terms[key] = String(value); result.sources[key] = 'CURRENT_CONTRACT'; } };
      put('monthlyAllowanceVnd', Number.isSafeInteger(latest.monthlyAllowanceVnd) ? latest.monthlyAllowanceVnd : 0);
      put('workplaceRegion', latest.workplaceRegion);
      put('workplaceReference', latest.workplaceReference);
    }
    return result;
  }

  return {
    async get(actor, employeeId) {
      admin(actor); id(employeeId);
      const { user, application, latest } = await loadSubject(employeeId);
      const open = await Document.findOne(openFilter(employeeId)).sort({ revision: -1 }).select('+encryptedTerms +archiveReference').lean();
      const editable = user.state === 'ACTIVE' && Boolean(application);
      await Event.create({ actorId: actor.userId, employeeId: oid(employeeId), resourceId: open?._id ?? oid(employeeId), type: 'CONTRACT_READ', at: at() });
      const signed = await signedDocument(latest);
      const data = editable && !open ? await prefill(actor, application, latest, signed, employeeId) : { terms: {}, sources: {}, warnings: [] };
      return {
        subject: {
          id: employeeId, displayName: user.displayName ?? '—', employeeCode: cleanEmployeeCode(latest?.employeeCode),
          version: latest?.version ?? 0, employmentType: latest?.employmentType ?? application?.employmentType ?? null,
          workAreas: Array.isArray(application?.workAreas) ? application.workAreas : [], editable
        },
        latestContract: latest ? {
          version: latest.version, superseded: Boolean(latest.supersededAt), employmentType: latest.employmentType,
          effectiveOn: vietnamDate(latest.effectiveAt), endsOn: latest.endsOn ?? (latest.endsAt ? vietnamDate(latest.endsAt) : null),
          contractReference: latest.contractReference ?? null, signedOn: latest.signedAt ? vietnamDate(latest.signedAt) : null,
          monthlyBaseVnd: latest.monthlyBaseVnd, monthlyAllowanceVnd: latest.monthlyAllowanceVnd ?? 0, payCycle: latest.payCycle,
          weeklyMinutes: latest.weeklyMinutes, workplaceRegion: latest.workplaceRegion ?? null, workplaceReference: latest.workplaceReference ?? null,
          // Read-only copy of what both sides signed, for the Admin to check before drafting a replacement (UC-21).
          document: signedView(signed)
        } : null,
        prefill: data,
        payPolicy: formatPayPolicy(await policy?.resolve?.({ action: 'CONTRACT_READ' })),
        current: open ? view(open) : null,
        history: [],
        recordedContract: null
      };
    },

    async save(actor, employeeId, body, key) {
      admin(actor); id(employeeId);
      exact(body, ['expectedContractVersion', 'expectedRevision', 'terms'], ['expectedContractVersion', 'expectedRevision', 'terms']);
      number(body.expectedContractVersion, 0, 1000000, true); number(body.expectedRevision, 0, 100000, true);
      const terms = employmentTermsInput(body.terms, clock());
      return command(actor, employeeId, body, key, async session => {
        const expectedBaseVnd = policyBaseFor(await policy?.resolve?.({ action: 'CONTRACT' }), terms.employmentType);
        if (terms.monthlyBaseVnd !== expectedBaseVnd) contractFieldError({ monthlyBaseVnd: 'POLICY_MISMATCH' });
        const { user, application, latest } = await loadSubject(employeeId, session);
        if (user.state !== 'ACTIVE' || !application) fail('APPROVED_EMPLOYEE_REQUIRED', 'Approved employee required', 409);
        if (application.identityLookupKey && createHmac('sha256', lookupSecret).update('applicant-identity\0' + terms.identityNumber.toUpperCase()).digest('hex') !== application.identityLookupKey)
          fail('CONTRACT_IDENTITY_MISMATCH', 'Identity must match the approved application', 409);
        if ((latest?.version ?? 0) !== body.expectedContractVersion) fail('VERSION_CONFLICT', 'Contract changed', 409);
        if (latest && contractDate(terms.effectiveOn) <= latest.effectiveAt) contractFieldError({ effectiveOn: 'AFTER_CURRENT_CONTRACT' });
        const open = await Document.findOne(openFilter(employeeId)).sort({ revision: -1 }).session(session).lean();
        if ((open?.revision ?? 0) !== body.expectedRevision) fail('VERSION_CONFLICT', 'Reload contract state', 409);
        const employeeCode = cleanEmployeeCode(latest?.employeeCode)
          ?? await resolveOrCreateEmployeeCode({ connection, employeeId, clock, session });
        const targetVersion = body.expectedContractVersion + 1;
        const fields = { applicationVersion: application.version, targetVersion, employeeCode,
          reference: replacementContractReference(employeeCode, targetVersion),
          ...(latest?.contractReference ? { replacesReference: latest.contractReference } : {}),
          encryptedTerms: crypto.encrypt(JSON.stringify(terms)), termsHash: hash(terms) };
        let row;
        if (open) {
          // Re-drafting a printed version sends it back to DRAFT; the unsigned paper must be printed again.
          row = await Document.findOneAndUpdate({ _id: open._id, revision: open.revision, state: { $in: OPEN_STATES } },
            { $set: { ...fields, revision: open.revision + 1, state: 'DRAFT' }, $unset: { issuedAt: '' } },
            { session, returnDocument: 'after' }).select('+encryptedTerms +archiveReference').lean();
          if (!row) fail('VERSION_CONFLICT', 'Reload contract state', 409);
        } else {
          const last = await Document.findOne({ applicationId: application._id }).sort({ revision: -1 }).session(session).lean();
          [row] = await Document.create([{ applicationId: application._id, revision: (last?.revision ?? 0) + 1, kind: 'RENEWAL',
            employeeId: oid(employeeId), templateVersion: TEMPLATE, state: 'DRAFT', createdBy: actor.userId, createdAt: at(), ...fields }], { session });
          row = row.toObject();
        }
        await Event.create([{ actorId: actor.userId, employeeId: oid(employeeId), resourceId: row._id, type: 'CONTRACT_DRAFT_SAVED', reason: row.reference, at: at() }], { session });
        return row;
      });
    },

    async decide(actor, employeeId, documentId, body, key) {
      admin(actor); id(employeeId); id(documentId);
      exact(body, ['action', 'termsHash', 'signedOn', 'archiveReference', 'bothPartiesSigned'], ['action', 'termsHash']);
      if (!['ISSUE', 'SIGN'].includes(body.action)) fail('VALIDATION_FAILED', 'Invalid contract action');
      if (body.action === 'ISSUE') {
        if (body.signedOn || body.archiveReference || body.bothPartiesSigned !== undefined) fail('VALIDATION_FAILED', 'Unexpected signing data');
        return command(actor, employeeId, { documentId, ...body }, key, async session => {
          const row = await Document.findOne({ _id: documentId, employeeId: oid(employeeId), kind: 'RENEWAL' }).select('+encryptedTerms').session(session).lean();
          const latest = await Contract.findOne({ employeeId: oid(employeeId) }).sort({ version: -1 }).session(session).lean();
          if (!row || row.state !== 'DRAFT' || row.termsHash !== body.termsHash || (latest?.version ?? 0) !== row.targetVersion - 1)
            fail('VERSION_CONFLICT', 'Current contract revision required', 409);
          if (!normalizeContractGender(decrypt(row).gender)) contractFieldError({ gender: 'INVALID_GENDER' });
          return Document.findOneAndUpdate({ _id: row._id, state: 'DRAFT', termsHash: body.termsHash }, { $set: { state: 'ISSUED', issuedAt: at() } },
            { session, returnDocument: 'after' }).select('+encryptedTerms +archiveReference').lean();
        });
      }
      const fields = {};
      let signedAt;
      if (typeof body.signedOn !== 'string' || !body.signedOn.trim()) fields.signedOn = 'REQUIRED';
      else { try { signedAt = contractDate(body.signedOn); } catch { fields.signedOn = 'CALENDAR_DATE'; } }
      if (signedAt > clock()) fields.signedOn = 'SIGNING_DATE';
      if (body.bothPartiesSigned !== true) fields.bothPartiesSigned = 'REQUIRED_SIGNATURES';
      if (typeof body.archiveReference !== 'string' || !body.archiveReference.trim()) fields.archiveReference = 'REQUIRED';
      else if (body.archiveReference.length > 160 || /[\x00-\x1f\x7f]/.test(body.archiveReference)) fields.archiveReference = 'ARCHIVE_REQUIRED';
      if (Object.keys(fields).length) contractFieldError(fields);
      validKey(key);
      const archiveReference = body.archiveReference.trim();
      const commandId = commandIdFor(actor, employeeId, key);
      const fingerprint = hash({ documentId, action: 'SIGN', termsHash: body.termsHash, signedOn: body.signedOn, archiveReference, bothPartiesSigned: true });
      const prior = await Command.findById(commandId).lean();
      if (prior) return replay(prior, fingerprint);
      const row = await Document.findOne({ _id: documentId, employeeId: oid(employeeId), kind: 'RENEWAL' }).select('+encryptedTerms +archiveReference').lean();
      // ACTIVATED with the same hash is a concurrent retry of the same key; the command record below decides its result.
      if (!row || !['ISSUED', 'ACTIVATED'].includes(row.state) || row.termsHash !== body.termsHash) fail('VERSION_CONFLICT', 'Current contract revision required', 409);
      const terms = decrypt(row);
      if (!normalizeContractGender(terms.gender)) contractFieldError({ gender: 'INVALID_GENDER' });
      const issuedOn = row.issuedAt ? contractDate(vietnamDate(row.issuedAt)) : null;
      if (body.signedOn !== terms.plannedSigningOn || (issuedOn && signedAt < issuedOn) || signedAt > contractDate(terms.effectiveOn))
        contractFieldError({ signedOn: 'SIGNING_DATE' });
      const verifiedAt = at();
      await recordSignedReplacement(actor, {
        employeeId, expectedVersion: row.targetVersion - 1, employmentType: terms.employmentType, salaryBasis: 'GROSS',
        monthlyBaseVnd: terms.monthlyBaseVnd, monthlyAllowanceVnd: terms.monthlyAllowanceVnd, payCycle: 'MONTHLY', weeklyMinutes: terms.weeklyMinutes,
        signedAt: signedAt.toISOString(), effectiveAt: contractDate(terms.effectiveOn).toISOString(),
        ...(terms.endsOn ? { endsAt: contractDate(terms.endsOn).toISOString() } : {}),
        contractReference: row.reference, workplaceRegion: terms.workplaceRegion, workplaceReference: terms.workplaceReference
      }, key, {
        fields: { documentId: row._id, workScheduleMode: 'SELF_REGISTERED', minimumWeeklyMinutes: terms.minimumWeeklyMinutes, paySchedule: terms.paySchedule },
        onRecorded: async (record, session) => {
          const result = await Document.updateOne({ _id: row._id, kind: 'RENEWAL', state: 'ISSUED', termsHash: body.termsHash },
            { $set: { state: 'ACTIVATED', signedAt, verifiedAt, verifiedBy: oid(actor.userId), archiveReference, contractId: record._id } }, { session });
          if (result.matchedCount !== 1) fail('VERSION_CONFLICT', 'Current contract revision required', 409);
          const signedRow = await Document.findById(row._id).select('+encryptedTerms +archiveReference').session(session).lean();
          await Command.create([{ _id: commandId, fingerprint, documentId: row._id, snapshot: snapshotOf(signedRow) }], { session });
        }
      });
      // The command record is written in the transaction that recorded the contract. When the payroll command
      // replayed instead (a concurrent request with the same key), that record belongs to the winning payload.
      const recorded = await Command.findById(commandId).lean();
      if (!recorded) fail('VERSION_CONFLICT', 'Current contract revision required', 409);
      return replay(recorded, fingerprint);
    }
  };
}
