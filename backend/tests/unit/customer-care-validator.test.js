import { describe, expect, test } from '@jest/globals';
import { careProfileInput, vietnamToday } from '../../src/validators/customer-care.validator.js';

describe('customer-care vaccination date validation in Vietnam timezone', () => {
  test('rejects tomorrow in Vietnam time at 23:51 VN and allows it at 00:05 VN next day', () => {
    const dec7LateVn = Date.parse('2026-12-07T16:51:00.000Z'); // 23:51 on 2026-12-07 ICT
    const dec8EarlyVn = Date.parse('2026-12-07T17:05:00.000Z'); // 00:05 on 2026-12-08 ICT

    expect(vietnamToday(dec7LateVn)).toBe('2026-12-07');
    expect(vietnamToday(dec8EarlyVn)).toBe('2026-12-08');

    expect(careProfileInput({ lastVaccinationDate: '2026-12-07' }, { now: dec7LateVn }).lastVaccinationDate).toBe('2026-12-07');
    expect(() => careProfileInput({ lastVaccinationDate: '2026-12-08' }, { now: dec7LateVn }))
      .toThrow(expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED', details: { fieldErrors: { lastVaccinationDate: 'VACCINATION_DATE_IN_FUTURE' } } }));

    expect(careProfileInput({ lastVaccinationDate: '2026-12-08' }, { now: dec8EarlyVn }).lastVaccinationDate).toBe('2026-12-08');
  });

  test('rejects invalid calendar dates and future dates inside vaccination notes', () => {
    const dec7LateVn = Date.parse('2026-12-07T16:51:00.000Z');

    expect(() => careProfileInput({ lastVaccinationDate: '2026-02-30' }, { now: dec7LateVn }))
      .toThrow(expect.objectContaining({ status: 422, details: { fieldErrors: { lastVaccinationDate: 'VACCINATION_DATE_INVALID' } } }));

    expect(() => careProfileInput({
      careProfile: { vaccination: { status: 'KNOWN', value: '5in1 — 2026-12-08' } }
    }, { now: dec7LateVn }))
      .toThrow(expect.objectContaining({ status: 422, details: { fieldErrors: { vaccination: 'VACCINATION_DATE_IN_FUTURE' } } }));

    expect(careProfileInput({
      careProfile: { vaccination: { status: 'KNOWN', value: '5in1 — 2026-12-07' } }
    }, { now: dec7LateVn }).careProfile.vaccination).toEqual({ status: 'KNOWN', value: '5in1 — 2026-12-07' });
  });
});

test('zero months is reserved for preserving a legacy pet age', () => {
  expect(() => careProfileInput({ ageMonths: 0 })).toThrow();
  expect(careProfileInput({ ageMonths: 1 })).toEqual({ ageMonths: 1 });
  expect(careProfileInput({ ageMonths: 0 }, { keepZeroAge: true })).toEqual({ ageMonths: 0 });
});
