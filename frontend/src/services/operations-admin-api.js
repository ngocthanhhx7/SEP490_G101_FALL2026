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
    },
    auditEvents(params = {}, { signal } = {}) {
      const query = new globalThis.URLSearchParams();
      for (const key of [
        'category',
        'module',
        'action',
        'resource',
        'outcome',
        'role',
        'actorType',
        'actorId',
        'search',
        'from',
        'to',
        'limit',
        'cursor'
      ]) {
        const value = params[key];
        if (value !== undefined && value !== null && value !== '') {
          query.set(key, String(value));
        }
      }
      return request(`/admin/audit-events${query.size ? '?' + query : ''}`, { signal });
    },
    auditEventDetail(eventId, { signal } = {}) {
      return request(`/admin/audit-events/${encodeURIComponent(eventId)}`, { signal });
    },
    auditEventFacets({ signal } = {}) {
      return request('/admin/audit-events/facets', { signal });
    }
  };
}
