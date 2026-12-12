import { createPrivateImageApi } from './private-image-api.js';

export function createGroomingStaffApi(request, { privateImages = null, getCsrfToken = () => null } = {}) {
  const base = '/grooming/staff/appointments';
  const uploader = privateImages ?? createPrivateImageApi({ getCsrfToken });
  return {
    async list({ tab, date, status, limit } = {}) {
      const params = new globalThis.URLSearchParams();
      if (tab) params.set('tab', tab);
      if (date) params.set('date', date);
      if (status) params.set('status', status);
      if (limit !== undefined) params.set('limit', String(limit));
      const query = params.toString();
      const response = await request(query ? `${base}?${query}` : base);
      return response.data;
    },
    async facilitySchedule({ date, workflow, stage, search, limit } = {}) {
      const params = new globalThis.URLSearchParams();
      if (date) params.set('date', date);
      if (workflow && workflow !== 'ALL') params.set('workflow', workflow);
      if (stage && stage !== 'ALL') params.set('stage', stage);
      if (search) params.set('search', search);
      if (limit !== undefined) params.set('limit', String(limit));
      const query = params.toString();
      const response = await request('/grooming/staff/facility-schedule' + (query ? `?${query}` : ''));
      return response.data;
    },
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
    async markPickedUp(id, body = {}) {
      const response = await request(base + '/' + encodeURIComponent(id) + '/picked-up', {
        method: 'POST', body, idempotencyKey: globalThis.crypto.randomUUID()
      });
      return response.data;
    },
    async checkIn(id, body) {
      const response = await request(base + '/' + encodeURIComponent(id) + '/check-in', {
        method: 'POST', body, idempotencyKey: globalThis.crypto.randomUUID()
      });
      return response.data;
    },
    async candidates(id, petId) {
      const response = await request(base + '/' + encodeURIComponent(id) +
        '/pets/' + encodeURIComponent(petId) + '/candidates');
      return response.data.candidates;
    },
    async listPetNotes(id, petId, { page = 1, limit = 20 } = {}) {
      const params = new globalThis.URLSearchParams({ page: String(page), limit: String(limit) });
      const response = await request(
        `${base}/${encodeURIComponent(id)}/pets/${encodeURIComponent(petId)}/notes?${params}`
      );
      return response.data;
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
    },
    async cancelAppointment(id, body) {
      const response = await request(base + '/' + encodeURIComponent(id) + '/cancel', {
        method: 'POST', body, idempotencyKey: globalThis.crypto.randomUUID()
      });
      return response.data;
    },
    async markNoShow(id, body = {}) {
      const response = await request(base + '/' + encodeURIComponent(id) + '/no-show', {
        method: 'POST', body, idempotencyKey: globalThis.crypto.randomUUID()
      });
      return response.data;
    },
    async handBackSummary(id) {
      const response = await request(base + '/' + encodeURIComponent(id) + '/hand-back-summary');
      return response.data;
    },
    async recordCashPayment(id, body) {
      const response = await request(base + '/' + encodeURIComponent(id) + '/payments/cash', {
        method: 'POST', body, idempotencyKey: globalThis.crypto.randomUUID()
      });
      return response.data;
    },
    async createVietQrPayment(id, body = {}, idempotencyKey = globalThis.crypto.randomUUID()) {
      const response = await request(base + '/' + encodeURIComponent(id) + '/payments/vietqr', {
        method: 'POST', body, idempotencyKey
      });
      return response.data;
    },
    async cancelVietQrPayment(id, body) {
      const response = await request(base + '/' + encodeURIComponent(id) + '/payments/vietqr/cancel', {
        method: 'POST', body
      });
      return response.data;
    },
    async markPetHandedBack(id, petId, body = {}) {
      const response = await request(base + '/' + encodeURIComponent(id) + '/pets/' + encodeURIComponent(petId) + '/hand-back', {
        method: 'POST', body, idempotencyKey: globalThis.crypto.randomUUID()
      });
      return response.data;
    },
    async completeHandBack(id, body = {}) {
      const response = await request(base + '/' + encodeURIComponent(id) + '/hand-back-complete', {
        method: 'POST', body, idempotencyKey: globalThis.crypto.randomUUID()
      });
      return response.data;
    },
    async handBackUnpaid(id, body) {
      const response = await request(base + '/' + encodeURIComponent(id) + '/hand-back-unpaid', {
        method: 'POST', body, idempotencyKey: globalThis.crypto.randomUUID()
      });
      return response.data;
    },
    async markDelivered(id, body = {}) {
      const response = await request(base + '/' + encodeURIComponent(id) + '/delivered', {
        method: 'POST', body, idempotencyKey: globalThis.crypto.randomUUID()
      });
      return response.data;
    },
    async uploadPhoto(file, idempotencyKey = globalThis.crypto.randomUUID()) {
      return uploader.upload(file, { idempotencyKey });
    },
    async readPhoto(appointmentId, photoId, { signal } = {}) {
      const reader = createPrivateImageApi({
        getCsrfToken,
        readPath: id => `${base}/${encodeURIComponent(appointmentId)}/photos/${encodeURIComponent(id)}`
      });
      return reader.read(photoId, { signal });
    }
  };
}
