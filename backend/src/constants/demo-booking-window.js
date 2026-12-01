// Explicit opt-in for a demo deployment. The stored booking policy is unchanged.
export function demoBookingWindow(env = {}) {
  const flag = env.BOOKING_DEMO_ONE_MINUTE;
  if (flag !== undefined && flag !== 'true' && flag !== 'false') throw new TypeError('Invalid BOOKING_DEMO_ONE_MINUTE');
  return flag === 'true' ? Object.freeze({ noticeMinutes: 1, paymentWindowMinutes: 1 }) : null;
}
