import { productSalesModels } from '../../models/product.model.js';
import { parseProductQuery, parseObjectId } from '../../validators/product.validator.js';
import { sellableQuantity } from './product-order-pricing.js';
import { readProductRatingSummaries } from './product-rating.service.js';
import { productSalesErrors } from './product-sales-errors.js';
import { paginate } from '../pagination.service.js';
import { COUNTER_CHANNEL } from '../../constants/counter-sale-fields.js';

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function toProductSummary(doc, ratingSummary = { average: null, count: 0 }) {
  const available = sellableQuantity(doc);
  return {
    id: String(doc._id),
    code: doc.code,
    name: doc.name,
    description: (doc.description ?? '').slice(0, 240),
    category: doc.category,
    petType: doc.petType,
    sellingPrice: doc.sellingPrice,
    photos: doc.photos ?? [],
    available,
    inStock: available > 0,
    ratingAverage: ratingSummary?.average ?? null,
    ratingCount: ratingSummary?.count ?? 0
  };
}

const SORT_SPEC = Object.freeze({
  default: { code: 1, _id: 1 },
  price_asc: { sellingPrice: 1, code: 1, _id: 1 },
  price_desc: { sellingPrice: -1, code: 1, _id: 1 },
  rating_desc: { _ratingAverage: -1, _ratingCount: -1, code: 1, _id: 1 },
  newest: { createdAt: -1, code: 1, _id: 1 }
});

// Public read model: only Shown products are ever returned.
export function createProductCatalogService({ connection }) {
  const { Product, ProductRating, ProductOrder } = productSalesModels(connection);
  return Object.freeze({
    async list(query) {
      const { search, category, petType, minPrice, maxPrice, inStock, minRating, sort = 'default', limit, page } = parseProductQuery(query);
      const filter = { visible: true, deletedAt: null };
      if (category) filter.category = category;
      if (petType) filter.petType = petType;
      if (search) filter.name = { $regex: escapeRegex(search), $options: 'i' };
      if (minPrice !== undefined || maxPrice !== undefined) {
        filter.sellingPrice = {};
        if (minPrice !== undefined) filter.sellingPrice.$gte = minPrice;
        if (maxPrice !== undefined) filter.sellingPrice.$lte = maxPrice;
      }
      if (inStock === true) {
        filter.$expr = { $gt: [{ $subtract: ['$stockOnHand', '$quantityHeld'] }, 0] };
      } else if (inStock === false) {
        filter.$expr = { $lte: [{ $subtract: ['$stockOnHand', '$quantityHeld'] }, 0] };
      }

      const needsRatingPipeline = minRating !== undefined || sort === 'rating_desc';
      let result;
      if (!needsRatingPipeline) {
        const hasFilters = Boolean(search || category || petType || minPrice !== undefined || maxPrice !== undefined || inStock !== undefined);
        const mongoSort = sort === 'default' && !hasFilters ? { code: 1 } : SORT_SPEC[sort];
        result = await paginate(Product, { filter, sort: mongoSort, page, limit });
      } else {
        const ratingCollection = ProductRating.collection.name;
        const pipeline = [
          { $match: filter },
          {
            $lookup: {
              from: ratingCollection,
              let: { pid: '$_id' },
              pipeline: [
                { $match: { $expr: { $and: [{ $eq: ['$productId', '$$pid'] }, { $eq: ['$status', 'SHOWN'] }] } } },
                { $group: { _id: null, count: { $sum: 1 }, sum: { $sum: '$rating' } } }
              ],
              as: '_ratingStats'
            }
          },
          {
            $addFields: {
              _ratingCount: { $ifNull: [{ $arrayElemAt: ['$_ratingStats.count', 0] }, 0] },
              _ratingSum: { $ifNull: [{ $arrayElemAt: ['$_ratingStats.sum', 0] }, 0] }
            }
          },
          {
            $addFields: {
              _ratingAverage: {
                $cond: [
                  { $gt: ['$_ratingCount', 0] },
                  { $divide: [{ $round: [{ $multiply: [{ $divide: ['$_ratingSum', '$_ratingCount'] }, 10] }, 0] }, 10] },
                  null
                ]
              }
            }
          },
          ...(minRating !== undefined ? [{ $match: { _ratingCount: { $gt: 0 }, _ratingAverage: { $gte: minRating } } }] : []),
          { $sort: SORT_SPEC[sort] },
          {
            $facet: {
              items: [
                { $skip: (page - 1) * limit },
                { $limit: limit },
                { $project: { _ratingStats: 0, _ratingCount: 0, _ratingSum: 0, _ratingAverage: 0 } }
              ],
              meta: [{ $count: 'total' }]
            }
          }
        ];
        const [agg] = await Product.aggregate(pipeline);
        result = {
          items: agg?.items ?? [],
          page,
          limit,
          total: agg?.meta?.[0]?.total ?? 0
        };
      }

      const summaries = await readProductRatingSummaries(ProductRating, result.items.map((doc) => doc._id));
      return {
        ...result,
        items: result.items.map((doc) => toProductSummary(doc, summaries.get(String(doc._id).toLowerCase())))
      };
    },
    async read(productId) {
      const doc = await Product.findOne({ _id: parseObjectId(productId, 'productId'), visible: true, deletedAt: null }).lean();
      if (!doc) throw productSalesErrors.notFound();
      // Read-only gross completed units, not revenue/net returns. Use the existing
      // lines.productId index; never expose individual order/customer details.
      const [summaries, sold] = await Promise.all([
        readProductRatingSummaries(ProductRating, [doc._id]),
        ProductOrder.aggregate([
          { $match: { 'lines.productId': doc._id, $or: [
            { channel: { $ne: COUNTER_CHANNEL }, status: { $in: ['DELIVERED', 'PICKED_UP'] } },
            { channel: COUNTER_CHANNEL, status: 'COMPLETED', paid: true }
          ] } },
          { $unwind: '$lines' },
          { $match: { 'lines.productId': doc._id } },
          { $group: { _id: null, quantity: { $sum: '$lines.quantity' } } }
        ])
      ]);
      return { ...toProductSummary(doc, summaries.get(String(doc._id).toLowerCase())),
        description: doc.description ?? '', soldQuantity: sold[0]?.quantity ?? 0 };
    }
  });
}
