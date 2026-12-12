import { describe, expect, it } from '@jest/globals';
import { parseAddCartLine } from '../../src/validators/product-cart.validator.js';
import { parseSupplierEmail, parseUpdateSupplier } from '../../src/validators/supplier-management.validator.js';
import { supplierNameKey } from '../../src/utils/supplier-name.js';

const id = 'a'.repeat(24);
const code = fn => { try { fn(); } catch (error) { return error.code; } return null; };
const fields = fn => { try { fn(); } catch (error) { return error.details.fields; } return null; };

describe('Original workbook legacy cases, M077', () => {
  it('CART-IN-01-JEST-0706 accepts a valid product id and quantity one', () => {
    expect(parseAddCartLine({ productId: id, quantity: 1 })).toEqual({ productId: id, quantity: 1 });
  });
  it('CART-IN-01-JEST-0707 accepts quantity 99', () => {
    expect(parseAddCartLine({ productId: id, quantity: 99 })).toEqual({ productId: id, quantity: 99 });
  });
  it.each([
    ['0708', undefined], ['0709', null], ['0710', ''], ['0711', 'nope'], ['0712', 1]
  ])('CART-IN-01-JEST-%s rejects malformed productId', (_, productId) => {
    expect(code(() => parseAddCartLine({ productId, quantity: 1 }))).toBe('VALIDATION_FAILED');
  });
  it.each([['0713', {}], ['0714', { productId: id }]])('CART-IN-01-JEST-%s rejects missing quantity', (_, body) => {
    expect(code(() => parseAddCartLine(body))).toBe('VALIDATION_FAILED');
  });
  it.each([['0715', null], ['0716', '2'], ['0717', 1.5], ['0718', 0], ['0719', -1]])('CART-IN-01-JEST-%s rejects invalid quantity', (_, quantity) => {
    expect(code(() => parseAddCartLine({ productId: id, quantity }))).toBe('VALIDATION_FAILED');
  });
  // Revised requirement: GBR-35/UC-61 limit purchase by stock, not a fixed 99-unit DTO cap.
  // The original workbook D remains unchanged pending BA reconciliation.
  it('CART-IN-01-JEST-0720 revised contract accepts quantity 100 at the DTO layer', () => {
    expect(parseAddCartLine({ productId: id, quantity: 100 })).toEqual({ productId: id, quantity: 100 });
  });
  it('CART-IN-01-JEST-0721 rejects a client-supplied price', () => {
    expect(code(() => parseAddCartLine({ productId: id, quantity: 1, price: 1 }))).toBe('VALIDATION_FAILED');
  });
  it('CART-IN-01-JEST-0722 rejects multiple invalid fields', () => {
    expect(code(() => parseAddCartLine({ productId: 'bad', quantity: 0, stockOnHand: 1 }))).toBe('VALIDATION_FAILED');
  });
});

describe('Original workbook legacy cases, M080', () => {
  it('SUP-IN-02-JEST-0824 trims a valid email', () => {
    expect(parseSupplierEmail(' kinhdoanh@minhanpet.vn ')).toEqual({ value: 'kinhdoanh@minhanpet.vn' });
  });
  it.each([['0825', undefined], ['0826', null], ['0827', ''], ['0828', '  ']])('SUP-IN-02-JEST-%s treats absent email as empty', (_, raw) => {
    expect(parseSupplierEmail(raw)).toEqual({ value: '' });
  });
  it.each([
    ['0829', 'not-an-email'], ['0830', 'a@b'], ['0831', '@example.test'],
    ['0832', 'a b@example.test'], ['0833', 'a@@example.test'],
    ['0834', `${'x'.repeat(250)}@example.test`], ['0835', 7], ['0836', {}]
  ])('SUP-IN-02-JEST-%s rejects invalid email', (_, raw) => {
    expect(parseSupplierEmail(raw)).toEqual({ error: 'INVALID' });
  });
  it('SUP-IN-04-JEST-0754 normalizes editable fields and preserves version', () => {
    expect(parseUpdateSupplier({ version: 2, contactName: ' Mới ' })).toEqual({ version: 2, contactName: 'Mới' });
    expect(parseUpdateSupplier({ version: 0, name: 'Hoà  Bình' })).toEqual({ version: 0, name: 'Hoà Bình', nameKey: supplierNameKey('Hòa Bình') });
    expect(parseUpdateSupplier({ version: 1, phone: '', email: '', productIds: [] })).toEqual({ version: 1, phone: '', email: '', productIds: [] });
  });
  it.each([
    ['0755', { name: 'A' }], ['0756', { version: -1, name: 'A' }], ['0757', { version: 1.5, name: 'A' }],
    ['0758', { version: '1', name: 'A' }], ['0759', { version: 1 }], ['0760', { version: 1, status: 'STOPPED' }],
    ['0761', { version: 1, nameKey: 'x' }], ['0762', { version: 1, code: 'x' }]
  ])('SUP-IN-04-JEST-%s rejects invalid update DTO', (_, body) => {
    expect(code(() => parseUpdateSupplier(body))).toBe('VALIDATION_FAILED');
  });
  it('SUP-IN-04-JEST-0763 collects malformed editable fields', () => {
    expect(fields(() => parseUpdateSupplier({ version: 1, name: ' ', phone: 'x' }))).toEqual({ name: 'REQUIRED', phone: 'INVALID' });
  });
});
