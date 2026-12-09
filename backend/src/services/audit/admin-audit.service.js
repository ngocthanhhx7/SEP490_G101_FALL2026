import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  AUDIT_ACTION_CATALOG,
  AUDIT_ACTOR_TYPES,
  AUDIT_CATEGORIES,
  AUDIT_MODULES,
  AUDIT_OUTCOMES,
  AUDIT_RESOURCES,
  AUDIT_ROLES,
  AUDIT_SENSITIVE_FIELD_PATTERNS
} from '../../constants/admin-audit.js';
import { AppError } from '../../utils/app-error.js';
import { validateAdminAuditListQuery, validateAuditEventId } from '../../validators/admin-audit.validator.js';
import { createAuditActorResolver } from './audit-actor-resolver.service.js';
import { createAuditSourceAdapters } from './audit-source-adapters.service.js';

function requireActiveAdmin(actor) {
  if (!actor || actor.state !== 'ACTIVE' || actor.synthetic === true || !Array.isArray(actor.roles) || !actor.roles.includes('ADMIN')) {
    throw new AppError(403, 'FORBIDDEN', 'Admin role required');
  }
}

function filterFingerprint(filters) {
  return createHash('sha256')
    .update(JSON.stringify({
      category: filters.category ?? '',
      module: filters.module ?? '',
      action: filters.action ?? '',
      resource: filters.resource ?? '',
      outcome: filters.outcome ?? '',
      role: filters.role ?? '',
      actorType: filters.actorType ?? '',
      actorId: filters.actorId ?? '',
      search: (filters.search ?? '').toLowerCase(),
      from: filters.from ?? '',
      to: filters.to ?? '',
      limit: filters.limit
    }))
    .digest('base64url');
}

function createAuditCursorCodec(secret) {
  if (typeof secret !== 'string' || Buffer.byteLength(secret, 'utf8') < 32) {
    throw new TypeError('Audit cursor signing secret (at least 32 bytes) is required');
  }
  const key = Buffer.from(secret, 'utf8');
  const sign = payload => createHmac('sha256', key).update(`admin-audit-cursor-v1\0${payload}`).digest('base64url');

  return Object.freeze({
    encode(position, fingerprint) {
      const payload = Buffer.from(JSON.stringify({ ...position, fingerprint })).toString('base64url');
      return `${payload}.${sign(payload)}`;
    },
    decode(value, fingerprint) {
      const invalid = (msg = 'Audit page cursor is invalid') => {
        throw new AppError(422, 'VALIDATION_FAILED', msg);
      };
      if (typeof value !== 'string' || value.length > 1024) invalid();
      const parts = value.split('.');
      if (parts.length !== 2 || !parts[0] || !parts[1]) invalid();
      const [payload, signature] = parts;
      const expected = Buffer.from(sign(payload));
      const actual = Buffer.from(signature);
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) invalid();
      let decoded;
      try {
        decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      } catch {
        invalid();
      }
      if (!decoded || decoded.fingerprint !== fingerprint) {
        invalid('Audit cursor does not match current filters');
      }
      if (!Number.isFinite(decoded.occurredAtMs)
        || typeof decoded.eventId !== 'string'
        || typeof decoded.sourceKey !== 'string'
        || typeof decoded.recordId !== 'string') {
        invalid();
      }
      return {
        occurredAtMs: decoded.occurredAtMs,
        eventId: decoded.eventId,
        sourceKey: decoded.sourceKey,
        recordId: decoded.recordId
      };
    }
  });
}

export function compareAuditEvents(left, right) {
  const leftMs = left.occurredAt ? Date.parse(left.occurredAt) : 0;
  const rightMs = right.occurredAt ? Date.parse(right.occurredAt) : 0;
  if (rightMs !== leftMs) return rightMs - leftMs;
  if (right.eventId === left.eventId) return 0;
  return right.eventId > left.eventId ? 1 : -1;
}

export function deduplicateAuditEvents(events) {
  const seenEventIds = new Set();
  const seenDedupKeys = new Set();
  const out = [];
  for (const evt of events) {
    if (!evt || !evt.eventId) continue;
    if (seenEventIds.has(evt.eventId)) continue;
    if (evt.dedupKey && seenDedupKeys.has(evt.dedupKey)) continue;
    seenEventIds.add(evt.eventId);
    if (evt.dedupKey) seenDedupKeys.add(evt.dedupKey);
    out.push(evt);
  }
  return out;
}

