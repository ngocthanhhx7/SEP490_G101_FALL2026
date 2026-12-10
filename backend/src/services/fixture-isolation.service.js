import { Types } from 'mongoose';

export const FIXTURE_PAYMENT_SIMULATED_CODE = 'FIXTURE_PAYMENT_SIMULATED_ONLY';
export const FIXTURE_EMAIL_SKIP_CODE = 'FIXTURE_ACCOUNT_ISOLATED';
export const SIMULATED_PAYMENT_PREFIX = 'COURSEWORK_SIMULATION_ONLY:';

const SYNTHETIC_FIXTURE_EMAIL_RE = /^[^@\s]+@(?:pawworld-demo\.example|[^@\s]+\.(?:invalid|example))$/iu;
const SYNTHETIC_FIXTURE_PHONE_RE = /^(?:\+8400|\+155501|0000)/u;

export function isFixtureKey(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isFixtureUserDoc(user) {
  return Boolean(user && (user.synthetic === true || isFixtureKey(user.fixtureKey)));
}

export function isFixtureContactEmail(value) {
  return typeof value === 'string' && SYNTHETIC_FIXTURE_EMAIL_RE.test(value.trim());
}

export function isFixtureContactPhone(value) {
  if (typeof value !== 'string') return false;
  const compact = value.trim().replace(/[\s().-]+/gu, '');
  return SYNTHETIC_FIXTURE_PHONE_RE.test(compact);
}

export function isFixtureDeliveryCommand(command) {
  if (!command || typeof command !== 'object') return false;
  if (command.isFixture === true || isFixtureKey(command.fixtureKey)) return true;
  if (command.channel === 'PHONE' || command.channel === 'SMS') {
    return isFixtureContactPhone(command.to);
  }
  return isFixtureContactEmail(command.to) || isFixtureContactPhone(command.to);
}

export function isSimulatedReference(value) {
  return typeof value === 'string' && value.startsWith(SIMULATED_PAYMENT_PREFIX);
}

export function hasSimulatedPaymentData(doc) {
  if (!doc || typeof doc !== 'object') return false;
  if (isFixtureKey(doc.fixtureKey)) return true;
  if (
    isSimulatedReference(doc.providerReference)
    || isSimulatedReference(doc.providerTransactionReference)
    || isSimulatedReference(doc.providerEventId)
  ) {
    return true;
  }
  const refs = doc.payment?.providerReferences;
  if (Array.isArray(refs) && refs.some(isSimulatedReference)) return true;
  const receipts = doc.payment?.receipts;
  if (
    Array.isArray(receipts)
    && receipts.some(
      (row) => isSimulatedReference(row?.providerTransactionReference) || isSimulatedReference(row?.providerEventId)
    )
  ) {
    return true;
  }
  return false;
}

function normalizeObjectIds(ids) {
  const seen = new Set();
  const out = [];
  for (const raw of ids) {
    if (!raw) continue;
    const str = String(raw);
    if (seen.has(str) || !Types.ObjectId.isValid(str)) continue;
    seen.add(str);
    out.push(new Types.ObjectId(str));
  }
  return out;
}

function getUsersCollection(connection) {
  if (typeof connection?.db?.collection !== 'function') return null;
  const usersCol = connection.db.collection('users');
  return usersCol && typeof usersCol === 'object' ? usersCol : null;
}

export async function isFixtureAccount(connection, userId, { session } = {}) {
  const ids = normalizeObjectIds([userId]);
  const usersCol = getUsersCollection(connection);
  if (!ids.length || typeof usersCol?.findOne !== 'function') return false;
  const row = await usersCol.findOne(
    { _id: ids[0] },
    { ...(session ? { session } : {}), projection: { fixtureKey: 1, synthetic: 1 }, maxTimeMS: 3000 }
  );
  return isFixtureUserDoc(row);
}

export async function hasAnyFixtureAccount(connection, userIds, { session } = {}) {
  const ids = normalizeObjectIds(Array.isArray(userIds) ? userIds : [userIds]);
  const usersCol = getUsersCollection(connection);
  if (!ids.length || typeof usersCol?.findOne !== 'function') return false;
  const row = await usersCol.findOne(
    { _id: { $in: ids }, $or: [{ synthetic: true }, { fixtureKey: { $type: 'string', $ne: '' } }] },
    { ...(session ? { session } : {}), projection: { _id: 1 }, maxTimeMS: 3000 }
  );
  return Boolean(row);
}

export async function loadFixtureUserIds(connection, userIds, { session } = {}) {
  const ids = normalizeObjectIds(Array.isArray(userIds) ? userIds : [userIds]);
  const usersCol = getUsersCollection(connection);
  if (!ids.length || typeof usersCol?.find !== 'function') return new Set();
  const cursor = usersCol.find(
    { _id: { $in: ids }, $or: [{ synthetic: true }, { fixtureKey: { $type: 'string', $ne: '' } }] },
    { ...(session ? { session } : {}), projection: { _id: 1, synthetic: 1, fixtureKey: 1 }, maxTimeMS: 3000 }
  );
  const rawRows = typeof cursor?.toArray === 'function'
    ? await cursor.toArray()
    : typeof cursor?.limit === 'function'
      ? await cursor.limit(ids.length).toArray()
      : [];
  const rows = rawRows.filter(isFixtureUserDoc);
  return new Set(rows.map((row) => String(row._id)));
}

export function fixtureOperatorFilter({ fixtureOnly = false } = {}) {
  return fixtureOnly
    ? { synthetic: { $ne: true }, fixtureKey: { $type: 'string', $ne: '' } }
    : { synthetic: { $ne: true }, $or: [{ fixtureKey: null }, { fixtureKey: { $exists: false } }] };
}

export async function isFixtureBooking(connection, booking, { session } = {}) {
  if (!booking) return false;
  if (hasSimulatedPaymentData(booking)) return true;
  return hasAnyFixtureAccount(connection, [booking.customerId], { session });
}

export async function isFixtureOrder(connection, order, { session } = {}) {
  if (!order) return false;
  if (hasSimulatedPaymentData(order)) return true;
  return hasAnyFixtureAccount(connection, [order.customerId], { session });
}

export async function isFixtureGrooming(connection, appointment, { session } = {}) {
  if (!appointment) return false;
  if (hasSimulatedPaymentData(appointment)) return true;
  return hasAnyFixtureAccount(connection, [appointment.customerId], { session });
}
