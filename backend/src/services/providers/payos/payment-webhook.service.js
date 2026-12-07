import { createHash } from 'node:crypto';

const PROVIDER = 'PAYOS';
const SUCCESS_CODE = '00';
const EXPECTED_CURRENCY = 'VND';

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asDate(value) {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function canonicalOrderCode(value) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const numericValue = Number(value);
  return Number.isSafeInteger(numericValue) && numericValue > 0 ? String(numericValue) : null;
}

function safeIdentityValue(value) {
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return value;
  return value === undefined ? null : `[invalid:${typeof value}]`;
}

function createEventId(data) {
  // Only include stable payment identifiers. Do not persist the raw webhook or bank fields.
  const identity = Object.fromEntries([
    'orderCode', 'reference', 'amount', 'currency', 'code', 'paymentLinkId', 'transactionDateTime'
  ].map(key => [key, safeIdentityValue(data[key])]));
  return createHash('sha256').update(JSON.stringify([PROVIDER, identity])).digest('hex');
}

function makeReceipt({ data, eventId, orderCode, receivedAt }) {
  const transactionReference = typeof data.reference === 'string' && data.reference.trim()
    ? data.reference.trim() : null;
  // payOS documents a timezone-less transactionDateTime sample; preserve its value
  // verbatim until the provider's timezone semantics are confirmed.
  const providerTransactionDateTime = typeof data.transactionDateTime === 'string'
    && data.transactionDateTime.trim() ? data.transactionDateTime.trim() : null;

  return {
    eventId,
    provider: PROVIDER,
    providerOrderCode: orderCode,
    providerTransactionReference: transactionReference,
    ...(typeof data.paymentLinkId === 'string' && data.paymentLinkId.trim() && { providerPaymentLinkId: data.paymentLinkId.trim() }),
    amountVnd: Number.isSafeInteger(data.amount) ? data.amount : null,
    currency: typeof data.currency === 'string' ? data.currency : null,
    providerCode: typeof data.code === 'string' ? data.code : null,
    providerTransactionDateTime,
    receivedAt: receivedAt.toISOString()
  };
}

// A prepaid product order is paid through the same webhook as a booking. Its intent says `kind: 'PRODUCT_ORDER'` and
// reports `orderState` instead of `bookingState`; a booking intent has no kind and is handled exactly as before.
const isOrderIntent = intent => intent?.kind === 'PRODUCT_ORDER';
const kindOf = intent => (
  isOrderIntent(intent) || intent?.kind === 'COUNTER_BOOKING' || intent?.kind === 'GROOMING_PAYMENT'
    ? { kind: intent.kind }
    : {}
);

function reconcile(reason, intent) {
  return {
    ...kindOf(intent),
    type: 'RECONCILE',
    reason,
    intentId: intent?.id === undefined || intent?.id === null ? null : String(intent.id),
    expectedIntentVersion: Number.isSafeInteger(intent?.version) ? intent.version : null
  };
}