function stripSensitiveFields(value) {
  if (value === null || value === undefined || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(stripSensitiveFields);
  const out = {};
  for (const [key, entry] of Object.entries(value)) {
    const lower = key.toLowerCase();
    if (AUDIT_SENSITIVE_FIELD_PATTERNS.some(pattern => lower.includes(pattern))) continue;
    out[key] = stripSensitiveFields(entry);
  }
  return out;
}

function formatAuditDto(rawEvent, actor) {
  const rest = { ...rawEvent };
  delete rest.actorRequest;
  delete rest.dedupKey;
  return stripSensitiveFields({
    ...rest,
    actor
  });
}

function matchesActorFilters(event, filters) {
  if (filters.actorType && event.actor.type !== filters.actorType) return false;
  if (filters.role) {
    if (filters.role === 'UNKNOWN') {
      if (event.actor.roleAtEvent) return false;
    } else if (event.actor.roleAtEvent !== filters.role) {
      return false;
    }
  }
  if (filters.outcome && event.outcome !== filters.outcome) return false;
  if (filters.action && event.action !== filters.action) return false;
  if (filters.module && event.module !== filters.module) return false;
  return true;
}

export function createAdminAuditService({
  connection,
  contactCrypto = null,
  cursorSecret,
  compensationProfile = 'EMPLOYEE',
  adapters: customAdapters = null
}) {
  if (!connection?.db) {
    throw new TypeError('MongoDB connection is required for admin audit service');
  }
  const db = connection.db;
  const cursorCodec = createAuditCursorCodec(cursorSecret);
  const actorResolver = createAuditActorResolver({ db, contactCrypto });
  const adapters = customAdapters ?? createAuditSourceAdapters({ db, compensationProfile });
  const adaptersByKey = new Map(adapters.map(adapter => [adapter.key, adapter]));

  async function list(actor, query = {}) {
    requireActiveAdmin(actor);
    const filters = validateAdminAuditListQuery(query);
    const fingerprint = filterFingerprint(filters);
    const cursorBound = filters.cursor ? cursorCodec.decode(filters.cursor, fingerprint) : null;

    const searchContext = filters.search
      ? await actorResolver.findMatchingUsers(filters.search)
      : null;

    const eligibleAdapters = adapters.filter(adapter => adapter.supports(filters));
    const partialFailures = [];

    const batchResults = await Promise.all(
      eligibleAdapters.map(async adapter => {
        try {
          const rows = await adapter.fetchPage({
            filters,
            cursorBound,
            limit: filters.limit,
            searchContext
          });
          return Array.isArray(rows) ? rows : [];
        } catch (error) {
          partialFailures.push({
            source: adapter.key,
            label: adapter.label,
            module: adapter.defaultModule,
            code: 'SOURCE_UNAVAILABLE',
            message: `Không thể tải dữ liệu từ ${adapter.label}`,
            reason: error?.name ?? 'QueryError'
          });
          return [];
        }
      })
    );

    const rawMerged = deduplicateAuditEvents(batchResults.flat())
      .filter(evt => {
        if (!cursorBound) return true;
        const evtMs = evt.occurredAt ? Date.parse(evt.occurredAt) : 0;
        if (evtMs < cursorBound.occurredAtMs) return true;
        if (evtMs > cursorBound.occurredAtMs) return false;
        return evt.eventId < cursorBound.eventId;
      })
      .sort(compareAuditEvents);

    const prelimActors = await actorResolver.resolveActors(
      rawMerged.map(evt => evt.actorRequest),
      { includeEmail: false }
    );

    const filteredPairs = rawMerged
      .map((rawEvent, index) => ({
        rawEvent,
        dto: formatAuditDto(rawEvent, prelimActors[index])
      }))
      .filter(({ dto }) => matchesActorFilters(dto, filters));

    const hasMore = filteredPairs.length > filters.limit;
    const pagePairs = filteredPairs.slice(0, filters.limit);

    // Decrypt contacts ONLY for the final paginated page rows (<= filters.limit).
    const pageActors = pagePairs.length
      ? await actorResolver.resolveActors(
        pagePairs.map(pair => pair.rawEvent.actorRequest),
        { includeEmail: true }
      )
      : [];

    const items = pagePairs.map((pair, index) => ({
      ...pair.dto,
      actor: pageActors[index]
    }));
    const last = items.at(-1);

    const nextCursor = hasMore && last
      ? cursorCodec.encode({
        occurredAtMs: Date.parse(last.occurredAt) || 0,
        eventId: last.eventId,
        sourceKey: last.source.sourceKey,
        recordId: last.source.recordId
      }, fingerprint)
      : null;

    return {
      items,
      nextCursor,
      partialFailures,
      meta: {
        timezone: 'Asia/Ho_Chi_Minh',
        limit: filters.limit,
        sourcesQueried: eligibleAdapters.length,
        sourcesFailed: partialFailures.length
      }
    };
  }

  async function getById(actor, eventId) {
    requireActiveAdmin(actor);
    const { sourceKey, recordId } = validateAuditEventId(eventId);
    const adapter = adaptersByKey.get(sourceKey);
    if (!adapter) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Audit event not found');
    }
    const rawEvent = await adapter.fetchById(recordId);
    if (!rawEvent) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Audit event not found');
    }
    const [resolvedActor] = await actorResolver.resolveActors(
      [rawEvent.actorRequest],
      { includeEmail: true }
    );
    return {
      event: formatAuditDto(rawEvent, resolvedActor)
    };
  }

  async function facets(actor) {
    requireActiveAdmin(actor);
    const actionsByModule = {};
    for (const [action, meta] of Object.entries(AUDIT_ACTION_CATALOG)) {
      if (!actionsByModule[meta.module]) actionsByModule[meta.module] = [];
      actionsByModule[meta.module].push({
        code: action,
        label: meta.label,
        category: meta.category
      });
    }
    return {
      categories: AUDIT_CATEGORIES,
      modules: Object.values(AUDIT_MODULES),
      outcomes: AUDIT_OUTCOMES,
      actorTypes: AUDIT_ACTOR_TYPES,
      roles: AUDIT_ROLES,
      resources: Object.values(AUDIT_RESOURCES),
      actionsByModule
    };
  }

  return Object.freeze({ list, getById, facets });
}
