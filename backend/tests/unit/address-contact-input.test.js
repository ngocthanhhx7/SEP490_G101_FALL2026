import { expect, test } from '@jest/globals';
import { addressContactInput } from '../../src/validators/customer-care.validator.js';

test.each(['03', '05', '07', '08', '09'])('accepts mobile prefix %s in domestic and international formats after trimming', prefix => {
  const domestic = prefix + '12345678';
  const international = '+84' + domestic.slice(1);
  for (const phone of [domestic, international]) {
    expect(addressContactInput({ contactPhone: ` \t${phone}\n ` }, { requirePhone: true }))
      .toEqual({ contactPhone: phone });
  }
});

test.each([undefined, '', '   ', null, 912345678, {}, true,
  '0212345678', '0412345678', '0612345678', '0112345678',
  '091234567', '09123456789', '+840912345678', '+8491234567', '+849123456789',
  '+85912345678', '84912345678', '0912 345678', '0912-345678', '0912.345678', '09abcdef12', '09123+5678'])
('rejects invalid required phone %p', contactPhone => {
  expect(() => addressContactInput({ contactPhone }, { requirePhone: true }))
    .toThrow(expect.objectContaining({ code: 'VALIDATION_FAILED', status: 422 }));
});

test('optional counter contacts can omit the phone without claiming OTP verification', () => {
  expect(addressContactInput({})).toEqual({});
  expect(addressContactInput({ contactPhone: ' ' })).toEqual({ contactPhone: '' });
  expect(addressContactInput({ contactPhone: '0912345678' })).not.toHaveProperty('verifiedAt');
});

test.each([undefined, '', '   ', null, 123, 'x'.repeat(101)])('rejects invalid required contact name %p', contactName => {
  expect(() => addressContactInput({ contactName }, { requireName: true }))
    .toThrow(expect.objectContaining({ code: 'VALIDATION_FAILED', status: 422 }));
});

test('trims a required contact name and accepts its 100-character boundary', () => {
  expect(addressContactInput({ contactName: '  Nguyễn An  ' }, { requireName: true })).toEqual({ contactName: 'Nguyễn An' });
  expect(addressContactInput({ contactName: 'x'.repeat(100) }, { requireName: true })).toEqual({ contactName: 'x'.repeat(100) });
});
