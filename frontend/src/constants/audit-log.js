export const AUDIT_TABS = Object.freeze([
  { id: 'ALL', label: 'Tất cả hoạt động' },
  { id: 'CHANGE', label: 'Thay đổi dữ liệu' },
  { id: 'ACCESS_SECURITY', label: 'Truy cập & bảo mật' }
]);

export const AUDIT_MODULES = Object.freeze([
  { code: 'SYSTEM', label: 'Cấu hình hệ thống' },
  { code: 'ACCOUNTS', label: 'Tài khoản & quyền' },
  { code: 'SERVICES', label: 'Dịch vụ & giá' },
  { code: 'DISPATCH_CARE', label: 'Điều phối & chăm sóc' },
  { code: 'INVENTORY', label: 'Sản phẩm & kho' },
  { code: 'HR_SITTER', label: 'Nhân sự & hồ sơ sitter' },
  { code: 'FINANCE', label: 'Tài chính & hoàn tiền' },
  { code: 'PAYROLL', label: 'Lương & hợp đồng' }
]);

export const AUDIT_MODULE_LABELS = Object.freeze(
  Object.fromEntries(AUDIT_MODULES.map(item => [item.code, item.label]))
);

export const AUDIT_OUTCOME_LABELS = Object.freeze({
  SUCCESS: 'Thành công',
  FAILED: 'Thất bại',
  DENIED: 'Bị từ chối',
  UNKNOWN: 'Chưa xác định'
});

export const AUDIT_ROLE_LABELS = Object.freeze({
  ADMIN: 'Quản trị viên',
  STAFF: 'Nhân viên',
  SALE_STAFF: 'Nhân viên bán hàng',
  PET_SITTER: 'Người chăm sóc',
  CUSTOMER: 'Khách hàng',
  UNKNOWN: 'Chưa xác định'
});

export const AUDIT_ACTOR_TYPE_LABELS = Object.freeze({
  USER: 'Tài khoản người dùng',
  SYSTEM: 'Hệ thống tự động',
  INTEGRATION: 'Tích hợp đối tác',
  UNKNOWN: 'Chưa xác định'
});

export const AUDIT_ACCOUNT_STATE_LABELS = Object.freeze({
  ACTIVE: 'Đang hoạt động',
  LOCKED: 'Đã khóa',
  SUSPENDED: 'Tạm đình chỉ',
  UNAVAILABLE: 'Không còn khả dụng'
});

export const AUDIT_DATE_PRESETS = Object.freeze([
  { id: '24h', label: '24 giờ qua', days: 1 },
  { id: '7d', label: '7 ngày qua', days: 6 },
  { id: '30d', label: '30 ngày qua', days: 29 },
  { id: '90d', label: '90 ngày qua', days: 89 },
  { id: 'custom', label: 'Tùy chọn ngày', days: null }
]);

export const AUDIT_RESOURCE_LABELS = Object.freeze({
  'service-catalog-visibility': 'Hiển thị danh mục dịch vụ',
  'faulty-product-report-days': 'Thời hạn báo sản phẩm lỗi',
  'pickup-fees': 'Phí đón thú',
  'booking-policy': 'Chính sách đặt lịch'
});

export const AUDIT_CHANGE_FIELD_LABELS = Object.freeze({
  enabled: 'Trạng thái danh mục dịch vụ',
  valueDays: 'Thời hạn báo sản phẩm lỗi',
  pickupFees: 'Biểu phí đón thú',
  bookingLimits: 'Giới hạn đặt lịch',
  roles: 'Vai trò tài khoản',
  accountState: 'Trạng thái tài khoản',
  contactChannel: 'Kênh liên hệ',
  name: 'Tên dịch vụ',
  serviceState: 'Trạng thái dịch vụ',
  species: 'Loài thú cưng',
  policyState: 'Trạng thái điều khoản',
  title: 'Tiêu đề điều khoản',
  amountVnd: 'Đơn giá dịch vụ',
  unitLabel: 'Đơn vị tính',
  workflowRevision: 'Phiên bản quy trình',
  stockOnHand: 'Tồn thực tế',
  stockDelta: 'Biến động tồn',
  quantityAccepted: 'Số lượng nhập kho',
  applicationState: 'Trạng thái hồ sơ',
  refundStatus: 'Trạng thái hoàn tiền',
  bucket: 'Trạng thái thu nhập',
  version: 'Phiên bản',
  localDate: 'Ngày áp dụng',
  areas: 'Khu vực hoạt động'
});

export const AUDIT_TARGET_TYPE_LABELS = Object.freeze({
  SYSTEM_SETTING: 'Cấu hình hệ thống',
  USER: 'Tài khoản người dùng',
  CONTACT: 'Thông tin liên hệ',
  SERVICE: 'Dịch vụ',
  SERVICE_POLICY: 'Điều khoản dịch vụ',
  SERVICE_PRICE: 'Giá dịch vụ',
  SERVICE_WORKFLOW: 'Quy trình chăm sóc',
  BOOKING: 'Đơn chăm sóc',
  VISIT: 'Buổi chăm sóc',
  SCHEDULE: 'Lịch làm việc',
  PRODUCT: 'Sản phẩm kho',
  GOODS_RECEIPT: 'Phiếu nhập hàng',
  SITTER_APPLICATION: 'Hồ sơ ứng tuyển',
  REFUND: 'Yêu cầu hoàn tiền',
  FINANCE_RECORD: 'Giao dịch tài chính',
  PAYROLL: 'Hồ sơ lương / hợp đồng',
  SETTLEMENT_REQUEST: 'Yêu cầu đối soát'
});
