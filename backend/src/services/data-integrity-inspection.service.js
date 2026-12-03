import { performance } from 'node:perf_hooks';
import { COUNTER_CHANNEL, COUNTER_OPEN_STATUSES, COUNTER_ORDER_STATUSES } from '../constants/counter-sale-fields.js';
import { GROOMING_BLOCKING_APPOINTMENT_STATUSES, GROOMING_RELEASED_PET_STATUS } from '../constants/grooming.js';
import { PRODUCT_ORDER_STATUSES } from '../constants/product-fields.js';
import { rawOperationalCollectionOptions } from '../models/raw-operational.storage.js';
import { CHECKOUT_POLICY_VERSION } from './booking-proposals/checkout-snapshot.service.js';

const asArray = value => ({ $cond: [{ $isArray: value }, value, []] });
const typeIs = (value, type) => ({ $eq: [{ $type: value }, type] });
const objectId = value => ({ $convert: { input: value, to: 'objectId', onError: null, onNull: null } });
const invalidMoney = value => ({ $not: [{ $cond: [
  { $and: [
    { $in: [{ $type: value }, ['int', 'long', 'double']] },
    { $gte: [value, 0] }, { $lte: [value, Number.MAX_SAFE_INTEGER] }
  ] }, { $eq: [{ $mod: [value, 1] }, 0] }, false
] }] });
const invalidDateRange = (start, end) => ({ $or: [
  { $not: [typeIs(start, 'date')] }, { $not: [typeIs(end, 'date')] }, { $gte: [start, end] }
] });
const condition = $expr => ({ $match: { $expr } });
const nonEmptyText = value => ({ $and: [typeIs(value, 'string'), { $ne: [value, ''] }] });
const missing = field => ({ $match: { [field + '.0']: { $exists: false } } });

function lookup(target, localField, fields = { _id: 1 }, foreignField = '_id', filters = [], variables) {
  return { $lookup: { from: target, localField, foreignField, ...(variables ? { let: variables } : {}),
    pipeline: [...filters, { $limit: 1 }, { $project: fields }], as: 'target' } };
}

function check(id, source, project, stages, { depends = [], unit = 'documents', severity = 'violation' } = {}) {
  return { id, source, project, stages, depends, unit, severity };
}

function reference(id, source, field, target, { mixed = false, match = {} } = {}) {
  return check(id, source, { [field]: 1, ...Object.fromEntries(Object.keys(match).map(key => [key, 1])) }, [
    { $match: match }, { $set: { key: mixed ? objectId('$' + field) : '$' + field } },
    lookup(target, 'key'), missing('target')
  ], { depends: [target] });
}

function duplicate(id, source, fields, { match = {}, extra = {} } = {}) {
  const project = Object.fromEntries([...fields, ...Object.keys(match), ...Object.keys(extra)].map(field => [field, 1]));
  return check(id, source, project, [
    { $match: match }, condition({ $and: fields.map(field => extra[field] === 'id'
      ? typeIs('$' + field, 'objectId') : nonEmptyText('$' + field)) }),
    { $group: { _id: fields.map(field => '$' + field), count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } }
  ], { unit: 'duplicate_groups' });
}

function visitOwnerChecks() {
  const stages = [lookup('bookings', 'bookingId', { customerId: 1, visitIds: 1 }), { $unwind: '$target' }];
  return [
    check('visit_booking_customer_mismatch', 'visits', { bookingId: 1, customerId: 1 }, [
      ...stages, condition({ $ne: ['$customerId', '$target.customerId'] })
    ], { depends: ['bookings'] }),
    check('visit_missing_from_booking', 'visits', { bookingId: 1, state: 1 }, [
      { $match: { state: { $ne: 'SUPERSEDED' } } }, ...stages,
      condition({ $not: [{ $in: ['$_id', asArray('$target.visitIds')] }] })
    ], { depends: ['bookings'] }),
    check('booking_invalid_visit_link', 'bookings', { visitIds: 1 }, [
      { $unwind: '$visitIds' }, lookup('visits', 'visitIds', { bookingId: 1 }),
      condition({ $or: [{ $eq: [{ $size: '$target' }, 0] },
        { $ne: [{ $arrayElemAt: ['$target.bookingId', 0] }, '$_id'] }] }),
      { $group: { _id: '$_id' } }
    ], { depends: ['visits'] })
  ];
}

