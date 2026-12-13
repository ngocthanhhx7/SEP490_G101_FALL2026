import { describe, expect, it } from '@jest/globals';
import { validateCustomerPetFields, validateVaccinationDate } from '../../../src/utils/customer-pet-profile.js';
import { parseBirthDateInput } from '../../../src/utils/birth-date.js';
import { validateStructuredName } from '../../../src/utils/person-name.js';
import { formatVietnamTimeRange, parseBookingDateTime } from '../../../src/utils/calendar-date.js';
import { parseDayOffDate } from '../../../src/utils/day-off-date.js';
import { parseVietnamDateTimeInput } from '../../../src/utils/visit-closure-format.js';
import { visitMovedLabel } from '../../../src/utils/visit-schedule-format.js';
import { formatOfferRemaining } from '../../../src/utils/sitter-offer-format.js';
import { recurringVisits } from '../../../src/utils/recurring-visits.js';
import { bookingChangeSummary, bookingChangeTimeLabel } from '../../../src/utils/booking-change-format.js';
import { formatDispatchTimeRange } from '../../../src/utils/dispatch-format.js';
import { COMMON_MESSAGES } from '../../../src/constants/common-messages.js';

// R51 · Report 5.1 · frontend functions with date, time or form rules. Expected results: Report 3 UC-01, UC-14, UC-15,
// UC-25, UC-30, UC-33, UC-34, UC-79, UC-84, UC-85 and GBR-09/12/22/27. PWC uses Vietnam time (GMT+7). All data is made up.
// 17:30 UTC on 12/12 is already 00:30 on 13/12 in Vietnam.
const LATE_EVENING_UTC = Date.parse('2026-12-12T17:30:00Z');
const MSG01 = COMMON_MESSAGES.MSG01;

describe('UC-14, UC-15 Pet Details and UC-01 Customer Registration', () => {
  const pet = { name: 'Mực', breedCode: 'POODLE', weightKg: '4.5', ageMonths: '', lastVaccinationDate: '' };

  it('FE-PET-01-UTCID01 accepts past vaccination date or empty optional value', () => {
    expect([validateVaccinationDate('2026-11-01', LATE_EVENING_UTC), validateVaccinationDate('', LATE_EVENING_UTC)]).toEqual(['', '']);
  });
  it.each(['2026-02-30', '01/11/2026', 'hôm qua'])('FE-PET-01-UTCID02 rejects invalid calendar date or wrong format (%s)', value => {
    expect(validateVaccinationDate(value, LATE_EVENING_UTC)).not.toBe('');
  });
  it('FE-PET-01-UTCID03 accepts today in Vietnam time and rejects tomorrow', () => {
    expect(validateVaccinationDate('2026-12-13', LATE_EVENING_UTC)).toBe('');
    expect(validateVaccinationDate('2026-12-14', LATE_EVENING_UTC)).not.toBe('');
  });

  it('FE-PET-02-UTCID01 accepts pet profile with valid name, breed, and weight', () => {
    expect(validateCustomerPetFields(pet, { now: LATE_EVENING_UTC })).toEqual({});
  });
  it('FE-PET-02-UTCID02 blank name, breed, and weight return MSG01 on all three fields', () => {
    expect(validateCustomerPetFields({ name: ' ', breedCode: '', weightKg: '' }, { now: LATE_EVENING_UTC })).toEqual({ name: MSG01, breedCode: MSG01, weightKg: MSG01 });
  });
  it('FE-PET-02-UTCID03 non-numeric weight and future vaccination date report errors on exact fields', () => {
    expect(Object.keys(validateCustomerPetFields({ ...pet, weightKg: 'nặng', lastVaccinationDate: '2026-12-14' }, { now: LATE_EVENING_UTC })).sort()).toEqual(['lastVaccinationDate', 'weightKg']);
  });

  it('FE-BIRTH-01-UTCID01 parses valid dd/mm/yyyy birth date', () => {
    expect(parseBirthDateInput(' 05/09/2004 ', { today: '2026-12-13' })).toEqual({ value: '2004-09-05' });
  });
  it('FE-BIRTH-01-UTCID02 blank returns MSG01; invalid date or wrong format returns error', () => {
    expect(parseBirthDateInput('', { today: '2026-12-13' })).toEqual({ error: MSG01 });
    expect(parseBirthDateInput('31/04/2004', { today: '2026-12-13' })).toHaveProperty('error');
    expect(parseBirthDateInput('2004-09-05', { today: '2026-12-13' })).toHaveProperty('error');
  });
  it('FE-BIRTH-01-UTCID03 accepts today, rejects tomorrow, and allows 29/02 only in leap years', () => {
    expect(parseBirthDateInput('13/12/2026', { today: '2026-12-13' })).toEqual({ value: '2026-12-13' });
    expect(parseBirthDateInput('14/12/2026', { today: '2026-12-13' })).toHaveProperty('error');
    expect(parseBirthDateInput('29/02/2004', { today: '2026-12-13' })).toEqual({ value: '2004-02-29' });
    expect(parseBirthDateInput('29/02/2005', { today: '2026-12-13' })).toHaveProperty('error');
  });

  it('FE-NAME-01-UTCID01 accepts accented Vietnamese name and collapses extra whitespace', () => {
    expect(validateStructuredName({ familyAndMiddleName: ' Nguyễn  Thị ', givenName: 'Ánh' }, { lettersOnly: true })).toMatchObject({ valid: true, fullName: 'Nguyễn Thị Ánh', errors: {} });
  });
  it('FE-NAME-01-UTCID02 blank family and given names report errors on both fields', () => {
    expect(Object.keys(validateStructuredName({ familyAndMiddleName: '', givenName: '  ' }).errors).sort()).toEqual(['familyAndMiddleName', 'givenName']);
  });
  it('FE-NAME-01-UTCID03 rejects given name containing digits or symbols', () => {
    expect(['An1', 'An@'].map(givenName => validateStructuredName({ familyAndMiddleName: 'Nguyễn', givenName }, { lettersOnly: true }).valid)).toEqual([false, false]);
  });
  it('FE-NAME-01-UTCID04 accepts exact 50-character full name and rejects 51 characters', () => {
    const name = total => validateStructuredName({ familyAndMiddleName: 'A'.repeat(total - 3), givenName: 'An' }, { lettersOnly: true });
    expect([name(50).fullName.length, name(50).valid, name(51).valid]).toEqual([50, true, false]);
  });
});

