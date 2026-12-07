import { AppError } from '../utils/app-error.js';

const ALLOWED_KEYS = new Set(['visitId', 'cursor', 'limit', 'kind', 'search', 'from', 'to', 'role']);
const ALLOWED_ROLES = new Set(['PET_SITTER', 'STAFF']);
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidLocalDate(value) {
  if (typeof value !== 'string') return false;
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  return probe.getUTCFullYear() === year
    && probe.getUTCMonth() === month - 1
    && probe.getUTCDate() === day;
}

export function accessNoteAuditQuery(query) {
  const { visitId, cursor, limit = '25', kind, search, from, to, role } = query;
  const objectId = value => typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);
  const trimmedSearch = typeof search === 'string' ? search.trim() : undefined;

  if (Object.keys(query).some(key => !ALLOWED_KEYS.has(key))
    || (kind !== undefined && kind !== 'visitChanges')
    || (visitId !== undefined && !objectId(visitId))
    || (cursor !== undefined && !objectId(cursor))
    || (search !== undefined && (typeof search !== 'string' || trimmedSearch.length > 100))
    || (from !== undefined && !isValidLocalDate(from))
    || (to !== undefined && !isValidLocalDate(to))
    || (from && to && from > to)
    || (role !== undefined && (typeof role !== 'string' || !ALLOWED_ROLES.has(role)))
    || typeof limit !== 'string' || !/^(?:[1-9]|[1-4][0-9]|50)$/.test(limit)) {
    throw new AppError(422, 'VALIDATION_FAILED', 'Invalid access note audit filter');
  }

  return {
    visitId: visitId?.toLowerCase(),
    cursor,
    limit: Number(limit),
    ...(kind && { kind }),
    ...(trimmedSearch && { search: trimmedSearch }),
    ...(from && { from, fromAt: new Date(`${from}T00:00:00.000+07:00`) }),
    ...(to && { to, toAt: new Date(`${to}T23:59:59.999+07:00`) }),
    ...(role && { role })
  };
}
