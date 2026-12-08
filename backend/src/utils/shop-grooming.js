import { GROOMING_CATEGORIES } from '../constants/grooming.js';

// Shared whitespace set used by both JS normalization and MongoDB $trim:
// all 25 ECMA-262 WhiteSpace + LineTerminator code points (including NBSP U+00A0,
// BOM U+FEFF, U+2028, U+2029 and Unicode Zs), intentionally excluding U+0000
// (which MongoDB's default $trim strips while JS String.prototype.trim does not).
export const SERVICE_CATEGORY_TRIM_CHARS =
  '\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';

const ESCAPED_TRIM_CHARS = SERVICE_CATEGORY_TRIM_CHARS.replace(/[\\\]^-]/g, '\\$&');
const SERVICE_CATEGORY_TRIM_RE = new RegExp(`^[${ESCAPED_TRIM_CHARS}]+|[${ESCAPED_TRIM_CHARS}]+$`, 'g');

export function normalizeServiceCategory(value) {
  return typeof value === 'string' ? value.replace(SERVICE_CATEGORY_TRIM_RE, '') : '';
}

// Single definition of shop grooming services (R3 6.1.1, GBR-52):
// - offers FACILITY and belongs to a grooming category (Vệ sinh / Làm đẹp, normalized), OR
// - offers FACILITY only and has no category (missing, null, empty or whitespace/BOM-only;
//   the Admin form has no category field).
export function isShopGroomingPresentation(presentation) {
  const locations = Array.isArray(presentation?.locations) ? presentation.locations : [];
  const category = normalizeServiceCategory(presentation?.category);
  return (locations.includes('FACILITY') && GROOMING_CATEGORIES.includes(category))
    || (locations.length === 1 && locations[0] === 'FACILITY' && !category);
}

export function isShopGroomingService(service) {
  return isShopGroomingPresentation(service?.presentation ?? service?.details ?? service);
}

const TRIMMED_CATEGORY_EXPR = Object.freeze({
  $cond: [
    { $eq: [{ $type: '$presentation.category' }, 'string'] },
    { $trim: { input: '$presentation.category', chars: SERVICE_CATEGORY_TRIM_CHARS } },
    ''
  ]
});

export const SHOP_GROOMING_SERVICE_FILTER = Object.freeze({
  $or: [
    {
      'presentation.locations': 'FACILITY',
      $expr: { $in: [TRIMMED_CATEGORY_EXPR, GROOMING_CATEGORIES] }
    },
    {
      'presentation.locations': ['FACILITY'],
      $expr: { $eq: [TRIMMED_CATEGORY_EXPR, ''] }
    }
  ]
});
