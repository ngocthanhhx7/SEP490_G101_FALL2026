import { describe, expect, test } from '@jest/globals';
import {
  groomingPetRefundPrices, groomingStaffDisplayStatus
} from '../../src/services/grooming/grooming-staff-resolution.service.js';
import { groomingUnpaidAmountVnd } from '../../src/services/grooming/grooming-unpaid.service.js';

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

describe('R3 22.2.1 groomingStaffDisplayStatus and groomingUnpaidAmountVnd', () => {
  const handBackAt = new Date('2026-12-01T05:00:00.000Z');

  test('maps all 9 R3 Staff display statuses without extra model fields', () => {
    expect(groomingStaffDisplayStatus({ status: 'BOOKED', pets: [{ status: 'BOOKED' }] })).toBe('NOT_ARRIVED');
    expect(groomingStaffDisplayStatus({ status: 'CHECKED_IN', pets: [{ status: 'CHECKED_IN' }] })).toBe('CHECKED_IN');
    expect(groomingStaffDisplayStatus({
      status: 'CHECKED_IN', pets: [{ status: 'IN_PROGRESS' }, { status: 'READY' }]
    })).toBe('IN_PROGRESS');
    expect(groomingStaffDisplayStatus({
      status: 'CHECKED_IN', pets: [{ status: 'READY' }, { status: 'CANCELLED_NO_CHARGE' }]
    })).toBe('READY_FOR_HANDBACK');
    expect(groomingStaffDisplayStatus({
      status: 'HANDED_BACK_PAID', handedBackAt: handBackAt,
      pricing: { totalVnd: 320000 }, payment: { amountVnd: 320000 }
    })).toBe('HANDED_BACK_PAID');
    expect(groomingStaffDisplayStatus({
      status: 'HANDED_BACK_PAID', handedBackAt: handBackAt,
      pricing: { totalVnd: 320000 }, payment: { amountVnd: 100000 }
    })).toBe('NOT_PAID');
    expect(groomingStaffDisplayStatus({ status: 'CLOSED_NO_CHARGE', handedBackAt: handBackAt })).toBe('CLOSED_NO_CHARGE');
    expect(groomingStaffDisplayStatus({ status: 'NO_SHOW' })).toBe('NO_SHOW');
    expect(groomingStaffDisplayStatus({ status: 'CANCELLED' })).toBe('CANCELLED');
  });

  test('calculates integer remaining due VND including counter prepaid and consented surcharges', () => {
    expect(groomingUnpaidAmountVnd({
      status: 'HANDED_BACK_PAID', handedBackAt: handBackAt, pricing: { totalVnd: 450000 }
    })).toBe(450000);
    expect(groomingUnpaidAmountVnd({
      status: 'HANDED_BACK_PAID', handedBackAt: handBackAt, createdChannel: 'COUNTER',
      pricing: { totalVnd: 450000 }, prepaid: { amountVnd: 450000 },
      pets: [{ surchargeVnd: 50000, surchargeConsent: true }, { surchargeVnd: 30000, surchargeConsent: false }]
    })).toBe(50000);
    expect(groomingUnpaidAmountVnd({
      status: 'HANDED_BACK_PAID', handedBackAt: handBackAt,
      pricing: { totalVnd: 450000 }, payment: { amountVnd: 450000 }
    })).toBe(0);
    expect(groomingUnpaidAmountVnd({
      status: 'NO_SHOW', handedBackAt: handBackAt, pricing: { totalVnd: 450000 }
    })).toBe(0);
  });
});
