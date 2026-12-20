import { Worker, workerData, parentPort } from 'node:worker_threads';
import { createProbeSet, evaluateSchedule } from './m2-schedule.js';
import { requiredPoints } from './scheduling.service.js';
import { scoreVariant, SURVEY_VERSION } from './m2-scoring.js';
import { FEATURE_REASONS, scoreSitter } from './scoring.service.js';
import { M2_FEATURE_VERSION, M2_KEYS, assertPolicy } from './m2-policy.js';

export const M2_ERRORS = ['M2_BUSY', 'M2_TIMEOUT', 'M2_UNAVAILABLE'];
const reasons = {
  ...FEATURE_REASONS,
  fit: 'Kinh nghiệm cùng dịch vụ và loài (211/340), mức quen thuộc thấp nhất với từng thú cưng (129/340).',
  reliability: 'Tỷ lệ hoàn thành (203/344) và đúng giờ (141/344) trong 90 ngày, có làm mượt.',
  workload: 'Thời gian bận sau khi thêm ca, gồm phục vụ, nghỉ, đường đi, đệm và bàn giao trên 480 phút.',
  robustness: 'Tỷ lệ giữ được lịch trong ba tình huống tăng thời gian di chuyển, kéo dài ca hoặc cả hai.',
  capacityRetention: 'Khả năng giữ chỗ cho ca khác, ước tính từ 32 tình huống giả lập cùng điểm và kỹ năng.'
};
const error = code => Object.assign(new Error(code), { code });
let running = 0;

// One isolated worker per active decision. It has no provider, DB connection or credentials.
if (workerData?.task === SURVEY_VERSION && parentPort) {
  const probeSet = createProbeSet(workerData.probes);
  parentPort.on('message', async ({ id, input, minutes }) => {
    const matrix = (a, b) => minutes[a[0]]?.[b[0]];
    const result = await evaluateSchedule({ ...input, matrix, probeSet });
    const { available, robustness, capacityRetention, reasonCode } = result;
    parentPort.postMessage({ id, available, robustness, capacityRetention, reasonCode });
  });
}

// Encode points as local matrix indices. The request is always index zero, including
// across different sitters. Only already loaded edges are copied, never fetched here.
function prepare({ profile, blocks, slot, address, serviceEndPoint, matrix, statistics }, id) {
  const points = [...requiredPoints(profile, blocks, address, slot.localDate),
    ...(serviceEndPoint ? [serviceEndPoint] : [])];
  const locations = [...new Map(points.map(p => [JSON.stringify(p), p])).values()];
  const index = new Map(locations.map((p, i) => [JSON.stringify(p), i]));
  const code = p => [index.get(JSON.stringify(p.coordinates ?? p)), 0];
  const origin = profile.starts.find(row => row.localDate === slot.localDate);
  return {
    id,
    minutes: locations.map(a => locations.map(b => matrix(a, b))),
    input: {
      sitterId: String(id), asOf: statistics.asOf, matrixVersion: String(id),
      slot, address: { point: { coordinates: [0, 0] } },
      serviceEndPoint: serviceEndPoint && code(serviceEndPoint),
      skills: ['current'],
      profile: {
        windows: profile.windows, dayOffDates: profile.dayOffDates,
        starts: [{ localDate: slot.localDate, point: code(origin.point),
          availableFrom: origin.availableFrom, availableUntil: origin.availableUntil }]
      },
      blocks: blocks.map(({ startAt, endAt, kind, point, endPoint }) => ({
        startAt, endAt, kind, point: code(point),
        ...(endPoint?.coordinates ? { endPoint: { coordinates: code(endPoint) } } : {})
      }))
    }
  };
}

export function createRankingSession({ policy, context, slot, signal, budgetMs = 2500 }) {
  assertPolicy(policy);
  if (policy.algorithm !== SURVEY_VERSION) {
    return {
      keys: Object.keys(FEATURE_REASONS), version: 'PWC_MATCH_FEATURES_V1',
      score: ({ statistics, plan }) => scoreSitter({ ...statistics, weights: policy.weights,
        extraTravelMinutes: plan.extraTravelMinutes, busyMinutes: plan.busyMinutes }),
      close() {}
    };
  }
  const pending = new Map();
  let worker, timer, stopped, termination, sequence = 0;
  const abort = () => close('M2_TIMEOUT');
  function close(reason = 'M2_UNAVAILABLE') {
    if (stopped) return termination;
    stopped = reason;
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    for (const row of pending.values()) row.reject(error(reason));
    pending.clear();
    if (worker) termination = worker.terminate();
    return termination;
  }
  function start() {
    if (running >= 2) {
      close('M2_BUSY');
      throw error(stopped);
    }
    worker = new Worker(new URL(import.meta.url), {
      execArgv: [], env: {}, resourceLimits: { maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 8 },
      workerData: { task: SURVEY_VERSION, probes: {
        localDate: slot.localDate, region: context.address.areaCode,
        points: [[0, 0]], skills: ['current'], demandVersion: 'same-location-1'
      } }
    });
    running++;
    timer = setTimeout(abort, budgetMs);
    signal?.addEventListener('abort', abort, { once: true });
    worker.once('error', () => close());
    worker.once('exit', () => { running--; close(); });
    worker.on('message', result => {
      const row = pending.get(result.id);
      if (!row) return;
      pending.delete(result.id);
      if (result.available) row.resolve(result);
      else row.reject(error(result.reasonCode === 'ROUTE_UNAVAILABLE' ? 'ROUTING_UNAVAILABLE' : 'M2_UNAVAILABLE'));
    });
  }
  async function score(row) {
    signal?.throwIfAborted();
    if (stopped) throw error(stopped);
    const { profile, statistics, plan } = row;
    if (!statistics?.stats || !Array.isArray(statistics.historyCounts) ||
        statistics.historyCounts.length !== context.pets.length) throw error('M2_UNAVAILABLE');
    if (!profile.serviceIds?.some(id => String(id) === String(context.service._id)) ||
        !context.pets.every(pet => profile.species?.includes(pet.species)))
      throw error('M2_UNAVAILABLE');
    if (pending.size >= 4) throw error('M2_BUSY');
    const id = ++sequence;
    let result;
    try {
      if (!worker) start();
      const data = prepare({ ...row, address: context.address, slot }, id);
      result = await new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        worker.postMessage(data);
      });
    } catch (err) {
      pending.delete(id);
      if (M2_ERRORS.includes(err.code) || err.code === 'ROUTING_UNAVAILABLE') throw err;
      close();
      throw error('M2_UNAVAILABLE');
    }
    const { rawScore, score, features, breakdown, rating } = scoreVariant('Survey32', {
      ...statistics, robustness: result.robustness, capacityRetention: result.capacityRetention,
      extraTravelMinutes: plan.extraTravelMinutes, busyMinutes: plan.busyMinutes
    });
    const { ratingCount, completed } = statistics.stats;
    return { rawScore, score, features, rating, ratingCount,
      confidence: completed >= 20 && ratingCount >= 10 ? 'ESTABLISHED' : 'LIMITED_HISTORY',
      breakdown: breakdown.map(({ key, normalized, weight, displayPoints }) => ({
        key, normalized, weight, points: displayPoints, explanation: reasons[key]
      }))
    };
  }
  return { keys: M2_KEYS, version: M2_FEATURE_VERSION, score, close };
}
