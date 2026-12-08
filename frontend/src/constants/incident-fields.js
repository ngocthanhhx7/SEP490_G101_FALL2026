// Shared Vietnamese labels for incident reporting, listing, and detail views (R3 15.1 / 15.2).
// Report/filter options only expose the five R3 categories; legacy categories stay display-only.
export const INCIDENT_REPORT_CATEGORIES = Object.freeze([
  ['HEALTH_OBSERVATION', 'Thú cưng ốm hoặc bị thương'],
  ['ACCESS', 'Không vào được nhà'],
  ['PROPERTY', 'Hư hỏng đồ đạc'],
  ['MISSING_PET', 'Thú cưng bị lạc'],
  ['OTHER', 'Khác']
]);

export const INCIDENT_CATEGORY_LABELS = Object.freeze({
  ...Object.fromEntries(INCIDENT_REPORT_CATEGORIES),
  SAFETY: 'An toàn',
  BEHAVIOUR: 'Hành vi thú cưng'
});

export const INCIDENT_URGENCY_OPTIONS = Object.freeze([
  ['ROUTINE', 'Thông thường'],
  ['URGENT', 'Khẩn'],
  ['EMERGENCY', 'Khẩn cấp']
]);

export const INCIDENT_URGENCY_LABELS = Object.freeze(
  Object.fromEntries(INCIDENT_URGENCY_OPTIONS)
);

export const INCIDENT_SEVERITY_OPTIONS = Object.freeze([
  ['LOW', 'Thấp'],
  ['MEDIUM', 'Trung bình'],
  ['HIGH', 'Cao'],
  ['CRITICAL', 'Nghiêm trọng']
]);

export const INCIDENT_SEVERITY_LABELS = Object.freeze(
  Object.fromEntries(INCIDENT_SEVERITY_OPTIONS)
);

export const INCIDENT_STATE_LABELS = Object.freeze({
  OPEN: 'Đang mở',
  UNDER_REVIEW: 'Đang xử lý',
  RESOLVED: 'Đã xử lý',
  CLOSED: 'Đã đóng'
});

export const INCIDENT_REPORTER_ROLE_LABELS = Object.freeze({
  CUSTOMER: 'Khách hàng',
  PET_SITTER: 'Người chăm sóc',
  STAFF: 'Nhân viên',
  ADMIN: 'Quản trị viên'
});
