import {
  formatSupplierPhone, parseSupplierEmailInput, parseSupplierPhoneInput, stripSupplierInvisibleChars, validateSupplierForm
} from '../../src/utils/supplier-validation.js';

test('FE-10 supplier phone accepts 10-digit mobile, 11-digit 02 landline, and +84 with spaces, dots, hyphens and parentheses dropped', () => {
  for (const [typed, value] of [
    ['0936452118', '0936452118'], ['0936 452 118', '0936452118'], [' 0936.452.118 ', '0936452118'], ['0936-452-118', '0936452118'],
    ['(0936) 452 118', '0936452118'], ['02438251234', '02438251234'], ['024 3825 1234', '02438251234'],
    ['(028) 3812-3456', '02838123456'], ['(028) 3812 3456', '02838123456'],
    ['+84936452118', '0936452118'], ['+84 936 452 118', '0936452118'], ['+84 28 3812 3456', '02838123456']
  ]) {
    expect(parseSupplierPhoneInput(typed)).toEqual({ value });
  }
  for (const typed of [
    '84936452118', '+840936452118', '+84012345678', '+84 (012) 345 678', '+84093645211', '+84 0936 452 11',
    '936452118', '09364521180', '03438251234', '0936/452/118', '0936 452 11a', 'abc'
  ]) {
    expect(parseSupplierPhoneInput(typed)).toEqual({ error: 'INVALID' });
  }
  for (const typed of ['', '   ', undefined, null]) expect(parseSupplierPhoneInput(typed)).toEqual({ value: '' });
});

test('FE-10 formats 10-digit mobile and 11-digit landline numbers and strips invisible format characters', () => {
  expect(formatSupplierPhone('0936452118')).toBe('0936 452 118');
  expect(formatSupplierPhone('02838123456')).toBe('028 3812 3456');
  expect(stripSupplierInvisibleChars('\u200BMinh\uFEFF An')).toBe('Minh An');
  expect(validateSupplierForm({ name: '\u200B\uFEFF   ', phone: '0936452118', email: '' })).toEqual({ name: 'REQUIRED' });
});

test('AC-30 MSG02: an email must look like an address; empty is allowed here', () => {
  expect(parseSupplierEmailInput(' kinhdoanh@minhanpet.vn ')).toEqual({ value: 'kinhdoanh@minhanpet.vn' });
  for (const typed of ['not-an-email', 'a@b', '@example.test', 'a b@example.test', `${'x'.repeat(250)}@example.test`, `${'x'.repeat(65)}@example.test`]) {
    expect(parseSupplierEmailInput(typed)).toEqual({ error: 'INVALID' });
  }
  for (const typed of ['', '  ', undefined]) expect(parseSupplierEmailInput(typed)).toEqual({ value: '' });
});

test('AC-30 the form reports MSG01, MSG03, MSG02 and MSG125 by field', () => {
  const form = (over = {}) => ({ name: 'Công ty A', phone: '0936 452 118', email: '', ...over });
  expect(validateSupplierForm(form())).toEqual({});
  expect(validateSupplierForm(form({ phone: '', email: 'a@example.test' }))).toEqual({});
  expect(validateSupplierForm(form({ name: '  ' }))).toEqual({ name: 'REQUIRED' });
  expect(validateSupplierForm(form({ phone: '12' }))).toEqual({ phone: 'INVALID' });
  expect(validateSupplierForm(form({ phone: '', email: 'nope' }))).toEqual({ email: 'INVALID' });
  expect(validateSupplierForm(form({ phone: '', email: '' }))).toEqual({ phone: 'CONTACT_REQUIRED', email: 'CONTACT_REQUIRED' });
  expect(validateSupplierForm(form({ name: '', phone: 'x', email: 'y' }))).toEqual({ name: 'REQUIRED', phone: 'INVALID', email: 'INVALID' });
  expect(validateSupplierForm(form({ phone: 'x', email: '' }))).toEqual({ phone: 'INVALID' });
});
