import { productSalesModels } from '../../models/product.model.js';
import { PRODUCT_PERMISSIONS } from '../../constants/product-permissions.js';
import {
  parseStockQuery,
  parseStockHistoryQuery,
  parseGlobalStockHistoryQuery
} from '../../validators/stock-list.validator.js';
import { parseObjectId } from '../../validators/product.validator.js';
import { createStockHistoryService } from './stock-history.service.js';
import { paginate } from '../pagination.service.js';
import { productSalesErrors } from './product-sales-errors.js';
import { STOCK_AVAILABLE_EXPRESSION, STOCK_OUT_EXPRESSION, createStockLowFilters } from './stock-low-filter.js';

const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SORT_SPEC = Object.freeze({
  name_asc: { sort: { name: 1, _id: 1 }, collation: { locale: 'vi' } },
  stock_asc: { sort: { stockOnHandSafe: 1, code: 1, _id: 1 } },
  stock_desc: { sort: { stockOnHandSafe: -1, code: 1, _id: 1 } },
  available_asc: { sort: { available: 1, code: 1, _id: 1 } },
  available_desc: { sort: { available: -1, code: 1, _id: 1 } }
});

function requireStockViewer(actor) {
  if (actor?.state !== 'ACTIVE' || !Array.isArray(actor.roles)
    || typeof actor.userId !== 'string' || !/^[a-f\d]{24}$/iu.test(actor.userId)) throw productSalesErrors.unauthenticated();
  if (!actor.roles.some(role => PRODUCT_PERMISSIONS.VIEW_STOCK.includes(role))) throw productSalesErrors.forbidden();
}
function toStock(doc, stockLow) {
  const stockOnHand = doc.stockOnHand ?? 0, quantityHeld = doc.quantityHeld ?? 0;
  const available = stockOnHand - quantityHeld;
  return {
    id: String(doc._id),
    code: doc.code,
    name: doc.name,
    category: doc.category,
    petType: doc.petType,
    visible: doc.visible === true,
    stockOnHand,
    quantityHeld,
    available,
    status: stockLow.statusOf(available),
    version: doc.version ?? 0,
    updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : null
  };
}

async function listSortedProducts(Product, { filter, sort, page, limit }) {
  if (sort === 'code_asc') {
    return paginate(Product, { filter, sort: { code: 1, _id: 1 }, page, limit });
  }
  const spec = SORT_SPEC[sort];
  const agg = Product.aggregate([
    { $match: filter },
    {
      $addFields: {
        available: STOCK_AVAILABLE_EXPRESSION,
        stockOnHandSafe: { $ifNull: ['$stockOnHand', 0] }
      }
    },
    { $sort: spec.sort },
    {
      $facet: {
        items: [{ $skip: (page - 1) * limit }, { $limit: limit }],
        total: [{ $count: 'n' }]
      }
    }
  ]).option({ maxTimeMS: 5000 });
  if (spec.collation) agg.collation(spec.collation);
  const [facet] = await agg;
  return {
    items: facet?.items ?? [],
    page,
    limit,
    total: facet?.total?.[0]?.n ?? 0
  };
}

// Read models only: no stock reservation, receipt write, or order lifecycle changes.
// lowStockThreshold comes from the system configuration (LOW_STOCK_THRESHOLD, D-209).
export function createStockListService({ connection, cursorSecret, clock = Date.now, lowStockThreshold }) {
  const { Product } = productSalesModels(connection);
  const stockLow = createStockLowFilters(lowStockThreshold);
  const tabExpressions = Object.freeze({
    LOW_STOCK: stockLow.lowExpression,
    IN_STOCK: stockLow.inStockExpression,
    LOW_ONLY: stockLow.lowOnlyExpression,
    OUT_OF_STOCK: STOCK_OUT_EXPRESSION
  });
  const history = createStockHistoryService({ connection, cursorSecret, clock });
  return Object.freeze({
    async list(actor, query) {
      requireStockViewer(actor);
      const { tab, search, category, visible, sort, page, limit } = parseStockQuery(query);
      const filter = { deletedAt: null };
      if (tabExpressions[tab]) filter.$expr = tabExpressions[tab];
      if (category) filter.category = category;
      if (typeof visible === 'boolean') filter.visible = visible;
      if (search) {
        const pattern = { $regex: escapeRegex(search), $options: 'i' };
        filter.$or = [{ name: pattern }, { code: pattern }];
      }
      const [result, counts] = await Promise.all([
        listSortedProducts(Product, { filter, sort, page, limit }),
        stockLow.countSummary(Product)
      ]);
      return {
        ...result,
        items: result.items.map(doc => toStock(doc, stockLow)),
        counts,
        lowStockThreshold: stockLow.threshold
      };
    },
    async history(actor, productId, query) {
      requireStockViewer(actor);
      const id = parseObjectId(productId, 'productId');
      const { limit, cursor } = parseStockHistoryQuery(query);
      const product = await Product.findOne({ _id: id, deletedAt: null }).lean();
      if (!product) throw productSalesErrors.notFound();
      return { product: toStock(product, stockLow), ...await history.page({ actorId: actor.userId, productId: String(product._id), limit, cursor }) };
    },
    async globalHistory(actor, query) {
      requireStockViewer(actor);
      const parsed = parseGlobalStockHistoryQuery(query);
      return history.listGlobal(parsed);
    }
  });
}
