const isSafeMoney = value => Number.isSafeInteger(value) && value >= 0;

const hasDate = value => value instanceof Date
  ? Number.isFinite(value.getTime())
  : (typeof value === 'string' && Number.isFinite(Date.parse(value)));

const discountOf = (subtotalVnd, bps) => Number(BigInt(subtotalVnd) * BigInt(bps) / 10000n);

const NON_PAYABLE_STATUSES = new Set(['CLOSED_NO_CHARGE', 'CANCELLED', 'NO_SHOW']);

export function isCounterPaidGroomingNoShow(doc) {
  const prepaidVnd = doc.prepaid?.amountVnd;
  return doc.status === 'NO_SHOW' && doc.createdChannel === 'COUNTER'
    && (doc.counterPaymentState === 'PAID' || (isSafeMoney(prepaidVnd) && prepaidVnd > 0));
}

const ZERO_SUMMARY = Object.freeze({
  valid: true,
  readyPetCount: 0,
  serviceSubtotalVnd: 0,
  surchargeVnd: 0,
  tierDiscountVnd: 0,
  pickupFeeVnd: 0,
  tipVnd: 0,
  grossTotalVnd: 0,
  prepaidAppliedVnd: 0,
  paidVnd: 0,
  remainingDueVnd: 0
});

const INVALID_SUMMARY = Object.freeze({
  valid: false,
  readyPetCount: 0,
  serviceSubtotalVnd: null,
  surchargeVnd: null,
  tierDiscountVnd: null,
  pickupFeeVnd: null,
  tipVnd: null,
  grossTotalVnd: null,
  prepaidAppliedVnd: null,
  paidVnd: null,
  remainingDueVnd: null
});

function readShopPaidVnd(row, { isCounterPrepaid, prepaidAmountVnd, rawPaymentAmount }) {
  if (Array.isArray(row.shopPayments) && row.shopPayments.length > 0) {
    let total = 0;
    for (const entry of row.shopPayments) {
      if (!entry || !isSafeMoney(entry.amountVnd)) return null;
      total += entry.amountVnd;
    }
    return isSafeMoney(total) ? total : null;
  }
  if (isCounterPrepaid) {
    const additional = rawPaymentAmount === undefined ? 0 : Math.max(0, rawPaymentAmount - prepaidAmountVnd);
    return isSafeMoney(additional) ? additional : null;
  }
  const direct = rawPaymentAmount ?? 0;
  return isSafeMoney(direct) ? direct : null;
}

function readRecordedTipsVnd(row, explicitTipVnd) {
  if (explicitTipVnd !== undefined) return isSafeMoney(explicitTipVnd) ? explicitTipVnd : null;
  if (Array.isArray(row.tips) && row.tips.length > 0) {
    let total = 0;
    for (const entry of row.tips) {
      if (!entry || !isSafeMoney(entry.amountVnd)) return null;
      total += entry.amountVnd;
    }
    return isSafeMoney(total) ? total : null;
  }
  const direct = row.payment?.tipVnd ?? 0;
  return isSafeMoney(direct) ? direct : null;
}

