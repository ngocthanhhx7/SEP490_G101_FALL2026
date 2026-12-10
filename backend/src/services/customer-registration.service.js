import { AppError } from '../utils/app-error.js';
import { normalizePersonNamePart, resolveStructuredPersonName } from '../utils/person-name.js';
import { identityModels } from '../models/identity.model.js';
import { userModel as createUserModel } from '../models/user.model.js';
import { OWNING_CONTACT_STATES } from '../constants/contact-states.js';
import { createSecondaryClaim, releaseSecondaryClaims } from './secondary-contact-claims.service.js';
import {
  CONTACT_FIELDS,
  parseRegistrationBirthDate,
  parseRegistrationGender,
  registrationFieldsError
} from '../validators/customer-registration.validator.js';

function registrationInvalid(field, reason) {
  if (reason === 'invalid' || reason === 'too_short' || reason === 'too_long') {
    const errorField = field === 'displayName' ? 'fullName' : field;
    throw new AppError(422, 'VALIDATION_FAILED', 'Registration details are invalid', {
      fieldErrors: { [errorField]: 'MSG12' }
    });
  }
  throw new AppError(422, 'VALIDATION_FAILED', 'Registration details are invalid');
}

export function normalizeCustomerDisplayName(value) {
  return normalizePersonNamePart(value, {
    min: 2,
    max: 50,
    lettersOnly: true,
    onInvalid: registrationInvalid
  });
}

function contactTaken(fields) {
  return new AppError(409, 'CONTACT_ALREADY_LINKED', 'Contact verification could not be completed', {
    fieldErrors: Object.fromEntries(fields.map(field => [field, 'MSG05']))
  });
}

function isContactUniqueConflict(error) {
  return error?.code === 11000 && error?.keyPattern?.channel === 1 && error?.keyPattern?.lookupKey === 1;
}

export function createCustomerRegistrationHandler({ connection, User, models = identityModels(connection),
  sessionService, contactCrypto, registrationPolicyService, clock = Date.now } = {}) {
  const userStore = User ?? createUserModel(connection);
  if (typeof sessionService?.issueInTransaction !== 'function'
    || typeof contactCrypto?.encrypt !== 'function' || typeof registrationPolicyService?.validateAndBuildReceipt !== 'function' || typeof clock !== 'function'
    || typeof models?.Contact?.findOne !== 'function') {
    throw new TypeError('Customer registration dependencies are required');
  }

  return async function registerVerifiedCustomer({
    channel,
    canonicalValue,
    contactLookup,
    displayName,
    familyAndMiddleName,
    givenName,
    birthDate,
    gender,
    secondaryContact,
    policyVersions,
    session: mongoSession,
    now = clock()
  } = {}) {
    const resolvedName = resolveStructuredPersonName(
      { displayName, familyAndMiddleName, givenName },
      { maxTotal: 50, minTotal: 2, lettersOnly: true, onInvalid: registrationInvalid }
    );
    if (!['EMAIL', 'PHONE'].includes(channel) || typeof canonicalValue !== 'string' || !canonicalValue
      || typeof contactLookup !== 'string' || !contactLookup || !mongoSession) {
      throw new AppError(422, 'VALIDATION_FAILED', 'Registration details are invalid');
    }
    // The controller has checked these already; re-check what is stored on the account.
    const profileErrors = {};
    const birth = birthDate === undefined ? null : parseRegistrationBirthDate(birthDate, now);
    if (birth?.error) profileErrors.birthDate = birth.error;
    const genderValue = gender === undefined ? null : parseRegistrationGender(gender);
    if (genderValue?.error) profileErrors.gender = genderValue.error;
    if (Object.keys(profileErrors).length) throw registrationFieldsError(profileErrors);
    if (secondaryContact !== undefined && (!Object.hasOwn(CONTACT_FIELDS, secondaryContact?.channel)
      || secondaryContact.channel === channel || typeof secondaryContact.canonicalValue !== 'string'
      || !secondaryContact.canonicalValue || typeof secondaryContact.contactLookup !== 'string' || !secondaryContact.contactLookup)) {
      throw new AppError(422, 'VALIDATION_FAILED', 'Registration details are invalid');
    }

    const policyConsents = await registrationPolicyService.validateAndBuildReceipt({ policyVersions, session: mongoSession, now });
    // Only an owned value blocks (MSG05); another customer's unproven second contact does not.
    const owningStates = { $in: [...OWNING_CONTACT_STATES] };
    const taken = [];
    if (await models.Contact.findOne({ channel, lookupKey: contactLookup, state: owningStates })
      .session(mongoSession).lean()) taken.push(CONTACT_FIELDS[channel]);
    if (secondaryContact && await models.Contact.findOne({ channel: secondaryContact.channel,
      lookupKey: secondaryContact.contactLookup, state: owningStates }).session(mongoSession).lean()) {
      taken.push(CONTACT_FIELDS[secondaryContact.channel]);
    }
    if (taken.length) throw contactTaken(taken);

    let user;
    try {
      [user] = await userStore.create([{
        displayName: resolvedName.displayName,
        ...(resolvedName.structured
          ? { familyAndMiddleName: resolvedName.familyAndMiddleName, givenName: resolvedName.givenName }
          : {}),
        roles: ['CUSTOMER'],
        state: 'ACTIVE',
        authEpoch: 0,
        version: 0,
        synthetic: false,
        policyConsents,
        ...(birth ? { birthDate: birth.value } : {}),
        ...(genderValue ? { gender: genderValue.value } : {}),
      }], { session: mongoSession });
      await models.Contact.create([{
        userId: user._id,
        channel,
        canonicalCiphertext: contactCrypto.encrypt(canonicalValue),
        lookupKey: contactLookup,
        state: 'VERIFIED',
        verifiedAt: new Date(now),
      }], { session: mongoSession });
      // The registering customer now owns the value, so earlier sign-up claims on it end.
      await releaseSecondaryClaims(models.Contact, { channel, lookupKey: contactLookup }, mongoSession);
      if (secondaryContact) {
        try {
          await createSecondaryClaim(models.Contact, {
            userId: user._id,
            channel: secondaryContact.channel,
            lookupKey: secondaryContact.contactLookup,
            canonicalCiphertext: contactCrypto.encrypt(secondaryContact.canonicalValue)
          }, mongoSession);
        } catch (error) {
          // Someone came to own the second value after the check above.
          if (isContactUniqueConflict(error)) throw contactTaken([CONTACT_FIELDS[secondaryContact.channel]]);
          throw error;
        }
      }
      const issuedSession = await sessionService.issueInTransaction(user, mongoSession, { rememberDevice: false });
      return Object.freeze({ session: issuedSession });
    } catch (error) {
      if (isContactUniqueConflict(error)) throw contactTaken([CONTACT_FIELDS[channel]]);
      throw error;
    }
  };
}
