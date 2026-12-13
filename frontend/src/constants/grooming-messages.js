// Messages of shop grooming booking, check-in, cancellation and sitter work (R3 sections 7.2.1, 22.1.1, 22.2.1, 22.3.1, GBR-40, GBR-43, GBR-53).
import { COMMON_MESSAGES } from './common-messages.js';

export const GROOMING_TIERS = Object.freeze({ MEMBER: 'Thành viên', SILVER: 'Bạc', GOLD: 'Vàng' });
export const GROOMING_CANCEL_MIN_LEAD_MINUTES = 120;
export const GROOMING_PICKUP_LEAD_MINUTES = 120;
export const GROOMING_NO_SHOW_GRACE_MINUTES = 30;
export const GROOMING_STATUS_LABELS = Object.freeze({
  BOOKED: 'Đã đặt',
  CHECKED_IN: 'Đã check-in',
  HANDED_BACK_PAID: 'Đã thanh toán',
  NO_SHOW: 'Không đến',
  CLOSED_NO_CHARGE: 'Đã đóng',
  CANCELLED: 'Đã huỷ'
});

// Staff Grooming Appointments (R3 22.2.1): 9 display statuses and 4 tabs.
export const GROOMING_STAFF_STATUS_LABELS = Object.freeze({
  NOT_ARRIVED: 'Chưa đến',
  BOOKED: 'Chưa đến',
  CHECKED_IN: 'Đã đến',
  IN_PROGRESS: 'Đang làm',
  READY_FOR_HANDBACK: 'Sẵn sàng trả',
  HANDED_BACK_PAID: 'Đã trả thú & thu tiền',
  NOT_PAID: 'Chờ thu tiền',
  CLOSED_NO_CHARGE: 'Đóng không thu tiền',
  NO_SHOW: GROOMING_STATUS_LABELS.NO_SHOW,
  CANCELLED: GROOMING_STATUS_LABELS.CANCELLED
});

export const GROOMING_STAFF_TABS = Object.freeze([
  ['today', 'Hôm nay'],
  ['in_progress', 'Đang làm'],
  ['ready', 'Sẵn sàng trả'],
  ['unpaid', 'Còn tiền chưa thu']
]);

export const GROOMING_PET_STATUS_LABELS = Object.freeze({
  BOOKED: GROOMING_STATUS_LABELS.BOOKED,
  CHECKED_IN: 'Đã tiếp nhận',
  IN_PROGRESS: 'Đang thực hiện',
  READY: 'Sẵn sàng trả thú',
  STOPPED: 'Đã dừng',
  CANCELLED_NO_CHARGE: 'Đã huỷ, không tính phí'
});

// Pet Sitter Grooming Work (R3 22.3.1): 4 pet work statuses.
export const GROOMING_WORK_PET_STATUS_LABELS = Object.freeze({
  CHECKED_IN: 'Chờ làm',
  IN_PROGRESS: 'Đang làm',
  READY: 'Sẵn sàng',
  STOPPED: 'Đã dừng'
});

export const GROOMING_REFUND_STATUS_LABELS = Object.freeze({
  RECORDED: 'Đã ghi nhận',
  APPROVED: 'Đã duyệt hoàn tiền',
  TRANSFER_PENDING: 'Đang chờ chuyển khoản',
  PAID: 'Đã hoàn tiền'
});

// MSG01: required field.
export const MSG01 = COMMON_MESSAGES.MSG01;
// MSG51: profile note saved.
export const MSG51 = 'Thay đổi của bạn đã được lưu.';
// MSG63: the hotline is only named when the shop has set one.
export const msg63 = hotline => (hotline
  ? `Vui lòng gọi cửa hàng theo số ${hotline} để đặt lịch tắm và cắt tỉa cho thú này.`
  : 'Vui lòng gọi cửa hàng để đặt lịch tắm và cắt tỉa cho thú này.');
