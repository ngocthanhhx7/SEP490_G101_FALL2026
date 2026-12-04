const DAY = 86400000;
const day = value => new Date(value).toISOString().slice(0, 10);
const vietnamDate = now => new Date(Number(now) + 7 * 3600000);

export function reportPeriod(preset = 'week', now = Date.now()) {
  const local = vietnamDate(now), today = day(local);
  if (preset === 'today') return { from: today, to: today };
  if (preset === 'week') return { from: day(+local - 6 * DAY), to: today };
  const year = local.getUTCFullYear(), month = local.getUTCMonth();
  const start = Date.UTC(year, month - (preset === 'previousMonth' ? 1 : 0), 1);
  const next = Date.UTC(year, month + (preset === 'previousMonth' ? 0 : 1), 1);
  return { from: day(start), to: day(next - DAY) };
}
