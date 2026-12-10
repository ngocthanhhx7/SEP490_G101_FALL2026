import {
  AUDIT_ACTOR_TYPES,
  AUDIT_CATEGORIES,
  AUDIT_MODULE_CODES,
  AUDIT_OUTCOMES,
  AUDIT_RESOURCE_CODES,
  AUDIT_ROLES,
  AUDIT_SOURCE_KEYS
} from '../constants/admin-audit.js';
import { AppError } from '../utils/app-error.js';

const ALLOWED_QUERY_KEYS = new Set([
  'category',
  'module',
  'action',
  'resource',
  'outcome',
  'role',
  'actorType',
  'actorId',
  'search',
  'from',
  'to',
  'limit',
  'cursor'
]);

const CATEGORY_FILTER_VALUES = new Set([...AUDIT_CATEGORIES, 'ACCESS_SECURITY', 'ALL']);
const MODULE_SET = new Set(AUDIT_MODULE_CODES);
const RESOURCE_SET = new Set(AUDIT_RESOURCE_CODES);
const OUTCOME_SET = new Set(AUDIT_OUTCOMES);
const ROLE_SET = new Set(AUDIT_ROLES);
const ACTOR_TYPE_SET = new Set(AUDIT_ACTOR_TYPES);
const SOURCE_KEY_SET = new Set(AUDIT_SOURCE_KEYS);

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const OBJECT_ID_PATTERN = /^[a-f0-9]{24}$/i;
const ACTION_PATTERN = /^[A-Za-z0-9_.:-]{1,80}$/;
const EVENT_ID_PATTERN = /^([a-z_]+):([A-Za-z0-9._:-]{1,128})$/;

function invalid(message = 'Invalid audit log filter') {
  throw new AppError(422, 'VALIDATION_FAILED', message);
}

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

export function validateAdminAuditListQuery(query) {
  if (!query || typeof query !== 'object' || Array.isArray(query)) {
    invalid();
  }
  if (Object.keys(query).some(key => !ALLOWED_QUERY_KEYS.has(key))) {
    invalid('Unsupported audit log filter parameter');
  }

  const {
    category,
    module,
    action,
    resource,
    outcome,
    role,
    actorType,
    actorId,
    search,
    from,
    to,
    limit = '25',
    cursor
  } = query;

  if (category !== undefined && (typeof category !== 'string' || !CATEGORY_FILTER_VALUES.has(category))) {
    invalid('Invalid audit category filter');
  }
  if (module !== undefined && (typeof module !== 'string' || !MODULE_SET.has(module))) {
    invalid('Invalid audit module filter');
  }
  if (action !== undefined && (typeof action !== 'string' || !ACTION_PATTERN.test(action))) {
    invalid('Invalid audit action filter');
  }
  if (resource !== undefined && (typeof resource !== 'string' || !RESOURCE_SET.has(resource))) {
    invalid('Invalid audit resource filter');
  }
  if (outcome !== undefined && (typeof outcome !== 'string' || !OUTCOME_SET.has(outcome))) {
    invalid('Invalid audit outcome filter');
  }
  if (role !== undefined && (typeof role !== 'string' || !ROLE_SET.has(role))) {
    invalid('Invalid audit role filter');
  }
  if (actorType !== undefined && (typeof actorType !== 'string' || !ACTOR_TYPE_SET.has(actorType))) {
    invalid('Invalid audit actorType filter');
  }
  if (actorId !== undefined && (typeof actorId !== 'string' || !OBJECT_ID_PATTERN.test(actorId))) {
    invalid('Invalid audit actorId filter');
  }
  if (search !== undefined && (typeof search !== 'string' || search.trim().length > 120)) {
    invalid('Invalid audit search filter');
  }
  if (from !== undefined && !isValidLocalDate(from)) {
    invalid('Invalid from date');
  }
  if (to !== undefined && !isValidLocalDate(to)) {
    invalid('Invalid to date');
  }
  if (from && to && from > to) {
    invalid('Start date cannot be after end date');
  }
  if (typeof limit !== 'string' || !/^(?:[1-9]|[1-4][0-9]|50)$/.test(limit)) {
    invalid('Invalid audit page limit');
  }
  if (cursor !== undefined && (typeof cursor !== 'string' || cursor.length === 0 || cursor.length > 1024)) {
    invalid('Invalid audit page cursor');
  }

  const trimmedSearch = typeof search === 'string' ? search.trim() : '';

  return {
    category: category && category !== 'ALL' ? category : undefined,
    module,
    action,
    resource,
    outcome,
    role,
    actorType,
    actorId: actorId ? actorId.toLowerCase() : undefined,
    search: trimmedSearch || undefined,
    from,
    to,
    fromAt: from ? new Date(`${from}T00:00:00.000+07:00`) : undefined,
    toAt: to ? new Date(`${to}T23:59:59.999+07:00`) : undefined,
    limit: Number(limit),
    cursor
  };
}

export function validateAuditEventId(eventId) {
  if (typeof eventId !== 'string') invalid('Invalid audit event identifier');
  const match = EVENT_ID_PATTERN.exec(eventId);
  if (!match || !SOURCE_KEY_SET.has(match[1])) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Audit event not found');
  }
  return { sourceKey: match[1], recordId: match[2], eventId };
}
