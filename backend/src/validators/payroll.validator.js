import { AppError } from '../utils/app-error.js';
import { exact, id, number, instant, fail } from './pet-care.validator.js';
const text = (value, max = 1000) => { if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f\x7f]/.test(value)) fail('VALIDATION_FAILED', 'Text required'); return value.trim(); };
export function payrollPageInput(value = {}, own = false, filterKind = null) {
  const filters = filterKind ? ['employeeId', 'month', 'status'] : [];
  exact(value, own ? ['advanceCursor', 'statementCursor', 'adjustmentCursor', 'limit'] : ['cursor', 'limit', 'view', ...filters], []);
  const result = { ...value, limit: value.limit === undefined ? 20 : Number(value.limit) };
  if (value.limit !== undefined && !/^[1-9]\d?$/.test(String(value.limit))) fail('VALIDATION_FAILED', 'Invalid page size');
  number(result.limit, 1, 50, true);
  for (const key of own ? ['advanceCursor', 'statementCursor', 'adjustmentCursor'] : ['cursor']) {
    if (value[key] !== undefined && (typeof value[key] !== 'string' || value[key].length > 512 || !/^[A-Za-z0-9_-]+$/.test(value[key]))) fail('VALIDATION_FAILED', 'Invalid payroll cursor');
  }
  if (!own && value.view !== undefined && !['PENDING', 'HISTORY'].includes(value.view)) fail('VALIDATION_FAILED', 'Invalid payroll view');
  if (filterKind) {
    if (value.employeeId !== undefined) id(value.employeeId);
    if (value.month !== undefined && (typeof value.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value.month)))
      fail('VALIDATION_FAILED', 'Invalid payroll month');
    const statuses = filterKind === 'statements' ? ['PREPARED','APPROVED','PAID','VOIDED'] :
      filterKind === 'advances' ? ['SUBMITTED','APPROVED','REJECTED','WITHDRAWN','PAID'] : ['SUBMITTED','APPROVED','REJECTED','PAID','RECONCILED'];
    if (value.status !== undefined && !statuses.includes(value.status)) fail('VALIDATION_FAILED', 'Invalid payroll status');
  }
  return result;
}

export function payrollAdminMatch(input, kind) {
  const match = {};
  if (input.employeeId) match.employeeId = input.employeeId;
  if (input.month) {
    if (kind === 'adjustments') {
      const [year, month] = input.month.split('-').map(Number);
      match.requestedAt = { $gte: new Date(Date.UTC(year, month - 1, 1) - 7 * 3600000), $lt: new Date(Date.UTC(year, month, 1) - 7 * 3600000) };
    } else match.monthKey = input.month;
  }
  if (input.status) match.status = input.status;
  return match;
}

export function payrollAdvanceBalancesInput(value) {
  exact(value, ['employeeId','month'], ['employeeId','month']);
  id(value.employeeId);
  if (typeof value.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value.month)) fail('VALIDATION_FAILED', 'Invalid payroll month');
  return value;
}
export function payrollContractListInput(value = {}) {
  exact(value, ['tab', 'search', 'employmentType', 'page', 'userId'], []);
  const { tab = 'ACTIVE', search = '', employmentType = '', page = '1', userId } = value;
  if (!['ACTIVE', 'ENDED', 'ALL'].includes(tab) || !['', 'FULL_TIME', 'PART_TIME'].includes(employmentType))
    fail('VALIDATION_FAILED', 'Invalid contract filters');
  if (typeof search !== 'string' || search.length > 100 || /[\x00-\x1f\x7f]/.test(search))
    fail('VALIDATION_FAILED', 'Invalid contract search');
  if (typeof page !== 'string' || !/^[1-9]\d{0,5}$/.test(page)) fail('VALIDATION_FAILED', 'Invalid contract page');
  if (userId !== undefined) id(userId);
  return { tab, search: search.trim().normalize('NFC'), employmentType, page: Number(page), userId };
}

