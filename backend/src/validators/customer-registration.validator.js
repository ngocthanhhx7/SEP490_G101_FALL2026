import { REGISTRATION_CHALLENGE_KEYS, REGISTRATION_VERIFICATION_KEYS } from '../constants/auth-fields.js';
import { AppError } from '../utils/app-error.js';
import { isMailbox } from '../utils/mailbox.js';
import { normalizePersonNamePart } from '../utils/person-name.js';
import { vietnamDate } from '../utils/vietnam-date.js';

// Customer registration (UC-01) field checks. Every wrong field is reported at
// once under error.fieldErrors, keyed by the form field and valued with a code
// the client turns into its message:
//   MSG01 required · MSG02 email format · MSG03 phone (10 digits, starting with 0)
//   MSG12 name (2–50 letters and spaces) · BIRTH_DATE_INVALID · BIRTH_DATE_FUTURE
//   GENDER_INVALID · OTP_FORMAT (not six digits)
// Contact ownership (MSG05) needs the database and stays in the OTP service.

export const REGISTRATION_GENDERS = Object.freeze(['MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED']);
export const CONTACT_FIELDS = Object.freeze({ EMAIL: 'email', PHONE: 'phone' });

const NAME_MAX = 50;
const NAME_MIN_TOTAL = 2;
const EARLIEST_BIRTH_YEAR = 1900;
const OTP_CODE = /^\d{6}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isPlainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isBlank = value => value === undefined || value === null || (typeof value === 'string' && !value.trim());

function invalidRequest(message) {
  return new AppError(422, 'VALIDATION_FAILED', message);
}

export function registrationFieldsError(fieldErrors, message = 'Registration details are invalid') {
  return new AppError(422, 'VALIDATION_FAILED', message, { fieldErrors });
}

/** Email: trimmed, lower-cased, at most 254 characters. */
export function parseRegistrationEmail(value) {
  if (isBlank(value)) return { error: 'MSG01' };
  if (typeof value !== 'string') return { error: 'MSG02' };
  const email = value.trim().toLowerCase();
  return isMailbox(email) ? { value: email } : { error: 'MSG02' };
}

/**
 * Phone: a Vietnamese mobile number of 10 digits starting with 03, 05, 07, 08 or 09
 * (MSG03), the numbers SMS OTP can reach; the counter and the SMS sender accept the
 * same prefixes. Spaces, dots, hyphens and brackets are ignored; the +84 form the web
 * client sends is the same number. The stored value is E.164 (+84 and nine digits).
 */
export function parseRegistrationPhone(value) {
  if (isBlank(value)) return { error: 'MSG01' };
  if (typeof value !== 'string' || value.length > 32) return { error: 'MSG03' };
  const compact = value.trim().replace(/[\s.()-]/g, '');
  if (/^0[35789]\d{8}$/.test(compact)) return { value: `+84${compact.slice(1)}` };
  if (/^\+84[35789]\d{8}$/.test(compact)) return { value: compact };
  return { error: 'MSG03' };
}

export function parseRegistrationContact(channel, value) {
  if (channel === 'EMAIL') return parseRegistrationEmail(value);
  if (channel === 'PHONE') return parseRegistrationPhone(value);
  return { error: 'INVALID_CHANNEL' };
}

/** Birth date as YYYY-MM-DD: a real calendar day from 1900 up to today in Vietnam. */
export function parseRegistrationBirthDate(value, now) {
  if (isBlank(value)) return { error: 'MSG01' };
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) return { error: 'BIRTH_DATE_INVALID' };
  const text = value.trim();
  const [year, month, day] = text.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < EARLIEST_BIRTH_YEAR || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return { error: 'BIRTH_DATE_INVALID' };
  }
  if (text > vietnamDate(now)) return { error: 'BIRTH_DATE_FUTURE' };
  return { value: text };
}

export function parseRegistrationGender(value) {
  if (isBlank(value)) return { error: 'MSG01' };
  return REGISTRATION_GENDERS.includes(value) ? { value } : { error: 'GENDER_INVALID' };
}

function namePart(value) {
  if (isBlank(value)) return { error: 'MSG01' };
  try {
    return { value: normalizePersonNamePart(value, { min: 1, max: NAME_MAX, lettersOnly: true }) };
  } catch {
    return { error: 'MSG12' };
  }
}

/**
 * Family-and-middle name and given name, each checked on its own; the whole name
 * (both parts and one space) must also be 2–50 characters. A client that sends
 * only displayName (the older one-box form) has it checked as the full name.
 */
