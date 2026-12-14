import { AppError } from '../utils/app-error.js';
import { vietnamDate } from '../utils/vietnam-date.js';
import { parseRegistrationEmail, parseRegistrationPhone } from './customer-registration.validator.js';

// Pet Sitter application form (UC-02 / III.1.1.2). Checks every field the applicant
// fills in and reports all wrong fields at once under error.fieldErrors, with the
// text shown under that field. Ownership of the contact details, the open
// application rules (MSG37/MSG40), the age (MSG39) and the files (MSG49) stay in
// the service, which repeats these checks before saving.

export const SITTER_FIELD_MESSAGES = Object.freeze({
  MSG01: 'Trường này là bắt buộc.',
  MSG02: 'Vui lòng nhập địa chỉ email hợp lệ.',
  MSG03: 'Vui lòng nhập số điện thoại hợp lệ (10 số, bắt đầu bằng 0).',
  MSG39: 'Bạn phải đủ 18 tuổi để trở thành người chăm sóc thú cưng.',
  nameInvalid: 'Họ tên chứa ký tự không hợp lệ.',
  nameTooLong: 'Họ và tên không được dài quá 100 ký tự.',
  birthDateInvalid: 'Ngày sinh không hợp lệ.',
  birthDateFuture: 'Ngày sinh không được sau ngày hôm nay.',
  gender: 'Chọn giới tính theo giấy tờ.',
  residence: 'Nơi cư trú tối đa 500 ký tự, trên một dòng.',
  identityNumber: 'Số CCCD hoặc hộ chiếu gồm 8 đến 20 chữ hoặc số.',
  identityIssuedOn: 'Ngày cấp phải hợp lệ, không trước ngày sinh và không sau hôm nay.',
  identityIssuedBy: 'Nơi cấp tối đa 500 ký tự, trên một dòng.',
  experience: 'Mô tả kinh nghiệm từ 10 đến 2.000 ký tự.',
  requestedServices: 'Chọn từ 1 đến 30 dịch vụ, mỗi mục tối đa 80 ký tự, không trùng.',
  workAreas: 'Nhập tối đa 10 khu vực, mỗi khu vực tối đa 80 ký tự, không trùng.',
  employmentType: 'Chọn toàn thời gian hoặc bán thời gian.'
});

const M = SITTER_FIELD_MESSAGES;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const GENDERS = ['nam', 'nữ', 'khác'];
const isBlank = value => value === undefined || value === null || (typeof value === 'string' && !value.trim());

function realDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= 1900 && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? value : null;
}

function text(value, { min = 1, max, singleLine = false }) {
  if (isBlank(value)) return 'MSG01';
  if (typeof value !== 'string') return 'invalid';
  const normalized = value.normalize('NFC').trim();
  if (normalized.length < min || normalized.length > max || CONTROL.test(normalized) || (singleLine && /[\r\n]/.test(normalized))) return 'invalid';
  return null;
}

export function parseApplicationResidence(value = '') {
  if (typeof value !== 'string') return null;
  const residence = value.normalize('NFC').trim();
  if (!residence) return '';
  if (residence.length > 500 || CONTROL.test(value) || /[\r\n\t]/.test(value)) return null;
  return residence;
}

function list(value, max) {
  if (value === undefined || value === null || (Array.isArray(value) && value.length === 0)) return 'MSG01';
  if (!Array.isArray(value) || value.length > max) return 'invalid';
  const items = [];
  for (const item of value) {
    if (typeof item !== 'string') return 'invalid';
    const normalized = item.normalize('NFC').trim();
    if (!normalized || normalized.length > 80 || CONTROL.test(normalized)) return 'invalid';
    items.push(normalized.toLocaleLowerCase('vi'));
  }
  return new Set(items).size === items.length ? null : 'invalid';
}

