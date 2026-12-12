// Một file chỉ gọi paymentModeForOriginalVisitCount; xem giới hạn kiểm thử trong README.
import { test, expect } from '@jest/globals';
import { calculateQuote } from '../../../src/services/pricing/pricing-calculation.service.js';
import { paymentModeForOriginalVisitCount } from '../../../src/services/billing/billing.service.js';

// GBR-17 requires prepayment even for one visit.
test("BILL-01-UTCID01 [B] Booking một lượt thanh toán trước khi điều phối", () => {
  expect(paymentModeForOriginalVisitCount(1)).toBe('PREPAY');
});

// SRS: GBR-17; approved-decisions: booking từ hai lượt trở lên thanh toán trả trước PREPAY.
test("BILL-01-UTCID02 [N] Booking hai lượt áp dụng thanh toán trả trước PREPAY", () => {
  expect(paymentModeForOriginalVisitCount(2)).toBe('PREPAY');
  expect(quote(2)).toMatchObject({ totalVnd: 196000, paymentMode: 'PREPAY' });
});

// SRS: GBR-09/17 — biên 60 lượt áp dụng thanh toán trả trước PREPAY.
test("BILL-01-UTCID03 [B] Booking đủ 60 lượt áp dụng thanh toán trả trước PREPAY", () => {
  expect(paymentModeForOriginalVisitCount(60)).toBe('PREPAY');
  expect(quote(60)).toMatchObject({ totalVnd: 5400000, paymentMode: 'PREPAY' });
});

function quote(visitCount) {
  return calculateQuote({
    baseAmountVnd: 100000, priceVersion: 1, durationMinutes: 60, visitCount,
    pets: [{ _id: 'synthetic-pet', species: 'DOG', breedCode: 'mixed', weightKg: 4, traits: [] }],
    policy: {
      version: 1, billingMode: 'PER_VISIT', unitMinutes: 60, maxPets: 1,
      extraPetBps: 0, maxSurchargeBps: 50000, orderStepVnd: 1000000, orderStepBps: 0,
      maxOrderTierBps: 50000, comboPerVisitBps: 100, comboMaxBps: 1000, rules: [],
    },
  });
}
