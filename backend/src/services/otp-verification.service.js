import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { Types } from 'mongoose';
import { AppError } from '../utils/app-error.js';
import { maskContact } from '../utils/mask-contact.js';
import { identityModels } from '../models/identity.model.js';
import { userModel as createUserModel } from '../models/user.model.js';
import { createContactChangeAuditService } from './contact-change-audit.service.js';
import { canonicalizeContact } from './contact-crypto.service.js';
import { createApplicationOnboardingService } from './applications/application-onboarding.service.js';
import { isFixtureAccount, isFixtureContactPhone } from './fixture-isolation.service.js';
import { OWNING_CONTACT_STATES, SECONDARY_UNVERIFIED } from '../constants/contact-states.js';
import { CONTACT_FIELDS } from '../validators/customer-registration.validator.js';
import { releaseOwnSecondaryClaim, releaseSecondaryClaims as releaseClaims } from './secondary-contact-claims.service.js';

// A non-hex marker cannot match a local HMAC, including on an older backend.
const EOTP_DIGEST_MARKER = 'EOTP';
const CODE_LIFETIME_MS = 5 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const HOURLY_WINDOW_MS = 60 * 60 * 1000;
const MAX_CODES_PER_HOUR = 5;
const MAX_FAILED_ATTEMPTS = 5;
const CONTACT_LOCK_MS = 15 * 60 * 1000;
const PURPOSES = new Set(['REGISTER', 'LOGIN', 'CONTACT_CHANGE', 'APPLICATION_STATUS']);

function secret(value) {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') < 32) {
    throw new TypeError('otpSecret must contain at least 32 bytes');
  }
  return Buffer.from(value, 'utf8');
}

