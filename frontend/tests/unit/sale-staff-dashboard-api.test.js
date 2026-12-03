import { expect, jest, test } from '@jest/globals';
import { readSaleStaffDashboard } from '../../src/services/sale-staff-dashboard-api.js';

const counts = { PREPARE: 1, AWAITING_PICKUP: 0, RETURNING: 0, LOW_STOCK: 1, CLAIMS_TO_CHECK: 1 };
const data = { counts, actionQueue: [{ id: 'a'.repeat(24), kind: 'CLAIM_CHECK', code: 'KN-0001', status: 'WAITING_CHECK',
  createdAt: '2026-11-30T03:00:00.000Z', updatedAt: null, pickupDeadlineAt: null, isOverdue: false }],
lowStockItems: [{ id: 'b'.repeat(24), code: 'SP-0001', name: 'Hạt', stockOnHand: 4, quantityHeld: 2, available: 2 }],
lowStockThreshold: 5 };

async function withResponse(payload, run) {
  const original = globalThis.fetch;
  globalThis.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: payload, meta: { schemaVersion: 1 } }) }));
  try { return await run(); } finally { globalThis.fetch = original; }
}

test('accepts the Sale Staff counts, action queue and low-stock DTO', async () => {
  const result = await withResponse(data, () => readSaleStaffDashboard());
  expect(result.data).toEqual(data);
});

test.each([
  [{ ...data, counts: { ...counts, CLAIMS_TO_CHECK: -1 } }, 'negative claim count'],
  [{ ...data, actionQueue: [{ ...data.actionQueue[0], kind: 'ORDER_PREPARE' }] }, 'mismatched action status'],
  [{ ...data, lowStockItems: [{ ...data.lowStockItems[0], available: 3 }] }, 'inconsistent stock availability']
])('rejects %s (%s)', async (payload) => {
  await expect(withResponse(payload, () => readSaleStaffDashboard())).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});