describe('UC-25, UC-84, UC-85: booking times and time changes', () => {
  it('FE-TIME-01-UTCID01 formats same-day visit start, end, and date in Vietnam time', () => {
    expect(formatVietnamTimeRange('2026-12-15T02:00:00Z', '2026-12-15T03:30:00Z')).toBe('09:00 – 10:30 · 15/12/2026');
  });
  it('FE-TIME-01-UTCID02 returns null for unreadable or missing start time', () => {
    expect([formatVietnamTimeRange('không rõ', '2026-12-15T03:30:00Z'), formatVietnamTimeRange(null, null)]).toEqual([null, null]);
  });
  it('FE-TIME-01-UTCID03 shows both dates when visit spans midnight', () => {
    expect(formatVietnamTimeRange('2026-12-15T16:30:00Z', '2026-12-15T17:30:00Z')).toBe('23:30 · 15/12/2026 – 00:30 · 16/12/2026');
  });

  it('FE-TIME-02-UTCID01 parses typed dd/mm/yyyy HH:mm booking date-time', () => {
    expect(parseBookingDateTime(' 15/12/2026 09:15 ')).toBe('2026-12-15T09:15');
  });
  it.each(['31/04/2027 09:00', '15/12/2026', 'mai 9 giờ'])('FE-TIME-02-UTCID02 rejects invalid date-time or missing time (%s)', text => {
    expect(parseBookingDateTime(text)).toBe('');
  });
  it('FE-TIME-02-UTCID03 accepts 00:00 and 23:59 and rejects 24:00', () => {
    expect(['15/12/2026 00:00', '15/12/2026 23:59', '15/12/2026 24:00'].map(parseBookingDateTime)).toEqual(['2026-12-15T00:00', '2026-12-15T23:59', '']);
  });

  const weekly = { frequency: 'weekly', startDay: '2026-12-14', time: '09:00', weekdays: [1, 3], ending: 'count', count: 4 };
  it('FE-RECUR-01-UTCID01 generates 4 visits repeating Mondays and Wednesdays at 09:00', () => {
    expect(recurringVisits(weekly, '2026-12-13T09:00').visits).toEqual(['2026-12-14T09:00', '2026-12-16T09:00', '2026-12-21T09:00', '2026-12-23T09:00']);
  });
  it('FE-RECUR-01-UTCID02 returns error and empty visits when no weekday selected or end date precedes start', () => {
    for (const rule of [{ ...weekly, weekdays: [] }, { ...weekly, ending: 'date', until: '2026-12-13' }]) {
      const result = recurringVisits(rule, '2026-12-13T09:00');
      expect(result.error).toBeTruthy();
      expect(result.visits).toEqual([]);
    }
  });
  it('FE-RECUR-01-UTCID03 rejects first visit before minimum booking time and accepts exact boundary', () => {
    expect(recurringVisits(weekly, '2026-12-14T09:01').error).toBeTruthy();
    expect(recurringVisits(weekly, '2026-12-14T09:00').visits).toHaveLength(4);
  });
  it('FE-RECUR-01-UTCID04 accepts exact 30-day span and rejects 31-day span (MSG20)', () => {
    const daily = { ...weekly, weekdays: [0, 1, 2, 3, 4, 5, 6], ending: 'date' };
    const full = recurringVisits({ ...daily, until: '2027-01-13' }, '2026-12-13T09:00');
    expect([full.visits.length, full.visits.at(-1)]).toEqual([31, '2027-01-13T09:00']);
    expect(recurringVisits({ ...daily, until: '2027-01-14' }, '2026-12-13T09:00')).toMatchObject({ visits: [], error: expect.stringContaining('30 ngày') });
  });
  it('FE-RECUR-01-UTCID05 rejects requesting 61 visits (MSG150)', () => {
    expect(recurringVisits({ ...weekly, count: 61 }, '2026-12-13T09:00')).toMatchObject({ visits: [], error: expect.stringContaining('60 buổi') });
  });

  const visit = { startAt: '2026-12-15T02:00:00Z', endAt: '2026-12-15T03:30:00Z', serviceName: 'Chăm sóc tại nhà' };
  it('FE-CHANGE-FMT-01-UTCID01 preserves original 90-minute duration for rescheduled time label', () => {
    expect(bookingChangeTimeLabel('2026-12-16', '14:00', visit)).toBe('14:00 – 15:30');
  });
  it('FE-CHANGE-FMT-01-UTCID02 omits end time when date or time is unselected', () => {
    expect([bookingChangeTimeLabel('2026-12-16', '', visit), bookingChangeTimeLabel('', '14:00', visit)]).toEqual(['Chọn giờ', '14:00']);
  });
  it('FE-CHANGE-FMT-01-UTCID03 computes end time accurately across midnight', () => {
    expect(bookingChangeTimeLabel('2026-12-16', '23:00', visit)).toBe('23:00 – 00:30');
  });

  it('FE-CHANGE-FMT-02-UTCID01 summarizes booking code, service name, and first-to-last date range', () => {
    expect(bookingChangeSummary({ visits: [{ ...visit, startAt: '2026-12-20T02:00:00Z' }, visit] }, { bookingCode: 'BK-000123' })).toBe('Lịch đặt BK-000123 · Chăm sóc tại nhà · 15/12/2026 – 20/12/2026');
  });
  it('FE-CHANGE-FMT-02-UTCID02 shows only booking code when booking has no visits', () => {
    expect(bookingChangeSummary({ visits: [] }, { bookingCode: 'BK-000123' })).toBe('Lịch đặt BK-000123');
  });
  it('FE-CHANGE-FMT-02-UTCID03 shows single date when booking spans one day', () => {
    expect(bookingChangeSummary({ visits: [visit] }, { bookingCode: 'BK-000123' })).toBe('Lịch đặt BK-000123 · Chăm sóc tại nhà · 15/12/2026');
  });

  it('FE-VMOVE-FMT-01-UTCID01 displays previous time range for visit rescheduled within same day', () => {
    expect(visitMovedLabel({ ...visit, previousStartAt: '2026-12-15T01:00:00Z', previousEndAt: '2026-12-15T02:30:00Z' })).toBe('Đã đổi giờ từ 08:00 – 09:30');
  });
  it('FE-VMOVE-FMT-01-UTCID02 returns null when visit time has not changed', () => {
    expect([visitMovedLabel(visit), visitMovedLabel({ ...visit, previousStartAt: visit.startAt, previousEndAt: visit.endAt })]).toEqual([null, null]);
  });
  it('FE-VMOVE-FMT-01-UTCID03 includes previous date when moved from 23:30 the day before', () => {
    expect(visitMovedLabel({ ...visit, previousStartAt: '2026-12-14T16:30:00Z', previousEndAt: '2026-12-14T18:00:00Z' })).toBe('Đã đổi giờ từ 23:30 – 01:00 14/12');
  });
});

