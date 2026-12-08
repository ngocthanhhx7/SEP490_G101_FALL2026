import { describe, expect, test } from '@jest/globals';
import {
  parseRegistrationBirthDate,
  parseRegistrationEmail,
  parseRegistrationGender,
  parseRegistrationName,
  parseRegistrationPhone,
  validateRegistrationChallenge,
  validateRegistrationVerification
} from '../../src/validators/customer-registration.validator.js';

// 2026-12-07 10:00 in Vietnam.
const NOW = Date.parse('2026-12-07T03:00:00Z');
const CHALLENGE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function verification(overrides = {}) {
  return {
    challengeId: CHALLENGE_ID, channel: 'EMAIL', contact: 'lan@example.test', purpose: 'REGISTER', code: '123456',
    policyVersions: { terms: 't1', privacy: 'p1' }, familyAndMiddleName: 'Nguyễn Thị', givenName: 'Lan',
    birthDate: '1995-09-05', gender: 'FEMALE', secondaryContact: { channel: 'PHONE', contact: '0912345678' },
    ...overrides
  };
}

function fieldErrorsOf(run) {
  try { run(); } catch (error) { return { status: error.status, code: error.code, fieldErrors: error.details?.fieldErrors }; }
  throw new Error('expected a validation error');
}

describe('contact fields', () => {
  test.each([
    ['', 'MSG01'], ['   ', 'MSG01'], [undefined, 'MSG01'], ['lan@', 'MSG02'], ['lan@example', 'MSG02'],
    [`${'a'.repeat(65)}@example.test`, 'MSG02'], [42, 'MSG02'],
  ])('email %p → %s', (value, error) => expect(parseRegistrationEmail(value)).toEqual({ error }));

  test('email is trimmed and lower-cased', () => {
    expect(parseRegistrationEmail('  Lan@Example.TEST ')).toEqual({ value: 'lan@example.test' });
  });

  test.each([
    ['0912345678', '+84912345678'], ['091 234 5678', '+84912345678'], ['091.234.5678', '+84912345678'],
    ['091-234-5678', '+84912345678'], ['+84912345678', '+84912345678'], ['0312345678', '+84312345678'],
    ['0512345678', '+84512345678'], ['0712345678', '+84712345678'], ['0812345678', '+84812345678'],
    ['+84387654321', '+84387654321'],
  ])('phone %s is accepted as %s', (value, canonical) => expect(parseRegistrationPhone(value)).toEqual({ value: canonical }));

  // Only mobile prefixes: SMS OTP cannot reach landlines or unassigned prefixes.
  test.each([
    ['', 'MSG01'], [null, 'MSG01'], ['912345678', 'MSG03'], ['09123456789', 'MSG03'], ['0012345678', 'MSG03'],
    ['+12025550123', 'MSG03'], ['84912345678', 'MSG03'], ['09123abc78', 'MSG03'], ['0212345678', 'MSG03'],
    ['+84212345678', 'MSG03'], ['0112345678', 'MSG03'], ['0412345678', 'MSG03'], ['0612345678', 'MSG03'],
  ])('phone %p → %s', (value, error) => expect(parseRegistrationPhone(value)).toEqual({ error }));
});

describe('birth date and gender', () => {
  test.each([['1995-09-05'], ['2026-12-07'], ['1900-01-01'], ['2000-02-29']])('accepts %s', value => {
    expect(parseRegistrationBirthDate(value, NOW)).toEqual({ value });
  });

  test.each([
    ['', 'MSG01'], [undefined, 'MSG01'], ['05/09/1995', 'BIRTH_DATE_INVALID'], ['1995-02-30', 'BIRTH_DATE_INVALID'],
    ['1899-12-31', 'BIRTH_DATE_INVALID'], ['1900-02-29', 'BIRTH_DATE_INVALID'], ['2026-12-08', 'BIRTH_DATE_FUTURE'],
  ])('birth date %p → %s', (value, error) => expect(parseRegistrationBirthDate(value, NOW)).toEqual({ error }));

  test('today follows the Vietnam calendar day', () => {
    const lateEvening = Date.parse('2026-12-07T17:30:00Z'); // 00:30 on 8 Dec in Vietnam
    expect(parseRegistrationBirthDate('2026-12-08', lateEvening)).toEqual({ value: '2026-12-08' });
  });

  test.each([['MALE'], ['FEMALE'], ['OTHER'], ['UNDISCLOSED']])('gender %s', value => {
    expect(parseRegistrationGender(value)).toEqual({ value });
  });
  test.each([['', 'MSG01'], [null, 'MSG01'], ['male', 'GENDER_INVALID'], ['Nam', 'GENDER_INVALID']])('gender %p → %s', (value, error) => {
    expect(parseRegistrationGender(value)).toEqual({ error });
  });
});