function schedulingChecks(asOf) {
  const future = { $gt: asOf };
  const overlaps = condition({ $and: [
    { $ne: ['$_id', '$$sourceId'] }, { $lt: ['$startAt', '$$windowEnd'] }, { $gt: ['$endAt', '$$windowStart'] },
    { $not: [invalidDateRange('$startAt', '$endAt')] }
  ] });
  const window = { sourceId: '$_id', windowStart: '$startAt', windowEnd: '$endAt' };
  const blockedVisitStates = ['CANCELLED', 'SUPERSEDED'];
  const activeEmployeeStates = ['ASSIGNED', 'IN_PROGRESS'];
  const petIntervals = [
    { $match: { status: { $in: GROOMING_BLOCKING_APPOINTMENT_STATUSES }, pets: { $type: 'array' } } },
    { $unwind: '$pets' },
    { $match: { 'pets.status': { $ne: GROOMING_RELEASED_PET_STATUS } } },
    { $set: { petId: objectId('$pets.petId'), startAt: { $ifNull: ['$pets.assignmentWindow.startAt', '$slot.startAt'] },
      endAt: { $ifNull: ['$pets.assignmentWindow.endAt', { $cond: [
        { $and: [typeIs('$slot.startAt', 'date'), { $isNumber: '$pets.durationMinutes' },
          { $gt: ['$pets.durationMinutes', 0] }] },
        { $add: ['$slot.startAt', { $multiply: ['$pets.durationMinutes', 60000] }] }, '$slot.endAt'
      ] }] } } },
    { $match: { endAt: future, petId: { $ne: null } } },
    condition({ $not: [invalidDateRange('$startAt', '$endAt')] }),
    { $set: { petKeys: ['$petId', { $toString: '$petId' }] } }
  ];
  return [
    check('visit_invalid_interval', 'visits', { startAt: 1, endAt: 1 },
      [condition(invalidDateRange('$startAt', '$endAt'))]),
    check('home_pet_overlap', 'visits', { petIds: 1, state: 1, startAt: 1, endAt: 1 }, [
      { $match: { state: { $nin: blockedVisitStates }, endAt: future, petIds: { $type: 'array' } } },
      condition({ $not: [invalidDateRange('$startAt', '$endAt')] }),
      { $unwind: '$petIds' }, { $set: { petId: objectId('$petIds') } }, { $match: { petId: { $ne: null } } },
      { $set: { petKeys: ['$petId', { $toString: '$petId' }] } },
      lookup('visits', 'petKeys', { _id: 1 }, 'petIds', [{ $match: { state: { $nin: blockedVisitStates } } }, overlaps], window),
      { $match: { 'target.0': { $exists: true } } }, { $group: { _id: '$_id' } }
    ]),
    check('home_employee_overlap', 'visits', { sitterId: 1, state: 1, startAt: 1, endAt: 1 }, [
      { $match: { state: { $in: activeEmployeeStates }, endAt: future, sitterId: { $type: 'objectId' } } },
      condition({ $not: [invalidDateRange('$startAt', '$endAt')] }),
      lookup('visits', 'sitterId', { _id: 1 }, 'sitterId', [{ $match: { state: { $in: activeEmployeeStates } } }, overlaps], window),
      { $match: { 'target.0': { $exists: true } } }
    ]),
    check('grooming_home_pet_overlap', 'groomingappointments', { status: 1, pets: 1, slot: 1 }, [
      ...petIntervals,
      lookup('visits', 'petKeys', { _id: 1 }, 'petIds', [{ $match: { state: { $nin: blockedVisitStates } } }, overlaps], window),
      { $match: { 'target.0': { $exists: true } } }, { $group: { _id: '$_id' } }
    ], { depends: ['visits'] })
  ];
}


