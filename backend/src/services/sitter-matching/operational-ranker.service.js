import { Types } from 'mongoose';
import { createAiRepository } from './matching.repository.js';
import { createRankingSession, M2_ERRORS } from './m2-runtime.js';
import { roundBreakdownToTotal } from '../../utils/score-breakdown.js';
import { cachedMatrix } from './routing.service.js';
import { planInsertion, precheckInsertion, requiredPoints, localDay } from './scheduling.service.js';

const RECOVERABLE_RANK_ERRORS = [...M2_ERRORS, 'ROUTING_UNAVAILABLE', 'ROUTING_LIMIT', 'STATISTICS_LIMIT', 'STATISTICS_INVALID'];

function unavailableEvaluation(reason, policyVersion, evaluatedAt) {
  return {
    status: 'UNAVAILABLE',
    score: null,
    rawScore: null,
    rank: null,
    confidence: null,
    rating: null,
    publicRating: null,
    ratingCount: null,
    policyVersion: policyVersion ?? null,
    modelVersion: null,
    evaluatedAt,
    unavailableReason: reason,
    breakdown: [],
    inputs: null
  };
}

function buildInputs({ plan, statistics, fallbackAsOf }) {
  const stats = statistics.stats ?? {};
  const ratingCount = stats.ratingCount ?? 0;
  const ratingSum = stats.ratingSum ?? 0;
  const publicRating = ratingCount > 0 ? Number((ratingSum / ratingCount).toFixed(2)) : null;
  const petHistoryCounts = Array.isArray(statistics.historyCounts)
    ? statistics.historyCounts.map(value => Number(value ?? 0))
    : [];
  return {
    similarVisits: stats.similarVisits ?? 0,
    petHistoryCounts,
    minPetHistoryCount: petHistoryCounts.length ? Math.min(...petHistoryCounts) : 0,
    extraTravelMinutes: Math.max(0, Math.round(plan.extraTravelMinutes ?? 0)),
    busyMinutes: Math.max(0, Math.round(plan.busyMinutes ?? 0)),
    ratingSum: Number(ratingSum.toFixed(2)),
    ratingCount,
    publicRating,
    completed: stats.completed ?? 0,
    faults: stats.faults ?? 0,
    onTime: stats.onTime ?? 0,
    late: stats.late ?? 0,
    statisticsAsOf: statistics.asOf ? new Date(statistics.asOf).toISOString() : fallbackAsOf,
    statisticsSource: statistics.source ?? 'VERIFIED_VISIT_OUTCOMES',
    windows: statistics.windows ?? { experienceDays: 180, reliabilityDays: 90 }
  };
}