export const MSG64 = 'Giờ hẹn này không còn trống. Vui lòng chọn giờ khác.';
export const msg152 = petName => `${petName} đã có lịch tại cửa hàng vào giờ này. Vui lòng chọn giờ khác.`;
export const msg65 = (localDate, time) => {
  const [year, month, day] = localDate.split('-');
  return `Lịch hẹn ngày ${day}/${month}/${year} lúc ${time} đã được đặt. Bạn thanh toán tại cửa hàng khi nhận thú cưng.`;
};
// MSG157: confirmation box before a customer cancels a shop appointment.
export const msg157 = (localDate, time) => {
  const [year, month, day] = localDate.split('-');
  return `Huỷ lịch hẹn lúc ${time} ngày ${day}/${month}/${year}? Không mất phí.`;
};
// MSG158: toast message after a customer cancels a shop appointment.
export const MSG158 = 'Lịch hẹn đã được huỷ.';
// MSG142: toast message after Staff records a grooming no-show (UC-59, GBR-40).
export const MSG142 = 'Đã ghi nhận khách không đến.';
// MSG143: toast message after Staff checks in pets and assigns sitters (UC-59).
export const MSG143 = 'Đã check-in và giao các bé cho người chăm sóc.';
// MSG144: toast message after Pet Sitter marks a pet Ready (UC-91).
export const msg144 = petName => `${petName || 'Thú cưng'} đã sẵn sàng. Khách sẽ được báo khi mọi bé của lịch đã xong.`;
// MSG145: toast message after Pet Sitter stops a pet for safety (UC-91).
export const msg145 = petName => `${petName || 'Thú cưng'} đã được dừng. Lý do đã được ghi vào hồ sơ thú cưng.`;
// MSG174: toast message after Staff marks home-pickup pets as picked up (UC-59, GBR-53).
export const msg174 = petNames => `${petNames || 'Thú cưng'} đã được đón.`;
// MSG32: error copy when VietQR payment creation or payOS transaction fails (UC-60).
export const MSG32 = 'Thanh toán VietQR không thành công. Vui lòng thử lại hoặc đổi sang tiền mặt.';
// MSG139: toast message after Staff records cash or VietQR payment and tip (UC-60).
export const msg139 = amountText => `Đã ghi nhận thanh toán ${amountText}. Có thể trả thú.`;
// MSG209: toast message after Staff records remaining debt of a Not paid grooming appointment (UC-60).
export const msg209 = amountText => `Đã ghi nhận thanh toán ${amountText}.`;
// MSG140: toast message after Staff hands back all pets and closes the appointment (UC-60).
export const MSG140 = 'Đã trả thú và đóng lịch hẹn.';
// MSG161: confirmation box before Staff hand back pets without full payment (UC-60 step 4.2, GBR-11).
export const MSG161 = 'Khách không thể đặt lịch mới cho đến khi thanh toán đủ.';
export const msg161 = amountText => (amountText
  ? `Trả thú khi còn ${amountText} chưa thanh toán? ${MSG161}`
  : `Trả thú khi chưa thanh toán đủ? ${MSG161}`);
// MSG163: confirmation box before Staff cancel a shop appointment due to sitter shortage (UC-59 step 1.3, GBR-40).
export const msg163 = (customerName, time) => {
  const customer = customerName ? `của ${customerName} ` : '';
  const slot = time ? `lúc ${time}` : 'này';
  return `Huỷ lịch hẹn ${customer}${slot}? Không mất phí và không tính là không đến. Vui lòng gọi khách trước.`;
};
// MSG164: toast message after the shop cancels an appointment (UC-59 step 1.3, GBR-40).
export const MSG164 = 'Lịch hẹn đã được huỷ và đã báo cho khách.';
// MSG175: toast message after Staff confirms home delivery return (UC-60 step 6.1).
export const msg175 = petNames => `${petNames || 'Thú cưng'} đã được trả về nhà.`;
// MSG159: in-line message when the appointment starts in less than 2 hours.
export const msg159 = hotline => (hotline
  ? `Lịch hẹn này không còn huỷ được tại đây. Vui lòng gọi cửa hàng theo số ${hotline}.`
  : 'Lịch hẹn này không còn huỷ được tại đây. Vui lòng gọi cửa hàng.');
// MSG160: banner at the top of online grooming booking when customer exceeds no-show limit (UC-58, GBR-40).
export const msg160 = hotline => (hotline
  ? `Bạn đã vắng mặt nhiều lần. Vui lòng gọi cửa hàng theo số ${hotline} để đặt lịch tắm và cắt tỉa.`
  : 'Bạn đã vắng mặt nhiều lần. Vui lòng gọi cửa hàng để đặt lịch tắm và cắt tỉa.');
