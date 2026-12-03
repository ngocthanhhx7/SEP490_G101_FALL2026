import { Types } from 'mongoose';
import { fail } from '../../validators/pet-care.validator.js';
import { calculateGroomingPayable } from './grooming-payable.service.js';

const NON_PAYABLE_STATUSES = Object.freeze(['CLOSED_NO_CHARGE', 'CANCELLED', 'NO_SHOW']);
const PET_PROGRESS_STATUSES = Object.freeze(['CHECKED_IN', 'IN_PROGRESS', 'READY', 'STOPPED', 'CANCELLED_NO_CHARGE']);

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

const validBpsExpr = expr => ({
  $and: [validMoneyExpr(expr), { $lte: [expr, 10000] }]
});

const truthyExpr = expr => ({
  $and: [
    { $not: [{ $in: [{ $type: expr }, ['missing', 'null']] }] },
    { $ne: [expr, false] },
    { $ne: [expr, 0] },
    { $ne: [expr, ''] }
  ]
});

// Sums a money field across an array of pet subdocuments, returning null if any entry is malformed
// (matching calculateGroomingPayable's fail-closed validation).
const sumPetMoneyExpr = (inputExpr, fieldExpr, { defaultMissingToZero = false } = {}) => ({
  $reduce: {
    input: inputExpr,
    initialValue: 0,
    in: {
      $cond: {
        if: { $eq: ['$$value', null] },
        then: null,
        else: {
          $let: {
            vars: {
              amount: defaultMissingToZero ? { $ifNull: [fieldExpr, 0] } : fieldExpr
            },
            in: {
              $cond: {
                if: validMoneyExpr('$$amount'),
                then: { $add: ['$$value', '$$amount'] },
                else: null
              }
            }
          }
        }
      }
    }
  }
});