function bookingMoneyChecks() {
  const allocationVersion = 'PWC-BOARDING-SHIFT-2026-10-30-v1';
  return [
    check('booking_quote_money_mismatch', 'bookings', { 'checkoutSnapshot.quote': 1, 'checkoutSnapshot.policyVersion': 1 }, [
      { $match: { 'checkoutSnapshot.policyVersion': CHECKOUT_POLICY_VERSION } },
      { $set: { quote: '$checkoutSnapshot.quote' } },
      { $set: { tier: { $ifNull: ['$quote.tierDiscountVnd', 0] }, pickup: { $ifNull: ['$quote.pickupFeeVnd', 0] } } },
      condition({ $cond: [
        { $or: ['$quote.baseVnd', '$quote.surchargeVnd', '$quote.discountVnd', '$quote.subtotalVnd', '$quote.totalVnd',
          '$tier', '$pickup'].map(invalidMoney) }, true,
        { $or: [
          { $ne: ['$quote.subtotalVnd', { $subtract: [{ $add: ['$quote.baseVnd', '$quote.surchargeVnd'] }, '$quote.discountVnd'] }] },
          { $ne: ['$quote.totalVnd', { $add: [{ $subtract: ['$quote.subtotalVnd', '$tier'] }, '$pickup'] }] }
        ] }
      ] })
    ]),
    check('boarding_shift_net_mismatch', 'bookings',
      { 'checkoutSnapshot.customerVisits': 1, 'carePlanSnapshot.allocationVersion': 1, visitIds: 1 }, [
        { $match: { 'carePlanSnapshot.allocationVersion': allocationVersion } },
        { $unwind: '$checkoutSnapshot.customerVisits' },
        { $match: { 'checkoutSnapshot.customerVisits.snapshots.boarding': true } },
        { $set: { customerVisitId: { $convert: { input: '$checkoutSnapshot.customerVisits._id',
          to: 'string', onNull: null, onError: null } } } },
        { $lookup: {
          from: 'visits', localField: '_id', foreignField: 'bookingId',
          let: { source: '$customerVisitId', visitIds: asArray('$visitIds') },
          pipeline: [
            { $match: { 'snapshots.allocationVersion': allocationVersion } },
            condition({ $and: [{ $in: ['$_id', '$$visitIds'] }, { $eq: ['$customerVisitId', '$$source'] }] }),
            { $group: { _id: null, net: { $sum: '$snapshots.employeeServiceNetVnd' },
              invalid: { $sum: { $cond: [invalidMoney('$snapshots.employeeServiceNetVnd'), 1, 0] } } } }
          ], as: 'allocated'
        } },
        condition({ $or: [
          { $eq: [{ $size: '$allocated' }, 0] }, { $gt: [{ $arrayElemAt: ['$allocated.invalid', 0] }, 0] },
          invalidMoney('$checkoutSnapshot.customerVisits.snapshots.employeeServiceNetVnd'),
          { $ne: [{ $arrayElemAt: ['$allocated.net', 0] }, '$checkoutSnapshot.customerVisits.snapshots.employeeServiceNetVnd'] }
        ] }),
        { $group: { _id: '$_id' } }
      ], { depends: ['visits'] })
  ];
}

function stockHoldReconciliation() {
  return check('product_hold_mismatch_with_open_orders', 'products', { quantityHeld: 1 }, [
    condition({ $not: [invalidMoney('$quantityHeld')] }),
    { $lookup: {
      from: 'productorders', localField: '_id', foreignField: 'lines.productId', let: { productId: '$_id' },
      pipeline: [
        { $match: { $or: [
          { channel: { $ne: COUNTER_CHANNEL }, status: { $in: ['PLACED', 'READY'] } },
          { channel: COUNTER_CHANNEL, status: { $in: COUNTER_OPEN_STATUSES } }
        ] } },
        { $unwind: '$lines' }, condition({ $eq: ['$lines.productId', '$$productId'] }),
        { $group: { _id: null, held: { $sum: '$lines.quantity' },
          invalid: { $sum: { $cond: [
            { $or: [invalidMoney('$lines.quantity'), { $lt: ['$lines.quantity', 1] }] }, 1, 0
          ] } } } }
      ], as: 'computed'
    } },
    condition({ $or: [{ $gt: [{ $ifNull: [{ $arrayElemAt: ['$computed.invalid', 0] }, 0] }, 0] },
      { $ne: ['$quantityHeld', { $ifNull: [{ $arrayElemAt: ['$computed.held', 0] }, 0] }] }] })
  ], { depends: ['productorders'] });
}


