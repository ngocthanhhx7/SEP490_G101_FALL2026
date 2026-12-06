import { PAYMENT_WINDOW_MINUTES } from '../../constants/booking-policy.js';
import { createHash } from 'node:crypto';
import { canRecoverUnpublishedAttempt } from './booking-payment-attempt.js';
import { createUnitOfWork } from '../unit-of-work.service.js';
import { hasSimulatedPaymentData, isFixtureBooking } from '../fixture-isolation.service.js';
import { assertFinanceSourceStorage } from '../settlements/source-provisioning.js';
import { digest } from '../../validators/pet-care.validator.js';

const NOT_PAID_AT_PROVIDER = new Set(['EXPIRED', 'CANCELLED', 'FAILED']);
// Checkout reserves an order code before any payOS request. Until the link
// command claims the intent, payOS cannot know this order code; a 404 is not
// evidence of a failed payment. The absence of every submission marker is
// authoritative only while the intent remains unchanged in our transaction.
const neverSubmitted = intent => intent.state === 'PENDING' && intent.linkState === undefined &&
  intent.linkRequestedAt === undefined && intent.checkoutUrl === undefined && intent.paymentLinkId === undefined;
// A replaced attempt has a durable terminal state obtained from a validated
// payOS lookup. Do not require a second lookup just because a newer attempt
// has not yet been submitted; never treat a bare local CANCELLED as evidence.
const terminalReceipt = intent => intent.state === 'CANCELLED' &&
  NOT_PAID_AT_PROVIDER.has(intent.providerTerminalStatus);
const safeRemote = (intent, remote) => remote?.orderCode === Number(intent.providerReference) &&
  Number.isSafeInteger(remote.orderCode) && remote.amount === intent.amountVnd &&
  remote.amountPaid === 0 && NOT_PAID_AT_PROVIDER.has(remote.providerStatus);
// Positive terminal money is not a paid booking. The signed webhook receipts
// must independently account for every VND reported by the bound API-02 link.
const terminalReceived = (intent, remote) => intent.currency === 'VND' &&
  remote?.orderCode === Number(intent.providerReference) && Number.isSafeInteger(remote.orderCode) &&
  Number.isSafeInteger(intent.amountVnd) && intent.amountVnd > 0 && remote.amount === intent.amountVnd &&
  Number.isSafeInteger(remote.amountPaid) && remote.amountPaid > 0 &&
  NOT_PAID_AT_PROVIDER.has(remote.providerStatus) &&
  typeof remote.paymentLinkId === 'string' && remote.paymentLinkId.length > 0 &&
  (!intent.paymentLinkId || intent.paymentLinkId === remote.paymentLinkId);

async function terminalLateReceipts({ col, current, fresh, terminalMoney, session }) {
  const receipts = await col('payments').find({ bookingId: current._id,
    state: { $in: ['VERIFIED', 'RECONCILIATION_REQUIRED'] } }, { session }).limit(101).toArray();
  if (!terminalMoney.size) return receipts.length ? null : [];
  if (receipts.length > 100 || current.paymentMode !== 'PREPAY' ||
    current.paymentSnapshot?.currency !== 'VND' || current.checkoutSnapshot?.policyVersion !== 'PWC-CHECKOUT-2026-10-30-v1') return null;
  const totals = new Map(), references = new Set();
  for (const receipt of receipts) {
    const intent = fresh.find(row => String(row._id) === String(receipt.intentId));
    const reference = receipt.providerTransactionReference, amount = receipt.receiptMoney?.amountVnd;
    if (!intent || !terminalMoney.has(String(intent._id)) || intent.kind ||
      intent.amountVnd !== current.paymentSnapshot.amountVnd ||
      !(intent.expiresAt instanceof Date) || +intent.expiresAt !== +current.paymentDeadlineAt ||
      receipt.provider !== 'PAYOS' || receipt.storageContractVersion !== 1 ||
      receipt.state !== 'RECONCILIATION_REQUIRED' || receipt.reconcileReason !== 'INTENT_EXPIRED' ||
      !(receipt.verifiedAt instanceof Date) || !(receipt.receivedAt instanceof Date) || receipt.receivedAt < intent.expiresAt ||
      receipt.receiptMoney?.currency !== 'VND' || !Number.isSafeInteger(amount) || amount <= 0 ||
      typeof reference !== 'string' || !reference || references.has(reference) ||
      receipt.lateRefundId || !Number.isSafeInteger(receipt.version)) return null;
    const key = 'payos-late:' + createHash('sha256').update(reference).digest('hex');
    // Only the guarded late-IPN writer creates this transfer command.
    if (!await col('financesourcecommands').findOne({ _id: key,
      fingerprint: key.slice('payos-late:'.length), 'result.status': 'RECONCILIATION_REQUIRED',
      'result.reason': 'INTENT_EXPIRED' }, { session }) ||
      await col('refunds').findOne({ _id: key }, { session })) return null;
    references.add(reference);
    const total = (totals.get(String(intent._id)) ?? 0) + amount;
    if (!Number.isSafeInteger(total)) return null;
    totals.set(String(intent._id), total);
  }
  if ([...terminalMoney].some(([key, amount]) => totals.get(key) !== amount)) return null;
  return receipts;
}

