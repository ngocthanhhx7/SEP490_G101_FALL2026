import { AppError } from '../../utils/app-error.js';
import { PRODUCT_PERMISSIONS } from '../../constants/product-permissions.js';

// Error codes map to R3 messages; the frontend renders the Vietnamese wording.
export const productSalesErrors = Object.freeze({
  notFound: () => new AppError(404, 'RESOURCE_NOT_FOUND', 'Resource not found'),
  unauthenticated: () => new AppError(401, 'UNAUTHENTICATED', 'Authentication required'),
  forbidden: () => new AppError(403, 'FORBIDDEN', 'Action is not permitted'),
  invalidRequest: (message) => new AppError(422, 'VALIDATION_FAILED', message),
  // R3 has no message for this: someone else saved the product first.
  versionConflict: (subject = 'product') => new AppError(409, 'VERSION_CONFLICT', `This ${subject} was changed by someone else. Reload it and try again.`),
  // MSG116
  supplierNameTaken: () => new AppError(409, 'SUPPLIER_NAME_TAKEN', 'A supplier with this name already exists.'),
  // R3 has no message for these: stopping a supplier that already stopped, or a product that is not in the catalog.
  supplierStateConflict: (status) => new AppError(409, 'SUPPLIER_STATE_CONFLICT', 'This supplier cannot be changed in its current state.', { status }),
  productNotFound: (productIds) => new AppError(422, 'PRODUCT_NOT_FOUND', 'Some products are not in the catalog.', { productIds }),
  // R3 has no message for these: a goods receipt for a supplier that is gone or stopped, or a code clash.
  supplierNotFound: () => new AppError(422, 'SUPPLIER_NOT_FOUND', 'This supplier does not exist.'),
  supplierNotActive: () => new AppError(409, 'SUPPLIER_NOT_ACTIVE', 'This supplier no longer works with the shop, so it cannot be chosen.'),
  receiptCodeConflict: () => new AppError(409, 'RECEIPT_CODE_CONFLICT', 'The receipt code was taken at the same moment. Nothing was saved; please save again.'),
  productCodesExhausted: () => new AppError(409, 'PRODUCT_CODES_EXHAUSTED', 'No product code is left.'),
  // MSG98
  outOfStock: (productId) => new AppError(409, 'PRODUCT_OUT_OF_STOCK', 'This product is out of stock.', { productId }),
  // MSG58
  exceedsAvailable: (productId, available) => new AppError(409, 'PRODUCT_QUANTITY_EXCEEDS_AVAILABLE',
    `Only ${available} left. Please lower the quantity.`, { productId, available }),
  unavailable: (productId) => new AppError(409, 'PRODUCT_UNAVAILABLE', 'This product is no longer available.', { productId }),
  // MSG60
  prepayRequired: () => new AppError(409, 'PRODUCT_ORDER_PREPAY_REQUIRED', 'For this order you can only pay in advance.'),
  // MSG100
  cartEmpty: () => new AppError(409, 'CART_EMPTY', 'Your cart is empty. Please choose a product first.'),
  amountOutOfRange: () => new AppError(422, 'PRODUCT_ORDER_AMOUNT_OUT_OF_RANGE', 'The order amount is too large. Lower the quantity.'),
  cartFull: () => new AppError(409, 'CART_FULL', 'The cart has too many different products.'),
  cartLineNotFound: () => new AppError(404, 'CART_LINE_NOT_FOUND', 'The product is not in your cart.'),
  // MSG18
  outsideServiceArea: () => new AppError(422, 'ADDRESS_OUT_OF_SERVICE_AREA', 'Sorry, we do not serve this address yet.'),
  addressNotFound: () => new AppError(404, 'ADDRESS_NOT_FOUND', 'Address not found'),
  // MSG103
  trackingCodeRequired: () => new AppError(422, 'TRACKING_CODE_REQUIRED', 'Please enter the tracking code.'),
  // MSG105
  orderNotPaid: () => new AppError(409, 'ORDER_NOT_PAID', 'This order is not paid in full yet. Please take the payment first.'),
  // MSG156
  orderNotCancellable: (status) => new AppError(409, 'ORDER_NOT_CANCELLABLE', 'This order can no longer be cancelled.', { status }),
  orderStateConflict: (status) => new AppError(409, 'ORDER_STATE_CONFLICT', 'This order cannot be changed in its current state.', { status }),
  orderStockMismatch: (orderId) => new AppError(409, 'ORDER_STOCK_MISMATCH', 'The stock of this order does not match; nothing was changed.', { orderId }),
  idempotencyConflict: () => new AppError(409, 'IDEMPOTENCY_CONFLICT', 'The key was already used for a different order.'),
  receiptIdempotencyConflict: () => new AppError(409, 'IDEMPOTENCY_CONFLICT', 'The key was already used for a different goods receipt.'),
  // MSG104
  resellableQuantityInvalid: (productId) => new AppError(422, 'RESELLABLE_QUANTITY_INVALID',
    'This cannot be more than the quantity returned.', { productId }),
  // Product Rating (R3 GBR-54, UC-97, UC-98, MSG185)
  ratingCounterOrderNotAllowed: () => new AppError(409, 'PRODUCT_RATING_COUNTER_ORDER', 'Counter orders cannot be rated.'),
  ratingOrderNotEligible: (status) => new AppError(409, 'PRODUCT_RATING_ORDER_NOT_ELIGIBLE',
    'Only delivered or picked-up online orders can be rated.', { status }),
  ratingWindowExpired: () => new AppError(409, 'PRODUCT_RATING_WINDOW_EXPIRED',
    'This product can no longer be rated because the rating window has passed.', { messageCode: 'MSG185' }),
  ratingAlreadySubmitted: () => new AppError(409, 'PRODUCT_RATING_ALREADY_SUBMITTED',
    'This product in this order has already been rated.', { messageCode: 'MSG185' }),
  ratingStateConflict: (status) => new AppError(409, 'PRODUCT_RATING_STATE_CONFLICT',
    'This rating cannot be changed in its current state.', { status })
});

