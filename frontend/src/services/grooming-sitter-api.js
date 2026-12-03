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
    async listNotes(appointmentId, petId, { page = 1, limit = 20 } = {}, options = {}) {
      const params = new globalThis.URLSearchParams({ page: String(page), limit: String(limit) });
      const response = await request(
        `${base}/appointments/${encodeURIComponent(appointmentId)}/pets/${encodeURIComponent(petId)}/notes?${params}`,
        options
      );
      return response.data;
    },
    async addNote(appointmentId, petId, { note, clientNoteId }) {
      const key = clientNoteId || globalThis.crypto.randomUUID();
      const response = await request(
        `${base}/appointments/${encodeURIComponent(appointmentId)}/pets/${encodeURIComponent(petId)}/notes`,
        { method: 'POST', body: { note, clientNoteId: key }, idempotencyKey: key }
      );
      return response.data;
    }
  };
}
