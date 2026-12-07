import { COMMON_MESSAGES } from './common-messages.js';

// Text for the field error codes the registration API returns (error.fieldErrors).
// MSG05 (the value belongs to another account) is shown with a sign-in link, so it
// maps to the CONTACT_ALREADY_LINKED marker that the contact step renders.
export const CONTACT_ALREADY_LINKED = 'CONTACT_ALREADY_LINKED';

export const REGISTRATION_FIELD_MESSAGES = Object.freeze({
  MSG01: COMMON_MESSAGES.MSG01,
  MSG02: COMMON_MESSAGES.MSG02,
  MSG03: COMMON_MESSAGES.MSG03,
  MSG05: CONTACT_ALREADY_LINKED,
  MSG12: COMMON_MESSAGES.MSG12,
  BIRTH_DATE_INVALID: 'Ngày sinh không hợp lệ.',
  BIRTH_DATE_FUTURE: 'Ngày sinh không được sau ngày hôm nay.',
  GENDER_INVALID: 'Chọn một giới tính trong danh sách.',
  OTP_FORMAT: 'Nhập mã OTP gồm đúng 6 chữ số.'
});
