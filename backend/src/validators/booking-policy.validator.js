import { BOOKING_LIMIT_BOUNDS } from '../constants/booking-policy.js';
import { AppError } from '../utils/app-error.js';

export function validBookingLimits(limits) {
  return Boolean(limits) && Object.entries(BOOKING_LIMIT_BOUNDS).every(([key, { min, max }]) =>
    Number.isSafeInteger(limits[key]) && limits[key] >= min && limits[key] <= max);
}

export function bookingPolicyInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).length !== 4
    || !Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 0
    || typeof body.reason !== 'string' || body.reason.trim().length < 3 || body.reason.trim().length > 500
    || !validBookingLimits(body)) {
    throw new AppError(422, 'VALIDATION_FAILED', 'Invalid booking policy');
  }
  const { expectedVersion, noticeHours, maxSpanDays, reason } = body;
  return { expectedVersion, limits: { noticeHours, maxSpanDays }, reason: reason.trim() };
}
