// Temporary shared threshold until the team confirms the stock policy (D-209).
export const STOCK_LOW_THRESHOLD = 5;
export const STOCK_TABS = Object.freeze(['ALL', 'LOW_STOCK', 'IN_STOCK', 'LOW_ONLY', 'OUT_OF_STOCK']);
export const STOCK_SORT_OPTIONS = Object.freeze([
  'code_asc',
  'name_asc',
  'stock_asc',
  'stock_desc',
  'available_asc',
  'available_desc'
]);
export const STOCK_HISTORY_KINDS = Object.freeze(['GOODS_RECEIPT', 'STOCK_ADJUSTMENT', 'FAULTY_EXCHANGE']);
export const STOCK_HISTORY_FILTER_KINDS = Object.freeze([
  'ALL',
  'GOODS_RECEIPT',
  'STOCK_ADJUSTMENT',
  'ADJUSTMENT_INCREASE',
  'ADJUSTMENT_DECREASE',
  'FAULTY_EXCHANGE'
]);
