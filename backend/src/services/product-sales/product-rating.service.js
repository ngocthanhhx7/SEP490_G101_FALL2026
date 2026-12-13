import { Types } from 'mongoose';
import { productSalesModels } from '../../models/product.model.js';
import { userModel } from '../../models/user.model.js';
import { COUNTER_CHANNEL } from '../../constants/counter-sale-fields.js';
import {
  PRODUCT_RATING_ELIGIBLE_ORDER_STATUSES,
  PRODUCT_RATING_WINDOW_MS
} from '../../constants/product-rating-fields.js';
import { parseObjectId } from '../../validators/product.validator.js';
import {
  parseAdminRatingListQuery,
  parseHideProductRating,
  parsePublicRatingListQuery,
  parseShowProductRating,
  parseSubmitProductRating
} from '../../validators/product-rating.validator.js';
import { roundRatingAverage, shortenCustomerName } from '../../utils/product-rating-name.js';
import { productSalesErrors, requireCustomer, requireRatingModerator, requireRatingViewer } from './product-sales-errors.js';
import { isFixtureKey, loadFixtureUserIds } from '../fixture-isolation.service.js';

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const toOid = (value) => (value instanceof Types.ObjectId ? value : new Types.ObjectId(String(value)));

const emptyDistribution = () => ({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 });

// Computes { average, count, distribution } from SHOWN ratings only for each requested product ID.
export async function readProductRatingSummaries(ProductRating, productIds) {
  const summaries = new Map();
  if (!ProductRating || typeof ProductRating.aggregate !== 'function' || !Array.isArray(productIds) || productIds.length === 0) {
    return summaries;
  }
  const uniqueIds = [...new Set(productIds.map((id) => String(id).toLowerCase()))].map(toOid);
  const rows = await ProductRating.aggregate([
    { $match: { productId: { $in: uniqueIds }, status: 'SHOWN' } },
    {
      $group: {
        _id: '$productId',
        count: { $sum: 1 },
        sum: { $sum: '$rating' },
        s1: { $sum: { $cond: [{ $eq: ['$rating', 1] }, 1, 0] } },
        s2: { $sum: { $cond: [{ $eq: ['$rating', 2] }, 1, 0] } },
        s3: { $sum: { $cond: [{ $eq: ['$rating', 3] }, 1, 0] } },
        s4: { $sum: { $cond: [{ $eq: ['$rating', 4] }, 1, 0] } },
        s5: { $sum: { $cond: [{ $eq: ['$rating', 5] }, 1, 0] } }
      }
    }
  ]);
  for (const row of rows) {
    summaries.set(String(row._id).toLowerCase(), {
      average: roundRatingAverage(row.sum, row.count),
      count: row.count,
      distribution: {
        1: row.s1 ?? 0,
        2: row.s2 ?? 0,
        3: row.s3 ?? 0,
        4: row.s4 ?? 0,
        5: row.s5 ?? 0
      }
    });
  }
  return summaries;
}

// Per-order rating eligibility for My Orders lines (R3 GBR-54, UC-97).
export function computeOrderLineRatingState(order, ratedProductIds, nowMs) {
  const eligibleOrder = order.channel !== COUNTER_CHANNEL
    && PRODUCT_RATING_ELIGIBLE_ORDER_STATUSES.includes(order.status)
    && Boolean(order.deliveredAt);
  const receivedMs = eligibleOrder ? new Date(order.deliveredAt).getTime() : Number.NaN;
  const ratingDeadlineAt = eligibleOrder && Number.isFinite(receivedMs)
    ? new Date(receivedMs + PRODUCT_RATING_WINDOW_MS)
    : null;
  const inWindow = Boolean(ratingDeadlineAt) && nowMs >= receivedMs && nowMs <= ratingDeadlineAt.getTime();
  return (productId) => {
    const rated = ratedProductIds.has(String(productId).toLowerCase());
    return {
      rated,
      canRate: inWindow && !rated,
      ratingDeadlineAt
    };
  };
}

// Public view: NEVER exposes full customerName, customerId, orderId, orderCode or hidden details.
function toPublicRatingView(doc, fixtureUserIds = new Set()) {
  const simulatedDemo = isFixtureKey(doc.fixtureKey) || fixtureUserIds.has(String(doc.customerId));
  return {
    id: String(doc._id),
    reviewerName: shortenCustomerName(doc.customerName),
    rating: doc.rating,
    comment: doc.comment ?? '',
    submittedAt: doc.submittedAt,
    ...(simulatedDemo ? { simulatedDemo: true } : {})
  };
}

