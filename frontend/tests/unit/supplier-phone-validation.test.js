import { formatSupplierPhone, parseSupplierPhoneInput } from '../../src/utils/supplier-validation.js';

describe('FE-SUP-01 parseSupplierPhoneInput', () => {
  test('TC01 normal: keeps a valid 10-digit phone starting with zero', () => {
    const result = parseSupplierPhoneInput('0936452118');

    expect(result).toEqual({ value: '0936452118' });
  });

  test('TC02 normal: removes spaces before returning a valid phone', () => {
    const result = parseSupplierPhoneInput(' 0936 452 118 ');

    expect(result).toEqual({ value: '0936452118' });
  });

  test('TC03 normal: removes dots before returning a valid phone', () => {
    const result = parseSupplierPhoneInput('0936.452.118');

    expect(result).toEqual({ value: '0936452118' });
  });

  test('TC04 normal: removes hyphens before returning a valid phone', () => {
    const result = parseSupplierPhoneInput('0936-452-118');

    expect(result).toEqual({ value: '0936452118' });
  });

  test('TC05 abnormal: returns an empty value for an empty string', () => {
    const result = parseSupplierPhoneInput('');

    expect(result).toEqual({ value: '' });
  });

  test('TC06 abnormal: returns an empty value for whitespace only', () => {
    const result = parseSupplierPhoneInput('   ');

    expect(result).toEqual({ value: '' });
  });

  test('TC07 abnormal: returns an empty value for undefined', () => {
    const result = parseSupplierPhoneInput(undefined);

    expect(result).toEqual({ value: '' });
  });

  test('TC08 abnormal: returns an empty value for null', () => {
    const result = parseSupplierPhoneInput(null);

    expect(result).toEqual({ value: '' });
  });

  test('TC09 normal: normalizes +84 mobile prefix to leading zero', () => {
    const result = parseSupplierPhoneInput('+84936452118');

    expect(result).toEqual({ value: '0936452118' });
  });

  test('TC10 normal: removes parentheses before returning a valid phone', () => {
    const result = parseSupplierPhoneInput('(0936) 452 118');

    expect(result).toEqual({ value: '0936452118' });
  });

  test('TC11 boundary: reports INVALID for a 9-digit phone', () => {
    const result = parseSupplierPhoneInput('936452118');

    expect(result).toEqual({ error: 'INVALID' });
  });

  test('TC12 boundary: keeps a valid 11-digit landline starting with 02', () => {
    const result = parseSupplierPhoneInput('02438251234');

    expect(result).toEqual({ value: '02438251234' });
  });

  test('TC13 abnormal: reports INVALID for a numeric value, matching the backend parser', () => {
    const result = parseSupplierPhoneInput(936452118);

    expect(result).toEqual({ error: 'INVALID' });
  });

  test('TC14 abnormal: reports INVALID for an object value, matching the backend parser', () => {
    const result = parseSupplierPhoneInput({ phone: '0936452118' });

    expect(result).toEqual({ error: 'INVALID' });
  });

  test.each([
    ['(0936) 452 118', '0936452118'],
    ['02438251234', '02438251234'],
    ['024 3825 1234', '02438251234'],
    ['(028) 3812-3456', '02838123456'],
    ['(028) 3812 3456', '02838123456'],
    ['+84936452118', '0936452118'],
    ['+84 936 452 118', '0936452118'],
    ['+84 28 3812 3456', '02838123456'],
    ['+84 (28) 3812 3456', '02838123456']
  ])('FE-10 normalizes valid supplier phone %s to %s', (input, expected) => {
    expect(parseSupplierPhoneInput(input)).toEqual({ value: expected });
  });

  test.each([
    '84936452118',
    '+840936452118',
    '+84012345678',
    '+84 (012) 345 678',
    '+84093645211',
    '+84 0936 452 11',
    '09364521180',
    '03438251234',
    '0936/452/118',
    '0936 452 11a',
    'abc'
  ])('FE-10 rejects invalid supplier phone %s', (input) => {
    expect(parseSupplierPhoneInput(input)).toEqual({ error: 'INVALID' });
  });

  test('FE-10 formatSupplierPhone formats 10-digit mobile and 11-digit landline numbers', () => {
    expect(formatSupplierPhone('0936452118')).toBe('0936 452 118');
    expect(formatSupplierPhone('02838123456')).toBe('028 3812 3456');
    expect(formatSupplierPhone('02438251234')).toBe('024 3825 1234');
    expect(formatSupplierPhone('')).toBe('');
  });
});