function orderRefundReconciliation() {
  const sum = (from, match, amount, as) => ({ $lookup: {
    from, localField: '_id', foreignField: 'orderId', as,
    pipeline: [{ $match: match }, { $group: { _id: null, amount: { $sum: amount } } }]
  } });
  const evidence = field => ({ $ifNull: [{ $arrayElemAt: ['$' + field + '.amount', 0] }, 0] });
  return check('order_total_refund_exceeds_paid_total', 'productorders',
    { paid: 1, total: 1, channel: 1, refundMarked: 1, refundAmountVnd: 1 }, [
      { $match: { channel: { $ne: COUNTER_CHANNEL } } },
      condition({ $and: [{ $not: [invalidMoney('$total')] }, { $or: [
        { $ne: ['$refundMarked', true] }, { $not: [invalidMoney('$refundAmountVnd')] }
      ] }] }),
      sum('cases', { kind: 'COMPLAINT' }, '$moneyDecision.amountVnd', 'complaints'),
      sum('faultyproductclaims', { status: 'REFUND_APPROVED' }, '$refundAmountVnd', 'defects'),
      { $set: { refund: { $add: [evidence('complaints'), evidence('defects'),
        { $cond: [{ $eq: ['$refundMarked', true] }, '$refundAmountVnd', 0] }] } } },
      condition({ $gt: ['$refund', { $cond: [{ $eq: ['$paid', true] }, '$total', 0] }] })
    ], { depends: ['cases', 'faultyproductclaims'] });
}

