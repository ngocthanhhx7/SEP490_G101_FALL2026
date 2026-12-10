import { describe, expect, test } from '@jest/globals';
import {
  groomingPetRefundPrices, groomingStaffDisplayStatus
} from '../../src/services/grooming/grooming-staff-resolution.service.js';
import { calculateGroomingPayable } from '../../src/services/grooming/grooming-payable.service.js';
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

  test('calculateGroomingPayable and groomingUnpaidAmountVnd follow R3 formula (shop-only paidVnd, tip is not debt, counter prepayments, stopped/cancelled exclusions)', () => {
    // Online booking: Pet A READY (110k + 20k surcharge), Pet B STOPPED (200k + 30k surcharge), GOLD 5%, pickup 30k, tip 10k.
    // grossTotalVnd = 110k - 5.5k + 30k + 20k = 154.5k (tip is NOT part of grossTotalVnd or debt!).
    const online = {
      status: 'CHECKED_IN',
      handedBackAt: handBackAt,
      tier: { code: 'GOLD', discountBps: 500 },
      pricing: { subtotalVnd: 310000, tierDiscountVnd: 15500, pickupFeeVnd: 30000, totalVnd: 324500 },
      pets: [
        { status: 'READY', finalPriceVnd: 110000, surchargeVnd: 20000, surchargeConsent: true },
        { status: 'STOPPED', finalPriceVnd: 200000, surchargeVnd: 30000, surchargeConsent: true }
      ]
    };
    expect(calculateGroomingPayable(online, { tipVnd: 10000 })).toEqual({
      valid: true,
      readyPetCount: 1,
      serviceSubtotalVnd: 110000,
      surchargeVnd: 20000,
      tierDiscountVnd: 5500,
      pickupFeeVnd: 30000,
      tipVnd: 10000,
      grossTotalVnd: 154500,
      prepaidAppliedVnd: 0,
      paidVnd: 0,
      remainingDueVnd: 154500
    });
    // Online unpaid due includes agreed surcharge of READY pet, excludes STOPPED pet and tip!
    expect(groomingUnpaidAmountVnd(online)).toBe(154500);
    // Partial shop payment leaves exact remaining balance; tip never creates debt.
    expect(groomingUnpaidAmountVnd({
      ...online,
      shopPayments: [{ paymentId: 'p1', method: 'CASH', amountVnd: 100000 }],
      tips: [{ tipId: 't1', amountVnd: 25000 }]
    })).toBe(54500);
    expect(groomingUnpaidAmountVnd({
      ...online,
      shopPayments: [
        { paymentId: 'p1', method: 'CASH', amountVnd: 100000 },
        { paymentId: 'p2', method: 'VIETQR', amountVnd: 54500 }
      ],
      tips: [{ tipId: 't1', amountVnd: 25000 }]
    })).toBe(0);

    // Counter prepaid: 2 pets prepaid (200k + 30k pickup = 230k). Pet A READY (+40k surcharge), Pet B CANCELLED_NO_CHARGE (refunded outside PWC).
    // paidVnd is ONLY shop-collected money (0 before collecting surcharge), prepaidAppliedVnd = 130k, remainingDueVnd = 170k - 130k - 0 = 40k.
    const counter = {
      status: 'CHECKED_IN',
      handedBackAt: handBackAt,
      createdChannel: 'COUNTER',
      tier: { code: null, discountBps: 0 },
      pricing: { subtotalVnd: 200000, tierDiscountVnd: 0, pickupFeeVnd: 30000, totalVnd: 230000 },
      prepaid: { amountVnd: 230000 },
      payment: { amountVnd: 230000 },
      pets: [
        { status: 'READY', finalPriceVnd: 100000, surchargeVnd: 40000, surchargeConsent: true },
        { status: 'CANCELLED_NO_CHARGE', finalPriceVnd: 100000 }
      ]
    };
    expect(calculateGroomingPayable(counter, { tipVnd: 15000 })).toMatchObject({
      valid: true,
      readyPetCount: 1,
      serviceSubtotalVnd: 100000,
      surchargeVnd: 40000,
      pickupFeeVnd: 30000,
      tipVnd: 15000,
      grossTotalVnd: 170000,
      prepaidAppliedVnd: 130000,
      paidVnd: 0,
      remainingDueVnd: 40000
    });
    // Unpaid due for counter prepaid is strictly the agreed surcharge (40,000 VND), never tip.
    expect(groomingUnpaidAmountVnd(counter)).toBe(40000);
    expect(calculateGroomingPayable({
      ...counter,
      shopPayments: [{ paymentId: 'p-surcharge', method: 'CASH', amountVnd: 40000 }],
      tips: [{ tipId: 't-sitter', amountVnd: 15000 }]
    })).toMatchObject({
      valid: true,
      grossTotalVnd: 170000,
      prepaidAppliedVnd: 130000,
      paidVnd: 40000,
      tipVnd: 15000,
      remainingDueVnd: 0
    });

    // No READY pets (all STOPPED / CANCELLED_NO_CHARGE) -> 0 payable.
    const noReady = {
      status: 'CHECKED_IN',
      handedBackAt: handBackAt,
      pricing: { subtotalVnd: 110000, tierDiscountVnd: 0, pickupFeeVnd: 30000, totalVnd: 140000 },
      pets: [{ status: 'STOPPED', finalPriceVnd: 110000, surchargeVnd: 20000, surchargeConsent: true }]
    };
    expect(calculateGroomingPayable(noReady)).toMatchObject({ valid: true, readyPetCount: 0, remainingDueVnd: 0 });
    expect(groomingUnpaidAmountVnd(noReady)).toBe(0);

    // pet.finalPriceVnd is pre-discount; tier.discountBps applies once on READY service subtotal,
    // and is suppressed when tier.discountBlockedReason is present (GBR-42 / GBR-11).
    const blockedTier = {
      status: 'CHECKED_IN',
      handedBackAt: handBackAt,
      tier: { code: 'GOLD', discountBps: 1000, discountBlockedReason: 'OVERDUE' },
      pricing: { subtotalVnd: 200000, tierDiscountVnd: 0, pickupFeeVnd: 0, totalVnd: 200000 },
      pets: [{ status: 'READY', finalPriceVnd: 200000, surchargeVnd: 30000, surchargeConsent: true }]
    };
    expect(calculateGroomingPayable(blockedTier)).toMatchObject({
      valid: true,
      serviceSubtotalVnd: 200000,
      tierDiscountVnd: 0,
      surchargeVnd: 30000,
      grossTotalVnd: 230000,
      remainingDueVnd: 230000
    });
  });
});
