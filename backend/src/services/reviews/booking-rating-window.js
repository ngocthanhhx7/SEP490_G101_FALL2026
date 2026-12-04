export const RATING_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

// GBR-48: a booking ends when its last visit is finished (completedAt) or, after
// a cancelled visit, when the booking is closed.
export function bookingEndedAt(booking) {
  return booking?.completedAt ?? (booking?.state === 'CLOSED' ? booking.closedAt ?? null : null);
}

// GBR-24/48: a Staff closure is not proof of completed work until Admin verifies it.
export function ratingCompletionAt(visit) {
  const verification = visit?.closureVerification;
  const at = visit?.state === 'COMPLETED' ? visit.completedAt
    : visit?.state === 'STAFF_CLOSED' && verification?.outcome === 'SERVICE_PERFORMED'
      && verification.byUserId && verification.evidenceReference && verification.at instanceof Date
      ? verification.actualEndedAt : null;
  return at instanceof Date && Number.isFinite(at.getTime()) ? at : null;
}

export function isRatingTerminalVisit(visit) {
  return ['COMPLETED', 'CANCELLED'].includes(visit.state)
    || (visit.state === 'STAFF_CLOSED' && (Boolean(ratingCompletionAt(visit))
      || (visit.closureVerification?.outcome === 'NO_SERVICE'
        && Boolean(visit.closureVerification.byUserId) && visit.closureVerification.at instanceof Date)));
}
