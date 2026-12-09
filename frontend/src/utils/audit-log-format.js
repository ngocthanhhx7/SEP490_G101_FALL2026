import {
  AUDIT_ACCOUNT_STATE_LABELS,
  AUDIT_ACTOR_TYPE_LABELS,
  AUDIT_CHANGE_FIELD_LABELS,
  AUDIT_DATE_PRESETS,
  AUDIT_MODULE_LABELS,
  AUDIT_OUTCOME_LABELS,
  AUDIT_ROLE_LABELS
} from '../constants/audit-log.js';
import { addCalendarDays, vietnamDate } from './calendar-date.js';

const vnTimeFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false
});

const vnDateFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric'
});

const vnFullFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false
});

export function formatAuditTimestampParts(value) {
  if (!value) return { time: '—', date: 'Chưa xác định', full: 'Chưa xác định' };
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return { time: '—', date: 'Chưa xác định', full: 'Chưa xác định' };
  return {
    time: vnTimeFormatter.format(date),
    date: vnDateFormatter.format(date),
    full: vnFullFormatter.format(date)
  };
}

export function resolveDatePresetRange(presetId, today = vietnamDate()) {
  const preset = AUDIT_DATE_PRESETS.find(item => item.id === presetId);
  if (!preset || preset.days === null) return null;
  return {
    from: addCalendarDays(today, -preset.days),
    to: today
  };
}

export function formatVndAmount(value) {
  if (!Number.isSafeInteger(value)) return 'Chưa xác định';
  return `${value.toLocaleString('vi-VN')} VND`;
}

