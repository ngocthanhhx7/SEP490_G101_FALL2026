import { createPayrollDraftService } from './payroll-draft.service.js';
import { groomingOccupancy } from '../employee-scheduling/grooming-occupancy.service.js';
import { createHash } from 'node:crypto';
import { payrollModels } from '../../models/payroll.model.js';
import { sitterApplicationModels } from '../../models/sitter-application.model.js';
import { userModel } from '../../models/user.model.js';
import { contractInput, advanceInput, advanceDecisionInput, statementDecisionInput, payrollAssessmentInput, payrollPageInput, payrollAdminMatch, payrollAdvanceBalancesInput } from '../../validators/payroll.validator.js';
import { dueAdvanceBalances } from './payroll-advance-balances.js';
import { AppError } from '../../utils/app-error.js';
import { fail, id } from '../../validators/pet-care.validator.js';
import { createUnitOfWork } from '../unit-of-work.service.js';
import { calculateEmployeePayroll } from './payroll-calculation.service.js';
import { assertPayrollStorage } from './payroll-storage.service.js';
import { createScopedCursor } from '../../utils/scoped-cursor.js';
import { createPayrollAdjustmentService, publicPayrollAdjustment } from './payroll-adjustment.service.js';
import { createDomainNotifications } from '../notifications/domain-notifications.service.js';
import { createCommissionSources } from './commission-source.service.js';

import { createContractDirectory } from './contract-directory.service.js';
import { contractDisplayEndDate, readNextContractStarts } from './contract-display.service.js';
import { cleanEmployeeCode, findActiveEmployeeCodes, resolveOrCreateEmployeeCode } from './employee-code.service.js';
import { vietnamDate } from '../../utils/vietnam-date.js';
import { loadFixtureUserIds } from '../fixture-isolation.service.js';

const DAY_MS = 86400000;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const payrollMonth = at => new Date(at.getTime() + 7 * 3600000).toISOString().slice(0, 7);
const ADVANCE_CONSENT_VERSION = 'UC20-ADVANCE-CONSENT-v1';
const advanceConsentSelect = '+settlementConsentReference';
const publicAdvance = row => ({ id: String(row._id), amountVnd: row.amountVnd, currency: 'VND', monthKey: row.monthKey,
  settlementPeriod: row.settlementPeriod, status: row.status, version: row.version, reason: row.reason,
  decisionReason: row.decisionReason ?? null, requestedAt: row.requestedAt, paidAt: row.paidAt ?? null,
  // Legacy manually entered evidence stays private; only generated consent codes are displayed.
  ...(row.consentAccepted === true ? { consentAccepted: true, consentAcceptedAt: row.consentAcceptedAt,
    consentTextVersion: row.consentTextVersion, settlementConsentReference: row.settlementConsentReference } : {}) });
const publicStatement = row => ({ reference: row.reference ?? null, employeeName: row.employeeName ?? null, employeeCode: row.employeeCode ?? null, id: String(row._id), employeeId: String(row.employeeId), periodStart: row.periodStart, periodEnd: row.periodEnd,
  dueAt: row.dueAt, status: row.status, version: row.version, payCycle: row.payCycle, breakdown: row.breakdown, heldCommissionCredits: row.heldCreditIds?.length ?? 0, paidAt: row.paidAt ?? null, voidReason: row.voidReason ?? null });

