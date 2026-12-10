import { petKindLabel } from './grooming-booking.js';

const VIETNAM_OFFSET_MS = 7 * 3600000;
const WEEKDAY_LONG = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];

const BITE_DECLARATIONS = Object.freeze({
  NO: 'không cắn hay cào',
  SOMETIMES: 'đôi khi cắn hoặc cào',
  YES: 'có cắn hoặc cào khi bị giữ'
});

const SKIN_DECLARATIONS = Object.freeze({
  NO: 'không có bệnh da hay vết thương',
  YES: 'có bệnh da hoặc vết thương'
});

const TRAIT_LABELS = Object.freeze({
  ANXIOUS: 'dễ lo lắng',
  AGGRESSIVE: 'khó hợp tác',
  SHY: 'nhút nhát',
  FRIENDLY: 'thân thiện',
  SENIOR: 'thú lớn tuổi',
  SPECIAL_NEEDS: 'cần chăm sóc đặc biệt'
});

export function vietnamTodayDate(nowMs = Date.now()) {
  return new Date(nowMs + VIETNAM_OFFSET_MS).toISOString().slice(0, 10);
}

export function shiftVietnamDate(dateStr, deltaDays) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr ?? '')) return vietnamTodayDate();
  const ms = Date.parse(`${dateStr}T00:00:00Z`) + deltaDays * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

export function formatVietnamDateShort(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr ?? '')) return '';
  return `${dateStr.slice(8, 10)}/${dateStr.slice(5, 7)}/${dateStr.slice(0, 4)}`;
}

export function formatVietnamDateLong(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr ?? '')) return '';
  const dayIndex = new Date(`${dateStr}T00:00:00Z`).getUTCDay();
  return `${WEEKDAY_LONG[dayIndex]}, ${formatVietnamDateShort(dateStr)}`;
}

export function formatVietnamTime(value) {
  const ms = Date.parse(value ?? '');
  if (!Number.isFinite(ms)) return '';
  return new Date(ms + VIETNAM_OFFSET_MS).toISOString().slice(11, 16);
}

export function formatVietnamShortDateTime(value) {
  const ms = Date.parse(value ?? '');
  if (!Number.isFinite(ms)) return '';
  const iso = new Date(ms + VIETNAM_OFFSET_MS).toISOString();
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)} ${iso.slice(11, 16)}`;
}

export function formatStaffVnd(amountVnd) {
  if (!Number.isSafeInteger(amountVnd)) return '—';
  return `${amountVnd.toLocaleString('vi-VN')} đ`;
}

export function formatStaffPhone(phone) {
  if (typeof phone !== 'string' || !phone.trim()) return 'Chưa có';
  const digits = phone.replace(/\D/g, '');
  const local = digits.startsWith('84') && digits.length === 11 ? `0${digits.slice(2)}` : digits;
  if (local.length === 10) return `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`;
  return phone.trim();
}

export function formatDistanceKm(distanceMeters) {
  if (!Number.isFinite(distanceMeters) || distanceMeters < 0) return '';
  const km = (distanceMeters / 1000).toFixed(1).replace('.', ',');
  return `${km} km`;
}

export function formatPetSubtitle(pet) {
  const parts = [];
  if (pet?.species) parts.push(petKindLabel(pet));
  const serviceNames = (pet?.services ?? []).map(service => service.name).filter(Boolean);
  if (serviceNames.length) parts.push(serviceNames.join(', '));
  return parts.join(' · ');
}

export function formatCustomerDeclaration(pet) {
  const parts = [];
  if (pet?.answers?.biteOrScratch && BITE_DECLARATIONS[pet.answers.biteOrScratch]) {
    parts.push(BITE_DECLARATIONS[pet.answers.biteOrScratch]);
  }
  if (pet?.answers?.skinCondition && SKIN_DECLARATIONS[pet.answers.skinCondition]) {
    parts.push(SKIN_DECLARATIONS[pet.answers.skinCondition]);
  }
  const traitLabels = (pet?.traits ?? [])
    .map(code => TRAIT_LABELS[code] ?? null)
    .filter(Boolean);
  if (traitLabels.length) parts.push(...traitLabels);
  return parts.length ? parts.join(' · ') : 'Chưa có thông tin khách khai';
}
