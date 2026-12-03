export const BOOKING_POLICY_KEY = 'BOOKING_SCHEDULE_LIMITS';
export const BOOKING_POLICY_ACTION = 'BOOKING_SCHEDULE_LIMITS_CHANGED';
export const DEFAULT_BOOKING_LIMITS = Object.freeze({ noticeHours: 2, maxSpanDays: 30 });
export const BOOKING_LIMIT_BOUNDS = Object.freeze({
  noticeHours: Object.freeze({ min: 2, max: 24 }),
  maxSpanDays: Object.freeze({ min: 1, max: 30 })
});

// Historical per-published-visit pricing stays compatible; online eligibility uses current service locations.
export const PUBLISHED_VISIT_PRICING_SERVICE_CODES = Object.freeze(['home-care', 'dog-walking', 'vet-escort']);
