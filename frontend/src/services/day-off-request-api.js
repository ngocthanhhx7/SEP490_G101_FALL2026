export function createDayOffRequestApi(request) {
  const root = '/employee-scheduling/day-off-requests';
  return {
    load: ({ signal } = {}) => request(root + '/me', { signal }),
    async previewAffectedVisits({ startDate, endDate, signal }) {
      const query = new globalThis.URLSearchParams({ startDate, endDate });
      const response = await request(root + '/affected-visits?' + query, { signal });
      return response.data;
    },
    async submitDayOffRequest({ idempotencyKey, ...body }) {
      const response = await request(root, { method: 'POST', body, idempotencyKey });
      return response.pending ? response : response.data;
    },
    async listStaff(state = 'PENDING') {
      const response = await request(root + '?' + new globalThis.URLSearchParams({ state }));
      return response.data;
    },
    async staffDetail(id) {
      const response = await request(root + '/' + encodeURIComponent(id));
      return response.data;
    },
    async decide(id, action, staffNote, idempotencyKey, versions) {
      const response = await request(root + '/' + encodeURIComponent(id) + '/' + action,
        { method: 'POST', body: { staffNote, ...versions }, idempotencyKey });
      return response.pending ? response : response.data;
    },
    async withdraw(id, expectedVersion, idempotencyKey) {
      const response = await request(root + '/' + encodeURIComponent(id) + '/withdraw',
        { method: 'POST', body: { expectedVersion }, idempotencyKey });
      return response.pending ? response : response.data;
    }
  };
}
