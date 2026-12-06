import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { Types } from 'mongoose';
import { userModel } from '../models/user.model.js';

const originalRunId = 'hanoi-coursework-2026-10-30-v1';
const nameFields = ['displayName', 'familyAndMiddleName', 'givenName'];
const namePattern = /^[\p{L}]+(?: [\p{L}]+)*$/u;
const digest = value => createHash('sha256').update(value).digest('hex');
export const batchManifestDigest = '9c3268d3380b5477eb18363ba9f816c05e2b2da532e06c741dc0fac7045c9664';
const mutable = new Set([...nameFields, 'version', 'updatedAt']);
const protectedFields = doc => Object.fromEntries(Object.entries(doc).filter(([field]) => !mutable.has(field)));

function requireCondition(condition, code) {
  if (!condition) throw new Error(code);
}

function namesFromFixture(displayName) {
  requireCondition(typeof displayName === 'string' && displayName.endsWith(' (Demo)'), 'FIXTURE_NAME_INELIGIBLE');
  const natural = displayName.slice(0, -7).trim().normalize('NFC');
  const separator = natural.lastIndexOf(' ');
  requireCondition(separator > 0 && natural.length <= 50 && namePattern.test(natural), 'FIXTURE_NAME_INVALID');
  return { displayName: natural, familyAndMiddleName: natural.slice(0, separator), givenName: natural.slice(separator + 1) };
}

function verifyManifest(manifest, expectedDigest) {
  requireCondition(manifest?.schemaVersion === 1 && /^phase2-customer-names-[a-z0-9-]{1,48}$/.test(manifest.runId)
    && Array.isArray(manifest.entries) && manifest.entries.length === 21, 'INVALID_MANIFEST');
  requireCondition(digest(JSON.stringify(manifest)) === expectedDigest, 'MANIFEST_DIGEST_MISMATCH');
  const ids = new Set(manifest.entries.map(item => item.id));
  requireCondition(ids.size === manifest.entries.length
    && manifest.entries.every(item => /^[a-f0-9]{24}$/.test(item.id) && /^[a-f0-9]{64}$/.test(item.beforeSha256)), 'INVALID_MANIFEST');
}

