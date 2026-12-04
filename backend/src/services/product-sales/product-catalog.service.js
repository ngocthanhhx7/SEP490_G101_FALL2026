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

// Public read model: only Shown products are ever returned.
export function createProductCatalogService({ connection }) {
  const { Product, ProductRating, ProductOrder } = productSalesModels(connection);
  return Object.freeze({
    async list(query) {
      const { search, category, petType, limit, page } = parseProductQuery(query);
      const filter = { visible: true, deletedAt: null };
      if (category) filter.category = category;
      if (petType) filter.petType = petType;
      if (search) filter.name = { $regex: escapeRegex(search), $options: 'i' };
      // Code is globally unique; keep filtered shapes unchanged after skew benchmarks.
      const sort = search || category || petType ? { code: 1, _id: 1 } : { code: 1 };
      const result = await paginate(Product, { filter, sort, page, limit });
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
