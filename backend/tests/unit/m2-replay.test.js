import { expect, test } from '@jest/globals';
import mongoose from 'mongoose';
import { createDay } from '../../scripts/m2/fixture.js';
import { createAiRepository } from '../../src/services/sitter-matching/matching.repository.js';
import { captureSnapshot, replay } from '../../src/services/sitter-matching/m2-replay.js';
import { scoreVariant, SURVEY_VERSION, validateM2Weights } from '../../src/services/sitter-matching/m2-scoring.js';
import { weights } from '../../src/validators/pet-care.validator.js';

const day = createDay();
const input = { ...day.candidates[0], extraTravelMinutes: 0, busyMinutes: 480,
  robustness: 1, capacityRetention: 0 };
const score = scoreVariant('Survey32', input);
const policy = Object.fromEntries(score.breakdown.map(line => [line.key, line.weight]));

test('63 synthetic complete ballots reproduce the seven numerators independently of secondary totals', () => {
  const allocation = [[41,17,5],[41,22,0],[52,11,0],[59,4,0],[29,12,22],[35,0,28],[18,41,4]];
  const counts = Array(7).fill(0);
  'FTR TQW QRH RWC WHF HCT CFQ'.split(' ').forEach((row, i) => {
    expect(allocation[i].reduce((a,b) => a+b)).toBe(63);
    [...row].forEach((c,j) => { counts['FTQRWHC'.indexOf(c)] += allocation[i][j]; });
  });
  expect(counts).toEqual(score.breakdown.map(line => line.numerator));
  expect(score.breakdown.every(line => line.denominator === 441)).toBe(true);
  expect([141,118,106,94,48,58,27].reduce((a,b) => a+b)).toBe(592);
  const numerator = values => values.reduce((sum, n, i) => sum + n * (4-i), 0);
  expect(numerator([22,26,16,13,8])).toBe(211);
  expect(numerator([19,23,22,14,8])).toBe(203);
});

test('v1 and v2 policies cannot cross versions', () => {
  expect(() => weights(policy)).toThrow();
  expect(() => validateM2Weights(SURVEY_VERSION, day.weights)).toThrow();
  expect(() => validateM2Weights('v1', policy)).toThrow();
  for (const fit of [NaN, Infinity, -1, 101, 0])
    expect(() => validateM2Weights(SURVEY_VERSION, { ...policy, fit })).toThrow();
  expect(() => scoreVariant('Lab', { ...input, robustness: NaN })).toThrow();
  expect(() => scoreVariant('Survey32', { ...input, capacityRetention: undefined })).toThrow();
});

test('cold start, multiple pets, isolated controls and fractional display', () => {
  expect(score.features).toMatchObject({ quality: 0.875, workload: 0, travel: 1, fit: 0 });
  const data = { ...input, historyCounts: [10, 2], stats: { ...input.stats, similarVisits: 15 } };
  const survey = scoreVariant('Survey32', data);
  expect(survey.features.fit).toBeCloseTo((211 * 0.75 + 129 * 0.4) / 340, 12);
  expect(survey.features.reliability).toBeCloseTo((203 * 0.95 + 141 * 0.9) / 344, 12);
  expect(scoreVariant('E15', data).features).toEqual({ ...survey.features, fit: (211 + 129 * 0.4) / 340 });
  expect(scoreVariant('MainOnly', data).features).toEqual(scoreVariant('Lab', data).features);
  for (const [name, denominator] of [['NoH',394], ['NoC',423]]) {
    const control = scoreVariant(name, data);
    expect(control.features).toEqual(survey.features);
    expect(control.breakdown[0].denominator).toBe(denominator);
    expect(control.breakdown.reduce((a,b) => a + b.displayPoints, 0)).toBeCloseTo(control.score, 12);
  }
});

async function fixture() {
  const { requests, matrix, points, ...rest } = createDay();
  delete rest.responses;
  return captureSnapshot({ ranking: async () => ({ policy: { weights: day.weights, version: 17 } }) },
    { ...rest, points, request: requests[0], minutes: points.map(a => points.map(b => matrix(a,b))) });
}

