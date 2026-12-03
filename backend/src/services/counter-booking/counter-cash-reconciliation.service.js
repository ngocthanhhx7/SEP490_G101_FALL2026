import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { COUNTER_PAYOS_CASH_SWITCH } from '../../constants/payment-reconciliation.js';
import { financeSourceModels } from '../../models/finance-source.model.js';
import { digest, fail } from '../../validators/pet-care.validator.js';
import { createDomainNotifications } from '../notifications/domain-notifications.service.js';
import { createUnitOfWork } from '../unit-of-work.service.js';

const WAITING = 'COUNTER_CASH_PENDING';
const REPLACED = 'COUNTER_CASH_REPLACED';
const EXPIRED = 'COUNTER_CASH_EXPIRED';
const PAID_BY_VIETQR = 'COUNTER_VIETQR_ALREADY_PAID';
const fallbackFilter = { kind: 'COUNTER_BOOKING', provider: 'PAYOS', state: 'RECONCILIATION_REQUIRED',
  reconcileReason: COUNTER_PAYOS_CASH_SWITCH };

function receivedTransfers(intent) {
  return { intentId: intent._id, provider: 'PAYOS', state: 'RECONCILIATION_REQUIRED',
    reconcileReason: { $in: [WAITING, REPLACED, EXPIRED, PAID_BY_VIETQR, 'INTENT_NOT_PENDING', 'INTENT_CHANGED_DURING_WEBHOOK'] },
    providerTransactionReference: { $type: 'string', $ne: '' },
    'receiptMoney.currency': 'VND', 'receiptMoney.amountVnd': { $gt: 0 } };
}

