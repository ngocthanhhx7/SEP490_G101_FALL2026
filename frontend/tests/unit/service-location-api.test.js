import { createServiceLocationApi } from '../../src/services/service-location-api.js';
const id = '1'.repeat(24);
const body = { expectedVersion: 2, locations: ['HOME', 'FACILITY'], reason: 'Mở địa điểm' };
test('read uses the current Admin catalog version and rejects missing/malformed source data', async () => {
  const request = jest.fn().mockResolvedValueOnce({ status: 200, data: [{ id, version: 3, locations: ['HOME'] }] })
    .mockResolvedValueOnce({ status: 200, data: [{ id, version: 3, locations: ['SHOP'] }] })
    .mockResolvedValueOnce({ status: 200, data: [] });
  const api = createServiceLocationApi(request);
  expect((await api.read(id)).data.version).toBe(3);
  await expect(api.read(id)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  await expect(api.read(id)).rejects.toMatchObject({ status: 404 });
});
test.each([
  { serviceId: id, version: 2, locations: body.locations },
  { serviceId: '2'.repeat(24), version: 3, locations: body.locations },
  { serviceId: id, version: 3, locations: ['HOME'] },
  { serviceId: id, version: 3, locations: ['HOME', 'HOME'] }
])('an unbound or incomplete mutation acknowledgement never reports success: %j', async data => {
  const api = createServiceLocationApi(jest.fn().mockResolvedValue({ status: 200, data }));
  await expect(api.update(id, body)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});
test('valid acknowledgement allows order changes and pending remains uncertain', async () => {
  const request = jest.fn().mockResolvedValueOnce({ status: 200, data: { serviceId: id, version: 3, locations: ['FACILITY', 'HOME'] } })
    .mockResolvedValueOnce({ status: 202, pending: true });
  const api = createServiceLocationApi(request);
  expect((await api.update(id, body)).data.version).toBe(3);
  expect((await api.update(id, body)).pending).toBe(true);
  expect(request).toHaveBeenCalledWith('/services/admin/' + id + '/locations', { method: 'PUT', body });
});
test('durationMinutes acknowledgement must match when durationMinutes is included in update payload', async () => {
  const withDuration = { ...body, durationMinutes: 45 };
  const request = jest.fn()
    .mockResolvedValueOnce({ status: 200, data: { serviceId: id, version: 3, locations: ['FACILITY', 'HOME'], durationMinutes: 45 } })
    .mockResolvedValueOnce({ status: 200, data: { serviceId: id, version: 3, locations: ['FACILITY', 'HOME'], durationMinutes: 60 } });
  const api = createServiceLocationApi(request);
  expect((await api.update(id, withDuration)).data.durationMinutes).toBe(45);
  await expect(api.update(id, withDuration)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});
