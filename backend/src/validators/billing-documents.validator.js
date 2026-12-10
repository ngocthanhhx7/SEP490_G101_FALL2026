import { exact, fail, id, number } from './pet-care.validator.js';

export const BILLING_SOURCE_TYPES = Object.freeze(['BOOKING', 'GROOMING', 'PRODUCT_ORDER']);
const VALID_LIST_SOURCE_TYPES = new Set(['ALL', ...BILLING_SOURCE_TYPES]);
const VALID_CHANNELS = new Set(['ALL', 'ONLINE', 'COUNTER']);
const VALID_PAYMENT_STATES = new Set(['ALL', 'PAID', 'PARTIAL', 'UNPAID', 'AWAITING_PAYMENT', 'RECONCILIATION_REQUIRED', 'NO_CHARGE']);
const VALID_INVOICE_STATES = new Set(['ALL', 'NOT_DUE', 'PENDING_PROVIDER_CONFIG']);
const VALID_PAPER_SIZES = new Set(['A4', 'THERMAL_80MM']);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function validDay(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00+07:00`);
  return Number.isFinite(date.getTime())
    && new Date(date.getTime() + 7 * 3600000).toISOString().slice(0, 10) === value;
}

function enumFilter(raw, allowed, fallback, message) {
  if (raw === undefined || raw === '') return fallback;
  if (typeof raw !== 'string') fail('VALIDATION_FAILED', message, 422);
  const value = raw.trim().toUpperCase();
  if (!allowed.has(value)) fail('VALIDATION_FAILED', message, 422);
  return value;
}

export function parseBillingListQuery(query = {}) {
  exact(query, ['sourceType', 'channel', 'paymentState', 'invoiceState', 'search', 'from', 'to', 'page', 'limit']);
  const sourceType = enumFilter(query.sourceType, VALID_LIST_SOURCE_TYPES, 'ALL', 'Invalid billing sourceType');
  const channel = enumFilter(query.channel, VALID_CHANNELS, 'ALL', 'Invalid billing channel');
  const paymentState = enumFilter(query.paymentState, VALID_PAYMENT_STATES, 'ALL', 'Invalid billing paymentState');
  const invoiceState = enumFilter(query.invoiceState, VALID_INVOICE_STATES, 'ALL', 'Invalid billing invoiceState');
  const page = query.page === undefined || query.page === '' ? 1 : Number(query.page);
  number(page, 1, 200, true);
  const limit = query.limit === undefined || query.limit === '' ? 30 : Number(query.limit);
  number(limit, 1, 50, true);

  let search = '';
  if (query.search !== undefined && query.search !== '') {
    if (typeof query.search !== 'string') fail('VALIDATION_FAILED', 'Invalid search', 422);
    search = query.search.normalize('NFC').replace(/\s+/gu, ' ').trim();
    if (search.length > 100 || /[\u0000-\u001f\u007f]/u.test(search)) fail('VALIDATION_FAILED', 'Invalid search', 422);
  }

  const from = query.from !== undefined && query.from !== '' ? query.from : null;
  const to = query.to !== undefined && query.to !== '' ? query.to : null;
  if ((from !== null && !validDay(from)) || (to !== null && !validDay(to)) || (from && to && from > to)) {
    fail('VALIDATION_FAILED', 'Invalid date range', 422);
  }

  return Object.freeze({ sourceType, channel, paymentState, invoiceState, search, from, to, page, limit });
}

export function parseBillingDocumentParams(params = {}) {
  const sourceType = enumFilter(params.sourceType, new Set(BILLING_SOURCE_TYPES), null, 'Invalid billing sourceType');
  if (!sourceType) fail('VALIDATION_FAILED', 'Invalid billing sourceType', 422);
  const sourceId = id(params.sourceId);
  return { sourceType, sourceId };
}

export function parsePrintAuditBody(body = {}) {
  exact(body ?? {}, ['paperSize']);
  const paperSize = enumFilter(body?.paperSize, VALID_PAPER_SIZES, 'A4', 'Invalid paperSize');
  return { paperSize };
}
