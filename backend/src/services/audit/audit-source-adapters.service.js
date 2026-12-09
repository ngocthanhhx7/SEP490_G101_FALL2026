import { Types } from 'mongoose';
import {
  AUDIT_ACTION_CATALOG,
  AUDIT_CATEGORY_TABS,
  AUDIT_MIGRATION_HINT_PATTERN,
  AUDIT_RESOURCES,
  AUDIT_SOURCES,
  AUDIT_SYSTEM_NONEMPTY_STRING_REGEX,
  AUDIT_SYSTEM_STRING_REGEX
} from '../../constants/admin-audit.js';
import { displayBookingCode, stripBookingCodePrefix } from '../../utils/booking-code.js';

const OBJECT_ID_PATTERN = /^[a-f0-9]{24}$/i;
const MAX_TIME_MS = 3000;
const FILTERED_BATCH_CAP = 400;

const SCHED_INCLUDED_TYPES = Object.freeze([
  'VisitAccessNotesViewed',
  'VisitContactViewed',
  'VisitWithdrawalRequested',
  'VisitWithdrawalApproved',
  'VisitWithdrawalRejected',
  'VisitWithdrawn',
  'BookingCancelled',
  'VisitCancelled',
  'VisitCancelledByStaff',
  'CareSnapshotAcknowledged',
  'CareInstructionsVersioned',
  'CareInstructionsAcknowledged',
  'VisitHandoverConfirmed',
  'VisitStaffClosed',
  'DayOffRequested',
  'DayOffApproved',
  'DayOffRejected',
  'ScheduleProposed',
  'CustomerScheduleConfirmed',
  'CapabilityVerified',
  'AvailabilityChanged',
  'WorkAreasChanged',
  'IncidentSuspensionProposed',
  'OwnerEmployeeOnboardingRepaired'
]);

const SCHED_CATEGORIES = Object.freeze({
  VisitAccessNotesViewed: 'ACCESS',
  VisitContactViewed: 'ACCESS',
  IncidentSuspensionProposed: 'SECURITY'
});

const SETTING_ACTION_BY_KEY = Object.freeze({
  SERVICE_CATALOG_VISIBLE: 'SERVICE_CATALOG_VISIBILITY_CHANGED',
  FAULTY_PRODUCT_REPORT_DAYS: 'FAULTY_PRODUCT_REPORT_DAYS_CHANGED',
  PICKUP_FEES: 'PICKUP_FEES_CHANGED',
  BOOKING_SCHEDULE_LIMITS: 'BOOKING_SCHEDULE_LIMITS_CHANGED'
});

const SETTING_LABEL_BY_KEY = Object.freeze({
  SERVICE_CATALOG_VISIBLE: 'Hiển thị danh mục dịch vụ',
  FAULTY_PRODUCT_REPORT_DAYS: 'Thời hạn báo sản phẩm lỗi',
  PICKUP_FEES: 'Phí đón thú',
  BOOKING_SCHEDULE_LIMITS: 'Chính sách đặt lịch'
});

const SETTING_RESOURCE_BY_KEY = Object.freeze({
  SERVICE_CATALOG_VISIBLE: 'service-catalog-visibility',
  FAULTY_PRODUCT_REPORT_DAYS: 'faulty-product-report-days',
  PICKUP_FEES: 'pickup-fees',
  BOOKING_SCHEDULE_LIMITS: 'booking-policy'
});

function toOid(value) {
  if (!value) return null;
  if (value instanceof Types.ObjectId) return value;
  const text = String(value).trim();
  return OBJECT_ID_PATTERN.test(text) ? new Types.ObjectId(text) : null;
}

