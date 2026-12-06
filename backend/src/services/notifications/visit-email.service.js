import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { identityModels } from '../../models/identity.model.js';
import { isMailbox } from '../../utils/mailbox.js';
import { FIXTURE_EMAIL_SKIP_CODE, isFixtureContactEmail, isFixtureUserDoc } from '../fixture-isolation.service.js';

const MAX_ATTEMPTS = 3;
const LEASE_MS = 120000;
const SAFE_PATH = /^\/(?!\/)[a-zA-Z0-9/_?=&%-]{1,240}$/;

export function visitEmailFields(at) {
  return { emailDueAt: at, emailDelivery: { state: 'PENDING', operationId: randomUUID(), attempts: 0 } };
}

// Each notification also carries its own delivery state. Claim committed work
// before sending. An expired SMTP lease has an uncertain outcome and is never resent.
export function createVisitEmailService({ connection, contactCrypto, delivery, webOrigin, clock = Date.now }) {
  const notifications = connection.db.collection('notifications');
  const users = connection.db.collection('users');
  const { Contact } = identityModels(connection);
  const order = { emailDueAt: 1, _id: 1 };

  async function send(row) {
    const userId = new Types.ObjectId(row.recipientId);
    let contact;
    try {
      const account = await users.findOne({ _id: userId, state: 'ACTIVE', roles: row.role, synthetic: { $ne: true } },
        { projection: { _id: 1, fixtureKey: 1, synthetic: 1 }, maxTimeMS: 3000 });
      if (!account) return { status: 'SKIPPED', code: 'RECIPIENT_UNAVAILABLE' };
      if (isFixtureUserDoc(account)) return { status: 'SKIPPED', code: FIXTURE_EMAIL_SKIP_CODE };
      contact = await Contact.findOne({ userId, channel: 'EMAIL', state: 'VERIFIED' })
        .select('+canonicalCiphertext').sort({ verifiedAt: -1, _id: -1 }).maxTimeMS(3000).lean();
    } catch {
      return { retryable: true, code: 'RECIPIENT_LOOKUP_UNAVAILABLE' };
    }
    let to;
    try {
      to = contact && contactCrypto.decrypt(contact.canonicalCiphertext);
    } catch {
      return { status: 'SKIPPED', code: 'VERIFIED_EMAIL_UNAVAILABLE' };
    }
    if (!isMailbox(to)) return { status: 'SKIPPED', code: 'VERIFIED_EMAIL_UNAVAILABLE' };
    if (isFixtureContactEmail(to)) return { status: 'SKIPPED', code: FIXTURE_EMAIL_SKIP_CODE };
    const link = SAFE_PATH.test(row.deepLink) ? new URL(row.deepLink, webOrigin).href : webOrigin;
    return delivery.send({ kind: 'SYSTEM', channel: 'EMAIL', title: row.title,
      message: row.message + '\n\nXem chi tiết: ' + link, to, operationId: row.emailDelivery.operationId });
  }

  return { async runBatch() {
    const result = { processed: 0, accepted: 0, failed: 0, unknown: 0, skipped: 0, retried: 0 };
    for (let index = 0; index < 10; index++) {
      const due = { counterProfileHidden: { $ne: true }, emailDueAt: { $exists: true, $lte: new Date(clock()) } };
      const stale = await notifications.findOneAndUpdate({ ...due, 'emailDelivery.state': 'SENDING' },
        { $set: { 'emailDelivery.state': 'UNKNOWN', 'emailDelivery.code': 'ACKNOWLEDGEMENT_UNKNOWN' }, $unset: { emailDueAt: 1 } },
        { sort: order, projection: { _id: 1 }, maxTimeMS: 3000 });
      if (stale) result.unknown++;
      const row = await notifications.findOneAndUpdate({ ...due, 'emailDelivery.state': 'PENDING' },
        { $set: { 'emailDelivery.state': 'SENDING', emailDueAt: new Date(clock() + LEASE_MS) },
          $inc: { 'emailDelivery.attempts': 1 } },
        { sort: order, returnDocument: 'after', maxTimeMS: 3000 });
      if (!row && !stale) break;
      result.processed += Number(Boolean(row)) + Number(Boolean(stale));
      if (!row) continue;
      let response;
      try {
        response = await send(row);
      } catch (error) {
        response = error?.code === 'PROVIDER_UNAVAILABLE'
          ? { retryable: true, code: 'PROVIDER_UNAVAILABLE' }
          : { uncertain: true };
      }
      const attempts = row.emailDelivery.attempts;
      const retry = response?.retryable === true && !response.uncertain && attempts < MAX_ATTEMPTS;
      const state = ['ACCEPTED', 'SKIPPED'].includes(response?.status) ? response.status
        : response?.uncertain ? 'UNKNOWN' : retry ? 'PENDING' : 'FAILED';
      await notifications.updateOne({ _id: row._id, 'emailDelivery.state': 'SENDING', 'emailDelivery.attempts': attempts }, {
        $set: { 'emailDelivery.state': state, 'emailDelivery.code': response?.code ?? 'PROVIDER_ERROR',
          ...(retry && { emailDueAt: new Date(clock() + 60000 * attempts) }) },
        ...(!retry && { $unset: { emailDueAt: 1 } })
      });
      result[state === 'PENDING' ? 'retried' : state.toLowerCase()]++;
    }
    return result;
  } };
}
