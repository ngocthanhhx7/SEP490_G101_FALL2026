import { bookingDisplayCode } from './visit-schedule-format.js';
import { formatVietnamDateTime } from './calendar-date.js';
import { MSG01 } from '../constants/common-messages.js';

export const bookingPath = bookingId => '/account/bookings/' + encodeURIComponent(bookingId);
export const complaintSubmitPath = (bookingId, visitId) => bookingPath(bookingId) + '/complaints/new' +
  (visitId ? '?visit=' + encodeURIComponent(visitId) : '');

const visitLabels = {
  SCHEDULED: 'Chờ phân công', ASSIGNED: 'Đã có người chăm sóc', IN_PROGRESS: 'Đang chăm sóc',
  COMPLETED: 'Đã hoàn tất', STAFF_CLOSED: 'Đã đóng', CANCELLED: 'Đã hủy'
};

export const visitLabel = state => visitLabels[state] ?? 'Đang cập nhật';

export const complaintDeadline = value => formatVietnamDateTime(value);

export const complaintVisitStart = value => formatVietnamDateTime(value);

export function complaintVisitTime(period) {
  const start = formatVietnamDateTime(period?.startAt);
  if (!start) return null;
  const end = formatVietnamDateTime(period?.endAt);
  if (!end || Date.parse(period.endAt) <= Date.parse(period.startAt)) return start;
  const endText = end.slice(0, 10) === start.slice(0, 10) ? end.slice(11) : end;
  return start + ' – ' + endText;
}

export function complaintSubject(item) {
  if (item.scope === 'ORDER') return 'Đơn hàng ' + (bookingDisplayCode(item.order, item.orderId));
  if (item.scope === 'BOOKING') return 'Lịch đặt ' + (bookingDisplayCode(item.booking, item.bookingId));
  const start = formatVietnamDateTime(item.visit?.startAt);
  return start ? 'Buổi ' + start : 'Buổi chăm sóc';
}

const messages = {
  COMPLAINT_WINDOW_EXPIRED: 'Chỉ có thể gửi khiếu nại trong 7 ngày sau khi buổi kết thúc hoặc được nhân viên đóng, hoặc sau khi bạn nhận kết quả xử lý sự cố nếu mốc này muộn hơn (với cả lịch đặt: sau khi lịch đặt kết thúc; với đơn chưa nhận được: sau khi đơn được đánh dấu Đã giao).',
  COMPLAINT_ALREADY_OPEN: 'Bạn đã có khiếu nại đang mở về buổi hoặc lịch đặt này.',
  VERSION_CONFLICT: 'Thông tin đã thay đổi. Hãy tải lại và thử lại.',
  OBJECTION_ALREADY_USED: 'Bạn đã dùng lượt không đồng ý cho khiếu nại này.',
  OBJECTION_WINDOW_EXPIRED: 'Đã hết hạn không đồng ý với kết quả.',
  BILLING_SOURCE_UNAVAILABLE: 'Chưa xác nhận được hóa đơn của lịch đặt.',
  INVALID_PRIVATE_IMAGE: 'Chọn ảnh PNG hoặc JPEG không quá 5 MB.',
  MEDIA_QUOTA_EXCEEDED: 'Tài khoản đã đạt giới hạn tải ảnh.',
  EVIDENCE_NOT_READY: 'Ảnh chưa sẵn sàng. Hãy thử lại.'
};

export const complaintError = (error, fallback) => {
  if (error?.messageCode === 'MSG01') return MSG01;
  if (error?.code === 'VALIDATION_FAILED') {
    const fieldText = error?.fieldErrors ? Object.values(error.fieldErrors).find(Boolean) : null;
    if (fieldText === 'This field is required') return MSG01;
    return fieldText || MSG01;
  }
  return messages[error?.code] ?? fallback;
};

export function retryKey(ref, payload) {
  const fingerprint = JSON.stringify(payload);
  if (ref.current?.fingerprint !== fingerprint) {
    ref.current = { fingerprint, key: globalThis.crypto.randomUUID() };
  }
  return ref.current.key;
}

export const uncertainComplaint = error => !error?.status || error.status >= 500 || ['TIMEOUT', 'NETWORK_ERROR', 'INVALID_RESPONSE'].includes(error.code);
