export const STOCK_PAGE_SIZE = 20;
export const STOCK_PAGE_SIZE_OPTIONS = Object.freeze([10, 20, 50]);
export const STOCK_HISTORY_LIMIT = 20;
export const STOCK_SEARCH_MAX_LENGTH = 100;
export const STOCK_DEFAULT_LOW_THRESHOLD = 5;

export const STOCK_TABS = Object.freeze([
  ['ALL', 'Tất cả'],
  ['LOW_STOCK', 'Cần bổ sung'],
  ['LOW_ONLY', 'Sắp hết'],
  ['OUT_OF_STOCK', 'Hết hàng'],
  ['IN_STOCK', 'Còn hàng']
]);

export const STOCK_SORT_OPTIONS = Object.freeze([
  ['code_asc', 'Mã sản phẩm (A–Z)'],
  ['name_asc', 'Tên sản phẩm (A–Z)'],
  ['available_asc', 'Có thể bán: thấp đến cao'],
  ['available_desc', 'Có thể bán: cao đến thấp'],
  ['stock_asc', 'Tồn thực tế: thấp đến cao'],
  ['stock_desc', 'Tồn thực tế: cao đến thấp']
]);

export const STOCK_VISIBILITY_OPTIONS = Object.freeze([
  ['', 'Tất cả hiển thị'],
  ['true', 'Đang bán trên cửa hàng'],
  ['false', 'Đang ẩn']
]);

export const STOCK_HISTORY_FILTER_OPTIONS = Object.freeze([
  ['ALL', 'Tất cả giao dịch'],
  ['GOODS_RECEIPT', 'Phiếu nhập hàng'],
  ['STOCK_ADJUSTMENT', 'Tất cả điều chỉnh'],
  ['ADJUSTMENT_DECREASE', 'Điều chỉnh giảm tồn'],
  ['ADJUSTMENT_INCREASE', 'Điều chỉnh tăng tồn'],
  ['FAULTY_EXCHANGE', 'Đổi hàng lỗi']
]);

export const STOCK_STATUSES = Object.freeze({
  IN_STOCK: { label: 'Còn hàng', className: 'pwc-inv-status--in' },
  LOW_STOCK: { label: 'Sắp hết', className: 'pwc-inv-status--low' },
  OUT_OF_STOCK: { label: 'Hết hàng', className: 'pwc-inv-status--out' }
});

export const STOCK_HISTORY_KINDS = Object.freeze({
  GOODS_RECEIPT: 'Phiếu nhập',
  STOCK_ADJUSTMENT: 'Điều chỉnh',
  FAULTY_EXCHANGE: 'Đổi hàng lỗi'
});

export const STOCK_FAILURE_TEXT = 'Chưa thể hoàn tất. Vui lòng thử lại sau.';