export function payrollAdjustmentInput(value) {
  const keys = ['statementId', 'expectedVersion', 'direction', 'amountVnd', 'reason', 'assessmentReference'];
  exact(value, keys, keys); id(value.statementId); number(value.expectedVersion, 0, 1000000, true);
  if (!['SUPPLEMENT', 'RECOVERY'].includes(value.direction)) fail('VALIDATION_FAILED', 'Invalid adjustment direction');
  number(value.amountVnd, 1, Number.MAX_SAFE_INTEGER, true);
  return { ...value, reason: text(value.reason), assessmentReference: text(value.assessmentReference, 160) };
}
export function payrollAdjustmentDecisionInput(value) {
  exact(value, ['action', 'expectedVersion', 'reason', 'transferReference', 'agreementReference', 'resolutionReference'], ['action', 'expectedVersion']);
  number(value.expectedVersion, 0, 1000000, true);
  if (!['APPROVE', 'REJECT', 'RECORD_PAYMENT', 'RECONCILE'].includes(value.action)) fail('VALIDATION_FAILED', 'Invalid adjustment decision');
  const result = { action: value.action, expectedVersion: value.expectedVersion };
  if (['APPROVE', 'REJECT'].includes(value.action)) result.reason = text(value.reason);
  if (value.action === 'RECORD_PAYMENT') result.transferReference = text(value.transferReference, 160);
  if (value.action === 'RECONCILE') {
    result.agreementReference = text(value.agreementReference, 160);
    result.resolutionReference = text(value.resolutionReference, 160);
  }
  const allowed = ['action', 'expectedVersion', ...Object.keys(result)];
  if (Object.keys(value).some(key => !allowed.includes(key))) fail('VALIDATION_FAILED', 'Unexpected adjustment decision field');
  return result;
}
export function contractInput(value, { policy, checkPolicyBase = true } = {}) {
  const required = ['employeeId', 'expectedVersion', 'employmentType', 'salaryBasis', 'monthlyBaseVnd', 'payCycle', 'weeklyMinutes', 'signedAt', 'effectiveAt', 'contractReference', 'workplaceRegion', 'workplaceReference'];
  exact(value, [...required, 'endsAt', 'monthlyAllowanceVnd'], required); id(value.employeeId); number(value.expectedVersion, 0, 1000000, true);
  if (!['FULL_TIME', 'PART_TIME'].includes(value.employmentType) || !['GROSS', 'NET'].includes(value.salaryBasis)) fail('VALIDATION_FAILED', 'Invalid contract');
  if (value.payCycle !== 'MONTHLY') fail('VALIDATION_FAILED', 'Pet sitter contracts require monthly pay');
  number(value.monthlyBaseVnd, 1, Number.MAX_SAFE_INTEGER, true); number(value.weeklyMinutes, 1, 2880, true); number(value.workplaceRegion, 1, 4, true);
  const monthlyAllowanceVnd = value.monthlyAllowanceVnd === undefined ? 0 : value.monthlyAllowanceVnd;
  number(monthlyAllowanceVnd, 0, Number.MAX_SAFE_INTEGER, true);
  const signedAt = new Date(instant(value.signedAt)), effectiveAt = new Date(instant(value.effectiveAt));
  const endsAt = value.endsAt ? new Date(instant(value.endsAt)) : undefined;
  if (endsAt && endsAt <= effectiveAt) {
    throw new AppError(422, 'VALIDATION_FAILED', 'Contract end date must be after start date', {
      fieldErrors: { endsAt: 'Ngày kết thúc phải sau ngày bắt đầu.' }
    });
  }
  if (signedAt > effectiveAt) fail('VALIDATION_FAILED', 'Invalid contract dates');
  if (value.employmentType === 'FULL_TIME' && value.weeklyMinutes < 2400) fail('VALIDATION_FAILED', 'Full-time agreement mismatch');
  if (checkPolicyBase) {
    const expectedBaseVnd = value.employmentType === 'FULL_TIME'
      ? (policy ? policy.fullTimeMonthlyBaseVnd : 10000000)
      : (policy ? policy.partTimeMonthlyBaseVnd : 3000000);
    if (value.employmentType === 'FULL_TIME' && value.monthlyBaseVnd !== expectedBaseVnd) fail('VALIDATION_FAILED', 'Full-time agreement mismatch');
    if (value.employmentType === 'PART_TIME' && value.monthlyBaseVnd !== expectedBaseVnd) fail('VALIDATION_FAILED', 'Part-time agreement mismatch');
  }
  return { ...value, monthlyAllowanceVnd, signedAt, effectiveAt, ...(endsAt ? { endsAt } : {}), contractReference: text(value.contractReference, 160), workplaceReference: text(value.workplaceReference, 160) };
}
export function advanceInput(value) {
  exact(value, ['amountVnd', 'reason', 'settlementPeriod', 'consentAccepted'], ['amountVnd', 'reason', 'settlementPeriod', 'consentAccepted']);
  number(value.amountVnd, 1, Number.MAX_SAFE_INTEGER, true);
  if (typeof value.settlementPeriod !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value.settlementPeriod)) fail('VALIDATION_FAILED', 'Settlement month required');
  if (value.consentAccepted !== true) fail('VALIDATION_FAILED', 'Explicit salary advance consent required');
  return { amountVnd: value.amountVnd, reason: text(value.reason), settlementPeriod: value.settlementPeriod, consentAccepted: true };
}
function payrollDecisionInput(value, actionsRequiringReason) {
  exact(value, ['expectedVersion', 'action', 'reason', 'transferReference'], ['expectedVersion', 'action']);
  number(value.expectedVersion, 0, 1000000, true);
  if (!['APPROVE', 'REJECT', 'WITHDRAW', 'RECORD_PAYMENT'].includes(value.action)) fail('VALIDATION_FAILED', 'Invalid advance action');
  return { ...value, ...(actionsRequiringReason.includes(value.action) ? { reason: text(value.reason) } : {}),
    ...(value.action === 'RECORD_PAYMENT' ? { transferReference: text(value.transferReference, 160) } : {}) };
}

