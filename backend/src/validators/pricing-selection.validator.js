import { exact, id, number, fail } from './pet-care.validator.js';

export function validatePricingSelection(body, { maxPets = 1 } = {}) {
  exact(body, ['serviceId', 'petIds', 'durationMinutes', 'visitCount', 'dayCount', 'distanceMeters'], ['serviceId', 'petIds', 'durationMinutes']);
  id(body.serviceId);
  number(body.durationMinutes, 1, 1440, true);
  number(body.visitCount ?? 1, 1, 60, true);
  if (body.dayCount !== undefined) number(body.dayCount, 1, 60, true);
  if (body.distanceMeters !== undefined) number(body.distanceMeters, 1, 1000000, true);
  if (!Array.isArray(body.petIds) || !body.petIds.length || body.petIds.length > maxPets ||
    new Set(body.petIds.map(value => String(value).toLowerCase())).size !== body.petIds.length)
    fail('VALIDATION_FAILED', maxPets === 1 ? 'Exactly one owned pet is required per booking' : 'Unique owned pets required');
  body.petIds.forEach(id);
  return { ...body, visitCount: body.visitCount ?? 1 };
}

export function assertSingleBookingPet(selections) {
  const uniquePets = new Set(selections.flatMap(selection => selection.petIds.map(value => String(value).toLowerCase())));
  if (uniquePets.size !== 1)
    fail('VALIDATION_FAILED', 'Exactly one owned pet is required per booking');
}

export function assertSingleBookingService(selections) {
  if (new Set(selections.map(selection => String(selection.serviceId).toLowerCase())).size !== 1)
    fail('VALIDATION_FAILED', 'Exactly one service is required per online booking');
}
