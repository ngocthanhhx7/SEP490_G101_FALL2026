import { expect, jest, test } from '@jest/globals';
import { createProviderPortOverrides } from '../../src/config/provider-ports.js';

const eotp = {
  EOTP_ENABLED: 'true', EASYOTP_API_KEY: 'eo_live_' + '1'.repeat(16),
  EASYOTP_API_SECRET: 'eo_sec_' + '2'.repeat(32)
};
const contact = '+84901888484';

test('ignores former eSMS settings without activating a provider', () => {
  const fallbackContactDelivery = { send: jest.fn() };
  expect(createProviderPortOverrides({
    env: { SMS_ENABLED: 'true', ESMS_API_KEY: 'obsolete' }, fallbackContactDelivery
  })).toEqual({});
});

test('composes SMTP and eOTP, with provider codes kept outside the app delivery response', async () => {
  const mails = [];
  const id = 'b1'.repeat(16);
  const fallbackContactDelivery = { send: jest.fn() };
  const fetchImpl = jest.fn(async (url, options) => {
    if (url.endsWith('/otp/send')) {
      expect(JSON.parse(options.body)).toEqual({ phone: contact, channel: 'sms', sandbox: true });
      return globalThis.Response.json({ ok: true, sandbox: true, phone_e164: contact,
        request_id: id, expires_in: 300, cost: 0, sandbox_code: '000001' });
    }
    expect(JSON.parse(options.body)).toEqual({ phone: contact, request_id: id, code: '000001' });
    return globalThis.Response.json({ ok: true, verified: true });
  });
  const { contactDelivery } = createProviderPortOverrides({
    env: { ...eotp, EMAIL_ENABLED: 'true', SMTP_HOST: 'smtp.example.test', SMTP_PORT: '587',
      SMTP_USER: 'synthetic-user', SMTP_PASSWORD: 'synthetic-password', EMAIL_FROM: 'noreply@example.test' },
    fetchImpl, fallbackContactDelivery,
    createTransport: () => ({ sendMail: async mail => { mails.push(mail); return { accepted: [mail.to] }; }, close() {} })
  });
  await expect(contactDelivery.send({ kind: 'OTP', channel: 'EMAIL', to: 'owner@example.test',
    purpose: 'LOGIN', operationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', code: '004201',
    expiresAt: new Date(Date.now() + 60000).toISOString() })).resolves.toMatchObject({ status: 'ACCEPTED' });
  await expect(contactDelivery.phoneOtp.send({ phone: contact })).resolves.toEqual({
    status: 'ACCEPTED', code: 'EOTP_ACCEPTED', requestId: id, expiresInSeconds: 300
  });
  await expect(contactDelivery.phoneOtp.verify({ phone: contact, requestId: id, code: '000001' })).resolves.toBe('VERIFIED');
  expect(mails).toHaveLength(1);
  expect(fallbackContactDelivery.send).not.toHaveBeenCalled();
});

test('refuses the public test number in live mode and other numbers in sandbox', async () => {
  const fallbackContactDelivery = { send: jest.fn() };
  const fetchImpl = jest.fn();
  for (const [sandbox, phone] of [['false', contact], ['true', '+84912345678']]) {
    const { contactDelivery } = createProviderPortOverrides({
      env: { ...eotp, EOTP_SANDBOX: sandbox }, fallbackContactDelivery, fetchImpl
    });
    await expect(contactDelivery.phoneOtp.send({ phone })).resolves.toMatchObject({ status: 'FAILED' });
  }
  expect(fetchImpl).not.toHaveBeenCalled();
});
