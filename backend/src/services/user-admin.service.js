import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Types } from 'mongoose';
import { AppError } from '../utils/app-error.js';
import { ACCOUNT_ROLES } from '../constants/account-roles.js';
import { isSingleRole } from '../utils/roles.js';
import { normalizePersonNamePart } from '../utils/person-name.js';
import { canonicalizeContact } from './contact-crypto.service.js';
import { releaseSecondaryClaims } from './secondary-contact-claims.service.js';

const ROLES = new Set(ACCOUNT_ROLES);
const STAFF_CREATION_ROLES = new Set(['STAFF', 'SALE_STAFF']);
const STATES = new Set(['ACTIVE', 'LOCKED', 'SUSPENDED']);
const ACTIONS = new Set(['LOCK', 'UNLOCK']);
const NAME_CORRECTION_ROLES = new Set(['PET_SITTER', 'STAFF', 'SALE_STAFF']);
const MAX_LIMIT = 50;

function invalid(message = 'Account query is invalid') {
  throw new AppError(422, 'VALIDATION_FAILED', message);
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function maskContact(channel, value) {
  if (channel === 'EMAIL') {
    const separator = value.lastIndexOf('@');
    if (separator < 1) return '••••';
    return `${value.slice(0, 1)}•••${value.slice(separator)}`;
  }
  const digits = value.replace(/\D/g, '');
  return `${value.startsWith('+') ? '+' : ''}••••••${digits.slice(-4)}`;
}

function filterFingerprint({ search, role, state, limit }) {
  return createHash('sha256').update(JSON.stringify({ search: search.toLowerCase(), role, state, limit })).digest('base64url');
}

function createCursorCodec(secret) {
  if (typeof secret !== 'string' || Buffer.byteLength(secret, 'utf8') < 32) {
    throw new TypeError('A cursor signing secret is required');
  }
  const key = Buffer.from(secret, 'utf8');
  function sign(payload) {
    return createHmac('sha256', key).update(`user-list-cursor\0${payload}`).digest('base64url');
  }
  return Object.freeze({
    encode(position, fingerprint) {
      const payload = Buffer.from(JSON.stringify({ ...position, fingerprint })).toString('base64url');
      return `${payload}.${sign(payload)}`;
    },
    decode(value, fingerprint) {
      if (typeof value !== 'string' || value.length > 1024) invalid('Page cursor is invalid');
      const [payload, signature, extra] = value.split('.');
      if (!payload || !signature || extra !== undefined) invalid('Page cursor is invalid');
      const expected = Buffer.from(sign(payload));
      const actual = Buffer.from(signature);
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) invalid('Page cursor is invalid');
      let decoded;
      try { decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); }
      catch { invalid('Page cursor is invalid'); }
      if (decoded?.fingerprint !== fingerprint || typeof decoded.createdAt !== 'string'
        || !Number.isFinite(Date.parse(decoded.createdAt)) || !Types.ObjectId.isValid(decoded.id)) {
        invalid('Page cursor does not match these filters');
      }
      return { createdAt: new Date(decoded.createdAt), id: new Types.ObjectId(decoded.id) };
    }
  });
}

function normalizeListQuery(query, allowedKeys) {
  if (!query || typeof query !== 'object' || Array.isArray(query)
    || Object.keys(query).some(key => !allowedKeys.has(key))) invalid();
  const search = query.search === undefined ? '' : query.search;
  const role = query.role === undefined ? '' : query.role;
  const state = query.state === undefined ? '' : query.state;
  const limitText = query.limit === undefined ? '20' : query.limit;
  const cursor = query.cursor === undefined ? '' : query.cursor;
  if (typeof search !== 'string' || search.trim().length > 100
    || typeof role !== 'string' || (role && !ROLES.has(role))
    || typeof state !== 'string' || (state && !STATES.has(state))
    || typeof limitText !== 'string' || !/^[1-9]\d{0,2}$/.test(limitText)
    || typeof cursor !== 'string') invalid();
  const limit = Number(limitText);
  if (limit > MAX_LIMIT) invalid(`Page size cannot exceed ${MAX_LIMIT}`);
  return { search: search.trim(), role, state, limit, cursor };
}

