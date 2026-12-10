export const AUDIT_CATEGORIES = Object.freeze(['CHANGE', 'ACCESS', 'SECURITY']);

export const AUDIT_CATEGORY_TABS = Object.freeze({
  ALL: Object.freeze(['CHANGE', 'ACCESS', 'SECURITY']),
  CHANGE: Object.freeze(['CHANGE']),
  ACCESS_SECURITY: Object.freeze(['ACCESS', 'SECURITY'])
});

export const AUDIT_MODULES = Object.freeze({
  SYSTEM: Object.freeze({ code: 'SYSTEM', label: 'Cấu hình hệ thống' }),
  ACCOUNTS: Object.freeze({ code: 'ACCOUNTS', label: 'Tài khoản & quyền' }),
  SERVICES: Object.freeze({ code: 'SERVICES', label: 'Dịch vụ & giá' }),
  DISPATCH_CARE: Object.freeze({ code: 'DISPATCH_CARE', label: 'Điều phối & chăm sóc' }),
  INVENTORY: Object.freeze({ code: 'INVENTORY', label: 'Sản phẩm & kho' }),
  HR_SITTER: Object.freeze({ code: 'HR_SITTER', label: 'Nhân sự & hồ sơ sitter' }),
  FINANCE: Object.freeze({ code: 'FINANCE', label: 'Tài chính & hoàn tiền' }),
  PAYROLL: Object.freeze({ code: 'PAYROLL', label: 'Lương & hợp đồng' })
});

export const AUDIT_MODULE_CODES = Object.freeze(Object.keys(AUDIT_MODULES));

export const AUDIT_ACTOR_TYPES = Object.freeze(['USER', 'SYSTEM', 'INTEGRATION', 'UNKNOWN']);

export const AUDIT_OUTCOMES = Object.freeze(['SUCCESS', 'FAILED', 'DENIED', 'UNKNOWN']);

export const AUDIT_ROLES = Object.freeze([
  'ADMIN',
  'STAFF',
  'SALE_STAFF',
  'PET_SITTER',
  'CUSTOMER',
  'UNKNOWN'
]);

export const AUDIT_RESOURCES = Object.freeze({
  'service-catalog-visibility': Object.freeze({
    code: 'service-catalog-visibility',
    module: 'SYSTEM',
    settingKey: 'SERVICE_CATALOG_VISIBLE',
    label: 'Hiển thị danh mục dịch vụ'
  }),
  'faulty-product-report-days': Object.freeze({
    code: 'faulty-product-report-days',
    module: 'SYSTEM',
    settingKey: 'FAULTY_PRODUCT_REPORT_DAYS',
    label: 'Thời hạn báo sản phẩm lỗi'
  }),
  'pickup-fees': Object.freeze({
    code: 'pickup-fees',
    module: 'SYSTEM',
    settingKey: 'PICKUP_FEES',
    label: 'Phí đón thú'
  }),
  'booking-policy': Object.freeze({
    code: 'booking-policy',
    module: 'SYSTEM',
    settingKey: 'BOOKING_SCHEDULE_LIMITS',
    label: 'Chính sách đặt lịch'
  })
});

export const AUDIT_RESOURCE_CODES = Object.freeze(Object.keys(AUDIT_RESOURCES));

