import { describe, expect, test } from '@jest/globals';
import { SITTER_FIELD_MESSAGES as M, validateSitterApplicationFields } from '../../src/validators/sitter-application-intake.validator.js';

const NOW = Date.parse('2026-12-07T03:00:00Z');

function body(overrides = {}) {
  return {
    familyAndMiddleName: 'Nguyễn Văn', givenName: 'An', email: 'an@example.test', phone: '0912345678',
    dateOfBirth: '1990-04-12', gender: 'Nam', residence: 'Cầu Giấy, Hà Nội', identityNumber: '012345678901',
    identityIssuedOn: '2020-04-12', identityIssuedBy: 'Cục Cảnh sát', experience: 'Ba năm chăm sóc chó mèo.',
    requestedServices: ['Cho mèo ăn'], workAreas: ['Cầu Giấy'], employmentType: 'PART_TIME',
    ...overrides
  };
}

function errorsOf(input, dualContact = true) {
  try { validateSitterApplicationFields(input, { now: NOW, dualContact }); }
  catch (error) { return { status: error.status, code: error.code, fieldErrors: error.details.fieldErrors }; }
  return null;
}

describe('validateSitterApplicationFields', () => {
  test('returns the canonical phone for a valid guest application', () => {
    expect(validateSitterApplicationFields(body({ phone: '091.234.5678' }), { now: NOW, dualContact: true }))
      .toEqual({ phone: '+84912345678' });
  });

  test('reports every empty required field with MSG01 at once', () => {
    const empty = body({ familyAndMiddleName: '', givenName: ' ', email: '', phone: '', dateOfBirth: '', gender: '',
      residence: '', identityNumber: '', identityIssuedOn: '', identityIssuedBy: '', experience: '',
      requestedServices: [], workAreas: [] });
    expect(errorsOf(empty)).toEqual({ status: 422, code: 'VALIDATION_FAILED', fieldErrors: Object.fromEntries([
      'familyAndMiddleName', 'givenName', 'email', 'phone', 'dateOfBirth', 'gender', 'identityNumber',
      'identityIssuedOn', 'identityIssuedBy', 'experience', 'requestedServices', 'workAreas'
    ].map(field => [field, M.MSG01])) });
  });

  test('accepts an omitted, blank or 500-character residence but still requires the issuer', () => {
    const input = body();
    delete input.residence;
    expect(errorsOf(input)).toBeNull();
    expect(errorsOf(body({ residence: '   ' }))).toBeNull();
    expect(errorsOf(body({ residence: 'a'.repeat(500) }))).toBeNull();
    expect(errorsOf(body({ residence: '', identityIssuedBy: '' })).fieldErrors).toEqual({ identityIssuedBy: M.MSG01 });
  });

  test.each(['Hà\nNội', 'Hà\u0000Nội', 'Hà\tNội', 42])('rejects invalid residence %j', residence => {
    expect(errorsOf(body({ residence })).fieldErrors).toEqual({ residence: M.residence });
  });

  test('uses the SRS messages for email (MSG02) and phone (MSG03)', () => {
    expect(errorsOf(body({ email: 'an@', phone: '+12025550123' })).fieldErrors).toEqual({ email: M.MSG02, phone: M.MSG03 });
    expect(errorsOf(body({ phone: '09123456' })).fieldErrors).toEqual({ phone: M.MSG03 });
    expect(errorsOf(body({ phone: '0212345678' })).fieldErrors).toEqual({ phone: M.MSG03 });
  });

  test.each([
    ['1990-02-30', M.birthDateInvalid], ['1899-12-31', M.birthDateInvalid], ['12/04/1990', M.birthDateInvalid],
    ['2026-12-08', M.birthDateFuture],
  ])('date of birth %s', (dateOfBirth, message) => {
    expect(errorsOf(body({ dateOfBirth, identityIssuedOn: '2026-12-07' })).fieldErrors).toEqual({ dateOfBirth: message });
  });

  test('checks the other fields against their limits', () => {
    expect(errorsOf(body({
      givenName: 'A'.repeat(101), gender: 'Male', residence: 'x'.repeat(501), identityNumber: '1234',
      identityIssuedOn: '1980-01-01', identityIssuedBy: 'Dòng một\nDòng hai', experience: 'ngắn',
      requestedServices: ['A', 'a'], workAreas: Array.from({ length: 11 }, (_, index) => `Khu ${index}`), employmentType: 'SOMETIMES'
    })).fieldErrors).toEqual({
      givenName: M.nameInvalid, gender: M.gender, residence: M.residence, identityNumber: M.identityNumber,
      identityIssuedOn: M.identityIssuedOn, identityIssuedBy: M.identityIssuedBy, experience: M.experience,
      requestedServices: M.requestedServices, workAreas: M.workAreas, employmentType: M.employmentType
    });
    expect(errorsOf(body({ familyAndMiddleName: 'Nguyễn'.repeat(10), givenName: 'Hoàng'.repeat(10) })).fieldErrors)
      .toEqual({ givenName: M.nameTooLong });
  });

  test('a signed-in application checks its one contact under contactValue', () => {
    const signedIn = body({ email: undefined, phone: undefined, contactChannel: 'PHONE', contactValue: '12345' });
    expect(errorsOf(signedIn, false).fieldErrors).toEqual({ contactValue: M.MSG03 });
  });
});
