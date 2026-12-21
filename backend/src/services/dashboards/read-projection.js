import { AppError } from '../../utils/app-error.js';
import { hasRole } from '../../utils/roles.js';
import { visitServiceDisplayName } from '../employee-scheduling/dispatch-visit-presentation.js';

// P41 settlement identifiers are opaque strings (for example UUID earning ids),
// while user ids normally serialize as Mongo ObjectIds. Keep one bounded
// identifier contract at this read boundary instead of assuming every source
// uses a 24 character ObjectId.
export const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
export const fail = (status, code) => { throw new AppError(status, code, code); };
export const text = (value, max = 200) => typeof value === 'string' && value.length <= max;
export function integer(value) {
  if (!Number.isSafeInteger(value) || value < 0) fail(503, 'INVALID_PROJECTION');
  return value;
}
export function authorize(actor, roles) {
  if (!actor || actor.state !== 'ACTIVE' || !ID.test(actor.userId ?? '')
    || !Number.isFinite(actor.expiresAt) || actor.expiresAt <= Date.now()) fail(401, 'UNAUTHENTICATED');
  if (!roles.some(role => hasRole(actor.roles, role))) fail(403, 'FORBIDDEN');
}
export function filters(query = {}, visitGroups = false, numberedPages = false) {
  if (!query || typeof query !== 'object' || Array.isArray(query)
    || Object.keys(query).some(key => !['from', 'to', 'cursor', 'limit', 'search',
      ...(visitGroups ? ['group'] : []), ...(numberedPages ? ['page'] : [])].includes(key))) fail(422, 'VALIDATION_FAILED');
  const result = { limit: 20 };
  if (query.group !== undefined) {
    if (!['upcoming', 'ongoing', 'history', 'next', 'agenda'].includes(query.group)) fail(422, 'VALIDATION_FAILED');
    result.group = query.group;
  }
  if (query.limit !== undefined) {
    if (!/^[1-9][0-9]?$/.test(String(query.limit)) || Number(query.limit) > 50) fail(422, 'VALIDATION_FAILED');
    result.limit = Number(query.limit);
  }
  for (const key of ['from', 'to']) {
    if (query[key] === undefined || query[key] === '') continue;
    const value = query[key];
    if (!text(value, 10) || !/^\d{4}-\d{2}-\d{2}$/.test(value)
      || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) fail(422, 'VALIDATION_FAILED');
    result[key] = value;
  }
  if (result.from && result.to && result.from > result.to) fail(422, 'VALIDATION_FAILED');
  if (query.cursor !== undefined) {
    if (!text(query.cursor, 512) || !/^[A-Za-z0-9_-]+$/.test(query.cursor)) fail(422, 'VALIDATION_FAILED');
    result.cursor = query.cursor;
  }
  if (query.page !== undefined) {
    if (!/^[1-9][0-9]{0,3}$/.test(String(query.page))) fail(422, 'VALIDATION_FAILED');
    result.page = Number(query.page);
    // Cursor snapshots and numbered offset pages are different navigation contracts.
    if (result.cursor || result.group) fail(422, 'VALIDATION_FAILED');
  }
  if (query.search !== undefined) {
    if (!text(query.search, 80) || /[\u0000-\u001f]/.test(query.search)) fail(422, 'VALIDATION_FAILED');
    result.search = query.search.trim(); // Repository must use escaped/literal indexed search.
  }
  return { ...result, timeZone: 'Asia/Ho_Chi_Minh' };
}
export function date(value) {
  if (!text(value, 35) || !/Z$|[+-]\d{2}:\d{2}$/.test(value)
    || !Number.isFinite(Date.parse(value))) fail(503, 'INVALID_PROJECTION');
  return new Date(value).toISOString();
}
export function createProjectionReader({ kind, roles, repository, project, financial = false }) {
  return Object.freeze({ async read({ actor, query, targetId } = {}) {
    authorize(actor, roles);
    const numberedPages = ['customer-dashboard', 'sitter-dashboard', 'staff-dashboard', 'admin-dashboard'].includes(kind);
    const normalized = filters(query, ['customer-dashboard', 'sitter-dashboard'].includes(kind), numberedPages);
    if (targetId !== undefined && !ID.test(targetId)) fail(422, 'VALIDATION_FAILED');
    // Identity and scope are derived from the authenticated session, never query parameters.
    const scope = { kind, userId: actor.userId, targetId: targetId ?? actor.userId };
    if (typeof repository?.readSnapshot !== 'function') return { pending: true, kind };
    const snapshot = await repository.readSnapshot({ scope, query: normalized });
    if (!snapshot || snapshot.ready !== true) return { pending: true, kind };
    if (snapshot.scope?.kind !== kind || snapshot.scope?.userId !== scope.userId
      || snapshot.scope?.targetId !== scope.targetId) fail(503, 'INVALID_PROJECTION');
    if (financial && (!text(snapshot.policyVersion, 128) || !snapshot.policyVersion
      || !Array.isArray(snapshot.decisionIds) || snapshot.decisionIds.length)) return { pending: true, kind };
    if (!Array.isArray(snapshot.items) || snapshot.items.length > normalized.limit
      || !(snapshot.nextCursor === null || (text(snapshot.nextCursor, 512)
        && /^[A-Za-z0-9_-]+$/.test(snapshot.nextCursor)))) fail(503, 'INVALID_PROJECTION');
    if (normalized.page !== undefined && (!Number.isSafeInteger(snapshot.total)
      || snapshot.total < 0)) fail(503, 'INVALID_PROJECTION');
    if (snapshot.items.some(row => !row || typeof row !== 'object' || !ID.test(row.id ?? ''))
      || new Set(snapshot.items.map(row => row.id)).size !== snapshot.items.length) fail(503, 'INVALID_PROJECTION');
    if (!text(snapshot.sourceVersion, 128) || !snapshot.sourceVersion) fail(503, 'INVALID_PROJECTION');
    const data = project(snapshot, scope);
    return { data: { ...data, kind, asOf: date(snapshot.asOf), sourceVersion: snapshot.sourceVersion,
      timeZone: normalized.timeZone, nextCursor: snapshot.nextCursor,
      ...(normalized.page !== undefined ? { page: normalized.page, total: snapshot.total } : {}) } };
  } });
}
export function visitRows(snapshot, scope, ownerField) {
  return snapshot.items.map(row => {
    if (!ID.test(row.id ?? '') || !text(row.state, 64) || !row.state
      || (ownerField && row[ownerField] !== scope.userId)) fail(503, 'INVALID_PROJECTION');
    const serviceDisplayName = ownerField && visitServiceDisplayName(row);
    return { id: row.id, state: row.state, startsAt: date(row.startsAt),
      ...(ownerField && ['HOME', 'FACILITY', 'OUTDOOR'].includes(row.location) ? { location: row.location } : {}),
      ...(serviceDisplayName && { serviceDisplayName }),
      ...(ownerField && row.bookingId && ID.test(row.bookingId) ? { bookingId: row.bookingId } : {}),
      ...(ownerField && row.endsAt ? { endsAt: date(row.endsAt) } : {}),
      ...(ownerField && text(row.serviceName, 250) ? { serviceName: row.serviceName } : {}),
      ...(ownerField && text(row.sitterName, 160) ? { sitterName: row.sitterName } : {}),
      ...(ownerField && Array.isArray(row.petNames) ? { petNames: row.petNames.filter(name => text(name, 100)).slice(0, 30) } : {}),
      ...(ownerField === 'sitterId' && Number.isSafeInteger(row.travelMinutes) && row.travelMinutes >= 0
          ? { travelMinutes: row.travelMinutes } : {}),
        ...(ownerField === 'sitterId' && row.handoverPending === true ? { handoverPending: true } : {}),
      ...(ownerField === 'customerId' && typeof row.late === 'boolean' ? { late: row.late } : {}),
      ...(ownerField && row.overdue === true ? { overdue: true } : {}) };
  });
}
export function metrics(snapshot, names) {
  return names.map(([key, label]) => ({ key, label, value: integer(snapshot.metrics?.[key]) }));
}
export function signedInteger(value) {
  if (!Number.isSafeInteger(value)) fail(503, 'INVALID_PROJECTION');
  return value;
}
export function openOverThreeDaysRows(rows) {
  if (!Array.isArray(rows) || rows.length > 50) fail(503, 'INVALID_PROJECTION');
  const seen = new Set();
  return rows.map(row => {
    if (!row || typeof row !== 'object' || !ID.test(row.id ?? '') || seen.has(row.id)
      || !['INCIDENT', 'COMPLAINT'].includes(row.kind) || !text(row.code, 64) || !row.code
      || (row.customerName !== null && !text(row.customerName, 160))
      || (row.bookingId !== null && !ID.test(row.bookingId))
      || (row.orderId !== null && !ID.test(row.orderId))
      || (row.referenceCode !== null && !text(row.referenceCode, 64))
      || !Number.isSafeInteger(row.openDays) || row.openDays < 3
      || !text(row.state, 32) || !row.state) fail(503, 'INVALID_PROJECTION');
    seen.add(row.id);
    return {
      id: row.id,
      kind: row.kind,
      code: row.code,
      customerName: row.customerName,
      bookingId: row.bookingId,
      orderId: row.orderId,
      referenceCode: row.referenceCode,
      openDays: row.openDays,
      openedAt: date(row.openedAt),
      state: row.state
    };
  });
}
