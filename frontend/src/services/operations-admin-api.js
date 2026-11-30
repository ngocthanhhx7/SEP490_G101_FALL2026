export function createOperationsAdminApi(request) {
  return {
    bookingPolicy: options => request('/system-settings/booking-policy', options),
    updateBookingPolicy: body => request('/system-settings/booking-policy', { method: 'PUT', body }),
    accessNoteAudit({ visitId, cursor, kind, signal }) {
      const query = new globalThis.URLSearchParams();
      if (visitId) query.set('visitId', visitId);
      if (cursor) query.set('cursor', cursor);
      if (kind) query.set('kind', kind);
      return request(`/employee-scheduling/access-note-audit${query.size ? '?' + query : ''}`, { signal });
    }
  };
}
