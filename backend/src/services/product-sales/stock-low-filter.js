import { DEFAULT_STOCK_LOW_THRESHOLD, STOCK_LOW_THRESHOLD_MAX } from '../../constants/stock-list-fields.js';

// $ifNull also supports pre-default legacy product records.
export const STOCK_AVAILABLE_EXPRESSION = Object.freeze({
  $subtract: [{ $ifNull: ['$stockOnHand', 0] }, { $ifNull: ['$quantityHeld', 0] }]
});

export const STOCK_OUT_EXPRESSION = Object.freeze({
  $lte: [STOCK_AVAILABLE_EXPRESSION, 0]
});

// Stock List (UC-71) and the Sale Staff Dashboard (UC-94) build their filters here from the same configured
// threshold, so the two low-stock counts cannot differ.
export function createStockLowFilters(threshold = DEFAULT_STOCK_LOW_THRESHOLD) {
  if (!Number.isSafeInteger(threshold) || threshold < 0 || threshold > STOCK_LOW_THRESHOLD_MAX) {
    throw new TypeError('Invalid low-stock threshold');
  }
  const low = Object.freeze({ $lte: [STOCK_AVAILABLE_EXPRESSION, threshold] });
  const inStock = Object.freeze({ $gt: [STOCK_AVAILABLE_EXPRESSION, threshold] });
  const lowOnly = Object.freeze({ $and: [{ $gt: [STOCK_AVAILABLE_EXPRESSION, 0] }, low] });
  const lowFilter = Object.freeze({ deletedAt: null, $expr: low });

  return Object.freeze({
    threshold,
    lowExpression: low,
    inStockExpression: inStock,
    lowOnlyExpression: lowOnly,
    lowFilter,
    statusOf: available => available <= 0 ? 'OUT_OF_STOCK' : available <= threshold ? 'LOW_STOCK' : 'IN_STOCK',
    countLow: Product => Product.countDocuments(lowFilter),
    async countSummary(Product) {
      const [summary] = await Product.aggregate([
        { $match: { deletedAt: null } },
        {
          $group: {
            _id: null,
            ALL: { $sum: 1 },
            LOW_STOCK: { $sum: { $cond: [low, 1, 0] } },
            IN_STOCK: { $sum: { $cond: [inStock, 1, 0] } },
            LOW_ONLY: { $sum: { $cond: [lowOnly, 1, 0] } },
            OUT_OF_STOCK: { $sum: { $cond: [STOCK_OUT_EXPRESSION, 1, 0] } }
          }
        }
      ]).option({ maxTimeMS: 5000 });
      return {
        ALL: summary?.ALL ?? 0,
        LOW_STOCK: summary?.LOW_STOCK ?? 0,
        IN_STOCK: summary?.IN_STOCK ?? 0,
        LOW_ONLY: summary?.LOW_ONLY ?? 0,
        OUT_OF_STOCK: summary?.OUT_OF_STOCK ?? 0
      };
    }
  });
}
