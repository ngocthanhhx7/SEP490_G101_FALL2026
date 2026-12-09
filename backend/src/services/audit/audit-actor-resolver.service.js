import { Types } from 'mongoose';
import { canonicalizeContact } from '../contact-crypto.service.js';

const OBJECT_ID_PATTERN = /^[a-f0-9]{24}$/i;
const SYSTEM_STRING_ACTORS = new Set(['SYSTEM', 'AUTO', 'WORKER', 'CRON', 'SCHEDULER']);
const MIGRATION_HINT_PATTERN = /\b(migration|provisioning|actorId identifies the system migration)\b/i;

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toObjectId(value) {
  if (!value) return null;
  if (value instanceof Types.ObjectId) return value;
  const text = String(value).trim();
  return OBJECT_ID_PATTERN.test(text) ? new Types.ObjectId(text) : null;
}

export function createAuditActorResolver({ db, contactCrypto = null }) {
  if (!db || typeof db.collection !== 'function') {
    throw new TypeError('MongoDB database handle is required for audit actor resolver');
  }

  async function findMatchingUsers(search) {
    if (typeof search !== 'string' || !search.trim()) {
      return { isEmailQuery: false, userIds: [], objectIds: [] };
    }
    const trimmed = search.trim();
    const isEmailQuery = trimmed.includes('@');
    const matchedIds = new Set();

    if (isEmailQuery && typeof contactCrypto?.lookup === 'function') {
      try {
        const canonical = canonicalizeContact('EMAIL', trimmed);
        const { lookupKey } = contactCrypto.lookup('EMAIL', canonical);
        const contactRows = await db.collection('contacts')
          .find(
            { channel: 'EMAIL', lookupKey, state: { $in: ['VERIFIED', 'UNVERIFIED'] } },
            { projection: { userId: 1 }, maxTimeMS: 2000 }
          )
          .limit(20)
          .toArray();
        for (const row of contactRows) {
          if (row?.userId) matchedIds.add(String(row.userId));
        }
      } catch {
        // Invalid/partial email syntax: do not crash and do not full-scan decrypt contacts.
      }
    }

    const nameRows = await db.collection('users')
      .find(
        { displayName: { $regex: escapeRegex(trimmed), $options: 'i' } },
        { projection: { _id: 1 }, maxTimeMS: 2000 }
      )
      .limit(200)
      .toArray();
    for (const row of nameRows) {
      if (row?._id) matchedIds.add(String(row._id));
    }

    const userIds = [...matchedIds];
    const objectIds = userIds.map(id => toObjectId(id)).filter(Boolean);
    return { isEmailQuery, userIds, objectIds };
  }

  async function resolveActors(requests, { includeEmail = true } = {}) {
    if (!Array.isArray(requests) || requests.length === 0) return [];

    const candidateIds = new Map();
    for (const req of requests) {
      const oid = toObjectId(req?.rawActorId);
      if (oid) candidateIds.set(String(oid), oid);
    }

    const oids = [...candidateIds.values()];
    const [userDocs, contactDocs, replacedEmailDocs] = oids.length
      ? await Promise.all([
        db.collection('users')
          .find(
            { _id: { $in: oids } },
            { projection: { displayName: 1, roles: 1, state: 1, synthetic: 1 }, maxTimeMS: 3000 }
          )
          .limit(oids.length)
          .toArray(),
        includeEmail && typeof contactCrypto?.decrypt === 'function'
          ? db.collection('contacts')
            .find(
              { userId: { $in: oids }, channel: 'EMAIL', state: { $in: ['VERIFIED', 'UNVERIFIED'] } },
              { projection: { userId: 1, state: 1, canonicalCiphertext: 1, createdAt: 1 }, maxTimeMS: 3000 }
            )
            .toArray()
          : Promise.resolve([]),
        db.collection('account_contact_audit_events')
          .find(
            { 'actorRef.userId': { $in: oids }, type: 'CONTACT_REPLACED', 'payload.channel': 'EMAIL' },
            { projection: { 'actorRef.userId': 1, occurredAt: 1 }, maxTimeMS: 3000 }
          )
          .toArray()
      ])
      : [[], [], []];

    const usersById = new Map(userDocs.map(doc => [String(doc._id), doc]));

    const emailByUserId = new Map();
    for (const contact of contactDocs) {
      const uid = contact?.userId ? String(contact.userId) : '';
      if (!uid || !contact?.canonicalCiphertext) continue;
      const existing = emailByUserId.get(uid);
      if (existing?.state === 'VERIFIED' && contact.state !== 'VERIFIED') continue;
      let email = null;
      try {
        email = contactCrypto.decrypt(contact.canonicalCiphertext);
      } catch {
        email = null;
      }
      if (email) {
        emailByUserId.set(uid, {
          email,
          state: contact.state,
          verified: contact.state === 'VERIFIED'
        });
      }
    }

    const latestEmailReplaceByUserId = new Map();
    for (const evt of replacedEmailDocs) {
      const uid = evt?.actorRef?.userId ? String(evt.actorRef.userId) : '';
      const atMs = evt?.occurredAt ? new Date(evt.occurredAt).getTime() : NaN;
      if (!uid || !Number.isFinite(atMs)) continue;
      const prev = latestEmailReplaceByUserId.get(uid) ?? -Infinity;
      if (atMs > prev) latestEmailReplaceByUserId.set(uid, atMs);
    }

    return requests.map(req => {
      const raw = req?.rawActorId;
      const rawStr = raw === null || raw === undefined ? '' : String(raw).trim();
      const recordedRole = req?.recordedRole ?? null;
      const occurredAtMs = req?.occurredAt ? new Date(req.occurredAt).getTime() : NaN;

      if (req?.actorKind === 'INTEGRATION') {
        return {
          type: 'INTEGRATION',
          subtype: req.integrationName ?? 'PAYOS',
          userId: null,
          displayName: req.fallbackName ?? 'Tích hợp payOS',
          email: null,
          emailVerified: null,
          emailSource: 'UNAVAILABLE',
          emailChangedSinceEvent: false,
          accountState: null,
          roleAtEvent: recordedRole,
          currentRoles: [],
          identitySource: 'HISTORICAL'
        };
      }

      if (req?.actorKind === 'SYSTEM' || !rawStr || SYSTEM_STRING_ACTORS.has(rawStr.toUpperCase())) {
        return {
          type: 'SYSTEM',
          subtype: 'AUTOMATION',
          userId: null,
          displayName: req?.fallbackName ?? 'Hệ thống tự động',
          email: null,
          emailVerified: null,
          emailSource: 'UNAVAILABLE',
          emailChangedSinceEvent: false,
          accountState: null,
          roleAtEvent: recordedRole,
          currentRoles: [],
          identitySource: 'HISTORICAL'
        };
      }

      const oid = toObjectId(rawStr);
      const user = oid ? usersById.get(String(oid)) : null;

      if (!user) {
        if (req?.actorKind === 'MIGRATION' || MIGRATION_HINT_PATTERN.test(req?.reason ?? '')) {
          return {
            type: 'SYSTEM',
            subtype: 'MIGRATION',
            userId: rawStr,
            displayName: 'Khởi tạo dữ liệu hệ thống (Migration)',
            email: null,
            emailVerified: null,
            emailSource: 'UNAVAILABLE',
            emailChangedSinceEvent: false,
            accountState: null,
            roleAtEvent: null,
            currentRoles: [],
            identitySource: 'HISTORICAL'
          };
        }
        return {
          type: 'UNKNOWN',
          subtype: null,
          userId: rawStr,
          displayName: req?.fallbackName ?? null,
          email: null,
          emailVerified: null,
          emailSource: 'UNAVAILABLE',
          emailChangedSinceEvent: false,
          accountState: 'UNAVAILABLE',
          roleAtEvent: recordedRole,
          currentRoles: [],
          identitySource: 'UNRESOLVED'
        };
      }

      const uid = String(user._id);
      const contactInfo = emailByUserId.get(uid) ?? null;
      const lastReplacedMs = latestEmailReplaceByUserId.get(uid);
      const emailChangedSinceEvent = Boolean(
        Number.isFinite(lastReplacedMs)
        && Number.isFinite(occurredAtMs)
        && lastReplacedMs > occurredAtMs
      );

      return {
        type: 'USER',
        subtype: user.synthetic ? 'SYNTHETIC' : null,
        userId: uid,
        displayName: user.displayName ?? req?.fallbackName ?? null,
        email: contactInfo?.email ?? null,
        emailVerified: contactInfo ? contactInfo.verified : null,
        emailSource: contactInfo ? 'CURRENT' : 'UNAVAILABLE',
        emailChangedSinceEvent,
        accountState: user.state ?? 'ACTIVE',
        roleAtEvent: recordedRole,
        currentRoles: Array.isArray(user.roles) ? [...user.roles] : [],
        identitySource: recordedRole ? 'HISTORICAL' : 'CURRENT'
      };
    });
  }

  return Object.freeze({ findMatchingUsers, resolveActors });
}