export function createCounterCashReconciliation(connection) {
  const { FinanceSourceCommand: Command, FinanceSourceEvent: Event } = financeSourceModels(connection);
  const notifications = createDomainNotifications({ connection });
  const uow = createUnitOfWork(connection);
  const intents = connection.db.collection('paymentintents');
  const payments = connection.db.collection('payments');
  const refunds = connection.db.collection('refunds');

  // All three writers touch the original intent. A competing transaction retries from a fresh snapshot.
  async function lock(intent, session, fields = {}) {
    const changed = await intents.updateOne({ _id: intent._id, state: intent.state, version: intent.version },
      { $set: fields, $inc: { version: 1 } }, { session });
    if (changed.matchedCount !== 1) fail('INTENT_CHANGED_DURING_WEBHOOK', 'Counter payment intent changed', 409);
  }

  async function refundTransfer(intent, payment, reason, at, session) {
    if (!Number.isSafeInteger(payment.receiptMoney.amountVnd)) return false;
    const reference = payment.providerTransactionReference;
    const identity = { counterReceiptId: intent.counterReceiptId, providerTransactionReference: reference, sourceType: 'PAYOS_LATE_PAYMENT' };
    const key = 'counter-vietqr-refund:' + digest([intent.counterReceiptId, reference]);
    const message = reason === REPLACED ? 'Đã thu tiền mặt cho giỏ. Kế toán hoàn đủ khoản payOS đã nhận.'
      : reason === EXPIRED ? 'Giỏ tại quầy đã hết hạn. Kế toán hoàn đủ khoản payOS đã nhận.'
      : 'Giỏ tại quầy đã thanh toán. Kế toán hoàn đủ khoản payOS nhận thêm.';
    const result = await refunds.findOneAndUpdate(identity, { $setOnInsert: {
      _id: key, bookingId: intent.bookingId ?? null, groomingAppointmentId: intent.groomingAppointmentId ?? null,
      paymentId: payment._id, customerId: intent.customerId,
      sourceRef: { type: 'PAYMENT_INTENT', id: String(intent._id) },
      state: 'RECORDED', currency: 'VND', amountVnd: payment.receiptMoney.amountVnd, reason: message, recordedAt: at
    } }, { upsert: true, session, returnDocument: 'after', includeResultMetadata: true });
    if (payment.lateRefundId !== result.value._id) {
      await payments.updateOne({ _id: payment._id }, { $set: { lateRefundId: result.value._id,
        counterReceiptId: intent.counterReceiptId, reconcileReason: reason } }, { session });
    }
    return Boolean(result.lastErrorObject?.upserted);
  }

  async function refundReceived(intent, reason, at, session) {
    const pending = await payments.find(receivedTransfers(intent), { session }).toArray();
    for (const payment of pending) await refundTransfer(intent, payment, reason, at, session);
  }

  return {
    async claimCashFallbacks(input, staffId, receiptId, at, session) {
      const basket = input.draftId ? { 'counterPreview.input.draftId': input.draftId }
        : { 'counterPreview.input': { ...input, paymentMethod: 'COUNTER_VIETQR' } };
      const intentsForBasket = await intents.find({ ...fallbackFilter, counterStaffId: staffId,
        customerId: new Types.ObjectId(input.customerId), ...basket }, { session }).sort({ _id: 1 }).toArray();
      if (!intentsForBasket.length) return;
      if (intentsForBasket.some(intent => intent.cashReplacementReceiptId))
        fail('COUNTER_BASKET_ALREADY_PAID', 'Counter basket is already paid', 409);
      if (input.paymentMethod !== 'COUNTER_CASH') fail('COUNTER_CASH_REQUIRED', 'Confirm payment in cash for this basket', 409);
      const active = intentsForBasket.filter(intent => !intent.cashFallbackExpiredAt && intent.expiresAt > at);
      if (!active.length) fail('COUNTER_CASH_FALLBACK_EXPIRED', 'Counter cash checkout expired', 409);
      for (const intent of active) {
        await lock(intent, session, { cashReplacementReceiptId: receiptId });
        await refundReceived(intent, REPLACED, at, session);
      }
    },

    async expireFallback(intentId, at) {
      return uow.run(async session => {
        const intent = await intents.findOne({ _id: intentId, ...fallbackFilter, expiresAt: { $lte: at },
          cashReplacementReceiptId: { $exists: false }, cashFallbackExpiredAt: { $exists: false } }, { session });
        if (!intent) return false;
        await lock(intent, session, { cashFallbackExpiredAt: at });
        await refundReceived(intent, EXPIRED, at, session);
        return true;
      });
    },

    async status(result, at) {
      if (!result.reconciliationRequired || !result.intentId) return result;
      const intent = await intents.findOne({ _id: new Types.ObjectId(result.intentId), ...fallbackFilter });
      if (!intent || intent.cashReplacementReceiptId) return result;
      if (intent.cashFallbackExpiredAt || intent.expiresAt <= at) return { ...result, status: 'EXPIRED' };
      const received = await payments.findOne(receivedTransfers(intent), { projection: { _id: 1 } });
      return { ...result, vietQrReceived: Boolean(received) };
    },

    async recordTransfer(intent, eventId, receipt, at, session) {
      if (!intent?.counterReceiptId || intent.provider !== 'PAYOS' || intent.currency !== 'VND'
        || receipt.providerCode !== '00' || receipt.currency !== 'VND' || !receipt.providerTransactionReference
        || !Number.isSafeInteger(receipt.amountVnd) || receipt.amountVnd <= 0 || !Number.isFinite(+at)
        || intent.providerReference !== receipt.providerOrderCode
        || (intent.paymentLinkId && intent.paymentLinkId !== receipt.providerPaymentLinkId)) return null;
      const cashFallback = intent.state === fallbackFilter.state && intent.reconcileReason === COUNTER_PAYOS_CASH_SWITCH;
      if (!cashFallback && intent.state !== 'PAID') return null;
      let reason = PAID_BY_VIETQR;
      if (cashFallback) {
        const expired = intent.cashFallbackExpiredAt || intent.expiresAt <= at;
        reason = intent.cashReplacementReceiptId ? REPLACED : expired ? EXPIRED : WAITING;
      }
      const closing = reason === EXPIRED && !intent.cashFallbackExpiredAt;
      await lock(intent, session, closing ? { cashFallbackExpiredAt: at } : {});
      if (closing) await refundReceived(intent, EXPIRED, at, session);

      const result = { status: 'RECONCILIATION_REQUIRED', reason };
      const transfer = receivedTransfers(intent);
      const reference = receipt.providerTransactionReference;
      const previous = await payments.findOne({ ...transfer, providerTransactionReference: reference }, { session });
      if (previous) {
        const repaired = reason !== WAITING && await refundTransfer(intent, previous, reason, at, session);
        return repaired ? result : { status: 'DUPLICATE' };
      }
      const key = 'payos:' + eventId;
      const hash = createHash('sha256').update(reference).digest('hex');
      const transactionKey = 'payos-late:' + hash;
      if (await Command.exists({ _id: { $in: [key, transactionKey] } }).session(session)
        || await payments.findOne({ provider: 'PAYOS', providerTransactionReference: reference,
          state: { $in: ['VERIFIED', 'COUNTER_VERIFIED'] } }, { session, projection: { _id: 1 } })) return { status: 'DUPLICATE' };
      const payment = { _id: new Types.ObjectId(), bookingId: intent.bookingId ?? null,
        intentId: intent._id, counterReceiptId: intent.counterReceiptId, provider: 'PAYOS', providerEventId: eventId,
        providerTransactionReference: reference, state: 'RECONCILIATION_REQUIRED', reconcileReason: reason,
        receiptMoney: { amountVnd: receipt.amountVnd, currency: receipt.currency }, receivedAt: at, verifiedAt: at,
        version: 0, storageContractVersion: 1 };
      await payments.insertOne(payment, { session });
      if (reason !== WAITING) await refundTransfer(intent, payment, reason, at, session);
      await Event.create([{ _id: key, type: 'PaymentReconciliationRequired', bookingId: null,
        resourceId: String(payment._id), actorId: null, at }], { session });
      await Command.create([{ _id: transactionKey, fingerprint: hash, result, createdAt: at },
        { _id: key, fingerprint: digest(receipt), result, createdAt: at }], { session, ordered: true });
      await notifications.payment({ eventId: key, booking: null, reconciliation: true }, session);
      return result;
    }
  };
}