export function createPayrollService({ connection, policy, clock = () => new Date(), cursorSecret, phoneLookup }) {
  const models = payrollModels(connection), User = userModel(connection), { SitterStatus, SitterApplication } = sitterApplicationModels(connection);
  const uow = createUnitOfWork(connection), draftService = createPayrollDraftService({ connection, clock: () => now().getTime() });
  const listContracts = createContractDirectory({ connection, Contract: models.EmploymentContract, phoneLookup });
  const notifications = createDomainNotifications({ connection, clock: () => new Date(clock()).getTime() });
  const commissionSources = createCommissionSources({ connection });
  const now = () => new Date(clock());
  const codec = cursorSecret ? createScopedCursor({ secret: cursorSecret, namespace: 'employee-payroll-history-v1', clock: () => now().getTime() }) : null;
  async function page(model, match, actor, input, field, kind, project, select = '') {
    const context = { actorId: actor.userId, kind, limit: input.limit, match };
    let position;
    if (input.cursor) {
      if (!codec) fail('PAYROLL_STORAGE_NOT_READY', 'Payroll cursor configuration required', 503);
      position = codec.decode(input.cursor, context); id(position.id);
      if (typeof position.at !== 'string' || !Number.isFinite(Date.parse(position.at))) fail('VALIDATION_FAILED', 'Invalid payroll cursor');
    }
    const filter = { ...match, ...(position ? { $or: [{ [field]: { $lt: new Date(position.at) } },
      { [field]: new Date(position.at), _id: { $lt: position.id } }] } : {}) };
    const rows = await model.find(filter).select(select).sort({ [field]: -1, _id: -1 }).limit(input.limit + 1).maxTimeMS(5000).lean();
    const items = rows.slice(0, input.limit), last = items.at(-1);
    const employeeIds = kind.startsWith('admin-') ? items.map(row => row.employeeId) : [];
    const [names, activeCodes] = kind.startsWith('admin-') && items.length
      ? await Promise.all([
        User.find({ _id: { $in: employeeIds } }).select('displayName').lean(),
        findActiveEmployeeCodes({ connection, employeeIds, asOf: now() })
      ])
      : [[], new Map()];
    const mapped = items.map(row => {
      const result = project(row);
      if (!kind.startsWith('admin-')) return result;
      const key = String(row.employeeId);
      const name = names.find(user => String(user._id) === key)?.displayName;
      const employeeCode = cleanEmployeeCode(result.employeeCode) ?? activeCodes.get(key) ?? null;
      return {
        ...result,
        ...(name ? { employeeName: result.employeeName ?? name } : {}),
        employeeCode
      };
    });
    let nextCursor = null;
    if (rows.length > input.limit) {
      if (!codec) fail('PAYROLL_STORAGE_NOT_READY', 'Payroll cursor configuration required', 503);
      nextCursor = codec.encode({ id: String(last._id), at: last[field].toISOString() }, context);
    }
    return { items: mapped, nextCursor, limit: input.limit };
  }
  function role(actor, name) {
    if (actor?.state !== 'ACTIVE' || !Array.isArray(actor.roles) || !actor.userId || actor.synthetic === true) fail('UNAUTHENTICATED', 'Authentication required', 401);
    id(actor.userId); if (!actor.roles.includes(name)) fail('FORBIDDEN', 'Action not permitted', 403);
  }
  async function command(actor, operation, key, input, work) {
    if (typeof key !== 'string' || !/^[A-Za-z0-9_:-]{8,128}$/.test(key)) fail('VALIDATION_FAILED', 'Idempotency key required');
    const commandId = hash([actor.userId, operation, key]), fingerprint = hash(input);
    await assertPayrollStorage(connection);
    for (let attempt = 0; ; attempt++) {
      try { return await uow.run(async session => {
        const prior = await models.PayrollCommand.findById(commandId).session(session).lean();
        if (prior) { if (prior.fingerprint !== fingerprint) fail('IDEMPOTENCY_KEY_REUSED', 'Key already used', 409); return prior.result; }
        const result = await work(session);
        await models.PayrollCommand.create([{ _id: commandId, fingerprint, ...(input.sourceDraft ? { sourceRequestHash: hash({ input: input.sourceDraft.input, sourceHash: input.sourceDraft.sourceHash }) } : {}), result, createdAt: now() }], { session }); return result;
      }); } catch (error) { if (error.code !== 11000 || attempt >= 5) throw error; }
    }
  }
  async function event(actor, employeeId, resourceId, type, reason, session) {
    const [record] = await models.PayrollEvent.create([{ actorId: actor.userId, employeeId, resourceId, type, reason, at: now() }], { session });
    await notifications.payroll({ eventId: String(record._id), employeeId, type }, session);
  }
  async function currentContract(employeeId, session, at = now()) {
    const contract = await models.EmploymentContract.findOne({ employeeId, supersededAt: null, effectiveAt: { $lte: at } }).sort({ version: -1 }).session(session ?? null).lean();
    if (!contract || (contract.endsAt && contract.endsAt <= at)) fail('CONTRACT_REQUIRED', 'Verified active contract required', 409);
    return contract;
  }
  async function employeeGuard(employeeId, session) {
    await models.PayrollMonthGuard.findOneAndUpdate({ _id: `employee:${employeeId}` }, { $inc: { version: 1 } }, { upsert: true, session });
  }
  async function nextAdvanceReference(monthKey, session) {
    // A dedicated counter document in the existing collection, scoped to the Vietnam request month.
    // MongoDB serializes concurrent updates; rollback/replay is handled by command().
    for (let attempt = 0; attempt < 100; attempt++) {
      const counter = await models.PayrollMonthGuard.findOneAndUpdate(
        { _id: 'advance-reference:' + monthKey }, { $inc: { version: 1 } },
        { upsert: true, returnDocument: 'after', session }).lean();
      if (!Number.isSafeInteger(counter?.version) || counter.version < 1 || counter.version > 999999)
        fail('ADVANCE_REFERENCE_EXHAUSTED', 'Monthly salary advance reference limit reached', 409);
      const reference = 'TU-' + monthKey.replace('-', '') + '-' + String(counter.version).padStart(6, '0');
      if (!await models.SalaryAdvance.exists({ settlementConsentReference: reference }).session(session)) return reference;
    }
    fail('ADVANCE_REFERENCE_EXHAUSTED', 'Salary advance reference requires reconciliation', 409);
  }
  async function claimTransfer(reference, resource, session) {
    const claimId = `transfer:${reference}`;
    if (await models.PayrollSourceClaim.exists({ _id: claimId }).session(session))
      fail('TRANSFER_REFERENCE_ALREADY_USED', 'Transfer reference already recorded', 409);
    await models.PayrollSourceClaim.create([{ _id: claimId, ...resource }], { session });
  }
  async function policyFor(action) {
    const value = await policy?.resolve?.({ action });
    if (!value?.ready || !value.version || !['GROSS', 'NET'].includes(value.salaryBasis) || !Number.isSafeInteger(value.advanceCapBps) || value.advanceCapBps < 1 || value.advanceCapBps > 10000)
      fail('PAYROLL_POLICY_REQUIRED', 'Employee payroll policy awaits confirmation', 409);
    return value;
  }
  async function recordContractVersion(actor, body, key, link) {
    role(actor, 'ADMIN'); const input = { ...contractInput(body, { checkPolicyBase: false }), ...(link?.fields ?? {}) };
    const approved = await policyFor('CONTRACT');
    const policyBaseKey = input.employmentType === 'FULL_TIME' ? 'fullTimeMonthlyBaseVnd' : 'partTimeMonthlyBaseVnd';
    const expectedBaseVnd = approved[policyBaseKey];
    if (!Number.isSafeInteger(expectedBaseVnd) || expectedBaseVnd < 1) {
      fail('PAYROLL_POLICY_REQUIRED', 'Employee payroll policy awaits confirmation', 409);
    }
    if (input.monthlyBaseVnd !== expectedBaseVnd) {
      fail('VALIDATION_FAILED', input.employmentType === 'FULL_TIME' ? 'Full-time agreement mismatch' : 'Part-time agreement mismatch');
    }
    if (input.salaryBasis !== approved.salaryBasis) fail('PAYROLL_POLICY_REQUIRED', 'Salary basis mismatch', 409);
    if (input.employmentType === 'PART_TIME' && input.weeklyMinutes !== 1200) fail('VALIDATION_FAILED', 'Part-time contract is twenty hours per week');
    if (input.signedAt > now()) fail('VALIDATION_FAILED', 'Contract signature cannot be future dated');
    const minMonthly = [5310000, 4730000, 4140000, 3700000][input.workplaceRegion - 1];
    const minHourly = [25500, 22700, 20000, 17800][input.workplaceRegion - 1];
    if (input.salaryBasis === 'GROSS' && ((input.employmentType === 'FULL_TIME' && input.monthlyBaseVnd < minMonthly) ||
      BigInt(input.monthlyBaseVnd) * 12n * 60n < BigInt(minHourly) * BigInt(input.weeklyMinutes) * 52n)) fail('BELOW_MINIMUM_WAGE', 'Contract hours exceed supported salary', 422);
    return command(actor, 'CONTRACT', key, input, async session => {
      await employeeGuard(input.employeeId, session);
      const user = await User.findOne({ _id: input.employeeId, state: 'ACTIVE', roles: 'PET_SITTER' }).session(session).lean();
      const application = await SitterApplication.exists({ provisionedUserId: input.employeeId, state: 'APPROVED' }).session(session);
      if (!user || !application) fail('APPROVED_EMPLOYEE_REQUIRED', 'Approved employee required', 409);
      const prior = await models.EmploymentContract.findOne({ employeeId: input.employeeId }).sort({ version: -1 }).session(session).lean();
      if ((prior?.version ?? 0) !== input.expectedVersion) fail('VERSION_CONFLICT', 'Contract changed', 409);
      if (prior && input.effectiveAt <= prior.effectiveAt) {
        throw new AppError(422, 'VALIDATION_FAILED', 'Contract versions must progress in time', {
          reasonCode: 'CONTRACT_EFFECTIVE_DATE_NOT_AFTER_PRIOR',
          sitterName: user.displayName,
          effectiveAt: prior.effectiveAt.toISOString()
        });
      }
      const shopReservations = await groomingOccupancy({ connection, sitterIds: [input.employeeId], from: input.effectiveAt, session });
      if (shopReservations.some(row => input.employmentType !== 'FULL_TIME' || input.endsAt && row.endAt > input.endsAt
        || prior && input.weeklyMinutes < prior.weeklyMinutes))
        fail('CONFIRMED_VISIT_CONFLICT', 'Review reserved shop appointments before reducing contract coverage', 409);
      const preceding = prior?.supersededAt
        ? await models.EmploymentContract.findOne({ employeeId: input.employeeId, supersededAt: null })
          .sort({ effectiveAt: -1, version: -1 }).session(session).lean()
        : prior;
      if (preceding && (!preceding.endsAt || preceding.endsAt >= input.effectiveAt)) {
        const endsOn = vietnamDate(new Date(input.effectiveAt.getTime() - DAY_MS));
        await models.EmploymentContract.updateOne({ _id: preceding._id }, { $set: { endsOn, endsAt: input.effectiveAt } }, { session });
      }
      const { expectedVersion, ...fields } = input;
      const employeeCode = await resolveOrCreateEmployeeCode({ connection, employeeId: input.employeeId, clock: () => now().getTime(), session });
      const [record] = await models.EmploymentContract.create([{ ...fields, employeeCode, version: expectedVersion + 1, verifiedBy: actor.userId, recordedAt: now() }], { session });
      if (link) await link.onRecorded(record, session);
      await event(actor, input.employeeId, record._id, 'CONTRACT_RECORDED', 'Admin verified signed contract', session);
      return { id: String(record._id), version: record.version };
    });
  }
  return {
    ...createPayrollAdjustmentService({ connection, models, role, command, employeeGuard, claimTransfer, event, page, now }),
    models,
    listContracts(actor, query) {
      role(actor, 'ADMIN');
      return listContracts(query, now());
    },
    payrollEmployees: actor => draftService.employees(actor),
    async advanceBalances(actor, query) {
      role(actor, 'ADMIN');
      const input = payrollAdvanceBalancesInput(query);
      await assertPayrollStorage(connection);
      return { items: await dueAdvanceBalances(models, input.employeeId, input.month) };
    },
    previewStatement: (actor, body) => draftService.preview(actor, body),
    async prepareAutomaticStatement(actor, body, key) {
      role(actor, 'ADMIN');
      if (!body || Object.keys(body).some(field => !['input','sourceHash'].includes(field)) || typeof body.sourceHash !== 'string') fail('VALIDATION_FAILED', 'Reviewed source draft required');
      if (typeof key !== 'string' || !/^[A-Za-z0-9_:-]{8,128}$/.test(key)) fail('VALIDATION_FAILED', 'Operation key required');
      const replay = await models.PayrollCommand.findById(hash([actor.userId, 'STATEMENT', key])).lean();
      if (replay) { if (replay.sourceRequestHash !== hash(body)) fail('IDEMPOTENCY_KEY_REUSED', 'Operation key reused', 409); return replay.result; }
      const preview = await draftService.preview(actor, body.input);
      if (preview.sourceHash !== body.sourceHash) fail('PAYROLL_SOURCE_CHANGED', 'Sources changed; preview again', 409);
      if (preview.reviewRequired) fail('PAYROLL_RECONCILIATION_REQUIRED', 'Complete KPI and advance review before preparing', 409);
      return this.prepareStatement(actor, preview.assessment, key, { input: body.input, sourceHash: body.sourceHash });
    },
    recordContract(actor, body, key) {
      return recordContractVersion(actor, body, key, null);
    },
    /**
     * Records the next contract version from a replacement document that both parties signed.
     * `link.fields` are stored on the contract and fingerprinted; `link.onRecorded(record, session)` runs in the same
     * transaction so the document can only reach its recorded state together with the contract version.
     */
    recordSignedReplacement(actor, body, key, link) {
      if (!link?.fields?.documentId || typeof link.onRecorded !== 'function') throw new TypeError('Signed document link required');
      return recordContractVersion(actor, body, key, link);
    },
    async own(actor, query) {
      role(actor, 'PET_SITTER'); const input = payrollPageInput(query, true);
      await assertPayrollStorage(connection);
      const contracts = await models.EmploymentContract.find({ employeeId: actor.userId }).sort({ version: -1 }).limit(20).lean();
      const asOf = now();
      const effective = await models.EmploymentContract.findOne({ employeeId: actor.userId, supersededAt: null, effectiveAt: { $lte: asOf } }).sort({ version: -1 }).lean();
      const active = effective && (!effective.endsAt || effective.endsAt > asOf) ? effective : null;
      if (active && !contracts.some(c => String(c._id) === String(active._id))) contracts.push(active);
      const nextStarts = await readNextContractStarts(connection, contracts[0]?.employeeId, contracts, asOf);
      const advances = await page(models.SalaryAdvance, { employeeId: actor.userId }, actor,
        { limit: input.limit, cursor: input.advanceCursor }, 'requestedAt', 'own-advances', publicAdvance, advanceConsentSelect);
      const statements = await page(models.PayrollStatement, { employeeId: actor.userId }, actor,
        { limit: input.limit, cursor: input.statementCursor }, 'periodEnd', 'own-statements', publicStatement);
      const adjustments = await page(models.PayrollAdjustment, { employeeId: actor.userId }, actor,
        { limit: input.limit, cursor: input.adjustmentCursor }, 'requestedAt', 'own-adjustments', publicPayrollAdjustment);
      // Resolve only the bounded page's owned statement references, independently of statement pagination.
      const adjustmentStatements = adjustments.items.length ? await models.PayrollStatement.find({
        employeeId: actor.userId, _id: { $in: adjustments.items.map(row => row.statementId) }
      }).select('reference periodStart periodEnd').maxTimeMS(5000).lean() : [];
      const statementById = new Map(adjustmentStatements.map(row => [String(row._id), row]));
      return { contracts: contracts.map(c => ({ id: String(c._id), version: c.version, employmentType: c.employmentType, salaryBasis: c.salaryBasis,
        monthlyBaseVnd: c.monthlyBaseVnd, payCycle: c.payCycle, weeklyMinutes: c.weeklyMinutes, workScheduleMode: c.workScheduleMode, minimumWeeklyMinutes: c.minimumWeeklyMinutes, signedAt: c.signedAt, effectiveAt: c.effectiveAt, endsAt: c.endsAt ?? null,
        endsOn: contractDisplayEndDate(c, nextStarts.get(String(c._id))) })),
        currentMonth: payrollMonth(asOf), activeContractId: active ? String(active._id) : null, advances: advances.items, statements: statements.items,
        advanceNextCursor: advances.nextCursor, statementNextCursor: statements.nextCursor,
        adjustments: adjustments.items.map(row => {
          const statement = statementById.get(row.statementId);
          return { ...row, statementReference: statement?.reference ?? null,
            statementPeriodStart: statement?.periodStart ?? null, statementPeriodEnd: statement?.periodEnd ?? null };
        }), adjustmentNextCursor: adjustments.nextCursor };
    },
    async submitAdvance(actor, body, key) {
      role(actor, 'PET_SITTER'); const input = advanceInput(body);
      return command(actor, 'ADVANCE', key, input, async session => {
        const requestedAt = now(), monthKey = payrollMonth(requestedAt);
        const approved = await policyFor('ADVANCE');
        if (input.settlementPeriod < monthKey) fail('VALIDATION_FAILED', 'Settlement period cannot be past');
        await employeeGuard(actor.userId, session);
        const contract = await currentContract(actor.userId, session);
        if (!await SitterStatus.exists({ userId: actor.userId, status: 'ACTIVE' }).session(session)) fail('EMPLOYEE_NOT_ACTIVE', 'Employee is not active', 409);
        const cap = Number(BigInt(contract.monthlyBaseVnd) * BigInt(approved.advanceCapBps) / 10000n);
        if (input.amountVnd > cap) fail('ADVANCE_LIMIT_EXCEEDED', 'Advance exceeds agreed cap', 422);
        const guardId = `${actor.userId}:${monthKey}`;
        if (await models.SalaryAdvance.exists({ employeeId: actor.userId, status: 'SUBMITTED' }).session(session)) fail('ADVANCE_MONTH_ALREADY_USED', 'Another advance is pending', 409);
        const guard = await models.PayrollMonthGuard.findOneAndUpdate({ _id: guardId }, { $inc: { version: 1 } }, { upsert: true, returnDocument: 'after', session }).lean();
        if (guard.pendingId || guard.approvedId) fail('ADVANCE_MONTH_ALREADY_USED', 'An advance is pending or approved this month', 409);
        const settlementConsentReference = await nextAdvanceReference(monthKey, session);
        const [record] = await models.SalaryAdvance.create([{ ...input, employeeId: actor.userId, contractId: contract._id, monthKey,
          settlementConsentReference, consentAcceptedAt: requestedAt, consentTextVersion: ADVANCE_CONSENT_VERSION,
          policyVersion: approved.version, status: 'SUBMITTED', version: 0, requestedAt }], { session });
        await models.PayrollMonthGuard.updateOne({ _id: guardId }, { $set: { pendingId: record._id } }, { session });
        await event(actor, actor.userId, record._id, 'ADVANCE_SUBMITTED', input.reason, session); return publicAdvance(record);
      });
    },
    async decideAdvance(actor, advanceId, body, key) {
      const input = advanceDecisionInput(body); id(advanceId); role(actor, input.action === 'WITHDRAW' ? 'PET_SITTER' : 'ADMIN');
      return command(actor, 'ADVANCE_' + input.action, key, { advanceId, ...input }, async session => {
        const record = await models.SalaryAdvance.findOne({ _id: advanceId, ...(input.action === 'WITHDRAW' ? { employeeId: actor.userId } : {}) }).session(session).lean();
        if (!record) fail('RESOURCE_NOT_FOUND', 'Advance unavailable', 404);
        await employeeGuard(String(record.employeeId), session);
        if (record.version !== input.expectedVersion) fail('VERSION_CONFLICT', 'Advance changed', 409);
        const guardId = `${record.employeeId}:${record.monthKey}`;
        const guard = await models.PayrollMonthGuard.findOneAndUpdate({ _id: guardId }, { $inc: { version: 1 } }, { returnDocument: 'after', session }).lean();
        if (!guard) fail('PAYROLL_RECONCILIATION_REQUIRED', 'Missing month guard', 409);
        let fields;
        if (input.action === 'RECORD_PAYMENT') {
          if (record.status !== 'APPROVED') fail('INVALID_STATE', 'Approve before recording payment', 409);
          await claimTransfer(input.transferReference, { advanceId: record._id }, session);
          fields = { status: 'PAID', paidBy: actor.userId, paidAt: now(), transferReference: input.transferReference };
        } else {
          if (record.status !== 'SUBMITTED' || String(guard.pendingId) !== advanceId) fail('INVALID_STATE', 'Only submitted advances can be decided', 409);
          if (input.action === 'APPROVE') {
            if (payrollMonth(now()) !== record.monthKey || guard.approvedId) fail('ADVANCE_MONTH_ALREADY_USED', 'Reconcile prior-month advance', 409);
            const contract = await currentContract(record.employeeId, session);
            const approved = await policyFor('ADVANCE');
            if (record.amountVnd > Number(BigInt(contract.monthlyBaseVnd) * BigInt(approved.advanceCapBps) / 10000n))
              fail('ADVANCE_LIMIT_EXCEEDED', 'Current contract advance cap exceeded', 422);
            if (!await SitterStatus.exists({ userId: record.employeeId, status: 'ACTIVE' }).session(session))
              fail('EMPLOYEE_NOT_ACTIVE', 'Employee is not active', 409);
            await models.PayrollMonthGuard.updateOne({ _id: guardId }, { $set: { approvedId: record._id }, $unset: { pendingId: 1 } }, { session });
          } else await models.PayrollMonthGuard.updateOne({ _id: guardId }, { $unset: { pendingId: 1 } }, { session });
          fields = { status: { APPROVE: 'APPROVED', REJECT: 'REJECTED', WITHDRAW: 'WITHDRAWN' }[input.action],
            decidedBy: actor.userId, decidedAt: now(), ...(input.reason ? { decisionReason: input.reason } : {}) };
        }
        const updated = await models.SalaryAdvance.findOneAndUpdate({ _id: advanceId, version: record.version }, { $set: fields, $inc: { version: 1 } }, { returnDocument: 'after', session }).select(advanceConsentSelect).lean();
        if (!updated) fail('VERSION_CONFLICT', 'Advance changed', 409);
        await event(actor, record.employeeId, record._id, 'ADVANCE_' + input.action, input.reason, session); return publicAdvance(updated);
      });
    },
    async overview(actor) {
      role(actor, 'ADMIN');
      const [statements, advances, fixtureEmployees] = await Promise.all([
        models.PayrollStatement.aggregate([{ $group: { _id: '$status', count: { $sum: 1 }, amountVnd: { $sum: '$breakdown.payableVnd' } } }]).option({ maxTimeMS: 5000 }),
        models.SalaryAdvance.aggregate([{ $match: { status: 'SUBMITTED' } }, { $group: { _id: null, count: { $sum: 1 } } }]).option({ maxTimeMS: 5000 }),
        models.PayrollStatement.distinct('employeeId').catch(() => [])
      ]);
      const fixtureIds = await loadFixtureUserIds(connection, fixtureEmployees);
      const summary = { total: 0, prepared: 0, awaitingPaymentVnd: 0, pendingAdvances: advances[0]?.count ?? 0 };
      for (const row of statements) {
        summary.total += row.count;
        if (row._id === 'PREPARED') summary.prepared = row.count;
        if (row._id === 'APPROVED') summary.awaitingPaymentVnd = row.amountVnd;
      }
      if (Object.values(summary).some(value => !Number.isSafeInteger(value))) fail('PAYROLL_OVERFLOW', 'Report exceeds supported integer amounts', 409);
      const rawPolicy = await policy?.resolve?.({ action: 'CONTRACT_READ' });
      const payPolicy = {
        ready: Boolean(rawPolicy?.ready && rawPolicy.version),
        version: rawPolicy?.version ?? null,
        fullTimeMonthlyBaseVnd: Number.isSafeInteger(rawPolicy?.fullTimeMonthlyBaseVnd) && rawPolicy.fullTimeMonthlyBaseVnd >= 1 ? rawPolicy.fullTimeMonthlyBaseVnd : null,
        partTimeMonthlyBaseVnd: Number.isSafeInteger(rawPolicy?.partTimeMonthlyBaseVnd) && rawPolicy.partTimeMonthlyBaseVnd >= 1 ? rawPolicy.partTimeMonthlyBaseVnd : null
      };
      return { summary, payPolicy, ...(fixtureIds.size > 0 ? { hasSimulatedDemo: true } : {}), asOf: now() };
    },
    async prepareStatement(actor, body, key, sourceDraft) {
      role(actor, 'ADMIN'); const input = payrollAssessmentInput(body); await policyFor('STATEMENT');
      if (input.periodEnd > now()) fail('VALIDATION_FAILED', 'Only completed work periods can be assessed');
      const monthKey = payrollMonth(input.periodStart);
      const [year, month] = monthKey.split('-').map(Number);
      const monthEnd = new Date(Date.UTC(year, month, 1) - 7 * 3600000);
      if (input.periodEnd > monthEnd) fail('VALIDATION_FAILED', 'Split cross-month work into separate assessments');
      return command(actor, 'STATEMENT', key, { ...input, ...(sourceDraft ? { sourceDraft } : {}) }, async session => {
        await employeeGuard(input.employeeId, session);
        if (sourceDraft) {
          const verified = await draftService.preview(actor, sourceDraft.input, session);
          if (verified.sourceHash !== sourceDraft.sourceHash) fail('PAYROLL_SOURCE_CHANGED', 'Sources changed; preview again', 409);
          if (verified.reviewRequired) fail('PAYROLL_RECONCILIATION_REQUIRED', 'Complete KPI and advance review before preparing', 409);
        }
        const contract = await currentContract(input.employeeId, session, input.periodStart);
        if (contract.payCycle !== 'MONTHLY') fail('PAYROLL_CONTRACT_CYCLE_REVIEW_REQUIRED', 'Verify a signed monthly-pay contract before preparing payroll', 409);
        if (contract.endsAt && contract.endsAt < input.periodEnd) fail('CONTRACT_REQUIRED', 'Split period at contract end', 409);
        if (await models.EmploymentContract.exists({ employeeId: input.employeeId, supersededAt: null, effectiveAt: { $gt: input.periodStart, $lt: input.periodEnd } }).session(session))
          fail('CONTRACT_REQUIRED', 'Split period at contract change', 409);
        const existing = await models.PayrollStatement.find({ employeeId: input.employeeId, monthKey, status: { $ne: 'VOIDED' } }).select('+assessment').session(session).lean();
        if (existing.some(s => s.periodStart < input.periodEnd && s.periodEnd > input.periodStart)) fail('PAYROLL_PERIOD_OVERLAP', 'Payroll period overlaps', 409);
        if (existing.some(s => s.assessment.scheduledMonthMinutes !== input.scheduledMonthMinutes) ||
          existing.reduce((sum, s) => sum + s.assessment.paidPeriodMinutes, 0) + input.paidPeriodMinutes > input.scheduledMonthMinutes)
          fail('PAYROLL_RECONCILIATION_REQUIRED', 'Attendance would duplicate monthly base', 409);
        const credits = await models.PayrollServiceCredit.find({ employeeId: input.employeeId, completedAt: { $gte: input.periodStart, $lt: input.periodEnd } }).limit(1001).session(session).lean();
        if (credits.length > 1000) fail('PAYROLL_REVIEW_REQUIRED', 'Period too large', 409);
        const commission = await commissionSources.payable(input.employeeId, input.periodEnd, session);
        const monthlyCredits = input.includeMonthlyBonus ? await models.PayrollServiceCredit.find({ employeeId: input.employeeId,
          completedAt: { $gte: new Date(monthKey + '-01T00:00:00+07:00'), $lt: monthEnd } }).limit(5001).session(session).lean() : credits;
        if (monthlyCredits.length > 5000) fail('PAYROLL_REVIEW_REQUIRED', 'Monthly credit set too large', 409);
        if (input.includeMonthlyBonus && (input.periodEnd < monthEnd || now() < monthEnd)) fail('VALIDATION_FAILED', 'Monthly bonus is assessed after month close');
        const serviceNetVnd = commission.payable.reduce((sum, c) => sum + c.serviceNetVnd, 0);
        const baseInput = { contract, scheduledMinutes: input.scheduledMonthMinutes, paidMinutes: input.paidPeriodMinutes, serviceNetVnd,
          overtimeVnd: input.overtimeVnd, employeeInsuranceVnd: input.employeeInsuranceVnd, incomeTaxVnd: input.incomeTaxVnd,
          otherLawfulDeductionsVnd: input.otherLawfulDeductionsVnd,
          kpi: { targetMinutes: input.includeMonthlyBonus ? input.kpiTargetMinutes : 0, completedMinutes: monthlyCredits.reduce((sum, c) => sum + c.careMinutes, 0),
            onTimeBps: monthlyCredits.length ? Math.floor(monthlyCredits.filter(c => c.onTime).length * 10000 / monthlyCredits.length) : 0,
            reportBps: monthlyCredits.length ? Math.floor(monthlyCredits.filter(c => c.reportsComplete).length * 10000 / monthlyCredits.length) : 0,
            seriousViolationConfirmed: input.seriousViolationConfirmed } };
        const repayments = [];
        const advanceBalances = input.advanceRepayments.length
          ? new Map((await dueAdvanceBalances(models, input.employeeId, monthKey, session)).map(row => [row.id, row]))
          : new Map();
        for (const installment of input.advanceRepayments) {
          const advance = advanceBalances.get(installment.advanceId.toLowerCase());
          if (!advance) fail('RESOURCE_NOT_FOUND', 'Paid advance unavailable for agreed settlement', 404);
          if (installment.amountVnd > advance.remainingVnd) fail('ADVANCE_RECONCILIATION_REQUIRED', 'Advance repayment exceeds amount paid', 409);
          repayments.push({ advanceId: advance.id, amountVnd: installment.amountVnd });
        }
        const breakdown = { ...calculateEmployeePayroll({ ...baseInput, paidAdvanceVnd: repayments.reduce((sum, a) => sum + a.amountVnd, 0) }), advanceAllocations: repayments };
        if (existing.reduce((sum, s) => sum + s.breakdown.baseVnd, 0) + breakdown.baseVnd > contract.monthlyBaseVnd)
          fail('PAYROLL_RECONCILIATION_REQUIRED', 'Rounded monthly base requires reconciliation', 409);
        if (existing.reduce((sum, s) => sum + (s.breakdown.allowanceVnd ?? 0), 0) + breakdown.allowanceVnd > (contract.monthlyAllowanceVnd ?? 0)) fail('PAYROLL_RECONCILIATION_REQUIRED', 'Rounded monthly allowance requires reconciliation', 409);
        const statementId = new models.PayrollStatement()._id, employee = await User.findById(input.employeeId).select('displayName').session(session).lean();
        const [statement] = await models.PayrollStatement.create([{ _id: statementId, reference: `PL-${monthKey}-${String(statementId).toUpperCase()}`, employeeName: employee?.displayName, employeeCode: contract.employeeCode, employeeId: input.employeeId, contractId: contract._id, periodStart: input.periodStart,
          periodEnd: input.periodEnd, dueAt: input.dueAt, monthKey, payCycle: 'MONTHLY', status: 'PREPARED', version: 0,
          breakdown, assessment: { ...input, ...(sourceDraft ? { sourceDraft } : {}) }, creditIds: commission.payable.map(c => c._id), heldCreditIds: commission.held.map(c => c._id), advanceIds: repayments.map(a => a.advanceId), preparedBy: actor.userId, preparedAt: now() }], { session });
        for (const claim of [...commission.payable.map(c => `credit:${c._id}`),
          ...(input.includeMonthlyBonus ? [`bonus:${input.employeeId}:${monthKey}`] : [])]) {
          if (await models.PayrollSourceClaim.exists({ _id: claim }).session(session)) fail('PAYROLL_SOURCE_ALREADY_USED', 'Payroll source already reserved', 409);
          await models.PayrollSourceClaim.create([{ _id: claim, statementId: statement._id }], { session });
        }
        await event(actor, input.employeeId, statement._id, 'STATEMENT_PREPARED', input.assessmentReference, session);
        return publicStatement(statement);
      });
    },
    async decideStatement(actor, statementId, body, key) {
      role(actor, 'ADMIN'); id(statementId); const input = statementDecisionInput(body);
      if (!['APPROVE', 'REJECT', 'RECORD_PAYMENT', 'VOID_UNPAID'].includes(input.action)) fail('VALIDATION_FAILED', 'Invalid payroll statement decision');
      return command(actor, 'STATEMENT_' + input.action, key, { statementId, ...input }, async session => {
        const row = await models.PayrollStatement.findById(statementId).session(session).lean();
        if (!row) fail('RESOURCE_NOT_FOUND', 'Statement unavailable', 404);
        await employeeGuard(String(row.employeeId), session);
        if (row.version !== input.expectedVersion) fail('VERSION_CONFLICT', 'Statement changed', 409);
        const expected = ['RECORD_PAYMENT', 'VOID_UNPAID'].includes(input.action) ? 'APPROVED' : 'PREPARED';
        if (row.status !== expected) fail('INVALID_STATE', 'Statement state mismatch', 409);
        if (['APPROVE', 'RECORD_PAYMENT'].includes(input.action) && row.breakdown.commissionVnd > 0)
          await commissionSources.assertPayableCreditIds(row.creditIds, session);
        if (input.action === 'RECORD_PAYMENT') await claimTransfer(input.transferReference, { statementId: row._id }, session);
        const fields = ['REJECT', 'VOID_UNPAID'].includes(input.action) ? { status: 'VOIDED', voidedBy: actor.userId, voidedAt: now(), voidReason: input.reason }
          : input.action === 'APPROVE' ? { status: 'APPROVED', approvedBy: actor.userId, approvedAt: now() }
          : { status: 'PAID', paidBy: actor.userId, paidAt: now(), transferReference: input.transferReference };
        const saved = await models.PayrollStatement.findOneAndUpdate({ _id: statementId, version: row.version }, { $set: fields, $inc: { version: 1 } }, { session, returnDocument: 'after' }).lean();
        if (!saved) fail('VERSION_CONFLICT', 'Statement changed', 409);
        if (['REJECT', 'VOID_UNPAID'].includes(input.action)) await models.PayrollSourceClaim.deleteMany({ statementId: row._id }, { session });
        await event(actor, row.employeeId, row._id, 'STATEMENT_' + input.action, input.reason, session); return publicStatement(saved);
      });
    },
    async listStatements(actor, query) {
      role(actor, 'ADMIN'); const input = payrollPageInput(query, false, 'statements');
      await assertPayrollStorage(connection);
      const result = await page(models.PayrollStatement, payrollAdminMatch(input, 'statements'), actor, input, 'periodEnd', 'admin-statements', publicStatement);
      const fixtureIds = await loadFixtureUserIds(connection, result.items.map(row => row.employeeId));
      if (!fixtureIds.size) return result;
      return {
        ...result,
        hasSimulatedDemo: true,
        items: result.items.map(row => (fixtureIds.has(String(row.employeeId)) ? { ...row, simulatedDemo: true } : row))
      };
    },
    async listAdvances(actor, query) {
      role(actor, 'ADMIN'); const input = payrollPageInput(query, false, 'advances');
      await assertPayrollStorage(connection);
      const match = payrollAdminMatch(input, 'advances');
      if (input.view !== 'HISTORY') match.status = input.status ? { $in: ['SUBMITTED', 'APPROVED'].filter(status => status === input.status) } : { $in: ['SUBMITTED', 'APPROVED'] };
      const result = await page(models.SalaryAdvance, match, actor,
        input, 'requestedAt', 'admin-advances', row => ({ ...publicAdvance(row), employeeId: String(row.employeeId) }), advanceConsentSelect);
      const fixtureIds = await loadFixtureUserIds(connection, result.items.map(row => row.employeeId));
      if (!fixtureIds.size) return result;
      return {
        ...result,
        hasSimulatedDemo: true,
        items: result.items.map(row => (fixtureIds.has(String(row.employeeId)) ? { ...row, simulatedDemo: true } : row))
      };
    }
  };
}
