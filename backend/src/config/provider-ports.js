import nodemailer from 'nodemailer';
import { createEmailPortOverrides } from '../services/smtp-email.service.js';
import { createSmsPortOverrides } from '../services/speedsms-sms.service.js';
import { createContactDelivery } from '../services/contact-delivery.service.js';
import { createR2PortOverrides } from '../services/r2-private-media.service.js';

export function createProviderPortOverrides({ env = process.env, fallbackContactDelivery,
  createTransport = nodemailer.createTransport, fetchImpl, clock, sleep, logger = () => {} } = {}) {
  const email = createEmailPortOverrides({ env, createTransport, clock, sleep, logger });
  const { contactDelivery: sms, localSmsSandbox } = createSmsPortOverrides({ env, fetchImpl, clock, logger });
  const overrides = { ...email, ...createR2PortOverrides({ env }) };

  if (email.contactDelivery || sms || localSmsSandbox) {
    overrides.contactDelivery = createContactDelivery({
      email: email.contactDelivery,
      sms,
      localSmsSandbox,
      fallback: fallbackContactDelivery
    });
  }

  return overrides;
}
