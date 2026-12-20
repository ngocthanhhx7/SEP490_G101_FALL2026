import {
  exact,
  fail,
  id,
  instant,
  number,
  point,
  weights
} from '../../validators/pet-care.validator.js';
import { localDay } from './scheduling.service.js';
import { computeRankingAnalytics, simulateRankingPolicy } from './ranking-analytics.service.js';

const text = (value, max = 100) => {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > max ||
    /[\x00-\x1f\x7f]/.test(value)
  )
    fail('VALIDATION_FAILED', 'Invalid text');
  return value.trim();
};

const canRestorePolicy = (policy, now) => policy.status === 'APPROVED'
  && Boolean(policy.approvedBy || policy.approvalSource)
  && policy.approvedAt instanceof Date && policy.approvedAt <= now
  && policy.effectiveAt instanceof Date && policy.effectiveAt <= now;

export function createAiManagement({ repository, clock = Date.now }) {
  const { models, connection } = repository;
  async function requireLegacyPolicy() {
    if (await models.SitterRankingPolicy.exists({ algorithm: { $exists: true }, status: 'APPROVED' }))
      fail('POLICY_STATE_CONFLICT', 'M2 uses fixed weights and requires full schedule evidence', 409);
  }
  return {
    async ranking(actor, body) {
      exact(
        body,
        ['version', 'status', 'effectiveAt', 'reason', 'weights'],
        ['version', 'status', 'effectiveAt', 'reason', 'weights']
      );
      number(body.version, 1, 1000000, true);
      instant(body.effectiveAt);
      text(body.reason, 2000);
      await requireLegacyPolicy();
      weights(body.weights);
      if (!['DRAFT', 'APPROVED'].includes(body.status))
        fail('VALIDATION_FAILED', 'Invalid policy status');
      const doc = await models.SitterRankingPolicy.create({
        ...body,
        approvedBy: body.status === 'APPROVED' ? actor.userId : null,
        approvedAt: body.status === 'APPROVED' ? new Date(clock()) : null
      });
      return { id: String(doc._id), version: doc.version, status: doc.status };
    },
    async sitter(actor, userId, body) {
      id(userId);
      exact(
        body,
        [
          'expectedVersion',
          'serviceIds',
          'species',
          'areaCodes',
          'allowedTraits',
          'maxWeightKg',
          'maxPets',
          'windows',
          'dayOffDates',
          'starts',
          'active'
        ],
        [
          'expectedVersion',
          'serviceIds',
          'species',
          'areaCodes',
          'allowedTraits',
          'maxWeightKg',
          'maxPets',
          'windows',
          'dayOffDates',
          'starts',
          'active'
        ]
      );
      number(body.expectedVersion, 0, Number.MAX_SAFE_INTEGER, true);
      number(body.maxWeightKg, 0.1, 150);
      number(body.maxPets, 1, 10, true);
      for (const key of [
        'serviceIds',
        'species',
        'areaCodes',
        'allowedTraits',
        'windows',
        'dayOffDates',
        'starts'
      ])
        if (!Array.isArray(body[key]) || body[key].length > 60)
          fail('VALIDATION_FAILED', 'Bounded arrays required');
      body.serviceIds.forEach(id);
      if (
        !body.serviceIds.length ||
        !body.species.length ||
        body.species.some((x) => !['DOG', 'CAT'].includes(x)) ||
        !body.areaCodes.length ||
        typeof body.active !== 'boolean'
      )
        fail('VALIDATION_FAILED', 'Invalid capability');
      body.areaCodes.forEach((x) => text(x, 80));
      body.allowedTraits.forEach((x) => text(x, 80));
      if (
        new Set(body.starts.map((x) => x.localDate)).size !== body.starts.length
      )
        fail('VALIDATION_FAILED', 'Duplicate day origins');
      for (const w of body.windows) {
        exact(
          w,
          ['weekday', 'startMinute', 'endMinute'],
          ['weekday', 'startMinute', 'endMinute']
        );
        number(w.weekday, 0, 6, true);
        number(w.startMinute, 0, 1439, true);
        number(w.endMinute, 1, 1440, true);
        if (w.endMinute <= w.startMinute)
          fail('VALIDATION_FAILED', 'Overnight windows require Staff review');
      }
      for (let i = 0; i < body.windows.length; i++)
        for (let j = i + 1; j < body.windows.length; j++) {
          const a = body.windows[i],
            b = body.windows[j];
          if (
            a.weekday === b.weekday &&
            a.startMinute < b.endMinute &&
            b.startMinute < a.endMinute
          )
            fail('VALIDATION_FAILED', 'Overlapping windows');
        }
      body.dayOffDates.forEach((x) => {
        if (
          typeof x !== 'string' ||
          !/^\d{4}-\d{2}-\d{2}$/.test(x) ||
          !Number.isFinite(Date.parse(x))
        )
          fail('VALIDATION_FAILED', 'Invalid day');
      });
      for (const start of body.starts) {
        exact(
          start,
          ['localDate', 'coordinates', 'availableFrom', 'availableUntil'],
          ['localDate', 'coordinates', 'availableFrom', 'availableUntil']
        );
        point(start.coordinates);
        const a = instant(start.availableFrom),
          b = instant(start.availableUntil);
        if (
          a >= b ||
          localDay(a) !== start.localDate ||
          localDay(b - 1) !== start.localDate
        )
          fail('VALIDATION_FAILED', 'Invalid day bounds');
      }
      const data = {
        ...body,
        changedBy: actor.userId,
        starts: body.starts.map(({ coordinates, ...s }) => ({
          ...s,
          point: { type: 'Point', coordinates }
        })),
        version: body.expectedVersion + 1
      };
      delete data.expectedVersion;
      return connection.transaction(async (session) => {
        // Serialize against all other supported AI calendar writes. Approval is independently checked again by matching/assignment.
        const current = await models.SitterMatchingProfile.findOne({ userId })
          .session(session)
          .lean();
        if (!current) {
          if (body.expectedVersion !== 0)
            fail('VERSION_CONFLICT', 'Reload capability', 409);
          await models.SitterMatchingProfile.create([{ userId, ...data }], {
            session
          });
        } else {
          const changed = await models.SitterMatchingProfile.updateOne(
            { _id: current._id, version: body.expectedVersion },
            { $set: data },
            { session, runValidators: true }
          );
          if (changed.modifiedCount !== 1)
            fail('VERSION_CONFLICT', 'Reload capability', 409);
        }
        return { userId, version: data.version, changedBy: actor.userId };
      });
    },
    async block(actor, body) {
      exact(
        body,
        [
          'sitterId',
          'visitId',
          'startAt',
          'endAt',
          'coordinates',
          'endCoordinates',
          'kind',
          'sourceRef'
        ],
        ['sitterId', 'startAt', 'endAt', 'coordinates', 'kind', 'sourceRef']
      );
      id(body.sitterId);
      if (body.visitId) id(body.visitId);
      point(body.coordinates);
      if (body.endCoordinates) point(body.endCoordinates);
      text(body.sourceRef, 500);
      const start = instant(body.startAt),
        end = instant(body.endAt);
      if (end <= start || !['VISIT', 'BREAK'].includes(body.kind))
        fail('VALIDATION_FAILED', 'Invalid calendar block');
      return connection.transaction(async (session) => {
        const profile = await models.SitterMatchingProfile.findOneAndUpdate(
          { userId: body.sitterId },
          { $inc: { version: 1 } },
          { session, returnDocument: 'after' }
        );
        if (!profile) fail('RESOURCE_NOT_FOUND', 'Capability unavailable', 404);
        if (
          await models.SitterScheduleBlock.exists({
            sitterId: body.sitterId,
            state: { $ne: 'RELEASED' },
            startAt: { $lt: new Date(end) },
            endAt: { $gt: new Date(start) },
            $or: [
              { state: 'CONFIRMED' },
              { holdExpiresAt: { $gt: new Date(clock()) } }
            ]
          }).session(session)
        )
          fail('SCHEDULE_CONFLICT', 'Calendar overlap', 409);
        const [doc] = await models.SitterScheduleBlock.create(
          [
            {
              sitterId: body.sitterId,
              visitId: body.visitId,
              startAt: new Date(start),
              endAt: new Date(end),
              point: { type: 'Point', coordinates: body.coordinates },
              endPoint: body.endCoordinates
                ? { type: 'Point', coordinates: body.endCoordinates }
                : undefined,
              kind: body.kind,
              state: 'CONFIRMED',
              sourceRef: body.sourceRef,
              changedBy: actor.userId
            }
          ],
          { session }
        );
        return {
          id: String(doc._id),
          state: doc.state,
          changedBy: actor.userId
        };
      });
    },
    async outcome(actor, body) {
      exact(
        body,
        [
          'visitId',
          'sitterId',
          'serviceId',
          'petIds',
          'species',
          'occurredAt',
          'resolution',
          'rating',
          'onTime',
          'sourceRef'
        ],
        [
          'visitId',
          'sitterId',
          'serviceId',
          'petIds',
          'species',
          'occurredAt',
          'resolution',
          'sourceRef'
        ]
      );
      ['visitId', 'sitterId', 'serviceId'].forEach((k) => id(body[k]));
      const at = instant(body.occurredAt);
      if (at > clock()) fail('VALIDATION_FAILED', 'Future outcomes forbidden');
      text(body.sourceRef, 500);
      if (
        !Array.isArray(body.petIds) ||
        !body.petIds.length ||
        body.petIds.length > 10 ||
        !Array.isArray(body.species) ||
        !body.species.length ||
        body.species.some((s) => !['DOG', 'CAT'].includes(s))
      )
        fail('VALIDATION_FAILED', 'Invalid outcome scope');
      body.petIds.forEach(id);
      if (
        new Set(body.petIds.map((petId) => petId.toLowerCase())).size !== body.petIds.length ||
        new Set(body.species).size !== body.species.length
      )
        fail('VALIDATION_FAILED', 'Duplicate outcome pets or species');
      if (!['COMPLETED', 'SITTER_FAULT', 'EXCUSED'].includes(body.resolution))
        fail('VALIDATION_FAILED', 'Invalid resolution');
      if (body.rating !== undefined) number(body.rating, 1, 5, true);
      if (body.onTime !== undefined && typeof body.onTime !== 'boolean')
        fail('VALIDATION_FAILED', 'Invalid punctuality');
      if (
        body.resolution !== 'COMPLETED' &&
        (body.rating !== undefined || body.onTime !== undefined)
      )
        fail(
          'VALIDATION_FAILED',
          'Only completed visits can have ratings or punctuality'
        );
      const doc = await models.SitterVisitOutcome.create({
        ...body,
        verifiedBy: actor.userId
      });
      return { id: String(doc._id), source: 'ADMIN_VERIFIED_IMPORT' };
    },
    async rankingStatus(actor) {
      if (actor?.state !== 'ACTIVE' || !actor.roles?.includes('ADMIN')) fail('FORBIDDEN', 'Admin required', 403);
      const { policy } = await repository.ranking();
      return { rankingSource: 'EXPLAINABLE_RULES', policyVersion: policy.version, policyWeights: policy.weights,
        ...(policy.algorithm ? { algorithm: policy.algorithm } : {}) };
    },
    async listRankingPolicies(actor) {
      if (actor?.state !== 'ACTIVE' || !actor.roles?.includes('ADMIN')) fail('FORBIDDEN', 'Admin required', 403);
      const docs = await models.SitterRankingPolicy.find({}).sort({ version: -1 }).limit(100).lean();
      let activePolicy = null;
      try {
        const res = await repository.ranking();
        activePolicy = res.policy;
      } catch {
        activePolicy = null;
      }
      const highestVersion = docs[0]?.version ?? 0;
      return {
        activeVersion: activePolicy?.version ?? null,
        nextVersion: highestVersion + 1,
        items: docs.map((doc) => ({
          id: String(doc._id),
          version: doc.version,
          status: doc.status,
          effectiveAt: doc.effectiveAt,
          approvedBy: doc.approvedBy ? String(doc.approvedBy) : null,
          approvedAt: doc.approvedAt ?? null,
          approvalSource: doc.approvalSource ?? null,
          ...(doc.algorithm ? { algorithm: doc.algorithm } : {}),
          canRollback: !activePolicy?.algorithm && !doc.algorithm && canRestorePolicy(doc, new Date(clock())) && doc.version !== activePolicy?.version,
          weights: doc.weights,
          reason: doc.reason
        }))
      };
    },
    async approveRankingPolicy(actor, rawVersion, body = {}) {
      if (actor?.state !== 'ACTIVE' || !actor.roles?.includes('ADMIN')) fail('FORBIDDEN', 'Admin required', 403);
      await requireLegacyPolicy();
      const version = Number(rawVersion);
      number(version, 1, 1000000, true);
      exact(body ?? {}, ['effectiveAt'], []);
      const update = {
        status: 'APPROVED',
        approvedBy: actor.userId,
        approvedAt: new Date(clock()),
        approvalSource: 'ADMIN_UI_APPROVAL'
      };
      if (body?.effectiveAt !== undefined) {
        update.effectiveAt = new Date(instant(body.effectiveAt));
      }
      const updated = await models.SitterRankingPolicy.findOneAndUpdate(
        { version, status: 'DRAFT' },
        { $set: update },
        { returnDocument: 'after' }
      ).lean();
      if (!updated) {
        const existing = await models.SitterRankingPolicy.findOne({ version }).select('status').lean();
        if (!existing) fail('RESOURCE_NOT_FOUND', 'Ranking policy version not found', 404);
        fail('POLICY_STATE_CONFLICT', 'Only draft policies can be approved', 409);
      }
      return { id: String(updated._id), version: updated.version, status: updated.status, approvedAt: updated.approvedAt };
    },
    async rollbackRankingPolicy(actor, rawTargetVersion, body = {}) {
      if (actor?.state !== 'ACTIVE' || !actor.roles?.includes('ADMIN')) fail('FORBIDDEN', 'Admin required', 403);
      await requireLegacyPolicy();
      const targetVersion = Number(rawTargetVersion);
      number(targetVersion, 1, 1000000, true);
      exact(body, ['reason', 'effectiveAt'], ['reason']);
      const reason = text(body.reason, 2000);
      const now = new Date(clock());
      const effectiveAt = body.effectiveAt !== undefined ? new Date(instant(body.effectiveAt)) : now;
      const target = await models.SitterRankingPolicy.findOne({ version: targetVersion }).lean();
      if (!target) fail('RESOURCE_NOT_FOUND', 'Target ranking policy version not found', 404);
      if (target.algorithm || !canRestorePolicy(target, now))
        fail('POLICY_STATE_CONFLICT', 'Only approved and effective policies can be restored', 409);
      if (effectiveAt < now) fail('POLICY_STATE_CONFLICT', 'A restored policy cannot take effect in the past', 409);
      const latest = await models.SitterRankingPolicy.findOne({}).sort({ version: -1 }).select('version').lean();
      const nextVersion = (latest?.version ?? 0) + 1;
      const doc = await models.SitterRankingPolicy.create({
        version: nextVersion,
        status: 'APPROVED',
        effectiveAt,
        approvedBy: actor.userId,
        approvedAt: now,
        approvalSource: 'ADMIN_ROLLBACK',
        weights: target.weights,
        reason: `[Khôi phục từ v${targetVersion}] ${reason}`.slice(0, 2000)
      }).catch(error => {
        if (error.code === 11000) fail('POLICY_STATE_CONFLICT', 'Ranking policy history changed. Retry with the latest history.', 409);
        throw error;
      });
      return { id: String(doc._id), version: doc.version, status: doc.status, rolledBackFrom: targetVersion };
    },
    async simulateRanking(actor, body = {}) {
      if (actor?.state !== 'ACTIVE' || !actor.roles?.includes('ADMIN')) fail('FORBIDDEN', 'Admin required', 403);
      exact(body, ['weights', 'extraTravelMinutes', 'busyMinutes', 'historyCounts', 'customCandidate'], ['weights']);
      await requireLegacyPolicy();
      return simulateRankingPolicy({ connection, repository, clock, body });
    },
    async rankingAnalytics(actor, query = {}) {
      if (actor?.state !== 'ACTIVE' || !actor.roles?.includes('ADMIN')) fail('FORBIDDEN', 'Admin required', 403);
      const rawDays = query?.days ?? '30';
      if (!['30', '90', '180', 'all'].includes(String(rawDays))) {
        fail('VALIDATION_FAILED', 'days must be 30, 90, 180 or all');
      }
      const days = rawDays === 'all' ? null : Number(rawDays);
      return computeRankingAnalytics({ connection, clock, days });
    }
  };
}