export function formatAuditChangeValue(field, value) {
  if (value === null || value === undefined) return 'Chưa có dữ liệu trước';
  if (field === 'enabled') return value ? 'Đang bật' : 'Đang tắt';
  if (field === 'valueDays') return `${value} ngày`;
  if (field === 'amountVnd') return formatVndAmount(value);
  if (field === 'accountState') return AUDIT_ACCOUNT_STATE_LABELS[value] ?? String(value);
  if (field === 'roles') {
    if (!Array.isArray(value) || value.length === 0) return 'Chưa có vai trò';
    return value.map(role => AUDIT_ROLE_LABELS[role] ?? role).join(', ');
  }
  if (field === 'species') {
    const labels = { DOG: 'Chó', CAT: 'Mèo' };
    return Array.isArray(value) ? value.map(item => labels[item] ?? item).join(', ') : String(value);
  }
  if (field === 'pickupFees' && typeof value === 'object') {
    const tiers = Array.isArray(value.tiers)
      ? value.tiers.map(t => `${t.fromKm}–${t.toKm} km: ${formatVndAmount(t.feeVnd)}`).join(' · ')
      : '';
    return `Tối đa ${value.maxKm} km${tiers ? ` (${tiers})` : ''}`;
  }
  if (field === 'bookingLimits' && typeof value === 'object') {
    return `Đặt trước ${value.noticeHours} giờ · Tối đa ${value.maxSpanDays} ngày`;
  }
  if (field === 'stockOnHand' || field === 'quantityAccepted') {
    return `${Number(value).toLocaleString('vi-VN')} đơn vị`;
  }
  if (field === 'stockDelta') {
    const num = Number(value);
    return `${num > 0 ? '+' : ''}${num.toLocaleString('vi-VN')} đơn vị`;
  }
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function auditFieldLabel(field) {
  return AUDIT_CHANGE_FIELD_LABELS[field] ?? field;
}

export function auditModuleLabel(code) {
  return AUDIT_MODULE_LABELS[code] ?? code ?? 'Hệ thống';
}

export function auditOutcomeLabel(outcome) {
  return AUDIT_OUTCOME_LABELS[outcome] ?? 'Chưa xác định';
}

export function auditRoleLabel(role) {
  if (!role) return AUDIT_ROLE_LABELS.UNKNOWN;
  return AUDIT_ROLE_LABELS[role] ?? role;
}

export function actorPresentation(actor) {
  if (!actor) {
    return {
      title: 'Chưa xác định người thực hiện',
      subtitle: 'Không đủ dữ liệu định danh',
      roleLabel: AUDIT_ROLE_LABELS.UNKNOWN,
      badges: [],
      initials: '?'
    };
  }

  if (actor.type === 'SYSTEM' && actor.subtype === 'MIGRATION') {
    return {
      title: 'Khởi tạo dữ liệu hệ thống',
      subtitle: 'Database migration · Không phải tài khoản người dùng',
      roleLabel: 'Hệ thống',
      badges: [{ label: 'Migration', tone: 'neutral' }],
      initials: 'MG'
    };
  }

  if (actor.type === 'SYSTEM') {
    return {
      title: actor.displayName || 'Hệ thống tự động',
      subtitle: 'Tác vụ tự động của hệ thống',
      roleLabel: 'Hệ thống',
      badges: [{ label: 'Hệ thống', tone: 'neutral' }],
      initials: 'HT'
    };
  }

  if (actor.type === 'INTEGRATION') {
    return {
      title: actor.displayName || 'Tích hợp đối tác',
      subtitle: actor.subtype ? `Cổng tích hợp ${actor.subtype}` : 'Tích hợp bên ngoài',
      roleLabel: 'Tích hợp',
      badges: [{ label: 'Tích hợp', tone: 'info' }],
      initials: 'TH'
    };
  }

  if (actor.type === 'UNKNOWN') {
    return {
      title: actor.displayName || 'Tài khoản không còn khả dụng',
      subtitle: 'Không đủ dữ liệu để xác định danh tính',
      roleLabel: actor.roleAtEvent ? auditRoleLabel(actor.roleAtEvent) : AUDIT_ROLE_LABELS.UNKNOWN,
      badges: [{ label: 'Chưa đối chiếu', tone: 'warning' }],
      initials: '??'
    };
  }

  const name = actor.displayName || 'Tài khoản chưa có tên';
  const badges = [];
  if (actor.accountState === 'LOCKED') badges.push({ label: 'Đã khóa', tone: 'danger' });
  else if (actor.accountState === 'SUSPENDED') badges.push({ label: 'Tạm đình chỉ', tone: 'danger' });
  if (actor.emailVerified === false) badges.push({ label: 'Email chưa xác minh', tone: 'warning' });
  if (actor.emailChangedSinceEvent) badges.push({ label: 'Email đã đổi sau sự kiện', tone: 'info' });

  const emailText = actor.email || 'Chưa có email khả dụng';
  const parts = name.trim().split(/\s+/);
  const initials = parts.length >= 2
    ? `${parts[0][0] ?? ''}${parts.at(-1)[0] ?? ''}`.toUpperCase()
    : name.slice(0, 2).toUpperCase();

  return {
    title: name,
    subtitle: emailText,
    roleLabel: actor.roleAtEvent ? auditRoleLabel(actor.roleAtEvent) : AUDIT_ROLE_LABELS.UNKNOWN,
    typeLabel: AUDIT_ACTOR_TYPE_LABELS[actor.type] ?? 'Tài khoản',
    badges,
    initials: initials || 'ND'
  };
}

export function resolveAuditTargetLink(event) {
  const target = event?.target;
  if (!target) return null;

  if (target.type === 'SYSTEM_SETTING') {
    if (target.resourceCode === 'booking-policy') {
      return { to: '/admin/booking-policies', label: 'Mở cấu hình chính sách đặt lịch' };
    }
    if (target.resourceCode === 'pickup-fees') {
      return { to: '/admin/system-settings?tab=pickup', label: 'Mở cài đặt phí đón thú' };
    }
    return { to: '/admin/system-settings', label: 'Mở cấu hình hệ thống' };
  }
  if (target.type === 'BOOKING' && target.id) {
    return { to: `/staff/bookings/${target.id}`, label: 'Mở chi tiết đơn chăm sóc' };
  }
  if (target.type === 'PRODUCT') {
    return { to: '/admin/stock', label: 'Mở quản lý tồn kho' };
  }
  if (target.type === 'GOODS_RECEIPT') {
    return { to: '/admin/goods-receipts', label: 'Mở lịch sử nhập kho' };
  }
  if (target.type === 'USER') {
    return { to: '/admin/users', label: 'Mở quản lý tài khoản' };
  }
  if (target.type === 'SERVICE' || target.type === 'SERVICE_POLICY' || target.type === 'SERVICE_WORKFLOW') {
    return { to: '/admin/services', label: 'Mở quản lý dịch vụ' };
  }
  if (target.type === 'SERVICE_PRICE') {
    return { to: '/admin/services', label: 'Mở cấu hình giá dịch vụ' };
  }
  if (target.type === 'SITTER_APPLICATION') {
    return { to: '/admin/sitter-applications', label: 'Mở danh sách hồ sơ ứng tuyển' };
  }
  if (target.type === 'REFUND') {
    return { to: '/admin/refunds', label: 'Mở xử lý hoàn tiền' };
  }
  if (target.type === 'PAYROLL') {
    return { to: '/admin/payroll', label: 'Mở quản lý lương' };
  }
  return null;
}

export function resolveTargetPrimaryLabel(event) {
  const target = event?.target;
  if (!target) return 'Không có đối tượng';
  if (target.voucherCode && target.displayCode) {
    return `${target.voucherCode} · ${target.displayCode}`;
  }
  if (target.displayCode && target.displayName && target.displayCode !== target.displayName) {
    return `${target.displayCode} · ${target.displayName}`;
  }
  return target.displayName || target.displayCode || 'Đối tượng hệ thống';
}
