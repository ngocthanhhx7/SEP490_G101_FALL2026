// Normalize authoritative sources to a common, allowlisted projection before aggregating.
const or = (...expressions) => ({ $or: expressions });
const and = (...expressions) => ({ $and: expressions });
const eq = (a, b) => ({ $eq: [a, b] });
const inSet = (value, values) => ({ $in: [value, values] });
const coalesce = (...values) => ({ $ifNull: values });
const str = value => ({ $convert: { input: value, to: 'string', onError: null, onNull: null } });
const oid = value => ({ $convert: { input: value, to: 'objectId', onError: null, onNull: null } });
const date = value => ({ $convert: { input: value, to: 'date', onError: null, onNull: null } });
const present = value => ({ $ne: [coalesce(value, null), null] });
const choose = (condition, yes, no) => ({ $cond: [condition, yes, no] });
const money = value => choose({ $isNumber: value }, and(
  { $gte: [value, 0] }, { $lte: [value, Number.MAX_SAFE_INTEGER] }, eq(value, { $trunc: value })
), false);
const id = prefix => ({ $concat: [prefix + ':', str('$_id')] });
const range = (field, bounds) => ({ $match: { [field]: bounds } });
const serviceScope = { orderId: null, productOrderId: null };
const join = (from, localField, as, fields) => [
  { $lookup: { from, localField, foreignField: '_id', as, pipeline: [{ $project: fields }] } },
  { $set: { [as]: { $arrayElemAt: ['$' + as, 0] } } }
];
const bookingFields = { bookingCode: 1, code: 1, customerId: 1 };
const appointmentFields = { code: 1, customerId: 1 };
const basket = '$counterReceiptId';
const paymentVerified = inSet('$state', ['VERIFIED', 'COUNTER_VERIFIED']);
const lateVerified = and(eq('$state', 'RECONCILIATION_REQUIRED'), present('$verifiedAt'),
  present('$providerTransactionReference'), or(present('$lateRefundId'),
    eq('$reconcileReason', 'COUNTER_CASH_PENDING')));
const paid = or(paymentVerified, lateVerified);
const paymentAmount = choose(and(paymentVerified, present(basket)), '$counterTotalVnd', '$receiptMoney.amountVnd');
const paymentState = choose(paid, 'PAID', choose(eq('$reconcileReason', 'PROVIDER_PAYMENT_NOT_SUCCESSFUL'), 'FAILED', 'RECONCILIATION_REQUIRED'));
const appointmentId = coalesce('$appointmentId', '$groomingAppointmentId', null);
const base = (prefix, at, state, extra = {}) => ({ $project: {
  _id: 0, id: id(prefix), at, state, bookingId: str('$bookingId'), appointmentId: str(appointmentId),
  customerId: str('$customerId'), ...extra
} });
const bookingCode = coalesce('$booking.bookingCode', '$booking.code', null);
const linkedBooking = join('bookings', 'bookingId', 'booking', bookingFields);
const linkedAppointment = join('groomingappointments', 'reportAppointmentId', 'appointment', appointmentFields);
const linkedPaymentAppointment = join('groomingappointments', 'reportAppointmentId', 'appointment', {
  ...appointmentFields, 'shopPayments.providerTransactionReference': 1
});
const serviceReference = coalesce(str('$counterReceiptId'), bookingCode, str('$bookingId'), '$appointment.code', str('$reportAppointmentId'), null);
const hasShopPayments = choose({ $isArray: '$shopPayments' }, { $gt: [{ $size: '$shopPayments' }, 0] }, false);
// A UC-60 successful VietQR receipt is authoritative in shopPayments. Only
// exclude an exact matching verified non-basket receipt, never late/refunded
// money or a counter prepayment for the same appointment.
const duplicateShopReceipt = and(eq('$state', 'VERIFIED'), eq('$provider', 'PAYOS'),
  eq(coalesce(basket, null), null), present('$providerTransactionReference'),
  { $ne: ['$providerTransactionReference', ''] },
  inSet('$providerTransactionReference', coalesce('$appointment.shopPayments.providerTransactionReference', [])));
const shopReceiptTotal = { $add: ['$shopPayments.amountVnd', '$reportTip'] };

