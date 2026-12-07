import { createProjectionApi } from '../../src/services/dashboard-projection-api.js';
const data = { kind: 'earnings', asOf: '2026-10-15T02:00:00Z', timeZone: 'Asia/Ho_Chi_Minh', metrics: [], items: [], nextCursor: null };
test('passes cancellation and bounded filters to same origin client', async () => {
  const request = jest.fn(async () => ({ data }));
  const api = createProjectionApi({ path: '/me/earnings', kind: 'earnings', request });
  const signal = new AbortController().signal;
  await api.read({ from: '2026-10-18', cursor: 'signed_cursor', signal });
  expect(request).toHaveBeenCalledWith('/me/earnings?from=2026-10-18&cursor=signed_cursor', { signal });
});
test('dashboard numbered pages accept validated totals and reject malformed responses', async () => {
  const response = { ...data, kind: 'admin-dashboard', page: 2, total: 39 };
  const request = jest.fn(async () => ({ data: response }));
  const api = createProjectionApi({ path: '/dashboards/admin', kind: 'admin-dashboard', request });
  expect((await api.read({ page: 2, limit: 20 })).data.total).toBe(39);
  expect(request).toHaveBeenCalledWith('/dashboards/admin?page=2&limit=20', { signal: undefined });
  const invalid = createProjectionApi({ path: '/dashboards/admin', kind: 'admin-dashboard', request: async () => ({
    data: { ...response, total: -1 }
  }) });
  await expect(invalid.read({ page: 2 })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  await expect(api.read({ ownerId: 'another' })).rejects.toMatchObject({ code: 'INVALID_FILTER' });
});
test.each([null, { ...data, kind: 'payroll' }, { ...data, metrics: [{ key: 'x', label: 'x', value: NaN }] }, { ...data, items: [{}] }])('rejects malformed projection %j', async invalid => {
  const api = createProjectionApi({ path: '/me/earnings', kind: 'earnings', request: async () => ({ data: invalid }) });
  await expect(api.read()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});
test('pending null is preserved; unknown ownership parameter rejected before HTTP', async () => {
  const request = jest.fn(async () => ({ pending: true, data: null }));
  const api = createProjectionApi({ path: '/me/earnings', kind: 'earnings', request });
  expect(await api.read()).toMatchObject({ pending: true });
  await expect(api.read({ ownerId: 'another' })).rejects.toMatchObject({ code: 'INVALID_FILTER' });
  expect(request).toHaveBeenCalledTimes(1);
});

test.each([
  { id: 'a'.repeat(24), visitId: 'b'.repeat(24), completedAt: 'invalid' },
  { id: 'a'.repeat(24), visitId: 'b'.repeat(24), completedAt: '2026-10-15T02:00:00Z', accrued: NaN },
])('rejects broken financial row instead of displaying NaN %j', async row => {
  const api = createProjectionApi({ path: '/me/earnings', kind: 'earnings', request: async () => ({ data: { ...data, items: [row] } }) });
  await expect(api.read()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});

test('sitter directory accepts bounded recent ratings and rejects invalid detail', async () => {
  const review = { rating: 4, createdAt: data.asOf, comment: 'Review' };
  const row = { id: 'a'.repeat(24), displayName: 'Sitter', bio: 'Bio', areas: [], rating: 4, reviewCount: 1, recentRatings: [review] };
  const read = item => createProjectionApi({ path: '/sitters', kind: 'sitter-list', request: async () => ({
    data: { ...data, kind: 'sitter-list', items: [item] }
  }) }).read();
  expect((await read(row)).data.items[0].recentRatings).toEqual([review]);
  await expect(read({ ...row, recentRatings: [{ ...review, rating: 6 }] })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  await expect(read({ ...row, recentRatings: [review, review] })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});

test('staff and admin dashboards validate overview totals and openOverThreeDays rows', async () => {
  const validAdmin = {
    ...data,
    kind: 'admin-dashboard',
    overview: {
      visitsToday: 3, shopAppointmentsToday: 2, unassignedVisits: 1,
      openIncidents: 1, openComplaints: 2, openIncidentsOver3Days: 1, openComplaintsOver3Days: 0,
      serviceRevenueMonthVnd: -50000, productSalesMonthVnd: 120000, productSalesMonthUnits: 3
    },
    openOverThreeDays: [{
      id: 'a'.repeat(24), kind: 'INCIDENT', code: 'SC-01', customerName: 'Khách A',
      bookingId: 'b'.repeat(24), orderId: null, referenceCode: 'PWC-01',
      openDays: 4, openedAt: data.asOf, state: 'OPEN'
    }]
  };
  const okApi = createProjectionApi({ path: '/dashboards/admin', kind: 'admin-dashboard', request: async () => ({ data: validAdmin }) });
  expect((await okApi.read()).data.overview.serviceRevenueMonthVnd).toBe(-50000);

  const badOldRow = createProjectionApi({
    path: '/dashboards/admin',
    kind: 'admin-dashboard',
    request: async () => ({ data: { ...validAdmin, openOverThreeDays: [{ ...validAdmin.openOverThreeDays[0], openDays: 2 }] } })
  });
  await expect(badOldRow.read()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});