export function createUserAdminService({ connection, User, Contact, Avatar, Audit, SitterStatus = null, sessionService,
  contactCrypto, cursorSecret, clock = Date.now }) {
  if (!connection?.transaction || !User || !Contact || !Audit
    || typeof sessionService?.revokeUserSessions !== 'function'
    || typeof contactCrypto?.decrypt !== 'function'
    || typeof clock !== 'function') throw new TypeError('User administration dependencies are required');
  const cursor = createCursorCodec(cursorSecret);

  async function contactViews(users, reveal = false) {
    if (!users.length) return new Map();
    const state = { $in: ['VERIFIED', 'UNVERIFIED'] };
    const contacts = await Contact.find({ userId: { $in: users.map(user => user._id) }, state })
      .select('userId channel state +canonicalCiphertext').sort({ channel: 1, createdAt: 1 }).lean();
    const grouped = new Map(users.map(user => [user._id.toString(), []]));
    for (const contact of contacts) {
      const value = contactCrypto.decrypt(contact.canonicalCiphertext);
      grouped.get(contact.userId.toString())?.push(reveal
        ? { channel: contact.channel, value, verified: contact.state === 'VERIFIED' }
        : { channel: contact.channel, maskedValue: maskContact(contact.channel, value) });
    }
    return grouped;
  }

  function effectiveState(user, suspendedIdSet) {
    if (user.state === 'ACTIVE' && Array.isArray(user.roles) && user.roles.includes('PET_SITTER')
      && suspendedIdSet.has(String(user._id))) {
      return 'SUSPENDED';
    }
    return user.state;
  }

  async function suspendedSitterIds() {
    const statusModel = SitterStatus ?? connection?.models?.SitterStatus ?? null;
    if (typeof statusModel?.find !== 'function') return [];
    const rows = await statusModel.find({ status: 'SUSPENDED' }).select('userId').lean();
    return rows.map(row => row.userId).filter(Boolean);
  }

  async function views(users, suspendedIdSet = new Set()) {
    const contacts = await contactViews(users);
    return users.map(user => ({
      id: user._id.toString(), displayName: user.displayName, roles: [...user.roles],
      state: effectiveState(user, suspendedIdSet), version: user.version,
      createdAt: new Date(user.createdAt).toISOString(), updatedAt: new Date(user.updatedAt).toISOString(),
      contacts: contacts.get(user._id.toString()) ?? []
    }));
  }

  async function list(query) {
    const filters = normalizeListQuery(query, new Set(['search', 'role', 'state', 'limit', 'cursor']));
    const fingerprint = filterFingerprint(filters);
    const baseConditions = [{ synthetic: { $ne: true } }];
    if (filters.role) baseConditions.push({ roles: filters.role });
    if (filters.search) {
      const namePattern = new RegExp(escapeRegex(filters.search), 'i');
      const needle = filters.search.toLowerCase();
      const digitsNeedle = filters.search.replace(/\D/g, '');
      const verifiedContacts = typeof Contact.find === 'function'
        ? await Contact.find({ state: { $in: ['VERIFIED', 'UNVERIFIED'] } }).select('userId channel +canonicalCiphertext').limit(5000).lean()
        : [];
      const matchedUserIds = [];
      for (const item of verifiedContacts) {
        let plain = '';
        try { plain = String(contactCrypto.decrypt(item.canonicalCiphertext) ?? ''); } catch { plain = ''; }
        if (!plain) continue;
        const plainLower = plain.toLowerCase();
        const plainDigits = plain.replace(/\D/g, '');
        const localPhone = plain.startsWith('+84') ? '0' + plain.slice(3) : plain;
        if (plainLower.includes(needle)
          || localPhone.toLowerCase().includes(needle)
          || (digitsNeedle.length >= 4 && plainDigits.includes(digitsNeedle))) {
          matchedUserIds.push(item.userId);
        }
      }
      baseConditions.push(matchedUserIds.length
        ? { $or: [{ displayName: namePattern }, { _id: { $in: matchedUserIds } }] }
        : { displayName: namePattern });
    }

    const suspendedIds = await suspendedSitterIds();
    const suspendedIdSet = new Set(suspendedIds.map(String));
    const activeStateCondition = suspendedIds.length
      ? { state: 'ACTIVE', $nor: [{ roles: 'PET_SITTER', _id: { $in: suspendedIds } }] }
      : { state: 'ACTIVE' };
    const lockedStateCondition = { state: 'LOCKED' };
    const suspendedStateCondition = suspendedIds.length
      ? { $or: [{ state: 'SUSPENDED' }, { state: 'ACTIVE', roles: 'PET_SITTER', _id: { $in: suspendedIds } }] }
      : { state: 'SUSPENDED' };

    const conditions = [...baseConditions];
    if (filters.state === 'ACTIVE') conditions.push(activeStateCondition);
    else if (filters.state === 'LOCKED') conditions.push(lockedStateCondition);
    else if (filters.state === 'SUSPENDED') conditions.push(suspendedStateCondition);

    if (filters.cursor) {
      const position = cursor.decode(filters.cursor, fingerprint);
      conditions.push({ $or: [
        { createdAt: { $lt: position.createdAt } },
        { createdAt: position.createdAt, _id: { $lt: position.id } }
      ] });
    }

    const countsPromise = typeof User.countDocuments === 'function'
      ? Promise.all([
        User.countDocuments({ $and: baseConditions }),
        User.countDocuments({ $and: [...baseConditions, activeStateCondition] }),
        User.countDocuments({ $and: [...baseConditions, lockedStateCondition] }),
        User.countDocuments({ $and: [...baseConditions, suspendedStateCondition] })
      ]).then(([all, active, locked, suspended]) => ({ all, active, locked, suspended }))
      : User.find({ $and: baseConditions }).select('roles state').lean().then(matching => {
        let active = 0; let locked = 0; let suspended = 0;
        for (const row of matching) {
          const st = effectiveState(row, suspendedIdSet);
          if (st === 'ACTIVE') active += 1;
          else if (st === 'LOCKED') locked += 1;
          else if (st === 'SUSPENDED') suspended += 1;
        }
        return { all: matching.length, active, locked, suspended };
      });

    const [users, counts] = await Promise.all([
      User.find({ $and: conditions }).select('displayName roles state version createdAt updatedAt')
        .sort({ createdAt: -1, _id: -1 }).limit(filters.limit + 1).lean(),
      countsPromise
    ]);
    const hasMore = users.length > filters.limit;
    const page = users.slice(0, filters.limit);
    const nextCursor = hasMore && page.length
      ? cursor.encode({ createdAt: new Date(page.at(-1).createdAt).toISOString(), id: page.at(-1)._id.toString() }, fingerprint)
      : null;
    const [accounts, photos] = await Promise.all([
      views(page, suspendedIdSet),
      page.length && Avatar
        ? Avatar.find({ _id: { $in: page.map(user => `user:${user._id}`) }, present: true }).select('_id').lean()
        : []
    ]);
    const photoIds = new Set(photos.map(photo => photo._id));
    return {
      users: accounts.map(account => photoIds.has(`user:${account.id}`) ? { ...account, hasAvatar: true } : account),
      nextCursor,
      counts
    };
  }

  async function findAccount(userId, projection) {
    if (!Types.ObjectId.isValid(userId)) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Account not found');
    const user = await User.findOne({ _id: new Types.ObjectId(userId), synthetic: { $ne: true } })
      .select(projection).lean();
    if (!user) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Account not found');
    return user;
  }

  async function getById(userId) {
    const user = await findAccount(userId,
      'displayName roles state version createdAt updatedAt +familyAndMiddleName +givenName +birthDate +gender');
    const statusModel = SitterStatus ?? connection?.models?.SitterStatus ?? null;
    const suspendedIdSet = new Set();
    if (user.state === 'ACTIVE' && Array.isArray(user.roles) && user.roles.includes('PET_SITTER')
      && typeof statusModel?.exists === 'function') {
      const suspended = await statusModel.exists({ userId: user._id, status: 'SUSPENDED' });
      if (suspended) suspendedIdSet.add(String(user._id));
    }
    const [account] = await views([user], suspendedIdSet);
    return {
      ...account,
      fullName: [user.familyAndMiddleName, user.givenName].filter(Boolean).join(' ') || user.displayName,
      birthDate: user.birthDate ?? null,
      gender: user.gender ?? null
    };
  }

  async function getContacts(userId) {
    const user = await findAccount(userId, '_id');
    const contacts = await contactViews([user], true);
    return { contacts: contacts.get(user._id.toString()) };
  }

  async function correctName({ userId, body, actor }) {
    if (!actor?.userId || actor.state !== 'ACTIVE' || !isSingleRole(actor.roles) || actor.roles[0] !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'Action is not permitted');
    }
    if (!Types.ObjectId.isValid(userId)) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Account not found');
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => key !== 'fullName' && key !== 'expectedVersion') ||
      !Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 0) invalid('Name correction is invalid');
    const { expectedVersion } = body;
    const invalidName = () => { throw new AppError(422, 'MSG12', 'Full name must have 2 to 50 letters and spaces'); };
    if (typeof body.fullName !== 'string' || /[^\p{L} ]/u.test(body.fullName.normalize('NFC'))) invalidName();
    const fullName = normalizePersonNamePart(body.fullName, { min: 1, max: 100, onInvalid: invalidName });
    const length = [...fullName].length;
    if (length < 2 || length > 50) invalidName();

    return connection.transaction(async session => {
      const target = { _id: new Types.ObjectId(userId), synthetic: { $ne: true } };
      const user = await User.findOne(target).select('roles version displayName +familyAndMiddleName +givenName').session(session).lean();
      if (!user) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Account not found');
      if (!isSingleRole(user.roles) || !NAME_CORRECTION_ROLES.has(user.roles[0])) {
        throw new AppError(403, 'FORBIDDEN', 'Full name is read-only for this account');
      }
      if (user.version !== expectedVersion) {
        throw new AppError(409, 'VERSION_CONFLICT', 'Account changed before the name was saved');
      }
      const currentName = [user.familyAndMiddleName, user.givenName].filter(Boolean).join(' ') || user.displayName;
      if (fullName === currentName && fullName === user.displayName) {
        return { userId: user._id.toString(), fullName, version: user.version };
      }
      // Serialize the correction with any concurrent revocation of the acting Admin's permission.
      const admin = await User.updateOne({ _id: actor.userId, roles: ['ADMIN'], state: 'ACTIVE', synthetic: { $ne: true } },
        { $inc: { version: 1 } }, { session });
      if (admin.matchedCount !== 1) throw new AppError(403, 'FORBIDDEN', 'Administrator permission changed');
      const updated = await User.updateOne({ ...target, roles: user.roles, version: expectedVersion }, {
        $set: { displayName: fullName, familyAndMiddleName: null, givenName: null },
        $inc: { version: 1 }
      }, { session, runValidators: true });
      if (updated.matchedCount !== 1) {
        throw new AppError(409, 'VERSION_CONFLICT', 'Account changed before the name was saved');
      }
      return { userId: user._id.toString(), fullName, version: expectedVersion + 1 };
    }, { readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
  }

  async function decide({ userId, body, actor }) {
    if (!body || typeof body !== 'object' || Array.isArray(body)
      || Object.keys(body).length !== 3 || !Object.hasOwn(body, 'action')
      || !Object.hasOwn(body, 'reason') || !Object.hasOwn(body, 'expectedVersion')) invalid('Account decision is invalid');
    const { action, reason: submittedReason, expectedVersion } = body;
    if (!ACTIONS.has(action) || typeof submittedReason !== 'string'
      || submittedReason.trim().length < 3 || submittedReason.trim().length > 1000
      || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0
      || !Types.ObjectId.isValid(userId)) invalid('Account decision is invalid');
    if (!actor?.userId || actor.state !== 'ACTIVE' || (!isSingleRole(actor.roles) || actor.roles[0] !== 'ADMIN')) {
      throw new AppError(403, 'FORBIDDEN', 'Action is not permitted');
    }

    const sourceState = action === 'LOCK' ? 'ACTIVE' : 'LOCKED';
    const targetState = action === 'LOCK' ? 'LOCKED' : 'ACTIVE';
    const auditAction = action === 'LOCK' ? 'USER_LOCKED' : 'USER_UNLOCKED';
    const reason = submittedReason.trim();
    return connection.transaction(async session => {
      const self = String(userId).toLowerCase() === String(actor.userId).toLowerCase();
      // A different actor must conflict with concurrent permission revocation.
      // Self-lock uses the target CAS below, without incrementing its version twice.
      if (!self) {
        const admin = await User.findOneAndUpdate({ _id: actor.userId, roles: 'ADMIN', state: 'ACTIVE', synthetic: { $ne: true } },
          { $inc: { version: 1 } }, { session, returnDocument: 'after' });
        if (!admin) throw new AppError(403, 'FORBIDDEN', 'Administrator permission changed');
      } else {
        const admin = await User.exists({ _id: actor.userId, roles: 'ADMIN', state: 'ACTIVE', synthetic: { $ne: true } }).session(session);
        if (!admin) throw new AppError(403, 'FORBIDDEN', 'Administrator permission changed');
      }
      const targetId = new Types.ObjectId(userId);
      if (action === 'LOCK') {
        const currentTarget = await User.findOne({ _id: targetId, synthetic: { $ne: true } }).session(session);
        if (!currentTarget) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Account not found');
        if (Array.isArray(currentTarget.roles) && currentTarget.roles.some(r => r === 'PET_SITTER' || r === 'ADMIN')) {
          throw new AppError(409, 'ROLE_LOCK_FORBIDDEN', 'This account role cannot be locked from account administration');
        }
        if (Array.isArray(currentTarget.roles) && currentTarget.roles.includes('CUSTOMER') && typeof connection.db?.collection === 'function') {
          const idCandidates = [targetId, String(targetId)];
          const openBooking = await connection.db.collection('bookings').findOne({
            customerId: { $in: idCandidates },
            state: { $in: ['AWAITING_PAYMENT', 'PAID', 'CONFIRMED', 'DISPATCH_PENDING', 'ASSIGNED', 'IN_PROGRESS'] }
          }, { session });
          if (openBooking) throw new AppError(409, 'ACCOUNT_HAS_OPEN_BOOKING', 'Customer has unfinished bookings');
          const openOrder = await connection.db.collection('productorders').findOne({
            customerId: { $in: idCandidates },
            status: { $in: ['PLACED', 'PREPARING', 'READY', 'HANDED_TO_CARRIER', 'RETURNING'] }
          }, { session });
          if (openOrder) throw new AppError(409, 'ACCOUNT_HAS_OPEN_ORDER', 'Customer has unfinished orders');
        }
      }
      const user = await User.findOneAndUpdate({
        _id: targetId, synthetic: { $ne: true }, state: sourceState, version: expectedVersion
      }, { $set: { state: targetState }, $inc: { authEpoch: 1, version: 1 } }, {
        returnDocument: 'after', session
      });
      if (!user) {
        const exists = await User.exists({ _id: new Types.ObjectId(userId), synthetic: { $ne: true } }).session(session);
        if (!exists) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Account not found');
        throw new AppError(409, 'VERSION_CONFLICT', 'Account changed before the decision was applied');
      }
      await sessionService.revokeUserSessions(user._id.toString(), { session });
      await Audit.create([{
        actorId: new Types.ObjectId(actor.userId), action: auditAction, resourceType: 'user',
        resourceId: user._id, reason, occurredAt: new Date(clock())
      }], { session });
      return user.toObject();
    }, { readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
  }

  async function createStaff({ body, actor }) {
    if (!actor?.userId || actor.state !== 'ACTIVE' || !isSingleRole(actor.roles) || actor.roles[0] !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'Action is not permitted');
    }
    if (typeof contactCrypto?.lookup !== 'function' || typeof contactCrypto?.encrypt !== 'function') {
      throw new TypeError('Contact crypto lookup and encrypt are required');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)
      || Object.keys(body).length !== 4
      || !['fullName', 'email', 'phone', 'role'].every(key => Object.hasOwn(body, key))) {
      invalid('Staff account input is invalid');
    }
    const invalidName = () => { throw new AppError(422, 'MSG12', 'Full name must have 2 to 50 letters and spaces'); };
    if (typeof body.fullName !== 'string' || /[^\p{L} ]/u.test(body.fullName.normalize('NFC'))) invalidName();
    const fullName = normalizePersonNamePart(body.fullName, { min: 1, max: 100, onInvalid: invalidName });
    const nameLen = [...fullName].length;
    if (nameLen < 2 || nameLen > 50) invalidName();

    if (typeof body.role !== 'string' || !STAFF_CREATION_ROLES.has(body.role)) {
      invalid('Role must be STAFF or SALE_STAFF');
    }
    if (typeof body.email !== 'string' || typeof body.phone !== 'string') {
      invalid('Email and phone are required');
    }
    const emailRaw = body.email.trim();
    const compactPhone = body.phone.trim().replace(/[ ()-]/g, '');
    const normalizedPhone = /^0\d{9}$/.test(compactPhone) ? `+84${compactPhone.slice(1)}` : compactPhone;
    const canonicalEmail = canonicalizeContact('EMAIL', emailRaw);
    const canonicalPhone = canonicalizeContact('PHONE', normalizedPhone);
    const emailLookup = contactCrypto.lookup('EMAIL', canonicalEmail);
    const phoneLookup = contactCrypto.lookup('PHONE', canonicalPhone);
    const now = new Date(clock());

    try {
      const created = await connection.transaction(async session => {
        const admin = await User.updateOne(
          { _id: actor.userId, roles: ['ADMIN'], state: 'ACTIVE', synthetic: { $ne: true } },
          { $inc: { version: 1 } },
          { session }
        );
        if (admin.matchedCount !== 1) throw new AppError(403, 'FORBIDDEN', 'Administrator permission changed');

        const existing = await Contact.find({
          $or: [
            { channel: 'EMAIL', lookupKey: emailLookup.lookupKey, state: { $in: ['VERIFIED', 'UNVERIFIED'] } },
            { channel: 'PHONE', lookupKey: phoneLookup.lookupKey, state: { $in: ['VERIFIED', 'UNVERIFIED'] } }
          ]
        }).select('channel').session(session).lean();
        if (existing.length) {
          const emailTaken = existing.some(item => item.channel === 'EMAIL');
          const phoneTaken = existing.some(item => item.channel === 'PHONE');
          throw new AppError(409, 'CONTACT_ALREADY_LINKED', 'Email or phone number is already in use', {
            fieldErrors: {
              ...(emailTaken ? { email: 'Email này đã được tài khoản khác sử dụng.' } : {}),
              ...(phoneTaken ? { phone: 'Số điện thoại này đã được tài khoản khác sử dụng.' } : {})
            }
          });
        }

        const [user] = await User.create([{
          displayName: fullName,
          roles: [body.role],
          state: 'ACTIVE',
          authEpoch: 0,
          version: 0,
          synthetic: false,
          createdChannel: 'ADMIN',
          createdBy: new Types.ObjectId(actor.userId)
        }], { session });

        // GBR-27: Staff and Sale Staff accounts start with both email and phone UNVERIFIED;
        // each contact verifies independently on first OTP login via that contact.
        await Contact.create([
          {
            userId: user._id,
            channel: 'EMAIL',
            lookupKey: emailLookup.lookupKey,
            canonicalCiphertext: contactCrypto.encrypt(emailLookup.canonicalValue),
            state: 'UNVERIFIED'
          },
          {
            userId: user._id,
            channel: 'PHONE',
            lookupKey: phoneLookup.lookupKey,
            canonicalCiphertext: contactCrypto.encrypt(phoneLookup.canonicalValue),
            state: 'UNVERIFIED'
          }
        ], { session, ordered: true });
        // The staff account now owns both values, so sign-up second-contact claims on them end.
        await releaseSecondaryClaims(Contact, { channel: 'EMAIL', lookupKey: emailLookup.lookupKey }, session);
        await releaseSecondaryClaims(Contact, { channel: 'PHONE', lookupKey: phoneLookup.lookupKey }, session);

        await Audit.create([{
          actorId: new Types.ObjectId(actor.userId),
          action: 'USER_CREATED',
          roles: [body.role],
          resourceType: 'user',
          resourceId: user._id,
          reason: 'Tạo tài khoản nhân viên',
          occurredAt: now
        }], { session });

        return user.toObject();
      }, { readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });

      return {
        id: created._id.toString(),
        displayName: created.displayName,
        roles: [...created.roles],
        state: created.state,
        version: created.version,
        createdAt: new Date(created.createdAt).toISOString(),
        updatedAt: new Date(created.updatedAt).toISOString(),
        contacts: [
          { channel: 'EMAIL', maskedValue: maskContact('EMAIL', emailLookup.canonicalValue) },
          { channel: 'PHONE', maskedValue: maskContact('PHONE', phoneLookup.canonicalValue) }
        ]
      };
    } catch (error) {
      if (error?.code === 11000) {
        const raced = await Contact.find({
          $or: [
            { channel: 'EMAIL', lookupKey: emailLookup.lookupKey, state: { $in: ['VERIFIED', 'UNVERIFIED'] } },
            { channel: 'PHONE', lookupKey: phoneLookup.lookupKey, state: { $in: ['VERIFIED', 'UNVERIFIED'] } }
          ]
        }).select('channel').lean();
        const emailTaken = raced.some(item => item.channel === 'EMAIL');
        const phoneTaken = raced.some(item => item.channel === 'PHONE');
        throw new AppError(409, 'CONTACT_ALREADY_LINKED', 'Email or phone number is already in use', {
          fieldErrors: {
            ...(emailTaken ? { email: 'Email này đã được tài khoản khác sử dụng.' } : {}),
            ...(phoneTaken ? { phone: 'Số điện thoại này đã được tài khoản khác sử dụng.' } : {})
          }
        });
      }
      throw error;
    }
  }

  async function changeRoles({ userId, body, actor }) {
    if (!actor?.userId || actor.state !== 'ACTIVE' || (!isSingleRole(actor.roles) || actor.roles[0] !== 'ADMIN')) {
      throw new AppError(403, 'FORBIDDEN', 'Action is not permitted');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)
      || Object.keys(body).length !== 3 || !Object.hasOwn(body, 'roles')
      || !Object.hasOwn(body, 'reason') || !Object.hasOwn(body, 'expectedVersion')
      || !isSingleRole(body.roles)
      || typeof body.reason !== 'string' || body.reason.trim().length < 3 || body.reason.trim().length > 1000
      || !Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 0
      || !Types.ObjectId.isValid(userId)) invalid('Role decision is invalid');
    if (userId.toString().toLowerCase() === actor.userId.toString().toLowerCase()) {
      throw new AppError(409, 'SELF_ROLE_CHANGE_FORBIDDEN', 'Another Admin must change your roles');
    }
    const roles = [...body.roles].sort();
    return connection.transaction(async session => {
      // Serialize with concurrent demotion/locking of the acting Admin.
      const admin = await User.findOneAndUpdate({ _id: actor.userId, roles: 'ADMIN', state: 'ACTIVE', synthetic: { $ne: true } },
        { $inc: { version: 1 } }, { session, returnDocument: 'after' });
      if (!admin) throw new AppError(403, 'FORBIDDEN', 'Administrator permission changed');
      const target = await User.findOne({ _id: userId, synthetic: { $ne: true } }).session(session);
      if (!target) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Account not found');
      if (target.version !== body.expectedVersion) throw new AppError(409, 'VERSION_CONFLICT', 'Account changed before the decision was applied');
      if (roles.includes('PET_SITTER') !== target.roles.includes('PET_SITTER')) {
        throw new AppError(409, 'SITTER_ROLE_MANAGED', 'Pet Sitter access is managed through application review and Sitter status');
      }
      const previousRoles = [...target.roles].sort();
      if (roles.join(',') === previousRoles.join(',')) invalid('Select different roles');
      target.roles = roles;
      target.authEpoch += 1;
      target.version += 1;
      await target.save({ session });
      await sessionService.revokeUserSessions(target._id.toString(), { session });
      await Audit.create([{ actorId: new Types.ObjectId(actor.userId), action: 'USER_ROLES_CHANGED', resourceType: 'user',
        resourceId: target._id, reason: body.reason.trim(), previousRoles, roles, occurredAt: new Date(clock()) }], { session });
      return { userId: target._id.toString(), roles: [...target.roles], version: target.version };
    }, { readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
  }

  return Object.freeze({ list, getById, getContacts, createStaff, correctName, decide, changeRoles });
}
