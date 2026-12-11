import { FIXTURE_EMAIL_SKIP_CODE, isFixtureContactEmail, isFixtureDeliveryCommand } from './fixture-isolation.service.js';

function normalizeAllowedEmails(list) {
  if (!list) return new Set();
  const values = list instanceof Set ? [...list] : Array.isArray(list) ? list : String(list).split(',');
  return new Set(values.map((v) => String(v ?? '').trim().toLowerCase()).filter(Boolean));
}

export function createContactDelivery({ email, sms, phoneOtp, fallback, allowedFixtureOtpEmails } = {}) {
  if (typeof fallback?.send !== 'function'
    || (email !== undefined && typeof email?.send !== 'function')
    || (sms !== undefined && typeof sms?.send !== 'function')) {
    throw new TypeError('Valid contact delivery adapters are required');
  }
  const allowlist = normalizeAllowedEmails(allowedFixtureOtpEmails);

  return Object.freeze({
    ...(phoneOtp ? { phoneOtp } : {}),
    send(command) {
      // Synthetic non-routable fixture contacts never leave the process via SMTP/SMS.
      // Owner-controlled real mailboxes explicitly listed in FIXTURE_OTP_ALLOWED_EMAILS may receive LOGIN OTP emails only.
      if (isFixtureDeliveryCommand(command)) {
        const target = typeof command?.to === 'string' ? command.to.trim().toLowerCase() : '';
        const allowlistedOtpEmail = command?.kind === 'OTP'
          && command?.purpose === 'LOGIN'
          && command?.channel === 'EMAIL'
          && Boolean(email)
          && !isFixtureContactEmail(target)
          && allowlist.has(target);
        if (!allowlistedOtpEmail) {
          return Promise.resolve({ status: 'ACCEPTED', skipped: true, code: FIXTURE_EMAIL_SKIP_CODE });
        }
      }
      if (command?.channel === 'EMAIL' && email) return email.send(command);
      if (command?.channel === 'PHONE' && sms) return sms.send({ ...command, channel: 'SMS' });
      return fallback.send(command);
    }
  });
}
