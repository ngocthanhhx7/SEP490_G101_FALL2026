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

const VISIBLE_STATES = ['SUBMITTED', 'PUBLISHED'];
const VIETNAM_OFFSET_MS = 7 * 3_600_000;
const REVIEW_BATCH_SIZE = 100;
const emptyDistribution = () => ({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 });
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
const toLocalDay = (date) => new Date(new Date(date).getTime() + VIETNAM_OFFSET_MS).toISOString().slice(0, 10);
const parseLocalStart = (day) => new Date(`${day}T00:00:00+07:00`);
const parseLocalEnd = (day) => new Date(parseLocalStart(day).getTime() + 86_400_000 - 1);

function verifiedCompletion({ booking, visit, siblings, credit, completion, now }) {
  const completedAt = ratingCompletionAt(visit);
  const endedAt = bookingEndedAt(booking);
  if (!endedAt || !completedAt || !visit.snapshots?.pets?.length ||
    !booking.visitIds?.some(value => String(value) === String(visit._id)) ||
    siblings.length !== booking.visitIds.length || siblings.length > 60 ||
    siblings.some(row => !isRatingTerminalVisit(row)) ||
    credit?.completedAt?.getTime() !== completedAt.getTime() ||
    (booking.completedAt && (!completion || now < completion.at)) ||
    now < endedAt || now < completedAt ||
    (visit.state === 'STAFF_CLOSED' && now < visit.closureVerification.at)) return null;
  return completedAt;
}

