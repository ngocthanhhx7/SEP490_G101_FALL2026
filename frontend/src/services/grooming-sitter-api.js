export function createGroomingSitterApi(request) {
  const base = '/grooming/sitter';
  return {
    async listWork({ date } = {}, options = {}) {
      const params = new globalThis.URLSearchParams();
      if (date) params.set('date', date);
      const query = params.toString();
      const response = await request(query ? `${base}/work?${query}` : `${base}/work`, options);
      return response.data;
    },
    async start(appointmentId, petId, expectedVersion) {
      const response = await request(
        `${base}/appointments/${encodeURIComponent(appointmentId)}/pets/${encodeURIComponent(petId)}/start`,
        { method: 'POST', body: { expectedVersion }, idempotencyKey: globalThis.crypto.randomUUID() }
      );
      return response.data;
    },
    async ready(appointmentId, petId, expectedVersion) {
      const response = await request(
        `${base}/appointments/${encodeURIComponent(appointmentId)}/pets/${encodeURIComponent(petId)}/ready`,
        { method: 'POST', body: { expectedVersion }, idempotencyKey: globalThis.crypto.randomUUID() }
      );
      return response.data;
    },
    async stop(appointmentId, petId, { reason, expectedVersion }) {
      const response = await request(
        `${base}/appointments/${encodeURIComponent(appointmentId)}/pets/${encodeURIComponent(petId)}/stop`,
        { method: 'POST', body: { reason, expectedVersion }, idempotencyKey: globalThis.crypto.randomUUID() }
      );
      return response.data;
    },
    async addNote(appointmentId, petId, { note }) {
      const response = await request(
        `${base}/appointments/${encodeURIComponent(appointmentId)}/pets/${encodeURIComponent(petId)}/notes`,
        { method: 'POST', body: { note }, idempotencyKey: globalThis.crypto.randomUUID() }
      );
      return response.data;
    }
  };
}