function classifyReceipt({ data, orderCode, receipt, intent, receivedAt }) {
  if (!orderCode) return reconcile('INVALID_ORDER_CODE');
  if (!intent) return reconcile('UNKNOWN_REFERENCE');
  if (canonicalOrderCode(intent.providerReference) !== orderCode) return reconcile('REFERENCE_MISMATCH', intent);
  if (!Number.isSafeInteger(data.amount) || data.amount <= 0) return reconcile('INVALID_AMOUNT', intent);
  if (data.currency !== EXPECTED_CURRENCY) return reconcile('CURRENCY_MISMATCH', intent);
  const successful = data.code === SUCCESS_CODE;
  const allowsFailedAttempt = !isOrderIntent(intent) && intent.kind !== 'COUNTER_BOOKING';
  if (!successful && (!allowsFailedAttempt || !/^\d{2}$/u.test(receipt.providerCode ?? '')))
    return reconcile('PROVIDER_PAYMENT_NOT_SUCCESSFUL', intent);
  if (successful && !receipt.providerTransactionReference) return reconcile('TRANSACTION_REFERENCE_MISSING', intent);
  if (intent.state !== 'PENDING') {
    return reconcile(intent.state === 'EXPIRED' ? 'INTENT_EXPIRED' : 'INTENT_NOT_PENDING', intent);
  }
  if (isOrderIntent(intent)) {
    // An order is payable until it is cancelled: a result that reaches us after the payment deadline but before the
    // expiry job cancelled the order still counts (R3 JOB-04 asks payOS before cancelling). A cancelled order is never reopened.
    if (intent.orderState !== 'AWAITING_PAYMENT') return reconcile('ORDER_NOT_PAYABLE', intent);
  } else if (intent.bookingState !== 'AWAITING_PAYMENT') {
    return reconcile(intent.bookingState === 'CANCELLED' || intent.bookingState === 'CLOSED'
      ? 'BOOKING_NOT_PAYABLE' : 'BOOKING_NOT_AWAITING_PAYMENT', intent);
  }
  if (!Number.isSafeInteger(intent.amountVnd) || intent.amountVnd <= 0) {
    return reconcile('INTENT_AMOUNT_UNAVAILABLE', intent);
  }
  const expiresAt = asDate(intent.expiresAt);
  // A verified late transfer must be refunded for the amount actually received,
  // even when it differs from the amount the customer was asked to pay.
  if (successful && !isOrderIntent(intent) && intent.currency === EXPECTED_CURRENCY && expiresAt && receivedAt >= expiresAt) {
    return reconcile('INTENT_EXPIRED', intent);
  }
  if (data.amount !== intent.amountVnd) return reconcile('AMOUNT_MISMATCH', intent);
  if (intent.currency !== EXPECTED_CURRENCY) return reconcile('INTENT_CURRENCY_UNAVAILABLE', intent);

  if (!isOrderIntent(intent)) {
    if (!expiresAt) return reconcile('INTENT_EXPIRY_UNAVAILABLE', intent);
    // Owner decision: a callback received at/after expiry requires reconciliation,
    // even when the signed provider transaction time is before the deadline.
    if (receivedAt >= expiresAt) return reconcile('INTENT_EXPIRED', intent);
  }
  if (intent.id === undefined || intent.id === null || String(intent.id).length === 0) {
    return reconcile('INTENT_ID_UNAVAILABLE', intent);
  }
  if (!Number.isSafeInteger(intent.version) || intent.version < 0) {
    return reconcile('INTENT_VERSION_UNAVAILABLE', intent);
  }

  return {
    ...kindOf(intent),
    type: successful ? 'MARK_PAID' : 'MARK_FAILED',
    intentId: String(intent.id),
    expectedIntentVersion: intent.version,
    expectedIntentState: 'PENDING',
    expectedBookingState: 'AWAITING_PAYMENT',
    expectedExpiresAt: expiresAt ? expiresAt.toISOString() : null
  };
}

function makeOutboxEvent({ receipt, decision }) {
  const verified = decision.type === 'MARK_PAID';
  return {
    eventId: receipt.eventId,
    logicalOperationId: receipt.eventId,
    type: verified ? 'PaymentVerified' : decision.type === 'MARK_FAILED' ? 'PaymentAttemptFailed' : 'PaymentReconciliationRequired',
    aggregateId: decision.intentId ?? null,
    // The repository uses this precondition for its atomic write and assigns the committed
    // aggregate version when it serializes the final outbox envelope.
    expectedAggregateVersion: decision.expectedIntentVersion ?? null,
    occurredAt: receipt.receivedAt,
    payload: {
      schemaVersion: 1,
      receiptEventId: receipt.eventId,
      provider: receipt.provider,
      providerOrderCode: receipt.providerOrderCode,
      amountVnd: receipt.amountVnd,
      currency: receipt.currency,
      ...(decision.type === 'RECONCILE' ? { reason: decision.reason } : {})
    }
  };
}

