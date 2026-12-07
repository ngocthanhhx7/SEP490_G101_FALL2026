const checkoutGraceMs = 2 * 60 * 60 * 1000;
const ISO_DATETIME = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
export const TRAVEL_BOOKING_STATES = ['DISPATCH_PENDING', 'ASSIGNED', 'IN_PROGRESS'];
export const dogWalkLocationId = visitId => 'dog-walk:' + visitId;

export function parseDogWalkCheckInAt(value) {
  if (value instanceof Date) return Number.isFinite(+value) ? value : null;
  if (typeof value !== 'string') return null;
  const isoDate = ISO_DATETIME.exec(value)?.[1];
  if (!isoDate) return null;
  const calendarDay = new Date(isoDate);
  if (!Number.isFinite(+calendarDay) || calendarDay.toISOString().slice(0, 10) !== isoDate) return null;
  const parsed = new Date(value);
  return Number.isFinite(+parsed) ? parsed : null;
}

export const dogWalkLocationExpiresAt = (visit, now = Date.now()) => {
  const endMs = Number.isFinite(+new Date(visit?.endAt)) ? +new Date(visit.endAt) : now;
  return new Date(Math.max(endMs, now) + checkoutGraceMs);
};

// GBR-41: live dog walk location is available from check-in until check-out.
export function isDogWalkWindowOpen(visit, now) {
  const checkInAt = parseDogWalkCheckInAt(visit?.checkInAt);
  return Boolean(
    visit?.state === 'IN_PROGRESS'
    && visit?.sitterId
    && checkInAt
    && !visit?.checkOutAt
    && +checkInAt <= now
  );
}

export async function isDogWalkService(col, visit, session) {
  if (!visit.serviceId) return false;
  return Boolean(await col('services').findOne({ _id: visit.serviceId, code: 'dog-walking' },
    { session, projection: { _id: 1 }, maxTimeMS: 2000 }));
}

export function clearDogWalkLocation(connection, visitId, session) {
  return connection.db.collection('employeevisittravels').deleteOne({ _id: dogWalkLocationId(visitId) }, { session });
}
