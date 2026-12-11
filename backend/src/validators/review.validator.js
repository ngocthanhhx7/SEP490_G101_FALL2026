import { AppError } from '../utils/app-error.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
const OBJECT_ID_RE = /^[a-f0-9]{24}$/iu;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/u;

function invalid(message) {
  throw new AppError(422, 'VALIDATION_FAILED', message);
}

function isValidLocalDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00+07:00`);
  return Number.isFinite(parsed.getTime())
    && new Date(parsed.getTime() + 7 * 3_600_000).toISOString().slice(0, 10) === value;
}

function parsePageAndLimit(query, defaultLimit = 20, maxLimit = 50) {
  let page = 1;
  let limit = defaultLimit;
  if (query.page !== undefined && query.page !== '') {
    if (typeof query.page !== 'string' || !/^\d+$/u.test(query.page)) invalid('page is invalid');
    page = Number(query.page);
    if (!Number.isSafeInteger(page) || page < 1 || page > 1000) invalid('page is invalid');
  }
  if (query.limit !== undefined && query.limit !== '') {
    if (typeof query.limit !== 'string' || !/^\d+$/u.test(query.limit)) invalid('limit is invalid');
    limit = Number(query.limit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > maxLimit) invalid('limit is invalid');
  }
  return { page, limit };
}

export function body(req, allowed) {
  if (
    !req.body ||
    typeof req.body !== 'object' ||
    Array.isArray(req.body) ||
    Object.keys(req.body).some((key) => !allowed.includes(key))
  ) {
    throw new AppError(422, 'VALIDATION_FAILED', 'Review request is invalid');
  }
  return req.body;
}

export function parseSitterReviewListQuery(query = {}) {
  const allowed = new Set(['page', 'limit', 'rating']);
  for (const [key, value] of Object.entries(query)) {
    if (!allowed.has(key) || typeof value !== 'string') invalid(`Unsupported query parameter ${key}`);
  }
  const { page, limit } = parsePageAndLimit(query, 20, 50);
  let rating;
  if (query.rating !== undefined && query.rating !== '') {
    if (!/^[1-5]$/u.test(query.rating)) invalid('rating is invalid');
    rating = Number(query.rating);
  }
  return { page, limit, ...(rating !== undefined ? { rating } : {}) };
}

export function parseAdminReviewListQuery(query = {}) {
  const allowed = new Set(['search', 'rating', 'state', 'sitterId', 'from', 'to', 'page', 'limit']);
  for (const [key, value] of Object.entries(query)) {
    if (!allowed.has(key) || typeof value !== 'string') invalid(`Unsupported query parameter ${key}`);
  }
  const { page, limit } = parsePageAndLimit(query, 20, 50);
  const out = { page, limit };
  if (query.search !== undefined && query.search !== '') {
    const search = query.search.normalize('NFC').replace(/\s+/gu, ' ').trim();
    if (search.length > 100 || CONTROL_CHARS.test(search)) invalid('search is invalid');
    if (search) out.search = search;
  }
  if (query.rating !== undefined && query.rating !== '') {
    if (!/^[1-5]$/u.test(query.rating)) invalid('rating is invalid');
    out.rating = Number(query.rating);
  }
  if (query.state !== undefined && query.state !== '' && query.state !== 'ALL') {
    if (!['SUBMITTED', 'PUBLISHED', 'WITHHELD'].includes(query.state)) invalid('state is invalid');
    out.state = query.state;
  }
  if (query.sitterId !== undefined && query.sitterId !== '') {
    if (!OBJECT_ID_RE.test(query.sitterId)) invalid('sitterId is invalid');
    out.sitterId = query.sitterId.toLowerCase();
  }
  if (query.from !== undefined && query.from !== '') {
    if (!isValidLocalDate(query.from)) invalid('from date is invalid');
    out.from = query.from;
  }
  if (query.to !== undefined && query.to !== '') {
    if (!isValidLocalDate(query.to)) invalid('to date is invalid');
    out.to = query.to;
  }
  if (out.from && out.to && out.from > out.to) invalid('from date cannot exceed to date');
  return out;
}

export function parseQualityOverviewQuery(query = {}) {
  const allowed = new Set(['days']);
  for (const [key, value] of Object.entries(query)) {
    if (!allowed.has(key) || typeof value !== 'string') invalid(`Unsupported query parameter ${key}`);
  }
  const raw = query.days ?? '30';
  if (!['7', '30', '90', 'all'].includes(raw)) invalid('days must be 7, 30, 90 or all');
  return { days: raw === 'all' ? null : Number(raw) };
}
