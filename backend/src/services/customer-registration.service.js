import { AppError } from '../utils/app-error.js';
import { normalizePersonNamePart, resolveStructuredPersonName } from '../utils/person-name.js';
import { identityModels } from '../models/identity.model.js';
import { userModel as createUserModel } from '../models/user.model.js';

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

    const policyConsents = await registrationPolicyService.validateAndBuildReceipt({ policyVersions, session: mongoSession, now });
    const existing = await models.Contact.findOne({ channel, lookupKey: contactLookup,
      state: { $in: ['VERIFIED', 'UNVERIFIED'] } })
      .session(mongoSession).lean();
    if (existing) {
      throw new AppError(409, 'CONTACT_ALREADY_LINKED', 'Contact verification could not be completed');
    }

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
      }], { session: mongoSession });
      await models.Contact.create([{
        userId: user._id,
        channel,
        canonicalCiphertext: contactCrypto.encrypt(canonicalValue),
        lookupKey: contactLookup,
        state: 'VERIFIED',
        verifiedAt: new Date(now),
      }], { session: mongoSession });
      const issuedSession = await sessionService.issueInTransaction(user, mongoSession, { rememberDevice: false });
      return Object.freeze({ session: issuedSession });
    } catch (error) {
      if (isContactUniqueConflict(error)) {
        throw new AppError(409, 'CONTACT_ALREADY_LINKED', 'Contact verification could not be completed');
      }
      throw error;
    }
  };
}
