import { AppError } from '../utils/app-error.js';
import {
  PRODUCT_CATEGORIES,
  PRODUCT_PET_TYPES,
  PRODUCT_LIMITS,
  PRODUCT_MANAGEMENT_LIMITS
} from '../constants/product-fields.js';
import { parsePageQuery } from './pagination.validator.js';

const OBJECT_ID = /^[a-f\d]{24}$/i;
export const PRODUCT_SORT_OPTIONS = Object.freeze(['default', 'price_asc', 'price_desc', 'rating_desc', 'newest']);

const invalid = (message) => new AppError(422, 'VALIDATION_FAILED', message);

export function parseObjectId(value, field = 'id') {
  if (typeof value !== 'string' || !OBJECT_ID.test(value)) throw invalid(`${field} is invalid`);
  return value;
}

export function parseQuantity(value, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw invalid('quantity is invalid');
  }
  return value;
}

export function requireOnlyKeys(input, allowed, required = []) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some((key) => !allowed.includes(key))
    || required.some((key) => !Object.hasOwn(input, key))) {
    throw invalid('Request body is invalid');
  }
}

function parseNonNegativePrice(value, field) {
  if (typeof value !== 'string' || !/^\d{1,9}$/u.test(value)) throw invalid(`${field} is invalid`);
  const amount = Number(value);
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > PRODUCT_MANAGEMENT_LIMITS.priceMax) {
    throw invalid(`${field} is invalid`);
  }
  return amount;
}

export function parseProductSearch(value) {
  if (value === undefined) return '';
  if (typeof value !== 'string') throw invalid('search is invalid');
  const search = value.normalize('NFC').replace(/\s+/gu, ' ').trim();
  if (search.length > PRODUCT_LIMITS.maxSearchLength || /[\u0000-\u001f\u007f]/u.test(search)) {
    throw invalid('search is invalid');
  }
  return search;
}

// Query strings arrive as strings; anything else (arrays, objects) is rejected.
export function parseProductQuery(query = {}) {
  const allowed = ['search', 'category', 'petType', 'minPrice', 'maxPrice', 'inStock', 'minRating', 'sort', 'limit', 'page'];
  if (Object.keys(query).some((key) => !allowed.includes(key))) throw invalid('Query is invalid');
  const out = parsePageQuery(query);
  const search = parseProductSearch(query.search);
  if (search) out.search = search;
  if (query.category !== undefined) {
    if (!PRODUCT_CATEGORIES.includes(query.category)) throw invalid('category is invalid');
    out.category = query.category;
  }
  if (query.petType !== undefined) {
    if (!PRODUCT_PET_TYPES.includes(query.petType)) throw invalid('petType is invalid');
    out.petType = query.petType;
  }
  if (query.minPrice !== undefined) {
    out.minPrice = parseNonNegativePrice(query.minPrice, 'minPrice');
  }
  if (query.maxPrice !== undefined) {
    out.maxPrice = parseNonNegativePrice(query.maxPrice, 'maxPrice');
  }
  if (out.minPrice !== undefined && out.maxPrice !== undefined && out.minPrice > out.maxPrice) {
    throw invalid('price range is invalid');
  }
  if (query.inStock !== undefined) {
    if (query.inStock !== 'true' && query.inStock !== 'false') throw invalid('inStock is invalid');
    out.inStock = query.inStock === 'true';
  }
  if (query.minRating !== undefined) {
    if (typeof query.minRating !== 'string' || !/^[1-5]$/u.test(query.minRating)) throw invalid('minRating is invalid');
    out.minRating = Number(query.minRating);
  }
  if (query.sort !== undefined) {
    if (!PRODUCT_SORT_OPTIONS.includes(query.sort)) throw invalid('sort is invalid');
    out.sort = query.sort;
  }
  if (query.limit !== undefined) {
    const limit = Number(query.limit);
    if (!/^\d{1,3}$/.test(String(query.limit)) || limit < 1 || limit > PRODUCT_LIMITS.maxPageSize) {
      throw invalid('limit is invalid');
    }
    out.limit = limit;
  }
  return out;
}
