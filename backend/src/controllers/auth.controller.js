import { hasOnlyKeys } from '../validators/auth.validator.js';
import {
  validateRegistrationChallenge,
  validateRegistrationVerification
} from '../validators/customer-registration.validator.js';
import { CHALLENGE_KEYS, VERIFICATION_KEYS } from '../constants/auth-fields.js';
import { AppError, metadata } from '../utils/app-error.js';

function respond(res, req, status, data) {
  res.status(status).json({ data, meta: metadata(req) });
}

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
      const registering = req.body?.purpose === 'REGISTER';
      if (!registering && !hasOnlyKeys(req.body, CHALLENGE_KEYS)) {
        throw new AppError(422, 'VALIDATION_FAILED', 'OTP request is invalid');
      }
      // REGISTER checks each field (MSG01/02/03) and the optional second contact before a code is sent.
      const command = registering ? validateRegistrationChallenge(req.body) : req.body;
      if (command.channel === 'PHONE' && registering && !smsRegistrationEnabled) {
        throw new AppError(503, 'SMS_UNAVAILABLE', 'SMS verification is not currently available');
      }
      const challenge = await otpService.begin(command);
      return respond(res, req, 202, {
        challengeId: challenge.challengeId,
        expiresInSeconds: challenge.expiresInSeconds,
        resendAfterSeconds: challenge.resendAfterSeconds,
        maskedContact: challenge.maskedContact
      });
    },
    createOtpVerifications: async (req, res) => {
      const verificationPayload = validateRegistrationVerification(req.body);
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
