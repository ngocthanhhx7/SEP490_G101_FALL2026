import { describe, expect, jest, test } from '@jest/globals';
import { createContactDelivery } from '../../src/services/contact-delivery.service.js';
import { FIXTURE_EMAIL_SKIP_CODE } from '../../src/services/fixture-isolation.service.js';

describe('composed contact delivery', () => {
  test('keeps EMAIL commands on the SMTP adapter', async () => {
    const email = { send: jest.fn(async command => ({ status: 'ACCEPTED', command })) };
    const sms = { send: jest.fn() };
    const fallback = { send: jest.fn() };
    const delivery = createContactDelivery({ email, sms, fallback });
    const command = { channel: 'EMAIL', kind: 'OTP', to: 'owner@example.test' };

    await expect(delivery.send(command)).resolves.toMatchObject({ status: 'ACCEPTED', command });
    expect(email.send).toHaveBeenCalledWith(command);
    expect(sms.send).not.toHaveBeenCalled();
    expect(fallback.send).not.toHaveBeenCalled();
  });

  test('maps P06 PHONE to the P12 SMS adapter channel', async () => {
    const sms = { send: jest.fn(async command => ({ status: 'ACCEPTED', command })) };
    const delivery = createContactDelivery({
      email: { send: jest.fn() }, sms, fallback: { send: jest.fn() }
    });
    const command = { channel: 'PHONE', kind: 'OTP', to: '+84912345678' };

    await expect(delivery.send(command)).resolves.toMatchObject({
      status: 'ACCEPTED', command: { ...command, channel: 'SMS' }
    });
    expect(sms.send).toHaveBeenCalledWith({ ...command, channel: 'SMS' });
  });

  test('uses the P02 fail-closed adapter when a channel is unavailable', async () => {
    const fallback = { send: jest.fn(async () => ({ status: 'FAILED', code: 'PROVIDER_UNAVAILABLE' })) };
    const delivery = createContactDelivery({ sms: { send: jest.fn() }, fallback });
    const command = { channel: 'EMAIL', kind: 'OTP' };

    await expect(delivery.send(command)).resolves.toEqual({ status: 'FAILED', code: 'PROVIDER_UNAVAILABLE' });
    expect(fallback.send).toHaveBeenCalledWith(command);
  });

  test('skips fixture contact deliveries by default, and allows only explicitly allowlisted non-synthetic OTP emails', async () => {
    const email = { send: jest.fn(async command => ({ status: 'ACCEPTED', command })) };
    const sms = { send: jest.fn(async command => ({ status: 'ACCEPTED', command })) };
    const fallback = { send: jest.fn() };
    const defaultDelivery = createContactDelivery({ email, sms, fallback });

    await expect(defaultDelivery.send({
      channel: 'EMAIL', kind: 'OTP', purpose: 'LOGIN', to: 'fixture.otp@gmail.com', isFixture: true
    })).resolves.toEqual({ status: 'ACCEPTED', skipped: true, code: FIXTURE_EMAIL_SKIP_CODE });
    expect(email.send).not.toHaveBeenCalled();

    const allowlistedDelivery = createContactDelivery({
      email,
      sms,
      fallback,
      allowedFixtureOtpEmails: 'Fixture.OTP@gmail.com, synthetic.allowed@pawworld.example'
    });

    await expect(allowlistedDelivery.send({
      channel: 'EMAIL', kind: 'OTP', purpose: 'LOGIN', to: 'fixture.otp@gmail.com', isFixture: true
    })).resolves.toMatchObject({ status: 'ACCEPTED', command: { purpose: 'LOGIN', to: 'fixture.otp@gmail.com' } });
    expect(email.send).toHaveBeenCalledTimes(1);

    for (const deniedPurpose of ['REGISTER', 'CONTACT_CHANGE', 'APPLICATION_STATUS', undefined]) {
      await expect(allowlistedDelivery.send({
        channel: 'EMAIL',
        kind: 'OTP',
        ...(deniedPurpose === undefined ? {} : { purpose: deniedPurpose }),
        to: 'fixture.otp@gmail.com',
        isFixture: true
      })).resolves.toEqual({ status: 'ACCEPTED', skipped: true, code: FIXTURE_EMAIL_SKIP_CODE });
    }
    await expect(allowlistedDelivery.send({
      channel: 'EMAIL', kind: 'NOTIFICATION', purpose: 'LOGIN', to: 'fixture.otp@gmail.com', isFixture: true
    })).resolves.toEqual({ status: 'ACCEPTED', skipped: true, code: FIXTURE_EMAIL_SKIP_CODE });
    await expect(allowlistedDelivery.send({
      channel: 'EMAIL', kind: 'OTP', purpose: 'LOGIN', to: 'synthetic.allowed@pawworld.example', isFixture: true
    })).resolves.toEqual({ status: 'ACCEPTED', skipped: true, code: FIXTURE_EMAIL_SKIP_CODE });
    await expect(allowlistedDelivery.send({
      channel: 'PHONE', kind: 'OTP', purpose: 'LOGIN', to: '+84912345678', isFixture: true
    })).resolves.toEqual({ status: 'ACCEPTED', skipped: true, code: FIXTURE_EMAIL_SKIP_CODE });
    expect(email.send).toHaveBeenCalledTimes(1);
    expect(sms.send).not.toHaveBeenCalled();
  });
});