function payrollSourceChecks() {
  return [
    check('payroll_credit_visit_not_completed', 'payrollservicecredits', { visitId: 1 }, [
      lookup('visits', 'visitId', { state: 1, closureVerification: 1 }), { $unwind: '$target' },
      condition({ $not: [{ $or: [{ $eq: ['$target.state', 'COMPLETED'] },
        { $and: [{ $eq: ['$target.state', 'STAFF_CLOSED'] },
          { $eq: ['$target.closureVerification.outcome', 'SERVICE_PERFORMED'] }] }
      ] }] })
    ], { depends: ['visits'] }),
    check('payroll_credit_reused_across_statements', 'payrollstatements', { creditIds: 1, status: 1 }, [
      { $match: { status: { $in: ['PREPARED', 'APPROVED', 'PAID'] }, creditIds: { $type: 'array' } } },
      { $set: { creditIds: { $setUnion: ['$creditIds', []] } } },
      { $unwind: '$creditIds' }, condition(typeIs('$creditIds', 'objectId')),
      { $group: { _id: '$creditIds', count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }
    ], { unit: 'duplicate_groups' })
  ];
}

function rules(asOf) {
  const schema = rawOperationalCollectionOptions('payments').validator;
  return [
    reference('pet_owner_missing', 'pets', 'ownerId', 'users'),
    reference('booking_customer_missing', 'bookings', 'customerId', 'users'),
    reference('visit_booking_missing', 'visits', 'bookingId', 'bookings'),
    reference('visit_service_missing', 'visits', 'serviceId', 'services', { match: { serviceId: { $exists: true, $ne: null } } }),
    reference('visit_employee_missing', 'visits', 'sitterId', 'users', { match: { sitterId: { $exists: true, $ne: null } } }),
    check('visit_pet_missing', 'visits', { petIds: 1 }, [
      { $match: { petIds: { $type: 'array' } } }, { $unwind: '$petIds' }, { $set: { petId: objectId('$petIds') } },
      lookup('pets', 'petId'), missing('target'), { $group: { _id: '$_id' } }
    ], { depends: ['pets'] }),
    ...visitOwnerChecks(),
    ...bookingMoneyChecks(),
    reference('payment_booking_missing', 'payments', 'bookingId', 'bookings', {
      match: { storageContractVersion: 1, state: 'VERIFIED', provider: 'PAYOS' }
    }),
    reference('payment_intent_missing', 'payments', 'intentId', 'paymentintents', {
      match: { storageContractVersion: 1, state: 'VERIFIED', provider: 'PAYOS' }
    }),
    reference('payroll_credit_visit_missing', 'payrollservicecredits', 'visitId', 'visits'),
    ...payrollSourceChecks(),
    reference('care_media_visit_missing', 'caremediabindings', 'visitId', 'visits', { mixed: true }),
    reference('care_media_owner_missing', 'caremediabindings', 'ownerId', 'users',
      { mixed: true, match: { ownerId: { $exists: true, $ne: null } } }),
    duplicate('payment_duplicate_provider_event', 'payments', ['provider', 'providerEventId']),
    duplicate('payment_duplicate_verified_reference', 'payments', ['provider', 'providerTransactionReference'],
      { match: { state: 'VERIFIED' } }),
    duplicate('order_duplicate_online_command', 'productorders', ['customerId', 'idempotencyKey'],
      { match: { channel: { $ne: COUNTER_CHANNEL } }, extra: { customerId: 'id' } }),
    duplicate('order_duplicate_counter_command', 'productorders', ['counterCreatedBy', 'idempotencyKey'],
      { match: { channel: COUNTER_CHANNEL }, extra: { counterCreatedBy: 'id' } }),
    duplicate('payroll_duplicate_visit_credit', 'payrollservicecredits', ['visitId'], { extra: { visitId: 'id' } }),
    check('booking_duplicate_visit_link', 'bookings', { visitIds: 1 }, [
      { $set: { ids: asArray('$visitIds') } },
      condition({ $ne: [{ $size: '$ids' }, { $size: { $setUnion: ['$ids', []] } }] })
    ]),
    check('payment_versioned_schema', 'payments', { bookingId: 1, intentId: 1, provider: 1, providerEventId: 1,
      providerTransactionReference: 1, receivedAt: 1, verifiedAt: 1, receiptMoney: 1, version: 1, state: 1, storageContractVersion: 1 },
    [{ $match: { $nor: [schema] } }]),
    check('order_invalid_status', 'productorders', { status: 1, channel: 1 }, [
      condition({ $not: [{ $in: ['$status', { $cond: [
        { $eq: ['$channel', COUNTER_CHANNEL] }, COUNTER_ORDER_STATUSES, PRODUCT_ORDER_STATUSES
      ] }] }] })
    ]),
    check('order_money_mismatch', 'productorders', { subtotal: 1, shippingFee: 1, tierDiscount: 1, total: 1 }, [
      { $set: { discount: { $ifNull: ['$tierDiscount', 0] } } },
      condition({ $cond: [
        { $or: ['$subtotal', '$shippingFee', '$discount', '$total'].map(invalidMoney) }, true,
        { $ne: ['$total', { $subtract: [{ $add: ['$subtotal', '$shippingFee'] }, '$discount'] }] }
      ] })
    ]),
    check('order_refund_exceeds_paid_total', 'productorders', { refundMarked: 1, refundAmountVnd: 1, paid: 1, total: 1 }, [
      { $match: { refundMarked: true, refundAmountVnd: { $exists: true } } },
      condition({ $or: [invalidMoney('$refundAmountVnd'), invalidMoney('$total'),
        { $ne: ['$paid', true] }, { $gt: ['$refundAmountVnd', '$total'] }] })
    ]),
    orderRefundReconciliation(),
    check('faulty_claim_split_mismatch', 'faultyproductclaims',
      { status: 1, unitPriceVnd: 1, unitDiscountVnd: 1, quantity: 1, refundAmountVnd: 1, compensationAmountVnd: 1 }, [
        { $match: { status: 'REFUND_APPROVED', unitDiscountVnd: { $exists: true }, compensationAmountVnd: { $exists: true } } },
        condition({ $cond: [
          { $or: [...['$unitPriceVnd', '$unitDiscountVnd', '$quantity', '$refundAmountVnd', '$compensationAmountVnd'].map(invalidMoney),
            { $lt: ['$quantity', 1] }, { $gt: ['$unitDiscountVnd', '$unitPriceVnd'] }] }, true,
          { $or: [
            { $ne: ['$refundAmountVnd', { $multiply: ['$quantity', { $subtract: ['$unitPriceVnd', '$unitDiscountVnd'] }] }] },
            { $ne: ['$compensationAmountVnd', { $multiply: ['$quantity', '$unitDiscountVnd'] }] }
          ] }
        ] })
      ]),
    check('product_invalid_stock_balance', 'products', { stockOnHand: 1, quantityHeld: 1 }, [
      condition({ $or: [invalidMoney('$stockOnHand'), invalidMoney('$quantityHeld'), { $gt: ['$quantityHeld', '$stockOnHand'] }] })
    ]),
    stockHoldReconciliation(),
    check('grooming_pet_count_outside_contract', 'groomingappointments', { pets: 1 }, [
      { $set: { count: { $size: asArray('$pets') } } },
      condition({ $or: [{ $lt: ['$count', 1] }, { $gt: ['$count', 10] }] })
    ]),
    check('sessions_expired_observation', 'authsessions', { expiresAt: 1 }, [
      { $match: { expiresAt: { $lt: asOf } } }
    ], { severity: 'observation' }),
    ...schedulingChecks(asOf)
  ];
}

export async function inspectDataIntegrity(db, { maxRows = 1000, maxTimeMS = 1500, totalTimeMS = 30000, asOf = new Date() } = {}) {
  if (![maxRows, maxTimeMS, totalTimeMS].every(n => Number.isSafeInteger(n) && n > 0)
    || maxRows > 10000 || maxTimeMS > 5000 || totalTimeMS > 60000 || !Number.isFinite(+asOf) || !(asOf instanceof Date))
    throw new TypeError('Invalid audit limits');
  const deadline = performance.now() + totalTimeMS;
  const inspections = rules(asOf);
  const sources = [...new Set(inspections.flatMap(({ source, depends }) => [source, ...depends]))];
  const names = new Set((await db.listCollections({ name: { $in: sources } }, {
    nameOnly: true, maxTimeMS: totalTimeMS, timeoutMS: totalTimeMS
  }).toArray()).map(row => row.name));
  const checks = [];
  const session = db.client.startSession({ snapshot: true });
  try {
    for (const { id, source, project, stages, depends, unit, severity } of inspections) {
      const entry = { id, source, unit, severity };
      const missingCollections = [source, ...depends].filter(name => !names.has(name));
      const remaining = Math.floor(deadline - performance.now());
      if (missingCollections.length) {
        checks.push({ ...entry, status: 'NOT_AVAILABLE', missingCollections });
      } else if (remaining <= 0) {
        checks.push({ ...entry, status: 'BUDGET_EXHAUSTED' });
      } else {
        try {
          const operationBudget = Math.min(maxTimeMS, remaining);
          const [row] = await db.collection(source).aggregate([
            { $sort: { _id: 1 } }, { $limit: maxRows + 1 },
            { $project: project },
            { $facet: {
              sample: [{ $count: 'count' }],
              affected: [{ $limit: maxRows }, ...stages, { $count: 'count' }]
            } }
          ], { session, allowDiskUse: false, maxTimeMS: operationBudget, timeoutMS: operationBudget }).toArray();
          const sample = row?.sample[0]?.count ?? 0;
          checks.push({ ...entry, status: sample > maxRows ? 'TRUNCATED' : 'CHECKED',
            sampled: Math.min(sample, maxRows), affected: row?.affected[0]?.count ?? 0 });
        } catch (error) {
          checks.push({ ...entry, status: 'UNAVAILABLE', code: Number.isSafeInteger(error.code) ? error.code : null });
        }
      }
    }
  } finally {
    await session.endSession();
  }
  return { asOf: asOf.toISOString(), snapshot: true, readOnly: true, maxRows, maxTimeMS, totalTimeMS, checks };
}