function formatRepositoryResult(result, decision) {
  if (!isRecord(result)) throw new TypeError('Webhook repository returned an invalid result');
  if (result.status === 'DUPLICATE') return { status: 'DUPLICATE' };
  if (result.status === 'RECONCILIATION_REQUIRED') {
    return {
      status: 'RECONCILIATION_REQUIRED',
      reason: typeof result.reason === 'string' ? result.reason : decision.reason ?? 'INTENT_CHANGED_DURING_WEBHOOK'
    };
  }
  if (result.status === 'APPLIED' && (decision.type === 'MARK_PAID'
    || (decision.kind === 'COUNTER_BOOKING' && decision.type === 'RECONCILE' && decision.reason === 'INTENT_EXPIRED'))) {
    return { status: 'PAYMENT_VERIFIED' };
  }
  if (result.status === 'APPLIED' && decision.type === 'MARK_FAILED') return { status: 'PAYMENT_FAILED' };
  throw new TypeError('Webhook repository returned an unsupported outcome');
}

/**
 * Creates an isolated payOS webhook processor.
 *
 * provider.verifyWebhook(body) must use the server-side payOS verifier and return its signed `data`.
 * repository.recordWebhookOutcome(...) must atomically dedupe eventId and persist either the receipt
 * plus conditional payment transition, or a reconciliation record, and the supplied outboxEvent.
 * The adapter must turn the event intent into the P01 envelope (including committed aggregate version)
 * and write PaymentVerified or PaymentReconciliationRequired in that same transaction. For MARK_PAID
 * it must recheck the expected version/state, booking state, and expiry in that same transaction;
 * a failed precondition must select `reconciliationEvent`, persist reconciliation and that event,
 * instead of applying payment. The receipt eventId is the dedupe key for both outcome choices.
 * Lookup results use the normalized fields documented by this port; no database schema is assumed.
 */
export function createPayosPaymentWebhookService({ provider, repository, clock = () => new Date() } = {}) {
  if (typeof provider?.verifyWebhook !== 'function'
    || typeof repository?.findPaymentIntentByProviderReference !== 'function'
    || typeof repository?.recordWebhookOutcome !== 'function'
    || typeof clock !== 'function') {
    throw new TypeError('A verified payOS provider, payment repository, and clock are required');
  }

  async function processVerifiedData(data) {
    if (!isRecord(data)) throw new TypeError('payOS verifier must return signed webhook data');
    const receivedAt = asDate(clock());
    if (!receivedAt) throw new TypeError('Webhook clock must return a valid date');

    const orderCode = canonicalOrderCode(data.orderCode);
    const eventId = createEventId(data);
    const receipt = makeReceipt({ data, eventId, orderCode, receivedAt });
    const intent = orderCode
      ? await repository.findPaymentIntentByProviderReference(orderCode)
      : null;
    const decision = classifyReceipt({ data, orderCode, receipt, intent, receivedAt });
    const outboxEvent = makeOutboxEvent({ receipt, decision });
    const reconciliationEvent = decision.type === 'MARK_PAID'
      ? makeOutboxEvent({ receipt, decision: { ...decision, type: 'RECONCILE', reason: 'INTENT_CHANGED_DURING_WEBHOOK' } })
      : null;
    const result = await repository.recordWebhookOutcome({
      eventId, receipt, decision, outboxEvent,
      ...(reconciliationEvent ? { reconciliationEvent } : {})
    });

    return formatRepositoryResult(result, decision);
  }

  return Object.freeze({
    async handleWebhook(body) {
      // Invalid signatures propagate from the provider verifier before the repository is touched.
      return processVerifiedData(await provider.verifyWebhook(body));
    },
    // The same processing for payment data that was verified some other way: the signed payOS status lookup the
    // product-order expiry job makes before it cancels an unpaid order (R3 JOB-04).
    handleVerifiedPayment: processVerifiedData
  });
}
