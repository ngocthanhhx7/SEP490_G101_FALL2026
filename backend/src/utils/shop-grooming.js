import { GROOMING_CATEGORIES } from '../constants/grooming.js';

export function normalizeServiceCategory(value) {
  return typeof value === 'string' ? value.trim() : '';
}

// Single definition of shop grooming services (R3 6.1.1, GBR-52):
// - offers FACILITY and belongs to a grooming category (Vệ sinh / Làm đẹp, trimmed), OR
// - offers FACILITY only and has no category (missing, null, empty or whitespace-only;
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
    { $trim: { input: '$presentation.category' } },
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
