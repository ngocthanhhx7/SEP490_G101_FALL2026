import { payrollPageInput } from '../../src/validators/payroll.validator.js';
import { expect, jest, it } from '@jest/globals';
import { createEarningsService, projectEarnings } from '../../src/services/dashboards/earnings.service.js';

const sitterId = 'a'.repeat(24);
const item = (patch = {}) => ({ id: 'b'.repeat(24), bookingId: 'c'.repeat(24), sitterId, bookingState: 'COMPLETED', accrued: 100, pending: 10, available: 20, held: 30, reserved: 40, paid: 0, completedAt: '2026-11-18T00:00:00Z', explanation: 'Synthetic approved earning', ledgerReference: 'ledger-1', ...patch });
const invalid = snapshot => expect(() => projectEarnings(snapshot, { userId: sitterId })).toThrow(expect.objectContaining({ status: 503, code: 'INVALID_PROJECTION' }));

it('DASH-EARN-01-UTCID01 projects a reconciled, owner-scoped booking into VND balances', () => {
  const result = projectEarnings({ items: [item()] }, { userId: sitterId });
  expect(result.items).toHaveLength(1); expect(result.totalsScope).toBe('PAGE'); expect(result.metrics.every(metric => metric.currency === 'VND')).toBe(true);
  expect(result.metrics.find(metric => metric.key === 'accrued').value).toBe(100);
});
it('DASH-EARN-01-UTCID02 excludes a cancelled booking from totals', () => expect(projectEarnings({ items: [item({ bookingState: 'CANCELLED' })] }, { userId: sitterId }).items).toEqual([]));
it.each([
  ['DASH-EARN-01-UTCID03', item({ sitterId: 'd'.repeat(24) })], ['DASH-EARN-01-UTCID04', item({ available: 21 })],
  ['DASH-EARN-01-UTCID06', item({ explanation: '' })],
  ['DASH-EARN-01-UTCID07', item({ bookingState: 'ASSIGNED' })]
])('%s rejects an invalid projection row', (_id, row) => invalid({ items: [row] }));
it('DASH-EARN-01-UTCID05 rejects positive paid balance without transfer evidence', () => {
  const row = item({ available: 19, paid: 1 });
  invalid({ items: [row] });
  expect(projectEarnings({ items: [{ ...row, transferRecordedAt: '2026-11-18T01:00:00Z' }] }, { userId: sitterId }).items)
    .toHaveLength(1);
});
it('DASH-EARN-01-UTCID08 rejects duplicate booking resources even with different earning ids', () => invalid({ items: [item(), item({ id: 'd'.repeat(24) })] }));
it('DASH-EARN-01-UTCID09 requires transfer evidence when paid is positive', () => invalid({ items: [item({ available: 19, paid: 1 })] }));
it('DASH-EARN-01-UTCID10 accepts recorded transfer evidence and preserves its UTC instant', () => {
  const result = projectEarnings({ items: [item({ available: 19, paid: 1, transferRecordedAt: '2026-11-18T01:00:00Z' })] }, { userId: sitterId });
  expect(result.items[0].transferRecordedAt).toBe('2026-11-18T01:00:00.000Z');
});

const actor = { userId: sitterId, state: 'ACTIVE', roles: ['PET_SITTER'], expiresAt: Date.now() + 60000 };
const snapshot = { ready: true, scope: { kind: 'earnings', userId: sitterId, targetId: sitterId }, items: [item()], nextCursor: 'next_02', policyVersion: 'v1', decisionIds: [], asOf: '2026-12-12T00:00:00Z', sourceVersion: 'v1' };
it('DASH-EARN-01-UTCID11 forwards the cursor and preserves the three payroll cursors', async () => {
  const repository = { readSnapshot: jest.fn(async () => snapshot) };
  const result = await createEarningsService({ repository }).read({ actor, query: { cursor: 'start_01' } });
  expect(repository.readSnapshot).toHaveBeenCalledWith(expect.objectContaining({ query: expect.objectContaining({ cursor: 'start_01' }) }));
  expect(result.data).toMatchObject({ nextCursor: 'next_02', totalsScope: 'PAGE' });
  expect(result.data).not.toHaveProperty('total');
  const query = { advanceCursor: 'a_01', statementCursor: 's_01', adjustmentCursor: 'j_01' };
  expect(payrollPageInput(query, true)).toMatchObject(query);
});
it('DASH-EARN-01-UTCID12 enforces page-size boundaries in both readers', async () => {
  expect(payrollPageInput({}, true).limit).toBe(20);
  for (const limit of [1, 50]) expect(payrollPageInput({ limit }, true).limit).toBe(limit);
  expect(() => payrollPageInput({ limit: 51 }, true)).toThrow(expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' }));
  const repository = { readSnapshot: jest.fn(async () => snapshot) };
  await expect(createEarningsService({ repository }).read({ actor, query: { limit: 50 } })).resolves.toMatchObject({ data: { totalsScope: 'PAGE' } });
  repository.readSnapshot.mockClear();
  await expect(createEarningsService({ repository }).read({ actor, query: { limit: 51 } })).rejects.toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });
  expect(repository.readSnapshot).not.toHaveBeenCalled();
});