const OBJECT_ID = /^[a-f\d]{24}$/i;

export function requireCustomer(actor) {
  if (actor?.state !== 'ACTIVE' || !Array.isArray(actor.roles)
    || typeof actor.userId !== 'string' || !OBJECT_ID.test(actor.userId)) {
    throw productSalesErrors.unauthenticated();
  }
  if (!actor.roles.includes('CUSTOMER')) throw productSalesErrors.forbidden();
  return actor.userId;
}

function requirePermission(actor, allowedRoles) {
  if (actor?.state !== 'ACTIVE' || !Array.isArray(actor.roles)
    || typeof actor.userId !== 'string' || !OBJECT_ID.test(actor.userId)) {
    throw productSalesErrors.unauthenticated();
  }
  if (!actor.roles.some((role) => allowedRoles.includes(role))) throw productSalesErrors.forbidden();
  return actor.userId;
}

export const requireOrderHandler = (actor) => requirePermission(actor, PRODUCT_PERMISSIONS.HANDLE_ORDERS);
export const requireOnlineOrderCanceller = (actor) => requirePermission(actor, PRODUCT_PERMISSIONS.CANCEL_ONLINE_ORDERS);
export const requireProductManager = (actor) => requirePermission(actor, PRODUCT_PERMISSIONS.MANAGE_PRODUCTS);
export const requireSupplierManager = (actor) => requirePermission(actor, PRODUCT_PERMISSIONS.MANAGE_SUPPLIERS);
export const requireCounterSeller = (actor) => requirePermission(actor, PRODUCT_PERMISSIONS.SELL_AT_COUNTER);
export const requireReceiptRecorder = (actor) => requirePermission(actor, PRODUCT_PERMISSIONS.RECORD_GOODS_RECEIPTS);
export const requireRatingModerator = (actor) => requirePermission(actor, PRODUCT_PERMISSIONS.MODERATE_PRODUCT_RATINGS);
export const requireRatingViewer = (actor) => requirePermission(actor, PRODUCT_PERMISSIONS.VIEW_PRODUCT_RATINGS);
