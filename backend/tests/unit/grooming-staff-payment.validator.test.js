import { describe, expect, test } from '@jest/globals';
import { groomingCashPaymentInput, groomingVietQrPaymentInput, groomingVietQrCancelInput } from '../../src/validators/grooming-staff.validator.js';

describe('UC-60 payment input contract', () => {
  test('X4 cash requires expectedVersion and accepts an explicit version', () => {
    expect(() => groomingCashPaymentInput({ cashGivenVnd: 50000 }))
      .toThrow(expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED', details: expect.objectContaining({ field: 'expectedVersion' }) }));
    expect(groomingCashPaymentInput({ expectedVersion: 0, cashGivenVnd: 50000 })).toMatchObject({ expectedVersion: 0, tipVnd: 0 });
  });

  test.each([
    ['cash', groomingCashPaymentInput, { expectedVersion: 0, cashGivenVnd: 50000 }],
    ['VietQR', groomingVietQrPaymentInput, {}]
  ])('%s rejects the removed recipient and invalid tips; an omitted tip defaults to zero', (_name, parse, base) => {
    expect(() => parse({ ...base, tipSitterId: '0123456789abcdef01234567' }))
      .toThrow(expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' }));
    for (const tipVnd of [-1, 0.5, '50000', Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => parse({ ...base, tipVnd }))
        .toThrow(expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED', details: expect.objectContaining({ field: 'tipVnd' }) }));
    }
    expect(parse(base)).toMatchObject({ tipVnd: 0 });
    expect(parse({ ...base, tipVnd: 50000 })).toMatchObject({ tipVnd: 50000 });
  });

  test('VietQR keeps expectedVersion optional and permits amount zero for service validation', () => {
    expect(groomingVietQrPaymentInput({ amountVnd: 0, tipVnd: 50000 })).toMatchObject({ amountVnd: 0, tipVnd: 50000 });
  });

  test('Leader 3 cancellation requires expectedVersion and accepts no other fields', () => {
    for (const expectedVersion of [undefined, null, -1, 0.5, '1']) {
      expect(() => groomingVietQrCancelInput({ expectedVersion }))
        .toThrow(expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED', details: { field: 'expectedVersion' } }));
    }
    expect(groomingVietQrCancelInput({ expectedVersion: 0 })).toEqual({ expectedVersion: 0 });
    expect(() => groomingVietQrCancelInput({ expectedVersion: 1, amountVnd: 0 }))
      .toThrow(expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' }));
  });
});
