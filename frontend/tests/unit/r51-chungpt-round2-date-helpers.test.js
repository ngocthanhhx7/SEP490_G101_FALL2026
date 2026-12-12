import { it } from '@jest/globals';
import { formatDayOffDate, parseDayOffDate } from '../../src/utils/day-off-date.js';
import { reportPeriod } from '../../src/pages/admin/operational-report-period.js';
const now = Date.parse('2026-12-12T18:00:00Z');
it('R51-C224-01-UTCID01 formats a Vietnam date as day month year', () => {
  expect(formatDayOffDate('2026-12-13')).toBe('13/12/2026');
});
it('R51-C224-01-UTCID02 uses an empty-date placeholder', () => {
  expect(formatDayOffDate(null)).toBe('\u2014');
});
it('R51-C224-01-UTCID03 preserves leading zeroes', () => {
  expect(formatDayOffDate('2026-01-02')).toBe('02/01/2026');
});
it('R51-C224-02-UTCID01 parses a valid local date', () => {
  expect(parseDayOffDate('13/12/2026')).toBe('2026-12-13');
});
it('R51-C224-02-UTCID02 rejects impossible or incorrectly formatted dates', () => {
  for (const date of ['31/04/2026', '29/02/2026', '2026-12-13', '', null]) expect(parseDayOffDate(date)).toBeNull();
});
it('R51-C224-02-UTCID03 accepts a leap day and rejects the adjacent invalid day', () => {
  expect(parseDayOffDate('29/02/2024')).toBe('2024-02-29');
  expect(parseDayOffDate('30/02/2024')).toBeNull();
});
it('R51-C225-01-UTCID01 produces the current Vietnam day', () => {
  expect(reportPeriod('today', now)).toEqual({ from: '2026-12-13', to: '2026-12-13' });
});
it('R51-C225-01-UTCID02 produces seven inclusive Vietnam dates', () => {
  expect(reportPeriod('week', now)).toEqual({ from: '2026-12-07', to: '2026-12-13' });
});
it('R51-C225-01-UTCID03 handles the previous month across a year boundary', () => {
  expect(reportPeriod('previousMonth', Date.parse('2026-01-01T00:00:00Z'))).toEqual({ from: '2025-12-01', to: '2025-12-31' });
});
it('R51-C225-01-UTCID04 handles February in a leap year', () => {
  expect(reportPeriod('previousMonth', Date.parse('2024-03-01T00:00:00Z'))).toEqual({ from: '2024-02-01', to: '2024-02-29' });
});
it('R51-C225-01-UTCID05 rejects a non-finite report clock', () => {
  expect(() => reportPeriod('week', NaN)).toThrow(RangeError);
});