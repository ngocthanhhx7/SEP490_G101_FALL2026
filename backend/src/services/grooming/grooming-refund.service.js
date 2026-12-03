import { Types } from 'mongoose';
import { AppError } from '../../utils/app-error.js';
import { GROOMING_REFUND_SOURCE_TYPES } from '../../constants/grooming.js';

const money = value => Number.isSafeInteger(value) && value >= 0;
const fail = (code, message, status = 409) => { throw new AppError(status, code, message); };

// UC-58 records each pet's undiscounted price; the membership discount belongs
// to the entire appointment. Apportion once using largest remainders (integer VND).
export function groomingPetRefundPrices(doc) {
  const prices = doc.pets.map(pet => pet.finalPriceVnd);
  const subtotal = prices.reduce((sum, price) => sum + price, 0);
  const discount = doc.pricing?.tierDiscountVnd ?? 0;
  const pickupFee = doc.pricing?.pickupFeeVnd ?? doc.pickup?.feeVnd ?? 0;
  if (prices.some(price => !money(price)) || !money(subtotal) || !money(discount) ||
    !money(pickupFee) || discount > subtotal ||
    doc.pricing?.totalVnd !== subtotal - discount + pickupFee) {
    fail('GROOMING_PRICE_REVIEW_REQUIRED', 'Grooming prices and tier discount cannot be reconciled');
  }
  if (!subtotal) return { prices: prices.map(() => 0), pickupFee };
  const shares = prices.map((price, index) => ({
    index,
    base: Number(BigInt(discount) * BigInt(price) / BigInt(subtotal)),
    remainder: BigInt(discount) * BigInt(price) % BigInt(subtotal)
  }));
  let remaining = discount - shares.reduce((sum, share) => sum + share.base, 0);
  for (const share of [...shares].sort((a, b) => (a.remainder === b.remainder
    ? a.index - b.index
    : a.remainder > b.remainder ? -1 : 1))) {
    if (!remaining) break;
    share.base++;
    remaining--;
  }
  return { prices: prices.map((price, index) => price - shares[index].base), pickupFee };
}

// Records immediate outside-PWC accounting refunds for prepaid counter grooming appointments
// when one or more pets are not performed (UC-60 step 3.1, GBR-51, GBR-53).
export async function recordCounterGroomingRefunds({
  db,
  doc,
  petIndices,
  refundPickupFee = false,
  sourceType = 'GROOMING_CANCELLATION',
  idPrefix = 'grooming-cancel',
  reason,
  decidedBy,
  at,
  session = null
}) {
  const isCounterPaid = doc.createdChannel === 'COUNTER' && doc.counterPaymentState === 'PAID';
  if (!isCounterPaid) return { refundRecordedVnd: 0, refundIds: [] };

  const paid = doc.prepaid?.amountVnd ?? doc.payment?.amountVnd ?? 0;
  if (!money(paid) || paid === 0) return { refundRecordedVnd: 0, refundIds: [] };

  const { prices, pickupFee } = groomingPetRefundPrices(doc);
  if (prices.reduce((sum, value) => sum + value, 0) + pickupFee > paid) {
    fail('GROOMING_PAYMENT_REVIEW_REQUIRED', 'Paid amount does not cover the price snapshot');
  }

  const appointmentId = String(doc._id);
  const records = [];
  for (const index of petIndices) {
    const pet = doc.pets[index];
    const value = prices[index] ?? 0;
    if (pet && value > 0) {
      records.push({
        id: `${idPrefix}:${appointmentId}:${String(pet._id)}`,
        value,
        kind: 'PET',
        petId: pet._id
      });
    }
  }
  if (refundPickupFee && pickupFee > 0) {
    records.push({
      id: `${idPrefix}:${appointmentId}:pickup`,
      value: pickupFee,
      kind: 'PICKUP',
      petId: null
    });
  }
  if (!records.length) return { refundRecordedVnd: 0, refundIds: [] };

  const prior = await db.collection('refunds').find({
    appointmentId: doc._id,
    sourceType: { $in: GROOMING_REFUND_SOURCE_TYPES },
    state: { $in: ['RECORDED', 'APPROVED', 'TRANSFER_PENDING', 'PAID'] }
  }, { session, projection: { amountVnd: 1 } }).toArray();

  const requestedTotal = records.reduce((sum, record) => sum + record.value, 0);
  if (prior.reduce((sum, item) => sum + item.amountVnd, 0) + requestedTotal > paid) {
    fail('REFUND_CAP_EXCEEDED', 'Recorded refunds cannot exceed the amount paid');
  }

  for (const record of records) {
    await db.collection('refunds').insertOne({
      _id: record.id,
      appointmentId: doc._id,
      customerId: doc.customerId,
      sourceType,
      sourceRef: { type: sourceType, id: record.id },
      currency: 'VND',
      amountVnd: record.value,
      state: 'RECORDED',
      disposition: 'ACCOUNTING_REFUND',
      kind: record.kind,
      ...(record.petId ? { petId: new Types.ObjectId(String(record.petId)) } : {}),
      reason,
      decidedBy: decidedBy ? String(decidedBy) : 'SYSTEM',
      recordedAt: at,
      version: 0
    }, { session });
  }

  return {
    refundRecordedVnd: requestedTotal,
    refundIds: records.map(record => record.id)
  };
}
