import {
  composeFullName,
  getDisplayInitials,
  normalizeNamePart,
  resolveInitialSplitName,
  splitFullName,
  validateStructuredName,
} from '../../src/utils/person-name.js';

test('normalizeNamePart and composeFullName normalize spaces and Unicode NFC', () => {
  expect(normalizeNamePart('  Nguyễn\u00a0  Văn  ')).toBe('Nguyễn Văn');
  expect(composeFullName('  Nguyễn   Văn ', ' An  ')).toBe('Nguyễn Văn An');
});

test('splitFullName splits legacy full names into familyAndMiddleName + givenName cleanly', () => {
  expect(splitFullName('Nguyễn Văn An')).toEqual({ familyAndMiddleName: 'Nguyễn Văn', givenName: 'An' });
  expect(splitFullName('An')).toEqual({ familyAndMiddleName: '', givenName: 'An' });
  expect(splitFullName('   ')).toEqual({ familyAndMiddleName: '', givenName: '' });
});

test('resolveInitialSplitName prefers structured fields and falls back to splitting displayName', () => {
  expect(resolveInitialSplitName({
    displayName: 'Ignored Name',
    familyAndMiddleName: 'Trần Thị',
    givenName: 'Bình',
  })).toEqual({ familyAndMiddleName: 'Trần Thị', givenName: 'Bình' });
  expect(resolveInitialSplitName({ displayName: 'Lê Minh Khôi' })).toEqual({
    familyAndMiddleName: 'Lê Minh',
    givenName: 'Khôi',
  });
});

test('validateStructuredName validates required fields, total max length, and letter rules', () => {
  expect(validateStructuredName({ familyAndMiddleName: '', givenName: '' })).toMatchObject({
    valid: false,
    errors: {
      familyAndMiddleName: 'Vui lòng nhập họ và tên đệm.',
      givenName: 'Vui lòng nhập tên.',
    },
  });

  expect(
    validateStructuredName(
      { familyAndMiddleName: 'Nguyễn 123', givenName: 'An' },
      { maxTotal: 50, lettersOnly: true }
    )
  ).toMatchObject({
    valid: false,
    errors: {
      familyAndMiddleName: 'Họ và tên đệm chỉ gồm chữ cái và khoảng trắng.',
    },
  });

  expect(
    validateStructuredName(
      { familyAndMiddleName: 'A'.repeat(30), givenName: 'B'.repeat(25) },
      { maxTotal: 50 }
    )
  ).toMatchObject({
    valid: false,
    errors: {
      givenName: 'Họ và tên không được dài quá 50 ký tự.',
    },
  });

  expect(
    validateStructuredName(
      { familyAndMiddleName: '  Nguyễn   Thị ', givenName: ' Lan ' },
      { maxTotal: 50, lettersOnly: true }
    )
  ).toEqual({
    familyAndMiddleName: 'Nguyễn Thị',
    givenName: 'Lan',
    fullName: 'Nguyễn Thị Lan',
    errors: {},
    valid: true,
  });
});

test('getDisplayInitials extracts only letter initials and ignores parenthetical suffixes like (Demo)', () => {
  expect(getDisplayInitials('Nguyễn An')).toBe('NA');
  expect(getDisplayInitials('Nhân viên Điều phối (Demo)')).toBe('ĐP');
  expect(getDisplayInitials('Nguyễn Minh Châu (Demo)')).toBe('MC');
  expect(getDisplayInitials('(Demo)')).toBe('D');
  expect(getDisplayInitials('   ')).toBe('?');
  expect(getDisplayInitials('123')).toBe('?');
});
