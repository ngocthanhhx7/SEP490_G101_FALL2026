import { AppError } from '../utils/app-error.js';

const fail = () => { throw new AppError(422, 'VALIDATION_FAILED', 'Invalid report filters'); };
const validDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

export const REPORT_TABS = ['bookings', 'visits', 'payments', 'refunds'];
const DAY = 86400000;
export const vietnamDay = value => new Date(Number(value) + 7 * 3600000).toISOString().slice(0, 10);

export function reportFilters(query = {}, clock = Date.now) {
  if (!query || typeof query !== 'object' || Array.isArray(query)
    || Object.keys(query).some(key => !['from', 'to', 'tab', 'limit', 'cursor'].includes(key)))
    fail();
  const { tab = 'payments', cursor, ...input } = query;
  if (!REPORT_TABS.includes(tab) || (cursor !== undefined &&
    (typeof cursor !== 'string' || cursor.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(cursor))))
    fail();
  if ((input.from !== undefined || input.to !== undefined) && (!input.from || !input.to))
    fail();
  const limit = input.limit === undefined ? 20 : Number(input.limit);
  if (input.limit !== undefined && (typeof input.limit !== 'string' && typeof input.limit !== 'number'
    || !/^[1-9][0-9]?$/.test(String(input.limit)) || limit > 50)) fail();
  if (input.from !== undefined && (!validDay(input.from) || !validDay(input.to))) fail();
  const now = clock();
  const from = input.from ?? vietnamDay(now - 6 * DAY);
  const to = input.to ?? vietnamDay(now);
  const start = new Date(from + 'T00:00:00+07:00');
  const end = new Date(+new Date(to + 'T00:00:00+07:00') + DAY);
  // A bounded reader; custom dates are inclusive. Long reports can be split into periods.
  if (!(+end > +start) || (+end - +start) / DAY > 366) fail();
  return { from, to, start, end, tab, limit, cursor };
}
