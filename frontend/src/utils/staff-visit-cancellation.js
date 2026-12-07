import { bookingMoney } from './booking-presentation.js';

export const STAFF_CANCEL_REASON_LABELS = Object.freeze({
  NO_SITTER_12H: 'Chưa có người chăm sóc, còn dưới 12 giờ đến giờ bắt đầu',
  NO_SITTER_URGENT: 'Chưa có người chăm sóc cho buổi đặt gấp',
  SITTER_NO_SHOW_30M: 'Người chăm sóc chưa đến sau giờ bắt đầu 30 phút',
  CANNOT_ENTER_CUSTOMER_FAULT: 'Không vào được nhà – lỗi của khách',
  CANNOT_ENTER_NOT_CUSTOMER_FAULT: 'Không vào được nhà – không phải lỗi của khách'
});

export const INCIDENT_ACCESS_CANCEL_REASONS = Object.freeze([
  'CANNOT_ENTER_CUSTOMER_FAULT',
  'CANNOT_ENTER_NOT_CUSTOMER_FAULT'
]);

export const STAFF_CANCEL_REQUIRED_MESSAGE = 'Trường này là bắt buộc.';

export function staffCancelReasonsForRow(row) {
  if (!Array.isArray(row?.staffCancelReasons)) return [];
  return row.staffCancelReasons.filter(code => Object.hasOwn(STAFF_CANCEL_REASON_LABELS, code));
}

export function staffCancellationResultMessage(data) {
  if (data?.messageCode === 'MSG165') {
    const fee = bookingMoney(Number.isSafeInteger(data.lateFeeVnd) ? data.lateFeeVnd : 0);
    return `Đã huỷ buổi. Giữ lại ${fee} (30% giá buổi trước giảm giá), phần còn lại được hoàn. Khách và người chăm sóc đã được báo.`;
  }
  return 'Đã huỷ buổi, không tính phí. Khách đã được báo.';
}

export function staffCancellationErrorMessage(error) {
  if (error?.messageCode === 'MSG01') return STAFF_CANCEL_REQUIRED_MESSAGE;
  if (error?.code === 'VERSION_CONFLICT') return 'Buổi chăm sóc vừa được cập nhật. Tải lại danh sách rồi thử lại.';
  if (error?.code === 'VISIT_NOT_CANCELLABLE' || error?.code === 'BOOKING_NOT_CANCELLABLE') {
    return 'Buổi chăm sóc không còn ở trạng thái cho phép huỷ.';
  }
  if (error?.code === 'FORBIDDEN') return 'Phiên hiện tại không có quyền huỷ buổi chăm sóc.';
  if (error?.code === 'VALIDATION_FAILED') return 'Lý do huỷ không phù hợp với tình trạng hiện tại của buổi.';
  return 'Không thể huỷ buổi lúc này. Kiểm tra mạng và thử lại.';
}
