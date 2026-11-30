const LATE_AFTER_MS = 15 * 60_000;

export function isAssignedVisitLate(visit, now) {
  return visit.state === 'ASSIGNED' && Boolean(visit.sitterId) && !visit.checkInAt
    && visit.startAt instanceof Date && +now >= +visit.startAt + LATE_AFTER_MS;
}