export function advanceDecisionInput(value) {
  return payrollDecisionInput(value, ['APPROVE', 'REJECT']);
}

export function statementDecisionInput(value) {
  if (value?.action !== 'VOID_UNPAID') return payrollDecisionInput(value, ['REJECT']);
  exact(value, ['expectedVersion', 'action', 'reason', 'confirmNoPayment'], ['expectedVersion', 'action', 'reason', 'confirmNoPayment']);
  number(value.expectedVersion, 0, 1000000, true);
  if (value.confirmNoPayment !== true) fail('VALIDATION_FAILED', 'Confirm the approved statement has not been paid');
  return { ...value, reason: text(value.reason) };
}

export function payrollAssessmentInput(value) {
  const keys = ['employeeId', 'periodStart', 'periodEnd', 'dueAt', 'scheduledMonthMinutes', 'paidPeriodMinutes',
    'kpiTargetMinutes', 'seriousViolationConfirmed', 'overtimeVnd', 'employeeInsuranceVnd', 'incomeTaxVnd',
    'otherLawfulDeductionsVnd', 'assessmentReference', 'deductionConsentReference', 'includeMonthlyBonus', 'advanceRepayments'];
  exact(value, keys, keys); id(value.employeeId);
  const periodStart = new Date(instant(value.periodStart)), periodEnd = new Date(instant(value.periodEnd)), dueAt = new Date(instant(value.dueAt));
  if (periodEnd <= periodStart || dueAt < periodEnd || periodEnd - periodStart > 31 * 86400000) fail('VALIDATION_FAILED', 'Invalid payroll period');
  number(value.scheduledMonthMinutes, 1, 31 * 24 * 60, true); number(value.paidPeriodMinutes, 0, value.scheduledMonthMinutes, true);
  number(value.kpiTargetMinutes, 0, value.scheduledMonthMinutes, true);
  for (const key of ['overtimeVnd', 'employeeInsuranceVnd', 'incomeTaxVnd', 'otherLawfulDeductionsVnd']) number(value[key], 0, Number.MAX_SAFE_INTEGER, true);
  for (const key of ['seriousViolationConfirmed', 'includeMonthlyBonus']) if (typeof value[key] !== 'boolean') fail('VALIDATION_FAILED', 'Explicit assessment flags required');
  if (!Array.isArray(value.advanceRepayments) || value.advanceRepayments.length > 12 || new Set(value.advanceRepayments.map(row => typeof row?.advanceId === 'string' ? row.advanceId.toLowerCase() : row?.advanceId)).size !== value.advanceRepayments.length)
    fail('VALIDATION_FAILED', 'Unique agreed advance installments required');
  for (const row of value.advanceRepayments) { exact(row, ['advanceId', 'amountVnd', 'agreementReference'], ['advanceId', 'amountVnd', 'agreementReference']); id(row.advanceId); number(row.amountVnd, 1, Number.MAX_SAFE_INTEGER, true); text(row.agreementReference, 160); }
  return { ...value, periodStart, periodEnd, dueAt, assessmentReference: text(value.assessmentReference, 160), deductionConsentReference: text(value.deductionConsentReference, 160) };
}
