import { STOCK_LOW_THRESHOLD } from '../../constants/stock-list-fields.js';

// $ifNull also supports pre-default legacy product records.
export const STOCK_AVAILABLE_EXPRESSION = Object.freeze({
  $subtract: [{ $ifNull: ['$stockOnHand', 0] }, { $ifNull: ['$quantityHeld', 0] }]
});

export const STOCK_LOW_EXPRESSION = Object.freeze({
  $lte: [STOCK_AVAILABLE_EXPRESSION, STOCK_LOW_THRESHOLD]
});

export const STOCK_IN_EXPRESSION = Object.freeze({
  $gt: [STOCK_AVAILABLE_EXPRESSION, STOCK_LOW_THRESHOLD]
});

export const STOCK_LOW_ONLY_EXPRESSION = Object.freeze({
  $and: [
    { $gt: [STOCK_AVAILABLE_EXPRESSION, 0] },
    { $lte: [STOCK_AVAILABLE_EXPRESSION, STOCK_LOW_THRESHOLD] }
  ]
});

export const STOCK_OUT_EXPRESSION = Object.freeze({
  $lte: [STOCK_AVAILABLE_EXPRESSION, 0]
});

export const STOCK_LOW_FILTER = Object.freeze({
  deletedAt: null,
  $expr: STOCK_LOW_EXPRESSION
});

export function countLowStockProducts(Product) {
  return Product.countDocuments(STOCK_LOW_FILTER);
}

export async function countStockSummary(Product) {
  const [summary] = await Product.aggregate([
    { $match: { deletedAt: null } },
    {
      $group: {
        _id: null,
        ALL: { $sum: 1 },
        LOW_STOCK: { $sum: { $cond: [STOCK_LOW_EXPRESSION, 1, 0] } },
        IN_STOCK: { $sum: { $cond: [STOCK_IN_EXPRESSION, 1, 0] } },
        LOW_ONLY: { $sum: { $cond: [STOCK_LOW_ONLY_EXPRESSION, 1, 0] } },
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