// Single authoritative R3 payable calculator for shop grooming appointments (UC-60, GBR-11, GBR-40, GBR-42, GBR-51):
//   serviceSubtotalVnd = sum(READY pet.finalPriceVnd)          // pre-discount per-pet booked price
//   tierDiscountVnd    = floor(serviceSubtotalVnd * discountBps / 10000)   // 0 when discountBlockedReason is set
//   surchargeVnd       = sum(READY pet.surchargeVnd where surchargeConsent === true)
//   baseChargeVnd      = serviceSubtotalVnd - tierDiscountVnd + pickupFeeVnd
//   grossTotalVnd      = baseChargeVnd + surchargeVnd          // NEVER includes tip (tip is NOT debt!)
//   prepaidAppliedVnd  = isCounterPrepaid ? min(prepaid.amountVnd, baseChargeVnd) : 0
//   paidVnd            = money collected at the shop ONLY (excludes prepaidAppliedVnd)
//   remainingDueVnd    = max(0, grossTotalVnd - prepaidAppliedVnd - paidVnd)
//
// Stopped and cancelled pets are excluded. If no pet is READY, remainingDueVnd is 0 (UC-60 step 1.1).
// Tip is tracked separately in tipVnd and NEVER increases grossTotalVnd or remainingDueVnd.
// For legacy handed-back fixtures where all pets remained at BOOKED status, falls back to pricing.totalVnd + agreed surcharges.
export function calculateGroomingPayable(row, { tipVnd, assumeHandedBack = false } = {}) {
  if (!row || NON_PAYABLE_STATUSES.has(row.status)) return { ...ZERO_SUMMARY };
  const pets = Array.isArray(row.pets) ? row.pets : [];

  const recordedTipVnd = readRecordedTipsVnd(row, tipVnd);
  if (recordedTipVnd === null) return { ...INVALID_SUMMARY };

  const isCounterPrepaid = row.createdChannel === 'COUNTER' && Boolean(row.prepaid);
  const prepaidAmountVnd = isCounterPrepaid ? row.prepaid.amountVnd : 0;
  if (!isSafeMoney(prepaidAmountVnd)) return { ...INVALID_SUMMARY };

  const rawPaymentAmount = row.payment?.amountVnd;
  if (rawPaymentAmount !== undefined && !isSafeMoney(rawPaymentAmount)) return { ...INVALID_SUMMARY };

  const shopPaidVnd = readShopPaidVnd(row, { isCounterPrepaid, prepaidAmountVnd, rawPaymentAmount });
  if (shopPaidVnd === null) return { ...INVALID_SUMMARY };

  // Legacy fixture / minimal projection compatibility: handed-back documents with omitted pets or
  // pets that never transitioned into check-in / work statuses.
  const hasPetLevelProgress = pets.length > 0 && pets.some(pet =>
    ['CHECKED_IN', 'IN_PROGRESS', 'READY', 'STOPPED', 'CANCELLED_NO_CHARGE'].includes(pet.status)
  );
  if (!hasPetLevelProgress && (assumeHandedBack || hasDate(row.handedBackAt))) {
    const total = row.pricing?.totalVnd;
    if (!isSafeMoney(total)) return { ...INVALID_SUMMARY };
    const agreedSurcharges = pets
      .filter(pet => pet.surchargeConsent === true)
      .reduce((sum, pet) => sum + (pet.surchargeVnd ?? 0), 0);
    if (!isSafeMoney(agreedSurcharges)) return { ...INVALID_SUMMARY };
    const grossTotalVnd = total + agreedSurcharges;
    if (!isSafeMoney(grossTotalVnd)) return { ...INVALID_SUMMARY };
    const prepaidAppliedVnd = isCounterPrepaid ? Math.min(prepaidAmountVnd, total) : 0;
    const remainingDueVnd = Math.max(0, grossTotalVnd - prepaidAppliedVnd - shopPaidVnd);
    return {
      valid: true,
      readyPetCount: pets.length,
      serviceSubtotalVnd: isSafeMoney(row.pricing?.subtotalVnd) ? row.pricing.subtotalVnd : total,
      surchargeVnd: agreedSurcharges,
      tierDiscountVnd: isSafeMoney(row.pricing?.tierDiscountVnd) ? row.pricing.tierDiscountVnd : 0,
      pickupFeeVnd: isSafeMoney(row.pricing?.pickupFeeVnd ?? row.pickup?.feeVnd ?? 0)
        ? (row.pricing?.pickupFeeVnd ?? row.pickup?.feeVnd ?? 0) : 0,
      tipVnd: recordedTipVnd,
      grossTotalVnd,
      prepaidAppliedVnd,
      paidVnd: shopPaidVnd,
      remainingDueVnd
    };
  }

  const readyPets = pets.filter(pet => pet.status === 'READY');
  if (!readyPets.length) return { ...ZERO_SUMMARY, tipVnd: recordedTipVnd };

  let serviceSubtotalVnd = 0;
  let surchargeVnd = 0;
  for (const pet of readyPets) {
    if (!isSafeMoney(pet.finalPriceVnd)) return { ...INVALID_SUMMARY };
    serviceSubtotalVnd += pet.finalPriceVnd;
    if (pet.surchargeConsent === true) {
      const extra = pet.surchargeVnd ?? 0;
      if (!isSafeMoney(extra)) return { ...INVALID_SUMMARY };
      surchargeVnd += extra;
    }
  }
  const discountBps = row.tier?.discountBlockedReason ? 0 : (row.tier?.discountBps ?? 0);
  if (!Number.isSafeInteger(discountBps) || discountBps < 0 || discountBps > 10000) return { ...INVALID_SUMMARY };
  const tierDiscountVnd = discountOf(serviceSubtotalVnd, discountBps);

  const pickupFeeVnd = row.pricing?.pickupFeeVnd ?? row.pickup?.feeVnd ?? 0;
  if (!isSafeMoney(pickupFeeVnd)) return { ...INVALID_SUMMARY };

  const baseChargeVnd = serviceSubtotalVnd - tierDiscountVnd + pickupFeeVnd;
  const grossTotalVnd = baseChargeVnd + surchargeVnd;
  if (!isSafeMoney(baseChargeVnd) || !isSafeMoney(grossTotalVnd)) return { ...INVALID_SUMMARY };

  const prepaidAppliedVnd = isCounterPrepaid ? Math.min(prepaidAmountVnd, baseChargeVnd) : 0;
  const remainingDueVnd = Math.max(0, grossTotalVnd - prepaidAppliedVnd - shopPaidVnd);

  return {
    valid: true,
    readyPetCount: readyPets.length,
    serviceSubtotalVnd,
    surchargeVnd,
    tierDiscountVnd,
    pickupFeeVnd,
    tipVnd: recordedTipVnd,
    grossTotalVnd,
    prepaidAppliedVnd,
    paidVnd: shopPaidVnd,
    remainingDueVnd
  };
}
