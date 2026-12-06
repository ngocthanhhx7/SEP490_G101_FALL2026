// Operator-only smoke test. Never imported by the HTTP runtime.
import { randomInt, randomUUID } from 'node:crypto';
import { loadSpeedSmsConfig } from '../src/config/speedsms.js';
import { createSmsDelivery } from '../src/services/sms-delivery.service.js';
import { normalizeVietnamPhone } from '../src/services/sms-template.service.js';

try {
  if (process.argv.slice(2).join(' ') !== '--live') throw new Error('LIVE_FLAG_REQUIRED');
  const phone = normalizeVietnamPhone(process.env.SPEEDSMS_TEST_PHONE);
  if (!phone) throw new Error('INVALID_TEST_PHONE');
  const config = loadSpeedSmsConfig();
  if (!config) throw new Error('SMS_DISABLED');
  if (config.sandbox) throw new Error('LIVE_REQUIRES_SANDBOX_OFF');
  const result = await createSmsDelivery(config).send({
    channel: 'SMS', kind: 'OTP', to: phone, operationId: randomUUID(), purpose: 'LOGIN',
    code: String(randomInt(0, 1000000)).padStart(6, '0'),
    expiresAt: new Date(Date.now() + 300000).toISOString()
  });
  console.log(JSON.stringify(result));
  if (result.status !== 'ACCEPTED') process.exitCode = 1;
} catch (error) {
  const allowed = ['LIVE_FLAG_REQUIRED', 'INVALID_TEST_PHONE', 'SMS_DISABLED', 'LIVE_REQUIRES_SANDBOX_OFF'];
  console.error(JSON.stringify({
    code: error.code === 'SMS_CONFIGURATION_INVALID' ? error.code :
      allowed.includes(error.message) ? error.message : 'CHECK_CONFIGURATION_OR_TEST_INPUT',
    ...(Array.isArray(error.details?.fields) ? { fields: error.details.fields } : {})
  }));
  process.exitCode = 1;
}
