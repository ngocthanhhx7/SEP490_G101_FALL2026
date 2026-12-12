import { PAGE_QUERY_KEYS, parsePageQuery } from './pagination.validator.js';
import { AppError } from '../utils/app-error.js';
import { PRODUCT_RECEIVE_METHODS, PRODUCT_PAYMENT_BY_RECEIVE_METHOD, PRODUCT_ORDER_STATUSES } from '../constants/product-fields.js';
import { parseObjectId, parseProductSearch, requireOnlyKeys } from './product.validator.js';

const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{8,128}$/;

export function parseIdempotencyKey(value) {
  if (typeof value !== 'string' || !IDEMPOTENCY_KEY.test(value)) {
    throw new AppError(422, 'VALIDATION_FAILED', 'Idempotency key is required');
  }
  return value;
}

// Delivery needs an address (MSG101); pickup has none. Each receive method offers payOS in advance or one cash way (GBR-36).
export function parsePlaceOrder(body) {
  requireOnlyKeys(body, ['receiveMethod', 'paymentMethod', 'addressId'], ['receiveMethod', 'paymentMethod']);
  if (!PRODUCT_RECEIVE_METHODS.includes(body.receiveMethod)) {
    throw new AppError(422, 'VALIDATION_FAILED', 'receiveMethod is invalid');
  }
  if (!PRODUCT_PAYMENT_BY_RECEIVE_METHOD[body.receiveMethod].includes(body.paymentMethod)) {
    throw new AppError(422, 'VALIDATION_FAILED', 'paymentMethod does not match receiveMethod');
  }
  if (body.receiveMethod === 'PICKUP') {
    if (body.addressId !== undefined) throw new AppError(422, 'VALIDATION_FAILED', 'Pickup orders take no address');
    return { receiveMethod: 'PICKUP', paymentMethod: body.paymentMethod };
  }
  if (body.addressId === undefined || body.addressId === null || body.addressId === '') {
    throw new AppError(422, 'ADDRESS_REQUIRED', 'Please choose an address for the delivery.');
  }
  return {
    receiveMethod: 'DELIVERY',
    paymentMethod: body.paymentMethod,
    addressId: parseObjectId(body.addressId, 'addressId')
  };
}

export function parseOrderListQuery(query = {}) {
  if (Object.keys(query).some(key => !PAGE_QUERY_KEYS.includes(key))) throw new AppError(422, 'VALIDATION_FAILED', 'Query is invalid');
  return parsePageQuery(query);
}

export function parseCustomerOrderQuery({ search, date, status, ...paging } = {}) {
  if (status !== undefined && !PRODUCT_ORDER_STATUSES.includes(status)) {
    throw new AppError(422, 'VALIDATION_FAILED', 'status is invalid');
  }
  if (date !== undefined && (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(date)
    || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)) {
    throw new AppError(422, 'VALIDATION_FAILED', 'date is invalid');
  }
  return { ...parseOrderListQuery(paging), search: parseProductSearch(search), date, status };
}

export function parseCancelOrder(body) {
  if (body === undefined || body === null) return {};
  if (typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError(422, 'VALIDATION_FAILED', 'Body is invalid');
  }
  requireOnlyKeys(body, ['expectedVersion']);
  if (body.expectedVersion === undefined) return {};
  if (!Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 0) {
    throw new AppError(422, 'VALIDATION_FAILED', 'expectedVersion is invalid');
  }
  return { expectedVersion: body.expectedVersion };
}

export { parseObjectId };
