import { hasOnlyKeys } from '../validators/auth.validator.js';
import {
  CHALLENGE_KEYS,
  VERIFICATION_KEYS,
  REGISTRATION_BASE_KEYS,
  REGISTRATION_ALLOWED_KEYS
} from '../constants/auth-fields.js';

import { metadata } from '../utils/app-error.js';
function respond(res, req, status, data) {
  res.status(status).json({ data, meta: metadata(req) });
}
import { AppError } from '../utils/app-error.js';
import { resolveStructuredPersonName } from '../utils/person-name.js';

export function createAuthController({
  sessionService,
  accountSettingsService,
  otpService,
  secureCookies,
  smsRegistrationEnabled = false
} = {}) {
  return {
    getMe: async (req, res) => {
      const user = await sessionService.getCurrentUser(req.auth);
      if (!user)
        throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
      const contacts = await accountSettingsService.listVerifiedContacts(
        req.auth
      );
      const csrfToken =
        typeof sessionService.resumeCsrf === 'function'
          ? await sessionService.resumeCsrf(req, req.auth)
          : undefined;
      return respond(res, req, 200, {
        user,
        contacts,
        ...(csrfToken ? { csrfToken } : {})
      });
    },
    createOtpChallenges: async (req, res) => {
      if (!hasOnlyKeys(req.body, CHALLENGE_KEYS)) {
        throw new AppError(422, 'VALIDATION_FAILED', 'OTP request is invalid');
      }
      if (req.body.channel === 'PHONE' && req.body.purpose === 'REGISTER' && !smsRegistrationEnabled) {
        throw new AppError(503, 'SMS_UNAVAILABLE', 'SMS verification is not currently available');
      }
      const challenge = await otpService.begin(req.body);
      return respond(res, req, 202, {
        challengeId: challenge.challengeId,
        expiresInSeconds: challenge.expiresInSeconds,
        resendAfterSeconds: challenge.resendAfterSeconds,
        maskedContact: challenge.maskedContact
      });
    },
    createOtpVerifications: async (req, res) => {
      const body = req.body;
      const validShape =
        Boolean(body) &&
        typeof body === 'object' &&
        !Array.isArray(body) &&
        Object.keys(body).every((key) => REGISTRATION_ALLOWED_KEYS.has(key)) &&
        [...REGISTRATION_BASE_KEYS].every((key) => Object.hasOwn(body, key)) &&
        body.purpose === 'REGISTER';
      const hasFamily = Object.hasOwn(body ?? {}, 'familyAndMiddleName');
      const hasGiven = Object.hasOwn(body ?? {}, 'givenName');
      const hasDisplay = Object.hasOwn(body ?? {}, 'displayName');
      const validNameShape = (hasFamily && hasGiven) || (!hasFamily && !hasGiven && hasDisplay);
      if (!validShape || !validNameShape) {
        throw new AppError(422, 'VALIDATION_FAILED', 'OTP verification request is invalid');
      }
      const name = resolveStructuredPersonName(body, {
        maxTotal: 50,
        minTotal: 2,
        lettersOnly: true,
        onInvalid: (field, reason) => {
          if (reason === 'invalid' || reason === 'too_short' || reason === 'too_long') {
            const rawPart = typeof body?.[field] === 'string' ? body[field].normalize('NFC').replace(/[\s\u00a0]+/gu, ' ').trim() : '';
            const isTotalLength = hasFamily && hasGiven && field === 'givenName'
              && (reason === 'too_short' || reason === 'too_long')
              && rawPart.length >= 1 && rawPart.length <= 50;
            const errorField = field === 'displayName' || isTotalLength ? 'fullName' : field;
            throw new AppError(422, 'VALIDATION_FAILED', 'Person name is invalid', {
              fieldErrors: { [errorField]: 'MSG12' }
            });
          }
        }
      });
      const verificationPayload = name.structured
        ? {
            ...body,
            displayName: name.displayName,
            familyAndMiddleName: name.familyAndMiddleName,
            givenName: name.givenName
          }
        : { ...body, displayName: name.displayName };
      const result = await otpService.verify(verificationPayload);
      if (
        result.status !== 'VERIFIED' ||
        result.authenticated !== true ||
        !result.session
      ) {
        throw new AppError(
          503,
          'REGISTRATION_UNAVAILABLE',
          'Customer registration could not be completed'
        );
      }
      sessionService.setCookie(res, result.session, {
        secure: secureCookies,
        persistent: false
      });
      return respond(res, req, 200, {
        verified: true,
        authenticated: true,
        user: result.session.user,
        csrfToken: result.session.csrfToken,
        expiresAt: new Date(result.session.expiresAt).toISOString()
      });
    },
    createSessions: async (req, res) => {
      const body =
        req.body && typeof req.body === 'object' && !Array.isArray(req.body)
          ? { ...req.body }
          : null;
      const rememberDevice =
        body && Object.hasOwn(body, 'rememberDevice')
          ? body.rememberDevice
          : false;
      if (body) delete body.rememberDevice;
      if (
        !hasOnlyKeys(body, VERIFICATION_KEYS) ||
        body.purpose !== 'LOGIN' ||
        typeof rememberDevice !== 'boolean'
      ) {
        throw new AppError(422, 'VALIDATION_FAILED', 'Session request is invalid');
      }
      const result = await otpService.verify({ ...body, rememberDevice });
      if (!result.authenticated)
        return respond(res, req, 200, { authenticated: false,
          ...(result.reason === 'REGISTRATION_REQUIRED' ? { reason: result.reason } : {}) });
      sessionService.setCookie(res, result.session, {
        secure: secureCookies,
        persistent: rememberDevice
      });
      return respond(res, req, 200, {
        authenticated: true,
        user: result.session.user,
        csrfToken: result.session.csrfToken,
        expiresAt: new Date(result.session.expiresAt).toISOString()
      });
    },
    createMeContactChanges: async (req, res) => {
      if (
        !hasOnlyKeys(req.body, new Set(['channel', 'contact'])) ||
        !['EMAIL', 'PHONE'].includes(req.body.channel) ||
        typeof req.body.contact !== 'string' ||
        typeof req.auth?.userId !== 'string' ||
        !req.auth.userId.trim() ||
        typeof req.auth?.sessionId !== 'string' ||
        !req.auth.sessionId.trim()
      ) {
        throw new AppError(422, 'VALIDATION_FAILED', 'Contact change request is invalid');
      }
      const contact = req.body.contact.trim();
      if (!contact) throw new AppError(422, 'MSG01', 'Trường này là bắt buộc.');
      if (req.body.channel === 'EMAIL' && contact.length > 100) {
        throw new AppError(422, 'MSG02', 'Nhập email hợp lệ.');
      }
      const challenge = await otpService.begin({
        channel: req.body.channel,
        contact,
        purpose: 'CONTACT_CHANGE',
        actor: req.auth
      });
      return respond(res, req, 202, {
        challengeId: challenge.challengeId,
        expiresInSeconds: challenge.expiresInSeconds,
        resendAfterSeconds: challenge.resendAfterSeconds,
        maskedContact: challenge.maskedContact
      });
    },
    createMeContactVerifications: async (req, res) => {
      if (
        !hasOnlyKeys(req.body, VERIFICATION_KEYS) ||
        req.body.purpose !== 'CONTACT_CHANGE'
      ) {
        throw new AppError(422, 'VALIDATION_FAILED', 'Contact verification request is invalid');
      }
      const result = await otpService.verify({ ...req.body, actor: req.auth });
      return respond(res, req, 200, { verified: result.status === 'VERIFIED' });
    },
    deleteSessionsCurrent: async (req, res) => {
      await sessionService.revoke(req);
      sessionService.clearCookie(res, { secure: secureCookies });
      res.sendStatus(204);
    }
  };
}
