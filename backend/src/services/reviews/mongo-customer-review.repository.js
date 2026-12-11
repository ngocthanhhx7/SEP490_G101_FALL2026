import { Types } from 'mongoose';
import { customerReviewModels } from '../../models/customer-review.model.js';
import { matchingModels } from '../../models/sitter-matching.model.js';
import { payrollModels } from '../../models/payroll.model.js';
import { financeSourceModels } from '../../models/finance-source.model.js';
import { productSalesModels } from '../../models/product.model.js';
import { COUNTER_CHANNEL } from '../../constants/counter-sale-fields.js';
import {
  PRODUCT_RATING_ELIGIBLE_ORDER_STATUSES,
  PRODUCT_RATING_WINDOW_MS
} from '../../constants/product-rating-fields.js';
import { roundRatingAverage, shortenCustomerName } from '../../utils/product-rating-name.js';
import { createUnitOfWork } from '../unit-of-work.service.js';
import { bookingEndedAt, isRatingTerminalVisit, ratingCompletionAt, RATING_WINDOW_MS } from './booking-rating-window.js';
import { fail, id, digest } from '../../validators/pet-care.validator.js';

const VIETNAM_OFFSET_MS = 7 * 3_600_000;
const QUERY_LIMIT = 500;
const emptyDistribution = () => ({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 });
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
const toLocalDay = (date) => new Date(new Date(date).getTime() + VIETNAM_OFFSET_MS).toISOString().slice(0, 10);
const parseLocalStart = (day) => new Date(`${day}T00:00:00+07:00`);
const parseLocalEnd = (day) => new Date(parseLocalStart(day).getTime() + 86_400_000 - 1);

function summarizeRows(rows, dateField = 'createdAt') {
  const dist = emptyDistribution();
  let sum = 0;
  let count = 0;
  let negativeCount = 0;
  const buckets = new Map();
  for (const row of rows) {
    if (!Number.isSafeInteger(row.rating) || row.rating < 1 || row.rating > 5) continue;
    sum += row.rating;
    count += 1;
    dist[row.rating] += 1;
    if (row.rating <= 2) negativeCount += 1;
    const rawDate = row[dateField];
    if (rawDate && Number.isFinite(new Date(rawDate).getTime())) {
      const day = toLocalDay(rawDate);
      const bucket = buckets.get(day) ?? { date: day, count: 0, sum: 0, negativeCount: 0 };
      bucket.count += 1;
      bucket.sum += row.rating;
      if (row.rating <= 2) bucket.negativeCount += 1;
      buckets.set(day, bucket);
    }
  }
  const trend = [...buckets.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-30)
    .map((entry) => ({
      date: entry.date,
      count: entry.count,
      average: roundRatingAverage(entry.sum, entry.count),
      negativeCount: entry.negativeCount
    }));
  return {
    average: roundRatingAverage(sum, count),
    count,
    negativeCount,
    distribution: dist,
    trend
  };
}

