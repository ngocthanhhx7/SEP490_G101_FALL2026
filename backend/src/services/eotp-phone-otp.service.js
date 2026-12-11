import { AppError } from '../utils/app-error.js';

const BASE_URL = 'https://eotp.com.vn/api/v1';
const TEST_PHONE = '+84901888484';
const REQUEST_ID = /^[a-f0-9]{32}$/i;

export function createEotpPhoneOtp({ env, fetchImpl = globalThis.fetch }) {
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

  async function post(path, body) {
    try {
      const response = await fetchImpl(`${baseUrl}/${path}`, {
        method: 'POST',
        headers: {
          'X-Api-Key': env.EASYOTP_API_KEY,
          'X-Api-Secret': env.EASYOTP_API_SECRET,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: globalThis.AbortSignal.timeout(timeoutMs)
      });
      return { status: response.status, data: await response.json() };
    } catch {
      return { status: 0, data: null };
    }
  }

  return Object.freeze({
    async send({ phone }) {
      if (sandbox !== (phone === TEST_PHONE)) return { status: 'FAILED', code: 'EOTP_RECIPIENT_UNAVAILABLE' };
      const { status, data } = await post('otp/send', { phone, channel: 'sms', ...(sandbox ? { sandbox: true } : {}) });
      const accepted = status === 200 && data?.ok === true
        && typeof data.request_id === 'string' && REQUEST_ID.test(data.request_id)
        && data.phone_e164 === phone && ['queued', 'sent', undefined].includes(data.status)
        && Number.isInteger(data.expires_in) && data.expires_in > 0
        && data.test_mode !== true && (!data.code_type || data.code_type === 'digits')
        && (sandbox ? data.sandbox === true && data.cost === 0 : data.sandbox !== true);
      if (!accepted) return { status: 'FAILED', code: 'EOTP_DELIVERY_FAILED' };
      return { status: 'ACCEPTED', code: 'EOTP_ACCEPTED', requestId: data.request_id, expiresInSeconds: data.expires_in };
    },
    async verify({ phone, requestId, code }) {
      if (typeof requestId !== 'string' || !REQUEST_ID.test(requestId) || sandbox !== (phone === TEST_PHONE)) return 'UNAVAILABLE';
      const { status, data } = await post('otp/verify', { request_id: requestId, phone, code });
      if (status === 200 && data?.ok === true && data.verified === true) return 'VERIFIED';
      if (data?.ok === false) {
        if (status === 400 && data.error === 'wrong_code') return 'INCORRECT';
        if (status === 429 && data.error === 'too_many_attempts') return 'LOCKED';
        if (status === 410 && data.error === 'expired') return 'EXPIRED';
        if (status === 404 && data.error === 'not_found') return 'INVALID';
      }
      return 'UNAVAILABLE';
    }
  });
}
