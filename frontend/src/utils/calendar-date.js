const zone = 'Asia/Ho_Chi_Minh';
const localDay = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });

const displayDay = new Intl.DateTimeFormat('en-GB', {
  timeZone: zone, day: '2-digit', month: '2-digit', year: 'numeric'
});
const displayTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
const displayDateTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: zone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

function parseInstant(value) {
  if (value === null || value === undefined || value === '') return null;
  const timestamp = value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp) : null;
}

export function vietnamDate(now = new Date()) {
  const parts = Object.fromEntries(localDay.formatToParts(now).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function formatVietnamDate(value) {
  const parsed = parseInstant(value);
  return parsed ? displayDay.format(parsed) : null;
}

export function formatVietnamTime(value) {
  const parsed = parseInstant(value);
  return parsed ? displayTime.format(parsed) : null;
}

export function formatVietnamTimeDate(value) {
  const clock = formatVietnamTime(value);
  const day = formatVietnamDate(value);
  return clock && day ? `${clock} · ${day}` : null;
}

export function formatVietnamTimeRange(startAt, endAt) {
  const startClock = formatVietnamTime(startAt);
  const startDay = formatVietnamDate(startAt);
  if (!startClock || !startDay) return null;
  const endClock = formatVietnamTime(endAt);
  const endDay = formatVietnamDate(endAt);
  if (!endClock || !endDay) return `${startClock} · ${startDay}`;
  if (startDay === endDay) return `${startClock} – ${endClock} · ${startDay}`;
  return `${startClock} · ${startDay} – ${endClock} · ${endDay}`;
}

export function formatVietnamDateTime(value) {
  const parsed = parseInstant(value);
  if (!parsed) return null;
  const parts = Object.fromEntries(displayDateTime.formatToParts(parsed).map(({ type, value: part }) => [type, part]));
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
}

export function vietnamDateTime(now = new Date()) {
  return new Date(now.getTime() + 7 * 3600000).toISOString().slice(0, 16);
}

// datetime-local fields carry Vietnam wall time, independently of the operator's device.
export function parseVietnamLocal(value) {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:[0-5]\d)?$/.test(value)
    || !parseBookingDateTime(value.slice(0, 16))) return new Date(NaN);
  return new Date(value + '+07:00');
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
