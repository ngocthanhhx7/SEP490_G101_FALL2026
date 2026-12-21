import { parseVietnamLocal, vietnamDateTime } from '../../src/utils/calendar-date.js';
import { formatLocalDateTimeInput } from '../../src/utils/system-settings-format.js';

test('admin fields round-trip Vietnam midnight across the UTC date boundary', () => {
  const utc = new Date('2026-12-31T17:00:00Z');
  expect(vietnamDateTime(utc)).toBe('2027-01-01T00:00');
  expect(formatLocalDateTimeInput(utc)).toBe('2027-01-01T00:00');
  expect(parseVietnamLocal('2027-01-01T00:00')).toEqual(utc);
  expect(parseVietnamLocal('2024-02-29T09:00:15').toISOString()).toBe('2024-02-29T02:00:15.000Z');
});

test.each(['2026-02-29T12:00', '2026-04-31T09:00', '2026-12-20T24:00', '2026-12-20T12:00:60', '', null])(
  'rejects malformed local time %s', input => expect(parseVietnamLocal(input).getTime()).toBeNaN()
);
