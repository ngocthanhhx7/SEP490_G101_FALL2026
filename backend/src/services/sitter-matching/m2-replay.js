/* global structuredClone */
import { performance } from 'node:perf_hooks';
import { digest, weights } from '../../validators/pet-care.validator.js';
import { planInsertion, validateSlot } from './scheduling.service.js';
import { createProbeSet, evaluateSchedule } from './m2-schedule.js';
import { scoreVariant } from './m2-scoring.js';

// Only consume prefiltered, point-in-time data and an in-memory table. No provider callbacks.
export async function captureSnapshot(repository, data) {
  const { policy } = await repository.ranking();
  return structuredClone({ ...data, schema: 'm2-offline-1', policyVersion: policy.version,
    weights: { ...weights(policy.weights) } });
}

function compare(a, b, operational) {
  const delta = b.rawScore - a.rawScore;
  if (!operational || Math.abs(delta) >= 1e-9) {
    if (delta) return delta;
  }
  return a.travel - b.travel || (operational
    ? (b.rating ?? -1) - (a.rating ?? -1) || b.completed - a.completed || a.index - b.index
    : a.busy - b.busy || a.id.localeCompare(b.id));
}

export async function replay(snapshot, { enabled = false, budgetMs = Infinity,
  operational = false, cache = new Map() } = {}) {
  const { candidates, request, points, minutes, asOf, policyVersion } = snapshot;
  if (snapshot.schema !== 'm2-offline-1' || !Number.isFinite(asOf) ||
      !Array.isArray(candidates) || policyVersion === null || policyVersion === undefined)
    throw new RangeError('INVALID_OFFLINE_SNAPSHOT');
  weights(snapshot.weights);
  const slot = validateSlot({ startAt: new Date(request.slot.start).toISOString(),
    endAt: new Date(request.slot.end).toISOString() }, asOf, operational ? 0 : undefined);
  if (slot.localDate !== snapshot.localDate) throw new RangeError('INVALID_DAY');
  const indices = new Map((points ?? []).map((point, i) => [JSON.stringify(point), i]));
  const matrix = (a, b) => {
    const eta = minutes?.[indices.get(JSON.stringify(a))]?.[indices.get(JSON.stringify(b))];
    return Number.isFinite(eta) && eta >= 0 ? eta : null;
  };
  const matrixVersion = digest([points, minutes]);
  const report = { fingerprint: digest(snapshot), policyVersion, rejected: [], rankings: {} };
  const rows = [];
  for (const [index, candidate] of candidates.entries()) {
    const ref = index + 1;
    const { stats, historyCounts, sitterId: id, skills, profile, blocks } = candidate;
    try {
      if (!Array.isArray(skills) || !Array.isArray(blocks) || !id || !request.skill ||
          !Array.isArray(profile?.windows) || !Array.isArray(profile.starts))
        throw new RangeError('INVALID_CANDIDATE_DATA');
      if (operational && blocks.length > 20) {
        report.rejected.push({ ref, reasonCode: 'SCHEDULE_COMPLEXITY_LIMIT' });
        continue;
      }
      if (!skills.includes(request.skill)) {
        report.rejected.push({ ref, reasonCode: 'SKILL' });
        continue;
      }
      const input = { profile, blocks, slot, address: request.address, serviceEndPoint: request.serviceEndPoint,
        matrix, matrixVersion, sitterId: id, skills, asOf };
      const plan = await planInsertion(input);
      if (!plan.eligible) {
        report.rejected.push({ ref, reasonCode: plan.reason });
        continue;
      }
      const scoring = { stats, historyCounts, weights: snapshot.weights,
        extraTravelMinutes: plan.extraTravelMinutes, busyMinutes: plan.busyMinutes };
      const baseline = scoreVariant('PWC', scoring);
      rows.push({ ref, id, index, input, scoring, baseline, completed: stats.completed,
        travel: plan.extraTravelMinutes, busy: plan.busyMinutes });
    } catch {
      report.rejected.push({ ref, reasonCode: 'INVALID_CANDIDATE_DATA' });
    }
  }
  function rank(variant, scores) {
    let rankNumber = 0;
    report.rankings[variant] = rows.map((row, i) => ({ ...row, ...scores[i] }))
      .sort((a, b) => compare(a, b, operational))
      .map(({ ref, travel, busy, features, breakdown, rawScore, score, version }, i, sorted) => {
        if (!operational || !i || Math.abs(rawScore - sorted[i - 1].rawScore) >= 1e-9)
          rankNumber = i + 1;
        return { ref, rank: rankNumber, travel, busy, features, breakdown, rawScore, score,
          version: version ?? policyVersion };
      });
  }
  rank('PWC', rows.map(row => row.baseline));
  if (!enabled) return report;
  if (!points?.length || indices.size !== points.length) return { ...report, reasonCode: 'ROUTE_UNAVAILABLE' };
  const incomplete = report.rejected.find(({ reasonCode }) => [
    'INVALID_CANDIDATE_DATA', 'SCHEDULE_DATA_INVALID', 'DAY_ORIGIN_MISSING',
    'DAY_BOUNDS_INVALID', 'ROUTE_UNAVAILABLE'
  ].includes(reasonCode));
  if (incomplete) return { ...report, reasonCode: incomplete.reasonCode };
  const deadline = performance.now() + budgetMs;
  report.schedule = [];
  try {
    const probeSet = createProbeSet({ localDate: snapshot.localDate, points,
      skills: snapshot.skills, region: snapshot.region, demandVersion: snapshot.demandVersion });
    for (const row of rows) {
      const result = await evaluateSchedule({ ...row.input, probeSet, cache, deadline });
      delete result.plan;
      report.schedule.push({ ref: row.ref, ...result });
      if (!result.available) {
        report.reasonCode = result.reasonCode;
        return report;
      }
    }
    // A comparison is meaningful only on the complete v1 eligible set.
    for (const variant of ['Lab', 'Survey32', 'MainOnly', 'E15', 'NoH', 'NoC']) {
      if (performance.now() >= deadline) {
        report.rankings = { PWC: report.rankings.PWC };
        report.reasonCode = 'BUDGET_EXCEEDED';
        return report;
      }
      rank(variant, rows.map((row, i) => scoreVariant(variant, { ...row.scoring, ...report.schedule[i] })));
    }
  } catch (error) {
    report.rankings = { PWC: report.rankings.PWC };
    report.reasonCode = error.reasonCode ?? 'SHADOW_UNAVAILABLE';
  }
  return report;
}
