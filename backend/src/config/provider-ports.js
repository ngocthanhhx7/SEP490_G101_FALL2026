import nodemailer from 'nodemailer';
import { createEmailPortOverrides } from '../services/smtp-email.service.js';
import { createEotpPhoneOtp } from '../services/eotp-phone-otp.service.js';
import { createSmsPortOverrides } from '../services/esms-sms.service.js';
import { createContactDelivery } from '../services/contact-delivery.service.js';
import { createR2PortOverrides } from '../services/r2-private-media.service.js';

export function createProviderPortOverrides({ env = process.env, fallbackContactDelivery,
  createTransport = nodemailer.createTransport, fetchImpl, clock, sleep, logger = () => {} } = {}) {
  const email = createEmailPortOverrides({ env, createTransport, clock, sleep, logger });
  const sms = createSmsPortOverrides({ env, fetchImpl, clock, logger });
  const phoneOtp = createEotpPhoneOtp({ env, fetchImpl });
  const overrides = { ...email, ...sms, ...createR2PortOverrides({ env }) };

  if (email.contactDelivery || sms.contactDelivery || phoneOtp) {
    overrides.contactDelivery = createContactDelivery({
      email: email.contactDelivery,
      sms: sms.contactDelivery,
      phoneOtp,
      fallback: fallbackContactDelivery,
      allowedFixtureOtpEmails: env.FIXTURE_OTP_ALLOWED_EMAILS
    });
  }

  return overrides;
}
