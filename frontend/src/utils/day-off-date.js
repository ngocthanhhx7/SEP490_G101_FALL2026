/** UC-79 presents Vietnam calendar dates without changing the API's ISO date-only contract. */
export function formatDayOffDate(isoDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate ?? '');
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '—';
}

export function parseDayOffDate(text) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text ?? '');
  if (!match) return null;
  const [, day, month, year] = match;
  const parsed = new Date(0);
  parsed.setUTCHours(0, 0, 0, 0);
  parsed.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
  const iso = `${year}-${month}-${day}`;
  return parsed.toISOString().slice(0, 10) === iso ? iso : null;
}
