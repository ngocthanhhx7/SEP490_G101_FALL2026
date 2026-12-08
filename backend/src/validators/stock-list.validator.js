import { AppError } from '../utils/app-error.js';
import {
  STOCK_TABS,
  STOCK_SORT_OPTIONS,
  STOCK_HISTORY_KINDS,
  STOCK_HISTORY_FILTER_KINDS
} from '../constants/stock-list-fields.js';
import { PRODUCT_CATEGORIES, PRODUCT_LIMITS } from '../constants/product-fields.js';
import { parsePageQuery, PAGE_QUERY_KEYS } from './pagination.validator.js';

const MAX_GLOBAL_HISTORY_PAGE = 50;
const invalid = () => new AppError(422, 'VALIDATION_FAILED', 'Stock query is invalid');
function only(query, keys) {
  if (Object.keys(query).some(key => !keys.includes(key))) throw invalid();
}
function parseSearchText(raw) {
  if (typeof raw !== 'string') throw invalid();
  const normalized = raw.normalize('NFC').replace(/\s+/gu, ' ').trim();
  if (normalized.length > PRODUCT_LIMITS.maxSearchLength || /[\u0000-\u001f\u007f]/u.test(normalized)) throw invalid();
  return normalized;
}
function parseIsoDay(raw) {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(raw)) throw invalid();
  const [year, month, day] = raw.split('-').map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) throw invalid();
  return raw;
}

export function parseStockQuery(query = {}) {
  only(query, [...PAGE_QUERY_KEYS, 'tab', 'search', 'category', 'visible', 'sort']);
  const out = {
    ...parsePageQuery(query),
    tab: query.tab ?? 'ALL',
    search: '',
    sort: query.sort ?? 'code_asc'
  };
  if (typeof out.tab !== 'string' || !STOCK_TABS.includes(out.tab)) throw invalid();
  if (typeof out.sort !== 'string' || !STOCK_SORT_OPTIONS.includes(out.sort)) throw invalid();
  if (query.search !== undefined) out.search = parseSearchText(query.search);
  if (query.category !== undefined) {
    if (typeof query.category !== 'string' || !PRODUCT_CATEGORIES.includes(query.category)) throw invalid();
    out.category = query.category;
  }
  if (query.visible !== undefined) {
    if (query.visible === 'true') out.visible = true;
    else if (query.visible === 'false') out.visible = false;
    else throw invalid();
  }
  return out;
}

export function parseGlobalStockHistoryQuery(query = {}) {
  only(query, [...PAGE_QUERY_KEYS, 'search', 'kind', 'from', 'to']);
  const { page, limit } = parsePageQuery(query);
  if (page > MAX_GLOBAL_HISTORY_PAGE) throw invalid();
  const kind = query.kind ?? 'ALL';
  if (typeof kind !== 'string' || !STOCK_HISTORY_FILTER_KINDS.includes(kind)) throw invalid();
  const search = query.search !== undefined ? parseSearchText(query.search) : '';
  const from = query.from !== undefined ? parseIsoDay(query.from) : undefined;
  const to = query.to !== undefined ? parseIsoDay(query.to) : undefined;
  if (from && to && from > to) throw invalid();
  return {
    page,
    limit,
    kind,
    search,
    ...(from ? { from } : {}),
    ...(to ? { to } : {})
  };
}

export function parseStockHistoryQuery(query = {}) {
  only(query, ['limit', 'cursor']);
  const { limit } = parsePageQuery(query.limit === undefined ? {} : { limit: query.limit });
  if (query.cursor !== undefined && (typeof query.cursor !== 'string' || !/^[A-Za-z0-9_-]{1,512}$/u.test(query.cursor))) throw invalid();
  return { limit, cursor: query.cursor };
}

// Signed data still gets a shape check before entering a Mongo query.
export function parseStockHistoryPosition(value) {
  if (!value || typeof value.id !== 'string' || !/^[a-f\d]{24}$/iu.test(value.id)
    || typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt))
    || (value.kind !== undefined && !STOCK_HISTORY_KINDS.includes(value.kind))) throw invalid();
  return { id: value.id, createdAt: new Date(value.createdAt), ...(value.kind === undefined ? {} : { kind: value.kind }) };
}
