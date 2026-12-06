import { describe, expect, jest, test } from '@jest/globals';
import { createProviderPortOverrides } from '../../src/config/provider-ports.js';

const fallback = { send: jest.fn(async () => ({ status: 'FAILED', code: 'PROVIDER_UNAVAILABLE' })) };
const contact = '+84912345678';
const operationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('P11/P12 provider port composition', () => {
  test('routes a flagged fixture OTP to the local terminal and keeps it out of the live provider', async () => {
    const fetchImpl = jest.fn();
    const terminal = jest.spyOn(console, 'log').mockImplementation(() => {});
    const command = {
      channel: 'PHONE', kind: 'OTP', isFixture: true, to: contact,
      operationId, purpose: 'LOGIN', code: '004201', expiresAt: new Date(Date.now() + 60000).toISOString()
    };
    const sandbox = createProviderPortOverrides({
      env: { NODE_ENV: 'development', SMS_ENABLED: 'true', SPEEDSMS_SANDBOX: 'true',
        MONGO_URI: 'mongodb://127.0.0.1:27018/?replicaSet=pwc-local', MONGO_DB: 'paw_world_care_dev' },
      fallbackContactDelivery: fallback, fetchImpl
    });
    const live = createProviderPortOverrides({
      env: { SMS_ENABLED: 'true', SPEEDSMS_ACCESS_TOKEN: 'synthetic-token' },
      fallbackContactDelivery: fallback, fetchImpl
    });
    try {
      await expect(sandbox.contactDelivery.send(command)).resolves.toMatchObject({ code: 'SPEEDSMS_LOCAL_SANDBOX' });
      await expect(live.contactDelivery.send(command)).resolves.toMatchObject({ skipped: true });
      expect(terminal.mock.calls).toEqual([['[SpeedSMS local sandbox] LOGIN OTP: 004201']]);
      expect(fetchImpl).not.toHaveBeenCalled();
    } finally { terminal.mockRestore(); }
  });

  test('preserves the fail-closed base when both providers are disabled', () => {
    expect(createProviderPortOverrides({
      env: { EMAIL_ENABLED: 'false', SMS_ENABLED: 'false' }, fallbackContactDelivery: fallback
    })).toEqual({});
  });

  test('routes email to SMTP and maps PHONE to SMS without real network calls', async () => {
    const mails = [];
    const smsRequests = [];
    const overrides = createProviderPortOverrides({
      env: {
        EMAIL_ENABLED: 'true', SMTP_HOST: 'smtp.example.test', SMTP_PORT: '587',
        SMTP_USER: 'synthetic-user', SMTP_PASSWORD: 'synthetic-password', EMAIL_FROM: 'noreply@example.test',
        SMS_ENABLED: 'true', SPEEDSMS_ACCESS_TOKEN: 'synthetic-token'
      },
      fallbackContactDelivery: fallback,
      createTransport: () => ({
        sendMail: async mail => { mails.push(mail); return { accepted: [mail.to], rejected: [] }; },
        close() {}
      }),
      fetchImpl: async (_url, options) => {
        smsRequests.push(JSON.parse(options.body));
        return { ok: true, status: 200, json: async () => ({ status: 'success', code: '00', data: { tranId: 123, totalSMS: 1, invalidPhone: [] } }) };
      }
    });

    const emailCommand = {
      kind: 'OTP', channel: 'EMAIL', to: 'owner@example.test', purpose: 'LOGIN',
      operationId, code: '004201', expiresAt: new Date(Date.now() + 60000).toISOString()
    };
    const phoneCommand = {
      kind: 'OTP', channel: 'PHONE', to: contact, purpose: 'LOGIN',
      operationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', code: '004202',
      expiresAt: new Date(Date.now() + 60000).toISOString()
    };

    await expect(overrides.contactDelivery.send(emailCommand)).resolves.toMatchObject({ status: 'ACCEPTED' });
    await expect(overrides.contactDelivery.send(phoneCommand)).resolves.toMatchObject({
      status: 'ACCEPTED', code: 'SPEEDSMS_ACCEPTED'
    });
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: emailCommand.to, subject: expect.any(String) });
    expect(smsRequests).toHaveLength(1);
    expect(smsRequests[0]).toMatchObject({ to: ['84912345678'], sms_type: 4, sender: '' });
    expect(JSON.stringify(smsRequests[0])).toContain(phoneCommand.code);
    expect(fallback.send).not.toHaveBeenCalled();
  });
});
