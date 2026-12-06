import { loadSpeedSmsConfig } from '../config/speedsms.js';
export { loadSpeedSmsConfig } from '../config/speedsms.js';
import { createSmsDelivery } from './sms-delivery.service.js';
import { renderSms } from './sms-template.service.js';

// P34 composes this channel-specific contactDelivery with P11 and dispatches by command.channel.
export function createSmsPortOverrides({
  env = process.env,
  fetchImpl,
  clock,
  logger,
  writeLocalOtp = ({ code, purpose }) => console.log(`[SpeedSMS local sandbox] ${purpose} OTP: ${code}`)
} = {}) {
  const config = loadSpeedSmsConfig(env);
  if (!config) return {}; // Keep P02's fail-closed PROVIDER_UNAVAILABLE default when disabled.
  if (config.sandbox) {
    return { localSmsSandbox: Object.freeze({
      async send(command) {
        const message = renderSms(command, (clock ?? Date.now)());
        if (message.error) return { ...failureInvalidRequest(), code: message.error };
        try {
          writeLocalOtp({ code: command.code, purpose: message.purpose });
        } catch {
          return { ...failureInvalidRequest(), code: 'PROVIDER_UNAVAILABLE' };
        }
        return { status: 'ACCEPTED', code: 'SPEEDSMS_LOCAL_SANDBOX', retryable: false, uncertain: false, attempts: 0 };
      }
    }) };
  }
  const delivery = createSmsDelivery({ ...config, fetchImpl, clock, logger });
  return {
    contactDelivery: Object.freeze({
      send: (command) =>
        command?.channel === 'SMS' && command?.kind === 'OTP'
          ? delivery.send(command)
          : Promise.resolve(failureInvalidRequest())
    })
  };
}

function failureInvalidRequest() {
  return {
    status: 'FAILED',
    code: 'INVALID_REQUEST',
    retryable: false,
    uncertain: false,
    attempts: 0
  };
}
