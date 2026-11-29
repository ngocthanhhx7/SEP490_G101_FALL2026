import { expect, test } from '@jest/globals';
import { assertSchedule, scheduleViolation } from '../../../src/services/booking-change/booking-change-policy.js';
import { bookingChangeInput } from '../../../src/validators/booking-change.validator.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;
const start = Date.parse('2026-12-01T08:00:00+07:00');
function visit(offset) {
  return { startAt: new Date(start + offset), endAt: new Date(start + offset + HOUR) };
}

test('PWC-UT-016 allows three visits on the same day and a third whole-booking time slot', () => {
  expect(scheduleViolation([visit(0), visit(HOUR), visit(2 * HOUR)])).toBeNull();
  expect(bookingChangeInput({ scope: 'BOOKING', firstDay: '2026-12-01', times: ['08:00', '09:00', '10:00'] }).times).toHaveLength(3);
});

test('PWC-UT-016 allows 60 visits, refuses 61, and still rejects an overlap', () => {
  const visits = Array.from({ length: 60 }, (_, index) => visit(index * HOUR));
  expect(scheduleViolation(visits)).toBeNull();
  const overLimit = scheduleViolation([...visits, visit(60 * HOUR)]);
  expect(overLimit.code).toBe('MSG150');
  expect(() => assertSchedule(overLimit, false)).toThrow(expect.objectContaining({ code: 'MSG150' }));
  expect(scheduleViolation([visit(0), visit(HOUR), visit(1.5 * HOUR)]).code).toBe('MSG148');
});

test('PWC-UT-017 includes the first occupied Vietnamese calendar day in the 30-day limit', () => {
  expect(scheduleViolation([visit(0), visit(29 * DAY)])).toBeNull();
  expect(scheduleViolation([visit(0), visit(30 * DAY)])).toMatchObject({ code: 'MSG20' });
});