async function summarizeRows(rows, dateField = 'createdAt') {
  const dist = emptyDistribution();
  let sum = 0;
  let count = 0;
  let negativeCount = 0;
  let totalCount = 0;
  const buckets = new Map();
  for await (const row of rows) {
    totalCount += 1;
    if (row.status === 'HIDDEN' || row.state === 'WITHHELD') continue;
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
      if (buckets.size > 30) buckets.delete([...buckets.keys()].sort()[0]);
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
    totalCount,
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
        { maxTimeMS: 3000, projection: { _id: 1, bookingId: 1, startAt: 1, endAt: 1, counterProfileHidden: 1, 'snapshots.serviceName': 1 } }).toArray() : [],
      bookingIds.length ? connection.collection('bookings').find({ _id: { $in: bookingIds } },
        { maxTimeMS: 3000, projection: { _id: 1, bookingCode: 1, code: 1 } }).toArray() : [],
      userIds.length ? connection.collection('users').find({ _id: { $in: userIds } },
        { maxTimeMS: 3000, projection: { _id: 1, displayName: 1 } }).toArray() : []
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

  async function* streamEnrichedReviews(filter, options) {
    const cursor = Review.find(filter).select('+comment').sort({ createdAt: -1, _id: -1 })
      .maxTimeMS(5000).lean().cursor({ batchSize: REVIEW_BATCH_SIZE });
    let rows = [];
    for await (const row of cursor) {
      rows.push(row);
      if (rows.length === REVIEW_BATCH_SIZE) {
        yield* await enrichSitterReviews(rows, options);
        rows = [];
      }
    }
    if (rows.length) yield* await enrichSitterReviews(rows, options);
  }

  async function reviewPage({ filter, options, matches, inPage, page, limit }) {
    const items = [];
    const start = (page - 1) * limit;
    let total = 0;
    async function* collect() {
      for await (const row of streamEnrichedReviews(filter, options)) {
        if (!matches(row)) continue;
        if (inPage(row)) {
          if (total >= start && items.length < limit) items.push(row);
          total += 1;
        }
        yield row;
      }
    }
    const summary = await summarizeRows(collect());
    return { summary, items, page, limit, total };
  }

  async function findRatingCandidates(bookings, customerId, now, session) {
    const bounded = bookings.filter(booking => booking.visitIds?.length > 0 && booking.visitIds.length <= 60);
    if (!bounded.length) return [];
    const bookingIds = bounded.map(booking => booking._id);
    const visitIds = validOids(bounded.flatMap(booking => booking.visitIds));
    const reads = [
      () => connection.collection('visits').find({ _id: { $in: visitIds }, bookingId: { $in: bookingIds } }, {
        session, maxTimeMS: 3000, projection: { bookingId: 1, customerId: 1, sitterId: 1, version: 1, counterProfileHidden: 1,
          state: 1, completedAt: 1, closureVerification: 1, customerVisitId: 1, startAt: 1, endAt: 1,
          'snapshots.serviceName': 1, 'snapshots.pets.species': 1 }
      }).toArray(),
      () => Credit.find({ visitId: { $in: visitIds }, bookingId: { $in: bookingIds } })
        .select('visitId bookingId employeeId sourceVersion completedAt').session(session ?? null).maxTimeMS(3000).lean(),
      () => Event.find({ bookingId: { $in: bookingIds.map(String) }, type: 'BookingCompleted' }).select('bookingId at').session(session ?? null).maxTimeMS(3000).lean(),
      () => Outcome.find({ visitId: { $in: visitIds } }).select('visitId').session(session ?? null).maxTimeMS(3000).lean(),
      () => Review.find({ direction: 'CUSTOMER_TO_SITTER', customerId: String(customerId),
        $or: [{ bookingId: { $in: bookingIds.map(String) } }, { visitId: { $in: visitIds.map(String) } }]
      }).select('bookingId visitId sitterId').session(session ?? null).maxTimeMS(3000).lean()
    ];
    const rows = [];
    if (session) for (const read of reads) rows.push(await read());
    const [visits, credits, events, outcomes, existing] = session ? rows : await Promise.all(reads.map(read => read()));
    const byId = new Map(visits.map(row => [String(row._id), row]));
    const creditKey = (bid, vid, sid, version) => [bid, vid, sid, version].join(':');
    const creditBySource = new Map(credits.map(row => [
      creditKey(row.bookingId, row.visitId, row.employeeId, row.sourceVersion), row
    ]));
    const eventsByBooking = new Map(events.map(row => [row.bookingId, row]));
    const outcomeIds = new Set(outcomes.map(row => String(row.visitId)));
    const rated = new Set(existing.flatMap(row => [row.bookingId, byId.get(row.visitId)?.bookingId]
      .filter(Boolean).map(bid => `${bid}:${row.sitterId}`)));
    return bounded.map(booking => {
      const bid = String(booking._id);
      const siblings = [...new Set(booking.visitIds.map(String))].map(vid => byId.get(vid)).filter(row => row && String(row.bookingId) === bid);
      const bySitter = new Map();
      for (const visit of siblings) {
        const sid = String(visit.sitterId);
        if (!visit.sitterId || String(visit.customerId) !== String(customerId) || visit.counterProfileHidden ||
          outcomeIds.has(String(visit._id)) || rated.has(`${bid}:${sid}`)) continue;
        const credit = creditBySource.get(creditKey(bid, visit._id, sid, visit.version));
        const completedAt = verifiedCompletion({ booking, visit, siblings, credit, completion: eventsByBooking.get(bid), now });
        if (!completedAt) continue;
        const previous = bySitter.get(sid);
        if (!previous || completedAt >= previous.completedAt) {
          bySitter.set(sid, { visit, completedAt, count: (previous?.count ?? 0) + 1 });
        } else previous.count += 1;
      }
      return { booking, bySitter };
    });
  }

  return {
    async bookingRatingCandidates(booking, session) {
      const [result] = await findRatingCandidates([booking], booking.customerId, new Date(clock()), session);
      return result ? [...result.bySitter.values()] : [];
    },
    async getReview({ actor, reviewId }) {
      const row = await Review.findOne({ _id: reviewId, direction: 'CUSTOMER_TO_SITTER' }).select('+comment').lean();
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
        Review.find({ customerId: String(customerId), direction: 'CUSTOMER_TO_SITTER', state: { $in: VISIBLE_STATES } })
          .select('+comment').sort({ createdAt: -1, _id: -1 }).limit(101).lean(),
        ProductRating.find({ customerId: customerOid, status: 'SHOWN' })
          .sort({ submittedAt: -1, _id: -1 }).limit(101).lean(),
        ProductOrder.find({
          customerId: customerOid,
          channel: { $ne: COUNTER_CHANNEL },
          status: { $in: PRODUCT_RATING_ELIGIBLE_ORDER_STATUSES },
          deliveredAt: { $type: 'date' }
        }).sort({ deliveredAt: -1, _id: -1 }).limit(51).lean(),
        connection.collection('bookings').find({
          customerId: customerOid,
          counterProfileHidden: { $ne: true },
          state: { $in: ['COMPLETED', 'CLOSED', 'CANCELLED'] }
        }, {
          projection: { _id: 1, bookingCode: 1, code: 1, state: 1, completedAt: 1, closedAt: 1, visitIds: 1, 'checkoutSnapshot.customerVisits.snapshots.serviceName': 1 }
        }).sort({ _id: -1 }).limit(51).toArray()
      ]);

      const truncated = sitterReviews.length > 100 || productRatings.length > 100 || orders.length > 50 || bookings.length > 50;
      const enrichedSitterReviews = (await enrichSitterReviews(sitterReviews.slice(0, 100), { includeFullCustomer: true }))
        .filter((row) => !row.counterProfileHidden);

      const submitted = [
        ...productRatings.slice(0, 100).map((doc) => ({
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
          status: 'PUBLISHED',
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
          status: 'PUBLISHED',
          submittedAt: doc.createdAt,
          actionUrl: doc.bookingId ? `/account/bookings/${doc.bookingId}` : '/account/bookings'
        }))
      ].sort((a, b) => new Date(b.submittedAt) - new Date(a.submittedAt));

      const orderRatings = await ProductRating.find({ customerId: customerOid, orderId: { $in: orders.map(order => order._id) } })
        .select('orderId productId').lean();
      const ratedOrderLineSet = new Set(orderRatings.map((r) => `${String(r.orderId)}:${String(r.productId).toLowerCase()}`));
      const pending = [];
      const expired = [];

      for (const order of orders.slice(0, 50)) {
        const receivedMs = order.deliveredAt ? new Date(order.deliveredAt).getTime() : Number.NaN;
        if (!Number.isFinite(receivedMs) || nowMs < receivedMs) continue;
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

      const candidates = await findRatingCandidates(bookings.slice(0, 50), customerId, new Date(nowMs));
      const sitterIds = validOids(candidates.flatMap(({ bySitter }) => [...bySitter.keys()]));
      const sitterUsers = sitterIds.length ? await connection.collection('users').find({ _id: { $in: sitterIds } },
        { maxTimeMS: 3000, projection: { _id: 1, displayName: 1 } }).toArray() : [];
      const sitterNames = new Map(sitterUsers.map((u) => [String(u._id), u.displayName ?? 'Người chăm sóc']));

      for (const { booking, bySitter } of candidates) {
        const endedAt = bookingEndedAt(booking);
        if (!endedAt) continue;
        const deadlineMs = endedAt.getTime() + RATING_WINDOW_MS;
        const deadlineAt = new Date(deadlineMs).toISOString();
        const isExpired = nowMs > deadlineMs;
        const bookingIdStr = String(booking._id);
        const bookingCode = booking.bookingCode ?? booking.code ?? `BK-${bookingIdStr.slice(-6).toUpperCase()}`;
        for (const [sid, { visit: latestVisit, count }] of bySitter) {
          const entry = {
            id: `booking-sitter:${bookingIdStr}:${sid}`,
            targetType: 'SITTER',
            bookingId: bookingIdStr,
            bookingCode,
            visitId: String(latestVisit._id),
            sitterId: sid,
            title: sitterNames.get(sid) ?? 'Người chăm sóc',
            subtitle: `${latestVisit.snapshots?.serviceName ?? 'Chăm sóc thú cưng'} · ${bookingCode} (${count} buổi)`,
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
        truncated,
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
      const result = await reviewPage({
        filter: { sitterId: String(sitterId), direction: 'CUSTOMER_TO_SITTER', state: { $in: VISIBLE_STATES } },
        options: { includeFullCustomer: false },
        matches: row => !row.counterProfileHidden,
        inPage: row => !rating || row.rating === rating,
        page,
        limit
      });
      const items = result.items.map(row => ({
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

      const outcomes = Outcome.find({ sitterId: sitterOid }).select('resolution onTime').maxTimeMS(5000).lean().cursor();
      let completedVisits = 0;
      let faults = 0;
      let excused = 0;
      let onTimeCount = 0;
      let lateCount = 0;
      for await (const out of outcomes) {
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
        ...result,
        performance: {
          completedVisits,
          faults,
          excused,
          onTimeCount,
          lateCount,
          punctualityDenominator: punctualityDenom,
          onTimeRate,
          punctualityCoverage,
          confidence: completedVisits >= 20 && result.summary.count >= 10 ? 'ESTABLISHED' : 'LIMITED_HISTORY'
        },
        items
      };
    },

    async listForOperations({ actor, search, rating, state, sitterId, from, to, page = 1, limit = 20 }) {
      const includeFullCustomer = actor.roles.includes('ADMIN');
      const filter = { direction: 'CUSTOMER_TO_SITTER' };
      if (rating !== undefined) filter.rating = rating;
      if (state) filter.state = state;
      else if (!includeFullCustomer) filter.state = { $in: VISIBLE_STATES };
      if (sitterId) filter.sitterId = sitterId;
      if (from || to) {
        filter.createdAt = {
          ...(from ? { $gte: parseLocalStart(from) } : {}),
          ...(to ? { $lte: parseLocalEnd(to) } : {})
        };
      }
      const re = search ? new RegExp(escapeRegex(search), 'i') : null;
      return reviewPage({
        filter,
        options: { includeFullCustomer },
        matches: row => !re || [row.sitterName, row.serviceName, row.bookingCode, row.comment, row.bookingId,
          ...(includeFullCustomer ? [row.customerName] : [])].some(value => re.test(value ?? '')),
        inPage: () => true,
        page,
        limit
      });
    },

    async qualityOverview({ days = 30, includeHidden = false, includeProducts = true, includeSitters = true }) {
      const nowMs = clock();
      const since = days ? new Date(nowMs - days * 86_400_000) : null;
      const { ProductRating, ProductOrder } = productSalesModels(connection);

      const range = { $lte: new Date(nowMs), ...(since ? { $gte: since } : {}) };
      const responseRate = (submitted, eligible) => eligible ? Math.round((submitted / eligible) * 1000) / 10 : null;
      let product = null;
      if (includeProducts) {
        const visibility = includeHidden ? {} : { status: 'SHOWN' };
        const [summary, [cohort]] = await Promise.all([
          summarizeRows(ProductRating.find({ ...visibility, submittedAt: range }).select('rating status submittedAt')
            .maxTimeMS(5000).lean().cursor(), 'submittedAt'),
          ProductOrder.aggregate([
            { $match: {
              channel: { $ne: COUNTER_CHANNEL },
              status: { $in: PRODUCT_RATING_ELIGIBLE_ORDER_STATUSES },
              deliveredAt: range
            } },
            { $project: { productIds: { $setUnion: [{ $ifNull: ['$lines.productId', []] }, []] } } },
            { $lookup: {
              from: ProductRating.collection.name,
              localField: '_id',
              foreignField: 'orderId',
              let: { products: '$productIds' },
              pipeline: [
                { $match: { ...visibility, submittedAt: { $lte: range.$lte }, $expr: { $in: ['$productId', '$$products'] } } },
                { $group: { _id: '$productId' } },
                { $count: 'count' }
              ],
              as: 'ratings'
            } },
            { $group: {
              _id: null,
              eligible: { $sum: { $size: '$productIds' } },
              submitted: { $sum: { $ifNull: [{ $first: '$ratings.count' }, 0] } }
            } }
          ]).option({ maxTimeMS: 5000 })
        ]);
        const eligibleCount = cohort?.eligible ?? 0;
        const cohortSubmittedCount = cohort?.submitted ?? 0;
        product = {
          ...summary,
          shownCount: summary.count,
          hiddenCount: summary.totalCount - summary.count,
          eligibleCount,
          cohortSubmittedCount,
          responseRate: responseRate(cohortSubmittedCount, eligibleCount)
        };
      }

      let sitter = null;
      if (includeSitters) {
        // Each booking can have more than one rateable sitter. Ended bookings alone cannot define a review response rate.
        const [summary, endedBookingCount] = await Promise.all([
          summarizeRows(Review.find({
            direction: 'CUSTOMER_TO_SITTER', createdAt: range,
            ...(includeHidden ? {} : { state: { $in: VISIBLE_STATES } })
          })
            .select('rating state createdAt').maxTimeMS(5000).lean().cursor()),
          connection.collection('bookings').countDocuments({
            counterProfileHidden: { $ne: true },
            $or: [
              { state: { $in: ['COMPLETED', 'CLOSED', 'CANCELLED'] }, completedAt: range },
              { state: 'CLOSED', completedAt: null, closedAt: range }
            ]
          }, { maxTimeMS: 5000 })
        ]);
        sitter = { ...summary, endedBookingCount, responseRate: null };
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
              const now = new Date(value.createdAt);
              if (endedAt && now.getTime() > endedAt.getTime() + RATING_WINDOW_MS)
                fail('RATING_WINDOW_EXPIRED', 'Đã quá 7 ngày kể từ khi lịch đặt kết thúc.', 409);
              const completedAt = verifiedCompletion({ booking, visit, siblings, credit, completion, now });
              if (!completedAt)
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
