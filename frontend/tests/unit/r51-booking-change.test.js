import { createServiceWorkflowApi } from '../../src/services/service-workflow-api.js';
import { createStaffBookingChangeApi } from '../../src/services/staff-booking-change-api.js';
import { staffChangeDecisionError } from '../../src/utils/staff-booking-change-format.js';

const id = 'a'.repeat(24);
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('FE-WF-01-UTCID01 reads the selected service workflow', async () => {
  const result = { data: { id } };
  const request = jest.fn().mockResolvedValue(result);
  await expect(createServiceWorkflowApi(request).read(id)).resolves.toEqual(result);
  expect(request).toHaveBeenCalledWith('/services/admin/' + id + '/workflow', {});
});

test('FE-WF-01-UTCID02 preserves a rejected read', async () => {
  const error = Object.assign(new Error('Denied'), { status: 403, code: 'FORBIDDEN' });
  await expect(createServiceWorkflowApi(jest.fn().mockRejectedValue(error)).read(id)).rejects.toBe(error);
});

test.each([
  ['01', 'APPROVE', 'APPROVED', 'MSG126'],
  ['03', 'REJECT', 'REJECTED', 'MSG127']
])('FE-BCH-STAFF-03-UTCID%s posts %s and returns the confirmed state', async (_, action, state, messageCode) => {
  const data = { id, state, messageCode };
  globalThis.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ data, meta: { schemaVersion: 1 } }) });
  const body = { action, expectedVersion: 0 };
  const api = createStaffBookingChangeApi({ getCsrfToken: () => 'test' });
  await expect(api.decide(id, body, 'test-' + action)).resolves.toMatchObject({ data });
  expect(globalThis.fetch).toHaveBeenCalledWith('/api/v1/staff/booking-change-requests/' + id + '/decision',
    expect.objectContaining({ method: 'POST', body: JSON.stringify(body) }));
});

test('FE-BCH-STAFF-03-UTCID02 propagates a schedule conflict', async () => {
  globalThis.fetch = jest.fn().mockResolvedValue({ ok: false, status: 422, json: async () => ({ error: { code: 'MSG151' } }) });
  const api = createStaffBookingChangeApi({ getCsrfToken: () => 'test' });
  await expect(api.decide(id, { action: 'APPROVE', expectedVersion: 0 }, 'test-conflict'))
    .rejects.toMatchObject({ status: 422, code: 'MSG151' });
});

test('FE-BCH-STFMT-05-UTCID01 explains a pet overlap', () => {
  expect(staffChangeDecisionError({ code: 'MSG151', reasonCode: 'PET_OVERLAP' })).toContain('thú cưng đã có lịch khác');
});

test('FE-BCH-STFMT-05-UTCID02 explains what happens after expiry', () => {
  expect(staffChangeDecisionError({ code: 'BOOKING_CHANGE_NOT_PENDING', state: 'EXPIRED' })).toContain('giữ giờ cũ');
});
