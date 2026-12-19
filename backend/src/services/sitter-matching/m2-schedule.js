import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import {
  localDay, planInsertion, precheckInsertion, scheduledItems, timeline
} from './scheduling.service.js';

const minute = 60000;
const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const label = value => typeof value === 'string' && value.trim().length > 0;
const point = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
function requireData(ok, code = 'SCHEDULE_DATA_INVALID') {
  if (!ok) throw Object.assign(new Error(code), { reasonCode: code });
}
function checkSlot({ slot, address, serviceEndPoint }, day) {
  requireData(slot?.localDate === day && Number.isFinite(slot.start) &&
    Number.isFinite(slot.end) && slot.start < slot.end && slot.start % minute === 0 &&
    slot.end % minute === 0 && localDay(slot.start) === day && localDay(slot.end - 1) === day &&
    point(address?.point?.coordinates) && (serviceEndPoint === null || serviceEndPoint === undefined || point(serviceEndPoint)));
}

// Synthetic demand only. Counter-based draws keep prefixes identical at 8/32/128.
export function createProbeSet({
  localDate, region, demandVersion, points, skills, count = 32,
  version = 'v1', alternateDurations = false
}) {
  const midnight = Date.parse(localDate + 'T00:00:00+07:00');
  requireData([localDate, region, demandVersion, version].every(label) &&
    Number.isFinite(midnight) && localDay(midnight) === localDate &&
    [8, 32, 128].includes(count) && Array.isArray(points) && points.length && points.every(point) &&
    Array.isArray(skills) && skills.length && skills.every(label), 'PROBE_DATA_INVALID');
  const seed = [version, localDate, region, demandVersion];
  const locations = [...points].sort();
  const abilities = [...skills].sort();
  const probes = Array.from({ length: count }, (_, index) => {
    const hash = digest([seed, index]);
    const draw = (n, size) => Math.floor(parseInt(hash.slice(n * 8, n * 8 + 8), 16) / 2 ** 32 * size);
    const start = midnight + (480 + 15 * draw(0, 33)) * minute;
    const d = draw(1, alternateDurations ? 54 : 10);
    const duration = alternateDurations
      ? d < 14 ? 30 : d < 23 ? 45 : d < 46 ? 60 : 90
      : d < 3 ? 30 : d < 8 ? 60 : 90;
    return {
      skill: abilities[draw(2, abilities.length)],
      slot: { localDate, start, end: start + duration * minute },
      address: { point: { coordinates: [...locations[draw(3, locations.length)]] } }
    };
  });
  return { id: digest([seed, alternateDurations, probes]), probes };
}

export function visitBlock({ slot, address, serviceEndPoint }) {
  return {
    kind: 'VISIT', startAt: slot.start, endAt: slot.end, point: address.point,
    ...(serviceEndPoint ? { endPoint: { coordinates: serviceEndPoint } } : {})
  };
}

function checkedMatrix(matrix, factor = 1) {
  return (a, b) => {
    const eta = matrix(a, b);
    requireData(Number.isFinite(eta) && eta >= 0, 'ROUTE_UNAVAILABLE');
    return eta * factor;
  };
}

function checkItems(items, day) {
  for (const item of items) {
    requireData(['VISIT', 'BREAK'].includes(item.kind) && point(item.point) &&
      (item.endPoint === undefined || point(item.endPoint)) &&
      Number.isFinite(item.start) && Number.isFinite(item.end) && item.end > item.start &&
      localDay(item.start) === day && localDay(item.end - 1) === day);
  }
}

export async function stressDay({
  profile, blocks, localDate, matrix, etaFactor = 1.3, extraMinutes = 8
}) {
  if (!blocks.length) return true;
  const items = scheduledItems(blocks);
  checkItems(items, localDate);
  const slot = { ...items[0], localDate };
  const bounds = precheckInsertion({ profile, blocks: [], slot });
  if (!bounds.eligible) return false;
  const result = await timeline(items.map(item => item.kind === 'VISIT'
    ? { ...item, end: item.end + extraMinutes * minute } : item),
  bounds.origin, bounds.finish, checkedMatrix(matrix, etaFactor));
  return !result.reason;
}

