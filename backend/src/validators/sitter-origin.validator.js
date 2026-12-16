import { exact, number, instant, point, fail } from './pet-care.validator.js';
const day = at => new Date(Number(at) + 7 * 3600000).toISOString().slice(0, 10);
export function originWindow(now) {
  return { minDate: day(now), maxDate: day(Number(now) + 30 * 86400000) };
}
export function sitterOriginInput(body, now) {
  exact(body, ['expectedVersion', 'localDate', 'coordinates', 'availableFrom', 'availableUntil'], ['expectedVersion', 'localDate', 'coordinates', 'availableFrom', 'availableUntil']);
  number(body.expectedVersion, 0, Number.MAX_SAFE_INTEGER, true); point(body.coordinates);
  const start = instant(body.availableFrom), end = instant(body.availableUntil);
  const { minDate, maxDate } = originWindow(now);
  if (typeof body.localDate !== 'string' || day(start) !== body.localDate || day(end - 1) !== body.localDate || start >= end || end <= now || body.localDate < minDate || body.localDate > maxDate) fail('VALIDATION_FAILED', 'Choose a future interval in the same local day within 31 days');
  return body;
}
