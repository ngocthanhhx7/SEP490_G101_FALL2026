import { AppError } from '../utils/app-error.js';
import { DEFAULT_SMS_OTP_TEMPLATE, isSmsOtpTemplate } from '../validators/sms-template.validator.js';
function invalid(fields) {
  throw new AppError(
    503,
    'SMS_CONFIGURATION_INVALID',
    'SMS configuration is invalid',
    { fields }
  );
}

function safeCredential(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 512 &&
    !/[^\x21-\x39\x3b-\x7e]/.test(value)
  );
}

export function loadSpeedSmsConfig(env = process.env) {
  const sandbox = env.SPEEDSMS_SANDBOX ?? 'false';
  if (sandbox !== 'true' && sandbox !== 'false') invalid(['SPEEDSMS_SANDBOX']);
  if (sandbox === 'true') {
    const fields = [];
    if (env.SMS_ENABLED !== 'true') fields.push('SMS_ENABLED');
    if (env.NODE_ENV !== 'development') fields.push('NODE_ENV');
    if ((env.HOST ?? '127.0.0.1') !== '127.0.0.1') fields.push('HOST');
    // Match the repository's dedicated local Mongo helper, never the VPS tunnel.
    if (env.MONGO_URI !== 'mongodb://127.0.0.1:27018/?replicaSet=pwc-local') fields.push('MONGO_URI');
    if (env.MONGO_DB !== 'paw_world_care_dev') fields.push('MONGO_DB');
    if (fields.length) invalid(['SPEEDSMS_SANDBOX', ...fields]);
    return { sandbox: true };
  }
  if (env.SMS_ENABLED === undefined || env.SMS_ENABLED === 'false') return null;
  if (env.SMS_ENABLED !== 'true') invalid(['SMS_ENABLED']);
  const fields = [];
  if (!safeCredential(env.SPEEDSMS_ACCESS_TOKEN)) fields.push('SPEEDSMS_ACCESS_TOKEN');
  const sender = env.SPEEDSMS_SENDER ?? '';
  if (typeof sender !== 'string' || (sender !== '' &&
    (sender.trim() !== sender || !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,10}$/.test(sender))))
    fields.push('SPEEDSMS_SENDER');

  const timeoutMs = Number(env.SMS_TIMEOUT_MS ?? '10000');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30000)
    fields.push('SMS_TIMEOUT_MS');
  const otpTemplate = env.SPEEDSMS_OTP_TEMPLATE ?? DEFAULT_SMS_OTP_TEMPLATE;
  if (!isSmsOtpTemplate(otpTemplate)) fields.push('SPEEDSMS_OTP_TEMPLATE');
  if (fields.length) invalid(fields);

  return {
    accessToken: env.SPEEDSMS_ACCESS_TOKEN,
    sender,
    timeoutMs,
    otpTemplate
  };
}
