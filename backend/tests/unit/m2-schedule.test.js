import { test, expect } from '@jest/globals';
import { createProbeSet, evaluateSchedule, stressDay, visitBlock } from '../../src/services/sitter-matching/m2-schedule.js';
import { planInsertion } from '../../src/services/sitter-matching/scheduling.service.js';

const localDate = '2030-01-01';
const at = m => Date.parse('2030-01-01T00:00:00+07:00') + m * 60000;
const origin = [0, 0], destination = [1, 0];
function request(start = 600, duration = 60, skill = 'dog') {
  return { slot: { start: at(start), end: at(start + duration), localDate },
    address: { point: { coordinates: destination } }, skill };
}
function input(until = 1080) {
  return {
    ...request(), profile: {
      starts: [{ localDate, point: origin, availableFrom: at(480), availableUntil: at(until) }],
      windows: [{ weekday: 2, startMinute: 480, endMinute: 1080 }]
    },
    matrix: ([a], [b]) => a === b ? 0 : a > b ? 10 : 4,
    matrixVersion: 'a', sitterId: 's1', asOf: at(-1440), skills: ['dog'], blocks: [],
    probeSet: { id: 'sample', probes: Array.from({ length: 32 }, () => request(840)) }
  };
}

test.each([
  [694, null], [695, [0, 0, 0]], [699, [1, 0, 0]], [705, [1, 1, 0]],
  [708, [1, 1, 0]], [709, [1, 1, 1]], [710, [1, 1, 1]]
])('H keeps starts, asymmetric return, buffer and handover through minute %i', async (until, expected) => {
  const result = await evaluateSchedule(input(until));
  if (!expected) expect(result).toMatchObject({ available: false, reasonCode: 'TRAVEL_TIME_CONFLICT' });
  else {
    expect(result.scenarios).toEqual(expected);
    expect(result.robustness).toBe(expected.filter(Boolean).length / 3);
    expect(result.plan).toEqual(await planInsertion(input(until)));
  }
});

test('scale fractional raw ETA before ceil, retain service endpoint and stress each existing visit', async () => {
  const value = input(697);
  value.serviceEndPoint = [2, 0];
  value.matrix = ([a], [b]) => a === b ? 0 : a === 2 ? 8.1 : 20;
  expect((await evaluateSchedule(value)).scenarios).toEqual([1, 0, 0]);
  const day = input();
  day.blocks = [visitBlock(request(520, 60)), visitBlock(request())];
  expect(await stressDay({ ...day, localDate })).toBe(false);
  expect(await stressDay({ ...day, localDate, extraMinutes: 0 })).toBe(true);
});

test('C independent trials include rejected skills in denominator', async () => {
  const value = input();
  expect((await evaluateSchedule(value)).capacityRetention).toBe(1);
  value.probeSet.probes.fill(request());
  expect((await evaluateSchedule(value)).capacityRetention).toBe(Math.exp(-5));
  value.probeSet.probes.fill(request(840), 4, 20).fill(request(840, 30, 'cat'), 20);
  expect(await evaluateSchedule(value)).toMatchObject({
    available: true, before: 20, after: 16, skillRejected: 12, sampleCount: 32,
    capacityRetention: Math.exp(-5 * 4 / 32)
  });
});

test('Vbefore cache isolates all dimensions and never reuses Vafter for another request', async () => {
  const value = input(), cache = new Map();
  const snapshot = JSON.stringify(value);
  const run = changes => evaluateSchedule({ ...value, cache, ...changes });
  expect((await run()).after).toBe(32);
  expect((await run(request(840))).after).toBe(0);
  expect(cache.size).toBe(1);
  const rest = { kind: 'BREAK', point: origin, startAt: at(934), endAt: at(964) };
  expect((await run({ blocks: [rest] })).before).toBe(0);
  expect((await run({ blocks: [{ ...rest, startAt: at(935) }] })).before).toBe(32);
  expect((await run({ skills: ['cat'] })).before).toBe(0);
  await run({ sitterId: 's2' });
  await run({ asOf: at(0) });
  await run({ matrixVersion: 'b' });
  await run({ probeSet: { ...value.probeSet, id: 'sample2' } });
  expect(cache.size).toBe(8);
  expect(JSON.stringify(value)).toBe(snapshot);
});

test('missing probe route does not count as infeasible or poison cache', async () => {
  const value = input(), cache = new Map();
  value.probeSet.probes[5].address.point.coordinates = [3, 0];
  for (const eta of [null, NaN, -1]) {
    const matrix = (a, b) => b[0] === 3 ? eta : value.matrix(a, b);
    expect(await evaluateSchedule({ ...value, matrix, cache })).toMatchObject({
      available: false, missing: 1, reasonCode: 'ROUTE_UNAVAILABLE'
    });
  }
  expect(cache.size).toBe(0);
});

test('incomplete schedule, probes, midnight crossing or exhausted budget cannot yield a score', async () => {
  for (const change of [{ blocks: undefined }, { probeSet: null }, request(1439, 2),
    { deadline: -1 }, { matrix: undefined }, { skills: undefined }]) {
    expect(await evaluateSchedule({ ...input(), ...change })).toMatchObject({ available: false });
  }
});

test('probe set independent of traversal order, reproducible prefixes and independent second version', () => {
  const values = { region: 'r', localDate, demandVersion: 'd', skills: ['dog', 'cat'],
    points: [origin, destination] };
  const base = createProbeSet(values);
  expect(createProbeSet({ ...values, skills: ['cat', 'dog'], points: [destination, origin] })).toEqual(base);
  expect(createProbeSet({ ...values, count: 8 }).probes).toEqual(base.probes.slice(0, 8));
  expect(createProbeSet({ ...values, count: 128 }).probes.slice(0, 32)).toEqual(base.probes);
  expect(createProbeSet({ ...values, version: 'alt' }).probes).not.toEqual(base.probes);
  const alternate = createProbeSet({ ...values, alternateDurations: true });
  expect(alternate.probes.some(({ slot }) => slot.end - slot.start === 45 * 60000)).toBe(true);
  expect(() => createProbeSet({ ...values, skills: [] })).toThrow('PROBE_DATA_INVALID');
});

test.each([-1, 0, 1])('v1 and stress use the same hard limits at offset %i minute', async delta => {
  const block = (start, duration, kind = 'VISIT') =>
    ({ kind, point: origin, startAt: at(start), endAt: at(start + duration) });
  const fits = blocks => stressDay({ ...input(), localDate, blocks, etaFactor: 1, extraMinutes: 0 });
  expect(await fits([block(500, 225 + delta)])).toBe(delta <= 0); // continuous includes handover
  expect(await fits([block(500, 180), block(700, 30 + delta, 'BREAK'), block(740, 180)]))
    .toBe(delta >= 0);
  expect(await fits([block(500, 180), block(700, 30, 'BREAK'), block(740, 180 + delta)]))
    .toBe(delta <= 0);
  expect(await fits([block(500, 180), block(700, 90 + delta, 'BREAK'), block(800, 180)]))
    .toBe(delta <= 0); // busy = 360 service + 30 handover + 90 break
  const value = { ...input(), matrix: () => 45 + delta };
  expect((await planInsertion(value)).eligible).toBe(delta <= 0);
  expect(await stressDay({ ...value, localDate, blocks: [visitBlock(value)], etaFactor: 1, extraMinutes: 0 }))
    .toBe(delta <= 0);
});
