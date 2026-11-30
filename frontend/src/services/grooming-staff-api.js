export function createGroomingStaffApi(request) {
  const base = '/grooming/staff/appointments';
  return {
    async search(code) {
      const response = await request(base + '?' + new globalThis.URLSearchParams({ code }));
      return response.data;
    },
    async read(id) {
      const response = await request(base + '/' + encodeURIComponent(id));
      return response.data;
    },
    async refunds(id) {
      const response = await request(base + '/' + encodeURIComponent(id) + '/refunds');
      return response.data;
    },
    async candidates(id, petId) {
      const response = await request(base + '/' + encodeURIComponent(id) +
        '/pets/' + encodeURIComponent(petId) + '/candidates');
      return response.data.candidates;
    },
    async assign(id, petId, sitterId, expectedVersion) {
      const response = await request(base + '/' + encodeURIComponent(id) +
        '/pets/' + encodeURIComponent(petId) + '/assign', {
        method: 'POST', body: { sitterId, expectedVersion }, idempotencyKey: globalThis.crypto.randomUUID()
      });
      return response.data;
    },
    async cancel(id, petId, body) {
      const response = await request(base + '/' + encodeURIComponent(id) +
        '/pets/' + encodeURIComponent(petId) + '/cancel', {
        method: 'POST', body, idempotencyKey: globalThis.crypto.randomUUID()
      });
      return response.data;
    }
  };
}
