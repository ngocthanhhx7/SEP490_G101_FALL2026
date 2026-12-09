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

function isStrictlyAfterCursor(evt, cursorBound) {
  if (!cursorBound) return true;
  const evtMs = evt.occurredAt ? Date.parse(evt.occurredAt) : 0;
  if (evtMs < cursorBound.occurredAtMs) return true;
  if (evtMs > cursorBound.occurredAtMs) return false;
  return evt.eventId < cursorBound.eventId;
}

function deduplicateAuditPairs(pairs) {
  const seenEventIds = new Set();
  const seenDedupKeys = new Set();
  const out = [];
  for (const pair of pairs) {
    const evt = pair?.rawEvent;
    if (!evt || !evt.eventId) continue;
    if (seenEventIds.has(evt.eventId)) continue;
    if (evt.dedupKey && seenDedupKeys.has(evt.dedupKey)) continue;
    seenEventIds.add(evt.eventId);
    if (evt.dedupKey) seenDedupKeys.add(evt.dedupKey);
    out.push(pair);
  }
  return out;
}

export function createAdminAuditService({
  connection,
  contactCrypto = null,
  cursorSecret,
  compensationProfile = 'EMPLOYEE',
  adapters: customAdapters = null,
  scanOptions = {}
}) {
  if (!connection?.db) {
    throw new TypeError('MongoDB connection is required for admin audit service');
  }
  const db = connection.db;
  const cursorCodec = createAuditCursorCodec(cursorSecret);
  const actorResolver = createAuditActorResolver({ db, contactCrypto });
  const adapters = customAdapters ?? createAuditSourceAdapters({ db, compensationProfile });
  const adaptersByKey = new Map(adapters.map(adapter => [adapter.key, adapter]));
  const maxScanBatches = Number.isSafeInteger(scanOptions?.maxScanBatches) && scanOptions.maxScanBatches > 0
    ? scanOptions.maxScanBatches
    : 25;
  const scanTimeBudgetMs = Number.isSafeInteger(scanOptions?.scanTimeBudgetMs) && scanOptions.scanTimeBudgetMs > 0
    ? scanOptions.scanTimeBudgetMs
    : 4000;

  async function fetchMatchedFromAdapter(adapter, {
    filters,
    cursorBound,
    searchContext,
    targetCount,
    deadlineMs
  }) {
    const hasPostFilter = Boolean(filters.actorType || filters.role || filters.search);
    const batchLimit = hasPostFilter
      ? Math.min(200, Math.max(filters.limit * 4, 100))
      : targetCount;
    const collected = [];
    let localCursor = cursorBound;
    let batches = 0;

    while (collected.length < targetCount) {
      if (batches >= maxScanBatches || Date.now() >= deadlineMs) {
        return {
          pairs: collected,
          scanLimitReached: true
        };
      }
      batches += 1;

      const rawBatch = await adapter.fetchPage({
        filters,
        cursorBound: localCursor,
        limit: filters.limit,
        batchLimit,
        searchContext
      });
      if (!Array.isArray(rawBatch) || rawBatch.length === 0) break;

      const afterCursorBatch = cursorBound
        ? rawBatch.filter(evt => isStrictlyAfterCursor(evt, cursorBound))
        : rawBatch;

      if (afterCursorBatch.length > 0) {
        const prelimActors = await actorResolver.resolveActors(
          afterCursorBatch.map(evt => evt.actorRequest),
          { includeEmail: false }
        );
        for (let i = 0; i < afterCursorBatch.length; i += 1) {
          const rawEvent = afterCursorBatch[i];
          const dto = formatAuditDto(rawEvent, prelimActors[i]);
          if (matchesActorFilters(dto, filters)) {
            collected.push({ rawEvent, dto });
            if (collected.length >= targetCount) break;
          }
        }
      }

      if (rawBatch.length < batchLimit) break;

      const lastRaw = rawBatch.at(-1);
      const nextCursor = {
        occurredAtMs: Date.parse(lastRaw?.recordedAt ?? lastRaw?.occurredAt) || 0,
        eventId: lastRaw?.eventId ?? '',
        sourceKey: lastRaw?.source?.sourceKey ?? adapter.key,
        recordId: lastRaw?.source?.recordId ?? ''
      };
      if (
        !nextCursor.recordId
        || (localCursor
          && nextCursor.occurredAtMs === localCursor.occurredAtMs
          && nextCursor.recordId === localCursor.recordId
          && nextCursor.sourceKey === localCursor.sourceKey)
      ) {
        break;
      }
      localCursor = nextCursor;
    }

    return { pairs: collected, scanLimitReached: false };
  }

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
    const targetCount = filters.limit + 1;
    const deadlineMs = Date.now() + scanTimeBudgetMs;

    const batchResults = await Promise.all(
      eligibleAdapters.map(async adapter => {
        try {
          const outcome = await fetchMatchedFromAdapter(adapter, {
            filters,
            cursorBound,
            searchContext,
            targetCount,
            deadlineMs
          });
          if (outcome.scanLimitReached) {
            partialFailures.push({
              source: adapter.key,
              label: adapter.label,
              module: adapter.defaultModule,
              code: 'SOURCE_SCAN_LIMIT',
              message: `Đã đạt ngưỡng quét tối đa cho ${adapter.label}; hãy thu hẹp khoảng thời gian để tra cứu sâu hơn.`,
              reason: 'ScanBudgetReached'
            });
          }
          return outcome.pairs;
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

    const mergedPairs = deduplicateAuditPairs(batchResults.flat())
      .filter(({ rawEvent }) => isStrictlyAfterCursor(rawEvent, cursorBound))
      .sort((left, right) => compareAuditEvents(left.rawEvent, right.rawEvent));

    const hasMore = mergedPairs.length > filters.limit;
    const pagePairs = mergedPairs.slice(0, filters.limit);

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