function nameErrors(body) {
  const errors = {};
  const structured = Object.hasOwn(body, 'familyAndMiddleName') || Object.hasOwn(body, 'givenName');
  const parts = structured ? ['familyAndMiddleName', 'givenName'] : ['displayName'];
  const values = [];
  for (const field of parts) {
    const result = text(body[field], { max: 100, singleLine: true });
    if (result) errors[field] = result === 'MSG01' ? M.MSG01 : M.nameInvalid;
    else values.push(body[field].normalize('NFC').replace(/\s+/gu, ' ').trim());
  }
  if (!Object.keys(errors).length && values.join(' ').length > 100) errors[structured ? 'givenName' : 'displayName'] = M.nameTooLong;
  return errors;
}

/**
 * Returns the canonical phone (+84…) for a guest application; throws 422
 * VALIDATION_FAILED with every wrong field otherwise.
 */
export function validateSitterApplicationFields(body, { now, dualContact }) {
  const errors = nameErrors(body);

  let phone = null;
  if (dualContact) {
    const email = parseRegistrationEmail(body.email);
    if (email.error) errors.email = M[email.error];
    const parsedPhone = parseRegistrationPhone(body.phone);
    if (parsedPhone.error) errors.phone = M[parsedPhone.error];
    else phone = parsedPhone.value;
  } else if (body.contactChannel === 'EMAIL' || body.contactChannel === 'PHONE') {
    const contact = body.contactChannel === 'EMAIL' ? parseRegistrationEmail(body.contactValue) : parseRegistrationPhone(body.contactValue);
    if (contact.error) errors.contactValue = M[contact.error];
  }

  const today = vietnamDate(now);
  const birth = isBlank(body.dateOfBirth) ? null : realDate(body.dateOfBirth);
  if (isBlank(body.dateOfBirth)) errors.dateOfBirth = M.MSG01;
  else if (!birth) errors.dateOfBirth = M.birthDateInvalid;
  else if (birth > today) errors.dateOfBirth = M.birthDateFuture;

  if (isBlank(body.gender)) errors.gender = M.MSG01;
  else if (typeof body.gender !== 'string' || !GENDERS.includes(body.gender.normalize('NFC').trim().toLowerCase())) errors.gender = M.gender;

  if (parseApplicationResidence(body.residence) === null) errors.residence = M.residence;
  const issuer = text(body.identityIssuedBy, { max: 500, singleLine: true });
  if (issuer) errors.identityIssuedBy = issuer === 'MSG01' ? M.MSG01 : M.identityIssuedBy;

  if (isBlank(body.identityNumber)) errors.identityNumber = M.MSG01;
  else if (typeof body.identityNumber !== 'string'
    || !/^[A-Z0-9]{8,20}$/.test(body.identityNumber.normalize('NFKC').replace(/[\s-]/g, '').toUpperCase())) {
    errors.identityNumber = M.identityNumber;
  }

  if (isBlank(body.identityIssuedOn)) errors.identityIssuedOn = M.MSG01;
  else {
    const issued = realDate(body.identityIssuedOn);
    // Compared with the birth date only when that one is right, so one mistake is not reported twice.
    if (!issued || issued > today || (!errors.dateOfBirth && issued < birth)) errors.identityIssuedOn = M.identityIssuedOn;
  }

  const experience = text(body.experience, { min: 10, max: 2000 });
  if (experience) errors.experience = experience === 'MSG01' ? M.MSG01 : M.experience;

  for (const [field, max] of [['requestedServices', 30], ['workAreas', 10]]) {
    const result = list(body[field], max);
    if (result) errors[field] = result === 'MSG01' ? M.MSG01 : M[field];
  }

  // Optional in the API for older clients; the web form requires it (MSG01).
  if (body.employmentType !== undefined && !['FULL_TIME', 'PART_TIME'].includes(body.employmentType)) {
    errors.employmentType = M.employmentType;
  }

  if (Object.keys(errors).length) {
    throw new AppError(422, 'VALIDATION_FAILED', 'Application request is invalid', { fieldErrors: errors });
  }
  return { phone };
}