async function recordTerminalLateRefunds({ col, current, receipts, at, session }) {
  for (const receipt of receipts) {
    const reference = receipt.providerTransactionReference;
    const key = 'payos-late:' + createHash('sha256').update(reference).digest('hex');
    await col('refunds').insertOne({ _id: key, bookingId: current._id, paymentId: receipt._id,
      customerId: current.customerId, sourceType: 'PAYOS_LATE_PAYMENT',
      sourceRef: { type: 'PAYMENT_INTENT', id: String(receipt.intentId) }, state: 'RECORDED', currency: 'VND',
      amountVnd: receipt.receiptMoney.amountVnd, providerTransactionReference: reference,
      reason: 'Thanh toán payOS đến sau hạn. Kế toán hoàn đủ khoản đã nhận.', recordedAt: at }, { session });
    const changed = await col('payments').updateOne({ _id: receipt._id, version: receipt.version,
      state: 'RECONCILIATION_REQUIRED', lateRefundId: { $exists: false } },
    { $set: { lateRefundId: key }, $inc: { version: 1 } }, { session });
    if (!changed.matchedCount) throw new Error('Late receipt changed during expiry');
  }
}
export const samePaymentAttempt = (before, row) => before && before.version === row.version && before.state === row.state &&
  before.providerReference === row.providerReference && before.amountVnd === row.amountVnd &&
  before.expiresAt?.getTime() === row.expiresAt?.getTime() &&
  before.providerTerminalStatus === row.providerTerminalStatus && before.linkState === row.linkState &&
  before.linkRequestedAt?.getTime() === row.linkRequestedAt?.getTime() &&
  before.checkoutUrl === row.checkoutUrl && before.paymentLinkId === row.paymentLinkId;

// API-02 must prove the full original VND intent, including a real transfer
// reference and the correct payment link. An aggregate PAID label alone is
// deliberately insufficient, as it cannot be deduplicated with an IPN.
export const paidLookupMatches = (intent, remote) => intent.state === 'PENDING' && intent.currency === 'VND'
  && !neverSubmitted(intent) && remote?.providerStatus === 'PAID'
  && remote.orderCode === Number(intent.providerReference) && Number.isSafeInteger(remote.orderCode)
  && Number.isSafeInteger(intent.amountVnd) && intent.amountVnd > 0
  && remote.amount === intent.amountVnd && remote.amountPaid === intent.amountVnd && remote.amountRemaining === 0
  && typeof remote.paymentLinkId === 'string' && remote.paymentLinkId.length > 0
  && (!intent.paymentLinkId || remote.paymentLinkId === intent.paymentLinkId)
  && remote.paidTransaction?.amountVnd === intent.amountVnd
  && typeof remote.paidTransaction?.reference === 'string'
  && remote.paidTransaction.reference.trim() === remote.paidTransaction.reference
  && remote.paidTransaction.reference.length > 0 && remote.paidTransaction.reference.length <= 256;

