import { it, expect } from '@jest/globals';
import { parseAddCartLine } from '../../src/validators/product-cart.validator.js';
import { parseSupplierEmail } from '../../src/validators/supplier-management.validator.js';
import { advanceDecisionInput } from '../../src/validators/payroll.validator.js';

const id = 'a'.repeat(24);
const invalid = expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' });
it('CART-IN-01-UTCID01 accepts quantity one', () => {
  expect(parseAddCartLine({ productId: id, quantity: 1 })).toEqual({ productId: id, quantity: 1 });
});
it('CART-IN-01-UTCID02 accepts quantity 99', () => {
  expect(parseAddCartLine({ productId: id, quantity: 99 })).toEqual({ productId: id, quantity: 99 });
});
it('CART-IN-01-UTCID03 rejects malformed product IDs', () => {
  for (const productId of [undefined, null, '', 'bad', 1]) {
    expect(() => parseAddCartLine({ productId, quantity: 1 })).toThrow(invalid);
  }
});
it('CART-IN-01-UTCID04 rejects missing quantity', () => {
  expect(() => parseAddCartLine({ productId: id })).toThrow(invalid);
});
it('CART-IN-01-UTCID05 rejects wrong quantity types', () => {
  for (const quantity of [null, '2', 1.5]) {
    expect(() => parseAddCartLine({ productId: id, quantity })).toThrow(invalid);
  }
});
it('CART-IN-01-UTCID06 rejects zero and negative quantity', () => {
  for (const quantity of [0, -1]) {
    expect(() => parseAddCartLine({ productId: id, quantity })).toThrow(invalid);
  }
});
it('CART-IN-01-UTCID08 rejects client price', () => {
  expect(() => parseAddCartLine({ productId: id, quantity: 1, price: 1 })).toThrow(invalid);
});
it('CART-IN-01-UTCID09 rejects invalid DTO with extra stock field', () => {
  expect(() => parseAddCartLine({ productId: 'bad', quantity: 0, stockOnHand: 1 })).toThrow(invalid);
});
it('SUP-IN-02-UTCID01 accepts valid email', () => {
  expect(parseSupplierEmail('kinhdoanh@minhanpet.vn')).toEqual({ value: 'kinhdoanh@minhanpet.vn' });
});
it('SUP-IN-02-UTCID02 trims email', () => {
  expect(parseSupplierEmail(' a@example.test ')).toEqual({ value: 'a@example.test' });
});
it('SUP-IN-02-UTCID03 treats absent email as empty', () => {
  for (const raw of [undefined, null]) expect(parseSupplierEmail(raw)).toEqual({ value: '' });
});
it('SUP-IN-02-UTCID04 treats blank email as empty', () => {
  for (const raw of ['', '  ']) expect(parseSupplierEmail(raw)).toEqual({ value: '' });
});
it('SUP-IN-02-UTCID05 rejects missing at sign or invalid domain', () => {
  for (const raw of ['not-an-email', 'a@b']) expect(parseSupplierEmail(raw)).toEqual({ error: 'INVALID' });
});
it('SUP-IN-02-UTCID06 rejects missing local part and two at signs', () => {
  for (const raw of ['@example.test', 'a@@example.test']) expect(parseSupplierEmail(raw)).toEqual({ error: 'INVALID' });
});
it('SUP-IN-02-UTCID07 rejects internal whitespace', () => {
  expect(parseSupplierEmail('a b@example.test')).toEqual({ error: 'INVALID' });
});
it('SUP-IN-02-UTCID08 rejects length greater than 254', () => {
  expect(parseSupplierEmail('x'.repeat(250) + '@example.test')).toEqual({ error: 'INVALID' });
});
it('SUP-IN-02-UTCID09 rejects non-string values', () => {
  for (const raw of [7, {}]) expect(parseSupplierEmail(raw)).toEqual({ error: 'INVALID' });
});
it('SAL-IN-03-UTCID02 trims rejection reason', () => {
  expect(advanceDecisionInput({ expectedVersion: 0, action: 'REJECT', reason: ' reason ' }))
    .toEqual({ expectedVersion: 0, action: 'REJECT', reason: 'reason' });
});
it('SAL-IN-03-UTCID03 accepts withdrawal with version one', () => {
  expect(advanceDecisionInput({ expectedVersion: 1, action: 'WITHDRAW' }))
    .toEqual({ expectedVersion: 1, action: 'WITHDRAW' });
});
it('SAL-IN-03-UTCID04 trims transfer reference', () => {
  expect(advanceDecisionInput({ expectedVersion: 0, action: 'RECORD_PAYMENT', transferReference: ' BANK-001 ' }))
    .toEqual({ expectedVersion: 0, action: 'RECORD_PAYMENT', transferReference: 'BANK-001' });
});
it('SAL-IN-03-UTCID05 rejects missing action', () => {
  expect(() => advanceDecisionInput({ expectedVersion: 0 })).toThrow(invalid);
});
it('SAL-IN-03-UTCID06 rejects unsupported action', () => {
  for (const action of [null, 1, 'NOPE']) expect(() => advanceDecisionInput({ expectedVersion: 0, action })).toThrow(invalid);
});
it('SAL-IN-03-UTCID07 rejects invalid version', () => {
  for (const expectedVersion of [undefined, null, -1, 1.5, '1']) {
    expect(() => advanceDecisionInput({ expectedVersion, action: 'APPROVE', reason: 'reason' })).toThrow(invalid);
  }
});
it('SAL-IN-03-UTCID08 accepts version 1000000', () => {
  expect(advanceDecisionInput({ expectedVersion: 1000000, action: 'WITHDRAW' }))
    .toEqual({ expectedVersion: 1000000, action: 'WITHDRAW' });
});
it('SAL-IN-03-UTCID09 rejects missing rejection reason', () => {
  for (const reason of [undefined, null, '', ' ']) {
    expect(() => advanceDecisionInput({ expectedVersion: 0, action: 'REJECT', reason })).toThrow(invalid);
  }
});
it('SAL-IN-03-UTCID10 rejects missing or invalid transfer reference', () => {
  for (const transferReference of [undefined, null, '', ' ', 1]) {
    expect(() => advanceDecisionInput({ expectedVersion: 0, action: 'RECORD_PAYMENT', transferReference })).toThrow(invalid);
  }
});
it('SAL-IN-03-UTCID11 rejects extra field', () => {
  expect(() => advanceDecisionInput({ expectedVersion: 0, action: 'WITHDRAW', amountVnd: 1 })).toThrow(invalid);
});
it('SAL-IN-03-UTCID12 rejects non-object DTO', () => {
  for (const body of [[], null, 1, 'text']) expect(() => advanceDecisionInput(body)).toThrow(invalid);
});