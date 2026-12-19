import { performance } from 'node:perf_hooks';
import { planInsertion } from '../../src/services/sitter-matching/scheduling.service.js';
import { scoreVariant } from '../../src/services/sitter-matching/m2-scoring.js';
import { createProbeSet, evaluateSchedule, stressDay, visitBlock } from '../../src/services/sitter-matching/m2-schedule.js';

export const variants = ['PWC', 'Lab', 'Survey32', 'MainOnly', 'E15', 'NoH', 'NoC',
  'Survey8', 'Survey128', 'Survey32B', 'Duration45'];

function probes(day, version) {
  return createProbeSet({
    ...day, version: version === 'Survey32B' ? 'v2' : 'v1',
    count: version === 'Survey8' ? 8 : version === 'Survey128' ? 128 : 32,
    alternateDurations: version === 'Duration45'
  });
}

// Mirror operational-ranker ties, preserving original input order on the last tie.
function compare(a, b) {
  const delta = b.rawScore - a.rawScore;
  return Math.abs(delta) >= 1e-9 ? delta :
    a.plan.extraTravelMinutes - b.plan.extraTravelMinutes ||
    (b.rating ?? -1) - (a.rating ?? -1) ||
    b.candidate.stats.completed - a.candidate.stats.completed;
}

// One simultaneous automatic round. Include every exact tie at the cutoff.
export function batch(rows) {
  return rows.filter((row, i) => i < 5 || row.rawScore === rows[4].rawScore);
}

function respond(rows, responses, mode) {
  if (mode === 'top1') return rows[0];
  return batch(rows).filter(row => responses[row.id].delay !== null)
    .sort((a, b) => responses[a.id].delay - responses[b.id].delay)[0];
}

async function rank(context, request, requestIndex, candidates, metrics) {
  const { day, version, probeSet, memo, cache } = context;
  const rows = [], baselineRows = [];
  for (const candidate of candidates) {
    if (!candidate.skills.includes(request.skill)) continue;
    const id = candidate.sitterId;
    const input = { ...candidate, ...request, matrix: day.matrix, asOf: day.asOf,
      matrixVersion: day.matrixVersion, probeSet, cache };
    const plan = await planInsertion(input);
    if (!plan.eligible) continue;
    metrics.eligible++;
    const scoreInput = { ...candidate, ...plan, weights: day.weights };
    const baseline = scoreVariant('PWC', scoreInput);
    baselineRows.push({ candidate, id, plan, ...baseline });
    let score = baseline;
    if (probeSet) {
      // memo is scoped to one immutable day, never used for latency measurements.
      const key = memo && JSON.stringify([probeSet.id, requestIndex, id, candidate.blocks]);
      let assessment = memo?.get(key);
      if (!assessment) {
        assessment = await evaluateSchedule(input);
        memo?.set(key, assessment);
      }
      if (assessment.available) {
        const shadow = scoreVariant(version === 'Shadow' ? 'Survey32' : version,
          { ...scoreInput, robustness: assessment.robustness, capacityRetention: assessment.capacityRetention });
        if (version !== 'Shadow') score = shadow;
      } else {
        metrics.missing++;
        continue;
      }
    }
    rows.push({ candidate, id, plan, ...score });
  }
  // Never compare a missing candidate scored by PWC against M2 peers.
  return (rows.length === baselineRows.length ? rows : baselineRows).sort(compare);
}

// In this fixture each day starts and ends at the lunch point. Baseline ETA is zero.
function travelMinutes(day, profile, blocks) {
  const origin = profile.starts[0].point;
  let previous = origin, total = 0;
  for (const block of [...blocks].sort((a, b) => a.startAt - b.startAt)) {
    const point = block.point.coordinates ?? block.point;
    total += day.matrix(previous, point);
    previous = block.endPoint?.coordinates ?? point;
  }
  return total + day.matrix(previous, origin);
}

export async function simulateDay(day, mode, version, byDay) {
  if (byDay && !byDay.has(day)) byDay.set(day, new Map());
  const memo = byDay?.get(day);
  const candidates = day.candidates.map(c => ({ ...c, blocks: [...c.blocks] }));
  const context = { day, version, cache: new Map(), memo,
    probeSet: version === 'PWC' ? null : probes(day, version) };
  const metrics = { assigned: 0, noCandidates: 0, noResponse: 0, cancelled: 0,
    serviceMinutes: 0, travelMinutes: 0, feasible: 0, extraMinutes: 0, broken: 0, violations: 0, eligible: 0, missing: 0 };
  const events = [], latencies = [];
  for (const [index, request] of day.requests.entries()) {
    const start = performance.now();
    const rows = await rank(context, request, index, candidates, metrics);
    if (rows.length) metrics.feasible++;
    const winner = respond(rows, day.responses[index], mode);
    const event = { top1: rows[0]?.id, topK: batch(rows).map(row => row.id).sort().join(',') };
    if (!winner) {
      event.outcome = rows.length ? 'noResponse' : 'noCandidates';
      metrics[event.outcome]++;
    } else if (mode === 'group' && day.responses[index][winner.id].cancel) {
      event.outcome = 'cancelled:' + winner.id;
      metrics.cancelled++;
    } else {
      const { candidate, id } = winner;
      const plan = await planInsertion({ ...candidate, ...request, matrix: day.matrix });
      if (!plan.eligible || !candidate.skills.includes(request.skill)) {
        throw new Error('Invalid simulated acceptance');
      }
      candidate.blocks.push({ ...visitBlock(request), _id: 'request-' + index });
      event.outcome = 'assigned:' + id;
      metrics.assigned++;
      metrics.serviceMinutes += (request.slot.end - request.slot.start) / 60000;
      metrics.extraMinutes += plan.extraTravelMinutes;
    }
    events.push(event);
    latencies.push(performance.now() - start);
  }
  const loads = [];
  for (const { profile, blocks } of candidates) {
    const schedule = { profile, blocks, localDate: day.localDate, matrix: day.matrix };
    metrics.travelMinutes += travelMinutes(day, profile, blocks);
    loads.push(blocks.filter(block => block.kind === 'VISIT').length);
    if (!await stressDay({ ...schedule, etaFactor: 1, extraMinutes: 0 })) metrics.violations++;
    if (!await stressDay({ ...schedule, etaFactor: 1.3, extraMinutes: 8 })) metrics.broken++;
  }
  return { events, metrics, loads, latencies };
}
