import { AppError } from '../utils/app-error.js';
import {
  STOCK_ADJUSTMENT_TYPES,
  STOCK_ADJUSTMENT_REASONS,
  STOCK_ADJUSTMENT_REASONS_BY_TYPE,
  STOCK_ADJUSTMENT_LIMITS
} from '../constants/stock-adjustment-fields.js';
import { PRODUCT_LIMITS } from '../constants/product-fields.js';
import { parsePageQuery, PAGE_QUERY_KEYS } from './pagination.validator.js';
import { requireOnlyKeys } from './product.validator.js';

const REFERENCE_CODE_PATTERN = /^(PN|DC)-\d{4,12}$/u;
const invalid = (fields) => new AppError(422, 'VALIDATION_FAILED', 'Some fields are invalid', { fields });

export function parseStockAdjustment(body) {
  requireOnlyKeys(body, ['productId', 'type', 'quantity', 'reason', 'note', 'referenceCode', 'expectedVersion']);
  const fields = {};
  if (typeof body.productId !== 'string' || !/^[a-f\d]{24}$/iu.test(body.productId)) fields.productId = 'INVALID';
  const validType = STOCK_ADJUSTMENT_TYPES.includes(body.type);
  const validReason = STOCK_ADJUSTMENT_REASONS.includes(body.reason);
  if (!validType) fields.type = 'REQUIRED';
  if (!validReason) fields.reason = 'REQUIRED';
  else if (validType && !STOCK_ADJUSTMENT_REASONS_BY_TYPE[body.type].includes(body.reason)) {
    fields.reason = 'INCOMPATIBLE_WITH_TYPE';
  }
  if (!Number.isSafeInteger(body.quantity) || body.quantity < 1) fields.quantity = 'INVALID';
  else if (body.quantity > STOCK_ADJUSTMENT_LIMITS.quantityMax) fields.quantity = 'TOO_LARGE';

  let note = '';
  if (body.note !== undefined) {
    if (typeof body.note !== 'string') fields.note = 'INVALID';
    else {
      note = body.note.normalize('NFC').replace(/\r\n?/gu, '\n').replace(/[^\S\n]+/gu, ' ').trim();
      if (/[\u0000-\u0009\u000b-\u001f\u007f]/u.test(note)) fields.note = 'INVALID';
      else if (note.length > STOCK_ADJUSTMENT_LIMITS.noteMax) fields.note = 'TOO_LONG';
    }
  }

  let referenceCode = '';
  if (body.referenceCode !== undefined) {
    if (typeof body.referenceCode !== 'string') fields.referenceCode = 'INVALID';
    else {
      referenceCode = body.referenceCode.trim().toUpperCase();
      if (referenceCode.length > 0 && (referenceCode.length > STOCK_ADJUSTMENT_LIMITS.referenceCodeMax || !REFERENCE_CODE_PATTERN.test(referenceCode))) {
        fields.referenceCode = 'INVALID';
      }
    }
  }

  let expectedVersion;
  if (body.expectedVersion !== undefined) {
    if (!Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 0) fields.expectedVersion = 'INVALID';
    else expectedVersion = body.expectedVersion;
  }

  if (Object.keys(fields).length) throw invalid(fields);
  return {
    productId: body.productId.toLowerCase(),
    type: body.type,
    quantity: body.quantity,
    reason: body.reason,
    note,
    referenceCode,
    ...(expectedVersion === undefined ? {} : { expectedVersion })
  };
}
export function parseAdjustmentQuery(query = {}) {
  if (Object.keys(query).some(key => !PAGE_QUERY_KEYS.includes(key))) throw invalid({ query: 'INVALID' });
  return parsePageQuery(query);
}
export function parseAdjustmentProductQuery(query = {}) {
  if (Object.keys(query).some(key => ![...PAGE_QUERY_KEYS, 'search'].includes(key))) throw invalid({ query: 'INVALID' });
  const result = parsePageQuery(query);
  if (query.search !== undefined) {
    if (typeof query.search !== 'string') throw invalid({ search: 'INVALID' });
    const search = query.search.normalize('NFC').replace(/\s+/gu, ' ').trim();
    if (search.length > PRODUCT_LIMITS.maxSearchLength || /[\u0000-\u001f\u007f]/u.test(search)) throw invalid({ search: 'INVALID' });
    if (search) result.search = search;
  }
  return result;
}
