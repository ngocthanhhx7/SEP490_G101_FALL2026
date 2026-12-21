import { isMailbox } from '../utils/mailbox.js';
import { vietnamToday } from './customer-care.validator.js';
import { fail } from './pet-care.validator.js';
import { AppError } from '../utils/app-error.js';
const REQUIRED_MESSAGE = 'Trường này là bắt buộc.';
const FIXED_TERM_MESSAGE = 'Thời hạn hợp đồng phải từ 1 đến 36 tháng.';
const DEFAULT_CONTRACT_ERROR_MESSAGE = 'Kiểm tra lại thông tin hợp đồng.';

function endAfterMonths(start, count) {
  const [year, month, day] = start.split('-').map(Number);
  const first = new Date(Date.UTC(year, month - 1 + count, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(day, lastDay));
  return first.toISOString().slice(0, 10);
}

function contractErrorMessage(fields) {
  const reasons = Object.values(fields ?? {});
  if (reasons.some(reason => reason === 'REQUIRED' || reason === 'REQUIRED_TEXT')) return REQUIRED_MESSAGE;
  if (reasons.includes('FIXED_TERM_RANGE')) return FIXED_TERM_MESSAGE;
  return DEFAULT_CONTRACT_ERROR_MESSAGE;
}

export function contractFieldError(fields, code = 'VALIDATION_FAILED') {
  throw new AppError(422, code, contractErrorMessage(fields), { fields });
}
export const CONTRACT_TEXT_FIELDS = ['employerName', 'employerAddress', 'employerPhone', 'employerEmail', 'registrationNumber', 'representativeName', 'representativeTitle', 'authorityBasis',
  'employeeName', 'employeePhone', 'employeeEmail', 'nationality', 'dateOfBirth', 'gender', 'residence', 'identityNumber', 'identityIssuedOn', 'identityIssuedBy',
  'jobTitle', 'duties', 'workplace', 'workplaceReference', 'signingPlace', 'plannedSigningOn', 'effectiveOn', 'payMethod', 'paySchedule',
  'salaryReview', 'restRules', 'protection', 'insurance', 'training'];
const text = value => typeof value === 'string' && value.trim() && value.length <= 2000 && !/[\x00-\x1f\x7f]/.test(value);
export function normalizeContractGender(value) {
  if (typeof value !== 'string' || value.length > 30) return null;
  const normalized = value.normalize('NFC').trim().toLowerCase();
  return ['Nam', 'Nữ', 'Khác'].find(gender => gender.toLowerCase() === normalized) ?? null;
}
export function contractDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)
    fail('VALIDATION_FAILED', 'Valid calendar date required');
  return new Date(value + 'T00:00:00+07:00');
}
export function employmentTermsInput(value, now) {
  const numeric = ['monthlyBaseVnd', 'monthlyAllowanceVnd', 'workplaceRegion'];
  const fields = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) contractFieldError({ terms: 'REQUIRED' });
  for (const key of CONTRACT_TEXT_FIELDS) if (!text(value[key])) fields[key] = 'REQUIRED_TEXT';
  for (const key of ['employerPhone', 'employeePhone']) {
    if (!fields[key] && !/^(?:0|\+84)(?:[35789]\d{8}|2\d{9})$/.test(value[key].trim().replace(/[ .-]/g, ''))) fields[key] = 'INVALID_TEL';
  }
  for (const key of ['employerEmail', 'employeeEmail']) {
    if (!fields[key] && value[key].trim() !== 'Không có' && !isMailbox(value[key].trim())) fields[key] = 'INVALID_EMAIL';
  }
  const gender = normalizeContractGender(value.gender);
  if (!gender) fields.gender = 'INVALID_GENDER';
  for (const key of numeric) if (!Number.isSafeInteger(value[key]) || value[key] < (key === 'monthlyAllowanceVnd' ? 0 : 1) || value[key] > (key === 'workplaceRegion' ? 4 : 1000000000)) fields[key] = 'WHOLE_NUMBER';
  if (!['FULL_TIME', 'PART_TIME'].includes(value.employmentType)) fields.employmentType = 'INVALID';
  if (value.termType !== 'FIXED') fields.termType = 'INVALID';
  const dates = {};
  for (const key of ['effectiveOn', 'plannedSigningOn', 'dateOfBirth', 'identityIssuedOn', 'endsOn']) {
    if (typeof value[key] !== 'string' || !value[key].trim()) {
      if (key === 'endsOn') fields[key] = 'REQUIRED';
      continue;
    }
    try { dates[key] = contractDate(value[key]); } catch { fields[key] = 'CALENDAR_DATE'; }
  }
  const today = vietnamToday(now);
  const adultLimit = String(Number(today.slice(0, 4)) - 18) + today.slice(4);
  if (dates.plannedSigningOn > dates.effectiveOn) fields.plannedSigningOn = 'SIGN_BEFORE_EFFECTIVE';
  if (dates.dateOfBirth && (value.dateOfBirth > adultLimit || value.dateOfBirth < '1900-01-01')) fields.dateOfBirth = 'ADULT_REQUIRED';
  if (dates.identityIssuedOn > now || dates.identityIssuedOn < dates.dateOfBirth) fields.identityIssuedOn = 'IDENTITY_DATE';
  if (dates.effectiveOn < new Date('2026-01-01T00:00:00+07:00')) fields.effectiveOn = 'EFFECTIVE_DATE';
  if (typeof value.identityNumber === 'string' && value.identityNumber.trim() && !/^[A-Za-z0-9]{8,20}$/.test(value.identityNumber.trim())) fields.identityNumber = 'IDENTITY_NUMBER';
  if (dates.endsOn && dates.effectiveOn) {
    const [startYear, startMonth] = value.effectiveOn.split('-').map(Number);
    const [endYear, endMonth] = value.endsOn.split('-').map(Number);
    const months = (endYear - startYear) * 12 + endMonth - startMonth;
    if (months < 1 || months > 36 || value.endsOn !== endAfterMonths(value.effectiveOn, months)) {
      fields.endsOn = 'FIXED_TERM_RANGE';
    }
  }
  if (Object.keys(value).some(key => ![...CONTRACT_TEXT_FIELDS, ...numeric, 'employmentType', 'termType', 'endsOn'].includes(key))) fields.terms = 'UNEXPECTED_FIELDS';
  if (Object.keys(fields).length) contractFieldError(fields, !fields.terms && CONTRACT_TEXT_FIELDS.some(key => fields[key] === 'REQUIRED_TEXT') ? 'CONTRACT_INFORMATION_REQUIRED' : 'VALIDATION_FAILED');
  if (value.nationality !== 'Việt Nam') fail('CONTRACT_SPECIAL_REVIEW_REQUIRED', 'This template requires Vietnamese adult employee; review other categories separately', 422);
  const result = Object.fromEntries(CONTRACT_TEXT_FIELDS.map(key => [key, value[key].trim()]));
  const weeklyMinutes = value.employmentType === 'FULL_TIME' ? 2400 : 1200;
  const floorMonth = [5310000, 4730000, 4140000, 3700000][value.workplaceRegion - 1], floorHour = [25500, 22700, 20000, 17800][value.workplaceRegion - 1];
  if ((value.employmentType === 'FULL_TIME' && value.monthlyBaseVnd < floorMonth) || BigInt(value.monthlyBaseVnd) * 12n * 60n < BigInt(floorHour) * BigInt(weeklyMinutes) * 52n)
    contractFieldError({ monthlyBaseVnd: 'BELOW_MINIMUM_WAGE' }, 'BELOW_MINIMUM_WAGE');
  return { ...result, gender, endsOn: value.endsOn, ...Object.fromEntries(numeric.map(key => [key, value[key]])), employmentType: value.employmentType, termType: value.termType,
    workScheduleMode: 'SELF_REGISTERED', minimumWeeklyMinutes: weeklyMinutes, weeklyMinutes, salaryBasis: 'GROSS', payCycle: 'MONTHLY' };
}
