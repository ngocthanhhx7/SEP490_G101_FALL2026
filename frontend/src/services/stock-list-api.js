import { ApiError, createApiClient } from './api-client.js';
import { STOCK_STATUSES, STOCK_HISTORY_KINDS } from '../constants/stock-list.js';
import { STOCK_ADJUSTMENT_REASON_LABELS } from '../constants/stock-adjustment.js';

const text = value => typeof value === 'string' && value.length > 0;
const optText = value => value === undefined || typeof value === 'string';
const count = value => Number.isSafeInteger(value) && value >= 0;
const optCount = value => value === undefined || value === null || count(value);
const invalid = () => { throw new ApiError('INVALID_RESPONSE', 200); };

function checkStock(product) {
  if (!product || !text(product.id) || !text(product.code) || !text(product.name)
    || !count(product.stockOnHand) || !count(product.quantityHeld) || !Number.isSafeInteger(product.available)
    || !Object.hasOwn(STOCK_STATUSES, product.status)
    || (product.version !== undefined && !count(product.version))
    || (product.visible !== undefined && typeof product.visible !== 'boolean')) invalid();
  return product;
}

function checkReceiptLine(line) {
  if (!line || !text(line.productId) || !text(line.productCode) || !text(line.productName)
    || !count(line.quantityReceived) || !count(line.quantityAccepted) || !count(line.quantityRejected)
    || !optText(line.rejectReason)) invalid();
}

function checkHistoryItem(item, { global = false } = {}) {
  if (!item || !text(item.id) || !Object.hasOwn(STOCK_HISTORY_KINDS, item.kind) || !text(item.referenceCode)
    || typeof item.occurredAt !== 'string' || !Number.isFinite(Date.parse(item.occurredAt))
    || !Number.isSafeInteger(item.quantityChange)) invalid();
  if (item.kind === 'GOODS_RECEIPT') {
    if (!text(item.supplierName) || !/^\d{4}-\d{2}-\d{2}$/u.test(item.receivedOn)) invalid();
    if (global) {
      if (!text(item.recorderName) || !count(item.totalReceived) || !count(item.totalAccepted)
        || !count(item.totalRejected) || !Array.isArray(item.lines)) invalid();
      item.lines.forEach(checkReceiptLine);
    }
  } else if (item.kind === 'FAULTY_EXCHANGE') {
    if (!text(item.recorderName) || item.quantityChange >= 0) invalid();
    if (global && (!text(item.productCode) || !text(item.productName))) invalid();
  } else {
    if (!Object.hasOwn(STOCK_ADJUSTMENT_REASON_LABELS, item.reason) || !text(item.recorderName)
      || item.quantityChange === 0 || !optCount(item.stockOnHandBefore) || !optCount(item.stockOnHandAfter)
      || !optCount(item.quantityHeldSnapshot) || !optText(item.note) || !optText(item.referenceVoucherCode)) invalid();
    if (global && (!text(item.productCode) || !text(item.productName))) invalid();
  }
  return item;
}

function checkHistory(data) {
  if (!data || !Array.isArray(data.items) || !(data.nextCursor === null || text(data.nextCursor))) invalid();
  checkStock(data.product);
  data.items.forEach(item => checkHistoryItem(item));
  return data;
}

// Transport only; available, status and counts are authoritative server values.
export function createStockListApi(options) {
  const request = createApiClient(options);
  return {
    async listStock({ tab = 'ALL', search = '', category = '', visible = '', sort = 'code_asc', page = 1, limit } = {}, { signal } = {}) {
      const params = new globalThis.URLSearchParams();
      if (tab && tab !== 'ALL') params.set('tab', tab);
      if (search) params.set('search', search);
      if (category) params.set('category', category);
      if (visible === 'true' || visible === 'false') params.set('visible', visible);
      if (sort && sort !== 'code_asc') params.set('sort', sort);
      if (page > 1) params.set('page', String(page));
      if (limit) params.set('limit', String(limit));
      const query = params.toString();
      const response = await request(`/admin/stock-levels${query ? `?${query}` : ''}`, { signal });
      const data = response.data;
      if (!data || !Array.isArray(data.items) || !Number.isSafeInteger(data.page) || data.page < 1
        || !Number.isSafeInteger(data.limit) || data.limit < 1 || !count(data.total)
        || !data.counts || !count(data.counts.ALL) || !count(data.counts.LOW_STOCK)
        || (data.counts.IN_STOCK !== undefined && !count(data.counts.IN_STOCK))
        || (data.counts.LOW_ONLY !== undefined && !count(data.counts.LOW_ONLY))
        || (data.counts.OUT_OF_STOCK !== undefined && !count(data.counts.OUT_OF_STOCK))
        || (data.lowStockThreshold !== undefined && !count(data.lowStockThreshold))) invalid();
      return {
        ...response,
        data: data.items.map(checkStock),
        meta: {
          ...response.meta,
          page: { page: data.page, limit: data.limit, total: data.total },
          counts: data.counts,
          lowStockThreshold: data.lowStockThreshold
        }
      };
    },
    async readHistory(productId, { limit, cursor, signal } = {}) {
      const params = new globalThis.URLSearchParams();
      if (limit) params.set('limit', String(limit));
      if (cursor) params.set('cursor', cursor);
      const query = params.toString();
      const response = await request(`/admin/stock-levels/${encodeURIComponent(productId)}/history${query ? `?${query}` : ''}`, { signal });
      return checkHistory(response.data);
    },
    async listHistory({ search = '', kind = 'ALL', from = '', to = '', page = 1, limit } = {}, { signal } = {}) {
      const params = new globalThis.URLSearchParams();
      if (search) params.set('search', search);
      if (kind && kind !== 'ALL') params.set('kind', kind);
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      if (page > 1) params.set('page', String(page));
      if (limit) params.set('limit', String(limit));
      const query = params.toString();
      const response = await request(`/admin/stock-levels/history${query ? `?${query}` : ''}`, { signal });
      const data = response.data;
      if (!data || !Array.isArray(data.items) || !Number.isSafeInteger(data.page) || data.page < 1
        || !Number.isSafeInteger(data.limit) || data.limit < 1 || !count(data.total)) invalid();
      return {
        ...response,
        data: data.items.map(item => checkHistoryItem(item, { global: true })),
        meta: { ...response.meta, page: { page: data.page, limit: data.limit, total: data.total } }
      };
    }
  };
}
