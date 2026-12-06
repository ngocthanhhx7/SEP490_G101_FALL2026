import { createHash } from 'node:crypto';
import { renderSms } from './sms-template.service.js';
import { DEFAULT_SMS_OTP_TEMPLATE, isSmsOtpTemplate } from '../validators/sms-template.validator.js';

const SPEEDSMS_SEND_URL = 'https://api.speedsms.vn/index.php/sms/send';

function failure(code, retryable = false, uncertain = false, attempts = 0) {
  return { status: 'FAILED', code, retryable, uncertain, attempts };
}

function mapSpeedSmsCode(code) {
  switch (String(code)) {
    case '007':
    case '008':
    case '009':
    case '101':
    case '110':
    case '113': return failure('CONFIGURATION_INVALID');
    case '105': return failure('INVALID_PHONE');
    case '300': return failure('ACCOUNT_BALANCE_LOW');
    default: return failure('PROVIDER_ERROR', false, true);
  }
}

export function createSmsDelivery({ accessToken, sender = '',
  otpTemplate = DEFAULT_SMS_OTP_TEMPLATE, fetchImpl = globalThis.fetch, timeoutMs = 10000, clock = Date.now, logger = () => {} }) {
  if (typeof accessToken !== 'string' || !accessToken || typeof sender !== 'string'
    || typeof fetchImpl !== 'function' || !isSmsOtpTemplate(otpTemplate)
    || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) {
    throw new TypeError('Invalid SMS adapter configuration');
  }

  const inFlight = new Map();
  const authorization = 'Basic ' + Buffer.from(accessToken + ':x').toString('base64');
  const safeLog = result => {
    // Never pass the OTP, phone, credentials, request body, raw response or exception to a logger.
    try { logger({ event: 'SMS_ATTEMPT', status: result.status, code: result.code }); } catch { /* logging cannot affect delivery */ }
  };

  async function deliver(message) {
    if (clock() >= message.expiry) return failure('EXPIRED');

    const controller = new globalThis.AbortController();
    let timedOut = false;
    let timer;
    const body = {
      to: [message.to.slice(1)],
      content: message.content,
      sms_type: sender ? 3 : 4,
      sender
    };
    const request = Promise.resolve().then(async () => {
      const response = await fetchImpl(SPEEDSMS_SEND_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization },
        redirect: 'error',
        body: JSON.stringify(body),
        signal: controller.signal
      });
      if (response.status === 429) return failure('RATE_LIMITED', true, false, 1);
      if ([401, 403].includes(response.status)) return failure('CONFIGURATION_INVALID', false, false, 1);
      if (!response.ok) {
        return response.status >= 500
          ? failure('PROVIDER_ERROR', false, true, 1)
          : failure('PROVIDER_REJECTED', false, false, 1);
      }

      const payload = await response.json();
      if (payload?.status === 'error') return { ...mapSpeedSmsCode(payload.code), attempts: 1 };
      const { data } = payload ?? {};
      if (payload?.status !== 'success' || payload.code !== '00' || !Array.isArray(data?.invalidPhone)) {
        return failure('PROVIDER_ERROR', false, true, 1);
      }
      if (data.invalidPhone.length) return failure('INVALID_PHONE', false, false, 1);
      if (!/^[1-9]\d{0,31}$/.test(String(data.tranId)) || !/^[1-9]\d*$/.test(String(data.totalSMS))) {
        return failure('PROVIDER_ERROR', false, true, 1);
      }
      return { status: 'ACCEPTED', code: 'SPEEDSMS_ACCEPTED', retryable: false, uncertain: false, attempts: 1 };
    });
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
        reject(new Error('SMS request timed out'));
      }, timeoutMs);
    });

    let result;
    try {
      result = await Promise.race([request, deadline]);
    } catch {
      result = timedOut ? failure('TIMEOUT', false, true, 1) : failure('PROVIDER_ERROR', false, true, 1);
    } finally {
      clearTimeout(timer);
    }
    safeLog(result);
    return result;
  }

  return Object.freeze({
    send(command) {
      const message = renderSms(command, clock(), otpTemplate);
      if (message.error) return Promise.resolve(failure(message.error));

      const fingerprint = createHash('sha256').update(JSON.stringify(message)).digest('hex');
      const existing = inFlight.get(message.operationId);
      if (existing) return existing.fingerprint === fingerprint ? existing.promise
        : Promise.resolve(failure('OPERATION_CONFLICT'));

      // Share concurrent calls. The provider does not document an idempotency key for this endpoint.
      const promise = Promise.resolve().then(() => deliver(message)).finally(() => inFlight.delete(message.operationId));
      inFlight.set(message.operationId, { fingerprint, promise });
      return promise;
    }
  });
}