// A successful counter basket receipt is one physical payment, even if the
// receiptMoney field is an allocation for the first booking in that basket.
export function reportSources(bounds) {
  return [
    { tab: 'bookings', collection: 'bookings', pipeline: [
      range('createdAt', bounds),
      base('booking', '$createdAt', '$state', {
        bookingId: str('$_id'), reference: coalesce('$bookingCode', '$code', str('$_id')),
        amountVnd: choose(money('$paymentSnapshot.amountVnd'), '$paymentSnapshot.amountVnd', null),
        serviceName: coalesce({ $arrayElemAt: ['$checkoutSnapshot.customerVisits.snapshots.serviceName', 0] }, null)
      })
    ] },
    { tab: 'visits', collection: 'visits', pipeline: [
      range('startAt', bounds), { $match: { state: { $ne: 'SUPERSEDED' } } },
      ...linkedBooking,
      base('visit', '$startAt', '$state', {
        reference: coalesce(bookingCode, str('$bookingId')), serviceName: '$snapshots.serviceName',
        customerId: str(coalesce('$customerId', '$booking.customerId')), sitterId: str('$sitterId'),
        endAt: '$endAt', closureOutcome: '$closureVerification.outcome',
        category: { $switch: { branches: [
          { case: or(eq('$state', 'COMPLETED'), and(eq('$state', 'STAFF_CLOSED'), eq('$closureVerification.outcome', 'SERVICE_PERFORMED'))), then: 'done' },
          { case: eq('$state', 'CANCELLED'), then: 'cancelled' },
          { case: inSet('$state', ['SCHEDULED', 'ASSIGNED']), then: 'notStarted' },
          { case: eq('$state', 'IN_PROGRESS'), then: 'inProgress' }
        ], default: 'other' } }
      })
    ] },
    { tab: 'appointments', collection: 'groomingappointments', pipeline: [
      range('slot.startAt', bounds),
      base('appointment', '$slot.startAt', '$status', { category: { $switch: { branches: [
        { case: inSet('$status', ['HANDED_BACK_PAID', 'CLOSED_NO_CHARGE']), then: 'done' },
        { case: eq('$status', 'CANCELLED'), then: 'cancelled' },
        { case: eq('$status', 'NO_SHOW'), then: 'noShow' }
      ], default: 'other' } } })
    ] },
    { tab: 'payments', collection: 'payments', pipeline: [
      range('receivedAt', bounds), { $match: { ...serviceScope, state: { $in: ['VERIFIED', 'COUNTER_VERIFIED', 'RECONCILIATION_REQUIRED'] } } },
      ...join('paymentintents', 'intentId', 'intent', { kind: 1, orderId: 1, bookingId: 1, customerId: 1, counterReceiptId: 1, groomingAppointmentId: 1 }),
      { $match: { 'intent.orderId': null, $or: [
        { bookingId: { $ne: null } }, { counterReceiptId: { $ne: null } },
        { groomingAppointmentId: { $ne: null } }, { 'intent.bookingId': { $ne: null } },
        { 'intent.kind': 'COUNTER_BOOKING' }, { 'intent.groomingAppointmentId': { $ne: null } }
      ] } },
      { $set: { bookingId: coalesce('$bookingId', '$intent.bookingId', null),
        counterReceiptId: coalesce('$counterReceiptId', '$intent.counterReceiptId', null),
        reportAppointmentId: coalesce('$groomingAppointmentId', '$intent.groomingAppointmentId', null) } },
      ...linkedBooking, ...linkedPaymentAppointment,
      { $match: { $expr: { $not: [duplicateShopReceipt] } } },
      base('payment', '$receivedAt', paymentState, {
        reference: serviceReference, customerId: str(coalesce('$customerId', '$intent.customerId', '$booking.customerId', '$appointment.customerId')),
        appointmentId: str('$reportAppointmentId'), method: '$provider', counter: present(basket),
        amountVnd: choose(and(eq('$receiptMoney.currency', 'VND'), money(paymentAmount)), paymentAmount, null),
        tipVnd: { $literal: 0 }, reconciliation: eq('$state', 'RECONCILIATION_REQUIRED')
      })
    ] },
    { tab: 'payments', collection: 'paymentintents', pipeline: [
      range('failedAt', bounds), { $match: { ...serviceScope, state: 'FAILED', provider: 'PAYOS',
        $or: [{ bookingId: { $ne: null } }, { kind: 'COUNTER_BOOKING' }] } },
      ...linkedBooking,
      base('failed', '$failedAt', { $literal: 'FAILED' }, {
        reference: coalesce(str('$counterReceiptId'), bookingCode, str('$bookingId')),
        customerId: str(coalesce('$customerId', '$booking.customerId')), method: '$provider',
        counter: present(basket), amountVnd: choose(and(eq('$currency', 'VND'), money('$amountVnd')), '$amountVnd', null),
        tipVnd: { $literal: 0 }
      })
    ] },
    { tab: 'payments', collection: 'groomingappointments', pipeline: [
      // UC-60 records one entry per collection, with service amount and tip
      // separate. Filter again after unwinding; a matching appointment does
      // not mean all of its historical receipts belong to the selected period.
      range('shopPayments.paidAt', bounds),
      { $match: { $expr: hasShopPayments } },
      { $unwind: { path: '$shopPayments', includeArrayIndex: 'reportShopIndex' } },
      range('shopPayments.paidAt', bounds),
      { $set: { reportTip: coalesce('$shopPayments.tipVnd', 0) } },
      base('shop-receipt', '$shopPayments.paidAt', { $literal: 'PAID' }, {
        // The writer appends receipts; an appointment + array position remains
        // unique across pages without exposing the bank reference/payment id.
        id: { $concat: ['shop-receipt:', str('$_id'), ':', str('$reportShopIndex')] },
        appointmentId: str('$_id'), reference: coalesce('$code', str('$_id')),
        method: '$shopPayments.method', tipVnd: choose(money('$reportTip'), '$reportTip', null),
        amountVnd: choose(and(money('$shopPayments.amountVnd'), money('$reportTip')),
          choose(money(shopReceiptTotal), shopReceiptTotal, null), null)
      })
    ] },
    { tab: 'payments', collection: 'groomingappointments', pipeline: [
      range('payment.paidAt', bounds),
      // Older aggregate records (also used by customer-tier legacyGroomingCharge)
      // include tip in amountVnd. Never read this summary when itemized receipts
      // exist, even when none of their dates fall in the selected range.
      { $match: { $expr: { $not: [hasShopPayments] } } },
      { $set: { reportPrepaid: choose(present('$prepaid'), '$prepaid.amountVnd', 0),
        reportTip: coalesce('$payment.tipVnd', 0) } },
      { $set: { reportAmount: choose(and(money('$payment.amountVnd'), money('$reportPrepaid')),
        { $subtract: ['$payment.amountVnd', '$reportPrepaid'] }, null) } },
      // The prepaid portion is already in payments.counterTotalVnd. Only a
      // separately recorded amount at hand-back is a second receipt.
      { $match: { $expr: or(eq('$reportAmount', null), { $gt: ['$reportAmount', 0] },
        { $lt: ['$reportAmount', 0] }, { $gt: ['$reportTip', 0] }) } },
      base('shop-payment', '$payment.paidAt', { $literal: 'PAID' }, {
        appointmentId: str('$_id'), reference: coalesce('$code', str('$_id')),
        method: '$payment.method', tipVnd: choose(money('$reportTip'), '$reportTip', null),
        amountVnd: choose(and(money('$reportAmount'), money('$reportTip'),
          { $gte: ['$reportAmount', '$reportTip'] }), '$reportAmount', null)
      })
    ] },
    { tab: 'refunds', collection: 'refunds', pipeline: [
      { $match: { ...serviceScope, $or: [
        { recordedAt: bounds }, { 'decision.decidedAt': bounds },
        { 'decision.decidedAt': { $gte: bounds.$gte.toISOString(), $lt: bounds.$lt.toISOString() } }
      ] } },
      { $match: { $or: [{ bookingId: { $ne: null } }, { appointmentId: { $ne: null } },
        { groomingAppointmentId: { $ne: null } }, { counterReceiptId: { $ne: null } }] } },
      { $set: { reportState: coalesce('$state', '$status'), reportAt: coalesce('$recordedAt', date('$decision.decidedAt')),
        reportAppointmentId: oid(appointmentId) } },
      { $match: { reportState: { $in: ['RECORDED', 'APPROVED', 'TRANSFER_PENDING', 'PAID'] }, reportAt: bounds } },
      ...linkedBooking, ...linkedAppointment,
      base('refund', '$reportAt', '$reportState', {
        reference: serviceReference, customerId: str(coalesce('$customerId', '$booking.customerId', '$appointment.customerId')),
        amountVnd: choose(and(eq(coalesce('$currency', '$money.currency', null), 'VND'), money('$amountVnd')), '$amountVnd', null),
        sourceType: '$sourceType', reason: coalesce('$reason', '$decision.reason', null)
      })
    ] }
  ];
}
