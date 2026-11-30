import { AppError } from './app-error.js';

const CONTROL_CHAR_PATTERN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const LETTER_SPACE_PATTERN = /[^\p{L} \t\r\n\u00a0]/u;

export function normalizePersonNamePart(
  value,
  { min = 1, max = 50, lettersOnly = true, field = 'displayName', onInvalid } = {}
) {
  const fail = (reason) => {
    if (typeof onInvalid === 'function') onInvalid(field, reason);
    throw new AppError(422, 'VALIDATION_FAILED', 'Person name is invalid');
  };

  if (typeof value !== 'string' || CONTROL_CHAR_PATTERN.test(value)) {
    fail(typeof value !== 'string' ? 'required' : 'invalid');
  }
  const normalizedNfc = value.normalize('NFC');
  if (lettersOnly && LETTER_SPACE_PATTERN.test(normalizedNfc)) {
    fail('invalid');
  }
  const collapsed = normalizedNfc.replace(/[\s\u00a0]+/gu, ' ').trim();
  if (collapsed.length < min || collapsed.length > max) {
    fail(collapsed.length < min ? 'too_short' : 'too_long');
  }
  return collapsed;
}

export function resolveStructuredPersonName(
  input = {},
  { maxTotal = 50, minTotal = 2, lettersOnly = true, onInvalid } = {}
) {
  const hasStructured =
    input?.familyAndMiddleName !== undefined || input?.givenName !== undefined;

  if (hasStructured) {
    const familyAndMiddleName = normalizePersonNamePart(input.familyAndMiddleName, {
      min: 1,
      max: maxTotal,
      lettersOnly,
      field: 'familyAndMiddleName',
      onInvalid,
    });
    const givenName = normalizePersonNamePart(input.givenName, {
      min: 1,
      max: maxTotal,
      lettersOnly,
      field: 'givenName',
      onInvalid,
    });
    const composed = normalizePersonNamePart(`${familyAndMiddleName} ${givenName}`, {
      min: minTotal,
      max: maxTotal,
      lettersOnly,
      field: 'givenName',
      onInvalid,
    });
    if (input.displayName !== undefined) {
      const normalizedDisplayName = normalizePersonNamePart(input.displayName, {
        min: minTotal,
        max: maxTotal,
        lettersOnly,
        field: 'displayName',
        onInvalid,
      });
      if (normalizedDisplayName !== composed) {
        if (typeof onInvalid === 'function') onInvalid('displayName', 'mismatch');
        throw new AppError(422, 'VALIDATION_FAILED', 'Person name does not match parts');
      }
    }
    return {
      displayName: composed,
      familyAndMiddleName,
      givenName,
      structured: true,
    };
  }

  const displayName = normalizePersonNamePart(input?.displayName, {
    min: minTotal,
    max: maxTotal,
    lettersOnly,
    field: 'displayName',
    onInvalid,
  });
  return {
    displayName,
    familyAndMiddleName: undefined,
    givenName: undefined,
    structured: false,
  };
}