export async function expireUnpaidBooking({ connection, current, pendingIntentIds, at, session }) {
  const col = name => connection.db.collection(name);
  const visitIds = current.visitIds ?? [];
  const nonPendingVisits = await col('visits').findOne({ _id: { $in: visitIds }, bookingId: current._id,
    state: { $nin: ['SCHEDULED', 'CANCELLED'] } }, { session, projection: { _id: 1 } });
  if (nonPendingVisits) return false;
  const updated = await col('bookings').updateOne({ _id: current._id, version: current.version, state: 'AWAITING_PAYMENT',
    paymentState: 'UNPAID' }, { $set: { state: 'PAYMENT_EXPIRED' }, $inc: { version: 1, financeGuardVersion: 1 } }, { session });
  if (!updated.matchedCount) return false;
  await col('paymentintents').updateMany({ _id: { $in: pendingIntentIds }, state: 'PENDING' },
    { $set: { state: 'EXPIRED', expiredAt: at }, $inc: { version: 1 } }, { session });
  await col('visits').updateMany({ _id: { $in: visitIds }, bookingId: current._id, state: 'SCHEDULED' },
    { $set: { state: 'CANCELLED', cancelledAt: at }, $inc: { version: 1 } }, { session });
  await col('financesourceevents').insertOne({ _id: `booking-payment-expired:${current._id}`,
    type: 'BookingPaymentExpired', bookingId: String(current._id), actorId: null,
    resourceId: String(current._id), at }, { session });
  // MSG67 belongs to the canonical JOB-03 transaction. A failed delivery
  // record rolls back expiry, allowing the same worker to retry safely.
  const eventId = `booking-payment-expired:${current._id}`;
  await col('notifications').updateOne({ _id: digest([eventId, String(current.customerId)]) }, { $setOnInsert: {
    eventId, eventType: 'BOOKING_PAYMENT_EXPIRED', recipientId: String(current.customerId), role: 'CUSTOMER', channel: 'IN_APP',
    title: 'Đơn đã hết hạn thanh toán',
    message: `Lịch đặt chưa được thanh toán trong ${current.checkoutSnapshot?.paymentWindowMinutes ?? PAYMENT_WINDOW_MINUTES} phút nên không còn được giữ. Vui lòng đặt lại.`,
    metadata: { bookingId: String(current._id) }, deepLink: `/account/bookings/${current._id}`,
    createdAt: at, readAt: null
  } }, { session, upsert: true });
  return true;
}

