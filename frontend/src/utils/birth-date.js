import { REGISTRATION_FIELD_MESSAGES } from '../constants/registration-messages.js';

const VIETNAM_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

const EARLIEST_YEAR = 1900;

// Approved 2026-12-07 (pending BA update of Report 3): empty → MSG01, wrong format,
// impossible day or a year before 1900 → invalid, after today → future.
export const BIRTH_DATE_MESSAGES = Object.freeze({
  required: REGISTRATION_FIELD_MESSAGES.MSG01,
  invalid: REGISTRATION_FIELD_MESSAGES.BIRTH_DATE_INVALID,
  future: REGISTRATION_FIELD_MESSAGES.BIRTH_DATE_FUTURE
});

function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year, month) {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** Today's calendar date in Vietnam as YYYY-MM-DD. */
export function vietnamToday(now = Date.now()) {
  return VIETNAM_DATE.format(new Date(now));
}

/** Formats typed digits as DD/MM/YYYY so numeric mobile keypads never need a slash key. */
export function formatBirthDateTyping(value) {
  const digits = (typeof value === 'string' ? value : '').replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

/**
 * Parses a DD/MM/YYYY birth date. Returns { value: 'YYYY-MM-DD' } for a real
 * calendar date from 1900 that is not after today (Vietnam time), otherwise { error }.
 */
export function parseBirthDateInput(input, { today = vietnamToday() } = {}) {
  const text = typeof input === 'string' ? input.trim() : '';
  if (!text) return { error: BIRTH_DATE_MESSAGES.required };
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/u.exec(text);
  if (!match) return { error: BIRTH_DATE_MESSAGES.invalid };
  const [, dayText, monthText, yearText] = match;
  const day = Number(dayText);
  const month = Number(monthText);
  const year = Number(yearText);
  if (year < EARLIEST_YEAR || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return { error: BIRTH_DATE_MESSAGES.invalid };
  }
  const value = `${yearText}-${monthText}-${dayText}`;
  if (value > today) return { error: BIRTH_DATE_MESSAGES.future };
  return { value };
}
