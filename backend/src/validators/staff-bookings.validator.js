import { exact, fail, number } from './pet-care.validator.js';

export const STAFF_BOOKING_STATES = Object.freeze([
  'AWAITING_PAYMENT',
  'PENDING',
  'CONFIRMED',
  'DISPATCH_PENDING',
  'CARE_PLAN_PENDING',
  'ASSIGNED',
  'IN_PROGRESS',
  'COMPLETED',
  'CLOSED',
  'CANCELLED',
  'PAYMENT_EXPIRED'
]);

const VALID_STATES = new Set([
  ...STAFF_BOOKING_STATES,
  'BOOKED', 'CHECKED_IN', 'HANDED_BACK_PAID', 'NOT_PAID', 'NO_SHOW', 'CLOSED_NO_CHARGE'
]);
const VALID_WORKFLOWS = new Set(['ALL', 'VISIT_BASED', 'GROOMING']);
const VALID_LOCATIONS = new Set(['HOME', 'FACILITY', 'OUTDOOR']);
const VALID_CHANNELS = new Set(['ONLINE', 'COUNTER']);
const VALID_PAYMENT_STATES = new Set(['PAID', 'PARTIAL', 'UNPAID', 'AWAITING_PAYMENT', 'NO_CHARGE']);
const VALID_SORT_BY = new Set(['createdAt', 'startAt']);
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_SEARCH_LENGTH = 100;

function validVietnamDay(value) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00+07:00`);
  return Number.isFinite(date.getTime())
    && new Date(date.getTime() + 7 * 3600000).toISOString().slice(0, 10) === value;
}

export function phoneFromStaffBookingSearch(search) {
  const compact = search.replace(/[\s.()-]/gu, '');
  const national = /^0(\d{9})$/u.exec(compact) ?? /^\+?84(\d{9})$/u.exec(compact);
  return national ? `+84${national[1]}` : undefined;
}

export function parseStaffBookingsQuery(query = {}) {
  exact(query, ['limit', 'cursor', 'search', 'state', 'from', 'to', 'workflow', 'location', 'channel', 'paymentState', 'sortBy']);

  const limit = query.limit === undefined || query.limit === '' ? 20 : Number(query.limit);
  number(limit, 1, 50, true);

  let search = null;
  let phone = null;
  if (query.search !== undefined && query.search !== '') {
    if (typeof query.search !== 'string') fail('VALIDATION_FAILED', 'Invalid search query', 422);
    const normalized = query.search.normalize('NFC').replace(/\s+/gu, ' ').trim();
    if (normalized.length > MAX_SEARCH_LENGTH || /[\u0000-\u001f\u007f]/u.test(normalized)) {
      fail('VALIDATION_FAILED', 'Invalid search query', 422);
    }
    if (normalized) {
      search = normalized;
      phone = phoneFromStaffBookingSearch(normalized) ?? null;
    }
  }

  let state = null;
  if (query.state !== undefined && query.state !== '') {
    if (typeof query.state !== 'string' || !VALID_STATES.has(query.state.trim())) {
      fail('VALIDATION_FAILED', 'Invalid booking state filter', 422);
    }
    state = query.state.trim();
  }

  const from = query.from !== undefined && query.from !== '' ? query.from : null;
  const to = query.to !== undefined && query.to !== '' ? query.to : null;
  if ((from !== null && !validVietnamDay(from)) || (to !== null && !validVietnamDay(to)) || (from && to && from > to)) {
    fail('VALIDATION_FAILED', 'Invalid visit date range', 422);
  }

  let cursor = null;
  if (query.cursor !== undefined && query.cursor !== '') {
    if (typeof query.cursor !== 'string' || query.cursor.length > 512) {
      fail('VALIDATION_FAILED', 'Invalid booking cursor', 422);
    }
    cursor = query.cursor;
  }

  const optionalEnum = (raw, allowed, codeMessage) => {
    if (raw === undefined || raw === '') return null;
    if (typeof raw !== 'string' || !allowed.has(raw.trim().toUpperCase())) {
      fail('VALIDATION_FAILED', codeMessage, 422);
    }
    return raw.trim().toUpperCase();
  };

  const workflow = optionalEnum(query.workflow, VALID_WORKFLOWS, 'Invalid workflow filter') ?? 'ALL';
  const location = optionalEnum(query.location, VALID_LOCATIONS, 'Invalid location filter');
  const channel = optionalEnum(query.channel, VALID_CHANNELS, 'Invalid channel filter');
  const paymentState = optionalEnum(query.paymentState, VALID_PAYMENT_STATES, 'Invalid paymentState filter');
  let sortBy = 'createdAt';
  if (query.sortBy !== undefined && query.sortBy !== '') {
    if (typeof query.sortBy !== 'string' || !VALID_SORT_BY.has(query.sortBy.trim())) {
      fail('VALIDATION_FAILED', 'Invalid sortBy filter', 422);
    }
    sortBy = query.sortBy.trim();
  }

  return Object.freeze({ limit, search, phone, state, from, to, cursor, workflow, location, channel, paymentState, sortBy });
}
