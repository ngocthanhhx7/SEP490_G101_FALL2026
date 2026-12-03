import { Types } from 'mongoose';
import { fail } from '../../validators/pet-care.validator.js';
import { calculateGroomingPayable } from './grooming-payable.service.js';

const hasDate = value => value instanceof Date
  ? Number.isFinite(value.getTime())
  : (typeof value === 'string' && Number.isFinite(Date.parse(value)));

// Computes the remaining unpaid amount in integer VND for a handed-back appointment.
// Returns 0 when not handed back (unless requireHandedBack is false because the query already filtered),
// terminal non-payable, or fully paid; null if money fields are malformed.
export function groomingUnpaidAmountVnd(row, { requireHandedBack = true } = {}) {
  if (!row || (requireHandedBack && !hasDate(row.handedBackAt))) return 0;
  const summary = calculateGroomingPayable(row, { assumeHandedBack: !requireHandedBack });
  return summary.valid ? summary.remainingDueVnd : null;
}

// A handed-back shop appointment remains due until the recorded amount covers
// the agreed total. The status alone is not proof of payment.
export function isGroomingAppointmentUnpaid(row, options) {
  const remaining = groomingUnpaidAmountVnd(row, options);
  return remaining === null || remaining > 0;
}

export async function hasUnpaidGrooming(connection, customerId, session = null) {
  const rows = await connection.db.collection('groomingappointments').find({
    customerId: new Types.ObjectId(String(customerId)),
    handedBackAt: { $type: 'date' }
  }, {
    session,
    projection: {
      status: 1, handedBackAt: 1, createdChannel: 1,
      pricing: 1, 'pickup.feeVnd': 1, 'tier.discountBps': 1, 'tier.discountBlockedReason': 1,
      payment: 1, prepaid: 1,
      'pets.status': 1, 'pets.finalPriceVnd': 1, 'pets.surchargeVnd': 1, 'pets.surchargeConsent': 1
    },
    maxTimeMS: 2000
  }).limit(201).toArray();
  if (rows.length > 200) fail('GROOMING_PAYMENT_REVIEW_REQUIRED', 'Shop payment history needs review', 503);
  return rows.some(row => isGroomingAppointmentUnpaid(row, { requireHandedBack: false }));
}

export async function assertNoUnpaidGrooming(connection, customerId, session = null) {
  if (await hasUnpaidGrooming(connection, customerId, session))
    fail('GROOMING_PAYMENT_OUTSTANDING', 'Please pay the shop amount before another booking (MSG21)', 409);
}