export function parseRegistrationName({ familyAndMiddleName, givenName, displayName }) {
  if (familyAndMiddleName === undefined && givenName === undefined && displayName !== undefined) {
    if (isBlank(displayName)) return { errors: { fullName: 'MSG01' } };
    try {
      return { value: { displayName: normalizePersonNamePart(displayName, { min: NAME_MIN_TOTAL, max: NAME_MAX, lettersOnly: true }) } };
    } catch {
      return { errors: { fullName: 'MSG12' } };
    }
  }
  const errors = {};
  const family = namePart(familyAndMiddleName);
  const given = namePart(givenName);
  if (family.error) errors.familyAndMiddleName = family.error;
  if (given.error) errors.givenName = given.error;
  if (family.error || given.error) return { errors };
  const composed = `${family.value} ${given.value}`;
  if (composed.length < NAME_MIN_TOTAL || composed.length > NAME_MAX) return { errors: { fullName: 'MSG12' } };
  if (displayName !== undefined) {
    const sent = typeof displayName === 'string' ? displayName.normalize('NFC').replace(/\s+/gu, ' ').trim() : null;
    if (sent !== composed) throw invalidRequest('Person name does not match parts');
  }
  return { value: { familyAndMiddleName: family.value, givenName: given.value, displayName: composed } };
}

function addContactErrors(errors, channel, result) {
  if (result.error) errors[CONTACT_FIELDS[channel]] = result.error;
}

function secondaryShape(secondaryContact, primaryChannel) {
  if (!isPlainObject(secondaryContact)
    || Object.keys(secondaryContact).some(key => key !== 'channel' && key !== 'contact')
    || !Object.hasOwn(CONTACT_FIELDS, secondaryContact.channel)
    || secondaryContact.channel === primaryChannel) {
    throw invalidRequest('Secondary contact must use the other channel');
  }
}

/**
 * POST /otp-challenges with purpose REGISTER. secondaryContact is optional here
 * so that it can be checked before a code is sent; the verification requires it.
 */
export function validateRegistrationChallenge(body) {
  if (!isPlainObject(body) || Object.keys(body).some(key => !REGISTRATION_CHALLENGE_KEYS.has(key))
    || body.purpose !== 'REGISTER' || !Object.hasOwn(CONTACT_FIELDS, body.channel)) {
    throw invalidRequest('OTP request is invalid');
  }
  const errors = {};
  const primary = parseRegistrationContact(body.channel, body.contact);
  addContactErrors(errors, body.channel, primary);
  let secondary;
  if (body.secondaryContact !== undefined) {
    secondaryShape(body.secondaryContact, body.channel);
    secondary = parseRegistrationContact(body.secondaryContact.channel, body.secondaryContact.contact);
    addContactErrors(errors, body.secondaryContact.channel, secondary);
  }
  if (Object.keys(errors).length) throw registrationFieldsError(errors, 'OTP request is invalid');
  return {
    channel: body.channel,
    contact: primary.value,
    purpose: 'REGISTER',
    ...(secondary ? { secondaryContact: { channel: body.secondaryContact.channel, contact: secondary.value } } : {})
  };
}

/**
 * POST /otp-verifications (REGISTER). Malformed requests (unknown keys, a bad
 * challenge id, a missing secondary contact object) are refused without field
 * errors; every field the customer fills in gets its own code.
 */
export function validateRegistrationVerification(body, { now = Date.now() } = {}) {
  if (!isPlainObject(body) || Object.keys(body).some(key => !REGISTRATION_VERIFICATION_KEYS.has(key))
    || body.purpose !== 'REGISTER' || !Object.hasOwn(CONTACT_FIELDS, body.channel)
    || typeof body.challengeId !== 'string' || !UUID.test(body.challengeId)) {
    throw invalidRequest('OTP verification request is invalid');
  }
  secondaryShape(body.secondaryContact, body.channel);

  const errors = {};
  const name = parseRegistrationName(body);
  Object.assign(errors, name.errors);
  const birthDate = parseRegistrationBirthDate(body.birthDate, now);
  if (birthDate.error) errors.birthDate = birthDate.error;
  const gender = parseRegistrationGender(body.gender);
  if (gender.error) errors.gender = gender.error;
  const primary = parseRegistrationContact(body.channel, body.contact);
  addContactErrors(errors, body.channel, primary);
  const secondary = parseRegistrationContact(body.secondaryContact.channel, body.secondaryContact.contact);
  addContactErrors(errors, body.secondaryContact.channel, secondary);
  if (isBlank(body.code)) errors.code = 'MSG01';
  else if (typeof body.code !== 'string' || !OTP_CODE.test(body.code)) errors.code = 'OTP_FORMAT';
  if (!isPlainObject(body.policyVersions)) errors.agreement = 'MSG01';
  if (Object.keys(errors).length) throw registrationFieldsError(errors);

  return {
    challengeId: body.challengeId,
    channel: body.channel,
    contact: primary.value,
    purpose: 'REGISTER',
    code: body.code,
    policyVersions: body.policyVersions,
    ...name.value,
    birthDate: birthDate.value,
    gender: gender.value,
    secondaryContact: { channel: body.secondaryContact.channel, contact: secondary.value }
  };
}
