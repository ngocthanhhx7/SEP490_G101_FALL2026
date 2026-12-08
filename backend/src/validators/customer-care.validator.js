import { exact, fail, number } from './pet-care.validator.js';

export const CARE_PROFILE_KEYS = ['feeding', 'handling', 'careRequirements', 'health', 'allergies', 'medication', 'vaccination', 'emergencyContact', 'veterinaryContact'];

export function addressContactInput(body, { requirePhone = false, requireName = false } = {}) {
  const result = {};
  for (const key of ['contactName', 'contactPhone']) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== 'string') fail('VALIDATION_FAILED', 'Invalid address contact');
    const value = body[key].trim();
    if (value.length > (key === 'contactName' ? 100 : 20)
      || /[\x00-\x1f\x7f]/.test(value)) fail('VALIDATION_FAILED', 'Invalid address contact');
    result[key] = value;
  }
  if (result.contactPhone && !/^(?:0|\+84)[35789]\d{8}$/.test(result.contactPhone))
    fail('VALIDATION_FAILED', 'Invalid contact phone');
  if (requirePhone && !result.contactPhone) fail('VALIDATION_FAILED', 'Contact phone required');
  if (requireName && !result.contactName) fail('VALIDATION_FAILED', 'Contact name required');
  return result;
}

export function careProfileInput(body) {
  const result = {};
  if (body.ageMonths !== undefined) result.ageMonths = number(body.ageMonths, 0, 600, true);
  if (body.sex !== undefined) {
    if (!['MALE', 'FEMALE', 'UNKNOWN'].includes(body.sex)) fail('VALIDATION_FAILED', 'Invalid sex');
    result.sex = body.sex;
  }
  if (body.careProfile !== undefined) {
    exact(body.careProfile, CARE_PROFILE_KEYS);
    result.careProfile = {};
    for (const [key, field] of Object.entries(body.careProfile)) {
      exact(field, ['status', 'value'], ['status']);
      if (!['KNOWN', 'UNKNOWN', 'NOT_PROVIDED'].includes(field.status)) fail('VALIDATION_FAILED', 'Invalid care status');
      if (field.status === 'KNOWN') {
        if (typeof field.value !== 'string' || !field.value.trim() || field.value.length > 2000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(field.value))
          fail('VALIDATION_FAILED', 'Care information required');
        result.careProfile[key] = { status: field.status, value: field.value.trim() };
      } else {
        if (field.value !== undefined && field.value !== '') fail('VALIDATION_FAILED', 'Unknown care information cannot have a value');
        result.careProfile[key] = { status: field.status };
      }
    }
  }
  return result;
}
