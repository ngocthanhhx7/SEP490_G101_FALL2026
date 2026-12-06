import { FIXTURE_EMAIL_SKIP_CODE, isFixtureDeliveryCommand } from './fixture-isolation.service.js';

export function createContactDelivery({ email, sms, localSmsSandbox, fallback } = {}) {
  if (typeof fallback?.send !== 'function'
    || (email !== undefined && typeof email?.send !== 'function')
    || (sms !== undefined && typeof sms?.send !== 'function')
    || (localSmsSandbox !== undefined && (sms !== undefined || typeof localSmsSandbox?.send !== 'function'))) {
    throw new TypeError('Valid contact delivery adapters are required');
  }

  return Object.freeze({
    send(command) {
      if (localSmsSandbox && command?.channel === 'PHONE' && command.kind === 'OTP') {
        return localSmsSandbox.send({ ...command, channel: 'SMS' });
      }
      // Synthetic non-routable fixture contacts never leave the process via SMTP/SMS.
      if (isFixtureDeliveryCommand(command)) {
        return Promise.resolve({ status: 'ACCEPTED', skipped: true, code: FIXTURE_EMAIL_SKIP_CODE });
      }
      if (command?.channel === 'EMAIL' && email) return email.send(command);
      if (command?.channel === 'PHONE' && sms) return sms.send({ ...command, channel: 'SMS' });
      return fallback.send(command);
    }
  });
}
