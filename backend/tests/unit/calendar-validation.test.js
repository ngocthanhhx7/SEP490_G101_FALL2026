import { expect, test } from '@jest/globals';
import { normalizeIncident } from '../../src/services/incidents/incident.service.js';
import { visitClosureVerificationInput } from '../../src/validators/visit-closure.validator.js';

const report = fields => normalizeIncident({ description: 'Observation', urgency: 'URGENT', ...fields },
  () => Date.UTC(2028, 2, 1));
const verify = actualEndedAt => visitClosureVerificationInput({
  outcome: 'SERVICE_PERFORMED', expectedVersion: 0, actualEndedAt
});

test.each(['2026-02-29T12:00:00Z', '2026-04-31T12:00:00Z', '2026-04-30T24:00:00Z',
  '2026-04-30T12:00:00', '2026-04-30'])('rejects ambiguous or impossible time %s', value => {
  expect(() => report({ observedAt: value })).toThrow(/observedAt/);
  expect(() => report({ timeline: [{ type: 'NOTE', note: 'Test', occurredAt: value }] })).toThrow(/timeline.0.occurredAt/);
  expect(() => verify(value)).toThrow();
});

test('keeps the UTC closure contract and supports zoned observations on leap day', () => {
  const value = '2028-02-29T12:00:00+07:00';
  const utc = '2028-02-29T05:00:00.000Z';
  expect(report({ observedAt: value }).observedAt).toBe(utc);
  expect(verify(utc).actualEndedAt.toISOString()).toBe(utc);
  expect(() => verify(value)).toThrow();
});