async function countFeasible(probes, profile, blocks, matrix, checkBudget) {
  let count = 0;
  for (const probe of probes) {
    checkBudget();
    const result = await planInsertion({ ...probe, profile, blocks, matrix });
    requireData(result.reason !== 'SCHEDULE_DATA_INVALID');
    if (result.eligible) count++;
  }
  return count;
}

// Offline adapter. matrix must be a frozen local lookup, never a routing provider.
// matrixVersion identifies the full matrix contents. Cache only complete Vbefore counts.
export async function evaluateSchedule(input) {
  const started = performance.now();
  const elapsed = () => performance.now() - started;
  const metrics = { missing: 0, skillRejected: 0, sampleCount: 0 };
  try {
    const {
      profile, blocks, slot, sitterId, skills, asOf, matrixVersion, probeSet, cache,
      deadline = Infinity
    } = input;
    const checkBudget = () => requireData(performance.now() < deadline, 'BUDGET_EXCEEDED');
    checkBudget();
    requireData(Array.isArray(blocks) && Array.isArray(profile?.starts) &&
      Array.isArray(profile.windows) && label(sitterId) && Array.isArray(skills) &&
      skills.every(label) && asOf !== null && Number.isFinite(new Date(asOf).getTime()));
    requireData(label(matrixVersion) && typeof input.matrix === 'function', 'ROUTE_UNAVAILABLE');
    const localDate = slot?.localDate;
    checkSlot(input, localDate);
    checkItems(scheduledItems(blocks), localDate);
    const origin = profile.starts.find(s => s.localDate === localDate);
    requireData(point(origin?.point?.coordinates ?? origin?.point), 'DAY_ORIGIN_MISSING');
    const matrix = checkedMatrix(input.matrix);
    const plan = await planInsertion({ ...input, matrix });
    requireData(plan.eligible, plan.reason);
    requireData(label(probeSet?.id) && Array.isArray(probeSet.probes) &&
      [8, 32, 128].includes(probeSet.probes.length), 'PROBE_DATA_INVALID');
    metrics.probeId = probeSet.id;
    metrics.sampleCount = probeSet.probes.length;
    const supported = [];
    for (const probe of probeSet.probes) {
      requireData(label(probe?.skill), 'PROBE_DATA_INVALID');
      checkSlot(probe, localDate);
      if (skills.includes(probe.skill)) supported.push(probe);
      else metrics.skillRejected++;
    }
    const proposed = [...blocks, visitBlock(input)];
    const scenarios = [];
    for (const [etaFactor, extraMinutes] of [[1.4, 0], [1, 10], [1.4, 10]]) {
      checkBudget();
      scenarios.push(Number(await stressDay({
        profile, blocks: proposed, localDate, matrix, etaFactor, extraMinutes
      })));
    }
    const key = digest([sitterId, [...skills].sort(), profile, blocks, asOf, matrixVersion, probeSet]);
    const cached = cache?.get(key);
    const before = cached ?? await countFeasible(supported, profile, blocks, matrix, checkBudget);
    const after = await countFeasible(supported, profile, proposed, matrix, checkBudget);
    checkBudget();
    if (cache && cached === undefined) {
      if (cache.size >= 512) cache.delete(cache.keys().next().value);
      cache.set(key, before);
    }
    return {
      available: true, plan, ...metrics, before, after, scenarios,
      robustness: scenarios.reduce((sum, value) => sum + value, 0) / 3,
      capacityRetention: Math.exp(-5 * Math.max(0, before - after) / metrics.sampleCount),
      elapsedMs: elapsed()
    };
  } catch (error) {
    const reasonCode = error?.reasonCode ?? 'SCHEDULE_DATA_INVALID';
    return { available: false, ...metrics, missing: Number(reasonCode !== 'BUDGET_EXCEEDED'),
      reasonCode, elapsedMs: elapsed() };
  }
}
