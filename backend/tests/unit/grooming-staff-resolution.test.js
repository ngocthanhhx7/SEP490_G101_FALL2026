import { describe, expect, test } from '@jest/globals';
import { groomingPetRefundPrices } from '../../src/services/grooming/grooming-staff-resolution.service.js';

describe('BA UC-79 / GBR-51/53 grooming accounting allocation', () => {
  test('allocates tier discount in integer VND and keeps pickup fee separate', () => {
    const doc = { pets: [{ finalPriceVnd: 100 }, { finalPriceVnd: 200 }],
      pricing: { tierDiscountVnd: 1, pickupFeeVnd: 30, totalVnd: 329 } };
    const result = groomingPetRefundPrices(doc);
    expect(result).toEqual({ prices: [100, 199], pickupFee: 30 });
    expect(result.prices.reduce((sum, value) => sum + value, 0) + result.pickupFee)
      .toBe(doc.pricing.totalVnd);
  });

  test('handles a zero-discount booking and refuses an unbalanced money snapshot', () => {
    const doc = { pets: [{ finalPriceVnd: 120000 }, { finalPriceVnd: 80000 }],
      pricing: { tierDiscountVnd: 0, totalVnd: 200000 } };
    expect(groomingPetRefundPrices(doc)).toEqual({ prices: [120000, 80000], pickupFee: 0 });
    expect(() => groomingPetRefundPrices({ ...doc,
      pricing: { ...doc.pricing, totalVnd: 199999 } })).toThrow(
      expect.objectContaining({ code: 'GROOMING_PRICE_REVIEW_REQUIRED' }));
  });
});
