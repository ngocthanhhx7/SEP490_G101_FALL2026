import { describe, expect, jest, test } from '@jest/globals';
import { createSmsDelivery } from '../../src/services/sms-delivery.service.js';

const NOW = Date.parse('2026-10-14T00:00:00.000Z');
const command = overrides => ({ channel: 'SMS', kind: 'OTP', to: '+84901234567',
  operationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', purpose: 'LOGIN', code: '012345',
  expiresAt: new Date(NOW + 300000).toISOString(), ...overrides });
const response = (code = '00', status = 200, data = { tranId: 123, totalSMS: 1, invalidPhone: [] }) => ({
  status, ok: status >= 200 && status < 300,
  json: async () => ({ status: code === '00' ? 'success' : 'error', code, data })
});
const create = options => createSmsDelivery({ accessToken: 'synthetic-token',
  fetchImpl: jest.fn(async () => response()), clock: () => NOW, timeoutMs: 100, ...options });

describe('SpeedSMS OTP delivery adapter (fake HTTP provider only)', () => {
  test.each([['', 4], ['PawWorld', 3]])('sends one authenticated JSON POST for sender %j', async (sender, smsType) => {
    const fetchImpl = jest.fn(async () => response());
    const result = await create({ fetchImpl, sender }).send(command());
    expect(result).toEqual({ status: 'ACCEPTED', code: 'SPEEDSMS_ACCEPTED', retryable: false, uncertain: false, attempts: 1 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, options] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.speedsms.vn/index.php/sms/send');
    expect(options).toMatchObject({ method: 'POST', redirect: 'error', headers: {
      'content-type': 'application/json',
      authorization: 'Basic ' + Buffer.from('synthetic-token:x').toString('base64')
    } });
    expect(JSON.parse(options.body)).toEqual({
      to: ['84901234567'], content: 'Ma xac nhan cua ban la 012345', sms_type: smsType, sender
    });
  });

  test('does not mark a filtered recipient, zero messages or malformed reply as sent', async () => {
    for (const [data, code] of [
      [{ tranId: 123, totalSMS: 0, invalidPhone: ['84901234567'] }, 'INVALID_PHONE'],
      [{ tranId: 123, totalSMS: 0, invalidPhone: [] }, 'PROVIDER_ERROR'],
      [{ totalSMS: 1, invalidPhone: [] }, 'PROVIDER_ERROR'],
      [null, 'PROVIDER_ERROR']
    ]) {
      const deliver = create({ fetchImpl: jest.fn(async () => response('00', 200, data)) });
      await expect(deliver.send(command())).resolves.toMatchObject({ status: 'FAILED', code });
    }
  });

  test('coalesces concurrent same-operation calls and rejects payload reuse with a different OTP', async () => {
    let release;
    const fetchImpl = jest.fn(() => new Promise(resolve => { release = () => resolve(response()); }));
    const delivery = create({ fetchImpl });
    const first = delivery.send(command());
    const second = delivery.send(command());
    await Promise.resolve();
    const conflict = await delivery.send(command({ code: '999999' }));
    expect(conflict.code).toBe('OPERATION_CONFLICT');
    release();
    expect(await Promise.all([first, second])).toEqual([
      { status: 'ACCEPTED', code: 'SPEEDSMS_ACCEPTED', retryable: false, uncertain: false, attempts: 1 },
      { status: 'ACCEPTED', code: 'SPEEDSMS_ACCEPTED', retryable: false, uncertain: false, attempts: 1 }
    ]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('maps provider codes and HTTP throttling safely', async () => {
    for (const [providerCode, code, uncertain] of [
      ['007', 'CONFIGURATION_INVALID', false],
      ['008', 'CONFIGURATION_INVALID', false],
      ['009', 'CONFIGURATION_INVALID', false],
      ['101', 'CONFIGURATION_INVALID', false],
      ['105', 'INVALID_PHONE', false],
      ['110', 'CONFIGURATION_INVALID', false],
      ['113', 'CONFIGURATION_INVALID', false],
      ['300', 'ACCOUNT_BALANCE_LOW', false],
      ['999', 'PROVIDER_ERROR', true]
    ]) {
      const result = await create({ fetchImpl: jest.fn(async () => response(providerCode)) }).send(command());
      expect(result).toMatchObject({ status: 'FAILED', code, uncertain, attempts: 1 });
    }
    const limited = await create({ fetchImpl: jest.fn(async () => response('00', 429)) }).send(command());
    expect(limited).toMatchObject({ code: 'RATE_LIMITED', retryable: true, uncertain: false });
  });

  test('does not retry ambiguous timeout or server errors', async () => {
    const fetchImpl = jest.fn((url, options) => new Promise((_, reject) => {
      options.signal.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })), { once: true });
    }));
    const timeout = await create({ fetchImpl, timeoutMs: 5 }).send(command());
    expect(timeout).toMatchObject({ code: 'TIMEOUT', retryable: false, uncertain: true, attempts: 1 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const serverErrorFetch = jest.fn(async () => response('500', 500));
    const serverError = await create({ fetchImpl: serverErrorFetch }).send(command());
    expect(serverError).toMatchObject({ code: 'PROVIDER_ERROR', retryable: false, uncertain: true, attempts: 1 });
    expect(serverErrorFetch).toHaveBeenCalledTimes(1);
  });

  test('does not leak OTP, recipient, or credentials to logger', async () => {
    const logger = jest.fn();
    await create({ logger }).send(command());
    const logs = JSON.stringify(logger.mock.calls);
    expect(logs).not.toContain('012345');
    expect(logs).not.toContain('84901234567');
    expect(logs).not.toContain('synthetic-token');
    expect(logger).toHaveBeenCalledWith({ event: 'SMS_ATTEMPT', status: 'ACCEPTED', code: 'SPEEDSMS_ACCEPTED' });
  });
});

test('legacy phone applicants can receive an application status OTP through the SMS adapter', async () => {
  await expect(create().send(command({ purpose: 'APPLICATION_STATUS' }))).resolves.toMatchObject({ status: 'ACCEPTED' });
});
