import { readVerifiedBookingReceipts } from '../settlements/verified-booking-receipts.js';
import { Types } from 'mongoose';
import { RECORDED_REFUND_STATES } from '../../constants/booking-policy.js';

const oid = value => typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value) ? new Types.ObjectId(value) : null;
const money = value => Number.isSafeInteger(value) && value >= 0;

/**
 * Authoritative booking billing/refund port for complaints (and reusable for incidents).
 * Reads verified payOS receipts from `payments` and recorded/active refunds from `refunds`,
 * and records accounting refunds in `refunds` with `state: 'RECORDED'` inside the caller's session.
 */
export function createBookingRefundBilling({ connection }) {
  if (!connection?.db) throw new TypeError('Database connection is required');
  const col = name => connection.db.collection(name);

  async function read({ bookingId, session }) {
    const id = oid(bookingId);
    if (!id) return null;
    const options = session ? { session, maxTimeMS: 5000 } : { maxTimeMS: 5000 };
    const payments = col('payments');
    let receipts = await readVerifiedBookingReceipts(payments, { _id: id }, options);
    if (!receipts.length) {
      const booking = await col('bookings').findOne({ _id: id, counterPaymentBookingId: { $exists: true } }, {
        ...options, projection: { counterPaymentBookingId: 1, counterCheckoutId: 1 }
      });
      if (booking) receipts = await readVerifiedBookingReceipts(payments, booking, options);
    }
    if (receipts.length !== 1) return null;
    const receipt = receipts[0];
    if (receipt.receiptMoney?.currency !== 'VND' || !money(receipt.receiptMoney?.amountVnd)) return null;
    const paidAmountVnd = receipt.receiptMoney.amountVnd;

    // A late transfer was never applied to this booking's verified receipt.
    const refunds = await col('refunds').find({ bookingId: { $in: [id, bookingId] }, sourceType: { $ne: 'PAYOS_LATE_PAYMENT' } },
      options).limit(1001).toArray();
    if (refunds.length > 1000) return null;
    let approvedTotalVnd = 0;
    for (const row of refunds) {
      const status = row.state ?? row.status;
      if (!RECORDED_REFUND_STATES.includes(status)) continue;
      if (!money(row.amountVnd)) return null;
      approvedTotalVnd += row.amountVnd;
      if (!Number.isSafeInteger(approvedTotalVnd)) return null;
    }

    return {
      basis: 'ISSUED',
      basisAmountVnd: paidAmountVnd,
      approvedTotalVnd,
      paidInFull: true,
      billTotalVnd: Math.max(0, paidAmountVnd - approvedTotalVnd)
    };
  }

  async function applyAdjustment({
    session, bookingId, complaintId, sourceId, sourceType = 'COMPLAINT',
    amountVnd, priorAmountVnd = 0, disposition, ref, actorId, at
  }) {
    const id = oid(bookingId);
    const caseId = sourceId ?? complaintId;
    if (!session || !id || typeof caseId !== 'string' || !caseId.trim()
      || typeof ref !== 'string' || !ref.trim() || !money(amountVnd) || !money(priorAmountVnd)
      || disposition !== 'ACCOUNTING_REFUND' || !(at instanceof Date) || !Number.isFinite(+at)) {
      return { applied: false };
    }

    const existing = await col('refunds').findOne({ _id: ref }, { session });
    if (existing) return { applied: true, refundId: ref };

    const recordBase = {
      bookingId: id,
      sourceType,
      sourceRef: { type: 'CASE', id: caseId },
      ...(sourceType === 'COMPLAINT' ? { complaintId: caseId } : { incidentId: caseId }),
      currency: 'VND',
      state: 'RECORDED',
      disposition,
      decidedBy: actorId ?? null,
      recordedAt: at,
      version: 0
    };

    if (priorAmountVnd === 0) {
      if (amountVnd === 0) return { applied: true, refundId: null };
      await col('refunds').insertOne({ _id: ref, ...recordBase, amountVnd }, { session });
      return { applied: true, refundId: ref };
    }

    if (amountVnd > priorAmountVnd) {
      await col('refunds').insertOne({
        _id: ref,
        ...recordBase,
        amountVnd: amountVnd - priorAmountVnd,
        adjustmentDelta: true
      }, { session });
      return { applied: true, refundId: ref };
    }

    if (amountVnd < priorAmountVnd) {
      await col('refunds').updateMany(
        { bookingId: id, 'sourceRef.type': 'CASE', 'sourceRef.id': caseId, state: 'RECORDED' },
        { $set: { state: 'REPLACED', replacedAt: at, replacedByRef: ref } },
        { session }
      );
      if (amountVnd > 0) {
        await col('refunds').insertOne({
          _id: ref,
          ...recordBase,
          amountVnd,
          replacesPriorAmountVnd: priorAmountVnd
        }, { session });
      }
      return { applied: true, refundId: amountVnd > 0 ? ref : null };
    }

    return { applied: true, refundId: null };
  }

  async function recordNoService({ visit, actorId, reason, at, session }) {
    const booking = await col('bookings').findOne({ _id: visit.bookingId }, { session });
    if (!booking) return false;
    const basis = await read({ bookingId: String(booking._id), session });
    if (!basis) return false;

    const visitPriceVnd = booking.visitIds?.length === 1
      ? basis.basisAmountVnd
      : visit.snapshots?.employeeServiceNetVnd;
    if (!money(visitPriceVnd) || visitPriceVnd > basis.basisAmountVnd) return false;

    const visitId = String(visit._id);
    const refundId = `no-service:${visitId}`;
    const prior = await col('refunds').findOne({ _id: refundId }, { session, projection: { amountVnd: 1 } });
    if (prior) return prior.amountVnd === visitPriceVnd;

    const amountVnd = Math.min(visitPriceVnd, basis.billTotalVnd);
    if (amountVnd > 0) {
      await col('refunds').insertOne({
        _id: refundId,
        bookingId: booking._id,
        visitId: visit._id,
        customerId: booking.customerId,
        sourceType: 'VISIT_NO_SERVICE',
        sourceRef: { type: 'VISIT_NO_SERVICE', id: visitId },
        currency: 'VND',
        amountVnd,
        state: 'RECORDED',
        disposition: 'ACCOUNTING_REFUND',
        reason,
        decidedBy: actorId,
        recordedAt: at,
        version: 0
      }, { session });
    }
    return amountVnd === visitPriceVnd;
  }

  return Object.freeze({ read, applyAdjustment, recordNoService });
}
