import { ApiError } from './api-client.js';

export async function listCustomerBookings(request, { signal, cursor, group, from, to } = {}) {
  const query = new globalThis.URLSearchParams({ limit: '20' });
  if (cursor) query.set('cursor', cursor);
  if (group && group !== 'all') query.set('group', group);
  if (from) query.set('from', from);
  if (to) query.set('to', to);
  const result = await request('/bookings?' + query, { signal });
  const items = Array.isArray(result.data) ? result.data : result.data?.items;
  if (!Array.isArray(items) || items.some(item => typeof item?.id !== 'string' || typeof item.state !== 'string'
    || (item.serviceName !== undefined && typeof item.serviceName !== 'string')
    || (item.petNames !== undefined && (!Array.isArray(item.petNames) || item.petNames.some(name => typeof name !== 'string')))
    || (item.paymentMode !== null && item.paymentMode !== undefined && !['PREPAY', 'POSTPAY'].includes(item.paymentMode))
    || (item.paymentState !== null && item.paymentState !== undefined && typeof item.paymentState !== 'string')
    || (item.paymentDeadlineAt !== null && item.paymentDeadlineAt !== undefined && (typeof item.paymentDeadlineAt !== 'string' || !Number.isFinite(Date.parse(item.paymentDeadlineAt))))
    || (item.totalVnd !== null && item.totalVnd !== undefined && (!Number.isSafeInteger(item.totalVnd) || item.totalVnd < 0)))) throw new ApiError('INVALID_RESPONSE');
  const uniqueItems = [...new Map(items.map(item => [item.id, item])).values()];
  return { ...result, data: uniqueItems, meta: { ...result.meta, nextCursor: result.data?.nextCursor ?? result.meta?.nextCursor ?? null } };
}