describe('UC-30, UC-33, UC-34, UC-79: visit board, offers and days off', () => {
  it('FE-TIME-03-UTCID01 parses valid dd/mm/yyyy day-off date', () => {
    expect(parseDayOffDate('20/12/2026')).toBe('2026-12-20');
  });
  it.each(['31/04/2027', '2026-12-20', '', null])('FE-TIME-03-UTCID02 rejects invalid day-off date or wrong format (%s)', text => {
    expect(parseDayOffDate(text)).toBeNull();
  });
  it('FE-TIME-03-UTCID03 accepts 29/02 only in leap years', () => {
    expect([parseDayOffDate('29/02/2028'), parseDayOffDate('29/02/2027')]).toEqual(['2028-02-29', null]);
  });

  it('FE-TIME-04-UTCID01 converts Vietnam date-time input to exact UTC ISO string', () => {
    expect(parseVietnamDateTimeInput('15/12/2026 10:45')).toBe('2026-12-15T03:45:00.000Z');
  });
  it.each(['30/02/2026 10:00', '15/12/2026', '', null])('FE-TIME-04-UTCID02 rejects invalid date-time or missing time (%s)', text => {
    expect(parseVietnamDateTimeInput(text)).toBeNull();
  });
  it('FE-TIME-04-UTCID03 converts 00:00 on given Vietnam day and rejects 24:00 and minute 60', () => {
    expect(parseVietnamDateTimeInput('15/12/2026 00:00')).toBe('2026-12-14T17:00:00.000Z');
    expect([parseVietnamDateTimeInput('15/12/2026 24:00'), parseVietnamDateTimeInput('15/12/2026 10:60')]).toEqual([null, null]);
  });

  const now = Date.parse('2026-12-14T03:00:00Z'), after = ms => new Date(now + ms).toISOString();
  it('FE-OFFER-FMT-01-UTCID01 formats remaining offer time for 2 hours and 1 hour 30 minutes', () => {
    expect([formatOfferRemaining(after(7200000), now), formatOfferRemaining(after(5400000), now)]).toEqual(['Còn 2 giờ', 'Còn 1 giờ 30 phút']);
  });
  it('FE-OFFER-FMT-01-UTCID02 returns empty string when deadline is missing or invalid', () => {
    expect([formatOfferRemaining(null, now), formatOfferRemaining('không rõ', now)]).toEqual(['', '']);
  });
  it('FE-OFFER-FMT-01-UTCID03 shows expired at 0 ms, 1 minute remaining at 1 ms, and 1 hour at 60 minutes', () => {
    expect([0, 1, 3600000].map(ms => formatOfferRemaining(after(ms), now))).toEqual(['Đã hết hạn', 'Còn 1 phút', 'Còn 1 giờ']);
  });

  it('FE-DISPATCH-FMT-01-UTCID01 formats weekday, date, and time range for dispatch visit', () => {
    expect(formatDispatchTimeRange('2026-12-15T02:00:00Z', '2026-12-15T03:30:00Z')).toBe('Thứ Ba, 15/12/2026 · 09:00–10:30');
  });
  it('FE-DISPATCH-FMT-01-UTCID02 returns empty string when timestamps are invalid or missing', () => {
    expect([formatDispatchTimeRange(null, null), formatDispatchTimeRange('không rõ', undefined)]).toEqual(['', '']);
  });
  it('FE-DISPATCH-FMT-01-UTCID03 shows both weekdays and dates when visit crosses midnight', () => {
    expect(formatDispatchTimeRange('2026-12-15T16:30:00Z', '2026-12-15T17:30:00Z')).toBe('Thứ Ba, 15/12/2026 23:30 – Thứ Tư, 16/12/2026 00:30');
  });
});