function isoOrNull(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildTimeFilter({ timeField, fromAt, toAt, cursorBound, sourceKey, stringId = false }) {
  const parts = [];
  if (fromAt || toAt) {
    parts.push({
      [timeField]: {
        ...(fromAt ? { $gte: fromAt } : {}),
        ...(toAt ? { $lte: toAt } : {})
      }
    });
  }
  if (cursorBound) {
    const cursorDate = new Date(cursorBound.occurredAtMs);
    if (sourceKey > cursorBound.sourceKey) {
      parts.push({ [timeField]: { $lt: cursorDate } });
    } else if (sourceKey < cursorBound.sourceKey) {
      parts.push({ [timeField]: { $lte: cursorDate } });
    } else {
      const idBound = stringId
        ? cursorBound.recordId
        : (toOid(cursorBound.recordId) ?? cursorBound.recordId);
      parts.push({
        $or: [
          { [timeField]: { $lt: cursorDate } },
          { [timeField]: cursorDate, _id: { $lt: idBound } }
        ]
      });
    }
  }
  return parts;
}

function actionMeta(action, fallbackModule) {
  const entry = AUDIT_ACTION_CATALOG[action];
  if (entry) return entry;
  return {
    label: action,
    module: fallbackModule,
    category: 'CHANGE',
    defaultOutcome: 'SUCCESS'
  };
}

function matchesCategoryFilter(categoryFilter, eventCategory) {
  if (!categoryFilter) return true;
  const allowed = AUDIT_CATEGORY_TABS[categoryFilter];
  if (allowed) return allowed.includes(eventCategory);
  return eventCategory === categoryFilter;
}

function mapById(docs) {
  return new Map(docs.map(doc => [String(doc._id), doc]));
}

async function batchReadByIds(db, collectionName, rawIds, projection) {
  const oids = [...new Set(rawIds.map(toOid).filter(Boolean).map(String))].map(id => new Types.ObjectId(id));
  if (!oids.length) return new Map();
  const docs = await db.collection(collectionName)
    .find({ _id: { $in: oids } }, { projection, maxTimeMS: MAX_TIME_MS })
    .limit(oids.length)
    .toArray();
  return mapById(docs);
}

function settingSummaryValue(doc) {
  if (!doc) return null;
  if (doc.key === 'SERVICE_CATALOG_VISIBLE') return doc.enabled;
  if (doc.key === 'FAULTY_PRODUCT_REPORT_DAYS') return doc.valueDays;
  if (doc.key === 'PICKUP_FEES') return doc.pickupFees ?? null;
  if (doc.key === 'BOOKING_SCHEDULE_LIMITS') return doc.bookingLimits ?? null;
  return null;
}

function settingChanges(doc, prevDoc) {
  if (!doc) return [];
  const fieldByKey = {
    SERVICE_CATALOG_VISIBLE: 'enabled',
    FAULTY_PRODUCT_REPORT_DAYS: 'valueDays',
    PICKUP_FEES: 'pickupFees',
    BOOKING_SCHEDULE_LIMITS: 'bookingLimits'
  };
  const field = fieldByKey[doc.key];
  if (!field) return [];
  return [{
    field,
    before: prevDoc ? settingSummaryValue(prevDoc) : null,
    after: settingSummaryValue(doc)
  }];
}

export function createAuditSourceAdapters({ db, compensationProfile = 'EMPLOYEE' }) {
  if (!db || typeof db.collection !== 'function') {
    throw new TypeError('MongoDB database handle is required for audit source adapters');
  }

  function hasPostFilter(filters) {
    return Boolean(filters.search || filters.role || filters.actorType);
  }

  function adapterLimit(filters, limit) {
    return hasPostFilter(filters) ? Math.min(FILTERED_BATCH_CAP, Math.max(limit * 8, 120)) : limit + 1;
  }

  function resolveFetchLimit({ filters, limit, batchLimit }) {
    return Number.isSafeInteger(batchLimit) && batchLimit > 0
      ? batchLimit
      : adapterLimit(filters, limit);
  }

  function pushActorTypeConditions({ conditions, actorField, actorType, hasReasonField = false }) {
    if (!actorType) return;
    if (actorType === 'SYSTEM') {
      conditions.push({
        $or: [
          { [actorField]: null },
          { [actorField]: { $exists: false } },
          { [actorField]: AUDIT_SYSTEM_STRING_REGEX },
          ...(hasReasonField ? [{ reason: AUDIT_MIGRATION_HINT_PATTERN }] : [])
        ]
      });
      return;
    }
    if (actorType === 'USER' || actorType === 'UNKNOWN') {
      conditions.push({
        $and: [
          { [actorField]: { $ne: null } },
          { [actorField]: { $ne: '' } },
          { [actorField]: { $not: AUDIT_SYSTEM_STRING_REGEX } }
        ]
      });
    }
  }

  // 1. System settings (systemsettingversions)
  const sysSettingAdapter = {
    key: 'sys_setting',
    label: AUDIT_SOURCES.sys_setting.label,
    defaultModule: 'SYSTEM',
    supports(filters) {
      if (filters.module && filters.module !== 'SYSTEM') return false;
      if (!matchesCategoryFilter(filters.category, 'CHANGE')) return false;
      if (filters.outcome && filters.outcome !== 'SUCCESS') return false;
      if (filters.actorType === 'INTEGRATION') return false;
      if (filters.role && filters.role !== 'UNKNOWN') return false;
      return true;
    },
    async formatDocs(docs) {
      if (!docs.length) return [];
      const prevQueries = docs
        .filter(doc => Number.isSafeInteger(doc.version) && doc.version > 1)
        .map(doc => ({ key: doc.key, version: doc.version - 1 }));
      const prevDocs = prevQueries.length
        ? await db.collection(AUDIT_SOURCES.sys_setting.collection)
          .find(
            { $or: prevQueries },
            { projection: { key: 1, version: 1, enabled: 1, valueDays: 1, pickupFees: 1, bookingLimits: 1 }, maxTimeMS: MAX_TIME_MS }
          )
          .toArray()
        : [];
      const prevMap = new Map(prevDocs.map(item => [`${item.key}:${item.version}`, item]));

      return docs.map(doc => {
        const action = SETTING_ACTION_BY_KEY[doc.key] ?? 'SYSTEM_SETTING_CHANGED';
        const meta = actionMeta(action, 'SYSTEM');
        const occurredAt = isoOrNull(doc.recordedAt ?? doc.effectiveAt);
        const effectiveAt = isoOrNull(doc.effectiveAt);
        const recordedAt = isoOrNull(doc.recordedAt);
        const prevDoc = doc.version > 1 ? prevMap.get(`${doc.key}:${doc.version - 1}`) ?? null : null;
        const resourceCode = SETTING_RESOURCE_BY_KEY[doc.key] ?? null;

        return {
          eventId: `sys_setting:${doc._id}`,
          dedupKey: doc.changeAudit?.eventId ? `catalog:${doc.changeAudit.eventId}` : null,
          module: 'SYSTEM',
          action,
          actionLabel: meta.label,
          category: 'CHANGE',
          occurredAt,
          recordedAt,
          effectiveAt,
          scheduledFuture: Boolean(effectiveAt && recordedAt && Date.parse(effectiveAt) > Date.parse(recordedAt)),
          actorRequest: {
            rawActorId: doc.changedBy ? String(doc.changedBy) : null,
            reason: doc.reason ?? '',
            occurredAt
          },
          target: {
            type: 'SYSTEM_SETTING',
            id: String(doc._id),
            displayCode: resourceCode ?? doc.key,
            displayName: SETTING_LABEL_BY_KEY[doc.key] ?? doc.key,
            resourceCode,
            version: doc.version
          },
          changes: settingChanges(doc, prevDoc),
          reason: doc.reason ?? null,
          outcome: 'SUCCESS',
          source: {
            type: AUDIT_SOURCES.sys_setting.collection,
            sourceKey: 'sys_setting',
            recordId: String(doc._id),
            version: doc.version,
            ...(prevDoc ? { previousVersion: prevDoc.version } : {})
          },
          correlationId: doc.changeAudit?.eventId ? String(doc.changeAudit.eventId) : null
        };
      });
    },
    async fetchPage({ filters, cursorBound, limit, batchLimit, searchContext }) {
      const conditions = buildTimeFilter({
        timeField: 'recordedAt',
        fromAt: filters.fromAt,
        toAt: filters.toAt,
        cursorBound,
        sourceKey: 'sys_setting'
      });
      if (filters.resource) {
        const def = AUDIT_RESOURCES[filters.resource];
        if (!def) return [];
        conditions.push({ key: def.settingKey });
      }
      if (filters.action) {
        const key = Object.entries(SETTING_ACTION_BY_KEY).find(([, act]) => act === filters.action)?.[0];
        if (!key) return [];
        conditions.push({ key });
      }
      pushActorTypeConditions({ conditions, actorField: 'changedBy', actorType: filters.actorType, hasReasonField: true });
      if (filters.actorId) {
        const oid = toOid(filters.actorId);
        if (!oid) return [];
        conditions.push({ changedBy: oid });
      }
      if (filters.search && !searchContext?.isEmailQuery) {
        const rx = new RegExp(escapeRegex(filters.search), 'i');
        const matchingKeys = Object.entries(SETTING_LABEL_BY_KEY)
          .filter(([k, lbl]) => rx.test(k) || rx.test(lbl) || rx.test(SETTING_RESOURCE_BY_KEY[k] ?? ''))
          .map(([k]) => k);
        const or = [{ reason: rx }];
        if (matchingKeys.length) or.push({ key: { $in: matchingKeys } });
        if (searchContext?.objectIds?.length) or.push({ changedBy: { $in: searchContext.objectIds } });
        conditions.push({ $or: or });
      } else if (filters.search && searchContext?.isEmailQuery) {
        if (!searchContext.objectIds.length) return [];
        conditions.push({ changedBy: { $in: searchContext.objectIds } });
      }

      const query = conditions.length ? { $and: conditions } : {};
      const rows = await db.collection(AUDIT_SOURCES.sys_setting.collection)
        .find(query, {
          projection: {
            key: 1, version: 1, enabled: 1, valueDays: 1, pickupFees: 1, bookingLimits: 1,
            effectiveAt: 1, changedBy: 1, reason: 1, recordedAt: 1, 'changeAudit.eventId': 1
          },
          maxTimeMS: MAX_TIME_MS
        })
        .sort({ recordedAt: -1, _id: -1 })
        .limit(resolveFetchLimit({ filters, limit, batchLimit }))
        .toArray();
      return this.formatDocs(rows);
    },
    async fetchById(recordId) {
      const oid = toOid(recordId);
      if (!oid) return null;
      const doc = await db.collection(AUDIT_SOURCES.sys_setting.collection).findOne(
        { _id: oid },
        {
          projection: {
            key: 1, version: 1, enabled: 1, valueDays: 1, pickupFees: 1, bookingLimits: 1,
            effectiveAt: 1, changedBy: 1, reason: 1, recordedAt: 1, 'changeAudit.eventId': 1
          },
          maxTimeMS: MAX_TIME_MS
        }
      );
      if (!doc) return null;
      const [event] = await this.formatDocs([doc]);
      return event;
    }
  };

  // 2. User administration audits (useradminaudits)
  const userAuditAdapter = {
    key: 'user_audit',
    label: AUDIT_SOURCES.user_audit.label,
    defaultModule: 'ACCOUNTS',
    supports(filters) {
      if (filters.resource) return false;
      if (filters.module && filters.module !== 'ACCOUNTS') return false;
      if (filters.outcome && filters.outcome !== 'SUCCESS') return false;
      if (filters.actorType === 'INTEGRATION') return false;
      if (filters.role && filters.role !== 'UNKNOWN') return false;
      if (filters.category && !matchesCategoryFilter(filters.category, 'CHANGE') && !matchesCategoryFilter(filters.category, 'SECURITY')) {
        return false;
      }
      return true;
    },
    async formatDocs(docs) {
      if (!docs.length) return [];
      const targetUsers = await batchReadByIds(db, 'users', docs.map(d => d.resourceId), { displayName: 1, roles: 1, state: 1 });
      return docs.map(doc => {
        const meta = actionMeta(doc.action, 'ACCOUNTS');
        const occurredAt = isoOrNull(doc.occurredAt);
        const targetUser = targetUsers.get(String(doc.resourceId));
        const changes = [];
        if (doc.action === 'USER_ROLES_CHANGED') {
          changes.push({ field: 'roles', before: doc.previousRoles ?? null, after: doc.roles ?? null });
        } else if (doc.action === 'USER_LOCKED') {
          changes.push({ field: 'accountState', before: 'ACTIVE', after: 'LOCKED' });
        } else if (doc.action === 'USER_UNLOCKED') {
          changes.push({ field: 'accountState', before: 'LOCKED', after: 'ACTIVE' });
        } else if (doc.action === 'USER_CREATED') {
          changes.push({ field: 'roles', before: null, after: doc.roles ?? null });
        }

        return {
          eventId: `user_audit:${doc._id}`,
          dedupKey: null,
          module: 'ACCOUNTS',
          action: doc.action,
          actionLabel: meta.label,
          category: meta.category,
          occurredAt,
          recordedAt: occurredAt,
          effectiveAt: occurredAt,
          scheduledFuture: false,
          actorRequest: {
            rawActorId: doc.actorId ? String(doc.actorId) : null,
            reason: doc.reason ?? '',
            occurredAt
          },
          target: {
            type: 'USER',
            id: String(doc.resourceId),
            displayCode: targetUser ? undefined : `TK-${String(doc.resourceId).slice(-6).toUpperCase()}`,
            displayName: targetUser?.displayName ?? 'Tài khoản không còn khả dụng'
          },
          changes,
          reason: doc.reason ?? null,
          outcome: 'SUCCESS',
          source: {
            type: AUDIT_SOURCES.user_audit.collection,
            sourceKey: 'user_audit',
            recordId: String(doc._id)
          }
        };
      });
    },
    async fetchPage({ filters, cursorBound, limit, batchLimit, searchContext }) {
      const conditions = buildTimeFilter({
        timeField: 'occurredAt',
        fromAt: filters.fromAt,
        toAt: filters.toAt,
        cursorBound,
        sourceKey: 'user_audit'
      });
      if (filters.action) conditions.push({ action: filters.action });
      if (filters.category === 'CHANGE') conditions.push({ action: 'USER_CREATED' });
      else if (filters.category === 'SECURITY' || filters.category === 'ACCESS_SECURITY') {
        conditions.push({ action: { $in: ['USER_LOCKED', 'USER_UNLOCKED', 'USER_ROLES_CHANGED'] } });
      } else if (filters.category === 'ACCESS') {
        return [];
      }
      pushActorTypeConditions({ conditions, actorField: 'actorId', actorType: filters.actorType, hasReasonField: true });
      if (filters.actorId) {
        const oid = toOid(filters.actorId);
        if (!oid) return [];
        conditions.push({ actorId: oid });
      }
      if (filters.search) {
        const or = [];
        if (!searchContext?.isEmailQuery) {
          or.push({ reason: new RegExp(escapeRegex(filters.search), 'i') });
        }
        if (searchContext?.objectIds?.length) {
          or.push({ actorId: { $in: searchContext.objectIds } }, { resourceId: { $in: searchContext.objectIds } });
        }
        if (!or.length) return [];
        conditions.push({ $or: or });
      }
      const rows = await db.collection(AUDIT_SOURCES.user_audit.collection)
        .find(conditions.length ? { $and: conditions } : {}, { maxTimeMS: MAX_TIME_MS })
        .sort({ occurredAt: -1, _id: -1 })
        .limit(resolveFetchLimit({ filters, limit, batchLimit }))
        .toArray();
      return this.formatDocs(rows);
    },
    async fetchById(recordId) {
      const oid = toOid(recordId);
      if (!oid) return null;
      const doc = await db.collection(AUDIT_SOURCES.user_audit.collection).findOne({ _id: oid }, { maxTimeMS: MAX_TIME_MS });
      if (!doc) return null;
      const [event] = await this.formatDocs([doc]);
      return event;
    }
  };

  // 3. Account contact change audits (account_contact_audit_events)
  const contactAuditAdapter = {
    key: 'contact_audit',
    label: AUDIT_SOURCES.contact_audit.label,
    defaultModule: 'ACCOUNTS',
    supports(filters) {
      if (filters.resource) return false;
      if (filters.module && filters.module !== 'ACCOUNTS') return false;
      if (!matchesCategoryFilter(filters.category, 'SECURITY')) return false;
      if (filters.outcome && filters.outcome !== 'SUCCESS') return false;
      if (filters.actorType === 'INTEGRATION') return false;
      if (filters.role && filters.role !== 'UNKNOWN') return false;
      return true;
    },
    async formatDocs(docs) {
      if (!docs.length) return [];
      const userIds = docs.map(d => d.actorRef?.userId).filter(Boolean);
      const users = await batchReadByIds(db, 'users', userIds, { displayName: 1 });
      return docs.map(doc => {
        const meta = actionMeta(doc.type, 'ACCOUNTS');
        const occurredAt = isoOrNull(doc.occurredAt);
        const uid = doc.actorRef?.userId ? String(doc.actorRef.userId) : null;
        const user = uid ? users.get(uid) : null;
        const channel = doc.payload?.channel ?? null;
        return {
          eventId: `contact_audit:${doc._id}`,
          dedupKey: null,
          module: 'ACCOUNTS',
          action: doc.type,
          actionLabel: meta.label,
          category: 'SECURITY',
          occurredAt,
          recordedAt: occurredAt,
          effectiveAt: occurredAt,
          scheduledFuture: false,
          actorRequest: {
            rawActorId: uid,
            reason: '',
            occurredAt
          },
          target: {
            type: 'CONTACT',
            id: String(doc.aggregateId ?? doc._id),
            displayCode: channel === 'EMAIL' ? 'Email liên hệ' : channel === 'PHONE' ? 'Số điện thoại liên hệ' : 'Liên hệ',
            displayName: user?.displayName ?? 'Tài khoản người dùng'
          },
          changes: channel ? [{ field: 'contactChannel', before: doc.type === 'CONTACT_REPLACED' ? channel : null, after: channel }] : [],
          reason: doc.type === 'CONTACT_REPLACED' ? `Thay đổi ${channel === 'EMAIL' ? 'email' : 'số điện thoại'} sau xác minh OTP` : `Liên kết ${channel === 'EMAIL' ? 'email' : 'số điện thoại'}`,
          outcome: 'SUCCESS',
          source: {
            type: AUDIT_SOURCES.contact_audit.collection,
            sourceKey: 'contact_audit',
            recordId: String(doc._id)
          },
          correlationId: doc.correlationId ?? null
        };
      });
    },
    async fetchPage({ filters, cursorBound, limit, batchLimit, searchContext }) {
      const conditions = buildTimeFilter({
        timeField: 'occurredAt',
        fromAt: filters.fromAt,
        toAt: filters.toAt,
        cursorBound,
        sourceKey: 'contact_audit',
        stringId: true
      });
      if (filters.action) conditions.push({ type: filters.action });
      pushActorTypeConditions({ conditions, actorField: 'actorRef.userId', actorType: filters.actorType });
      if (filters.actorId) {
        const oid = toOid(filters.actorId);
        if (!oid) return [];
        conditions.push({ 'actorRef.userId': oid });
      }
      if (filters.search) {
        if (!searchContext?.objectIds?.length) return [];
        conditions.push({ 'actorRef.userId': { $in: searchContext.objectIds } });
      }
      const rows = await db.collection(AUDIT_SOURCES.contact_audit.collection)
        .find(conditions.length ? { $and: conditions } : {}, {
          projection: { type: 1, aggregateId: 1, actorRef: 1, occurredAt: 1, payload: 1, correlationId: 1 },
          maxTimeMS: MAX_TIME_MS
        })
        .sort({ occurredAt: -1, _id: -1 })
        .limit(resolveFetchLimit({ filters, limit, batchLimit }))
        .toArray();
      return this.formatDocs(rows);
    },
    async fetchById(recordId) {
      const doc = await db.collection(AUDIT_SOURCES.contact_audit.collection).findOne(
        { _id: recordId },
        { projection: { type: 1, aggregateId: 1, actorRef: 1, occurredAt: 1, payload: 1, correlationId: 1 }, maxTimeMS: MAX_TIME_MS }
      );
      if (!doc) return null;
      const [event] = await this.formatDocs([doc]);
      return event;
    }
  };

  // 4. Service versions, policy versions, price versions, workflow versions
  function createServiceVersionAdapter({ key, collection, action, targetType, prevProjection, buildChanges, isWorkflow = false }) {
    return {
      key,
      label: AUDIT_SOURCES[key].label,
      defaultModule: 'SERVICES',
      supports(filters) {
        if (filters.resource) return false;
        if (filters.module && filters.module !== 'SERVICES') return false;
        if (!matchesCategoryFilter(filters.category, 'CHANGE')) return false;
        if (filters.outcome && filters.outcome !== 'SUCCESS') return false;
        if (filters.actorType === 'INTEGRATION') return false;
        if (filters.role && filters.role !== 'UNKNOWN') return false;
        return true;
      },
      async formatDocs(docs) {
        if (!docs.length) return [];
        const versionField = isWorkflow ? 'revision' : 'version';
        const serviceIds = docs.map(d => d.serviceId).filter(Boolean);
        const prevQueries = docs
          .filter(d => Number.isSafeInteger(d[versionField]) && d[versionField] > 1 && d.serviceId)
          .map(d => ({ serviceId: d.serviceId, [versionField]: d[versionField] - 1 }));
        const [servicesMap, prevDocs] = await Promise.all([
          batchReadByIds(db, 'services', serviceIds, { name: 1, code: 1 }),
          prevQueries.length
            ? db.collection(collection).find({ $or: prevQueries }, { projection: prevProjection, maxTimeMS: MAX_TIME_MS }).toArray()
            : Promise.resolve([])
        ]);
        const prevMap = new Map(prevDocs.map(item => [`${item.serviceId}:${item[versionField]}`, item]));

        return docs.map(doc => {
          const ver = doc[versionField];
          const prevDoc = ver > 1 ? prevMap.get(`${doc.serviceId}:${ver - 1}`) ?? null : null;
          const resolvedAction = isWorkflow
            ? (doc.action === 'RETIRED' ? 'WORKFLOW_RETIRED' : 'WORKFLOW_PUBLISHED')
            : (action === 'SERVICE_VERSIONED' && ver === 1 ? 'SERVICE_CREATED' : action);
          const meta = actionMeta(resolvedAction, 'SERVICES');
          const svc = servicesMap.get(String(doc.serviceId));
          const occurredAt = isoOrNull(doc.recordedAt ?? doc.effectiveAt);
          const recordedAt = isoOrNull(doc.recordedAt);
          const effectiveAt = isoOrNull(doc.effectiveAt ?? doc.recordedAt);
          const rawActor = isWorkflow ? doc.actorId : doc.changedBy;

          return {
            eventId: `${key}:${doc._id}`,
            dedupKey: doc.changeAudit?.eventId ? `catalog:${doc.changeAudit.eventId}` : null,
            module: 'SERVICES',
            action: resolvedAction,
            actionLabel: meta.label,
            category: 'CHANGE',
            occurredAt,
            recordedAt,
            effectiveAt,
            scheduledFuture: Boolean(effectiveAt && recordedAt && Date.parse(effectiveAt) > Date.parse(recordedAt)),
            actorRequest: {
              rawActorId: rawActor ? String(rawActor) : null,
              reason: doc.reason ?? '',
              occurredAt
            },
            target: {
              type: targetType,
              id: String(doc.serviceId ?? doc._id),
              displayCode: svc?.code ?? `DV-${String(doc.serviceId ?? doc._id).slice(-6).toUpperCase()}`,
              displayName: svc?.name ?? doc.name ?? doc.title ?? 'Dịch vụ',
              version: ver
            },
            changes: buildChanges(doc, prevDoc),
            reason: doc.reason ?? null,
            outcome: 'SUCCESS',
            source: {
              type: collection,
              sourceKey: key,
              recordId: String(doc._id),
              version: ver,
              ...(prevDoc ? { previousVersion: prevDoc[versionField] } : {})
            },
            correlationId: doc.changeAudit?.eventId ? String(doc.changeAudit.eventId) : null
          };
        });
      },
      async fetchPage({ filters, cursorBound, limit, batchLimit, searchContext }) {
        const actorField = isWorkflow ? 'actorId' : 'changedBy';
        const conditions = buildTimeFilter({
          timeField: 'recordedAt',
          fromAt: filters.fromAt,
          toAt: filters.toAt,
          cursorBound,
          sourceKey: key
        });
        if (filters.action) {
          if (isWorkflow) {
            if (filters.action === 'WORKFLOW_PUBLISHED') conditions.push({ action: 'PUBLISHED' });
            else if (filters.action === 'WORKFLOW_RETIRED') conditions.push({ action: 'RETIRED' });
            else return [];
          } else if (action === 'SERVICE_VERSIONED') {
            if (filters.action === 'SERVICE_CREATED') conditions.push({ version: 1 });
            else if (filters.action === 'SERVICE_VERSIONED') conditions.push({ version: { $gt: 1 } });
            else return [];
          } else if (filters.action !== action) {
            return [];
          }
        }
        pushActorTypeConditions({
          conditions,
          actorField,
          actorType: filters.actorType,
          hasReasonField: !isWorkflow
        });
        if (filters.actorId) {
          const oid = toOid(filters.actorId);
          if (!oid) return [];
          conditions.push({ [actorField]: oid });
        }
        if (filters.search) {
          const or = [];
          if (searchContext?.objectIds?.length) or.push({ [actorField]: { $in: searchContext.objectIds } });
          if (!searchContext?.isEmailQuery) {
            const rx = new RegExp(escapeRegex(filters.search), 'i');
            if (!isWorkflow) or.push({ reason: rx });
            const matchedServices = await db.collection('services')
              .find({ $or: [{ name: rx }, { code: rx }] }, { projection: { _id: 1 }, maxTimeMS: 2000 })
              .limit(100)
              .toArray();
            if (matchedServices.length) {
              or.push({ serviceId: { $in: matchedServices.map(s => s._id) } });
            }
          }
          if (!or.length) return [];
          conditions.push({ $or: or });
        }
        const rows = await db.collection(collection)
          .find(conditions.length ? { $and: conditions } : {}, { maxTimeMS: MAX_TIME_MS })
          .sort({ recordedAt: -1, _id: -1 })
          .limit(resolveFetchLimit({ filters, limit, batchLimit }))
          .toArray();
        return this.formatDocs(rows);
      },
      async fetchById(recordId) {
        const oid = toOid(recordId);
        if (!oid) return null;
        const doc = await db.collection(collection).findOne({ _id: oid }, { maxTimeMS: MAX_TIME_MS });
        if (!doc) return null;
        const [event] = await this.formatDocs([doc]);
        return event;
      }
    };
  }

  const svcVerAdapter = createServiceVersionAdapter({
    key: 'svc_ver',
    collection: AUDIT_SOURCES.svc_ver.collection,
    action: 'SERVICE_VERSIONED',
    targetType: 'SERVICE',
    prevProjection: { serviceId: 1, version: 1, name: 1, state: 1, species: 1 },
    buildChanges(doc, prev) {
      const changes = [];
      if (!prev || prev.name !== doc.name) changes.push({ field: 'name', before: prev?.name ?? null, after: doc.name });
      if (!prev || prev.state !== doc.state) changes.push({ field: 'serviceState', before: prev?.state ?? null, after: doc.state });
      if (!prev || JSON.stringify(prev.species) !== JSON.stringify(doc.species)) {
        changes.push({ field: 'species', before: prev?.species ?? null, after: doc.species });
      }
      return changes;
    }
  });

  const svcPolicyAdapter = createServiceVersionAdapter({
    key: 'svc_policy',
    collection: AUDIT_SOURCES.svc_policy.collection,
    action: 'POLICY_VERSIONED',
    targetType: 'SERVICE_POLICY',
    prevProjection: { serviceId: 1, version: 1, state: 1, title: 1 },
    buildChanges(doc, prev) {
      const changes = [{ field: 'policyState', before: prev?.state ?? null, after: doc.state }];
      if (doc.title && (!prev || prev.title !== doc.title)) {
        changes.push({ field: 'title', before: prev?.title ?? null, after: doc.title });
      }
      return changes;
    }
  });

  const svcPriceAdapter = createServiceVersionAdapter({
    key: 'svc_price',
    collection: AUDIT_SOURCES.svc_price.collection,
    action: 'SERVICE_PRICE_VERSIONED',
    targetType: 'SERVICE_PRICE',
    prevProjection: { serviceId: 1, version: 1, amountVnd: 1, unitLabel: 1 },
    buildChanges(doc, prev) {
      const changes = [{ field: 'amountVnd', before: prev?.amountVnd ?? null, after: doc.amountVnd }];
      if (!prev || prev.unitLabel !== doc.unitLabel) {
        changes.push({ field: 'unitLabel', before: prev?.unitLabel ?? null, after: doc.unitLabel });
      }
      return changes;
    }
  });

  const svcWorkflowAdapter = createServiceVersionAdapter({
    key: 'svc_wf',
    collection: AUDIT_SOURCES.svc_wf.collection,
    action: 'WORKFLOW_PUBLISHED',
    targetType: 'SERVICE_WORKFLOW',
    prevProjection: { serviceId: 1, revision: 1, action: 1 },
    isWorkflow: true,
    buildChanges(doc, prev) {
      return [{ field: 'workflowRevision', before: prev ? `v${prev.revision} (${prev.action})` : null, after: `v${doc.revision} (${doc.action})` }];
    }
  });

  // 5. Employee scheduling, UC-90 access notes & visit/dispatch changes (employeescheduleevents)
  const schedEventAdapter = {
    key: 'sched_evt',
    label: AUDIT_SOURCES.sched_evt.label,
    defaultModule: 'DISPATCH_CARE',
    supports(filters) {
      if (filters.resource) return false;
      if (filters.module && !['DISPATCH_CARE', 'HR_SITTER'].includes(filters.module)) return false;
      if (filters.outcome && filters.outcome !== 'SUCCESS') return false;
      if (filters.actorType === 'INTEGRATION') return false;
      return true;
    },
    async formatDocs(docs) {
      if (!docs.length) return [];
      const visitsMap = await batchReadByIds(db, 'visits', docs.map(d => d.visitId), {
        bookingId: 1, startAt: 1, endAt: 1, 'snapshots.serviceName': 1, 'snapshots.pets.name': 1
      });
      const bookingIds = [...visitsMap.values()].map(v => v.bookingId).filter(Boolean);
      const bookingsMap = await batchReadByIds(db, 'bookings', bookingIds, {
        bookingCode: 1, code: 1, customerId: 1
      });
      const customerIds = [...bookingsMap.values()].map(b => b.customerId).filter(Boolean);
      const customersMap = await batchReadByIds(db, 'users', customerIds, { displayName: 1 });

      return docs.map(doc => {
        const meta = actionMeta(doc.type, 'DISPATCH_CARE');
        const category = SCHED_CATEGORIES[doc.type] ?? meta.category ?? 'CHANGE';
        const occurredAt = isoOrNull(doc.at);
        const visit = doc.visitId ? visitsMap.get(String(doc.visitId)) ?? null : null;
        const booking = visit?.bookingId ? bookingsMap.get(String(visit.bookingId)) ?? null : null;
        const customer = booking?.customerId ? customersMap.get(String(booking.customerId)) ?? null : null;
        const bookingCode = booking ? displayBookingCode(booking) : null;
        const pets = Array.isArray(visit?.snapshots?.pets)
          ? visit.snapshots.pets.map(p => p?.name).filter(n => typeof n === 'string' && n)
          : [];
        const isSensitiveAccess = doc.type === 'VisitAccessNotesViewed' || doc.type === 'VisitContactViewed';
        const safeDetail = doc.detail && typeof doc.detail === 'object'
          ? {
            ...(Number.isSafeInteger(doc.detail.version) ? { version: doc.detail.version } : {}),
            ...(typeof doc.detail.localDate === 'string' ? { localDate: doc.detail.localDate } : {}),
            ...(Array.isArray(doc.detail.areas) ? { areas: doc.detail.areas } : {})
          }
          : null;

        return {
          eventId: `sched_evt:${doc._id}`,
          dedupKey: null,
          module: meta.module,
          action: doc.type,
          actionLabel: meta.label,
          category,
          occurredAt,
          recordedAt: occurredAt,
          effectiveAt: occurredAt,
          scheduledFuture: false,
          actorRequest: {
            rawActorId: doc.actorId ?? null,
            recordedRole: doc.actorRole ?? null,
            occurredAt
          },
          target: booking
            ? {
              type: 'BOOKING',
              id: String(booking._id),
              visitId: doc.visitId ? String(doc.visitId) : null,
              displayCode: bookingCode,
              displayName: visit?.snapshots?.serviceName ?? 'Buổi chăm sóc',
              customerName: customer?.displayName ?? null,
              petNames: pets,
              visitStartAt: isoOrNull(visit?.startAt),
              visitEndAt: isoOrNull(visit?.endAt)
            }
            : {
              type: doc.visitId ? 'VISIT' : (doc.sitterId ? 'USER' : 'SCHEDULE'),
              id: String(doc.visitId ?? doc.sitterId ?? doc._id),
              visitId: doc.visitId ? String(doc.visitId) : null,
              displayCode: doc.visitId ? `BS-${String(doc.visitId).slice(-6).toUpperCase()}` : null,
              displayName: visit?.snapshots?.serviceName ?? (doc.sitterId ? 'Hồ sơ lịch làm việc' : 'Sự kiện lịch'),
              customerName: customer?.displayName ?? null,
              petNames: pets
            },
          changes: safeDetail && Object.keys(safeDetail).length
            ? Object.entries(safeDetail).map(([field, after]) => ({ field, before: null, after }))
            : [],
          reason: isSensitiveAccess
            ? 'Truy cập thông tin phục vụ buổi chăm sóc theo phân quyền (không lưu nội dung bí mật).'
            : null,
          sensitiveNotice: doc.type === 'VisitAccessNotesViewed'
            ? 'Nội dung ghi chú vào nhà được bảo vệ và không lưu hoặc hiển thị trong nhật ký.'
            : null,
          outcome: 'SUCCESS',
          source: {
            type: AUDIT_SOURCES.sched_evt.collection,
            sourceKey: 'sched_evt',
            recordId: String(doc._id)
          }
        };
      });
    },
    async fetchPage({ filters, cursorBound, limit, batchLimit, searchContext }) {
      const conditions = buildTimeFilter({
        timeField: 'at',
        fromAt: filters.fromAt,
        toAt: filters.toAt,
        cursorBound,
        sourceKey: 'sched_evt'
      });

      const allowedTypes = SCHED_INCLUDED_TYPES.filter(type => {
        const meta = actionMeta(type, 'DISPATCH_CARE');
        const cat = SCHED_CATEGORIES[type] ?? meta.category ?? 'CHANGE';
        if (!matchesCategoryFilter(filters.category, cat)) return false;
        if (filters.module && meta.module !== filters.module) return false;
        if (filters.action && type !== filters.action) return false;
        return true;
      });
      if (!allowedTypes.length) return [];
      conditions.push({ type: { $in: allowedTypes } });

      pushActorTypeConditions({ conditions, actorField: 'actorId', actorType: filters.actorType });
      if (filters.actorId) conditions.push({ actorId: filters.actorId });
      if (filters.role && filters.role !== 'UNKNOWN') {
        conditions.push({ actorRole: filters.role });
      } else if (filters.role === 'UNKNOWN') {
        conditions.push({ $or: [{ actorRole: null }, { actorRole: { $exists: false } }] });
      }

      if (filters.search) {
        const or = [];
        if (searchContext?.userIds?.length) {
          or.push({ actorId: { $in: searchContext.userIds } }, { sitterId: { $in: searchContext.userIds } });
        }
        if (!searchContext?.isEmailQuery) {
          const rx = new RegExp(escapeRegex(filters.search), 'i');
          const stripped = stripBookingCodePrefix(filters.search);
          const bookingOr = [{ bookingCode: rx }, { code: rx }];
          if (OBJECT_ID_PATTERN.test(stripped)) bookingOr.push({ _id: new Types.ObjectId(stripped) });
          if (searchContext?.objectIds?.length) bookingOr.push({ customerId: { $in: searchContext.objectIds } });
          const matchedBookings = await db.collection('bookings')
            .find({ $or: bookingOr }, { projection: { _id: 1 }, maxTimeMS: 2000 })
            .limit(100)
            .toArray();
          const allBookings = await (async () => {
            if (/^#?[a-f0-9]{4,8}$/i.test(filters.search.trim())) {
              const suffix = stripped.toLowerCase();
              const recent = await db.collection('bookings')
                .find({}, { projection: { _id: 1 }, maxTimeMS: 2000 })
                .sort({ _id: -1 })
                .limit(300)
                .toArray();
              return [...matchedBookings, ...recent.filter(b => String(b._id).toLowerCase().endsWith(suffix))];
            }
            return matchedBookings;
          })();
          if (allBookings.length) {
            const visitRows = await db.collection('visits')
              .find({ bookingId: { $in: allBookings.map(b => b._id) } }, { projection: { _id: 1 }, maxTimeMS: 2000 })
              .limit(200)
              .toArray();
            if (visitRows.length) {
              or.push({ visitId: { $in: visitRows.map(v => String(v._id)) } });
            }
          }
          if (OBJECT_ID_PATTERN.test(stripped)) {
            or.push({ visitId: stripped.toLowerCase() });
          }
        }
        if (!or.length) return [];
        conditions.push({ $or: or });
      }

      const rows = await db.collection(AUDIT_SOURCES.sched_evt.collection)
        .find({ $and: conditions }, {
          projection: { type: 1, actorId: 1, actorRole: 1, sitterId: 1, visitId: 1, at: 1, 'detail.version': 1, 'detail.localDate': 1, 'detail.areas': 1 },
          maxTimeMS: MAX_TIME_MS
        })
        .sort({ at: -1, _id: -1 })
        .limit(resolveFetchLimit({ filters, limit, batchLimit }))
        .toArray();
      return this.formatDocs(rows);
    },
    async fetchById(recordId) {
      const oid = toOid(recordId);
      if (!oid) return null;
      const doc = await db.collection(AUDIT_SOURCES.sched_evt.collection).findOne(
        { _id: oid },
        {
          projection: { type: 1, actorId: 1, actorRole: 1, sitterId: 1, visitId: 1, at: 1, 'detail.version': 1, 'detail.localDate': 1, 'detail.areas': 1 },
          maxTimeMS: MAX_TIME_MS
        }
      );
      if (!doc || !SCHED_INCLUDED_TYPES.includes(doc.type)) return null;
      const [event] = await this.formatDocs([doc]);
      return event;
    }
  };

  // 6. Stock adjustments (stockadjustments)
  const stockAdjAdapter = {
    key: 'stock_adj',
    label: AUDIT_SOURCES.stock_adj.label,
    defaultModule: 'INVENTORY',
    supports(filters) {
      if (filters.resource) return false;
      if (filters.module && filters.module !== 'INVENTORY') return false;
      if (!matchesCategoryFilter(filters.category, 'CHANGE')) return false;
      if (filters.outcome && filters.outcome !== 'SUCCESS') return false;
      if (filters.actorType === 'INTEGRATION') return false;
      if (filters.role && filters.role !== 'UNKNOWN') return false;
      return true;
    },
    async formatDocs(docs) {
      return docs.map(doc => {
        const action = doc.type === 'INCREASE' ? 'STOCK_ADJUSTMENT_INCREASED' : 'STOCK_ADJUSTMENT_DECREASED';
        const meta = actionMeta(action, 'INVENTORY');
        const occurredAt = isoOrNull(doc.createdAt);
        const hasBeforeAfter = Number.isSafeInteger(doc.stockOnHandBefore) && Number.isSafeInteger(doc.stockOnHandAfter);
        return {
          eventId: `stock_adj:${doc._id}`,
          dedupKey: null,
          module: 'INVENTORY',
          action,
          actionLabel: meta.label,
          category: 'CHANGE',
          occurredAt,
          recordedAt: occurredAt,
          effectiveAt: occurredAt,
          scheduledFuture: false,
          actorRequest: {
            rawActorId: doc.recorderId ? String(doc.recorderId) : null,
            fallbackName: doc.recorderName ?? null,
            occurredAt
          },
          target: {
            type: 'PRODUCT',
            id: String(doc.productId),
            displayCode: doc.productCode,
            displayName: doc.productName,
            voucherCode: doc.code
          },
          changes: [
            ...(hasBeforeAfter
              ? [{ field: 'stockOnHand', before: doc.stockOnHandBefore, after: doc.stockOnHandAfter }]
              : [{ field: 'stockDelta', before: null, after: doc.type === 'INCREASE' ? doc.quantity : -doc.quantity }])
          ],
          reason: [doc.reason, doc.note].filter(Boolean).join(' · ') || null,
          outcome: 'SUCCESS',
          source: {
            type: AUDIT_SOURCES.stock_adj.collection,
            sourceKey: 'stock_adj',
            recordId: String(doc._id)
          }
        };
      });
    },
    async fetchPage({ filters, cursorBound, limit, batchLimit, searchContext }) {
      const conditions = buildTimeFilter({
        timeField: 'createdAt',
        fromAt: filters.fromAt,
        toAt: filters.toAt,
        cursorBound,
        sourceKey: 'stock_adj'
      });
      if (filters.action) {
        if (filters.action === 'STOCK_ADJUSTMENT_INCREASED') conditions.push({ type: 'INCREASE' });
        else if (filters.action === 'STOCK_ADJUSTMENT_DECREASED') conditions.push({ type: 'DECREASE' });
        else return [];
      }
      pushActorTypeConditions({ conditions, actorField: 'recorderId', actorType: filters.actorType });
      if (filters.actorId) {
        const oid = toOid(filters.actorId);
        if (!oid) return [];
        conditions.push({ recorderId: oid });
      }
      if (filters.search) {
        const or = [];
        if (searchContext?.objectIds?.length) or.push({ recorderId: { $in: searchContext.objectIds } });
        if (!searchContext?.isEmailQuery) {
          const rx = new RegExp(escapeRegex(filters.search), 'i');
          or.push({ code: rx }, { productCode: rx }, { productName: rx }, { referenceCode: rx }, { recorderName: rx });
        }
        if (!or.length) return [];
        conditions.push({ $or: or });
      }
      const rows = await db.collection(AUDIT_SOURCES.stock_adj.collection)
        .find(conditions.length ? { $and: conditions } : {}, {
          projection: {
            code: 1, productId: 1, productCode: 1, productName: 1, type: 1, quantity: 1, reason: 1,
            stockOnHandBefore: 1, stockOnHandAfter: 1, quantityHeldSnapshot: 1, note: 1, referenceCode: 1,
            recorderId: 1, recorderName: 1, createdAt: 1
          },
          maxTimeMS: MAX_TIME_MS
        })
        .sort({ createdAt: -1, _id: -1 })
        .limit(resolveFetchLimit({ filters, limit, batchLimit }))
        .toArray();
      return this.formatDocs(rows);
    },
    async fetchById(recordId) {
      const oid = toOid(recordId);
      if (!oid) return null;
      const doc = await db.collection(AUDIT_SOURCES.stock_adj.collection).findOne({ _id: oid }, { maxTimeMS: MAX_TIME_MS });
      if (!doc) return null;
      const [event] = await this.formatDocs([doc]);
      return event;
    }
  };

  // 7. Goods receipts (goodsreceipts)
  const goodsRcptAdapter = {
    key: 'goods_rcpt',
    label: AUDIT_SOURCES.goods_rcpt.label,
    defaultModule: 'INVENTORY',
    supports(filters) {
      if (filters.resource) return false;
      if (filters.module && filters.module !== 'INVENTORY') return false;
      if (!matchesCategoryFilter(filters.category, 'CHANGE')) return false;
      if (filters.outcome && filters.outcome !== 'SUCCESS') return false;
      if (filters.actorType === 'INTEGRATION') return false;
      if (filters.role && filters.role !== 'UNKNOWN') return false;
      return true;
    },
    async formatDocs(docs) {
      return docs.map(doc => {
        const meta = actionMeta('GOODS_RECEIPT_RECORDED', 'INVENTORY');
        const occurredAt = isoOrNull(doc.createdAt);
        return {
          eventId: `goods_rcpt:${doc._id}`,
          dedupKey: null,
          module: 'INVENTORY',
          action: 'GOODS_RECEIPT_RECORDED',
          actionLabel: meta.label,
          category: 'CHANGE',
          occurredAt,
          recordedAt: occurredAt,
          effectiveAt: occurredAt,
          scheduledFuture: false,
          actorRequest: {
            rawActorId: doc.recorderId ? String(doc.recorderId) : null,
            fallbackName: doc.recorderName ?? null,
            occurredAt
          },
          target: {
            type: 'GOODS_RECEIPT',
            id: String(doc._id),
            displayCode: doc.code,
            displayName: doc.supplierName
          },
          changes: [{
            field: 'quantityAccepted',
            before: null,
            after: doc.totalAccepted
          }],
          reason: `Nhận ${doc.totalReceived} · Nhập kho ${doc.totalAccepted} · Từ chối ${doc.totalRejected}`,
          outcome: 'SUCCESS',
          source: {
            type: AUDIT_SOURCES.goods_rcpt.collection,
            sourceKey: 'goods_rcpt',
            recordId: String(doc._id)
          }
        };
      });
    },
    async fetchPage({ filters, cursorBound, limit, batchLimit, searchContext }) {
      const conditions = buildTimeFilter({
        timeField: 'createdAt',
        fromAt: filters.fromAt,
        toAt: filters.toAt,
        cursorBound,
        sourceKey: 'goods_rcpt'
      });
      if (filters.action && filters.action !== 'GOODS_RECEIPT_RECORDED') return [];
      pushActorTypeConditions({ conditions, actorField: 'recorderId', actorType: filters.actorType });
      if (filters.actorId) {
        const oid = toOid(filters.actorId);
        if (!oid) return [];
        conditions.push({ recorderId: oid });
      }
      if (filters.search) {
        const or = [];
        if (searchContext?.objectIds?.length) or.push({ recorderId: { $in: searchContext.objectIds } });
        if (!searchContext?.isEmailQuery) {
          const rx = new RegExp(escapeRegex(filters.search), 'i');
          or.push({ code: rx }, { supplierName: rx }, { recorderName: rx }, { 'lines.productCode': rx }, { 'lines.productName': rx });
        }
        if (!or.length) return [];
        conditions.push({ $or: or });
      }
      const rows = await db.collection(AUDIT_SOURCES.goods_rcpt.collection)
        .find(conditions.length ? { $and: conditions } : {}, {
          projection: {
            code: 1, supplierName: 1, receivedOn: 1, recorderId: 1, recorderName: 1,
            totalReceived: 1, totalAccepted: 1, totalRejected: 1, createdAt: 1
          },
          maxTimeMS: MAX_TIME_MS
        })
        .sort({ createdAt: -1, _id: -1 })
        .limit(resolveFetchLimit({ filters, limit, batchLimit }))
        .toArray();
      return this.formatDocs(rows);
    },
    async fetchById(recordId) {
      const oid = toOid(recordId);
      if (!oid) return null;
      const doc = await db.collection(AUDIT_SOURCES.goods_rcpt.collection).findOne(
        { _id: oid },
        {
          projection: {
            code: 1, supplierName: 1, receivedOn: 1, recorderId: 1, recorderName: 1,
            totalReceived: 1, totalAccepted: 1, totalRejected: 1, createdAt: 1
          },
          maxTimeMS: MAX_TIME_MS
        }
      );
      if (!doc) return null;
      const [event] = await this.formatDocs([doc]);
      return event;
    }
  };

  // 8. Sitter application & status audits (sitterapplicationaudits)
  const sitterAppAdapter = {
    key: 'sitter_app',
    label: AUDIT_SOURCES.sitter_app.label,
    defaultModule: 'HR_SITTER',
    supports(filters) {
      if (filters.resource) return false;
      if (filters.module && filters.module !== 'HR_SITTER') return false;
      if (filters.outcome && filters.outcome !== 'SUCCESS') return false;
      if (filters.actorType === 'INTEGRATION') return false;
      return true;
    },
    async formatDocs(docs) {
      if (!docs.length) return [];
      const appMap = await batchReadByIds(db, 'sitterapplications', docs.map(d => d.resourceId), { displayName: 1, state: 1 });
      return docs.map(doc => {
        const meta = actionMeta(doc.action, 'HR_SITTER');
        const occurredAt = isoOrNull(doc.occurredAt);
        const appDoc = appMap.get(String(doc.resourceId));
        const recordedRole = Array.isArray(doc.actorRoles) && doc.actorRoles.length ? doc.actorRoles[0] : null;
        return {
          eventId: `sitter_app:${doc._id}`,
          dedupKey: null,
          module: 'HR_SITTER',
          action: doc.action,
          actionLabel: meta.label,
          category: meta.category,
          occurredAt,
          recordedAt: occurredAt,
          effectiveAt: occurredAt,
          scheduledFuture: false,
          actorRequest: {
            rawActorId: doc.actorId ? String(doc.actorId) : null,
            recordedRole,
            occurredAt
          },
          target: {
            type: 'SITTER_APPLICATION',
            id: String(doc.resourceId),
            displayCode: `HS-${String(doc.resourceId).slice(-6).toUpperCase()}`,
            displayName: appDoc?.displayName ?? 'Hồ sơ ứng viên Pet Sitter'
          },
          changes: doc.state
            ? [{ field: 'applicationState', before: null, after: doc.decision ? `${doc.state} (${doc.decision})` : doc.state }]
            : [],
          reason: null,
          outcome: 'SUCCESS',
          source: {
            type: AUDIT_SOURCES.sitter_app.collection,
            sourceKey: 'sitter_app',
            recordId: String(doc._id)
          },
          correlationId: doc.correlationId ?? null
        };
      });
    },
    async fetchPage({ filters, cursorBound, limit, batchLimit, searchContext }) {
      const conditions = buildTimeFilter({
        timeField: 'occurredAt',
        fromAt: filters.fromAt,
        toAt: filters.toAt,
        cursorBound,
        sourceKey: 'sitter_app'
      });
      if (filters.action) conditions.push({ action: filters.action });
      if (filters.category) {
        const matchingActions = Object.entries(AUDIT_ACTION_CATALOG)
          .filter(([, meta]) => meta.module === 'HR_SITTER' && matchesCategoryFilter(filters.category, meta.category))
          .map(([act]) => act);
        conditions.push({ action: { $in: matchingActions } });
      }
      pushActorTypeConditions({ conditions, actorField: 'actorId', actorType: filters.actorType });
      if (filters.actorId) {
        const oid = toOid(filters.actorId);
        if (!oid) return [];
        conditions.push({ actorId: oid });
      }
      if (filters.role && filters.role !== 'UNKNOWN') conditions.push({ actorRoles: filters.role });
      else if (filters.role === 'UNKNOWN') conditions.push({ actorRoles: { $size: 0 } });

      if (filters.search) {
        const or = [];
        if (searchContext?.objectIds?.length) or.push({ actorId: { $in: searchContext.objectIds } });
        if (!searchContext?.isEmailQuery) {
          const rx = new RegExp(escapeRegex(filters.search), 'i');
          const matchedApps = await db.collection('sitterapplications')
            .find({ displayName: rx }, { projection: { _id: 1 }, maxTimeMS: 2000 })
            .limit(100)
            .toArray();
          if (matchedApps.length) or.push({ resourceId: { $in: matchedApps.map(a => a._id) } });
        }
        if (!or.length) return [];
        conditions.push({ $or: or });
      }
      const rows = await db.collection(AUDIT_SOURCES.sitter_app.collection)
        .find(conditions.length ? { $and: conditions } : {}, {
          projection: { actorId: 1, actorRoles: 1, action: 1, resourceId: 1, occurredAt: 1, state: 1, decision: 1, correlationId: 1 },
          maxTimeMS: MAX_TIME_MS
        })
        .sort({ occurredAt: -1, _id: -1 })
        .limit(resolveFetchLimit({ filters, limit, batchLimit }))
        .toArray();
      return this.formatDocs(rows);
    },
    async fetchById(recordId) {
      const oid = toOid(recordId);
      if (!oid) return null;
      const doc = await db.collection(AUDIT_SOURCES.sitter_app.collection).findOne(
        { _id: oid },
        { projection: { actorId: 1, actorRoles: 1, action: 1, resourceId: 1, occurredAt: 1, state: 1, decision: 1, correlationId: 1 }, maxTimeMS: MAX_TIME_MS }
      );
      if (!doc) return null;
      const [event] = await this.formatDocs([doc]);
      return event;
    }
  };

  // 9. Finance & booking source events (financesourceevents)
  const FIN_INCLUDED_TYPES = Object.freeze([
    'BookingCreated',
    'CarePlanFinalized',
    'PaymentVerified',
    'PaymentAttemptFailed',
    'PaymentReconciliationRequired',
    'BookingPaymentExpired',
    'INCIDENT_REFUND_DECIDED',
    'CASH_PAYMENT_RECORDED',
    'SURCHARGE_CONFIRMED',
    'BILLING_DOCUMENT_PRINTED'
  ]);

  const FIN_INTEGRATION_TYPES = Object.freeze([
    'PaymentVerified',
    'PaymentAttemptFailed',
    'PaymentReconciliationRequired'
  ]);

  function matchingFinTypes(filters) {
    return FIN_INCLUDED_TYPES.filter(type => {
      const meta = actionMeta(type, 'FINANCE');
      if (filters.module && meta.module !== filters.module) return false;
      if (filters.outcome && (meta.defaultOutcome ?? 'SUCCESS') !== filters.outcome) return false;
      if (filters.action && type !== filters.action) return false;
      if (filters.actorType === 'INTEGRATION' && !FIN_INTEGRATION_TYPES.includes(type)) return false;
      return true;
    });
  }

  const finEventAdapter = {
    key: 'fin_evt',
    label: AUDIT_SOURCES.fin_evt.label,
    defaultModule: 'FINANCE',
    supports(filters) {
      if (filters.resource) return false;
      if (filters.module && !['FINANCE', 'DISPATCH_CARE'].includes(filters.module)) return false;
      if (filters.category && !matchesCategoryFilter(filters.category, 'CHANGE')) return false;
      if (filters.role && filters.role !== 'UNKNOWN') return false;
      if ((filters.module || filters.outcome || filters.actorType === 'INTEGRATION') && matchingFinTypes(filters).length === 0) {
        return false;
      }
      return true;
    },
    async formatDocs(docs) {
      if (!docs.length) return [];
      const bookingsMap = await batchReadByIds(db, 'bookings', docs.map(d => d.bookingId), { bookingCode: 1, code: 1 });
      const refundsMap = await batchReadByIds(db, 'refunds', docs.map(d => d.resourceId), { amountVnd: 1, status: 1, state: 1, reason: 1, bookingId: 1 });
      return docs.map(doc => {
        const meta = actionMeta(doc.type, 'FINANCE');
        const occurredAt = isoOrNull(doc.at);
        const booking = doc.bookingId ? bookingsMap.get(String(doc.bookingId)) ?? null : null;
        const refund = doc.resourceId ? refundsMap.get(String(doc.resourceId)) ?? null : null;
        const actorKind = !doc.actorId
          ? (doc.type === 'PaymentVerified' || doc.type === 'PaymentAttemptFailed' || doc.type === 'PaymentReconciliationRequired'
            ? 'INTEGRATION'
            : 'SYSTEM')
          : undefined;

        return {
          eventId: `fin_evt:${doc._id}`,
          dedupKey: null,
          module: meta.module,
          action: doc.type,
          actionLabel: meta.label,
          category: 'CHANGE',
          occurredAt,
          recordedAt: occurredAt,
          effectiveAt: occurredAt,
          scheduledFuture: false,
          actorRequest: {
            rawActorId: doc.actorId ?? null,
            actorKind,
            occurredAt
          },
          target: booking
            ? {
              type: 'BOOKING',
              id: String(booking._id),
              displayCode: displayBookingCode(booking),
              displayName: refund ? `Hoàn tiền ${refund.amountVnd?.toLocaleString('vi-VN') ?? ''} VND` : 'Đơn chăm sóc'
            }
            : {
              type: refund ? 'REFUND' : 'FINANCE_RECORD',
              id: String(doc.resourceId ?? doc.bookingId ?? doc._id),
              displayCode: refund ? `HT-${String(refund._id).slice(-6).toUpperCase()}` : null,
              displayName: refund ? `Hoàn tiền ${refund.amountVnd?.toLocaleString('vi-VN') ?? ''} VND` : 'Giao dịch tài chính'
            },
          changes: refund ? [{ field: 'refundStatus', before: null, after: refund.status ?? refund.state ?? null }] : [],
          reason: refund?.reason ?? null,
          outcome: meta.defaultOutcome ?? 'SUCCESS',
          source: {
            type: AUDIT_SOURCES.fin_evt.collection,
            sourceKey: 'fin_evt',
            recordId: String(doc._id)
          }
        };
      });
    },
    async fetchPage({ filters, cursorBound, limit, batchLimit, searchContext }) {
      const conditions = buildTimeFilter({
        timeField: 'at',
        fromAt: filters.fromAt,
        toAt: filters.toAt,
        cursorBound,
        sourceKey: 'fin_evt',
        stringId: true
      });
      if (filters.module || filters.outcome || filters.actorType === 'INTEGRATION') {
        const allowedTypes = matchingFinTypes(filters);
        if (!allowedTypes.length) return [];
        conditions.push({ type: { $in: allowedTypes } });
      } else if (filters.action) {
        conditions.push({ type: filters.action });
      }
      if (filters.actorType === 'INTEGRATION') {
        conditions.push({ $or: [{ actorId: null }, { actorId: { $exists: false } }, { actorId: '' }] });
      } else if (filters.actorType === 'SYSTEM') {
        conditions.push({
          $or: [
            {
              $and: [
                { type: { $nin: FIN_INTEGRATION_TYPES } },
                { $or: [{ actorId: null }, { actorId: { $exists: false } }, { actorId: '' }] }
              ]
            },
            { actorId: AUDIT_SYSTEM_NONEMPTY_STRING_REGEX }
          ]
        });
      } else {
        pushActorTypeConditions({ conditions, actorField: 'actorId', actorType: filters.actorType });
      }
      if (filters.actorId) conditions.push({ actorId: filters.actorId });
      if (filters.search) {
        const or = [];
        if (searchContext?.userIds?.length) or.push({ actorId: { $in: searchContext.userIds } });
        if (!searchContext?.isEmailQuery) {
          const rx = new RegExp(escapeRegex(filters.search), 'i');
          const stripped = stripBookingCodePrefix(filters.search);
          const bookings = await db.collection('bookings')
            .find({ $or: [{ bookingCode: rx }, { code: rx }, ...(OBJECT_ID_PATTERN.test(stripped) ? [{ _id: new Types.ObjectId(stripped) }] : [])] },
              { projection: { _id: 1 }, maxTimeMS: 2000 })
            .limit(100)
            .toArray();
          if (bookings.length) or.push({ bookingId: { $in: bookings.map(b => String(b._id)) } });
          if (OBJECT_ID_PATTERN.test(stripped)) {
            or.push({ bookingId: stripped.toLowerCase() }, { resourceId: stripped.toLowerCase() });
          }
        }
        if (!or.length) return [];
        conditions.push({ $or: or });
      }
      const rows = await db.collection(AUDIT_SOURCES.fin_evt.collection)
        .find(conditions.length ? { $and: conditions } : {}, { maxTimeMS: MAX_TIME_MS })
        .sort({ at: -1, _id: -1 })
        .limit(resolveFetchLimit({ filters, limit, batchLimit }))
        .toArray();
      return this.formatDocs(rows);
    },
    async fetchById(recordId) {
      const doc = await db.collection(AUDIT_SOURCES.fin_evt.collection).findOne({ _id: recordId }, { maxTimeMS: MAX_TIME_MS });
      if (!doc) return null;
      const [event] = await this.formatDocs([doc]);
      return event;
    }
  };

  // 10. Payroll & contract events (payrollevents)
  const payrollEventAdapter = {
    key: 'payroll_evt',
    label: AUDIT_SOURCES.payroll_evt.label,
    defaultModule: 'PAYROLL',
    supports(filters) {
      if (filters.resource) return false;
      if (filters.module && filters.module !== 'PAYROLL') return false;
      if (filters.outcome && filters.outcome !== 'SUCCESS') return false;
      if (filters.actorType === 'INTEGRATION') return false;
      if (filters.role && filters.role !== 'UNKNOWN') return false;
      return true;
    },
    async formatDocs(docs) {
      if (!docs.length) return [];
      const employeesMap = await batchReadByIds(db, 'users', docs.map(d => d.employeeId), { displayName: 1 });
      return docs.map(doc => {
        const meta = actionMeta(doc.type, 'PAYROLL');
        const occurredAt = isoOrNull(doc.at);
        const emp = doc.employeeId ? employeesMap.get(String(doc.employeeId)) ?? null : null;
        return {
          eventId: `payroll_evt:${doc._id}`,
          dedupKey: null,
          module: 'PAYROLL',
          action: doc.type,
          actionLabel: meta.label,
          category: meta.category,
          occurredAt,
          recordedAt: occurredAt,
          effectiveAt: occurredAt,
          scheduledFuture: false,
          actorRequest: {
            rawActorId: doc.actorId ? String(doc.actorId) : null,
            occurredAt
          },
          target: {
            type: 'PAYROLL',
            id: String(doc.resourceId ?? doc.employeeId ?? doc._id),
            displayCode: emp ? undefined : `NL-${String(doc.resourceId ?? doc._id).slice(-6).toUpperCase()}`,
            displayName: emp?.displayName ? `Nhân sự: ${emp.displayName}` : 'Hồ sơ lương / hợp đồng'
          },
          changes: [],
          reason: doc.reason ?? null,
          outcome: 'SUCCESS',
          source: {
            type: AUDIT_SOURCES.payroll_evt.collection,
            sourceKey: 'payroll_evt',
            recordId: String(doc._id)
          }
        };
      });
    },
    async fetchPage({ filters, cursorBound, limit, batchLimit, searchContext }) {
      const conditions = buildTimeFilter({
        timeField: 'at',
        fromAt: filters.fromAt,
        toAt: filters.toAt,
        cursorBound,
        sourceKey: 'payroll_evt'
      });
      if (filters.action) conditions.push({ type: filters.action });
      if (filters.category === 'ACCESS') conditions.push({ type: 'CONTRACT_READ' });
      else if (filters.category === 'SECURITY') return [];
      else if (filters.category === 'CHANGE') conditions.push({ type: { $ne: 'CONTRACT_READ' } });

      pushActorTypeConditions({ conditions, actorField: 'actorId', actorType: filters.actorType, hasReasonField: true });
      if (filters.actorId) {
        const oid = toOid(filters.actorId);
        if (!oid) return [];
        conditions.push({ actorId: oid });
      }
      if (filters.search) {
        const or = [];
        if (searchContext?.objectIds?.length) {
          or.push({ actorId: { $in: searchContext.objectIds } }, { employeeId: { $in: searchContext.objectIds } });
        }
        if (!searchContext?.isEmailQuery) {
          or.push({ reason: new RegExp(escapeRegex(filters.search), 'i') });
        }
        if (!or.length) return [];
        conditions.push({ $or: or });
      }
      const rows = await db.collection(AUDIT_SOURCES.payroll_evt.collection)
        .find(conditions.length ? { $and: conditions } : {}, { maxTimeMS: MAX_TIME_MS })
        .sort({ at: -1, _id: -1 })
        .limit(resolveFetchLimit({ filters, limit, batchLimit }))
        .toArray();
      return this.formatDocs(rows);
    },
    async fetchById(recordId) {
      const oid = toOid(recordId);
      if (!oid) return null;
      const doc = await db.collection(AUDIT_SOURCES.payroll_evt.collection).findOne({ _id: oid }, { maxTimeMS: MAX_TIME_MS });
      if (!doc) return null;
      const [event] = await this.formatDocs([doc]);
      return event;
    }
  };

  // 11. Legacy partner settlement events (settlementevents - read-only when profile === 'LEGACY_PARTNER')
  const settleEventAdapter = {
    key: 'settle_evt',
    label: AUDIT_SOURCES.settle_evt.label,
    defaultModule: 'FINANCE',
    supports(filters) {
      if (compensationProfile !== 'LEGACY_PARTNER') return false;
      if (filters.resource) return false;
      if (filters.module && filters.module !== 'FINANCE') return false;
      if (filters.outcome && filters.outcome !== 'SUCCESS') return false;
      if (filters.actorType === 'INTEGRATION') return false;
      if (filters.role && filters.role !== 'UNKNOWN') return false;
      if (!matchesCategoryFilter(filters.category, 'CHANGE')) return false;
      return true;
    },
    async formatDocs(docs) {
      return docs.map(doc => {
        const meta = actionMeta(doc.type, 'FINANCE');
        const occurredAt = isoOrNull(doc.occurredAt);
        return {
          eventId: `settle_evt:${doc._id}`,
          dedupKey: null,
          module: 'FINANCE',
          action: doc.type,
          actionLabel: meta.label,
          category: 'CHANGE',
          occurredAt,
          recordedAt: occurredAt,
          effectiveAt: occurredAt,
          scheduledFuture: false,
          actorRequest: {
            rawActorId: doc.actorId ?? null,
            occurredAt
          },
          target: {
            type: 'SETTLEMENT_REQUEST',
            id: String(doc.requestId ?? doc._id),
            displayCode: doc.requestId,
            displayName: Number.isSafeInteger(doc.amountVnd)
              ? `Đối soát ${doc.amountVnd.toLocaleString('vi-VN')} VND`
              : 'Yêu cầu đối soát'
          },
          changes: doc.toBucket
            ? [{ field: 'bucket', before: doc.fromBucket ?? null, after: doc.toBucket }]
            : [],
          reason: doc.reason ?? null,
          outcome: 'SUCCESS',
          source: {
            type: AUDIT_SOURCES.settle_evt.collection,
            sourceKey: 'settle_evt',
            recordId: String(doc._id)
          },
          correlationId: doc.operationId ?? null
        };
      });
    },
    async fetchPage({ filters, cursorBound, limit, batchLimit, searchContext }) {
      const conditions = buildTimeFilter({
        timeField: 'occurredAt',
        fromAt: filters.fromAt,
        toAt: filters.toAt,
        cursorBound,
        sourceKey: 'settle_evt'
      });
      if (filters.action) conditions.push({ type: filters.action });
      pushActorTypeConditions({ conditions, actorField: 'actorId', actorType: filters.actorType });
      if (filters.actorId) conditions.push({ actorId: filters.actorId });
      if (filters.search) {
        const or = [];
        if (searchContext?.userIds?.length) or.push({ actorId: { $in: searchContext.userIds } });
        if (!searchContext?.isEmailQuery) {
          const rx = new RegExp(escapeRegex(filters.search), 'i');
          or.push({ requestId: rx }, { reason: rx });
        }
        if (!or.length) return [];
        conditions.push({ $or: or });
      }
      const rows = await db.collection(AUDIT_SOURCES.settle_evt.collection)
        .find(conditions.length ? { $and: conditions } : {}, { maxTimeMS: MAX_TIME_MS })
        .sort({ occurredAt: -1, _id: -1 })
        .limit(resolveFetchLimit({ filters, limit, batchLimit }))
        .toArray();
      return this.formatDocs(rows);
    },
    async fetchById(recordId) {
      const oid = toOid(recordId);
      if (!oid) return null;
      const doc = await db.collection(AUDIT_SOURCES.settle_evt.collection).findOne({ _id: oid }, { maxTimeMS: MAX_TIME_MS });
      if (!doc) return null;
      const [event] = await this.formatDocs([doc]);
      return event;
    }
  };

  return Object.freeze([
    sysSettingAdapter,
    userAuditAdapter,
    contactAuditAdapter,
    svcVerAdapter,
    svcPolicyAdapter,
    svcPriceAdapter,
    svcWorkflowAdapter,
    schedEventAdapter,
    stockAdjAdapter,
    goodsRcptAdapter,
    sitterAppAdapter,
    finEventAdapter,
    payrollEventAdapter,
    settleEventAdapter
  ]);
}
