import { Types } from 'mongoose';
import { customerReviewModels } from '../../models/customer-review.model.js';
import { matchingModels } from '../../models/sitter-matching.model.js';
import { payrollModels } from '../../models/payroll.model.js';
import { financeSourceModels } from '../../models/finance-source.model.js';
import { createUnitOfWork } from '../unit-of-work.service.js';
import { bookingEndedAt, isRatingTerminalVisit, ratingCompletionAt, RATING_WINDOW_MS } from './booking-rating-window.js';
import { fail, id, digest } from '../../validators/pet-care.validator.js';

export function createMongoCustomerReviewRepository({ connection }) {
  const { CustomerVisitReview: Review, CustomerReviewCommand: Command } = customerReviewModels(connection);
  const { SitterVisitOutcome: Outcome } = matchingModels(connection), { PayrollServiceCredit: Credit } = payrollModels(connection);
  const { FinanceSourceEvent: Event } = financeSourceModels(connection), uow = createUnitOfWork(connection);
  const oid = value => new Types.ObjectId(value);
  return {
    async getReview({ actor, reviewId }) {
      const row = await Review.findById(reviewId).select('+comment').lean();
      const staff = actor.roles.some(role => ['STAFF', 'ADMIN'].includes(role));
      if (!row || (!staff && row.customerId !== actor.userId)) return null;
      if (!staff && await connection.collection('visits').findOne({ _id: oid(row.visitId), counterProfileHidden: true },
        { projection: { _id: 1 } })) return null;
      return { ...row, id: row._id };
    },
    async runForVisitActor(actor, visitId, work) {
      id(visitId); id(actor.userId);
      for (let attempt = 0; ; attempt++) {
        try { return await uow.run(async session => {
          const user = await connection.collection('users').findOneAndUpdate({ _id: oid(actor.userId), state: 'ACTIVE', roles: 'CUSTOMER', synthetic: { $ne: true },
            ...(actor.authEpoch !== undefined ? { authEpoch: actor.authEpoch } : {}) }, { $inc: { reviewGuardVersion: 1 } }, { session, returnDocument: 'after' });
          if (!user) fail('FORBIDDEN', 'Current customer account required', 403);
          const visit = await connection.collection('visits').findOne({ _id: oid(visitId), customerId: oid(actor.userId), counterProfileHidden: { $ne: true } }, { session });
          if (!visit) fail('RESOURCE_NOT_FOUND', 'Visit unavailable', 404);
          const key = identity => digest(identity);
          return work({
            getVisit: async () => {
              const parent = await connection.collection('bookings').findOne({ _id: visit.bookingId, customerId: visit.customerId },
                { session, projection: { state: 1, completedAt: 1, closedAt: 1 } });
              return { ...visit, visitId, customerId: String(visit.customerId), sitterId: visit.sitterId && String(visit.sitterId),
                bookingEndedAt: bookingEndedAt(parent) };
            },
            getIdempotencyResult: identity => Command.findById(key(identity)).session(session).lean(),
            saveIdempotencyResult: value => Command.create([{ _id: key(value.identity), payloadHash: value.payloadHash, result: value.result }], { session }),
            findReview: async () => {
              const current = await connection.collection('bookings').findOne({ _id: visit.bookingId, customerId: visit.customerId },
                { session, projection: { visitIds: 1 } });
              const reviewIds = (current?.visitIds ?? []).map(String);
              return Review.findOne({ direction: 'CUSTOMER_TO_SITTER', customerId: String(visit.customerId),
                sitterId: String(visit.sitterId),
                $or: [{ bookingId: String(visit.bookingId) }, { visitId: { $in: reviewIds } }] }).session(session).lean();
            },
            async createReview(value) {
              const booking = await connection.collection('bookings').findOneAndUpdate({ _id: visit.bookingId, customerId: visit.customerId,
                state: { $in: ['COMPLETED', 'CLOSED', 'CANCELLED'] }, visitIds: visit._id },
              { $inc: { reviewGuardVersion: 1 } }, { session, returnDocument: 'after' });
              const credit = await Credit.findOne({ visitId: visit._id, bookingId: visit.bookingId, employeeId: visit.sitterId, sourceVersion: visit.version }).session(session).lean();
              const completion = await Event.findOne({ bookingId: String(visit.bookingId), type: 'BookingCompleted' }).session(session).lean();
              const siblings = booking && await connection.collection('visits').find({ bookingId: booking._id,
                _id: { $in: booking.visitIds } }, { session, projection: { state: 1, completedAt: 1, closureVerification: 1 } }).limit(61).toArray();
              const endedAt = bookingEndedAt(booking);
              const completedAt = ratingCompletionAt(visit);
              if (endedAt && new Date(value.createdAt).getTime() > endedAt.getTime() + RATING_WINDOW_MS)
                fail('RATING_WINDOW_EXPIRED', 'Đã quá 7 ngày kể từ khi lịch đặt kết thúc.', 409);
              // A booking closed after a cancelled visit has no completion event; the closed booking is its proof.
              const unproven = booking?.completedAt && (!completion || new Date(value.createdAt) < completion.at);
              if (!booking || siblings.length !== booking.visitIds.length || siblings.some(row => !isRatingTerminalVisit(row)) ||
                siblings.length > 60 || !credit || unproven || !completedAt ||
                credit.completedAt.getTime() !== completedAt.getTime() || !visit.snapshots?.pets?.length ||
                !endedAt || new Date(value.createdAt) < endedAt ||
                new Date(value.createdAt) < completedAt ||
                (visit.state === 'STAFF_CLOSED' && new Date(value.createdAt) < visit.closureVerification.at))
                fail('VERIFIED_COMPLETION_REQUIRED', 'Whole booking and immutable employee completion source required', 409);
              if (await Review.exists({ direction: 'CUSTOMER_TO_SITTER', customerId: String(visit.customerId),
                sitterId: String(visit.sitterId), $or: [{ bookingId: String(booking._id) },
                  { visitId: { $in: booking.visitIds.map(String) } }] }).session(session))
                fail('REVIEW_ALREADY_EXISTS', 'Only one review per sitter for this booking', 409);
              const guarded = await connection.collection('visits').updateOne({ _id: visit._id, version: visit.version,
                state: visit.state, sitterId: visit.sitterId,
                ...(visit.state === 'STAFF_CLOSED' && { 'closureVerification.outcome': 'SERVICE_PERFORMED' }) },
              { $inc: { reviewGuardVersion: 1 } }, { session });
              if (!guarded.matchedCount) fail('VERSION_CONFLICT', 'Completion source changed', 409);
              if (await Outcome.exists({ visitId: visit._id }).session(session)) fail('OUTCOME_RECONCILIATION_REQUIRED', 'Existing outcome requires source reconciliation', 409);
              const provenance = { bookingId: String(booking._id), bookingVersion: booking.version, visitVersion: visit.version,
                completionEventId: completion?._id ?? null, creditId: String(credit._id), completedAt, reviewVersion: 0,
                labelVersion: 'VERIFIED_CUSTOMER_SATISFACTION_V1', trainingEligible: false };
              const [saved] = await Review.create([{ _id: value.id, bookingId: String(booking._id), visitId, customerId: value.customerId, sitterId: value.sitterId,
                direction: value.direction, rating: value.rating, comment: value.comment, tags: value.tags,
                state: 'PUBLISHED', visibility: 'ROLE_SCOPED', version: 0, createdAt: value.createdAt, verifiedSource: provenance }], { session });
              await Outcome.create([{ visitId: visit._id, sitterId: visit.sitterId, serviceId: visit.serviceId, petIds: visit.petIds,
                species: [...new Set(visit.snapshots.pets.map(pet => pet.species))], occurredAt: new Date(value.createdAt),
                resolution: 'COMPLETED', rating: value.rating, onTime: credit.onTime, verifiedBy: actor.userId,
                sourceRef: `customer-review:${value.id}:0`, provenance }], { session });
              return { ...saved.toObject(), id: saved._id };
            },
            appendAuditAndOutbox: value => Event.create([{ _id: `review:${value.reviewId}`, type: value.type,
              bookingId: String(visit.bookingId), actorId: actor.userId, resourceId: value.reviewId, at: value.at }], { session })
          });
        }); } catch (error) { if (error.code !== 11000 || attempt >= 3) throw error; }
      }
    }
  };
}