export const NO_DEPOSIT = 'Không cần đặt cọc. Bạn trả tiền khi đón thú tại cửa hàng, bằng tiền mặt hoặc VietQR.';
export const VERY_RISKY_NOTE = 'Thú rất hung dữ hoặc dễ hoảng sợ không đặt được trên web. Vui lòng gọi cửa hàng để được hẹn riêng.';
export const NO_PETS = 'Bạn chưa có hồ sơ thú cưng nào. Hãy thêm thú cưng trước khi đặt lịch.';

// Vietnamese error copy for Staff Grooming Hand-Back & Payment (UC-60).
export const GROOMING_HAND_BACK_FALLBACK_ERRORS = Object.freeze({
  markPet: 'Không cập nhật được trạng thái trả thú.',
  cash: 'Không ghi nhận được thanh toán tiền mặt.',
  createQr: MSG32,
  cancelQr: MSG32,
  close: 'Không thể đóng lịch hẹn.',
  unpaid: 'Không ghi nhận được trạng thái Chưa trả.',
  delivered: 'Không xác nhận được trạng thái đã trả tận nhà.'
});

export const GROOMING_HAND_BACK_ERROR_MESSAGES = Object.freeze({
  GROOMING_VIETQR_UNAVAILABLE: MSG32,
  GROOMING_VIETQR_ALREADY_PAID: 'Khách đã thanh toán mã này. Bấm Kiểm tra thanh toán.',
  COMMAND_PENDING: 'Mã VietQR đang được tạo, vui lòng thử lại sau giây lát.',
  FIXTURE_PAYMENT_SIMULATED_ONLY: 'Giao dịch mô phỏng không tạo mã VietQR PayOS thật.',
  GROOMING_ALREADY_PAID: 'Lịch hẹn này đã thu đủ tiền.',
  GROOMING_PAYMENT_REQUIRED: 'Lịch hẹn vẫn còn tiền chưa thu. Vui lòng thu đủ hoặc chọn Trả thú, ghi nợ.',
  GROOMING_NO_OUTSTANDING_BALANCE: 'Lịch hẹn không còn số tiền cần ghi nợ.',
  GROOMING_ALREADY_DELIVERED: 'Lịch hẹn này đã được xác nhận trả tận nhà.',
  GROOMING_NO_PICKUP: 'Lịch hẹn này không sử dụng dịch vụ đón và trả tận nhà.',
  GROOMING_PAYMENT_REVIEW_REQUIRED: 'Khoản thu của lịch cần được kiểm tra trước khi thao tác tiếp.',
  VERSION_CONFLICT: 'Lịch hẹn vừa thay đổi. Vui lòng tải lại lịch và kiểm tra trước khi thao tác lại.',
  FORBIDDEN: 'Bạn không có quyền thực hiện thao tác này.',
  RESOURCE_NOT_FOUND: 'Không tìm thấy lịch hẹn. Vui lòng tải lại danh sách.',
  UNAUTHENTICATED: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
  CSRF_REJECTED: 'Phiên thao tác đã hết hạn. Vui lòng tải lại trang rồi thử lại.',
  CSRF_NOT_READY: 'Phiên thao tác đã hết hạn. Vui lòng tải lại trang rồi thử lại.'
});

export const GROOMING_HAND_BACK_PETS_NOT_HANDED_BACK_ERRORS = Object.freeze({
  close: 'Vui lòng đánh dấu đã trả đủ tất cả thú cưng trước khi đóng lịch.',
  unpaid: 'Vui lòng đánh dấu đã trả đủ tất cả thú cưng trước khi ghi nợ.'
});

export const GROOMING_HAND_BACK_NOT_READY_ERRORS = Object.freeze({
  cash: 'Chỉ thu tiền khi tất cả thú cưng trong lịch đã kết thúc.',
  createQr: 'Chỉ thu tiền khi tất cả thú cưng trong lịch đã kết thúc.',
  cancelQr: 'Không có mã VietQR đang chờ để huỷ.',
  close: 'Chỉ đóng lịch khi tất cả thú cưng đã hoàn tất.',
  unpaid: 'Chỉ ghi nợ khi tất cả thú cưng đã kết thúc.',
  markPet: 'Chỉ đánh dấu trả thú khi mọi bé trong lịch đã kết thúc.',
  delivered: 'Chỉ xác nhận đã trả tận nhà khi mọi bé đã hoàn tất.'
});

export const GROOMING_HAND_BACK_PAYMENT_VALIDATION_ERROR =
  'Số tiền thu, tip hoặc tiền khách đưa không hợp lệ. Vui lòng kiểm tra lại.';