describe('name (MSG01 / MSG12)', () => {
  test('each part is checked on its own', () => {
    expect(parseRegistrationName({ familyAndMiddleName: '', givenName: 'Lan2' }))
      .toEqual({ errors: { familyAndMiddleName: 'MSG01', givenName: 'MSG12' } });
  });
  test('the whole name is limited to 50 characters', () => {
    expect(parseRegistrationName({ familyAndMiddleName: 'Nguyễn'.repeat(5), givenName: 'Hoàng'.repeat(5) }))
      .toEqual({ errors: { fullName: 'MSG12' } });
  });
  test('spaces are collapsed and displayName must match', () => {
    expect(parseRegistrationName({ familyAndMiddleName: ' Nguyễn  Thị ', givenName: 'Lan' }).value)
      .toEqual({ familyAndMiddleName: 'Nguyễn Thị', givenName: 'Lan', displayName: 'Nguyễn Thị Lan' });
    expect(() => parseRegistrationName({ familyAndMiddleName: 'Nguyễn', givenName: 'Lan', displayName: 'Khác' }))
      .toThrow(expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' }));
  });
  test('a displayName-only request is checked as the full name', () => {
    expect(parseRegistrationName({ displayName: '  ' })).toEqual({ errors: { fullName: 'MSG01' } });
    expect(parseRegistrationName({ displayName: 'A' })).toEqual({ errors: { fullName: 'MSG12' } });
    expect(parseRegistrationName({ displayName: 'An' })).toEqual({ value: { displayName: 'An' } });
  });
});

describe('validateRegistrationVerification', () => {
  test('returns the normalized command', () => {
    expect(validateRegistrationVerification(verification({ contact: ' LAN@example.test ' }), { now: NOW })).toEqual({
      challengeId: CHALLENGE_ID, channel: 'EMAIL', contact: 'lan@example.test', purpose: 'REGISTER', code: '123456',
      policyVersions: { terms: 't1', privacy: 'p1' }, familyAndMiddleName: 'Nguyễn Thị', givenName: 'Lan',
      displayName: 'Nguyễn Thị Lan', birthDate: '1995-09-05', gender: 'FEMALE',
      secondaryContact: { channel: 'PHONE', contact: '+84912345678' }
    });
  });

  test('reports every wrong field at once', () => {
    expect(fieldErrorsOf(() => validateRegistrationVerification(verification({
      familyAndMiddleName: ' ', givenName: '', birthDate: '', gender: '', contact: '', code: '',
      policyVersions: undefined, secondaryContact: { channel: 'PHONE', contact: '' }
    }), { now: NOW }))).toEqual({ status: 422, code: 'VALIDATION_FAILED', fieldErrors: {
      familyAndMiddleName: 'MSG01', givenName: 'MSG01', birthDate: 'MSG01', gender: 'MSG01',
      email: 'MSG01', phone: 'MSG01', code: 'MSG01', agreement: 'MSG01'
    } });
  });

  test.each([
    ['an unknown key', { password: 'x' }],
    ['a bad challenge id', { challengeId: 'nope' }],
    ['a missing second contact', { secondaryContact: undefined }],
    ['a second contact on the same channel', { secondaryContact: { channel: 'EMAIL', contact: 'b@example.test' } }],
    ['extra keys in the second contact', { secondaryContact: { channel: 'PHONE', contact: '0912345678', state: 'VERIFIED' } }],
  ])('refuses %s without field errors', (_, overrides) => {
    const result = fieldErrorsOf(() => validateRegistrationVerification(verification(overrides), { now: NOW }));
    expect(result).toEqual({ status: 422, code: 'VALIDATION_FAILED', fieldErrors: undefined });
  });
});

describe('validateRegistrationChallenge', () => {
  test('accepts an optional second contact and canonicalizes both', () => {
    expect(validateRegistrationChallenge({ channel: 'PHONE', contact: '0912 345 678', purpose: 'REGISTER',
      secondaryContact: { channel: 'EMAIL', contact: 'Lan@Example.test' } })).toEqual({
      channel: 'PHONE', contact: '+84912345678', purpose: 'REGISTER',
      secondaryContact: { channel: 'EMAIL', contact: 'lan@example.test' }
    });
    expect(validateRegistrationChallenge({ channel: 'EMAIL', contact: 'lan@example.test', purpose: 'REGISTER' }))
      .toEqual({ channel: 'EMAIL', contact: 'lan@example.test', purpose: 'REGISTER' });
  });

  test('names each wrong contact field', () => {
    expect(fieldErrorsOf(() => validateRegistrationChallenge({ channel: 'EMAIL', contact: 'bad', purpose: 'REGISTER',
      secondaryContact: { channel: 'PHONE', contact: '123' } })).fieldErrors).toEqual({ email: 'MSG02', phone: 'MSG03' });
  });
});