// Designed for an authenticated operator adapter. There is no HTTP route or
// production command for this service in this candidate.
export function createCourseworkCustomerNameBatch({ connection, clock = Date.now }) {
  const users = connection.db.collection('users');
  const contacts = connection.db.collection('contacts');
  const runs = connection.db.collection('demopopulationruns');
  const User = userModel(connection);

  async function prepare(manifest, session) {
    const original = await runs.findOne({ _id: originalRunId }, { session, projection: { records: 1 } });
    requireCondition(Array.isArray(original?.records), 'ORIGINAL_MANIFEST_UNAVAILABLE');
    const ids = new Set(original.records.filter(r => r.collection === 'users' && r.id?._bsontype === 'ObjectId').map(r => r.id.toString()));
    const result = [];
    for (const entry of manifest.entries) {
      const _id = new Types.ObjectId(entry.id);
      requireCondition(ids.has(entry.id), 'UNMANIFESTED_ACCOUNT');
      const user = await users.findOne({ _id }, { session });
      requireCondition(user?.state === 'ACTIVE' && user.roles?.length === 1 && user.roles[0] === 'CUSTOMER'
        && new RegExp('^' + originalRunId + ':customer-[1-9]\\d*$').test(user.fixtureKey)
        && digest(user.fixtureKey).slice(0, 24) === entry.id && user.synthetic === false
        && Number.isSafeInteger(user.version) && user.version >= 0 && user.version < Number.MAX_SAFE_INTEGER - 1,
      'ACCOUNT_INELIGIBLE');
      requireCondition(!await contacts.findOne({ userId: _id }, { session, projection: { _id: 1 } }), 'FIXTURE_HAS_CONTACT');
      requireCondition([null, undefined].includes(user.familyAndMiddleName) && [null, undefined].includes(user.givenName), 'EXISTING_STRUCTURED_NAME');
      const raw = await users.findOne({ _id }, { session, raw: true });
      requireCondition(raw && digest(raw) === entry.beforeSha256, 'PRECONDITION_CHANGED');
      const before = Object.fromEntries(nameFields.filter(k => Object.hasOwn(user, k)).map(k => [k, user[k]]));
      result.push({ _id, fixtureKey: user.fixtureKey, version: user.version, before, next: namesFromFixture(user.displayName) });
    }
    return result;
  }

  async function updateName(row, filter, set, unset, session) {
    const before = await users.findOne({ _id: row._id }, { session, promoteValues: false });
    const updated = await User.updateOne(filter, { $set: set, $inc: { version: 1 }, ...(unset && { $unset: unset }) },
      { session, runValidators: true });
    requireCondition(updated.modifiedCount === 1, unset ? 'ROLLBACK_CONFLICT' : 'UPDATE_CONFLICT');
    const after = await users.findOne({ _id: row._id }, { session, promoteValues: false });
    requireCondition(before && after && isDeepStrictEqual(protectedFields(after), protectedFields(before)), 'PROTECTED_FIELDS_CHANGED');
  }

  async function transact(mode, { manifest, authorize }) {
    const expectedDigest = batchManifestDigest;
    verifyManifest(manifest, expectedDigest);
    return connection.transaction(async session => {
      const { operatorRef, approvalDigest, approvalId } = await authorize(session);
      const saved = await runs.findOne({ _id: manifest.runId }, { session });
      if (saved) requireCondition(saved.digest === expectedDigest && saved.operation === 'COURSEWORK_CUSTOMER_NAME', 'MANIFEST_KEY_REUSED');
      if (mode === 'rollback') {
        requireCondition(saved, 'BATCH_NOT_APPLIED');
        if (saved.state === 'ROLLED_BACK') {
          requireCondition(saved.rollbackApprovalDigest === approvalDigest, 'APPROVAL_ALREADY_USED');
          return { state: saved.state, changed: 0 };
        }
        requireCondition(saved.state === 'APPLIED', 'BATCH_STATE_INVALID');
        requireCondition(saved.applyApprovalId !== approvalId, 'APPROVAL_ALREADY_USED');
        requireCondition(Array.isArray(saved.rows) && saved.rows.length === 21 &&
          saved.rows.every((row, i) => String(row._id) === manifest.entries[i].id &&
            Object.keys(row.before).every(key => nameFields.includes(key)) &&
            isDeepStrictEqual(row.next, namesFromFixture(row.before.displayName))), 'BATCH_STATE_INVALID');
        for (const row of saved.rows) {
          requireCondition(!await contacts.findOne({ userId: row._id }, { session, projection: { _id: 1 } }), 'FIXTURE_HAS_CONTACT');
          const missing = nameFields.filter(k => !Object.hasOwn(row.before, k));
          await updateName(row, {
            _id: row._id, fixtureKey: row.fixtureKey, state: 'ACTIVE', roles: ['CUSTOMER'],
            version: row.version + 1, ...row.next
          }, row.before, Object.fromEntries(missing.map(k => [k, 1])), session);
        }
        const audited = await runs.updateOne({ _id: manifest.runId, state: 'APPLIED', digest: expectedDigest },
          { $set: { state: 'ROLLED_BACK', rolledBackAt: new Date(clock()), rolledBackBy: operatorRef,
            rollbackApprovalDigest: approvalDigest, rollbackApprovalId: approvalId } }, { session });
        requireCondition(audited.modifiedCount === 1, 'ROLLBACK_CONFLICT');
        return { state: 'ROLLED_BACK', changed: saved.rows.length };
      }
      if (saved) {
        if (mode === 'apply') requireCondition(saved.applyApprovalDigest === approvalDigest, 'APPROVAL_ALREADY_USED');
        return { state: saved.state, changed: 0 };
      }
      const rows = await prepare(manifest, session);
      if (mode === 'plan') return { state: 'PLANNED', changed: 0, eligible: rows.length };
      for (const row of rows) {
        await updateName(row, {
          _id: row._id, fixtureKey: row.fixtureKey, state: 'ACTIVE', roles: ['CUSTOMER'],
          version: row.version, displayName: row.before.displayName
        }, row.next, null, session);
      }
      await runs.insertOne({
        _id: manifest.runId, operation: 'COURSEWORK_CUSTOMER_NAME', parentRunId: originalRunId,
        digest: expectedDigest, state: 'APPLIED', operatorRef, appliedAt: new Date(clock()),
        applyApprovalDigest: approvalDigest, applyApprovalId: approvalId, rows
      }, { session });
      return { state: 'APPLIED', changed: rows.length };
    }, { timeoutMS: 30000, readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
  }

  return Object.freeze({
    plan: input => transact('plan', input),
    apply: input => transact('apply', input),
    rollback: input => transact('rollback', input)
  });
}
