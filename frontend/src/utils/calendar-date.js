const zone = 'Asia/Ho_Chi_Minh';
const localDay = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });

const displayDay = new Intl.DateTimeFormat('en-GB', {
  timeZone: zone, day: '2-digit', month: '2-digit', year: 'numeric'
});
const displayDateTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: zone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

export function vietnamDate(now = new Date()) {
  const parts = Object.fromEntries(localDay.formatToParts(now).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function formatVietnamDate(value) {
  if (typeof value !== 'string') return null;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return null;
  return displayDay.format(new Date(timestamp));
}

export function formatVietnamDateTime(value) {
  if (!value) return null;
  const timestamp = value instanceof Date ? value.getTime() : Date.parse(value);
  if (!Number.isFinite(timestamp)) return null;
  const parts = Object.fromEntries(displayDateTime.formatToParts(new Date(timestamp)).map(({ type, value: part }) => [type, part]));
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
}

export function vietnamDateTime(now = new Date()) {
  return new Date(now.getTime() + 7 * 3600000).toISOString().slice(0, 16);
}

// Booking drafts use timezone-free Vietnam local ISO values internally.
export function formatBookingDateTime(value) {
  return value ? `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)} ${value.slice(11, 16)}` : '';
}

export function parseBookingDateTime(value) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/.exec(value.trim());
  const iso = match ? `${match[3]}-${match[2]}-${match[1]}T${match[4]}:${match[5]}` : value.trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(iso)) return '';
  const parsed = new Date(`${iso}:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 16) === iso ? iso : '';
}

export function addCalendarDays(date, days) {
  const cursor = new Date(date + 'T12:00:00Z');
  cursor.setUTCDate(cursor.getUTCDate() + days);
  return cursor.toISOString().slice(0, 10);
}

export function mondayOf(date) {
  const weekday = new Date(date + 'T12:00:00Z').getUTCDay();
  return addCalendarDays(date, -((weekday + 6) % 7));
}

export function calendarDateLabel(date, options) {
  return new Intl.DateTimeFormat('vi-VN', { ...options, timeZone: zone }).format(new Date(date + 'T12:00:00Z'));
}

export function calendarMonthLabel(date) {
  return `Tháng ${Number(date.slice(5, 7))}, ${date.slice(0, 4)}`;
}
