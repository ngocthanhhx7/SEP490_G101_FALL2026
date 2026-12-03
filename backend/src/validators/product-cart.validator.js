import { parseObjectId, parseQuantity, requireOnlyKeys } from './product.validator.js';
import { PRODUCT_LIMITS } from '../constants/product-fields.js';
import { AppError } from '../utils/app-error.js';

export function parseAddCartLine(body) {
  requireOnlyKeys(body, ['productId', 'quantity'], ['productId', 'quantity']);
  return { productId: parseObjectId(body.productId, 'productId'), quantity: parseQuantity(body.quantity) };
}

export function parseSetCartLine(productId, body) {
  requireOnlyKeys(body, ['quantity'], ['quantity']);
  return { productId: parseObjectId(productId, 'productId'), quantity: parseQuantity(body.quantity) };
}

export function parseRemoveCartLine(productId) {
  return { productId: parseObjectId(productId, 'productId') };
}

export function parseRemoveCartLines(body) {
  requireOnlyKeys(body, ['productIds'], ['productIds']);
  if (!Array.isArray(body.productIds) || body.productIds.length < 1 || body.productIds.length > PRODUCT_LIMITS.maxCartLines) {
    throw new AppError(422, 'VALIDATION_FAILED', 'productIds is invalid');
  }
  const productIds = body.productIds.map(id => parseObjectId(id, 'productId').toLowerCase());
  if (new Set(productIds).size !== productIds.length) throw new AppError(422, 'VALIDATION_FAILED', 'Duplicate product IDs');
  return { productIds };
}
