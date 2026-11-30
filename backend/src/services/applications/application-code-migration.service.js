import { createHash } from 'node:crypto';
import { applicationReference } from './application-reference.js';
import { APPLICATION_DIRECTORY_SCOPE } from './application-directory-scope.js';

const COUNTER_ID = 'sitter-application';
const MAX_BACKFILL = 10000;

async function inspect(Applicant, Counter, session = null) {
  const missing = await Applicant.find({ ...APPLICATION_DIRECTORY_SCOPE, referenceNumber: null }).select('_id createdAt')
    .sort({ createdAt: 1, _id: 1 }).limit(MAX_BACKFILL + 1).session(session).lean();
  if (missing.length > MAX_BACKFILL) throw new Error('Too many unnumbered applications for one transaction');
  const [last, counter] = await Promise.all([
    Applicant.findOne({ referenceNumber: { $type: 'number' } }).select('referenceNumber')
      .sort({ referenceNumber: -1 }).session(session).lean(),
    Counter.findById(COUNTER_ID).session(session).lean()
  ]);
  const floor = Math.max(last?.referenceNumber ?? 0, counter?.value ?? 0);
  if (!Number.isSafeInteger(floor) || !Number.isSafeInteger(floor + missing.length))
    throw new Error('Application sequence exceeds the safe integer range');
  const digest = createHash('sha256').update(JSON.stringify({
    ids: missing.map(row => String(row._id)), floor, counter: counter?.value ?? null
  })).digest('hex');
  return { missing, floor, digest };
}

export async function inspectSitterApplicationCodes({ Applicant, Counter }) {
  const plan = await inspect(Applicant, Counter);
  return { missing: plan.missing.length, nextCode: applicationReference(plan.floor + 1),
    digest: plan.digest };
}

export async function backfillSitterApplicationCodes({ connection, Applicant, Counter, expectedDigest }) {
  if (!/^[0-9a-f]{64}$/.test(expectedDigest ?? '')) throw new TypeError('Dry-run digest is required');
  // The operator must freeze application submissions before applying this plan.
  await Applicant.collection.createIndex({ referenceNumber: 1 }, { unique: true, sparse: true });
  return connection.transaction(async session => {
    const plan = await inspect(Applicant, Counter, session);
    if (plan.digest !== expectedDigest) throw new Error('Application data changed since dry-run');
    if (!plan.missing.length) return { assigned: 0, lastCode: plan.floor ? applicationReference(plan.floor) : null };
    const lastNumber = plan.floor + plan.missing.length;
    await Counter.findOneAndUpdate({ _id: COUNTER_ID }, { $set: { value: lastNumber } },
      { upsert: true, session, returnDocument: 'after' });
    const result = await Applicant.bulkWrite(plan.missing.map((row, index) => ({ updateOne: {
      filter: { _id: row._id, referenceNumber: null },
      update: { $set: { referenceNumber: plan.floor + index + 1 } }
    } })), { session, ordered: true });
    if (result.matchedCount !== plan.missing.length) throw new Error('An application changed during backfill');
    return { assigned: plan.missing.length, lastCode: applicationReference(lastNumber) };
  });
}
