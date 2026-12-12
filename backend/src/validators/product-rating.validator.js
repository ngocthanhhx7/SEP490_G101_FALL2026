import { AppError } from '../utils/app-error.js';
import {
  PRODUCT_RATING_FILTER_STATUSES,
  PRODUCT_RATING_LIMITS
} from '../constants/product-rating-fields.js';
import { PAGE_QUERY_KEYS, parsePageQuery } from './pagination.validator.js';
import { parseObjectId } from './product.validator.js';

const CONTROL_CHARS_SINGLE = /[\u0000-\u001f\u007f]/u;
const CONTROL_CHARS_MULTILINE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;

function isValidLocalDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00+07:00`);
  return Number.isFinite(parsed.getTime())
    && new Date(parsed.getTime() + 7 * 3_600_000).toISOString().slice(0, 10) === value;
}

const invalid = (message, details) => new AppError(422, 'VALIDATION_FAILED', message, details);

function requireObject(input, allowedKeys) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some((key) => !allowedKeys.includes(key))) {
    throw invalid('Request body is invalid');
  }
}

export function parseSubmitProductRating(body) {
  requireObject(body, ['productId', 'rating', 'comment']);
  const productId = parseObjectId(body.productId, 'productId');

  if (body.rating === undefined || body.rating === null || body.rating === '') {
    throw invalid('rating is required', {
      fields: { rating: 'REQUIRED' },
      fieldErrors: { rating: 'Vui lòng nhập thông tin này.' },
      messageCode: 'MSG01'
    });
  }
  if (!Number.isSafeInteger(body.rating)
    || body.rating < PRODUCT_RATING_LIMITS.minStars
    || body.rating > PRODUCT_RATING_LIMITS.maxStars) {
    throw invalid('rating must be an integer between 1 and 5', {
      fields: { rating: 'INVALID' }
    });
  }

  let comment = '';
  if (body.comment !== undefined && body.comment !== null) {
    if (typeof body.comment !== 'string') {
      throw invalid('comment is invalid', { fields: { comment: 'INVALID' } });
    }
    const normalized = body.comment.normalize('NFC').replace(/\r\n?/gu, '\n').trim();
    if (CONTROL_CHARS_MULTILINE.test(normalized)) {
      throw invalid('comment is invalid', { fields: { comment: 'INVALID' } });
    }
    if (normalized.length > PRODUCT_RATING_LIMITS.commentMax) {
      throw invalid(`comment must be at most ${PRODUCT_RATING_LIMITS.commentMax} characters`, {
        fields: { comment: 'TOO_LONG' }
      });
    }
    comment = normalized;
  }

  return { productId, rating: body.rating, comment };
}

export function parsePublicRatingListQuery(query = {}) {
  if (Object.keys(query).some((key) => !PAGE_QUERY_KEYS.includes(key))) {
    throw invalid('Query is invalid');
  }
  return parsePageQuery(query, {
    defaultLimit: PRODUCT_RATING_LIMITS.publicPageSize,
    maxLimit: PRODUCT_RATING_LIMITS.maxPageSize
  });
}

export function parseAdminRatingListQuery(query = {}) {
  const allowed = ['product', 'rating', 'status', 'from', 'to', ...PAGE_QUERY_KEYS];
  if (Object.keys(query).some((key) => !allowed.includes(key))) {
    throw invalid('Query is invalid');
  }
  const out = parsePageQuery(query, {
    defaultLimit: PRODUCT_RATING_LIMITS.adminPageSize,
    maxLimit: PRODUCT_RATING_LIMITS.maxPageSize
  });

  if (query.product !== undefined) {
    if (typeof query.product !== 'string') throw invalid('product is invalid');
    const product = query.product.normalize('NFC').replace(/\s+/gu, ' ').trim();
    if (product.length > PRODUCT_RATING_LIMITS.productSearchMax || CONTROL_CHARS_SINGLE.test(product)) {
      throw invalid('product is invalid');
    }
    if (product) out.product = product;
  }

  if (query.rating !== undefined && query.rating !== '') {
    if (typeof query.rating !== 'string' || !/^[1-5]$/u.test(query.rating)) {
      throw invalid('rating is invalid');
    }
    out.rating = Number(query.rating);
  }

  if (query.status !== undefined && query.status !== '') {
    if (typeof query.status !== 'string' || !PRODUCT_RATING_FILTER_STATUSES.includes(query.status)) {
      throw invalid('status is invalid');
    }
    out.status = query.status;
  } else {
    out.status = 'ALL';
  }

  if (query.from !== undefined && query.from !== '') {
    if (!isValidLocalDate(query.from)) throw invalid('from date is invalid');
    out.from = query.from;
  }
  if (query.to !== undefined && query.to !== '') {
    if (!isValidLocalDate(query.to)) throw invalid('to date is invalid');
    out.to = query.to;
  }
  if (out.from && out.to && out.from > out.to) {
    throw invalid('from date cannot exceed to date');
  }

  return out;
}

export function parseHideProductRating(body) {
  requireObject(body, ['reason']);
  if (body.reason === undefined || body.reason === null) {
    throw invalid('reason is required', {
      fields: { reason: 'REQUIRED' },
      fieldErrors: { reason: 'Vui lòng nhập thông tin này.' },
      messageCode: 'MSG01'
    });
  }
  if (typeof body.reason !== 'string') {
    throw invalid('reason is invalid', { fields: { reason: 'INVALID' } });
  }
  const reason = body.reason.normalize('NFC').replace(/\r\n?/gu, '\n').trim();
  if (!reason) {
    throw invalid('reason is required', {
      fields: { reason: 'REQUIRED' },
      fieldErrors: { reason: 'Vui lòng nhập thông tin này.' },
      messageCode: 'MSG01'
    });
  }
  if (CONTROL_CHARS_MULTILINE.test(reason)) {
    throw invalid('reason is invalid', { fields: { reason: 'INVALID' } });
  }
  if (reason.length > PRODUCT_RATING_LIMITS.hideReasonMax) {
    throw invalid(`reason must be at most ${PRODUCT_RATING_LIMITS.hideReasonMax} characters`, {
      fields: { reason: 'TOO_LONG' }
    });
  }
  return { reason };
}

export function parseShowProductRating(body) {
  if (body === undefined || body === null) return {};
  if (typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length > 0) {
    throw invalid('Request body is invalid');
  }
  return {};
}
