import { AppError } from '../utils/app-error.js';

const BASE_URL = 'https://eotp.com.vn/api/v1';

export function loadEotpConfig(env = process.env) {
  if (env.EOTP_ENABLED === undefined || env.EOTP_ENABLED === 'false') return undefined;

  const fields = [];
  const sandboxValue = env.EOTP_SANDBOX ?? 'true';
  const sandbox = sandboxValue === 'true';
  const baseUrl = env.EOTP_BASE_URL?.trim() || BASE_URL;
  const timeoutMs = Number(env.EOTP_TIMEOUT_MS ?? '35000');
  if (env.EOTP_ENABLED !== 'true') fields.push('EOTP_ENABLED');
  if (!/^eo_live_[a-z0-9]{16}$/i.test(env.EASYOTP_API_KEY ?? '')) fields.push('EASYOTP_API_KEY');
  if (!/^eo_sec_[a-z0-9]{32}$/i.test(env.EASYOTP_API_SECRET ?? '')) fields.push('EASYOTP_API_SECRET');
  if (!['true', 'false'].includes(sandboxValue) || (sandbox && env.NODE_ENV === 'production')) fields.push('EOTP_SANDBOX');
  if (baseUrl !== BASE_URL) fields.push('EOTP_BASE_URL');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000) fields.push('EOTP_TIMEOUT_MS');
  if (fields.length) throw new AppError(503, 'EOTP_CONFIGURATION_INVALID', 'eOTP configuration is invalid', { fields });

  return Object.freeze({ apiKey: env.EASYOTP_API_KEY, apiSecret: env.EASYOTP_API_SECRET, baseUrl, timeoutMs, sandbox });
}
