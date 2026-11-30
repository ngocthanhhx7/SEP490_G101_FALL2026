import { expect, test } from '@jest/globals';
import {
  normalizePersonNamePart,
  resolveStructuredPersonName,
} from '../../src/utils/person-name.js';

test('resolves split familyAndMiddleName and givenName into normalized displayName', () => {
  expect(
    resolveStructuredPersonName(
      { familyAndMiddleName: '  Nguyễn   Văn ', givenName: ' An ' },
      { maxTotal: 50, lettersOnly: true }
    )
  ).toEqual({
    displayName: 'Nguyễn Văn An',
    familyAndMiddleName: 'Nguyễn Văn',
    givenName: 'An',
    structured: true,
  });
});

test('accepts matching composed displayName alongside split parts and rejects mismatches', () => {
  expect(
    resolveStructuredPersonName({
      familyAndMiddleName: 'Trần Thị',
      givenName: 'Mai',
      displayName: 'Trần   Thị  Mai',
    })
  ).toEqual({
    displayName: 'Trần Thị Mai',
    familyAndMiddleName: 'Trần Thị',
    givenName: 'Mai',
    structured: true,
  });

  expect(() =>
    resolveStructuredPersonName({
      familyAndMiddleName: 'Trần Thị',
      givenName: 'Mai',
      displayName: 'Người Khác',
    })
  ).toThrow(expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' }));
});

test('supports legacy displayName-only callers without forcing structured metadata', () => {
  expect(
    resolveStructuredPersonName({ displayName: '  Lê   Hoàng  ' })
  ).toEqual({
    displayName: 'Lê Hoàng',
    familyAndMiddleName: undefined,
    givenName: undefined,
    structured: false,
  });
});

test('rejects invalid control characters, excessive length, and non-letters when required', () => {
  expect(() => normalizePersonNamePart('1234', { lettersOnly: true })).toThrow(
    expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' })
  );
  expect(() => normalizePersonNamePart('An\u0007', { lettersOnly: false })).toThrow(
    expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' })
  );
  expect(() =>
    resolveStructuredPersonName(
      { familyAndMiddleName: 'A'.repeat(30), givenName: 'B'.repeat(25) },
      { maxTotal: 50 }
    )
  ).toThrow(expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' }));
});
