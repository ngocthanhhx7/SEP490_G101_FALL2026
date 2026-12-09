import { ApiError } from './api-client.js';

export async function listStaffBookings(request, {
  signal, cursor, search, from, to, state, workflow, location, channel, paymentState, sortBy, limit = 20
} = {}) {
  const query = new globalThis.URLSearchParams({ limit: String(limit) });
  if (cursor) query.set('cursor', cursor);
  if (search) query.set('search', search);
  if (from) query.set('from', from);
  if (to) query.set('to', to);
  if (state) query.set('state', state);
  if (workflow && workflow !== 'ALL') query.set('workflow', workflow);
  if (location && location !== 'ALL') query.set('location', location);
  if (channel && channel !== 'ALL') query.set('channel', channel);
  if (paymentState && paymentState !== 'ALL') query.set('paymentState', paymentState);
  if (sortBy && sortBy !== 'SCHEDULE') query.set('sortBy', sortBy);

  const result = await request('/staff/bookings?' + query, { signal });
  const items = Array.isArray(result.data) ? result.data : result.data?.items;
  if (
    !Array.isArray(items)
    || items.some(item =>
      typeof item?.id !== 'string'
      || typeof item.state !== 'string'
      || (item.bookingCode !== null && item.bookingCode !== undefined && typeof item.bookingCode !== 'string')
      || (item.customerName !== null && item.customerName !== undefined && typeof item.customerName !== 'string')
      || (item.serviceName !== undefined && typeof item.serviceName !== 'string')
      || (item.petNames !== undefined && (!Array.isArray(item.petNames) || item.petNames.some(name => typeof name !== 'string')))
    )
  ) {
    throw new ApiError('INVALID_RESPONSE');
  }
  const uniqueItems = [...new Map(items.map(item => [item.id, item])).values()];
  return {
    ...result,
    data: uniqueItems,
    meta: { ...result.meta, nextCursor: result.data?.nextCursor ?? result.meta?.nextCursor ?? null }
  };
}