export function createMongoCustomerReviewRepository({ connection, clock = Date.now }) {
  const { CustomerVisitReview: Review, CustomerReviewCommand: Command } = customerReviewModels(connection);
  const { SitterVisitOutcome: Outcome } = matchingModels(connection), { PayrollServiceCredit: Credit } = payrollModels(connection);
  const { FinanceSourceEvent: Event } = financeSourceModels(connection), uow = createUnitOfWork(connection);
  const oid = value => new Types.ObjectId(value);
  const validOids = (values) => [...new Set(values.map(String).filter((v) => Types.ObjectId.isValid(v)))].map(oid);

  async function enrichSitterReviews(rows, { includeFullCustomer = false } = {}) {
    if (!rows.length) return [];
    const visitIds = validOids(rows.map((r) => r.visitId));
    const bookingIds = validOids(rows.map((r) => r.bookingId));
    const userIds = validOids(rows.flatMap((r) => [r.sitterId, r.customerId]).filter(Boolean));
    const [visits, bookings, users] = await Promise.all([
      visitIds.length ? connection.collection('visits').find({ _id: { $in: visitIds } },
        { projection: { _id: 1, bookingId: 1, startAt: 1, endAt: 1, counterProfileHidden: 1, 'snapshots.serviceName': 1 } }).toArray() : [],
      bookingIds.length ? connection.collection('bookings').find({ _id: { $in: bookingIds } },
        { projection: { _id: 1, bookingCode: 1, code: 1 } }).toArray() : [],
      userIds.length ? connection.collection('users').find({ _id: { $in: userIds } },
        { projection: { _id: 1, displayName: 1 } }).toArray() : []
    ]);
    const visitMap = new Map(visits.map((v) => [String(v._id), v]));
    const bookingMap = new Map(bookings.map((b) => [String(b._id), b]));
    const userMap = new Map(users.map((u) => [String(u._id), u.displayName ?? null]));
    return rows.map((row) => {
      const visit = visitMap.get(String(row.visitId));
      const booking = bookingMap.get(String(row.bookingId));
      const customerRaw = userMap.get(String(row.customerId)) ?? '';
      return {
        id: String(row._id),
        visitId: String(row.visitId),
        bookingId: row.bookingId ? String(row.bookingId) : null,
        bookingCode: booking?.bookingCode ?? booking?.code ?? (row.bookingId ? `BK-${String(row.bookingId).slice(-6).toUpperCase()}` : null),
        serviceName: visit?.snapshots?.serviceName ?? 'Dịch vụ chăm sóc thú cưng',
        visitStartAt: visit?.startAt ?? null,
        counterProfileHidden: Boolean(visit?.counterProfileHidden),
        sitterId: String(row.sitterId),
        sitterName: userMap.get(String(row.sitterId)) ?? 'Người chăm sóc',
        customerName: includeFullCustomer ? (customerRaw || 'Khách hàng') : shortenCustomerName(customerRaw),
        reviewerLabel: shortenCustomerName(customerRaw),
        direction: row.direction ?? 'CUSTOMER_TO_SITTER',
        rating: row.rating,
        comment: row.comment ?? '',
        tags: Array.isArray(row.tags) ? row.tags : [],
        state: row.state ?? 'PUBLISHED',
        visibility: row.visibility ?? 'ROLE_SCOPED',
        createdAt: row.createdAt ?? null,
        updatedAt: row.updatedAt ?? null,
        version: Number.isSafeInteger(row.version) ? row.version : 0,
        verifiedSource: row.verifiedSource ? {
          labelVersion: row.verifiedSource.labelVersion ?? null,
          completedAt: row.verifiedSource.completedAt ?? null
        } : null
      };
    });
  }

  return {
    async getReview({ actor, reviewId }) {
      const row = await Review.findById(reviewId).select('+comment').lean();
      if (!row) return null;
      const staff = actor.roles.some(role => ['STAFF', 'ADMIN'].includes(role));
      const isCustomerOwner = actor.roles.includes('CUSTOMER') && String(row.customerId) === String(actor.userId);
      const isSitterOwner = actor.roles.includes('PET_SITTER') && String(row.sitterId) === String(actor.userId);
      if (!staff && !isCustomerOwner && !isSitterOwner) return null;
      if (!staff && Types.ObjectId.isValid(row.visitId)
        && await connection.collection('visits').findOne({ _id: oid(row.visitId), counterProfileHidden: true }, { projection: { _id: 1 } })) {
        return null;
      }
      return { ...row, id: row._id };
    },

    async listByCustomer({ customerId }) {
      id(customerId);
      const nowMs = clock();
      const customerOid = oid(customerId);
      const { ProductRating, ProductOrder } = productSalesModels(connection);
      const [sitterReviews, productRatings, orders, bookings] = await Promise.all([
        Review.find({ customerId: String(customerId), direction: 'CUSTOMER_TO_SITTER' })
          .select('+comment').sort({ createdAt: -1 }).limit(100).lean(),
        ProductRating.find({ customerId: customerOid })
          .sort({ submittedAt: -1, _id: -1 }).limit(100).lean(),
        ProductOrder.find({
          customerId: customerOid,
          channel: { $ne: COUNTER_CHANNEL },
          status: { $in: PRODUCT_RATING_ELIGIBLE_ORDER_STATUSES },
          deliveredAt: { $type: 'date' }
        }).sort({ deliveredAt: -1, _id: -1 }).limit(50).lean(),
        connection.collection('bookings').find({
          customerId: customerOid,
          counterProfileHidden: { $ne: true },
          state: { $in: ['COMPLETED', 'CLOSED'] }
        }, {
          projection: { _id: 1, bookingCode: 1, code: 1, state: 1, completedAt: 1, closedAt: 1, visitIds: 1, 'checkoutSnapshot.customerVisits.snapshots.serviceName': 1 }
        }).sort({ _id: -1 }).limit(50).toArray()
      ]);

      const enrichedSitterReviews = (await enrichSitterReviews(sitterReviews, { includeFullCustomer: true }))
        .filter((row) => !row.counterProfileHidden);

      const submitted = [
        ...productRatings.map((doc) => ({
          id: `product:${doc._id}`,
          targetType: 'PRODUCT',
          ratingId: String(doc._id),
          orderId: String(doc.orderId),
          orderCode: doc.orderCode,
          productId: String(doc.productId),
          productCode: doc.productCode,
          title: doc.productName,
          subtitle: `Đơn online ${doc.orderCode} · ${doc.productCode}`,
          rating: doc.rating,
          comment: doc.comment ?? '',
          status: doc.status === 'HIDDEN' ? 'HIDDEN' : 'PUBLISHED',
          submittedAt: doc.submittedAt,
          actionUrl: `/customer/product-orders/${doc.orderId}`
        })),
        ...enrichedSitterReviews.map((doc) => ({
          id: `sitter:${doc.id}`,
          targetType: 'SITTER',
          reviewId: doc.id,
          bookingId: doc.bookingId,
          bookingCode: doc.bookingCode,
          visitId: doc.visitId,
          sitterId: doc.sitterId,
          title: doc.sitterName,
          subtitle: `${doc.serviceName}${doc.bookingCode ? ` · ${doc.bookingCode}` : ''}`,
          rating: doc.rating,
          comment: doc.comment,
          tags: doc.tags,
          status: doc.state === 'WITHHELD' ? 'HIDDEN' : 'PUBLISHED',
          submittedAt: doc.createdAt,
          actionUrl: doc.bookingId ? `/account/bookings/${doc.bookingId}` : '/account/bookings'
        }))
      ].sort((a, b) => new Date(b.submittedAt) - new Date(a.submittedAt));

      const ratedOrderLineSet = new Set(productRatings.map((r) => `${String(r.orderId)}:${String(r.productId).toLowerCase()}`));
      const pending = [];
      const expired = [];

      for (const order of orders) {
        const receivedMs = order.deliveredAt ? new Date(order.deliveredAt).getTime() : Number.NaN;
        if (!Number.isFinite(receivedMs)) continue;
        const deadlineMs = receivedMs + PRODUCT_RATING_WINDOW_MS;
        const deadlineAt = new Date(deadlineMs).toISOString();
        const isExpired = nowMs > deadlineMs;
        for (const line of order.lines ?? []) {
          const key = `${String(order._id)}:${String(line.productId).toLowerCase()}`;
          if (ratedOrderLineSet.has(key)) continue;
          const entry = {
            id: `order-line:${order._id}:${line.productId}`,
            targetType: 'PRODUCT',
            orderId: String(order._id),
            orderCode: order.code,
            productId: String(line.productId),
            productCode: line.productCode,
            title: line.productName,
            subtitle: `Đơn ${order.code} · ${line.productCode}`,
            deliveredAt: order.deliveredAt,
            deadlineAt,
            status: isExpired ? 'EXPIRED' : 'ELIGIBLE',
            actionUrl: `/customer/product-orders/${order._id}`
          };
          if (isExpired) expired.push(entry);
          else pending.push(entry);
        }
      }

      const bookingObjectIds = bookings.map((b) => b._id);
      const visits = bookingObjectIds.length ? await connection.collection('visits').find({
        bookingId: { $in: bookingObjectIds },
        customerId: customerOid,
        counterProfileHidden: { $ne: true },
        sitterId: { $ne: null },
        state: { $in: ['COMPLETED', 'STAFF_CLOSED'] }
      }, {
        projection: { _id: 1, bookingId: 1, sitterId: 1, state: 1, completedAt: 1, closureVerification: 1, 'snapshots.serviceName': 1 }
      }).limit(300).toArray() : [];

      const sitterIds = validOids(visits.map((v) => v.sitterId));
      const sitterUsers = sitterIds.length ? await connection.collection('users').find({ _id: { $in: sitterIds } },
        { projection: { _id: 1, displayName: 1 } }).toArray() : [];
      const sitterNames = new Map(sitterUsers.map((u) => [String(u._id), u.displayName ?? 'Người chăm sóc']));
      const ratedBookingSitterSet = new Set(enrichedSitterReviews.map((r) => `${r.bookingId}:${r.sitterId}`));

      for (const booking of bookings) {
        const endedAt = bookingEndedAt(booking);
        if (!endedAt) continue;
        const deadlineMs = endedAt.getTime() + RATING_WINDOW_MS;
        const deadlineAt = new Date(deadlineMs).toISOString();
        const isExpired = nowMs > deadlineMs;
        const bookingIdStr = String(booking._id);
        const bookingCode = booking.bookingCode ?? booking.code ?? `BK-${bookingIdStr.slice(-6).toUpperCase()}`;
        const ownedVisits = visits.filter((v) => String(v.bookingId) === bookingIdStr && isRatingTerminalVisit(v));
        const bySitter = new Map();
        for (const v of ownedVisits) {
          const sid = String(v.sitterId);
          const group = bySitter.get(sid) ?? [];
          group.push(v);
          bySitter.set(sid, group);
        }
        for (const [sid, group] of bySitter.entries()) {
          if (ratedBookingSitterSet.has(`${bookingIdStr}:${sid}`)) continue;
          const latestVisit = group.at(-1);
          const entry = {
            id: `booking-sitter:${bookingIdStr}:${sid}`,
            targetType: 'SITTER',
            bookingId: bookingIdStr,
            bookingCode,
            visitId: String(latestVisit._id),
            sitterId: sid,
            title: sitterNames.get(sid) ?? 'Người chăm sóc',
            subtitle: `${latestVisit.snapshots?.serviceName ?? 'Chăm sóc thú cưng'} · ${bookingCode} (${group.length} buổi)`,
            endedAt: endedAt.toISOString(),
            deadlineAt,
            status: isExpired ? 'EXPIRED' : 'ELIGIBLE',
            actionUrl: `/account/bookings/${bookingIdStr}`
          };
          if (isExpired) expired.push(entry);
          else pending.push(entry);
        }
      }

      pending.sort((a, b) => new Date(a.deadlineAt) - new Date(b.deadlineAt));
      expired.sort((a, b) => new Date(b.deadlineAt) - new Date(a.deadlineAt));

      return {
        pending,
        submitted,
        expired,
        counts: {
          pending: pending.length,
          submitted: submitted.length,
          expired: expired.length
        }
      };
    },

    async listBySitter({ sitterId, page = 1, limit = 20, rating }) {
      id(sitterId);
      const sitterOid = oid(sitterId);
      const allSitterReviews = await Review.find({ sitterId: String(sitterId), direction: 'CUSTOMER_TO_SITTER' })
        .select('+comment').sort({ createdAt: -1 }).limit(QUERY_LIMIT).lean();
      const enrichedAll = (await enrichSitterReviews(allSitterReviews, { includeFullCustomer: false }))
        .filter((row) => !row.counterProfileHidden && row.state !== 'WITHHELD');

      const summary = summarizeRows(enrichedAll, 'createdAt');
      const filtered = rating ? enrichedAll.filter((r) => r.rating === rating) : enrichedAll;
      const total = filtered.length;
      const start = (page - 1) * limit;
      const items = filtered.slice(start, start + limit).map((row) => ({
        id: row.id,
        visitId: row.visitId,
        bookingId: row.bookingId,
        bookingCode: row.bookingCode,
        serviceName: row.serviceName,
        visitStartAt: row.visitStartAt,
        rating: row.rating,
        comment: row.comment,
        tags: row.tags,
        state: row.state,
        createdAt: row.createdAt,
        reviewerLabel: row.reviewerLabel
      }));

      const outcomes = await Outcome.find({ sitterId: sitterOid }).sort({ occurredAt: -1 }).limit(QUERY_LIMIT).lean();
      let completedVisits = 0;
      let faults = 0;
      let excused = 0;
      let onTimeCount = 0;
      let lateCount = 0;
      for (const out of outcomes) {
        if (out.resolution === 'COMPLETED') completedVisits += 1;
        else if (out.resolution === 'SITTER_FAULT') faults += 1;
        else if (out.resolution === 'EXCUSED') excused += 1;
        if (out.resolution === 'COMPLETED' && typeof out.onTime === 'boolean') {
          if (out.onTime) onTimeCount += 1;
          else lateCount += 1;
        }
      }
      const punctualityDenom = onTimeCount + lateCount;
      const onTimeRate = punctualityDenom > 0 ? Math.round((onTimeCount / punctualityDenom) * 1000) / 10 : null;
      const punctualityCoverage = completedVisits > 0 ? Math.round((punctualityDenom / completedVisits) * 1000) / 10 : null;

      return {
        summary,
        performance: {
          completedVisits,
          faults,
          excused,
          onTimeCount,
          lateCount,
          punctualityDenominator: punctualityDenom,
          onTimeRate,
          punctualityCoverage,
          confidence: completedVisits >= 20 && summary.count >= 10 ? 'ESTABLISHED' : 'LIMITED_HISTORY'
        },
        items,
        page,
        limit,
        total
      };
    },

    async listForOperations({ actor, search, rating, state, sitterId, from, to, page = 1, limit = 20 }) {
      const includeFullCustomer = actor.roles.includes('ADMIN');
      const filter = { direction: 'CUSTOMER_TO_SITTER' };
      if (rating !== undefined) filter.rating = rating;
      if (state) filter.state = state;
      if (sitterId) filter.sitterId = sitterId;
      if (from || to) {
        filter.createdAt = {
          ...(from ? { $gte: parseLocalStart(from) } : {}),
          ...(to ? { $lte: parseLocalEnd(to) } : {})
        };
      }
      const rawDocs = await Review.find(filter).select('+comment').sort({ createdAt: -1 }).limit(QUERY_LIMIT).lean();
      let enriched = await enrichSitterReviews(rawDocs, { includeFullCustomer });
      if (search) {
        const needle = search.toLocaleLowerCase('vi');
        const re = new RegExp(escapeRegex(search), 'i');
        enriched = enriched.filter((row) =>
          re.test(row.sitterName ?? '')
          || re.test(row.serviceName ?? '')
          || re.test(row.bookingCode ?? '')
          || re.test(row.comment ?? '')
          || (row.bookingId && row.bookingId.toLowerCase().includes(needle))
          || (includeFullCustomer && re.test(row.customerName ?? ''))
        );
      }
      const summary = summarizeRows(enriched, 'createdAt');
      const total = enriched.length;
      const start = (page - 1) * limit;
      return {
        summary,
        items: enriched.slice(start, start + limit),
        page,
        limit,
        total
      };
    },

    async qualityOverview({ days = 30, includeProducts = true, includeSitters = true }) {
      const nowMs = clock();
      const since = days ? new Date(nowMs - days * 86_400_000) : null;
      const { ProductRating, ProductOrder } = productSalesModels(connection);

      let product = null;
      if (includeProducts) {
        const ratingFilter = since ? { submittedAt: { $gte: since } } : {};
        const orderFilter = {
          channel: { $ne: COUNTER_CHANNEL },
          status: { $in: PRODUCT_RATING_ELIGIBLE_ORDER_STATUSES },
          deliveredAt: since ? { $gte: since } : { $type: 'date' }
        };
        const [ratingDocs, eligibleOrders] = await Promise.all([
          ProductRating.find(ratingFilter).sort({ submittedAt: -1 }).limit(QUERY_LIMIT).lean(),
          ProductOrder.find(orderFilter).select('lines.productId').limit(QUERY_LIMIT).lean()
        ]);
        const shownDocs = ratingDocs.filter((d) => d.status === 'SHOWN');
        const hiddenCount = ratingDocs.length - shownDocs.length;
        const summary = summarizeRows(shownDocs, 'submittedAt');
        const eligibleLines = eligibleOrders.reduce((acc, o) => acc + (o.lines?.length ?? 0), 0);
        const responseRate = eligibleLines > 0
          ? Math.min(100, Math.round((ratingDocs.length / eligibleLines) * 1000) / 10)
          : null;
        product = {
          ...summary,
          totalCount: ratingDocs.length,
          shownCount: shownDocs.length,
          hiddenCount,
          eligibleCount: eligibleLines,
          responseRate
        };
      }

      let sitter = null;
      if (includeSitters) {
        const reviewFilter = {
          direction: 'CUSTOMER_TO_SITTER',
          ...(since ? { createdAt: { $gte: since } } : {})
        };
        const bookingFilter = {
          counterProfileHidden: { $ne: true },
          state: { $in: ['COMPLETED', 'CLOSED'] },
          ...(since ? { $or: [{ completedAt: { $gte: since } }, { closedAt: { $gte: since } }] } : {})
        };
        const [reviewDocs, endedBookings] = await Promise.all([
          Review.find(reviewFilter).sort({ createdAt: -1 }).limit(QUERY_LIMIT).lean(),
          connection.collection('bookings').find(bookingFilter, { projection: { _id: 1 } }).limit(QUERY_LIMIT).toArray()
        ]);
        const activeDocs = reviewDocs.filter((d) => d.state !== 'WITHHELD');
        const summary = summarizeRows(activeDocs, 'createdAt');
        const eligibleCount = endedBookings.length;
        const responseRate = eligibleCount > 0
          ? Math.min(100, Math.round((reviewDocs.length / eligibleCount) * 1000) / 10)
          : null;
        sitter = {
          ...summary,
          totalCount: reviewDocs.length,
          eligibleCount,
          responseRate
        };
      }

      return {
        days,
        asOf: new Date(nowMs).toISOString(),
        product,
        sitter
      };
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
