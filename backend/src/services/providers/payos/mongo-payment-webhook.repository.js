import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { createUnitOfWork } from '../../unit-of-work.service.js';
import { financeSourceModels } from '../../../models/finance-source.model.js';
import { assertFinanceSourceStorage } from '../../settlements/source-provisioning.js';
import { createDomainNotifications } from '../../notifications/domain-notifications.service.js';
import { paidLookupMatches, samePaymentAttempt } from '../../booking-proposals/booking-payment-expiry.service.js';
import { createProductOrderReceipts } from '../../product-sales/product-order-receipt.service.js';

// Called only after the provider signature verifier. Browser redirects cannot
// reach this repository, and a verified signature still must match server intent.
export function createMongoPaymentWebhookRepository({ connection, finance, getCounterCheckout, getGroomingHandBack }) {
  const unitOfWork = createUnitOfWork(connection);
  const notifications = createDomainNotifications({ connection });
  const orders = createProductOrderReceipts({ connection });
  const { FinanceSourceCommand: commands, FinanceSourceEvent: events } = financeSourceModels(connection);
  const col = name => connection.db.collection(name);
  const id = value => Types.ObjectId.isValid(value) ? new Types.ObjectId(value) : null;
  const lookupEventId = (orderCode, reference) => createHash('sha256')
    .update(JSON.stringify(['PAYOS_API_02', orderCode, reference])).digest('hex');
  async function retry(work) {
    for (let attempt = 0; ; attempt++) {
      try { return await unitOfWork.run(work); }
      catch (error) { if (error.code !== 11000 || attempt >= 3) throw error; }
    }
  }
  // JOB-03's authenticated API-02 result settles a still-held online booking
  // once per R3 26.3 and GBR-18. No synthetic bank reference, no price
  // recalculation, and no reopening of already expired bookings.
  async function settlePaidBooking({ booking: observed, intents, intent: observedIntent, remote, at }) {
    if (!finance || !paidLookupMatches(observedIntent, remote) || !Number.isFinite(+at)) return false;
    await assertFinanceSourceStorage(connection);
    const reference = remote.paidTransaction.reference;
    const eventId = lookupEventId(observedIntent.providerReference, reference);
    const key = 'payos:' + eventId;
    return retry(async session => {
      const booking = await col('bookings').findOne({ _id: observed._id, version: observed.version,
        state: 'AWAITING_PAYMENT', paymentState: 'UNPAID', paymentMode: 'PREPAY',
        createdChannel: { $ne: 'COUNTER' }, paymentDeadlineAt: { $lte: at } }, { session });
      if (!booking || booking.checkoutSnapshot?.policyVersion !== 'PWC-CHECKOUT-2026-10-30-v1'
        || booking.paymentSnapshot?.currency !== 'VND' || booking.paymentSnapshot.amountVnd !== remote.amount
        || !(booking.paymentDeadlineAt instanceof Date) || +booking.paymentDeadlineAt !== +observedIntent.expiresAt) return false;
      const fresh = await col('paymentintents').find({ bookingId: booking._id, provider: 'PAYOS' }, { session }).limit(20).toArray();
      if (fresh.length !== intents.length || fresh.some(row => !samePaymentAttempt(intents.find(before => String(before._id) === String(row._id)), row))) return false;
      const intent = fresh.find(row => String(row._id) === String(observedIntent._id));
      if (!intent || intent.kind || !paidLookupMatches(intent, remote)) return false;
      const visits = await col('visits').find({ bookingId: booking._id, _id: { $in: booking.visitIds ?? [] } },
        { session, projection: { state: 1 } }).limit(61).toArray();
      if (!visits.length || visits.length !== booking.visitIds.length || visits.some(row => row.state !== 'SCHEDULED')) return false;
      const receipts = await col('payments').find({ $or: [
        { bookingId: booking._id, state: { $in: ['VERIFIED', 'RECONCILIATION_REQUIRED'] } },
        { provider: 'PAYOS', providerTransactionReference: reference }
      ] }, { session }).limit(2).toArray();
      const prior = receipts[0];
      // A previously verified late IPN stays in reconciliation until a
      // matching API-02 result resolves it; unrelated or refunded receipts
      // block automatic settlement. Promote the same row, never add another.
      if (receipts.length && (receipts.length !== 1 || prior.state !== 'RECONCILIATION_REQUIRED'
        || prior.reconcileReason !== 'INTENT_EXPIRED' || prior.lateRefundId
        || String(prior.bookingId) !== String(booking._id) || String(prior.intentId) !== String(intent._id)
        || prior.provider !== 'PAYOS' || prior.providerTransactionReference !== reference
        || prior.receiptMoney?.amountVnd !== intent.amountVnd || prior.receiptMoney?.currency !== 'VND')) return false;
      if (await col('refunds').findOne({ bookingId: booking._id, sourceType: 'PAYOS_LATE_PAYMENT' }, { session })) return false;
      if (await commands.exists({ _id: key }).session(session)) return false;
      const paymentId = prior?._id ?? new Types.ObjectId();
      if (prior) {
        const changed = await col('payments').updateOne({ _id: paymentId, state: 'RECONCILIATION_REQUIRED', version: prior.version },
          { $set: { state: 'VERIFIED', verifiedAt: at }, $unset: { reconcileReason: '' }, $inc: { version: 1 } }, { session });
        if (!changed.matchedCount) throw new Error('Reconciliation receipt changed');
      } else {
        await col('payments').insertOne({ _id: paymentId, bookingId: booking._id, intentId: intent._id, provider: 'PAYOS',
          providerEventId: eventId, providerTransactionReference: reference, state: 'VERIFIED',
          receiptMoney: { amountVnd: intent.amountVnd, currency: 'VND' }, receivedAt: at, verifiedAt: at,
          version: 0, storageContractVersion: 1 }, { session });
      }
      const changed = await col('paymentintents').updateOne({ _id: intent._id, version: intent.version, state: 'PENDING' },
        { $set: { state: 'PAID', paidAt: at, paymentLinkId: remote.paymentLinkId }, $inc: { version: 1 } }, { session });
      if (!changed.matchedCount) throw new Error('Payment intent transition lost its guard');
      const updated = await finance.touch(booking, session, { state: 'DISPATCH_PENDING', paymentState: 'PAID' });
      await finance.enqueue(updated, session);
      await events.create([{ _id: key, type: 'PaymentVerified', bookingId: String(booking._id),
        resourceId: String(paymentId), actorId: null, at }], { session });
      await notifications.payment({ eventId: key, booking, reconciliation: false }, session);
      await commands.create([{ _id: key, fingerprint: eventId, result: { status: 'APPLIED' }, createdAt: at }], { session });
      return true;
    });
  }
  async function recordLatePayment({ eventId, receipt, decision }) {
    const at = new Date(receipt.receivedAt), intentId = id(decision.intentId);
    const reference = receipt.providerTransactionReference;
    if (!intentId || !reference || receipt.providerCode !== '00' || receipt.currency !== 'VND'
      || !Number.isSafeInteger(receipt.amountVnd) || receipt.amountVnd <= 0 || !Number.isFinite(+at)) return null;
    const key = 'payos:' + eventId;
    const transactionHash = createHash('sha256').update(reference).digest('hex');
    const transactionKey = 'payos-late:' + transactionHash;
    return retry(async session => {
      const intent = await col('paymentintents').findOne({ _id: intentId, provider: 'PAYOS' }, { session });
      if (!intent || !['PENDING', 'EXPIRED'].includes(intent.state) || !(intent.expiresAt instanceof Date) || intent.expiresAt > at
        || intent.providerReference !== receipt.providerOrderCode || intent.currency !== 'VND'
        || (intent.paymentLinkId && intent.paymentLinkId !== receipt.providerPaymentLinkId)) return null;
      if (await commands.exists({ _id: { $in: [key, transactionKey] } }).session(session)) return { status: 'DUPLICATE' };
      const counterBooking = intent.kind === 'COUNTER_BOOKING';
      const booking = intent.bookingId ? await col('bookings').findOne({ _id: intent.bookingId }, { session }) : null;
      if (counterBooking ? !intent.counterReceiptId || (!intent.bookingId && !intent.groomingAppointmentId) : !booking) return null;
      const alreadyRecorded = await col('payments').findOne({ provider: 'PAYOS', providerTransactionReference: reference },
        { session, projection: { _id: 1 } });
      if (alreadyRecorded) return { status: 'DUPLICATE' };
      const waitingOnline = !counterBooking && intent.state === 'PENDING'
        && booking.state === 'AWAITING_PAYMENT' && booking.paymentState === 'UNPAID' && booking.paymentDeadlineAt <= at;
      const waitingCounter = counterBooking && intent.state === 'PENDING';
      const waitingPending = waitingOnline || waitingCounter;
      if (!counterBooking && !waitingOnline && !(intent.state === 'EXPIRED' && booking.state === 'PAYMENT_EXPIRED')) return null;
      const paymentId = new Types.ObjectId();
      const bookingId = booking?._id ?? null;
      const reason = 'INTENT_EXPIRED';
      const result = { status: 'RECONCILIATION_REQUIRED', reason };
      await col('payments').insertOne({ _id: paymentId, bookingId, intentId, provider: 'PAYOS', providerEventId: eventId,
        providerTransactionReference: reference, state: 'RECONCILIATION_REQUIRED', reconcileReason: reason,
        ...(counterBooking && { counterReceiptId: intent.counterReceiptId }),
        ...(!waitingPending && { lateRefundId: transactionKey }), receiptMoney: { amountVnd: receipt.amountVnd, currency: 'VND' },
        receivedAt: at, verifiedAt: at, version: 0, storageContractVersion: 1 }, { session });
      if (waitingOnline) await finance.touch(booking, session);
      else if (!waitingCounter) await col('refunds').insertOne({ _id: transactionKey, bookingId, paymentId, customerId: booking?.customerId ?? intent.customerId,
        ...(counterBooking && { counterReceiptId: intent.counterReceiptId, groomingAppointmentId: intent.groomingAppointmentId ?? null }),
        sourceType: 'PAYOS_LATE_PAYMENT', sourceRef: { type: 'PAYMENT_INTENT', id: String(intentId) },
        state: 'RECORDED', currency: 'VND', amountVnd: receipt.amountVnd,
        providerTransactionReference: reference,
        reason: 'Thanh toán payOS đến sau hạn. Kế toán hoàn đủ khoản đã nhận.', recordedAt: at }, { session });
      await events.create([{ _id: key, type: 'PaymentReconciliationRequired',
        bookingId: bookingId ? String(bookingId) : null, resourceId: String(paymentId), actorId: null, at }], { session });
      await commands.create([{ _id: transactionKey, fingerprint: transactionHash, result, createdAt: at },
        { _id: key, fingerprint: createHash('sha256').update(JSON.stringify(receipt)).digest('hex'), result, createdAt: at }], { session, ordered: true });
      await notifications.payment({ eventId: key, booking, reconciliation: true }, session);
      return result;
    });
  }
  return Object.freeze({
    settlePaidBooking,
    async findPaymentIntentByProviderReference(providerReference) {
      const intent = await col('paymentintents').findOne({ provider: 'PAYOS', providerReference });
      // A reference that is no booking's may be a prepaid product order's payment link.
      if (!intent) return orders.findIntent(providerReference);
      if (intent.kind === 'COUNTER_BOOKING' || intent.kind === 'GROOMING_PAYMENT') return { kind: intent.kind, id: String(intent._id),
        version: intent.version, state: intent.state, providerReference, amountVnd: intent.amountVnd,
        currency: intent.currency, expiresAt: intent.expiresAt, bookingState: 'AWAITING_PAYMENT' };
      const booking = await col('bookings').findOne({ _id: intent.bookingId });
      return { id: String(intent._id), version: intent.version, state: intent.state, providerReference,
        amountVnd: intent.amountVnd, currency: intent.currency, expiresAt: intent.expiresAt,
        bookingState: booking?.state };
    },
    async recordWebhookOutcome({ eventId, receipt, decision }) {
      await assertFinanceSourceStorage(connection);
      if (decision.kind === 'GROOMING_PAYMENT') {
        const groomingHandBack = getGroomingHandBack?.();
        if (groomingHandBack) return groomingHandBack.recordVietQrWebhook({ eventId, receipt, decision });
      }
      const counter = decision.kind === 'COUNTER_BOOKING' ? getCounterCheckout?.() : null;
      if (decision.type === 'RECONCILE' && decision.kind !== 'PRODUCT_ORDER' && decision.kind !== 'GROOMING_PAYMENT' && decision.reason === 'INTENT_EXPIRED') {
        if (counter?.settleLateWebhook) {
          const settled = await counter.settleLateWebhook({ eventId, receipt, decision });
          if (settled) return settled;
        }
        const late = await recordLatePayment({ eventId, receipt, decision });
        if (late) return late;
      }
      if (counter) return counter.recordPayment({ eventId, receipt, decision });
      const key = `payos:${eventId}`;
      const fingerprint = createHash('sha256').update(JSON.stringify(receipt)).digest('hex');
      return retry(async session => {
        if (await commands.exists({ _id: key }).session(session)) return { status: 'DUPLICATE' };
        if (decision.kind === 'PRODUCT_ORDER') {
          // A prepaid product order: the receipt lives on the order. Dedupe, event and command are shared with bookings.
          const at = new Date(receipt.receivedAt);
          const result = await orders.apply({ session, decision, receipt, at });
          if (result.status === 'DUPLICATE') return result;
          const reconcile = result.status === 'RECONCILIATION_REQUIRED';
          await events.create([{ _id: key, type: reconcile ? 'PaymentReconciliationRequired' : 'PaymentVerified',
            bookingId: null, resourceId: result.orderId, actorId: null, at }], { session });
          // A payment that did not go through is not the shop's problem; only money that cannot be placed is.
          if (reconcile && result.reason !== 'PROVIDER_PAYMENT_NOT_SUCCESSFUL') {
            await notifications.payment({ eventId: key, booking: null, reconciliation: true }, session);
          }
          const stored = reconcile ? { status: result.status, reason: result.reason } : { status: result.status };
          await commands.create([{ _id: key, fingerprint, result: stored, createdAt: at }], { session });
          return stored;
        }
        // The same bank reference arriving with a changed envelope is retained
        // for reconciliation, never applied as another payment.
        const previous = receipt.providerTransactionReference ? await col('payments').findOne({ provider: 'PAYOS',
          providerTransactionReference: receipt.providerTransactionReference }, { session }) : null;
        const intentId = id(decision.intentId);
        const intent = intentId ? await col('paymentintents').findOne({ _id: intentId, provider: 'PAYOS' }, { session }) : null;
        const booking = intent ? await col('bookings').findOne({ _id: intent.bookingId }, { session }) : null;
        const at = new Date(receipt.receivedAt);
        // A signed IPN arriving after API-02 settled the exact bank transfer is
        // a replay, not a second payment. Mismatched envelopes still reconcile.
        if (previous?.state === 'VERIFIED' && intent && booking && receipt.providerCode === '00'
          && String(previous.intentId) === String(intent._id) && String(previous.bookingId) === String(booking._id)
          && intent.providerReference === receipt.providerOrderCode && previous.receiptMoney?.amountVnd === receipt.amountVnd
          && previous.receiptMoney?.currency === receipt.currency
          && (!intent.paymentLinkId || intent.paymentLinkId === receipt.providerPaymentLinkId)
          && await commands.exists({ _id: 'payos:' + lookupEventId(intent.providerReference, receipt.providerTransactionReference) }).session(session))
          return { status: 'DUPLICATE' };
        const failedAttempt = decision.type === 'MARK_FAILED';
        let reason = decision.type === 'RECONCILE' ? decision.reason : null;
        if (!reason && booking?.checkoutSnapshot?.policyVersion === 'PWC-CHECKOUT-2026-10-30-v1' &&
          (booking.paymentSnapshot?.currency !== 'VND' || booking.paymentSnapshot.amountVnd !== intent?.amountVnd || booking.paymentMode !== 'PREPAY'))
          reason = 'BOOKING_PAYMENT_SNAPSHOT_MISMATCH';
        if (!reason && (previous || !intent || !booking || intent.version !== decision.expectedIntentVersion
          || intent.state !== 'PENDING' || booking.state !== 'AWAITING_PAYMENT'
          || intent.providerReference !== receipt.providerOrderCode || intent.amountVnd !== receipt.amountVnd
          || intent.currency !== 'VND' || receipt.currency !== 'VND' || !(intent.expiresAt instanceof Date)
          || !Number.isFinite(at.getTime()) || at >= intent.expiresAt
          || (failedAttempt ? receipt.providerCode === '00' : receipt.providerCode !== '00' || !receipt.providerTransactionReference)
          || !Number.isSafeInteger(intent.amountVnd) || intent.amountVnd <= 0)) {
          reason = previous ? 'REFERENCE_ALREADY_RECORDED' : 'INTENT_CHANGED_DURING_WEBHOOK';
        }
        if (!reason && await col('payments').findOne({ bookingId: booking._id, state: 'VERIFIED' }, { session })) reason = 'BOOKING_ALREADY_PAID';
        if (!reason && failedAttempt) {
          const changed = await col('paymentintents').updateOne({ _id: intentId, version: intent.version, state: 'PENDING' },
            { $set: { state: 'FAILED', failedAt: at }, $inc: { version: 1 } }, { session });
          if (!changed.matchedCount) throw new Error('Payment intent transition lost its guard');
          const result = { status: 'APPLIED' };
          await events.create([{ _id: key, type: 'PaymentAttemptFailed', bookingId: String(booking._id),
            resourceId: String(intentId), actorId: null, at }], { session });
          await commands.create([{ _id: key, fingerprint, result, createdAt: at }], { session });
          return result;
        }
        const paymentId = new Types.ObjectId();
        await col('payments').insertOne({ _id: paymentId, bookingId: booking?._id ?? null, intentId,
          provider: 'PAYOS', providerEventId: eventId, providerTransactionReference: receipt.providerTransactionReference,
          state: reason ? 'RECONCILIATION_REQUIRED' : 'VERIFIED', receiptMoney: { amountVnd: receipt.amountVnd, currency: receipt.currency },
          ...(reason ? { reconcileReason: reason } : { verifiedAt: at }), receivedAt: at, version: 0, storageContractVersion: 1 }, { session });
        if (!reason) {
          const changed = await col('paymentintents').updateOne({ _id: intentId, version: intent.version, state: 'PENDING' },
            { $set: { state: 'PAID', paidAt: at }, $inc: { version: 1 } }, { session });
          if (!changed.matchedCount) throw new Error('Payment intent transition lost its guard');
          const updated = await finance.touch(booking, session, { paymentState: 'PAID',
            ...(booking.checkoutSnapshot?.policyVersion === 'PWC-CHECKOUT-2026-10-30-v1' ? { state: 'DISPATCH_PENDING' } : {}) });
          await finance.enqueue(updated, session);
        } else if (booking) {
          // Reconciliation receipts serialize with every earning source write too.
          await finance.touch(booking, session);
        }
        await events.create([{ _id: key, type: reason ? 'PaymentReconciliationRequired' : 'PaymentVerified',
          bookingId: booking ? String(booking._id) : null, resourceId: String(paymentId), actorId: null, at }], { session });
        await notifications.payment({ eventId: key, booking, reconciliation: Boolean(reason) }, session);
        const result = reason ? { status: 'RECONCILIATION_REQUIRED', reason } : { status: 'APPLIED' };
        await commands.create([{ _id: key, fingerprint, result, createdAt: at }], { session });
        return result;
      });
    }
  });
}
