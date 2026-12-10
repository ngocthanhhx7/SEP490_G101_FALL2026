import { createApiClient } from './api-client.js';

export const REPORT_TABS = ['bookings', 'visits', 'payments', 'refunds'];
const integer = value => Number.isSafeInteger(value) && value >= 0;
const amount = value => value === null || integer(value);
const countGroup = (value, keys) => value && keys.every(key => integer(value[key]))
  && value.total === keys.filter(key => key !== 'total').reduce((sum, key) => sum + value[key], 0);

export function createOperationalReportApi(options = {}) {
  let client;
  return { async read({ from, to, tab, limit = 20, cursor, signal }) {
    if (!REPORT_TABS.includes(tab)) throw new TypeError('Invalid report tab');
    const params = new globalThis.URLSearchParams({ from, to, tab, limit });
    if (cursor) params.set('cursor', cursor);
    client ??= options.request ?? createApiClient(options);
    const result = await client('/admin/operational-reports?' + params, { signal });
    const data = result.data;
    if (result.pending) return result;
    const totals = data?.totals;
    if (!data || data.from !== from || data.to !== to || data.tab !== tab || !Number.isFinite(Date.parse(data.asOf))
      || !REPORT_TABS.every(key => integer(data.counts?.[key]))
      || !totals || !['newBookings', 'receivedVnd', 'tipVnd', 'refundsVnd', 'reconciliationCount', 'failedCount'].every(key => integer(totals[key]))
      || !countGroup(totals.visits, ['total', 'done', 'cancelled', 'notStarted', 'inProgress', 'other'])
      || !countGroup(totals.appointments, ['total', 'done', 'cancelled', 'noShow', 'other'])
      || totals.newBookings !== data.counts.bookings || totals.visits.total !== data.counts.visits
      || totals.tipVnd > totals.receivedVnd || !Array.isArray(data.items) || data.items.length > limit
      || data.items.some(row => !row || typeof row.id !== 'string' || typeof row.state !== 'string'
        || !Number.isFinite(Date.parse(row.at)) || !amount(row.amountVnd) || !amount(row.tipVnd))
      || new Set(data.items.map(row => row.id)).size !== data.items.length
      || !(data.nextCursor === null || typeof data.nextCursor === 'string' && /^[A-Za-z0-9_-]{1,1024}$/.test(data.nextCursor))) {
      throw new Error('Invalid report response');
    }
    return result;
  } };
}

export const operationalReportApi = createOperationalReportApi();
