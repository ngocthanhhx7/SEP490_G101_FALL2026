import { it, expect } from '@jest/globals';
import { parsePreCheckoutCareInstructionsInput, parseVisitCareInstructionsInput } from '../../src/validators/visit-care-instructions.validator.js';
import { lockedTaskIds } from '../../src/services/care/visit-care-instructions.service.js';
import { dayOffBounds } from '../../src/services/employee-scheduling/day-off-request.repository.js';
import { maskCounterCustomerName } from '../../src/services/counter-booking/counter-customer.service.js';
const invalid = expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' });
const tasks = n => Array.from({ length: n }, (_, i) => ({ label: 'Optional task ' + i }));
it('R51-C226-01-UTCID01 keeps customer-added tasks optional before checkout', () => {
  expect(parsePreCheckoutCareInstructionsInput({ confirmed: true, tasks: [{ label: ' Brush coat ' }] })).toMatchObject({ confirmed: true, tasks: [{ label: 'Brush coat', required: false }] });
});
it('R51-C226-01-UTCID02 rejects customer-added mandatory tasks', () => {
  expect(() => parsePreCheckoutCareInstructionsInput({ tasks: [{ label: 'Brush coat', required: true }] })).toThrow(invalid);
});
it('R51-C226-01-UTCID03 accepts 28 additional tasks with two reserved slots', () => {
  expect(parsePreCheckoutCareInstructionsInput({ tasks: tasks(28) }).tasks).toHaveLength(28);
});
it('R51-C226-01-UTCID04 rejects 29 additional tasks', () => {
  expect(() => parsePreCheckoutCareInstructionsInput({ tasks: tasks(29) })).toThrow(invalid);
});
it('R51-C226-02-UTCID01 accepts a versioned visit update with optional tasks', () => {
  expect(parseVisitCareInstructionsInput({ expectedVersion: 0, pets: [], tasks: [{ label: 'Brush coat' }] })).toMatchObject({ expectedVersion: 0, tasks: [{ itemId: null, label: 'Brush coat', required: false }] });
});
it('R51-C226-02-UTCID02 rejects a customer task declared mandatory', () => {
  expect(() => parseVisitCareInstructionsInput({ pets: [], tasks: [{ label: 'Brush coat', required: true }] })).toThrow(invalid);
});
it('R51-C226-02-UTCID03 accepts 30 tasks including the two reserved tasks', () => {
  const rows = [{ itemId: 'service-scope', label: 'Service scope', required: true }, { itemId: 'pet-condition', label: 'Pet condition', required: true }, ...tasks(28)];
  expect(parseVisitCareInstructionsInput({ pets: [], tasks: rows }).tasks).toHaveLength(30);
});
it('R51-C226-02-UTCID04 rejects 31 tasks', () => {
  expect(() => parseVisitCareInstructionsInput({ pets: [], tasks: tasks(31) })).toThrow(invalid);
});
it('R51-C227-01-UTCID01 provides the two locked default task identifiers', () => {
  expect(lockedTaskIds({ snapshots: {} })).toEqual(['service-scope', 'pet-condition']);
});
it('R51-C227-01-UTCID02 preserves the configured service task and pet condition', () => {
  expect(lockedTaskIds({ snapshots: { serviceTasks: [{ itemId: 'service-task-1' }] } })).toEqual(['service-task-1', 'pet-condition']);
});
it('R51-C227-01-UTCID03 falls back when the configured service task list is empty', () => {
  expect(lockedTaskIds({ snapshots: { serviceTasks: [] } })).toEqual(['service-scope', 'pet-condition']);
});
it('R51-C227-01-UTCID04 preserves the two required default tasks when the snapshot is missing', () => {
  expect(lockedTaskIds({})).toEqual(['service-scope', 'pet-condition']);
  expect(lockedTaskIds({ snapshots: null })).toEqual(['service-scope', 'pet-condition']);
});
it('R51-C228-01-UTCID01 converts an inclusive day-off range to Vietnam midnight bounds', () => {
  expect(dayOffBounds('2026-12-12', '2026-12-13')).toEqual({ from: new Date('2026-12-11T17:00:00Z'), until: new Date('2026-12-13T17:00:00Z') });
});
it('R51-C228-01-UTCID02 rejects an inverted or impossible date range', () => {
  for (const range of [['2026-12-13', '2026-12-12'], ['2026-02-30', '2026-03-01']]) expect(() => dayOffBounds(...range)).toThrow(invalid);
});
it('R51-C228-01-UTCID03 accepts a single calendar day', () => {
  const range = dayOffBounds('2026-12-12', '2026-12-12');
  expect(range.until - range.from).toBe(86400000);
});
it('R51-C229-01-UTCID01 masks family and middle names at the counter', () => {
  expect(maskCounterCustomerName('Nguyen Minh An')).toBe('N***** M*** An');
});
it('R51-C229-01-UTCID02 handles irregular whitespace without exposing other names', () => {
  expect(maskCounterCustomerName('  Tran   Thi Lan ')).toBe('T*** T** Lan');
});
it('R51-C229-01-UTCID03 preserves the single given name', () => {
  expect(maskCounterCustomerName('An')).toBe('An');
});
it('R51-C229-01-UTCID04 does not expose a customer name from an empty string', () => {
  expect(maskCounterCustomerName('')).toBe('');
  expect(maskCounterCustomerName('   ')).toBe('');
});
