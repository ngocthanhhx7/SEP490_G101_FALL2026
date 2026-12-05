import {
  STOCK_ADJUSTMENT_NOTE_MAX,
  STOCK_ADJUSTMENT_QUANTITY_MAX,
  STOCK_ADJUSTMENT_REASON_LABELS,
  STOCK_ADJUSTMENT_REASONS_BY_TYPE,
  STOCK_ADJUSTMENT_REFERENCE_PATTERN,
  STOCK_ADJUSTMENT_TYPES
} from '../constants/stock-adjustment.js';

export function parseAdjustmentQuantity(raw) {
  if (typeof raw !== 'string' || !/^\d+$/u.test(raw.trim())) return { error: 'INVALID' };
  const value = Number(raw.trim());
  if (!Number.isSafeInteger(value) || value < 1) return { error: 'INVALID' };
  return value > STOCK_ADJUSTMENT_QUANTITY_MAX ? { error: 'TOO_LARGE' } : { value };
}

export function isReasonCompatibleWithType(type, reason) {
  return Boolean(type && reason && STOCK_ADJUSTMENT_REASONS_BY_TYPE[type]?.includes(reason));
}

export function isLegacyReasonMismatch(type, reason) {
  return Boolean(
    type
    && reason
    && Object.hasOwn(STOCK_ADJUSTMENT_REASONS_BY_TYPE, type)
    && !STOCK_ADJUSTMENT_REASONS_BY_TYPE[type].includes(reason)
  );
}

export function validateAdjustmentForm({ product, type, quantity, reason, note = '', referenceCode = '' }) {
  const errors = {};
  if (!product) errors.productId = 'REQUIRED';
  const validType = STOCK_ADJUSTMENT_TYPES.some(([key]) => key === type);
  if (!validType) errors.type = 'REQUIRED';
  if (!Object.hasOwn(STOCK_ADJUSTMENT_REASON_LABELS, reason)) errors.reason = 'REQUIRED';
  else if (validType && !isReasonCompatibleWithType(type, reason)) errors.reason = 'INCOMPATIBLE_WITH_TYPE';

  const parsed = parseAdjustmentQuantity(quantity);
  if (parsed.error) errors.quantity = parsed.error;
  else if (product && type === 'DECREASE' && parsed.value > product.available) errors.quantity = 'EXCEEDS_AVAILABLE';
  else if (product && type === 'INCREASE' && product.stockOnHand + parsed.value > Number.MAX_SAFE_INTEGER) {
    errors.quantity = 'TOO_LARGE';
  }

  if (typeof note === 'string' && note.trim().length > STOCK_ADJUSTMENT_NOTE_MAX) errors.note = 'TOO_LONG';
  if (typeof referenceCode === 'string' && referenceCode.trim().length > 0
    && !STOCK_ADJUSTMENT_REFERENCE_PATTERN.test(referenceCode.trim())) {
    errors.referenceCode = 'INVALID';
  }
  return errors;
}

// A display-only preview. The save command never sends this number to the API.
export function previewAdjustmentStock(product, type, raw) {
  const { value } = parseAdjustmentQuantity(raw);
  if (!product || value === undefined || !STOCK_ADJUSTMENT_TYPES.some(([key]) => key === type)
    || (type === 'DECREASE' && value > product.available)) return null;
  const result = product.stockOnHand + (type === 'INCREASE' ? value : -value);
  return Number.isSafeInteger(result) && result >= 0 ? result : null;
}

export function previewAdjustmentImpact(product, type, raw) {
  if (!product) return null;
  const stockOnHandBefore = product.stockOnHand;
  const quantityHeld = product.quantityHeld;
  const availableBefore = product.available;
  const validType = STOCK_ADJUSTMENT_TYPES.some(([key]) => key === type);
  const { value } = parseAdjustmentQuantity(raw);
  if (!validType || value === undefined) {
    return {
      delta: 0,
      stockOnHandBefore,
      stockOnHandAfter: stockOnHandBefore,
      quantityHeld,
      availableBefore,
      availableAfter: availableBefore,
      valid: false,
      exceedsAvailable: false,
      overflow: false
    };
  }
  const delta = type === 'INCREASE' ? value : -value;
  const stockOnHandAfter = stockOnHandBefore + delta;
  const availableAfter = availableBefore + delta;
  const exceedsAvailable = type === 'DECREASE' && value > availableBefore;
  const overflow = !Number.isSafeInteger(stockOnHandAfter) || stockOnHandAfter < 0;
  return {
    delta,
    stockOnHandBefore,
    stockOnHandAfter,
    quantityHeld,
    availableBefore,
    availableAfter,
    valid: !exceedsAvailable && !overflow,
    exceedsAvailable,
    overflow
  };
}