export const AUDIT_SOURCES = Object.freeze({
  sys_setting: Object.freeze({ key: 'sys_setting', collection: 'systemsettingversions', label: 'Phiên bản cấu hình hệ thống', defaultModule: 'SYSTEM' }),
  user_audit: Object.freeze({ key: 'user_audit', collection: 'useradminaudits', label: 'Nhật ký quản trị tài khoản', defaultModule: 'ACCOUNTS' }),
  contact_audit: Object.freeze({ key: 'contact_audit', collection: 'account_contact_audit_events', label: 'Nhật ký liên hệ tài khoản', defaultModule: 'ACCOUNTS' }),
  svc_ver: Object.freeze({ key: 'svc_ver', collection: 'serviceversions', label: 'Phiên bản dịch vụ', defaultModule: 'SERVICES' }),
  svc_policy: Object.freeze({ key: 'svc_policy', collection: 'servicepolicyversions', label: 'Phiên bản điều khoản dịch vụ', defaultModule: 'SERVICES' }),
  svc_price: Object.freeze({ key: 'svc_price', collection: 'servicepriceversions', label: 'Phiên bản giá dịch vụ', defaultModule: 'SERVICES' }),
  svc_wf: Object.freeze({ key: 'svc_wf', collection: 'serviceworkflowversions', label: 'Phiên bản quy trình chăm sóc', defaultModule: 'SERVICES' }),
  sched_evt: Object.freeze({ key: 'sched_evt', collection: 'employeescheduleevents', label: 'Sự kiện điều phối và chăm sóc', defaultModule: 'DISPATCH_CARE' }),
  stock_adj: Object.freeze({ key: 'stock_adj', collection: 'stockadjustments', label: 'Phiếu điều chỉnh tồn kho', defaultModule: 'INVENTORY' }),
  goods_rcpt: Object.freeze({ key: 'goods_rcpt', collection: 'goodsreceipts', label: 'Phiếu nhập hàng', defaultModule: 'INVENTORY' }),
  sitter_app: Object.freeze({ key: 'sitter_app', collection: 'sitterapplicationaudits', label: 'Nhật ký hồ sơ Pet Sitter', defaultModule: 'HR_SITTER' }),
  fin_evt: Object.freeze({ key: 'fin_evt', collection: 'financesourceevents', label: 'Sự kiện tài chính và hoàn tiền', defaultModule: 'FINANCE' }),
  payroll_evt: Object.freeze({ key: 'payroll_evt', collection: 'payrollevents', label: 'Sự kiện lương và hợp đồng', defaultModule: 'PAYROLL' }),
  settle_evt: Object.freeze({ key: 'settle_evt', collection: 'settlementevents', label: 'Sự kiện đối soát thu nhập', defaultModule: 'FINANCE' })
});

export const AUDIT_SOURCE_KEYS = Object.freeze(Object.keys(AUDIT_SOURCES));

