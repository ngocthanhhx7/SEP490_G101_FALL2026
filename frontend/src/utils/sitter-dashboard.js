export function waitingOffers(items, userId, now) {
  return items.filter(row => row.sitterId === userId && row.state === 'PENDING'
    && row.canRespond && Date.parse(row.deadline) > now)
    .sort((a, b) => Date.parse(a.deadline) - Date.parse(b.deadline));
}

export function todaysVisits(items, asOf) {
  const day = instant => Math.floor((Date.parse(instant) + 7 * 3600000) / 86400000);
  return items.filter(row => ['ASSIGNED', 'IN_PROGRESS', 'COMPLETED'].includes(row.state)
    && day(row.startsAt) === day(asOf)).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}
