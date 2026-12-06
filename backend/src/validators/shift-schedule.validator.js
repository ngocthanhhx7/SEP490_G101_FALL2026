import { AppError } from '../utils/app-error.js';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const WORK_LOCATIONS = new Set(['', 'HOME', 'SHOP']);

function invalid(message = 'Invalid shift schedule filter') {
  throw new AppError(422, 'VALIDATION_FAILED', message);
}

function validIsoDate(value) {
  if (typeof value !== 'string' || !DATE_ONLY.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

export function shiftScheduleQuery(query = {}) {
  if (!query || typeof query !== 'object' || Array.isArray(query)) invalid();
  const keys = Object.keys(query);
  if (keys.some(key => !['workLocation', 'weekStart'].includes(key))) invalid();
  const workLocation = query.workLocation === undefined ? '' : String(query.workLocation).trim();
  if (!WORK_LOCATIONS.has(workLocation)) invalid();
  let weekStart = null;
  if (query.weekStart !== undefined && query.weekStart !== '') {
    const raw = String(query.weekStart).trim();
    if (!validIsoDate(raw)) invalid();
    weekStart = raw;
  }
  return { workLocation, weekStart };
}
