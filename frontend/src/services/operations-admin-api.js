export function createOperationsAdminApi(request) {
  return {
    bookingPolicy: options => request('/system-settings/booking-policy', options),
    updateBookingPolicy: body => request('/system-settings/booking-policy', { method: 'PUT', body }),
    accessNoteAudit({ search, from, to, role, visitId, cursor, kind, signal } = {}) {
      const query = new globalThis.URLSearchParams();
      if (search) query.set('search', search);
      if (from) query.set('from', from);
      if (to) query.set('to', to);
      if (role) query.set('role', role);
      if (visitId) query.set('visitId', visitId);
      if (cursor) query.set('cursor', cursor);
      if (kind) query.set('kind', kind);
      return request(`/employee-scheduling/access-note-audit${query.size ? '?' + query : ''}`, { signal });
    }
  };
}