export const AUDIT_ACTION_CATALOG = Object.freeze({
  // System settings
  SERVICE_CATALOG_VISIBILITY_CHANGED: Object.freeze({ label: 'Đổi trạng thái hiển thị danh mục dịch vụ', module: 'SYSTEM', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  FAULTY_PRODUCT_REPORT_DAYS_CHANGED: Object.freeze({ label: 'Đổi thời hạn báo sản phẩm lỗi', module: 'SYSTEM', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  PICKUP_FEES_CHANGED: Object.freeze({ label: 'Cập nhật biểu phí đón thú', module: 'SYSTEM', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  BOOKING_SCHEDULE_LIMITS_CHANGED: Object.freeze({ label: 'Cập nhật chính sách giới hạn đặt lịch', module: 'SYSTEM', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),

  // Accounts & contacts
  USER_CREATED: Object.freeze({ label: 'Tạo tài khoản nhân sự', module: 'ACCOUNTS', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  USER_LOCKED: Object.freeze({ label: 'Khóa tài khoản', module: 'ACCOUNTS', category: 'SECURITY', defaultOutcome: 'SUCCESS' }),
  USER_UNLOCKED: Object.freeze({ label: 'Mở khóa tài khoản', module: 'ACCOUNTS', category: 'SECURITY', defaultOutcome: 'SUCCESS' }),
  USER_ROLES_CHANGED: Object.freeze({ label: 'Thay đổi vai trò tài khoản', module: 'ACCOUNTS', category: 'SECURITY', defaultOutcome: 'SUCCESS' }),
  CONTACT_LINKED: Object.freeze({ label: 'Liên kết thông tin liên hệ', module: 'ACCOUNTS', category: 'SECURITY', defaultOutcome: 'SUCCESS' }),
  CONTACT_REPLACED: Object.freeze({ label: 'Thay đổi thông tin liên hệ', module: 'ACCOUNTS', category: 'SECURITY', defaultOutcome: 'SUCCESS' }),

  // Services & pricing
  SERVICE_CREATED: Object.freeze({ label: 'Tạo dịch vụ mới', module: 'SERVICES', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  SERVICE_VERSIONED: Object.freeze({ label: 'Cập nhật thông tin dịch vụ', module: 'SERVICES', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  POLICY_VERSIONED: Object.freeze({ label: 'Cập nhật điều khoản dịch vụ', module: 'SERVICES', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  SERVICE_PRICE_VERSIONED: Object.freeze({ label: 'Cập nhật giá dịch vụ', module: 'SERVICES', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  WORKFLOW_PUBLISHED: Object.freeze({ label: 'Xuất bản quy trình chăm sóc', module: 'SERVICES', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  WORKFLOW_RETIRED: Object.freeze({ label: 'Ngừng áp dụng quy trình chăm sóc', module: 'SERVICES', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),

  // Dispatch, UC-90 access, care & scheduling
  VisitAccessNotesViewed: Object.freeze({ label: 'Mở ghi chú vào nhà', module: 'DISPATCH_CARE', category: 'ACCESS', defaultOutcome: 'SUCCESS' }),
  VisitContactViewed: Object.freeze({ label: 'Xem liên hệ khách hàng của buổi chăm sóc', module: 'DISPATCH_CARE', category: 'ACCESS', defaultOutcome: 'SUCCESS' }),
  VisitWithdrawalRequested: Object.freeze({ label: 'Gửi yêu cầu rút buổi', module: 'DISPATCH_CARE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  VisitWithdrawalApproved: Object.freeze({ label: 'Duyệt yêu cầu rút buổi', module: 'DISPATCH_CARE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  VisitWithdrawalRejected: Object.freeze({ label: 'Từ chối yêu cầu rút buổi', module: 'DISPATCH_CARE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  VisitWithdrawn: Object.freeze({ label: 'Giải phóng người chăm sóc khỏi buổi', module: 'DISPATCH_CARE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  BookingCancelled: Object.freeze({ label: 'Hủy lịch chăm sóc', module: 'DISPATCH_CARE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  VisitCancelled: Object.freeze({ label: 'Hủy buổi chăm sóc', module: 'DISPATCH_CARE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  VisitCancelledByStaff: Object.freeze({ label: 'Nhân viên hủy buổi chăm sóc', module: 'DISPATCH_CARE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  CareSnapshotAcknowledged: Object.freeze({ label: 'Xác nhận đã đọc hướng dẫn chăm sóc', module: 'DISPATCH_CARE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  CareInstructionsVersioned: Object.freeze({ label: 'Cập nhật hướng dẫn chăm sóc', module: 'DISPATCH_CARE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  CareInstructionsAcknowledged: Object.freeze({ label: 'Xác nhận phiên bản hướng dẫn chăm sóc', module: 'DISPATCH_CARE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  VisitHandoverConfirmed: Object.freeze({ label: 'Xác nhận bàn giao buổi chăm sóc', module: 'DISPATCH_CARE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  VisitStaffClosed: Object.freeze({ label: 'Đóng buổi chăm sóc thủ công', module: 'DISPATCH_CARE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  DayOffRequested: Object.freeze({ label: 'Gửi đơn xin nghỉ', module: 'DISPATCH_CARE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  DayOffApproved: Object.freeze({ label: 'Duyệt đơn xin nghỉ', module: 'DISPATCH_CARE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  DayOffRejected: Object.freeze({ label: 'Từ chối đơn xin nghỉ', module: 'DISPATCH_CARE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  ScheduleProposed: Object.freeze({ label: 'Đề nghị đổi lịch chăm sóc', module: 'DISPATCH_CARE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  CustomerScheduleConfirmed: Object.freeze({ label: 'Khách xác nhận đề nghị đổi lịch', module: 'DISPATCH_CARE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  CapabilityVerified: Object.freeze({ label: 'Xác nhận năng lực chăm sóc', module: 'HR_SITTER', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  AvailabilityChanged: Object.freeze({ label: 'Cập nhật khung giờ nhận việc', module: 'HR_SITTER', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  WorkAreasChanged: Object.freeze({ label: 'Cập nhật khu vực làm việc', module: 'HR_SITTER', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  IncidentSuspensionProposed: Object.freeze({ label: 'Đề xuất tạm đình chỉ sau sự cố', module: 'HR_SITTER', category: 'SECURITY', defaultOutcome: 'SUCCESS' }),
  OwnerEmployeeOnboardingRepaired: Object.freeze({ label: 'Khôi phục hồ sơ nhân sự', module: 'HR_SITTER', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),

  // Inventory
  STOCK_ADJUSTMENT_INCREASED: Object.freeze({ label: 'Điều chỉnh tăng tồn kho', module: 'INVENTORY', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  STOCK_ADJUSTMENT_DECREASED: Object.freeze({ label: 'Điều chỉnh giảm tồn kho', module: 'INVENTORY', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  GOODS_RECEIPT_RECORDED: Object.freeze({ label: 'Nhập kho hàng hóa', module: 'INVENTORY', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),

  // HR & sitter applications
  APPLICATION_SUBMITTED: Object.freeze({ label: 'Nộp hồ sơ ứng tuyển Pet Sitter', module: 'HR_SITTER', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  APPLICATION_UPDATED: Object.freeze({ label: 'Cập nhật hồ sơ ứng tuyển', module: 'HR_SITTER', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  APPLICATION_VIEWED: Object.freeze({ label: 'Xem tài liệu hồ sơ ứng viên', module: 'HR_SITTER', category: 'ACCESS', defaultOutcome: 'SUCCESS' }),
  APPLICATION_REVIEW_STARTED: Object.freeze({ label: 'Bắt đầu xét duyệt hồ sơ ứng viên', module: 'HR_SITTER', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  APPLICATION_ASSESSMENT_SAVED: Object.freeze({ label: 'Lưu đánh giá hồ sơ ứng viên', module: 'HR_SITTER', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  APPLICATION_DECIDED: Object.freeze({ label: 'Quyết định duyệt/từ chối ứng viên', module: 'HR_SITTER', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  APPLICATION_DOCUMENT_REQUESTED: Object.freeze({ label: 'Yêu cầu tải tài liệu ứng viên', module: 'HR_SITTER', category: 'ACCESS', defaultOutcome: 'SUCCESS' }),
  SITTER_SUSPENDED: Object.freeze({ label: 'Tạm đình chỉ Pet Sitter', module: 'HR_SITTER', category: 'SECURITY', defaultOutcome: 'SUCCESS' }),
  SITTER_REINSTATED: Object.freeze({ label: 'Khôi phục hoạt động Pet Sitter', module: 'HR_SITTER', category: 'SECURITY', defaultOutcome: 'SUCCESS' }),

  // Finance & booking lifecycle
  BookingCreated: Object.freeze({ label: 'Tạo đơn đặt lịch chăm sóc', module: 'FINANCE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  CarePlanFinalized: Object.freeze({ label: 'Chốt kế hoạch chăm sóc', module: 'DISPATCH_CARE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  PaymentVerified: Object.freeze({ label: 'Xác nhận thanh toán đơn chăm sóc', module: 'FINANCE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  PaymentAttemptFailed: Object.freeze({ label: 'Thanh toán không thành công', module: 'FINANCE', category: 'CHANGE', defaultOutcome: 'FAILED' }),
  PaymentReconciliationRequired: Object.freeze({ label: 'Cần đối soát giao dịch thanh toán', module: 'FINANCE', category: 'CHANGE', defaultOutcome: 'UNKNOWN' }),
  BookingPaymentExpired: Object.freeze({ label: 'Hết hạn thanh toán đơn chăm sóc', module: 'FINANCE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  INCIDENT_REFUND_DECIDED: Object.freeze({ label: 'Quyết định hoàn tiền sự cố', module: 'FINANCE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  CASH_PAYMENT_RECORDED: Object.freeze({ label: 'Ghi nhận thu tiền mặt', module: 'FINANCE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  SURCHARGE_CONFIRMED: Object.freeze({ label: 'Xác nhận phụ phí phát sinh', module: 'FINANCE', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  BILLING_DOCUMENT_PRINTED: Object.freeze({ label: 'In lại phiếu xác nhận thanh toán', module: 'FINANCE', category: 'ACCESS', defaultOutcome: 'SUCCESS' }),

  // Payroll
  CONTRACT_READ: Object.freeze({ label: 'Xem hợp đồng lao động', module: 'PAYROLL', category: 'ACCESS', defaultOutcome: 'SUCCESS' }),
  CONTRACT_RECORDED: Object.freeze({ label: 'Ghi nhận hợp đồng lao động', module: 'PAYROLL', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  PAYROLL_STATEMENT_PREPARED: Object.freeze({ label: 'Lập bảng lương kỳ', module: 'PAYROLL', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  PAYROLL_STATEMENT_APPROVED: Object.freeze({ label: 'Duyệt bảng lương', module: 'PAYROLL', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  PAYROLL_STATEMENT_PAID: Object.freeze({ label: 'Xác nhận chi trả lương', module: 'PAYROLL', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  PAYROLL_STATEMENT_VOIDED: Object.freeze({ label: 'Hủy bảng lương', module: 'PAYROLL', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  SALARY_ADVANCE_REQUESTED: Object.freeze({ label: 'Yêu cầu tạm ứng lương', module: 'PAYROLL', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  SALARY_ADVANCE_APPROVED: Object.freeze({ label: 'Duyệt tạm ứng lương', module: 'PAYROLL', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  SALARY_ADVANCE_REJECTED: Object.freeze({ label: 'Từ chối tạm ứng lương', module: 'PAYROLL', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  SALARY_ADVANCE_PAID: Object.freeze({ label: 'Chi trả tạm ứng lương', module: 'PAYROLL', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  PAYROLL_ADJUSTMENT_CREATED: Object.freeze({ label: 'Tạo điều chỉnh bảng lương', module: 'PAYROLL', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  PAYROLL_ADJUSTMENT_APPROVED: Object.freeze({ label: 'Duyệt điều chỉnh bảng lương', module: 'PAYROLL', category: 'CHANGE', defaultOutcome: 'SUCCESS' }),
  PAYROLL_ADJUSTMENT_REJECTED: Object.freeze({ label: 'Từ chối điều chỉnh bảng lương', module: 'PAYROLL', category: 'CHANGE', defaultOutcome: 'SUCCESS' })
});

export const AUDIT_SENSITIVE_FIELD_PATTERNS = Object.freeze([
  'privateaccessnotes',
  'otp',
  'codedigest',
  'tokendigest',
  'csrfdigest',
  'canonicalciphertext',
  'contactciphertext',
  'applicantparticularsciphertext',
  'storageref',
  'password',
  'secret'
]);

export const AUDIT_SYSTEM_STRING_ACTORS = Object.freeze(['SYSTEM', 'AUTO', 'WORKER', 'CRON', 'SCHEDULER']);
export const AUDIT_MIGRATION_HINT_PATTERN = /\b(migration|provisioning|actorId identifies the system migration)\b/i;
export const AUDIT_SYSTEM_STRING_REGEX = /^\s*(SYSTEM|AUTO|WORKER|CRON|SCHEDULER)?\s*$/i;
export const AUDIT_SYSTEM_NONEMPTY_STRING_REGEX = /^\s*(SYSTEM|AUTO|WORKER|CRON|SCHEDULER)\s*$/i;