// JOB-03: a clock deadline alone never authorizes payment expiry. Either no
// payOS request was ever started, or authenticated provider evidence confirms
// terminal unpaid attempts. Both paths are guarded by the booking transaction.
export function createBookingPaymentExpiryService({ connection, provider, settlePaidBooking, clock = Date.now }) {
  if (typeof provider?.getPaymentLink !== 'function') throw new TypeError('Verified payOS lookup required');
  const transaction = createUnitOfWork(connection);
  const col = name => connection.db.collection(name);
  // Keep a stable _id scan position across worker ticks. Deferred bookings
  // remain eligible and are revisited after the scan wraps; they cannot block
  // later bookings merely because the first 50 still need reconciliation.
  let scanAfterId = null;

  async function runBatch() {
    await assertFinanceSourceStorage(connection);
    const asOf = new Date(clock());
    // Counter bookings share a single payment intent with a grooming appointment.
    // Their expiry must cancel both records atomically in counterCheckout.expireBatch().
    const eligible = { state: 'AWAITING_PAYMENT', paymentState: 'UNPAID', paymentDeadlineAt: { $lte: asOf },
      createdChannel: { $ne: 'COUNTER' } };
    const page = afterId => col('bookings').find(afterId ? { ...eligible, _id: { $gt: afterId } } : eligible,
      { maxTimeMS: 5000 }).sort({ _id: 1 }).limit(50).toArray();
    let bookings = await page(scanAfterId);
    if (!bookings.length && scanAfterId) {
      scanAfterId = null;
      bookings = await page(null);
    }
    if (bookings.length) scanAfterId = bookings[bookings.length - 1]._id;
    let expired = 0, deferred = 0, settled = 0;
    for (const booking of bookings) {
      const intents = await col('paymentintents').find({ bookingId: booking._id, provider: 'PAYOS' },
        { maxTimeMS: 2000 }).limit(20).toArray();
      if (!intents.length || intents.length >= 20 || !intents.some(intent => ['PENDING', 'FAILED'].includes(intent.state))) {
        deferred++; continue;
      }
      const pending = intents.filter(intent => intent.state === 'PENDING');
      let verified = true, paid = null;
      const terminalMoney = new Map();
      const isFixture = await isFixtureBooking(connection, booking);
      for (const intent of intents) {
        if (!['PENDING', 'CANCELLED', 'EXPIRED', 'FAILED'].includes(intent.state)) { verified = false; break; }
        if (neverSubmitted(intent) || terminalReceipt(intent) || isFixture || hasSimulatedPaymentData(intent)) continue;
        // Each *attempted* link needs its own terminal-unpaid evidence. The
        // newest PENDING intent may be purely local even after a replacement.
        try {
          const remote = await provider.getPaymentLink(Number(intent.providerReference));
          if (paidLookupMatches(intent, remote)) {
            if (paid) verified = false;
            else paid = { intent, remote };
          } else if (terminalReceived(intent, remote)) {
            terminalMoney.set(String(intent._id), remote.amountPaid);
          } else if (!safeRemote(intent, remote)) verified = false;
        } catch (error) {
          // The old owner can no longer publish a link after this intent is
          // expired. Only a provider-confirmed missing link can resolve this claim.
          verified = canRecoverUnpublishedAttempt(intent, asOf) && intent.expiresAt instanceof Date
            && intent.expiresAt <= asOf && error?.code === 'PAYOS_LINK_NOT_FOUND';
        }
        if (!verified) break;
      }
      if (!verified) {
        deferred++; continue;
      }
      if (paid) {
        // R3 26.3 & GBR-18: settle a still-held booking once from verified API-02 PAID evidence.
        try {
          if (!terminalMoney.size && typeof settlePaidBooking === 'function'
            && await settlePaidBooking({ booking, intents, ...paid, at: asOf })) settled++;
          else deferred++;
        } catch { deferred++; }
        continue;
      }
      try {
        const changed = await transaction.run(async session => {
          const current = await col('bookings').findOne({ _id: booking._id, version: booking.version,
            state: 'AWAITING_PAYMENT', paymentState: 'UNPAID', paymentDeadlineAt: { $lte: asOf } }, { session });
          if (!current) return false;
          const fresh = await col('paymentintents').find({ bookingId: booking._id, provider: 'PAYOS' }, { session }).toArray();
          if (fresh.length !== intents.length || fresh.some(row => {
            const before = intents.find(intent => String(intent._id) === String(row._id));
            return !samePaymentAttempt(before, row) ||
              (neverSubmitted(before) && !neverSubmitted(row)) ||
              (terminalReceipt(before) && !terminalReceipt(row));
          })) return false;
          const receipts = await terminalLateReceipts({ col, current, fresh, terminalMoney, session });
          if (!receipts) return false;
          const expired = await expireUnpaidBooking({ connection, current, pendingIntentIds: pending.map(row => row._id), at: asOf, session });
          if (!expired) return false;
          await recordTerminalLateRefunds({ col, current, receipts, at: asOf, session });
          return true;
        });
        if (changed) expired++;
        else deferred++;
      } catch { deferred++; }
    }
    return { checked: bookings.length, expired, deferred, settled };
  }
  return Object.freeze({ runBatch });
}
