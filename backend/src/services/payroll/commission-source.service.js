import { Types } from 'mongoose';
import { payrollModels } from '../../models/payroll.model.js';
import { fail } from '../../validators/pet-care.validator.js';
import { holdQueries } from '../complaints/complaint-lifecycle.js';

// Cases/refunds are the authority; no duplicate balance or hold collection.
export function createCommissionSources({ connection }) {
  const { PayrollServiceCredit: Credit, PayrollSourceClaim: Claim } = payrollModels(connection);
  async function heldBookings(credits, session, periodEnd) {
    const ids = [...new Map(credits.map(row => [String(row.bookingId), row.bookingId])).values()];
    if (!ids.length) return new Set();
    // A later resolution cannot release commission into an earlier statement.
    const asOf = periodEnd ? new Date(Math.min(Date.now(), periodEnd.getTime() - 1)) : new Date();
    const { legacy, current } = holdQueries(asOf);
    // Incidents store closedAt as UTC ISO text. Legacy complaints use the decision timestamp.
    const closedLater = { state: 'CLOSED', $or: [
      { closedAt: { $gt: asOf.toISOString() } }, { closedAt: { $gt: asOf } }, { 'decision.recordedAt': { $gt: asOf } }
    ] };
    const cases = await connection.collection('cases').find({ bookingId: { $in: ids }, $or: [legacy, current, closedLater] },
      { session, projection: { bookingId: 1 }, maxTimeMS: 5000 }).limit(2001).toArray();
    const refunds = await connection.collection('refunds').find({ bookingId: { $in: ids },
      $or: [{ state: { $in: ['PROPOSED', 'APPROVED', 'TRANSFER_PENDING', 'FAILED'] } },
        { state: 'RECORDED', recordedAt: { $gt: asOf } }] },
    { session, projection: { bookingId: 1 }, maxTimeMS: 5000 }).limit(2001).toArray();
    if (cases.length > 2000 || refunds.length > 2000) fail('PAYROLL_REVIEW_REQUIRED', 'Case/refund sources exceed review budget', 409);
    const held = new Set([...cases, ...refunds].map(row => String(row.bookingId)));
    const bookings = await connection.collection('bookings').find({ _id: { $in: ids } },
      { session, projection: { state: 1, completionReviewState: 1, closedAt: 1, completedAt: 1 }, maxTimeMS: 5000 }).limit(ids.length).toArray();
    const reviewIds = [], reconciliationIds = [];
    for (const booking of bookings) {
      // A visit credit alone does not prove the entire booking has ended.
      const finished = booking.state === 'COMPLETED' || booking.state === 'CLOSED';
      if (!finished || booking.completionReviewState === 'PENDING' || (booking.closedAt ?? booking.completedAt) > asOf) {
        held.add(String(booking._id));
        continue;
      }
      if (booking.state === 'CLOSED') reviewIds.push(booking._id);
      if (booking.completionReviewState === 'FINANCIAL_RECONCILIATION_REQUIRED') reconciliationIds.push(booking._id);
    }
    // Staff closure preserves closedAt. The last Admin verification releases the whole booking.
    // A cancellation alone can set the accounting flag without an unsettled no-service refund.
    if (reviewIds.length || reconciliationIds.length) {
      const pending = await connection.collection('visits').distinct('bookingId', {
        state: 'STAFF_CLOSED', $or: [
          { bookingId: { $in: reviewIds }, 'closureVerification.at': { $gt: asOf } },
          { bookingId: { $in: reconciliationIds }, 'closureVerification.outcome': 'NO_SERVICE',
            'completionAttention.code': { $ne: 'VERIFIED' } }
        ]
      }, { session, maxTimeMS: 5000 });
      for (const id of pending) held.add(String(id));
    }
    return held;
  }
  return {
    heldBookings,
    async payable(employeeId, end, session) {
      // Unclaimed older credits remain payable after their hold is released.
      const rows = await Credit.aggregate([
        { $match: { employeeId: new Types.ObjectId(employeeId), completedAt: { $lt: end } } },
        { $lookup: { from: Claim.collection.name, let: { key: { $concat: ['credit:', { $toString: '$_id' }] } },
          pipeline: [{ $match: { $expr: { $eq: ['$_id', '$$key'] } } }, { $project: { _id: 1 } }], as: 'claim' } },
        { $match: { 'claim.0': { $exists: false } } }, { $sort: { completedAt: 1, _id: 1 } }, { $limit: 1001 }, { $unset: 'claim' }
      ]).session(session ?? null).option({ maxTimeMS: 5000, allowDiskUse: false });
      if (rows.length > 1000) fail('PAYROLL_REVIEW_REQUIRED', 'Too many unclaimed service credits', 409);
      const held = await heldBookings(rows, session, end);
      return { payable: rows.filter(row => !held.has(String(row.bookingId))), held: rows.filter(row => held.has(String(row.bookingId))) };
    },
    async assertPayableCreditIds(creditIds, session) {
      if (!creditIds?.length) return;
      if (creditIds.length > 1000) fail('PAYROLL_REVIEW_REQUIRED', 'Statement credit set exceeds review budget', 409);
      const credits = await Credit.find({ _id: { $in: creditIds } }).session(session).limit(1001).lean();
      if (credits.length !== creditIds.length) fail('PAYROLL_SOURCE_CHANGED', 'Statement credit sources changed', 409);
      if ((await heldBookings(credits, session)).size) fail('PAYROLL_COMMISSION_HELD', 'Booking commission is held; void an unpaid statement and prepare salary again, or await the Admin conclusion', 409);
    }
  };
}
