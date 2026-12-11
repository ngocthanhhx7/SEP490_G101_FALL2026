import { PRODUCT_PERMISSIONS } from '../../constants/product-permissions.js';
import { productSalesModels } from '../../models/product.model.js';
import { COUNTER_CHANNEL } from '../../constants/counter-sale-fields.js';
import { AppError } from '../../utils/app-error.js';
import { hasRole } from '../../utils/roles.js';
import { productSalesErrors } from './product-sales-errors.js';
import { productOrderTabFilter, readProductOrderTabCounts } from './product-order-tab-counts.js';
import { STOCK_AVAILABLE_EXPRESSION, createStockLowFilters } from './stock-low-filter.js';

const ROW_LIMIT = 10;
const ONLINE_ORDER = { channel: { $ne: COUNTER_CHANNEL } };
const orderFields = '_id code status createdAt updatedAt pickupDeadlineAt';

function priority(item) {
  if (item.kind === 'ORDER_PICKUP') return item.isOverdue ? 0 : 1;
  if (item.kind === 'ORDER_RETURN' || item.kind === 'CLAIM_CHECK') return 2;
  return 3;
}

function attentionTime(item) {
  if (item.kind === 'ORDER_PICKUP') return item.pickupDeadlineAt ? +new Date(item.pickupDeadlineAt) : Infinity;
  if (item.kind === 'ORDER_RETURN') return +new Date(item.updatedAt);
  return +new Date(item.createdAt);
}

export function sortSaleStaffActions(items) {
  return [...items].sort((left, right) => priority(left) - priority(right)
    || attentionTime(left) - attentionTime(right)
    || left.id.localeCompare(right.id)).slice(0, ROW_LIMIT);
}

// lowStockThreshold comes from the system configuration (LOW_STOCK_THRESHOLD, D-209), as for Stock List.
export function createSaleStaffDashboardService({ connection, clock = Date.now, models = productSalesModels(connection), lowStockThreshold }) {
  const { Product, ProductOrder, FaultyProductClaim } = models;
  const stockLow = createStockLowFilters(lowStockThreshold);

  async function orderRows(filter, sort) {
    return ProductOrder.find({ ...ONLINE_ORDER, ...filter }).select(orderFields).sort(sort).limit(ROW_LIMIT).lean();
  }

  return Object.freeze({
    async read(actor) {
      if (actor?.state !== 'ACTIVE') throw productSalesErrors.unauthenticated();
      if (!PRODUCT_PERMISSIONS.VIEW_SALE_STAFF_DASHBOARD.some((role) => hasRole(actor.roles, role))) {
        throw productSalesErrors.forbidden();
      }

      try {
        const now = new Date(clock());
        const [orderCounts, LOW_STOCK, CLAIMS_TO_CHECK, ready, undatedReady, returning, placed, claims, lowStock] = await Promise.all([
          readProductOrderTabCounts(ProductOrder),
          stockLow.countLow(Product),
          FaultyProductClaim.countDocuments({ status: 'WAITING_CHECK' }),
          orderRows({ status: 'READY', pickupDeadlineAt: { $ne: null } }, { pickupDeadlineAt: 1, _id: 1 }),
          orderRows({ status: 'READY', pickupDeadlineAt: null }, { createdAt: 1, _id: 1 }),
          orderRows({ status: 'BEING_RETURNED' }, { updatedAt: 1, _id: 1 }),
          orderRows(productOrderTabFilter('PREPARE'), { createdAt: 1, _id: 1 }),
          FaultyProductClaim.find({ status: 'WAITING_CHECK' }).select('_id code status createdAt updatedAt')
            .sort({ createdAt: 1, _id: 1 }).limit(ROW_LIMIT).lean(),
          Product.aggregate([
            { $match: stockLow.lowFilter },
            { $addFields: { available: STOCK_AVAILABLE_EXPRESSION } },
            { $sort: { available: 1, _id: 1 } },
            { $limit: ROW_LIMIT },
            { $project: { code: 1, name: 1, stockOnHand: { $ifNull: ['$stockOnHand', 0] },
              quantityHeld: { $ifNull: ['$quantityHeld', 0] }, available: 1 } }
          ]).option({ maxTimeMS: 5000 })
        ]);
        const toAction = (row, kind) => ({ id: String(row._id), kind, code: row.code, status: row.status,
          createdAt: row.createdAt, updatedAt: row.updatedAt ?? null, pickupDeadlineAt: row.pickupDeadlineAt ?? null,
          isOverdue: kind === 'ORDER_PICKUP' && row.pickupDeadlineAt !== null
            && row.pickupDeadlineAt !== undefined && +new Date(row.pickupDeadlineAt) < +now });
        return {
          counts: { PREPARE: orderCounts.PREPARE, AWAITING_PICKUP: orderCounts.AWAITING_PICKUP,
            RETURNING: orderCounts.RETURNING, LOW_STOCK, CLAIMS_TO_CHECK },
          actionQueue: sortSaleStaffActions([
            ...ready.map(row => toAction(row, 'ORDER_PICKUP')),
            ...undatedReady.map(row => toAction(row, 'ORDER_PICKUP')),
            ...returning.map(row => toAction(row, 'ORDER_RETURN')),
            ...claims.map(row => toAction(row, 'CLAIM_CHECK')),
            ...placed.map(row => toAction(row, 'ORDER_PREPARE'))
          ]),
          lowStockItems: lowStock.map(row => ({ id: String(row._id), code: row.code, name: row.name,
            stockOnHand: row.stockOnHand, quantityHeld: row.quantityHeld, available: row.available })),
          lowStockThreshold: stockLow.threshold
        };
      } catch {
        throw new AppError(503, 'SALES_DASHBOARD_SOURCE_UNAVAILABLE', 'Could not read sale staff dashboard counts');
      }
    }
  });
}
