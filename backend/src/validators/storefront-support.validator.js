import { BRANCH_FIELDS, CONTACT_FIELDS, MAP_HOSTS, MAX_BRANCHES, MAX_CHAT_MESSAGE } from '../constants/storefront-support.js';
import { AppError } from '../utils/app-error.js';

function invalid(field, message = 'Vui lòng kiểm tra giá trị nhập.') {
  throw new AppError(422, 'VALIDATION_FAILED', 'Invalid support input', { fieldErrors: { [field]: message } });
}

function shape(value, keys, field) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !keys.includes(key))) invalid(field);
}

function text(value, limit, field, required = false) {
  if (typeof value !== 'string' || value.length > limit || /[<>\p{Cc}\p{Cf}]/u.test(value)) invalid(field);
  const clean = value.trim();
  if (required && !clean) invalid(field, 'Vui lòng nhập thông tin bắt buộc.');
  return clean;
}

function trustedUrl(value, hosts, field) {
  if (!value) return value;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !hosts.includes(url.hostname)
      || url.port || url.username || url.password || url.pathname === '/'
      || (field.endsWith('.mapUrl') && ['google.com', 'www.google.com'].includes(url.hostname)
        && !/^\/maps(?:\/|$)/.test(url.pathname))) throw new Error();
    return url.href.length <= 300 ? url.href : invalid(field);
  } catch {
    invalid(field, 'Nhập liên kết HTTPS tới trang hoặc bản đồ trên nền tảng tương ứng.');
  }
}

export function validateDirectory(body) {
  shape(body, ['expectedVersion', 'contacts', 'branches'], 'directory');
  if (!Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 0
    || body.expectedVersion >= Number.MAX_SAFE_INTEGER) invalid('expectedVersion');
  shape(body.contacts, Object.keys(CONTACT_FIELDS), 'contacts');
  const contacts = Object.fromEntries(Object.entries(CONTACT_FIELDS).map(([key, field]) => {
    const name = 'contacts.' + key;
    const value = text(body.contacts[key] ?? '', field.max, name);
    if (key === 'phone' && value && !/^\+?\d[\d ()-]*\d$/.test(value)) invalid(name);
    if (key === 'phone' && value && !/^\+?\d{8,15}$/.test(value.replace(/[ ()-]/g, ''))) invalid(name);
    if (key === 'email' && value && !/^[a-z\d._+-]+@[a-z\d-]+(?:\.[a-z\d-]+)+$/i.test(value)) invalid(name);
    return [key, field.hosts ? trustedUrl(value, field.hosts, name) : value];
  }));
  if (!Array.isArray(body.branches) || body.branches.length > MAX_BRANCHES) invalid('branches');
  const branches = body.branches.map((branch, index) => {
    const prefix = 'branches.' + index;
    shape(branch, Object.keys(BRANCH_FIELDS), prefix);
    const fields = Object.fromEntries(Object.entries(BRANCH_FIELDS).map(([key, max]) =>
      [key, text(branch[key] ?? '', max, prefix + '.' + key, key === 'name' || key === 'address')]));
    fields.mapUrl = trustedUrl(fields.mapUrl, MAP_HOSTS, prefix + '.mapUrl');
    return fields;
  });
  const names = new Set(branches.map(branch => branch.name.normalize('NFKC').toLowerCase()));
  if (names.size !== branches.length) invalid('branches', 'Mỗi điểm cửa hàng cần một tên riêng.');
  return { expectedVersion: body.expectedVersion, contacts, branches };
}

export function validateChat(body) {
  shape(body, ['message', 'previousTopic', 'useAi'], 'message');
  if (typeof body.message !== 'string' || !body.message.trim() || body.message.length > MAX_CHAT_MESSAGE
    || (body.previousTopic !== undefined && (typeof body.previousTopic !== 'string' || !/^[a-z-]{1,32}$/.test(body.previousTopic)))
    || (body.useAi !== undefined && typeof body.useAi !== 'boolean')) invalid('message');
  return { message: body.message.trim(), previousTopic: body.previousTopic, useAi: body.useAi === true };
}
