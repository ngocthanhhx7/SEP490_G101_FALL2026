import {
  isLegacyReasonMismatch,
  isReasonCompatibleWithType,
  parseAdjustmentQuantity,
  previewAdjustmentImpact,
  previewAdjustmentStock,
  validateAdjustmentForm
} from '../../src/utils/stock-adjustment-validation.js';

const product = { stockOnHand: 9, quantityHeld: 1, available: 8 };

test('AC-33 enforces direction-reason compatibility, optional reference/note and quantity bounds', () => {
  expect(validateAdjustmentForm({ product: null, type: '', quantity: '', reason: '' })).toEqual({
    productId: 'REQUIRED',
    type: 'REQUIRED',
    reason: 'REQUIRED',
    quantity: 'INVALID'
  });
  expect(validateAdjustmentForm({ product, type: 'DECREASE', quantity: '2', reason: '' }).reason).toBe('REQUIRED');
  expect(validateAdjustmentForm({ product, type: 'DECREASE', quantity: '9', reason: 'DAMAGED' }).quantity).toBe('EXCEEDS_AVAILABLE');
  expect(validateAdjustmentForm({ product, type: 'INCREASE', quantity: '9', reason: 'DAMAGED' }).reason).toBe('INCOMPATIBLE_WITH_TYPE');
  expect(validateAdjustmentForm({ product, type: 'INCREASE', quantity: '9', reason: 'RECEIPT_CORRECTION' })).toEqual({});
  expect(validateAdjustmentForm({
    product,
    type: 'DECREASE',
    quantity: '2',
    reason: 'ADJUSTMENT_CORRECTION',
    referenceCode: 'DC-0001',
    note: 'Kiểm kê cuối ngày'
  })).toEqual({});
  expect(validateAdjustmentForm({
    product,
    type: 'DECREASE',
    quantity: '2',
    reason: 'DAMAGED',
    referenceCode: 'BAD'
  }).referenceCode).toBe('INVALID');

  for (const raw of ['', '0', '-1', '1.1', '1e2', 'letters']) expect(parseAdjustmentQuantity(raw)).toEqual({ error: 'INVALID' });
  expect(parseAdjustmentQuantity('100001')).toEqual({ error: 'TOO_LARGE' });
  expect(parseAdjustmentQuantity('100000')).toEqual({ value: 100000 });

  expect(isReasonCompatibleWithType('INCREASE', 'DAMAGED')).toBe(false);
  expect(isReasonCompatibleWithType('INCREASE', 'ADJUSTMENT_CORRECTION')).toBe(true);
  expect(isLegacyReasonMismatch('INCREASE', 'DAMAGED')).toBe(true);
  expect(isLegacyReasonMismatch('DECREASE', 'DAMAGED')).toBe(false);
});

test('previews only valid stock quantities and computes full before/delta/after impact', () => {
  expect(previewAdjustmentStock(product, 'DECREASE', '2')).toBe(7);
  expect(previewAdjustmentStock(product, 'INCREASE', '2')).toBe(11);
  for (const [p, t, q] of [
    [null, 'DECREASE', '2'],
    [product, 'DECREASE', ''],
    [product, 'DECREASE', '9'],
    [product, 'OTHER', '2'],
    [{ ...product, stockOnHand: Number.MAX_SAFE_INTEGER }, 'INCREASE', '1']
  ]) {
    expect(previewAdjustmentStock(p, t, q)).toBeNull();
  }

  expect(previewAdjustmentImpact(product, 'DECREASE', '2')).toEqual({
    delta: -2,
    stockOnHandBefore: 9,
    stockOnHandAfter: 7,
    quantityHeld: 1,
    availableBefore: 8,
    availableAfter: 6,
    valid: true,
    exceedsAvailable: false,
    overflow: false
  });
  expect(previewAdjustmentImpact(product, 'DECREASE', '9')).toMatchObject({
    delta: -9,
    stockOnHandBefore: 9,
    stockOnHandAfter: 0,
    availableBefore: 8,
    availableAfter: -1,
    valid: false,
    exceedsAvailable: true
  });
});
