import { Types } from 'mongoose';
import { fail } from '../../validators/pet-care.validator.js';

const NON_PAYABLE_STATUSES = Object.freeze(['CLOSED_NO_CHARGE', 'CANCELLED', 'NO_SHOW']);

const hasDate = value => value instanceof Date
  ? Number.isFinite(value.getTime())
  : (typeof value === 'string' && Number.isFinite(Date.parse(value)));

// Safe non-negative integer check in MongoDB aggregation (matches Number.isSafeInteger(v) && v >= 0
// without letting $mod evaluate on non-numeric or non-finite values).
const validMoneyExpr = expr => ({
  $cond: {
    if: { $isNumber: expr },
    then: {
      $cond: {
        if: { $and: [{ $gte: [expr, 0] }, { $lte: [expr, Number.MAX_SAFE_INTEGER] }] },
        then: { $eq: [{ $mod: [expr, 1] }, 0] },
        else: false
      }
    },
    else: false
  }
});

// MongoDB filter equivalent to isGroomingAppointmentUnpaid(row) so unpaid lists filter BEFORE limit().
export function groomingUnpaidMongoFilter() {
  const isCounterPrepaid = {
    $and: [
      { $eq: ['$createdChannel', 'COUNTER'] },
      { $not: [{ $in: [{ $type: '$prepaid' }, ['missing', 'null']] }] },
      { $ne: ['$prepaid', false] },
      { $ne: ['$prepaid', 0] },
      { $ne: ['$prepaid', ''] }
    ]
  };
  const extraSurcharge = {
    $reduce: {
      input: {
        $filter: {
          input: { $cond: [{ $isArray: '$pets' }, '$pets', []] },
          as: 'pet',
          cond: { $eq: ['$$pet.surchargeConsent', true] }
        }
      },
      initialValue: 0,
      in: {
        $cond: {
          if: { $eq: ['$$value', null] },
          then: null,
          else: {
            $let: {
              vars: { surcharge: { $ifNull: ['$$this.surchargeVnd', 0] } },
              in: {
                $cond: {
                  if: { $isNumber: '$$surcharge' },
                  then: { $add: ['$$value', '$$surcharge'] },
                  else: null
                }
              }
            }
          }
        }
      }
    }
  };
  return {
    handedBackAt: { $type: 'date' },
    status: { $nin: NON_PAYABLE_STATUSES },
    $expr: {
      $cond: {
        if: isCounterPrepaid,
        then: {
          $let: {
            vars: {
              total: '$pricing.totalVnd',
              advance: '$prepaid.amountVnd',
              applied: {
                $cond: {
                  if: { $eq: [{ $type: '$payment.amountVnd' }, 'missing'] },
                  then: '$prepaid.amountVnd',
                  else: { $ifNull: ['$payment.amountVnd', 0] }
                }
              },
              extra: extraSurcharge
            },
            in: {
              $cond: {
                if: {
                  $and: [
                    validMoneyExpr('$$total'),
                    validMoneyExpr('$$advance'),
                    validMoneyExpr('$$applied'),
                    validMoneyExpr('$$extra')
                  ]
                },
                then: { $lt: ['$$applied', { $add: ['$$total', '$$extra'] }] },
                else: true
              }
            }
          }
        },
        else: {
          $let: {
            vars: {
              total: '$pricing.totalVnd',
              paid: { $ifNull: ['$payment.amountVnd', 0] }
            },
            in: {
              $cond: {
                if: { $and: [validMoneyExpr('$$total'), validMoneyExpr('$$paid')] },
                then: { $lt: ['$$paid', '$$total'] },
                else: true
              }
            }
          }
        }
      }
    }
  };
}

// Computes the remaining unpaid amount in integer VND for a handed-back appointment.
// Returns 0 when not handed back (unless requireHandedBack is false because the query already filtered),
// terminal non-payable, or fully paid; null if money fields are malformed.
export function groomingUnpaidAmountVnd(row, { requireHandedBack = true } = {}) {
  if (!row || (requireHandedBack && !hasDate(row.handedBackAt))) return 0;
  if (NON_PAYABLE_STATUSES.includes(row.status)) return 0;
  const total = row.pricing?.totalVnd, paid = row.payment?.amountVnd ?? 0;
  if (row.createdChannel === 'COUNTER' && row.prepaid) {
    const advance = row.prepaid.amountVnd;
    const applied = row.payment?.amountVnd === undefined ? advance : paid;
    const extra = (row.pets ?? []).filter(pet => pet.surchargeConsent === true).reduce((sum, pet) => sum + (pet.surchargeVnd ?? 0), 0);
    if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(advance) || advance < 0 ||
      !Number.isSafeInteger(applied) || applied < 0 || !Number.isSafeInteger(extra) || extra < 0) {
      return null;
    }
    return Math.max(0, total + extra - applied);
  }
  if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(paid) || paid < 0) return null;
  return Math.max(0, total - paid);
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
  }, { session, projection: { status: 1, handedBackAt: 1, 'pricing.totalVnd': 1, 'payment.amountVnd': 1, 'prepaid.amountVnd': 1, createdChannel: 1, 'pets.surchargeVnd': 1, 'pets.surchargeConsent': 1 }, maxTimeMS: 2000 }).limit(201).toArray();
  if (rows.length > 200) fail('GROOMING_PAYMENT_REVIEW_REQUIRED', 'Shop payment history needs review', 503);
  return rows.some(row => isGroomingAppointmentUnpaid(row, { requireHandedBack: false }));
}

export async function assertNoUnpaidGrooming(connection, customerId, session = null) {
  if (await hasUnpaidGrooming(connection, customerId, session))
    fail('GROOMING_PAYMENT_OUTSTANDING', 'Please pay the shop amount before another booking (MSG21)', 409);
}
