export const STOCK_ADJUSTMENT_PAGE_SIZE = 20;
export const STOCK_ADJUSTMENT_QUANTITY_MAX = 100000;
export const STOCK_ADJUSTMENT_NOTE_MAX = 500;
export const STOCK_ADJUSTMENT_REFERENCE_PATTERN = /^(PN|DC)-\d{4,12}$/i;

export const STOCK_ADJUSTMENT_TYPES = Object.freeze([
  ['DECREASE', 'Giảm tồn'],
  ['INCREASE', 'Tăng tồn']
]);

export const STOCK_ADJUSTMENT_REASON_LABELS = Object.freeze({
  DAMAGED: 'Hàng hỏng',
  LOST: 'Mất',
  INTERNAL_USE: 'Dùng nội bộ',
  RECEIPT_CORRECTION: 'Phiếu nhập ghi sai',
  ADJUSTMENT_CORRECTION: 'Điều chỉnh sai lệch'
});

export const STOCK_ADJUSTMENT_REASON_HINTS = Object.freeze({
  DAMAGED: 'Hàng hỏng – loại khỏi kho',
  LOST: 'Hàng thất lạc / hao hụt kiểm kê',
  INTERNAL_USE: 'Xuất dùng nội bộ cửa hàng',
  RECEIPT_CORRECTION: 'Sửa sai số lượng trên phiếu nhập',
  ADJUSTMENT_CORRECTION: 'Điều chỉnh bù trừ phiếu sai hoặc chênh lệch kiểm kê'
});

export const STOCK_ADJUSTMENT_REASONS_BY_TYPE = Object.freeze({
  DECREASE: Object.freeze(['DAMAGED', 'LOST', 'INTERNAL_USE', 'RECEIPT_CORRECTION', 'ADJUSTMENT_CORRECTION']),
  INCREASE: Object.freeze(['RECEIPT_CORRECTION', 'ADJUSTMENT_CORRECTION'])
});

export const STOCK_ADJUSTMENT_TEXT = Object.freeze({
  failed: 'Chưa thể hoàn tất. Vui lòng thử lại sau.',
  quantityMax: 'Số lượng tối đa 100.000 cho mỗi phiếu.',
  incompatibleReason: 'Lý do này không phù hợp với loại điều chỉnh đã chọn.',
  noteMax: 'Ghi chú tối đa 500 ký tự.',
  invalidReference: 'Mã phiếu tham chiếu phải có dạng PN-0001 hoặc DC-0001.',
  versionConflict: 'Tồn kho sản phẩm vừa thay đổi bởi giao dịch khác. Số liệu mới nhất đã được tải lại, vui lòng kiểm tra trước khi xác nhận.',
  uncertain: 'Chưa xác định phiếu đã được lưu hay chưa. Bấm kiểm tra lại để tránh tạo trùng phiếu.',
  immutable: 'Phiếu đã ghi không sửa được. Ghi sai thì tạo phiếu điều chỉnh bù.'
});
