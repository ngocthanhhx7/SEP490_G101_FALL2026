import { test, expect } from '@jest/globals';
import { demoBookingWindow } from '../../src/constants/demo-booking-window.js';
import { validateSlot } from '../../src/services/sitter-matching/scheduling.service.js';

test('one-minute demo requires explicit opt-in and leaves the default matching boundary intact', () => {
  expect(demoBookingWindow()).toBeNull();
  expect(demoBookingWindow({ BOOKING_DEMO_ONE_MINUTE: 'false' })).toBeNull();
  expect(() => demoBookingWindow({ BOOKING_DEMO_ONE_MINUTE: 'yes' })).toThrow(TypeError);
  const at = Date.parse('2026-12-01T03:00:00.000Z');
  const slot = minutes => ({ startAt: new Date(at + minutes * 60000).toISOString(),
    endAt: new Date(at + (minutes + 30) * 60000).toISOString() });
  expect(() => validateSlot(slot(1), at)).toThrow();
  expect(validateSlot(slot(1), at, demoBookingWindow({ BOOKING_DEMO_ONE_MINUTE: 'true' }).noticeMinutes * 60000))
    .toMatchObject({ start: at + 60000 });
  expect(() => validateSlot({ ...slot(1), clinicAddressId: 'synthetic' }, at, 60000)).toThrow();
});