// MongoDB filter equivalent to isGroomingAppointmentUnpaid(row) / calculateGroomingPayable(row)
// so unpaid lists and counts filter in MongoDB BEFORE limit().
export function groomingUnpaidMongoFilter() {
  const petsArr = { $cond: [{ $isArray: '$pets' }, '$pets', []] };
  const isCounterPrepaid = {
    $and: [{ $eq: ['$createdChannel', 'COUNTER'] }, truthyExpr('$prepaid')]
  };
  const paymentMissing = { $eq: [{ $type: '$payment.amountVnd' }, 'missing'] };
  const hasPetLevelProgress = {
    $gt: [
      {
        $size: {
          $filter: {
            input: petsArr,
            as: 'pet',
            cond: { $in: ['$$pet.status', PET_PROGRESS_STATUSES] }
          }
        }
      },
      0
    ]
  };

  // Branch A: legacy handed-back fixtures where pets have not transitioned past BOOKED.
  const legacyUnpaidExpr = {
    $let: {
      vars: {
        total: '$pricing.totalVnd',
        agreedSurcharges: sumPetMoneyExpr(
          { $filter: { input: petsArr, as: 'pet', cond: { $eq: ['$$pet.surchargeConsent', true] } } },
          '$$this.surchargeVnd',
          { defaultMissingToZero: true }
        ),
        paid: {
          $cond: {
            if: '$$isCounterPrepaid',
            then: { $cond: { if: '$$paymentMissing', then: '$$prepaidAmount', else: '$payment.amountVnd' } },
            else: { $cond: { if: '$$paymentMissing', then: 0, else: '$payment.amountVnd' } }
          }
        }
      },
      in: {
        $cond: {
          if: { $and: [validMoneyExpr('$$total'), validMoneyExpr('$$agreedSurcharges')] },
          then: {
            $let: {
              vars: { grossTotal: { $add: ['$$total', '$$agreedSurcharges', '$$tip'] } },
              in: {
                $cond: {
                  if: validMoneyExpr('$$grossTotal'),
                  then: { $lt: ['$$paid', '$$grossTotal'] },
                  else: true
                }
              }
            }
          },
          else: true
        }
      }
    }
  };

  // Branch B: R3 pet-level payable calculation (READY pets only, agreed surcharges, single tier discount
  // suppressed when tier.discountBlockedReason is set, pickup fee, tip, counter prepaid cap).
  const petLevelUnpaidExpr = {
    $let: {
      vars: {
        readyPets: { $filter: { input: petsArr, as: 'pet', cond: { $eq: ['$$pet.status', 'READY'] } } }
      },
      in: {
        $cond: {
          if: { $eq: [{ $size: '$$readyPets' }, 0] },
          then: false,
          else: {
            $let: {
              vars: {
                serviceSubtotal: sumPetMoneyExpr('$$readyPets', '$$this.finalPriceVnd'),
                surcharge: sumPetMoneyExpr(
                  { $filter: { input: '$$readyPets', as: 'pet', cond: { $eq: ['$$pet.surchargeConsent', true] } } },
                  '$$this.surchargeVnd',
                  { defaultMissingToZero: true }
                ),
                discountBps: {
                  $cond: {
                    if: truthyExpr('$tier.discountBlockedReason'),
                    then: 0,
                    else: { $ifNull: ['$tier.discountBps', 0] }
                  }
                },
                pickupFee: { $ifNull: ['$pricing.pickupFeeVnd', { $ifNull: ['$pickup.feeVnd', 0] }] }
              },
              in: {
                $cond: {
                  if: {
                    $and: [
                      validMoneyExpr('$$serviceSubtotal'),
                      validMoneyExpr('$$surcharge'),
                      validBpsExpr('$$discountBps'),
                      validMoneyExpr('$$pickupFee')
                    ]
                  },
                  then: {
                    $let: {
                      vars: {
                        // Exact integer truncation matching Number(BigInt(subtotal) * BigInt(bps) / 10000n).
                        tierDiscount: {
                          $toLong: {
                            $trunc: {
                              $divide: [
                                { $multiply: [{ $toDecimal: '$$serviceSubtotal' }, { $toDecimal: '$$discountBps' }] },
                                { $toDecimal: 10000 }
                              ]
                            }
                          }
                        }
                      },
                      in: {
                        $let: {
                          vars: {
                            baseCharge: { $add: [{ $subtract: ['$$serviceSubtotal', '$$tierDiscount'] }, '$$pickupFee'] }
                          },
                          in: {
                            $let: {
                              vars: {
                                grossTotal: { $add: ['$$baseCharge', '$$surcharge', '$$tip'] },
                                prepaidApplied: {
                                  $cond: {
                                    if: '$$isCounterPrepaid',
                                    then: { $min: ['$$prepaidAmount', '$$baseCharge'] },
                                    else: 0
                                  }
                                },
                                additionalPaid: {
                                  $cond: {
                                    if: '$$isCounterPrepaid',
                                    then: {
                                      $max: [
                                        0,
                                        {
                                          $subtract: [
                                            { $cond: { if: '$$paymentMissing', then: '$$prepaidAmount', else: '$payment.amountVnd' } },
                                            '$$prepaidAmount'
                                          ]
                                        }
                                      ]
                                    },
                                    else: { $cond: { if: '$$paymentMissing', then: 0, else: '$payment.amountVnd' } }
                                  }
                                }
                              },
                              in: {
                                $let: {
                                  vars: { paid: { $add: ['$$prepaidApplied', '$$additionalPaid'] } },
                                  in: {
                                    $cond: {
                                      if: {
                                        $and: [
                                          validMoneyExpr('$$baseCharge'),
                                          validMoneyExpr('$$grossTotal'),
                                          validMoneyExpr('$$paid')
                                        ]
                                      },
                                      then: { $lt: ['$$paid', '$$grossTotal'] },
                                      else: true
                                    }
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    }
                  },
                  else: true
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
      $let: {
        vars: {
          tip: { $ifNull: ['$payment.tipVnd', 0] },
          isCounterPrepaid,
          prepaidAmount: { $cond: { if: isCounterPrepaid, then: '$prepaid.amountVnd', else: 0 } },
          paymentMissing
        },
        in: {
          $cond: {
            if: {
              $and: [
                validMoneyExpr('$$tip'),
                validMoneyExpr('$$prepaidAmount'),
                { $or: ['$$paymentMissing', validMoneyExpr('$payment.amountVnd')] }
              ]
            },
            then: {
              $cond: {
                if: hasPetLevelProgress,
                then: petLevelUnpaidExpr,
                else: legacyUnpaidExpr
              }
            },
            else: true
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
