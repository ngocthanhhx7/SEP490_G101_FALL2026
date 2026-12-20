import { matchingModels } from '../../models/sitter-matching.model.js';
import { assertPolicy, newSurveyPolicy } from './m2-policy.js';
import { SURVEY_VERSION } from './m2-scoring.js';

// Maintenance entry point only. Never run as part of serving requests or boot.
export async function rolloutM2(connection, { action = 'check', expectedVersion, clock = Date.now } = {}) {
  if (!['check', 'activate', 'retire'].includes(action) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1)
    throw new Error('INVALID_ROLLOUT');
  const { SitterRankingPolicy } = matchingModels(connection);
  return connection.transaction(async session => {
    const now = new Date(clock());
    const latest = await SitterRankingPolicy.findOne().sort({ version: -1 }).session(session).lean();
    const active = await SitterRankingPolicy.find({ algorithm: SURVEY_VERSION, status: 'APPROVED' })
      .select('version').limit(2).session(session).lean();
    if (active.length > 1 || (active.length && latest?.version !== active[0].version))
      throw new Error('POLICY_CHANGED');
    const retry = latest?.status === 'RETIRED' && latest.algorithm === SURVEY_VERSION;
    if (!latest || (!retry && latest.status !== 'APPROVED') || !latest.approvedAt || latest.approvedAt > now ||
        latest.effectiveAt > now || !(latest.approvedBy || latest.approvalSource))
      throw new Error('POLICY_NOT_READY');
    assertPolicy(latest);
    if (retry) {
      const current = await SitterRankingPolicy.findOne({ status: 'APPROVED' }).sort({ version: -1 }).session(session).lean();
      if (!current || current.algorithm || !current.approvedAt || current.approvedAt > now ||
          current.effectiveAt > now || !(current.approvedBy || current.approvalSource))
        throw new Error('POLICY_NOT_READY');
      assertPolicy(current);
    }
    if (!retry && latest.algorithm === SURVEY_VERSION) {
      if (latest.version !== expectedVersion + 1) throw new Error('POLICY_CHANGED');
      if (action !== 'retire') return { state: 'ACTIVE', version: latest.version };
      const previous = await SitterRankingPolicy.findOne({ version: { $lte: expectedVersion }, status: 'APPROVED',
        approvedAt: { $ne: null, $lte: now }, effectiveAt: { $lte: now } }).sort({ version: -1 }).session(session).lean();
      if (!previous || previous.algorithm || !(previous.approvedBy || previous.approvalSource))
        throw new Error('NO_ROLLBACK_POLICY');
      assertPolicy(previous);
      const changed = await SitterRankingPolicy.updateOne({ _id: latest._id, status: 'APPROVED' },
        { $set: { status: 'RETIRED' } }, { session });
      if (changed.modifiedCount !== 1) throw new Error('POLICY_CHANGED');
      return { state: 'RETIRED', version: latest.version };
    }
    if (latest.version !== expectedVersion || action === 'retire') throw new Error('POLICY_CHANGED');
    const version = latest.version + 1;
    if (action === 'activate') await SitterRankingPolicy.create([newSurveyPolicy(version, now)], { session });
    return { state: action === 'activate' ? 'ACTIVATED' : 'DRY_RUN', version };
  });
}