// Advisory only: incomplete advice never removes an authoritative eligible
// employee or changes payment, eligibility or assignment state.
export function createOperationalRanker({ connection, routingProvider, clock = Date.now, repository: suppliedRepository } = {}) {
  const repository = suppliedRepository ?? createAiRepository(connection, clock, { employeeSchedulingEnabled: true });
  return async ({ visit, sitterIds, signal }) => {
    const decisionAt = new Date(clock()).toISOString();
    if (!visit.point?.coordinates || !visit.pets?.length) {
      return {
        sitterIds,
        scoresBySitterId: {},
        policyVersion: null,
        modelVersion: null,
        evaluatedAt: decisionAt,
        unavailableReason: 'VISIT_CONTEXT_INCOMPLETE',
        evaluationsBySitterId: Object.fromEntries(
          sitterIds.map(sitterId => [sitterId, unavailableEvaluation('VISIT_CONTEXT_INCOMPLETE', null, decisionAt)])
        )
      };
    }
    const context = {
      service: { _id: new Types.ObjectId(visit.serviceId) },
      // Aggregation does not cast snapshot strings to the ObjectIds stored in outcome.petIds.
      pets: visit.pets.map(pet => ({
        ...pet,
        _id: Types.ObjectId.isValid(pet.id) ? new Types.ObjectId(pet.id) : pet.id
      })),
      address: { areaCode: visit.areaCode, point: visit.point }
    };
    const slot = { start: new Date(visit.startAt).getTime(), end: new Date(visit.endAt).getTime(), localDate: localDay(visit.startAt) };
    const { policy } = await repository.ranking();
    const policyVersion = policy.version ?? 1;
    const data = await repository.candidates(context, slot);
    const session = createRankingSession({ policy, context, slot, signal });
    const scores = new Map();
    const unavailableReasons = new Map();
    const profilesBySitter = new Map(data.profiles.map(profile => [String(profile.userId), profile]));
    const profiles = [];
    for (const sitterId of sitterIds) {
      const profile = profilesBySitter.get(sitterId);
      if (profile) profiles.push(profile);
      else unavailableReasons.set(sitterId, data.truncated ? 'MATCHING_SEARCH_LIMIT' : 'MATCHING_PROFILE_MISSING');
    }
    let next = 0;
    const matrices = new Map();
    async function worker() {
      while (next < profiles.length) {
        signal?.throwIfAborted();
        const profile = profiles[next++];
        const sitterId = String(profile.userId);
        try {
          const dayStart = Date.parse(slot.localDate + 'T00:00:00+07:00');
          const blocks = data.blocks.filter(
            row => String(row.sitterId) === sitterId && new Date(row.startAt).getTime() < dayStart + 86400000 && new Date(row.endAt).getTime() > dayStart
          );
          if (blocks.length > 20) {
            unavailableReasons.set(sitterId, 'SCHEDULE_COMPLEXITY_LIMIT');
            continue;
          }
          const precheck = precheckInsertion({ profile, blocks, slot });
          if (!precheck.eligible) {
            unavailableReasons.set(sitterId, precheck.reason);
            continue;
          }
          const points = requiredPoints(profile, blocks, context.address, slot.localDate);
          const key = JSON.stringify(points);
          if (!matrices.has(key)) {
            matrices.set(key, cachedMatrix({
              points,
              Routing: repository.models.RoutingMatrixCache,
              provider: routingProvider,
              clock
            }));
          }
          const matrix = await matrices.get(key);
          signal?.throwIfAborted();
          const plan = await planInsertion({ profile, blocks, slot, address: context.address, matrix });
          if (!plan.eligible) {
            unavailableReasons.set(sitterId, plan.reason);
            continue;
          }
          const statistics = await repository.statistics(profile, context, data.statisticsSnapshot);
          const scored = await session.score({ statistics, plan, profile, blocks, matrix });
          scores.set(sitterId, { scored, plan, statistics });
        } catch (error) {
          if (signal?.aborted) throw error;
          if (!RECOVERABLE_RANK_ERRORS.includes(error.code)) throw error;
          unavailableReasons.set(sitterId, error.code);
        }
      }
    }
    try {
      await Promise.all(Array.from({ length: Math.min(4, profiles.length) }, worker));
    } finally {
      await session.close();
    }
    signal?.throwIfAborted();
    // Never favor early candidates if an infrastructure deadline cut a batch short.
    const interrupted = [...unavailableReasons.values()].find(code => code === 'M2_TIMEOUT' || code === 'M2_BUSY');
    if (interrupted) {
      for (const id of scores.keys()) unavailableReasons.set(id, interrupted);
      scores.clear();
    }
    const originalIndex = new Map(sitterIds.map((sitterId, index) => [sitterId, index]));
    const ranked = [...sitterIds].sort((a, b) => {
      const hasA = scores.has(a);
      const hasB = scores.has(b);
      if (hasA && hasB) {
        const entryA = scores.get(a);
        const entryB = scores.get(b);
        if (Math.abs(entryB.scored.rawScore - entryA.scored.rawScore) >= 1e-9) {
          return entryB.scored.rawScore - entryA.scored.rawScore;
        }
        const extraA = entryA.plan.extraTravelMinutes ?? 0;
        const extraB = entryB.plan.extraTravelMinutes ?? 0;
        if (extraA !== extraB) return extraA - extraB;
        const ratingA = entryA.scored.rating ?? -1;
        const ratingB = entryB.scored.rating ?? -1;
        if (ratingA !== ratingB) return ratingB - ratingA;
        const compA = entryA.statistics.stats?.completed ?? 0;
        const compB = entryB.statistics.stats?.completed ?? 0;
        if (compA !== compB) return compB - compA;
        return originalIndex.get(a) - originalIndex.get(b);
      }
      if (hasA) return -1;
      if (hasB) return 1;
      return originalIndex.get(a) - originalIndex.get(b);
    });
    const ranks = new Map();
    let prevRaw = null;
    let prevRank = 1;
    ranked.filter(sitterId => scores.has(sitterId)).forEach((sitterId, index) => {
      const raw = scores.get(sitterId).scored.rawScore;
      const rank = prevRaw !== null && Math.abs(raw - prevRaw) < 1e-9 ? prevRank : index + 1;
      prevRaw = raw;
      prevRank = rank;
      ranks.set(sitterId, rank);
    });
    const scoresBySitterId = Object.fromEntries([...scores].map(([sitterId, entry]) => [sitterId, entry.scored.rawScore]));
    const evaluationsBySitterId = Object.fromEntries(ranked.map(sitterId => {
      const entry = scores.get(sitterId);
      if (!entry) {
        return [sitterId, unavailableEvaluation(unavailableReasons.get(sitterId) ?? 'MATCHING_PROFILE_MISSING', policyVersion, decisionAt)];
      }
      const inputs = buildInputs({ plan: entry.plan, statistics: entry.statistics, fallbackAsOf: decisionAt });
      const shownPoints = roundBreakdownToTotal(entry.scored.breakdown.map(item => item.points), entry.scored.score,
        entry.scored.breakdown.map(item => item.weight));
      return [sitterId, {
        status: 'SCORED',
        score: entry.scored.score,
        rawScore: entry.scored.rawScore,
        rank: ranks.get(sitterId),
        confidence: entry.scored.confidence,
        rating: inputs.publicRating,
        publicRating: inputs.publicRating,
        ratingCount: inputs.ratingCount,
        policyVersion,
        modelVersion: null,
        evaluatedAt: decisionAt,
        unavailableReason: null,
        breakdown: entry.scored.breakdown.map((item, index) => ({
          key: item.key,
          normalized: item.normalized,
          weight: item.weight,
          maximum: item.weight,
          points: shownPoints[index],
          explanation: item.explanation
        })),
        inputs
      }];
    }));
    return {
      sitterIds: ranked,
      scoresBySitterId,
      weights: policy.weights,
      policyVersion,
      modelVersion: null,
      evaluatedAt: decisionAt,
      unavailableReason: null,
      evaluationsBySitterId,
      featureSnapshot: {
        version: session.version,
        decisionAt,
        slotStartAt: new Date(visit.startAt).toISOString(),
        slotEndAt: new Date(visit.endAt).toISOString(),
        featuresAsOf: Object.fromEntries(session.keys.map(key => [key, decisionAt])),
        candidates: [...scores].map(([sitterId, entry]) => ({ sitterId, features: entry.scored.features })),
        policyVersion,
        modelVersion: null
      }
    };
  };
}
