import { workflowProjection } from './workflow-snapshot.service.js';

export function visitReportCheckoutAt(value, asOf) {
  if (typeof value === 'string') {
    const isoDate = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(value)?.[1];
    if (!isoDate) return null;
    const calendarDay = new Date(isoDate);
    if (!Number.isFinite(+calendarDay) || calendarDay.toISOString().slice(0, 10) !== isoDate) return null;
    value = new Date(value);
  }
  return value instanceof Date && Number.isFinite(+value) && value <= asOf ? value : null;
}

export function isVisitReportReady(visit, checkOutAt) {
  return visit.state === 'COMPLETED' && Boolean(checkOutAt)
    && (Boolean(visit.snapshots?.workflow) || Array.isArray(visit.checklist));
}

export function projectVisitCareReport(visit, { asOf, sitterName = null, customerView = true, includeCustomerNote = customerView } = {}) {
  const checkOutAt = visitReportCheckoutAt(visit.checkOutAt, asOf);
  const reportReady = isVisitReportReady(visit, checkOutAt);
  return {
    id: String(visit._id),
    ...(visit.snapshots?.workflow ? { workflow: workflowProjection(visit, { customer: customerView }) } : {}),
    ...(visit.snapshots?.serviceName ? { serviceName: visit.snapshots.serviceName } : {}),
    ...(Array.isArray(visit.snapshots?.pets) && visit.snapshots.pets.length ? {
      pets: visit.snapshots.pets.slice(0, 10)
        .filter(pet => pet && typeof pet.name === 'string' && pet.name.trim())
        .map(pet => ({
          ...(pet.id !== undefined && pet.id !== null ? { id: String(pet.id) } : {}),
          name: pet.name.trim()
        }))
    } : {}),
    startAt: visit.startAt ?? null,
    endAt: visit.endAt ?? null,
    checkInAt: visit.checkInAt ?? null,
    checkOutAt,
    reportReady,
    ...(includeCustomerNote && visit.customerNote ? { customerNote: visit.customerNote } : {}),
    checklist: (visit.checklist ?? []).slice(0, 100).map(item => ({
      itemId: item.itemId,
      label: visit.snapshots?.checklistItems?.find(row => row.itemId === item.itemId)?.label ?? item.itemId,
      status: item.status,
      ...(item.reason ? { reason: item.reason } : {})
    })),
    evidence: (visit.evidenceRefs ?? [])
      .filter(item => ['CHECK_IN', 'CHECK_OUT'].includes(item.kind) && /^[a-f0-9]{64}$/.test(item.mediaId))
      .slice(0, 2)
      .map(({ kind, mediaId }) => ({ kind, mediaId })),
    state: visit.state,
    ...(visit.sitterId ? { sitterId: String(visit.sitterId) } : {}),
    sitterName
  };
}
