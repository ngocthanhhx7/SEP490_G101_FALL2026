import { describe, expect, test } from '@jest/globals';
import { BIRTH_DATE_MESSAGES, formatBirthDateTyping, parseBirthDateInput, vietnamToday } from '../../src/utils/birth-date.js';

const today = '2026-12-07';

test('messages follow the approved wording', () => {
  expect(BIRTH_DATE_MESSAGES).toEqual({
    required: 'Trường này là bắt buộc.',
    invalid: 'Ngày sinh không hợp lệ.',
    future: 'Ngày sinh không được sau ngày hôm nay.'
  });
});

describe('parseBirthDateInput', () => {
  test.each([
    ['05/09/1995', '1995-09-05'],
    [' 29/02/2000 ', '2000-02-29'],
    ['07/12/2026', '2026-12-07'],
    ['01/01/1900', '1900-01-01'],
  ])('accepts %s as %s', (input, value) => {
    expect(parseBirthDateInput(input, { today })).toEqual({ value });
  });

  test.each([
    ['', BIRTH_DATE_MESSAGES.required],
    [undefined, BIRTH_DATE_MESSAGES.required],
    ['5/9/1995', BIRTH_DATE_MESSAGES.invalid],
    ['1995-09-05', BIRTH_DATE_MESSAGES.invalid],
    ['31/12/1899', BIRTH_DATE_MESSAGES.invalid],
    ['31/04/1995', BIRTH_DATE_MESSAGES.invalid],
    ['29/02/1900', BIRTH_DATE_MESSAGES.invalid],
    ['00/01/1995', BIRTH_DATE_MESSAGES.invalid],
    ['01/13/1995', BIRTH_DATE_MESSAGES.invalid],
    ['08/12/2026', BIRTH_DATE_MESSAGES.future],
  ])('rejects %p', (input, error) => {
    expect(parseBirthDateInput(input, { today })).toEqual({ error });
  });
});

test('formatBirthDateTyping inserts slashes while digits are typed', () => {
  expect(formatBirthDateTyping('0')).toBe('0');
  expect(formatBirthDateTyping('059')).toBe('05/9');
  expect(formatBirthDateTyping('05091995')).toBe('05/09/1995');
  expect(formatBirthDateTyping('05/09/1995')).toBe('05/09/1995');
  expect(formatBirthDateTyping('0509199512')).toBe('05/09/1995');
});

test('vietnamToday uses the Asia/Ho_Chi_Minh calendar day', () => {
  expect(vietnamToday(Date.parse('2026-12-07T17:30:00Z'))).toBe('2026-12-08');
  expect(vietnamToday(Date.parse('2026-12-07T16:59:00Z'))).toBe('2026-12-07');
});
