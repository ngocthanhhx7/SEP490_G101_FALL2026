const states = {
  PENDING: ['Chờ xác nhận', 'PawWorld đang tiếp nhận yêu cầu của bạn.'],
  CONFIRMED: ['Đã xác nhận', 'Lịch chăm sóc đã được xác nhận.'],
  DISPATCH_PENDING: ['Đã xác nhận', 'PawWorld đang gửi lời mời. Bạn sẽ được thông báo khi sitter nhận ca.'],
  CARE_PLAN_PENDING: ['Chờ kế hoạch chăm sóc', 'Nhân viên đang chuẩn bị các ca chăm sóc cho lịch của bạn.'],
  ASSIGNED: ['Đã có người chăm sóc', 'Sitter đã nhận ca. Xem chi tiết để kiểm tra lịch chăm sóc.'],
  IN_PROGRESS: ['Đang chăm sóc', 'Buổi chăm sóc đang diễn ra. Bạn có thể theo dõi trong chi tiết đơn.'],
  COMPLETED: ['Đã hoàn tất', 'Dịch vụ đã hoàn tất. Bạn có thể xem lại các buổi và gửi đánh giá.'],
  CLOSED: ['Đã đóng', 'Lịch hẹn đã được đóng. Xem chi tiết từng buổi để kiểm tra kết quả.'],
  CANCELLED: ['Đã hủy', 'Đơn này đã được hủy.'],
  AWAITING_PAYMENT: ['Chờ thanh toán trước', 'Thanh toán đúng hạn để PawWorld bắt đầu gửi lời mời chăm sóc.'],
  PAYMENT_EXPIRED: ['Hết hạn thanh toán', 'Đơn đã quá hạn thanh toán. Mở chi tiết để kiểm tra trạng thái mới nhất.'],
  UNPAID: ['Chờ thanh toán', 'Đơn đang chờ thanh toán.'], PAID: ['Đã thanh toán', 'Thanh toán đã được ghi nhận.']
};
export const bookingStatus = state => states[state] ?? ['Đang cập nhật', 'Mở chi tiết hoặc tải lại để kiểm tra trạng thái đơn.'];
export function bookingDate(value) {
  if (!value || !Number.isFinite(new Date(value).getTime())) return 'Chưa có lịch';
  return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(value));
}
export const bookingMoney = value => Number.isSafeInteger(value) && value >= 0
  ? new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(value) : 'Xem trong chi tiết';


export const bookingNoticeMinutes = limits => limits?.noticeMinutes ?? (limits?.noticeHours ?? 2) * 60;
export const noticeLabel = minutes => minutes % 60 === 0 ? `${minutes / 60} giờ` : `${minutes} phút`;
export const noticeMessage = (hours, minutes = hours * 60) => `Vui lòng đặt lịch trước ít nhất ${noticeLabel(minutes)}.`;
export const spanMessage = days => `Một lịch đặt kéo dài tối đa ${days} ngày.`;

const NOTICE_ERROR_CODES = new Set(['BOOKING_NOTICE_REQUIRED', 'HOME_BOOKING_NOTICE_REQUIRED']);

export function bookingNoticeVisitIndex(error, visits) {
  if (!NOTICE_ERROR_CODES.has(error?.code) || !Array.isArray(visits) || !visits.length) return -1;
  const marked = visits.findIndex((_, index) => error.lineFields?.[index]?.startAt);
  return marked >= 0 ? marked : 0;
}

export const homeNoticeVisitIndex = bookingNoticeVisitIndex;

const BOOKING_ID = /^[a-f0-9]{24}$/i;
const BOOKINGS_PATH = /^\/account\/bookings(?:\?[^#]*)?$/;
const CREATE_BOOKING_PATH = /^\/booking\/[a-f0-9]{24}$/i;

export function bookingPaymentBackPath(value) {
  return typeof value === 'string' && (BOOKINGS_PATH.test(value) || CREATE_BOOKING_PATH.test(value)) ? value : null;
}

export function rememberBookingPaymentBack(bookingId, path) {
  if (!BOOKING_ID.test(bookingId) || !bookingPaymentBackPath(path)) return;
  try { window.sessionStorage.setItem('pwc:booking-payment-back:' + bookingId, path); }
  catch { /* Session storage can be disabled. */ }
}

export function readBookingPaymentBack(bookingId) {
  if (!BOOKING_ID.test(bookingId)) return null;
  try { return bookingPaymentBackPath(window.sessionStorage.getItem('pwc:booking-payment-back:' + bookingId)); }
  catch { return null; }
}
