import { it, expect } from '@jest/globals';
import { reportFilters, vietnamDay } from '../../src/validators/operational-report.validator.js';
const NOW = Date.parse('2026-12-12T18:00:00Z');
const clock = () => NOW;
const invalid = expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' });
it('R51-C223-01-UTCID01 defaults to seven local calendar dates and payments', () => {
  expect(reportFilters({}, clock)).toEqual({ from: '2026-12-07', to: '2026-12-13', start: new Date('2026-12-06T17:00:00Z'), end: new Date('2026-12-13T17:00:00Z'), tab: 'payments', limit: 20, cursor: undefined });
});
it('R51-C223-01-UTCID02 accepts each report tab and an inclusive same-day period', () => {
  for (const tab of ['bookings', 'visits', 'payments', 'refunds']) {
    expect(reportFilters({ from: '2026-12-12', to: '2026-12-12', tab }, clock)).toMatchObject({ tab, start: new Date('2026-12-11T17:00:00Z'), end: new Date('2026-12-12T17:00:00Z') });
  }
});
it('R51-C223-01-UTCID03 rejects invalid filters before reading report data', () => {
  for (const query of [{ tab: 'unknown' }, { from: '2026-12-01' }, { from: '2026-02-30', to: '2026-03-01' }, { from: '2026-12-13', to: '2026-12-12' }, { unexpected: true }]) {
    expect(() => reportFilters(query, clock)).toThrow(invalid);
  }
});
it('R51-C223-01-UTCID04 accepts page-size boundaries 1 and 50', () => {
  for (const limit of ['1', '50']) expect(reportFilters({ limit }, clock).limit).toBe(Number(limit));
});
it('R51-C223-01-UTCID05 rejects invalid page sizes 0, 51 and fractions', () => {
  for (const limit of [0, 51, 1.5, '01']) expect(() => reportFilters({ limit }, clock)).toThrow(invalid);
});
it('R51-C223-01-UTCID06 accepts a 366-day inclusive report interval', () => {
  const actual = reportFilters({ from: '2024-01-01', to: '2024-12-31' }, clock);
  expect(actual.end - actual.start).toBe(366 * 86400000);
});
it('R51-C223-01-UTCID07 rejects a 367-day inclusive report interval', () => {
  expect(() => reportFilters({ from: '2024-01-01', to: '2025-01-01' }, clock)).toThrow(invalid);
});
it('R51-C223-01-UTCID08 accepts an opaque cursor and rejects an invalid cursor', () => {
  expect(reportFilters({ cursor: 'abc_123-xyz' }, clock).cursor).toBe('abc_123-xyz');
  for (const cursor of ['', 'bad cursor', 'x'.repeat(1025)]) expect(() => reportFilters({ cursor }, clock)).toThrow(invalid);
});
it('R51-C223-02-UTCID01 converts an ordinary UTC instant to the Vietnam date', () => {
  expect(vietnamDay(Date.parse('2026-12-12T09:00:00Z'))).toBe('2026-12-12');
});
it('R51-C223-02-UTCID02 rolls over at midnight in Vietnam', () => {
  expect(vietnamDay(Date.parse('2026-12-12T16:59:59.999Z'))).toBe('2026-12-12');
  expect(vietnamDay(Date.parse('2026-12-12T17:00:00Z'))).toBe('2026-12-13');
});
it('R51-C223-02-UTCID03 rejects a non-finite timestamp', () => {
  expect(() => vietnamDay(NaN)).toThrow(RangeError);
});