test('immutable offline snapshot replays without provider, legacy conversion, writes or baseline drift', async () => {
  const snapshot = await fixture();
  const original = JSON.stringify(snapshot);
  const off = await replay(snapshot);
  expect(Object.keys(off.rankings)).toEqual(['PWC']);
  const on = await replay(snapshot, { enabled: true });
  expect(on.rankings.PWC).toEqual(off.rankings.PWC);
  expect(on.rankings.Survey32.length).toBeGreaterThan(1);
  expect((await replay(JSON.parse(original), { enabled: true })).rankings).toEqual(on.rankings);
  expect(JSON.stringify(snapshot)).toBe(original);
  expect(JSON.stringify(on)).not.toContain('"sitterId"');
  await expect(replay({ ...snapshot, schema: 'v1' })).rejects.toThrow();
  for (const [change, budgetMs, reasonCode] of [[{},0,'BUDGET_EXCEEDED'], [{skills:[]},10000,'PROBE_DATA_INVALID']]) {
    const result = await replay({ ...snapshot, ...change }, { enabled: true, budgetMs });
    expect(result.rankings).toEqual(off.rankings);
    expect(result.reasonCode).toBe(reasonCode);
  }
});

test('recommendation and dispatch preserve distinct tie orders', async () => {
  const snapshot = await fixture();
  snapshot.candidates = ['z','a'].map(sitterId => ({ ...snapshot.candidates[0], sitterId }));
  expect((await replay(snapshot)).rankings.PWC[0].ref).toBe(2);
  expect((await replay(snapshot)).rankings.PWC.map(row => row.rank)).toEqual([1,2]);
  const dispatch = await replay(snapshot, { operational: true, enabled: true });
  for (const rows of Object.values(dispatch.rankings)) {
    expect(rows[0].ref).toBe(1);
    expect(rows.map(row => row.rank)).toEqual([1,1]);
  }
});

test('existing operational visits skip new booking notice and keep the complexity cap', async () => {
  const snapshot = await fixture();
  snapshot.asOf = snapshot.request.slot.start - 60000;
  snapshot.candidates[0].blocks = Array(21).fill(snapshot.candidates[0].blocks[0]);
  await expect(replay(snapshot)).rejects.toThrow();
  const dispatch = await replay(snapshot, { operational: true });
  expect(dispatch.rejected).toContainEqual({ ref: 1, reasonCode: 'SCHEDULE_COMPLEXITY_LIMIT' });
  expect(dispatch.rankings.PWC.length).toBeGreaterThan(0);
});

test('incomplete route or stats cannot publish a partial shadow ranking', async () => {
  for (const reasonCode of ['ROUTE_UNAVAILABLE', 'INVALID_CANDIDATE_DATA']) {
    const snapshot = await fixture();
    if (reasonCode === 'ROUTE_UNAVAILABLE') snapshot.minutes[0].fill(null);
    else snapshot.candidates[0].stats.completed = NaN;
    const off = await replay(snapshot);
    const on = await replay(snapshot, { enabled: true });
    expect(on.reasonCode).toBe(reasonCode);
    expect(on.rankings).toEqual(off.rankings);
  }
});

test('repository picks least experience, preserving pet order when species tie', async () => {
  const connection = mongoose.createConnection();
  const repository = createAiRepository(connection);
  const bySpecies = ['dog','cat'].map((species, i) => ({
    ...input.stats, _id: { userId: 's', species }, completed: i, similarVisits: 2
  }));
  const read = async (...species) => (await repository.statistics({ userId: 's' },
    { pets: species.map(species => ({ species })) }, { bySpecies, history: [] })).stats.completed;
  expect(await read('dog','cat')).toBe(0);
  expect(await read('cat','dog')).toBe(1);
  bySpecies[0].similarVisits++;
  expect(await read('dog','cat')).toBe(1);
  await connection.close();
});
