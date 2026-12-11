import { loadEotpConfig } from '../config/eotp.js';

const TEST_PHONE = '+84901888484';
const REQUEST_ID = /^[a-f0-9]{32}$/i;

export function createEotpPhoneOtp({ env, fetchImpl = globalThis.fetch }) {
  const config = loadEotpConfig(env);
  if (!config) return undefined;
  const { apiKey, apiSecret, baseUrl, timeoutMs, sandbox } = config;

  async function post(path, body, deadline) {
    const timeout = globalThis.AbortSignal.timeout(timeoutMs);
    try {
      const response = await fetchImpl(`${baseUrl}/${path}`, {
        method: 'POST',
        headers: {
          'X-Api-Key': apiKey,
          'X-Api-Secret': apiSecret,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: deadline ? globalThis.AbortSignal.any([deadline, timeout]) : timeout
      });
      return { status: response.status, data: await response.json() };
    } catch {
      return { status: 0, data: null };
    }
  }

  return Object.freeze({
    async send({ phone, deadline }) {
      if (sandbox !== (phone === TEST_PHONE)) return { status: 'FAILED', code: 'EOTP_RECIPIENT_UNAVAILABLE' };
      const { status, data } = await post('otp/send', { phone, channel: 'sms', ...(sandbox ? { sandbox: true } : {}) }, deadline);
      const accepted = status === 200 && data?.ok === true
        && typeof data.request_id === 'string' && REQUEST_ID.test(data.request_id)
        && data.phone_e164 === phone && ['queued', 'sent', undefined].includes(data.status)
        && Number.isInteger(data.expires_in) && data.expires_in > 0
        && data.test_mode !== true && (!data.code_type || data.code_type === 'digits')
        && (sandbox ? data.sandbox === true && data.cost === 0 : data.sandbox !== true);
      if (!accepted) return { status: 'FAILED', code: 'EOTP_DELIVERY_FAILED' };
      return { status: 'ACCEPTED', code: 'EOTP_ACCEPTED', requestId: data.request_id, expiresInSeconds: data.expires_in };
    },
    async verify({ phone, requestId, code, deadline }) {
      if (typeof requestId !== 'string' || !REQUEST_ID.test(requestId) || sandbox !== (phone === TEST_PHONE)) return 'UNAVAILABLE';
      const { status, data } = await post('otp/verify', { request_id: requestId, phone, code }, deadline);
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
