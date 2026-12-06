import { describe, expect, jest, test } from '@jest/globals';
import { AppError } from '../../src/utils/app-error.js';
import { createSmsPortOverrides, loadSpeedSmsConfig } from '../../src/services/speedsms-sms.service.js';

const validEnv = { SMS_ENABLED: 'true', SPEEDSMS_ACCESS_TOKEN: 'synthetic-token', SMS_TIMEOUT_MS: '10000' };

describe('SpeedSMS configuration and contact delivery port', () => {
  const sandboxEnv = {
    SMS_ENABLED: 'true', SPEEDSMS_SANDBOX: 'true', NODE_ENV: 'development', HOST: '127.0.0.1',
    MONGO_URI: 'mongodb://127.0.0.1:27018/?replicaSet=pwc-local', MONGO_DB: 'paw_world_care_dev'
  };

  test.each([
    { NODE_ENV: 'production', SMS_ENABLED: 'false' },
    { NODE_ENV: 'production' },
    { HOST: '0.0.0.0' },
    { MONGO_URI: 'mongodb://127.0.0.1:27019/?replicaSet=rs0' },
    { MONGO_DB: 'paw_world_care' },
    { SPEEDSMS_SANDBOX: 'yes' }
  ])('rejects unsafe sandbox configuration %j', overrides => {
    expect(() => loadSpeedSmsConfig({ ...sandboxEnv, ...overrides })).toThrow(AppError);
  });

  test('local sandbox reports a valid OTP to terminal only without token or outbound request', async () => {
    const fetchImpl = jest.fn();
    const writeLocalOtp = jest.fn();
    const clock = () => Date.parse('2026-10-14T00:00:00.000Z');
    const { localSmsSandbox: contactDelivery } = createSmsPortOverrides({ env: sandboxEnv, fetchImpl, clock, writeLocalOtp });
    const command = { channel: 'SMS', kind: 'OTP', to: '+84901234567',
      operationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', purpose: 'LOGIN',
      code: '012345', expiresAt: '2026-10-14T00:05:00.000Z' };
    await expect(contactDelivery.send({ ...command, to: 'invalid' })).resolves.toMatchObject({ code: 'INVALID_PHONE' });
    await expect(contactDelivery.send(command)).resolves.toMatchObject({ status: 'ACCEPTED', code: 'SPEEDSMS_LOCAL_SANDBOX' });
    expect(writeLocalOtp.mock.calls).toEqual([[{ code: '012345', purpose: 'LOGIN' }]]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('disabled returns null and leaves P02 fail-closed provider in place', () => {
    expect(loadSpeedSmsConfig({})).toBeNull();
    expect(loadSpeedSmsConfig({ SMS_ENABLED: 'false' })).toBeNull();
    expect(createSmsPortOverrides({ env: { SMS_ENABLED: 'false' } })).toEqual({});
  });

  test('validates missing credentials and bounded timeout without exposing values', () => {
    expect(() => loadSpeedSmsConfig({ ...validEnv, SPEEDSMS_ACCESS_TOKEN: '' })).toThrow(AppError);
    expect(() => loadSpeedSmsConfig({ ...validEnv, SMS_TIMEOUT_MS: '99999' })).toThrow(AppError);
    expect(() => loadSpeedSmsConfig({ ...validEnv, SPEEDSMS_OTP_TEMPLATE: 'missing placeholder' })).toThrow(AppError);
    try { loadSpeedSmsConfig({ ...validEnv, SPEEDSMS_ACCESS_TOKEN: '' }); } catch (error) {
      expect(error.code).toBe('SMS_CONFIGURATION_INVALID');
      expect(error.details.fields).toContain('SPEEDSMS_ACCESS_TOKEN');
      expect(JSON.stringify(error)).not.toContain('synthetic-token');
    }
  });

  test('passes the configured approved template unchanged to the provider', async () => {
    const fetchImpl = jest.fn(async () => ({ status: 200, ok: true, json: async () => ({ status: 'success', code: '00', data: { tranId: 123, totalSMS: 1, invalidPhone: [] } }) }));
    const now = Date.parse('2026-10-29T00:00:00Z');
    const { contactDelivery } = createSmsPortOverrides({ env: { ...validEnv,
      SPEEDSMS_OTP_TEMPLATE: '{code} la ma xac minh dang ky Baotrixemay cua ban' }, fetchImpl, clock: () => now });
    await contactDelivery.send({ channel: 'SMS', kind: 'OTP', to: '+84901234567',
      operationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', purpose: 'LOGIN', code: '012345',
      expiresAt: new Date(now + 300000).toISOString() });
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).content).toBe('012345 la ma xac minh dang ky Baotrixemay cua ban');
  });

  test('routes only SMS OTP commands and uses injected fake provider', async () => {
    const fetchImpl = jest.fn(async () => ({ status: 200, ok: true, json: async () => ({ status: 'success', code: '00', data: { tranId: 123, totalSMS: 1, invalidPhone: [] } }) }));
    const { contactDelivery } = createSmsPortOverrides({ env: validEnv, fetchImpl, clock: () => Date.parse('2026-10-14T00:00:00.000Z') });
    const invalid = await contactDelivery.send({ channel: 'EMAIL', kind: 'OTP' });
    expect(invalid.code).toBe('INVALID_REQUEST');
    const result = await contactDelivery.send({ channel: 'SMS', kind: 'OTP', to: '+84901234567',
      operationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', purpose: 'REGISTER', code: '012345',
      expiresAt: '2026-10-14T00:05:00.000Z' });
    expect(result.status).toBe('ACCEPTED');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