function safeEqual(left, right) {
  const a = Buffer.from(left, 'hex');
  const b = Buffer.from(right, 'hex');
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

function invalidOtp() {
  return new AppError(400, 'OTP_INVALID_OR_EXPIRED', 'Verification could not be completed');
}

function limitedOtp(retryAfterMs, reason, now) {
  const retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
  const retryAfterAt = Number.isFinite(now) ? new Date(now + Math.max(1000, retryAfterMs)).toISOString() : undefined;
  throw new AppError(429, 'OTP_RATE_LIMITED', 'Please wait before requesting or entering another code', {
    retryAfterSeconds,
    ...(reason ? { reason } : {}),
    ...(retryAfterAt ? { retryAfterAt } : {})
  });
}

export function createOtpService({ connection, User, models = identityModels(connection), contactDelivery,
  sessionService, contactCrypto, otpSecret, clock = Date.now, createId = randomUUID,
  createCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0'),
  verificationHandlers = {}, logger = () => {} }) {
  const { phoneOtp } = contactDelivery ?? {};
  const hmacKey = secret(otpSecret);
  const userStore = User ?? createUserModel(connection);
  const onboarding = createApplicationOnboardingService({ connection });
  const contactAudit = createContactChangeAuditService({ connection });
  if (typeof contactDelivery?.send !== 'function' || typeof sessionService?.issueInTransaction !== 'function'
    || typeof contactCrypto?.lookup !== 'function' || typeof contactCrypto?.encrypt !== 'function'
    || typeof clock !== 'function' || typeof createId !== 'function' || typeof createCode !== 'function'
    || !verificationHandlers || typeof verificationHandlers !== 'object' || typeof logger !== 'function') {
    throw new TypeError('Invalid OTP service dependencies');
  }

  const lookup = (channel, value) => {
    const result = contactCrypto.lookup(channel, canonicalizeContact(channel, value));
    return { canonicalValue: result.canonicalValue, contactLookup: result.lookupKey };
  };
  const codeDigest = ({ challengeId, contactLookup, purpose, code }) => createHmac('sha256', hmacKey)
    .update(`otp\0${challengeId}\0${contactLookup}\0${purpose}\0${code}`).digest('hex');
  const owningStates = { $in: [...OWNING_CONTACT_STATES] };
  // A second contact given at sign-up stops being claimed once someone owns the value.
  const releaseSecondaryClaims = ({ channel, lookupKey }, session) =>
    releaseClaims(models.Contact, { channel, lookupKey }, session);

  // The newest sign-up claim on a value nobody owns, with its customer's state.
  async function secondaryClaim({ channel, lookupKey, session = null }) {
    if (typeof models.Contact.find !== 'function' || typeof userStore.findOne !== 'function') return null;
    const owned = models.Contact.exists({ channel, lookupKey, state: owningStates });
    if (await (session ? owned.session(session) : owned)) return null;
    const [claim] = await models.Contact.find({ channel, lookupKey, state: SECONDARY_UNVERIFIED })
      .select('userId').sort({ createdAt: -1, _id: -1 }).limit(1).session(session).lean();
    if (!claim) return null;
    const customer = await userStore.findOne({ _id: claim.userId, roles: 'CUSTOMER', synthetic: { $ne: true } })
      .select('state').session(session).lean();
    return customer ? { claim, state: customer.state } : null;
  }

  async function begin({ channel, contact, purpose, actor, applicationId, secondaryContact, deadline } = {}) {
    if (!PURPOSES.has(purpose)) throw new AppError(422, 'VALIDATION_FAILED', 'OTP request is invalid');
    if (purpose === 'CONTACT_CHANGE' && (!actor?.sessionId || !Types.ObjectId.isValid(actor?.userId))) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
    }
    const identity = lookup(channel, contact);
    const canonicalValue = identity.canonicalValue;
    if (purpose === 'LOGIN') {
      const registered = await models.Contact.exists({
        channel, lookupKey: identity.contactLookup, state: 'VERIFIED'
      });
      const pending = !registered && typeof models.Contact.findOne === 'function'
        ? await models.Contact.findOne({ channel, lookupKey: identity.contactLookup, state: 'UNVERIFIED' })
          .select('userId').lean()
        : null;
      let pendingAllowed = false;
      if (!registered && pending?.userId) {
        const pendingUser = typeof userStore.findById === 'function'
          ? await (async () => {
              const q = userStore.findById(pending.userId);
              return typeof q?.select === 'function' ? q.select('roles createdChannel state synthetic').lean() : q;
            })()
          : null;
        const isCounterCustomer = channel === 'PHONE'
          && pendingUser?.roles?.includes('CUSTOMER')
          && pendingUser.createdChannel === 'COUNTER';
        const isStaffPending = pendingUser?.createdChannel === 'ADMIN'
          || (Array.isArray(pendingUser?.roles)
            && pendingUser.roles.some(r => r === 'STAFF' || r === 'SALE_STAFF'));
        if ((isCounterCustomer || isStaffPending) && pendingUser?.synthetic !== true) {
          if (pendingUser.state === 'LOCKED') {
            throw new AppError(403, 'ACCOUNT_LOCKED', 'Account is locked; contact support');
          }
          if (pendingUser.state === 'ACTIVE') pendingAllowed = true;
        } else if (!pendingUser && channel === 'PHONE' && typeof userStore.exists === 'function') {
          pendingAllowed = Boolean(await userStore.exists({
            _id: pending.userId, roles: 'CUSTOMER', createdChannel: 'COUNTER',
            state: 'ACTIVE', synthetic: { $ne: true }
          }));
        }
      }
      if (!registered && !pendingAllowed && !await onboarding.findApproved({ channel, lookupKey: identity.contactLookup })) {
        // The second contact a customer gave at sign-up signs in to that account the first time.
        const claimed = await secondaryClaim({ channel, lookupKey: identity.contactLookup });
        if (claimed?.state === 'LOCKED') throw new AppError(403, 'ACCOUNT_LOCKED', 'Account is locked; contact support');
        if (claimed?.state !== 'ACTIVE') throw new AppError(409, 'REGISTRATION_REQUIRED', 'Register an account before signing in');
      }
      if (registered && typeof models.Contact.findOne === 'function' && typeof userStore.findById === 'function') {
        const registeredContact = await models.Contact.findOne({
          channel, lookupKey: identity.contactLookup, state: 'VERIFIED'
        }).select('userId').lean();
        if (registeredContact?.userId) {
          const ownerQuery = userStore.findById(registeredContact.userId);
          const owner = typeof ownerQuery?.select === 'function'
            ? await ownerQuery.select('state synthetic').lean()
            : await ownerQuery;
          if (owner?.state === 'LOCKED' && owner.synthetic !== true) {
            throw new AppError(403, 'ACCOUNT_LOCKED', 'Account is locked; contact support');
          }
        }
      }
    }
    if (purpose === 'REGISTER') {
      // Reject before reserving/sending OTP so a known contact is actionable on the registration form (MSG05).
      // A value only claimed as another customer's second contact is not owned and does not block.
      const checked = [{ channel, lookupKey: identity.contactLookup }];
      if (secondaryContact) {
        checked.push({ channel: secondaryContact.channel,
          lookupKey: lookup(secondaryContact.channel, secondaryContact.contact).contactLookup });
      }
      const fieldErrors = {};
      for (const value of checked) {
        if (await models.Contact.exists({ ...value, state: owningStates })) fieldErrors[CONTACT_FIELDS[value.channel]] = 'MSG05';
      }
      if (Object.keys(fieldErrors).length) {
        throw new AppError(409, 'CONTACT_ALREADY_LINKED', 'Contact is already registered', { fieldErrors });
      }
    }
    if (purpose === 'APPLICATION_STATUS' && !Types.ObjectId.isValid(applicationId)) {
      throw new AppError(422, 'VALIDATION_FAILED', 'Application scope is required');
    }
    const contactLookup = purpose === 'APPLICATION_STATUS'
      ? createHmac('sha256', hmacKey).update(`application-status\0${applicationId}\0${identity.contactLookup}`).digest('hex')
      : identity.contactLookup;
    if (purpose === 'CONTACT_CHANGE') {
      // Checked before any challenge is reserved, so a blocked value sends no code and is not counted against the hourly code limit.
      const linked = await models.Contact.findOne({ channel, lookupKey: contactLookup,
        state: { $in: ['VERIFIED', 'UNVERIFIED'] } }).select('userId').lean();
      if (linked?.userId?.toString() === actor.userId) {
        throw new AppError(409, 'CONTACT_UNCHANGED', 'The contact is already linked to this account');
      }
      if (linked) throw new AppError(409, 'CONTACT_UNAVAILABLE', 'Contact verification could not be started');
    }
    const tracking = purpose === 'APPLICATION_STATUS';
    const usePhoneProvider = channel === 'PHONE' && phoneOtp;
    let isFixtureTarget = false;
    try {
      let targetUserId = actor?.userId ?? null;
      if (!targetUserId && typeof models?.Contact?.findOne === 'function') {
        const existingContact = await models.Contact.findOne({
          channel,
          lookupKey: identity.contactLookup,
          state: { $in: ['VERIFIED', 'UNVERIFIED'] }
        }).select('userId').lean();
        targetUserId = existingContact?.userId ?? null;
      }
      if (targetUserId && typeof connection?.db?.collection === 'function') {
        isFixtureTarget = await isFixtureAccount(connection, targetUserId);
      } else if (targetUserId && typeof userStore?.exists === 'function') {
        isFixtureTarget = Boolean(await userStore.exists({
          _id: targetUserId,
          $or: [{ synthetic: true }, { fixtureKey: { $type: 'string', $ne: '' } }]
        }));
      }
    } catch {
      if (usePhoneProvider && !tracking) throw new AppError(503, 'PROVIDER_UNAVAILABLE', 'Verification code could not be delivered');
      isFixtureTarget = Boolean(usePhoneProvider);
    }

    const useEotp = usePhoneProvider && !isFixtureTarget && !isFixtureContactPhone(canonicalValue);
    const now = clock();
    const challengeId = createId();
    const code = useEotp ? null : createCode({ purpose, channel, contact: canonicalValue });
    if (typeof challengeId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(challengeId)
      || (!useEotp && (typeof code !== 'string' || !/^\d{6}$/.test(code)))) throw new Error('Secure OTP generation failed');
    const expiresAt = new Date(now + CODE_LIFETIME_MS);

    async function reserveChallenge() {
      return connection.transaction(async mongoSession => {
        const throttle = await models.OtpThrottle.findOne({ contactLookup }).select('+contactLookup').session(mongoSession).lean();
        const lockedUntil = throttle?.lockedUntil?.getTime?.() ?? 0;
        if (lockedUntil > now) limitedOtp(lockedUntil - now, 'TOO_MANY_WRONG_CODES', now);
        const priorFailureCount = lockedUntil && lockedUntil <= now ? 0 : (throttle?.failedCount ?? 0);
        const sentAt = (throttle?.sentAt ?? []).map(value => new Date(value).getTime()).filter(value => value > now - HOURLY_WINDOW_MS);
        const lastSentAt = throttle?.lastSentAt ? new Date(throttle.lastSentAt).getTime() : 0;
        if (lastSentAt && lastSentAt + RESEND_COOLDOWN_MS > now) limitedOtp(lastSentAt + RESEND_COOLDOWN_MS - now, 'RESEND_COOLDOWN', now);
        if (sentAt.length >= MAX_CODES_PER_HOUR) limitedOtp(sentAt[0] + HOURLY_WINDOW_MS - now, 'HOURLY_LIMIT', now);

        await models.OtpChallenge.updateMany({
          contactLookup, purpose, usedAt: null
        }, { $set: { usedAt: new Date(now), invalidationReason: 'RESENT' } }, { session: mongoSession });
        await models.OtpChallenge.create([{
          challengeId, contactLookup, channel, purpose,
          codeDigest: useEotp ? EOTP_DIGEST_MARKER : codeDigest({ challengeId, contactLookup, purpose, code }),
          expiresAt, resendAt: new Date(now + RESEND_COOLDOWN_MS),
          failedCount: 0, requesterSessionId: purpose === 'CONTACT_CHANGE' ? actor.sessionId : null,
          requesterUserId: purpose === 'CONTACT_CHANGE' ? actor.userId : null,
          usedAt: null, invalidationReason: null
        }], { session: mongoSession });
        await models.OtpThrottle.updateOne({ contactLookup }, {
          $set: {
            sentAt: [...sentAt.map(value => new Date(value)), new Date(now)], lastSentAt: new Date(now),
            failedCount: priorFailureCount, lockedUntil: null, expiresAt: new Date(now + HOURLY_WINDOW_MS)
          }
        }, { upsert: true, session: mongoSession });
      }, { readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    }
    try { await reserveChallenge(); }
    catch (error) {
      // A concurrent first send can race on the unique throttle key; re-read policy once.
      if (error?.code !== 11000) throw error;
      await reserveChallenge();
    }

    let delivery;
    try {
      delivery = useEotp ? await phoneOtp.send({ phone: canonicalValue, ...(deadline ? { deadline } : {}) }) : await contactDelivery.send({
        kind: 'OTP', channel, to: canonicalValue, purpose, operationId: challengeId,
        code, expiresAt: expiresAt.toISOString(),
        ...(deadline ? { deadline } : {}),
        ...(isFixtureTarget ? { isFixture: true } : {})
      });
    } catch {
      delivery = { status: 'FAILED', code: 'PROVIDER_UNAVAILABLE' };
    }
    let expiresInSeconds = CODE_LIFETIME_MS / 1000;
    if (useEotp && delivery?.status === 'ACCEPTED') {
      const deliveredAt = clock();
      const effectiveExpiry = Math.min(expiresAt.getTime(), deliveredAt + delivery.expiresInSeconds * 1000);
      const attached = await models.OtpChallenge.updateOne({ challengeId, usedAt: null, expiresAt: { $gt: new Date(deliveredAt) } }, {
        $set: { eotpRequestId: delivery.requestId, ...(tracking ? {} : { expiresAt: new Date(effectiveExpiry) }) }
      }, { runValidators: true, writeConcern: { w: 'majority' } });
      if (attached.modifiedCount !== 1) delivery = { status: 'FAILED', code: 'EOTP_CHALLENGE_INACTIVE' };
      if (!tracking) expiresInSeconds = Math.ceil((effectiveExpiry - deliveredAt) / 1000);
    }
    try { logger({ event: 'OTP_DELIVERY', status: delivery?.status ?? 'FAILED', code: delivery?.code ?? 'PROVIDER_ERROR' }); } catch { /* never let logging affect authentication */ }
    // SMTP can deliver after a network deadline. A tracking code already in transit must stay usable.
    const uncertainTrackingEmail = tracking && channel === 'EMAIL' && delivery?.uncertain === true;
    if (delivery?.status !== 'ACCEPTED' && !uncertainTrackingEmail) {
      await models.OtpChallenge.updateOne({ challengeId, usedAt: null }, {
        $set: { invalidationReason: 'DELIVERY_FAILED', ...(tracking ? {} : { usedAt: new Date(clock()) }) }
      });
      if (!tracking) throw new AppError(503, 'PROVIDER_UNAVAILABLE',
        purpose === 'CONTACT_CHANGE' ? 'Contact verification could not be started' : 'Verification code could not be delivered');
    }
    return Object.freeze({
      status: 'PENDING', challengeId, expiresInSeconds, resendAfterSeconds: 60,
      maskedContact: maskContact(channel, canonicalValue)
    });
  }

  async function verify({
    challengeId,
    channel,
    contact,
    purpose,
    code,
    displayName,
    familyAndMiddleName,
    givenName,
    birthDate,
    gender,
    secondaryContact,
    policyVersions,
    actor,
    applicationId,
    rememberDevice = false,
    deadline
  } = {}) {
    if (typeof challengeId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(challengeId)
      || !PURPOSES.has(purpose) || typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      throw new AppError(422, 'VALIDATION_FAILED', 'OTP verification request is invalid');
    }
    if (purpose === 'CONTACT_CHANGE' && (!actor?.sessionId || !actor?.userId)) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
    }
    if (purpose === 'REGISTER' && typeof verificationHandlers.REGISTER !== 'function') {
      throw new AppError(503, 'REGISTRATION_UNAVAILABLE', 'Customer registration is not configured');
    }
    const identity = lookup(channel, contact);
    const canonicalValue = identity.canonicalValue;
    if (purpose === 'APPLICATION_STATUS' && !Types.ObjectId.isValid(applicationId)) {
      throw new AppError(422, 'VALIDATION_FAILED', 'Application scope is required');
    }
    const contactLookup = purpose === 'APPLICATION_STATUS'
      ? createHmac('sha256', hmacKey).update(`application-status\0${applicationId}\0${identity.contactLookup}`).digest('hex')
      : identity.contactLookup;
    const secondary = purpose === 'REGISTER' && secondaryContact
      ? { channel: secondaryContact.channel, ...lookup(secondaryContact.channel, secondaryContact.contact) }
      : null;
    const challengeFilter = { challengeId, contactLookup, channel, purpose };
    let providerResult;
    let providerRequestId;
    const tracking = purpose === 'APPLICATION_STATUS';
    if (channel === 'PHONE' && phoneOtp) {
      const candidate = await models.OtpChallenge.findOne({
        ...challengeFilter, codeDigest: EOTP_DIGEST_MARKER, usedAt: null,
        expiresAt: { $gt: new Date(clock()) },
        ...(purpose === 'CONTACT_CHANGE' ? { requesterSessionId: actor.sessionId, requesterUserId: actor.userId } : {})
      }).select('+eotpRequestId').lean();
      if (candidate?.eotpRequestId) {
        const throttle = await models.OtpThrottle.findOne({ contactLookup }).select('lockedUntil').lean();
        const checkedAt = clock();
        const lockedUntil = throttle?.lockedUntil?.getTime() ?? 0;
        if (lockedUntil > checkedAt) limitedOtp(lockedUntil - checkedAt, 'TOO_MANY_WRONG_CODES', checkedAt);
        // Mongo can rerun the transaction, while a successful upstream verification is single-use.
        providerRequestId = candidate.eotpRequestId;
        providerResult = await phoneOtp.verify({ phone: canonicalValue, requestId: providerRequestId, code,
          ...(deadline ? { deadline } : {}) });
      }
    }
    const now = clock();

    let outcome;
    try {
      outcome = await connection.transaction(async mongoSession => {
      const throttle = await models.OtpThrottle.findOne({ contactLookup }).select('+contactLookup').session(mongoSession).lean();
      const lockedUntil = throttle?.lockedUntil?.getTime?.() ?? 0;
      if (lockedUntil > now) return { failure: 'RATE_LIMITED', reason: 'TOO_MANY_WRONG_CODES', retryAfterMs: lockedUntil - now };
      const challenge = await models.OtpChallenge.findOne(challengeFilter)
        .select('+codeDigest +eotpRequestId +requesterSessionId +requesterUserId').session(mongoSession).lean();
      if (!challenge) return { failure: 'INVALID' };
      if (challenge.requesterSessionId && (challenge.requesterSessionId !== actor?.sessionId
        || challenge.requesterUserId !== actor?.userId)) return { failure: 'INVALID' };
      if (challenge.usedAt) {
        const reasons = { RESENT: 'REPLACED', EXPIRED: 'EXPIRED', DELIVERY_FAILED: 'DELIVERY_FAILED', LOCKED: 'INVALID' };
        return { failure: reasons[challenge.invalidationReason] ?? 'USED' };
      }
      if (challenge.expiresAt.getTime() <= now) {
        await models.OtpChallenge.updateOne({ _id: challenge._id, usedAt: null }, {
          $set: { usedAt: new Date(now), invalidationReason: 'EXPIRED' }
        }, { session: mongoSession });
        return { failure: 'EXPIRED' };
      }
      const external = challenge.codeDigest === EOTP_DIGEST_MARKER;
      const providerBound = Boolean(providerRequestId) && challenge.eotpRequestId === providerRequestId;
      // Tracking keeps the same public attempt budget even when the upstream code expires or delivery fails.
      if (external && !tracking && (!providerBound || !providerResult || providerResult === 'UNAVAILABLE')) {
        return { failure: 'DELIVERY_FAILED' };
      }
      if (external && !tracking && ['EXPIRED', 'INVALID'].includes(providerResult)) return { failure: providerResult };
      const verified = external ? providerBound && providerResult === 'VERIFIED'
        : safeEqual(challenge.codeDigest, codeDigest({ challengeId, contactLookup, purpose, code }));
      if (!verified || challenge.invalidationReason === 'DELIVERY_FAILED') {
        const priorFailedCount = lockedUntil && lockedUntil <= now ? 0 : (throttle?.failedCount ?? 0);
        const failedCount = priorFailedCount + 1;
        const locked = failedCount >= MAX_FAILED_ATTEMPTS || (external && !tracking && providerResult === 'LOCKED');
        const lockedUntilAt = locked ? new Date(now + CONTACT_LOCK_MS) : null;
        await models.OtpChallenge.updateOne({ _id: challenge._id, usedAt: null }, {
          $set: { failedCount, ...(locked ? { usedAt: new Date(now), invalidationReason: 'LOCKED' } : {}) }
        }, { session: mongoSession });
        await models.OtpThrottle.updateOne({ contactLookup }, {
          $set: { failedCount, lockedUntil: lockedUntilAt, expiresAt: new Date(now + HOURLY_WINDOW_MS) }
        }, { upsert: true, session: mongoSession });
        if (locked) {
          await models.OtpChallenge.updateMany({ contactLookup, usedAt: null }, {
            $set: { usedAt: new Date(now), invalidationReason: 'LOCKED' }
          }, { session: mongoSession });
          return { failure: 'RATE_LIMITED', reason: 'TOO_MANY_WRONG_CODES', retryAfterMs: CONTACT_LOCK_MS };
        }
        return { failure: 'INCORRECT', remainingAttempts: MAX_FAILED_ATTEMPTS - failedCount };
      }

      const consumed = await models.OtpChallenge.updateOne({ _id: challenge._id, usedAt: null }, {
        $set: { usedAt: new Date(now) }
      }, { session: mongoSession });
      if (consumed.modifiedCount !== 1) return { failure: 'INVALID' };
      await models.OtpThrottle.updateOne({ contactLookup }, {
        $set: { failedCount: 0, lockedUntil: null, expiresAt: new Date(now + HOURLY_WINDOW_MS) }
      }, { upsert: true, session: mongoSession });

      if (purpose === 'APPLICATION_STATUS') {
        return { result: Object.freeze({ verified: true, applicationId: String(applicationId) }) };
      }

      if (purpose === 'LOGIN') {
        let contactRecord = await models.Contact.findOne({ channel, lookupKey: contactLookup, state: 'VERIFIED' })
          .select('+lookupKey').session(mongoSession).lean();
        if (!contactRecord) {
          const pending = await models.Contact.findOne({ channel, lookupKey: contactLookup, state: 'UNVERIFIED' })
            .select('userId').session(mongoSession).lean();
          const eligiblePendingOwner = pending && await userStore.findOne({
            _id: pending.userId,
            synthetic: { $ne: true },
            $or: [
              ...(channel === 'PHONE' ? [{ roles: 'CUSTOMER', createdChannel: 'COUNTER' }] : []),
              { createdChannel: 'ADMIN' },
              { roles: { $in: ['STAFF', 'SALE_STAFF'] } }
            ]
          }).session(mongoSession).lean();
          if (eligiblePendingOwner?.state === 'LOCKED') return { failure: 'ACCOUNT_LOCKED' };
          if (eligiblePendingOwner?.state === 'ACTIVE') {
            contactRecord = await models.Contact.findOneAndUpdate({
              _id: pending._id, state: 'UNVERIFIED'
            }, { $set: { state: 'VERIFIED', verifiedAt: new Date(now) } },
            { session: mongoSession, returnDocument: 'after', runValidators: true }).lean();
            if (contactRecord) await releaseSecondaryClaims({ channel, lookupKey: contactLookup }, mongoSession);
          }
        }
        if (!contactRecord) {
          const application = await onboarding.findApproved({ channel, lookupKey: contactLookup, session: mongoSession });
          if (application) {
            const owner = await userStore.findOne({ _id: application.provisionedUserId, roles: ['PET_SITTER'], state: 'ACTIVE', synthetic: false }).session(mongoSession).lean();
            if (owner) {
              [contactRecord] = await models.Contact.create([{ userId: owner._id, channel,
                lookupKey: contactLookup, canonicalCiphertext: contactCrypto.encrypt(canonicalValue), state: 'VERIFIED', verifiedAt: new Date(now) }], { session: mongoSession });
              await releaseSecondaryClaims({ channel, lookupKey: contactLookup }, mongoSession);
            }
          }
        }
        if (!contactRecord) {
          // First sign-in with the second contact given at sign-up: proving it makes it the account's verified contact.
          const claimed = await secondaryClaim({ channel, lookupKey: contactLookup, session: mongoSession });
          if (claimed?.state === 'LOCKED') return { failure: 'ACCOUNT_LOCKED' };
          if (claimed?.state === 'ACTIVE') {
            contactRecord = await models.Contact.findOneAndUpdate({
              _id: claimed.claim._id, state: SECONDARY_UNVERIFIED
            }, { $set: { state: 'VERIFIED', verifiedAt: new Date(now) } },
            { session: mongoSession, returnDocument: 'after', runValidators: true }).lean();
            if (contactRecord) await releaseSecondaryClaims({ channel, lookupKey: contactLookup }, mongoSession);
          }
        }
        if (!contactRecord) return { result: Object.freeze({ status: 'VERIFIED', authenticated: false, reason: 'REGISTRATION_REQUIRED' }) };
        const user = await userStore.findById(contactRecord.userId).session(mongoSession);
        // Reveal account state only after proving possession. Return the failure
        // from the transaction so the valid challenge stays consumed.
        if (user?.state === 'LOCKED' && user.synthetic !== true) return { failure: 'ACCOUNT_LOCKED' };
        if (!user || user.state !== 'ACTIVE' || user.synthetic === true) return { result: Object.freeze({ status: 'VERIFIED', authenticated: false }) };
        const session = await sessionService.issueInTransaction(user, mongoSession, { rememberDevice });
        return { result: Object.freeze({ status: 'VERIFIED', authenticated: true, session }) };
      }

      const handler = verificationHandlers[purpose];
      if (handler && typeof handler !== 'function') throw new TypeError('Invalid OTP verification handler');
      if (handler) {
        const result = await handler({
          channel,
          canonicalValue,
          contactLookup,
          challengeId,
          displayName,
          ...(familyAndMiddleName !== undefined ? { familyAndMiddleName } : {}),
          ...(givenName !== undefined ? { givenName } : {}),
          ...(birthDate !== undefined ? { birthDate } : {}),
          ...(gender !== undefined ? { gender } : {}),
          ...(secondary ? { secondaryContact: { channel: secondary.channel,
            canonicalValue: secondary.canonicalValue, contactLookup: secondary.contactLookup } } : {}),
          policyVersions,
          actor,
          session: mongoSession,
          now
        });
        if (purpose === 'REGISTER') {
          if (!result?.session) throw new AppError(503, 'REGISTRATION_UNAVAILABLE', 'Customer registration is not configured');
          return { result: Object.freeze({ status: 'VERIFIED', authenticated: true, session: result.session }) };
        }
        return { result: Object.freeze({ status: 'VERIFIED', authenticated: false }) };
      }
      if (purpose === 'CONTACT_CHANGE') {
        if (!Types.ObjectId.isValid(actor.userId)) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
        const owner = await userStore.findOne({ _id: actor.userId, state: 'ACTIVE' }).session(mongoSession).lean();
        if (!owner || owner.authEpoch === undefined) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
        const activeSession = await models.AuthSession.findOne({
          sessionId: actor.sessionId, userId: owner._id, revokedAt: null, expiresAt: { $gt: new Date(now) }
        }).session(mongoSession).lean();
        if (!activeSession || activeSession.authEpochAtIssue !== owner.authEpoch) {
          throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
        }
        const existing = await models.Contact.findOne({ channel, lookupKey: contactLookup,
          state: owningStates })
          .select('+lookupKey').session(mongoSession).lean();
        if (existing?.userId?.toString() === actor.userId) {
          return { result: Object.freeze({ status: 'VERIFIED', authenticated: false }) };
        }
        if (existing) return { failure: 'CONTACT_UNAVAILABLE' };
        const previousContacts = await models.Contact.find({ userId: owner._id, channel, state: 'VERIFIED' })
          .select('_id +lookupKey').session(mongoSession).lean();
        await models.Contact.updateMany({ userId: owner._id, channel, state: 'VERIFIED' }, {
          $set: { state: 'REPLACED' }
        }, { session: mongoSession });
        // The account's own unproven sign-up contact on this channel ends, and so do other customers' claims on the
        // new value and on the values this account proved before: someone verified them after those claims were made.
        await releaseOwnSecondaryClaim(models.Contact, { userId: owner._id, channel }, mongoSession);
        for (const lookupKey of new Set([contactLookup, ...previousContacts.map(contact => contact.lookupKey)])) {
          await releaseSecondaryClaims({ channel, lookupKey }, mongoSession);
        }
        const [createdContact] = await models.Contact.create([{
          userId: owner._id, channel, canonicalCiphertext: contactCrypto.encrypt(canonicalValue),
          lookupKey: contactLookup, state: 'VERIFIED', verifiedAt: new Date(now)
        }], { session: mongoSession });
        await contactAudit.record({
          eventId: challengeId,
          actorId: owner._id.toString(),
          contactId: createdContact._id.toString(),
          action: previousContacts.length ? 'CONTACT_REPLACED' : 'CONTACT_LINKED',
          channel,
          occurredAt: new Date(now),
          session: mongoSession
        });
        return { result: Object.freeze({ status: 'VERIFIED', authenticated: false }) };
      }
      return { result: Object.freeze({ status: 'VERIFIED', authenticated: false }) };
      }, { readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    } catch (error) {
      if (['CONTACT_CHANGE', 'LOGIN'].includes(purpose) && error?.code === 11000) {
        await models.OtpChallenge.updateOne({ challengeId, usedAt: null }, { $set: { usedAt: new Date(clock()) } });
        throw new AppError(409, 'CONTACT_UNAVAILABLE', 'Contact verification could not be completed');
      }
      throw error;
    }
    if (outcome.failure === 'CONTACT_UNAVAILABLE') {
      throw new AppError(409, 'CONTACT_UNAVAILABLE', 'Contact verification could not be completed');
    }
    if (outcome.failure === 'RATE_LIMITED') limitedOtp(outcome.retryAfterMs, outcome.reason ?? 'TOO_MANY_WRONG_CODES', now);
    if (outcome.failure === 'ACCOUNT_LOCKED') {
      throw new AppError(403, 'ACCOUNT_LOCKED', 'Account is locked; contact support');
    }
    if (outcome.failure === 'INCORRECT') {
      throw new AppError(400, 'OTP_INCORRECT', 'Verification could not be completed', {
        remainingAttempts: outcome.remainingAttempts
      });
    }
    const failureCodes = { EXPIRED: 'OTP_EXPIRED', USED: 'OTP_ALREADY_USED', REPLACED: 'OTP_REPLACED', DELIVERY_FAILED: 'OTP_DELIVERY_UNAVAILABLE' };
    if (failureCodes[outcome.failure]) throw new AppError(400, failureCodes[outcome.failure], 'Verification could not be completed');
    if (outcome.failure) throw invalidOtp();
    return outcome.result;
  }

  return Object.freeze({ begin, verify });
}
