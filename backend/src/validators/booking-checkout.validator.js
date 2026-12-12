import { MAX_BOOKING_VISITS } from '../constants/booking-policy.js';
import { exact, id, instant, fail } from './pet-care.validator.js';
import { pickupSelection } from './pickup.validator.js';
import { parsePreCheckoutCareInstructionsInput } from './visit-care-instructions.validator.js';

export function responsibilityPolicyVersionIdInput(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(value))
    fail('VALIDATION_FAILED', 'Invalid responsibility policy version');
  return value;
}

export function responsibilityPolicyContentHashInput(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value))
    fail('VALIDATION_FAILED', 'Invalid responsibility policy content hash');
  return value;
}

export function bookingCheckoutInput(value) {
  exact(value, ['quoteId', 'visits', 'acceptServicePolicies', 'responsibilityPolicyVersionId', 'careInstructionsConsent', 'careInstructions'], ['quoteId', 'visits', 'acceptServicePolicies']);
  const policyVersion = value.responsibilityPolicyVersionId;
  if (policyVersion !== undefined) responsibilityPolicyVersionIdInput(policyVersion);
  const careConsent = value.careInstructionsConsent;
  if (careConsent !== undefined) {
    exact(careConsent, ['petId', 'petVersion'], ['petId', 'petVersion']);
    id(careConsent.petId);
    if (!Number.isSafeInteger(careConsent.petVersion) || careConsent.petVersion < 0)
      fail('VALIDATION_FAILED', 'Invalid confirmed pet profile version');
  }
  const careInstructions = value.careInstructions !== undefined
    ? parsePreCheckoutCareInstructionsInput(value.careInstructions)
    : undefined;
  id(value.quoteId);
  if (value.acceptServicePolicies !== true) fail('SERVICE_POLICY_CONSENT_REQUIRED', 'Accept the quoted service policies');
  if (!Array.isArray(value.visits) || !value.visits.length || value.visits.length > MAX_BOOKING_VISITS) fail('VALIDATION_FAILED', 'One to sixty visits required');
  const visits = value.visits.map(row => {
    exact(row, ['itemIndex', 'startAt', 'location', 'addressId', 'requestedSitterId', 'matchId', 'bookingMode', 'acceptUnavailableSitter', 'pickup', 'careRequirements'], ['itemIndex', 'startAt', 'location']);
    if (row.careRequirements !== undefined &&
      (typeof row.careRequirements !== 'string' || row.careRequirements.trim().length > 4000))
      fail('VALIDATION_FAILED', 'Care requirements must be text under 4000 characters');
    if (row.bookingMode !== undefined && (!['SYSTEM', 'DIRECT'].includes(row.bookingMode) ||
      (row.bookingMode === 'DIRECT') !== Boolean(row.requestedSitterId))) fail('VALIDATION_FAILED', 'Choose system dispatch or a specific employee');
    if (row.matchId !== undefined) id(row.matchId);
    if (row.requestedSitterId !== undefined) id(row.requestedSitterId);
    if (row.acceptUnavailableSitter !== undefined && (row.acceptUnavailableSitter !== true || !row.requestedSitterId))
      fail('VALIDATION_FAILED', 'Availability consent requires a specific employee');
    if (!Number.isSafeInteger(row.itemIndex) || row.itemIndex < 0 || row.itemIndex > 19 || !['HOME', 'FACILITY', 'OUTDOOR'].includes(row.location))
      fail('VALIDATION_FAILED', 'Invalid visit selection');
    if (row.location !== 'FACILITY') id(row.addressId);
    else if (row.addressId !== undefined) fail('VALIDATION_FAILED', 'Facility location is resolved by the server');
    if (row.pickup !== undefined && row.location !== 'FACILITY') fail('VALIDATION_FAILED', 'Pickup is available only at the shop');
    return { ...row, ...(row.pickup !== undefined ? { pickup: pickupSelection(row.pickup) } : {}),
      ...(row.careRequirements !== undefined ? { careRequirements: row.careRequirements.trim() } : {}),
      startAt: new Date(instant(row.startAt)) };
  });
  return { quoteId: value.quoteId, visits, acceptServicePolicies: true,
    ...(policyVersion === undefined ? {} : { responsibilityPolicyVersionId: policyVersion }),
    ...(careConsent === undefined ? {} : { careInstructionsConsent: careConsent }),
    ...(careInstructions === undefined ? {} : { careInstructions }) };
}

// A website submission groups independent one-pet bookings, not pricing lines.
export function bookingCheckoutBatchInput(value) {
  exact(value, ['bookings'], ['bookings']);
  if (!Array.isArray(value.bookings) || value.bookings.length < 2 || value.bookings.length > 10)
    fail('VALIDATION_FAILED', 'Two to ten bookings required');
  const bookings = value.bookings.map(bookingCheckoutInput);
  const pets = bookings.map(row => row.careInstructionsConsent?.petId?.toLowerCase());
  if (pets.some(pet => !pet) || new Set(pets).size !== pets.length ||
    new Set(bookings.map(row => row.quoteId.toLowerCase())).size !== bookings.length)
    fail('VALIDATION_FAILED', 'Each booking needs its own pet, quote and care confirmation');
  return bookings;
}
