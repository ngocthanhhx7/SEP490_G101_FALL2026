import { it, expect } from '@jest/globals';
import { AppError } from '../../src/utils/app-error.js';
import { availabilityInput, invitationInput, workAreasInput } from '../../src/validators/employee-scheduling.validator.js';
import { advanceDecisionInput } from '../../src/validators/payroll.validator.js';
import { parseAddCartLine } from '../../src/validators/product-cart.validator.js';
import { parseSupplierEmail, parseUpdateSupplier } from '../../src/validators/supplier-management.validator.js';

const availability = { zone: 'Asia/Ho_Chi_Minh', workingWindows: [], effectiveFrom: '2026-12-14', expectedVersion: 0 };
const areas = { areas: [], expectedVersion: 0 };
const without = (object, field) => Object.fromEntries(Object.entries(object).filter(([key]) => key !== field));
function assertValidationError(fn, message) {
  expect(fn).toThrow(AppError);
  expect(fn).toThrow(expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED', ...(message ? { message } : {}) }));
}

it('SHIFT-IN-01-UTCID03 accepts an explicitly empty schedule but rejects undefined windows', () => {
  expect(availabilityInput(availability)).toBe(availability);
  assertValidationError(() => availabilityInput({ ...availability, workingWindows: undefined }));
});

it.each([
  ['SHIFT-IN-01-UTCID10', null],
  ['SHIFT-IN-01-UTCID11', 'text'],
  ['SHIFT-IN-01-UTCID12', []],
  ['SHIFT-IN-01-UTCID13', { ...availability, extra: true }],
])('%s rejects the exact invalid-fields error', (_id, input) => {
  assertValidationError(() => availabilityInput(input), 'Invalid fields');
});

it.each([
  ['SHIFT-IN-02-UTCID02', without(areas, 'areas'), 'Invalid fields'],
  ['SHIFT-IN-02-UTCID05', { ...areas, expectedVersion: undefined }, 'Number outside bounds'],
  ['SHIFT-IN-02-UTCID06', null, 'Invalid fields'],
  ['SHIFT-IN-02-UTCID07', 'text', 'Invalid fields'],
  ['SHIFT-IN-02-UTCID08', [], 'Invalid fields'],
  ['SHIFT-IN-02-UTCID09', { ...areas, extra: true }, 'Invalid fields'],
])('%s rejects the exact error class and message', (_id, input, message) => {
  assertValidationError(() => workAreasInput(input), message);
});

it('SHIFT-IN-03-UTCID01 accepts an automatic invitation DTO without a selected sitter', () => {
  const input = { expectedVersion: 0 };
  expect(invitationInput(input)).toBe(input);
});

it('SHIFT-IN-03-UTCID11 accepts numeric version zero and rejects string zero', () => {
  const input = { expectedVersion: 0, sitterId: '507f1f77bcf86cd799439011' };
  expect(invitationInput(input)).toBe(input);
  assertValidationError(() => invitationInput({ ...input, expectedVersion: '0' }));
});

it('SAL-IN-03-UTCID01 requires a reason to approve or reject a salary advance', () => {
  for (const action of ['APPROVE', 'REJECT']) {
    expect(advanceDecisionInput({ expectedVersion: 0, action, reason: ' Valid reason ' }))
      .toEqual({ expectedVersion: 0, action, reason: 'Valid reason' });
    for (const reason of [undefined, null, '', ' ']) {
      assertValidationError(() => advanceDecisionInput({ expectedVersion: 0, action, reason }));
    }
  }
});

it('CART-IN-01-UTCID07 validates a quantity of 100 without a fixed 99-unit cap', () => {
  const productId = 'a'.repeat(24);
  expect(parseAddCartLine({ productId, quantity: 100 })).toEqual({ productId, quantity: 100 });
});

it('SUP-IN-02-UTCID08 isolates the 254-character total email boundary', () => {
  const local = 'a'.repeat(64);
  const email = `${local}@${'b'.repeat(60)}.${'c'.repeat(61)}.${'d'.repeat(63)}.vn`;
  const over = `${local}@${'b'.repeat(60)}.${'c'.repeat(62)}.${'d'.repeat(63)}.vn`;
  expect(email).toHaveLength(254);
  expect(over).toHaveLength(255);
  expect(parseSupplierEmail(email)).toEqual({ value: email });
  expect(parseSupplierEmail(over)).toEqual({ error: 'INVALID' });
});

it('SUP-IN-04-UTCID02 accepts version zero and independently verifies the normalized supplier name key', () => {
  expect(parseUpdateSupplier({ version: 0, name: ' Example Supplier ' }))
    .toEqual({ version: 0, name: 'Example Supplier', nameKey: 'example supplier' });
});