function toCustomerSubmittedView(doc) {
  return {
    id: String(doc._id),
    orderId: String(doc.orderId),
    orderCode: doc.orderCode,
    productId: String(doc.productId),
    productCode: doc.productCode,
    productName: doc.productName,
    reviewerName: shortenCustomerName(doc.customerName),
    rating: doc.rating,
    comment: doc.comment ?? '',
    submittedAt: doc.submittedAt,
    status: doc.status
  };
}

function toAdminRatingView(doc, fixtureUserIds = new Set(), { maskCustomer = false } = {}) {
  const hidden = doc.status === 'HIDDEN';
  const simulatedDemo = isFixtureKey(doc.fixtureKey) || fixtureUserIds.has(String(doc.customerId));
  return {
    id: String(doc._id),
    submittedAt: doc.submittedAt,
    productId: String(doc.productId),
    productCode: doc.productCode,
    productName: doc.productName,
    orderId: String(doc.orderId),
    orderCode: doc.orderCode,
    ...(maskCustomer ? {} : { customerId: String(doc.customerId) }),
    customerName: maskCustomer ? shortenCustomerName(doc.customerName) : doc.customerName,
    rating: doc.rating,
    comment: doc.comment ?? '',
    status: doc.status,
    hiddenReason: hidden ? (doc.hiddenReason ?? '') : null,
    hiddenBy: !maskCustomer && hidden && doc.hiddenBy ? String(doc.hiddenBy) : null,
    hiddenByName: hidden ? (doc.hiddenByName ?? null) : null,
    hiddenAt: hidden ? (doc.hiddenAt ?? null) : null,
    version: doc.version ?? 0,
    ...(simulatedDemo ? { simulatedDemo: true } : {})
  };
}

function buildAdminRatingFilter({ product, rating, status, from, to }) {
  const filter = {};
  if (status && status !== 'ALL') filter.status = status;
  if (rating !== undefined) filter.rating = rating;
  if (from || to) {
    filter.submittedAt = {
      ...(from ? { $gte: new Date(`${from}T00:00:00+07:00`) } : {}),
      ...(to ? { $lte: new Date(new Date(`${to}T00:00:00+07:00`).getTime() + 86_400_000 - 1) } : {})
    };
  }
  if (product) {
    const pattern = escapeRegex(product);
    filter.$or = [
      { productName: { $regex: pattern, $options: 'i' } },
      { productCode: { $regex: pattern, $options: 'i' } },
      { orderCode: { $regex: pattern, $options: 'i' } }
    ];
  }
  return filter;
}

async function aggregateAdminSummary(ProductRating, filter) {
  if (typeof ProductRating.aggregate !== 'function') {
    return { average: null, count: 0, shownCount: 0, hiddenCount: 0, negativeCount: 0, distribution: emptyDistribution() };
  }
  const [agg] = await ProductRating.aggregate([
    { $match: filter },
    {
      $group: {
        _id: null,
        count: { $sum: 1 },
        sum: { $sum: '$rating' },
        shownCount: { $sum: { $cond: [{ $eq: ['$status', 'SHOWN'] }, 1, 0] } },
        hiddenCount: { $sum: { $cond: [{ $eq: ['$status', 'HIDDEN'] }, 1, 0] } },
        negativeCount: { $sum: { $cond: [{ $lte: ['$rating', 2] }, 1, 0] } },
        s1: { $sum: { $cond: [{ $eq: ['$rating', 1] }, 1, 0] } },
        s2: { $sum: { $cond: [{ $eq: ['$rating', 2] }, 1, 0] } },
        s3: { $sum: { $cond: [{ $eq: ['$rating', 3] }, 1, 0] } },
        s4: { $sum: { $cond: [{ $eq: ['$rating', 4] }, 1, 0] } },
        s5: { $sum: { $cond: [{ $eq: ['$rating', 5] }, 1, 0] } }
      }
    }
  ]);
  if (!agg || !agg.count) {
    return { average: null, count: 0, shownCount: 0, hiddenCount: 0, negativeCount: 0, distribution: emptyDistribution() };
  }
  return {
    average: roundRatingAverage(agg.sum, agg.count),
    count: agg.count,
    shownCount: agg.shownCount ?? 0,
    hiddenCount: agg.hiddenCount ?? 0,
    negativeCount: agg.negativeCount ?? 0,
    distribution: {
      1: agg.s1 ?? 0,
      2: agg.s2 ?? 0,
      3: agg.s3 ?? 0,
      4: agg.s4 ?? 0,
      5: agg.s5 ?? 0
    }
  };
}

