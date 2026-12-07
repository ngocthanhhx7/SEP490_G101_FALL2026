import { GROOMING_CATEGORIES } from '../constants/grooming.js';

// Single definition of shop grooming services (R3 6.1.1, GBR-52):
// - offers FACILITY and belongs to a grooming category (Vệ sinh / Làm đẹp), OR
// - offers FACILITY only and has no category (the Admin form has no category field).
export function isShopGroomingPresentation(presentation) {
  const locations = Array.isArray(presentation?.locations) ? presentation.locations : [];
  const category = typeof presentation?.category === 'string' ? presentation.category.trim() : '';
  return (locations.includes('FACILITY') && GROOMING_CATEGORIES.includes(category))
    || (locations.length === 1 && locations[0] === 'FACILITY' && !category);
}

export function isShopGroomingService(service) {
  return isShopGroomingPresentation(service?.presentation ?? service?.details ?? service);
}

export const SHOP_GROOMING_SERVICE_FILTER = Object.freeze({
  $or: [
    { 'presentation.locations': 'FACILITY', 'presentation.category': { $in: GROOMING_CATEGORIES } },
    {
      'presentation.locations': ['FACILITY'],
      $or: [
        { 'presentation.category': { $exists: false } },
        { 'presentation.category': null },
        { 'presentation.category': '' }
      ]
    }
  ]
});
