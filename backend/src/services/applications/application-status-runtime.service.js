import { createHmac } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { sitterApplicationModels } from '../../models/sitter-application.model.js';
import { createContactCrypto } from '../contact-crypto.service.js';
import { createOtpService } from '../otp-verification.service.js';
import { createSessionService } from '../session.service.js';
import { createApplicationStatusService } from '../applications/application-status.service.js';
import { AppError } from '../../utils/app-error.js';

const TRACKING_PROVIDER_BUDGET_MS = 4_000;
const TRACKING_RESPONSE_WINDOW_MS = 4_500;

export function createApplicationStatusRuntimeService({
  config,
  connection,
  ports,
  clock = Date.now
}) {
  const { SitterApplication: Applicant } = sitterApplicationModels(connection);
  const crypto = createContactCrypto({
    lookupSecret: config.auth.contactLookupSecret,
    encryptionKey: config.auth.contactEncryptionKey
  });
  const sessionService = createSessionService({
    connection,
    tokenSecret: config.auth.tokenSecret,
    csrfSecret: config.auth.csrfSecret
  });
  const digest = (code) =>
    createHmac('sha256', config.auth.contactLookupSecret)
      .update(`application-tracking\0${code}`)
      .digest('hex');
  async function withTrackingWindow(operation) {
    if (!ports.contactDelivery.phoneOtp) return operation();
    const startedAt = performance.now();
    const deadline = globalThis.AbortSignal.timeout(TRACKING_PROVIDER_BUDGET_MS);
    try { return await operation(deadline); }
    finally { await delay(Math.max(0, TRACKING_RESPONSE_WINDOW_MS - (performance.now() - startedAt))); }
  }
  async function scoped(code) {
    const codeDigest = digest(code);
    const record = await Applicant.findOne({ trackingCodeDigest: codeDigest })
      .select('_id contactChannel +contactCiphertext')
      .lean();
    const applicationId = record?._id.toString() ?? codeDigest.slice(0, 24);
    const channel = record?.contactChannel ?? 'EMAIL';
    const contact = record
      ? crypto.decrypt(record.contactCiphertext)
      : `${codeDigest}@unknown.invalid`;
    const otp = createOtpService({
      connection,
      sessionService,
      contactCrypto: crypto,
      otpSecret: config.auth.otpSecret,
      clock,
      contactDelivery: {
        phoneOtp: record ? ports.contactDelivery.phoneOtp : undefined,
        send: (command) =>
          record
            ? ports.contactDelivery.send(command)
            : Promise.resolve({ status: 'ACCEPTED' })
      }
    });
    return { record, applicationId, channel, contact, otp };
  }
  return createApplicationStatusService({
    clock,
    applications: {
      async findApplicantStatusById({ applicationId }) {
        const record = await Applicant.findById(applicationId)
          .select('state createdAt decisionReason rejectedAt reapplyAt')
          .lean();
        return record && { ...record, submittedAt: record.createdAt };
      }
    },
    statusOtp: {
      beginForApplication({ applicationCode, purpose }) {
        return withTrackingWindow(async deadline => {
          const scope = await scoped(applicationCode);
          return scope.otp.begin({ ...scope, purpose, deadline });
        });
      },
      verifyForApplication({ applicationCode, challengeId, code, purpose }) {
        return withTrackingWindow(async deadline => {
          const scope = await scoped(applicationCode);
          const proof = await scope.otp.verify({ ...scope, challengeId, code, purpose, deadline });
          if (!scope.record) {
            throw new AppError(401, 'APPLICATION_STATUS_VERIFICATION_FAILED', 'Verification failed');
          }
          return proof;
        });
      }
    }
  });
}