export function createProductRatingService({ connection, clock = Date.now }) {
  const { Product, ProductOrder, ProductRating } = productSalesModels(connection);
  const getUser = () => userModel(connection);

  return Object.freeze({
    // UC-97: Customer rates a single product line of their own delivered/picked-up online order within 30 days.
    async submit(actor, rawOrderId, body) {
      const customerId = requireCustomer(actor);
      const orderId = parseObjectId(rawOrderId, 'orderId');
      const input = parseSubmitProductRating(body);

      const order = await ProductOrder.findById(orderId).lean();
      if (!order) throw productSalesErrors.notFound();

      if (order.channel === COUNTER_CHANNEL) {
        if (order.customerId && String(order.customerId) !== customerId) {
          throw productSalesErrors.forbidden();
        }
        throw productSalesErrors.ratingCounterOrderNotAllowed();
      }
      if (String(order.customerId) !== customerId) {
        throw productSalesErrors.forbidden();
      }
      if (!PRODUCT_RATING_ELIGIBLE_ORDER_STATUSES.includes(order.status) || !order.deliveredAt) {
        throw productSalesErrors.ratingOrderNotEligible(order.status);
      }

      const line = (order.lines ?? []).find((row) => String(row.productId).toLowerCase() === input.productId.toLowerCase());
      if (!line) {
        throw productSalesErrors.invalidRequest('Product does not belong to this order');
      }

      const existing = await ProductRating.exists({ orderId: order._id, productId: line.productId });
      if (existing) throw productSalesErrors.ratingAlreadySubmitted();

      const now = new Date(clock());
      const receivedAt = new Date(order.deliveredAt);
      const deadlineAt = new Date(receivedAt.getTime() + PRODUCT_RATING_WINDOW_MS);
      if (now.getTime() < receivedAt.getTime() || now.getTime() > deadlineAt.getTime()) {
        throw productSalesErrors.ratingWindowExpired();
      }

      const customer = await getUser().findById(customerId).select('displayName').lean();
      const customerName = customer?.displayName?.trim() || 'Khách hàng';

      try {
        const created = await ProductRating.create({
          orderId: order._id,
          orderCode: order.code,
          productId: line.productId,
          productCode: line.productCode,
          productName: line.productName,
          customerId: toOid(customerId),
          customerName,
          rating: input.rating,
          comment: input.comment,
          submittedAt: now,
          status: 'SHOWN',
          version: 0
        });
        return toCustomerSubmittedView(created.toObject());
      } catch (error) {
        // Unique index { orderId: 1, productId: 1 } guarantees single rating even under concurrent requests (GBR-54).
        if (error?.code === 11000) throw productSalesErrors.ratingAlreadySubmitted();
        throw error;
      }
    },

    // UC-56: Public shown ratings for a visible product, newest first, 10 per page, shortened reviewer name only.
    async listPublic(rawProductId, query) {
      const productId = parseObjectId(rawProductId, 'productId');
      const { page, limit } = parsePublicRatingListQuery(query);
      const exists = await Product.exists({ _id: productId, visible: true, deletedAt: null });
      if (!exists) throw productSalesErrors.notFound();

      const oidProduct = toOid(productId);
      const [docs, summaries] = await Promise.all([
        ProductRating.find({ productId: oidProduct, status: 'SHOWN' })
          .sort({ submittedAt: -1, _id: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .select('customerId customerName rating comment submittedAt fixtureKey')
          .lean(),
        readProductRatingSummaries(ProductRating, [oidProduct])
      ]);
      const fixtureUserIds = await loadFixtureUserIds(connection, docs.map((doc) => doc.customerId));
      const found = summaries.get(productId.toLowerCase());
      const summary = {
        average: found?.average ?? null,
        count: found?.count ?? 0
      };
      const distribution = found?.distribution ?? emptyDistribution();
      return {
        summary,
        distribution,
        items: docs.map((doc) => toPublicRatingView(doc, fixtureUserIds)),
        page,
        limit,
        total: summary.count
      };
    },

    // UC-98: Admin list of all ratings (shown and hidden), filtered by product/orderCode/stars/status/date, newest first, 20 per page.
    async listAdmin(actor, query) {
      requireRatingModerator(actor);
      const parsed = parseAdminRatingListQuery(query);
      const { page, limit } = parsed;
      const filter = buildAdminRatingFilter(parsed);
      const [docs, total, summary] = await Promise.all([
        ProductRating.find(filter)
          .sort({ submittedAt: -1, _id: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        ProductRating.countDocuments(filter),
        aggregateAdminSummary(ProductRating, filter)
      ]);
      const fixtureUserIds = await loadFixtureUserIds(connection, docs.map((doc) => doc.customerId));
      return {
        items: docs.map((doc) => toAdminRatingView(doc, fixtureUserIds)),
        summary,
        page,
        limit,
        total
      };
    },

    // Read-only list for Sale Staff & Admin (Sale Staff sees shortened customer names and no customerId).
    async listForSaleStaff(actor, query) {
      requireRatingViewer(actor);
      const isAdmin = actor.roles.includes('ADMIN');
      const parsed = parseAdminRatingListQuery(query);
      if (!isAdmin && parsed.status === 'HIDDEN') throw productSalesErrors.forbidden();
      if (!isAdmin) parsed.status = 'SHOWN';
      const { page, limit } = parsed;
      const filter = buildAdminRatingFilter(parsed);
      const [docs, total, summary] = await Promise.all([
        ProductRating.find(filter)
          .sort({ submittedAt: -1, _id: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        ProductRating.countDocuments(filter),
        aggregateAdminSummary(ProductRating, filter)
      ]);
      const fixtureUserIds = await loadFixtureUserIds(connection, docs.map((doc) => doc.customerId));
      return {
        items: docs.map((doc) => toAdminRatingView(doc, fixtureUserIds, { maskCustomer: !isAdmin })),
        summary,
        page,
        limit,
        total
      };
    },

    // UC-98: Admin hides a shown rating with a mandatory reason. Customer is NOT notified (GBR-54).
    async hide(actor, rawRatingId, body) {
      const adminId = requireRatingModerator(actor);
      const ratingId = parseObjectId(rawRatingId, 'ratingId');
      const { reason } = parseHideProductRating(body);

      const admin = await getUser().findById(adminId).select('displayName').lean();
      const now = new Date(clock());
      const updated = await ProductRating.findOneAndUpdate(
        { _id: ratingId, status: 'SHOWN' },
        {
          $set: {
            status: 'HIDDEN',
            hiddenReason: reason,
            hiddenBy: toOid(adminId),
            hiddenByName: admin?.displayName?.trim() || 'Admin',
            hiddenAt: now
          },
          $inc: { version: 1 }
        },
        { returnDocument: 'after' }
      ).lean();

      if (!updated) {
        const existing = await ProductRating.findById(ratingId).select('status').lean();
        if (!existing) throw productSalesErrors.notFound();
        throw productSalesErrors.ratingStateConflict(existing.status);
      }
      const fixtureUserIds = await loadFixtureUserIds(connection, [updated.customerId]);
      return toAdminRatingView(updated, fixtureUserIds);
    },

    // UC-98: Admin restores a hidden rating to SHOWN. Customer is NOT notified (GBR-54).
    async show(actor, rawRatingId, body) {
      requireRatingModerator(actor);
      const ratingId = parseObjectId(rawRatingId, 'ratingId');
      parseShowProductRating(body);

      const updated = await ProductRating.findOneAndUpdate(
        { _id: ratingId, status: 'HIDDEN' },
        {
          $set: { status: 'SHOWN' },
          $unset: { hiddenReason: 1, hiddenBy: 1, hiddenByName: 1, hiddenAt: 1 },
          $inc: { version: 1 }
        },
        { returnDocument: 'after' }
      ).lean();

      if (!updated) {
        const existing = await ProductRating.findById(ratingId).select('status').lean();
        if (!existing) throw productSalesErrors.notFound();
        throw productSalesErrors.ratingStateConflict(existing.status);
      }
      const fixtureUserIds = await loadFixtureUserIds(connection, [updated.customerId]);
      return toAdminRatingView(updated, fixtureUserIds);
    }
  });
}
