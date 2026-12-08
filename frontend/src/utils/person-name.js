export function normalizeNamePart(value) {
  if (typeof value !== 'string') return '';
  return value.normalize('NFC').replace(/[\s\u00a0]+/gu, ' ').trim();
}

export function composeFullName(familyAndMiddleName, givenName) {
  const parts = [normalizeNamePart(familyAndMiddleName), normalizeNamePart(givenName)].filter(Boolean);
  return parts.join(' ');
}

export function splitFullName(displayName) {
  const normalized = normalizeNamePart(displayName);
  if (!normalized) return { familyAndMiddleName: '', givenName: '' };
  const tokens = normalized.split(' ').filter(Boolean);
  if (tokens.length === 1) {
    return { familyAndMiddleName: '', givenName: tokens[0] };
  }
  return {
    familyAndMiddleName: tokens.slice(0, -1).join(' '),
    givenName: tokens[tokens.length - 1],
  };
}

export function resolveInitialSplitName(source) {
  const family = normalizeNamePart(source?.familyAndMiddleName);
  const given = normalizeNamePart(source?.givenName);
  if (family || given) {
    return { familyAndMiddleName: family, givenName: given };
  }
  return splitFullName(source?.displayName);
}

export function getDisplayInitials(displayName) {
  if (typeof displayName !== 'string') return '?';
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  // Prefer words starting with a Unicode letter so parenthetical tags like "(Demo)" do not pollute initials.
  const letterWords = parts.filter(part => /^\p{L}/u.test(part));
  const source = letterWords.length ? letterWords : parts;
  const initials = source
    .slice(-2)
    .map(part => part.match(/\p{L}/u)?.[0]?.toLocaleUpperCase('vi-VN') ?? '')
    .join('');
  return initials || '?';
}

export function validateStructuredName(input, { maxTotal = 50, lettersOnly = false } = {}) {
  const rawFamily = typeof input?.familyAndMiddleName === 'string' ? input.familyAndMiddleName : '';
  const rawGiven = typeof input?.givenName === 'string' ? input.givenName : '';
  const family = normalizeNamePart(rawFamily);
  const given = normalizeNamePart(rawGiven);
  const errors = {};
  const hasControlChars = (value) => /[\u0000-\u001f\u007f]/.test(value);
  const hasNonLetters = (value) => /[^\p{L} ]/u.test(value);

  if (!family) {
    errors.familyAndMiddleName = 'Vui lòng nhập họ và tên đệm.';
  } else if (hasControlChars(rawFamily)) {
    errors.familyAndMiddleName = 'Họ và tên đệm chứa ký tự không hợp lệ.';
  } else if (lettersOnly && hasNonLetters(family)) {
    errors.familyAndMiddleName = 'Họ và tên đệm chỉ gồm chữ cái và khoảng trắng.';
  }

  if (!given) {
    errors.givenName = 'Vui lòng nhập tên.';
  } else if (hasControlChars(rawGiven)) {
    errors.givenName = 'Tên chứa ký tự không hợp lệ.';
  } else if (lettersOnly && hasNonLetters(given)) {
    errors.givenName = 'Tên chỉ gồm chữ cái và khoảng trắng.';
  }

  const fullName = composeFullName(family, given);
  if (!errors.familyAndMiddleName && !errors.givenName) {
    if (fullName.length < 2) {
      errors.givenName = 'Họ và tên cần ít nhất 2 ký tự.';
    } else if (fullName.length > maxTotal) {
      errors.givenName = `Họ và tên không được dài quá ${maxTotal} ký tự.`;
    }
  }

  return {
    familyAndMiddleName: family,
    givenName: given,
    fullName,
    errors,
    valid: Object.keys(errors).length === 0,
  };
}
