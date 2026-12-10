import { SUPPLIER_FORM_LIMITS } from '../constants/supplier-management.js';

const PHONE = /^(?:0\d{9}|02\d{9})$/u;
// The same shape the backend accepts (utils/mailbox.js); the backend checks it again.
const EMAIL = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/u;
const INVISIBLE_FORMAT_CHARS = /\p{Cf}/gu;

// Removes invisible Unicode format characters (e.g., zero-width space, BOM) so blank-looking names match backend rules.
export function stripSupplierInvisibleChars(raw) {
  return typeof raw === 'string' ? raw.replace(INVISIBLE_FORMAT_CHARS, '') : '';
}

// Formats a stored supplier phone: 10-digit mobile as "0936 452 118", 11-digit landline as "028 3812 3456".
export function formatSupplierPhone(value) {
  if (typeof value !== 'string') return '';
  const mobile = /^(\d{4})(\d{3})(\d{3})$/u.exec(value);
  if (mobile) return `${mobile[1]} ${mobile[2]} ${mobile[3]}`;
  const landline = /^(\d{3})(\d{4})(\d{4})$/u.exec(value);
  if (landline) return `${landline[1]} ${landline[2]} ${landline[3]}`;
  return value;
}

// 10-digit mobile starting with 0, 11-digit landline starting with 02, or +84 form; spaces, dots, hyphens and parentheses are dropped.
// Returns { value } (empty when not given) or { error }.
export function parseSupplierPhoneInput(raw) {
  if (raw === undefined || raw === null) return { value: '' };
  if (typeof raw !== 'string') return { error: 'INVALID' };
  let normalized = raw.trim().replace(/[\s.()-]/gu, '');
  if (!normalized) return { value: '' };
  if (normalized.startsWith('+84')) {
    if (normalized.startsWith('+840')) return { error: 'INVALID' };
    normalized = `0${normalized.slice(3)}`;
  }
  return PHONE.test(normalized) ? { value: normalized } : { error: 'INVALID' };
}

// MSG02. Returns { value } (empty when not given) or { error }.
export function parseSupplierEmailInput(raw) {
  const value = (typeof raw === 'string' ? raw : '').trim();
  if (!value) return { value: '' };
  const [local = ''] = value.split('@');
  return value.length <= SUPPLIER_FORM_LIMITS.emailMax && local.length <= 64 && EMAIL.test(value) ? { value } : { error: 'INVALID' };
}

// The reason each field of the supplier form is wrong, or nothing when it can be sent:
// REQUIRED is MSG01, phone INVALID uses the supplier phone message, email INVALID is MSG02, CONTACT_REQUIRED (phone and email) is MSG125.
export function validateSupplierForm(values) {
  const source = values && typeof values === 'object' ? values : {};
  const errors = {};
  const name = stripSupplierInvisibleChars(source.name);
  if (!name.trim()) errors.name = 'REQUIRED';
  const phone = parseSupplierPhoneInput(source.phone);
  const email = parseSupplierEmailInput(source.email);
  if (phone.error) errors.phone = phone.error;
  if (email.error) errors.email = email.error;
  if (!phone.error && !email.error && !phone.value && !email.value) {
    errors.phone = 'CONTACT_REQUIRED';
    errors.email = 'CONTACT_REQUIRED';
  }
  return errors;
}
