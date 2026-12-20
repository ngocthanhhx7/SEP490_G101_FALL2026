import { expect, jest, test } from '@jest/globals';
import { createOperationalRanker } from '../../src/services/sitter-matching/operational-ranker.service.js';
import { createAiService } from '../../src/services/sitter-matching/recommendation.service.js';
import { edgeKey } from '../../src/services/sitter-matching/routing.service.js';
import { newSurveyPolicy, M2_KEYS } from '../../src/services/sitter-matching/m2-policy.js';
import { createRankingSession } from '../../src/services/sitter-matching/m2-runtime.js';

const clock = () => Date.parse('2026-11-05T00:00:00Z');
const serviceId = '1'.repeat(24), petId = '2'.repeat(24), addressId = '3'.repeat(24);
const origin = { type: 'Point', coordinates: [105.81, 21.02] };
const point = { type: 'Point', coordinates: [105.82, 21.03] };
const visit = {
  serviceId, areaCode: 'AREA', location: 'HOME', point,
  pets: [{ id: petId, species: 'DOG', traits: [], weightKg: 5, careNeedsConfirmed: true }],
  startAt: '2026-11-10T02:00:00.000Z', endAt: '2026-11-10T03:00:00.000Z'
};
const slot = { localDate: '2026-11-10', start: Date.parse(visit.startAt), end: Date.parse(visit.endAt) };
const context = { address: { areaCode: visit.areaCode, point }, service: { _id: serviceId }, pets: visit.pets };
const profile = {
  serviceIds: [serviceId], species: ['DOG'], maxPets: 2, allowedTraits: [], maxWeightKg: 10,
  windows: [{ weekday: 2, startMinute: 480, endMinute: 1080 }],
  starts: [{ localDate: slot.localDate, point: origin, availableFrom: new Date(slot.start - 3600000),
    availableUntil: new Date(slot.end + 8 * 3600000) }]
};
const statistics = {
  stats: { similarVisits: 20, ratingSum: 100, ratingCount: 20, completed: 25, faults: 0, onTime: 25, late: 0 },
  historyCounts: [5], asOf: new Date(clock()).toISOString()
};
function fixture() {
  const profiles = ['b','a'].map(userId => ({ ...profile, userId }));
  const policy = newSurveyPolicy(2, new Date(clock()));
  const repository = {
    ranking: async () => ({ policy }),
    candidates: async () => ({ profiles, blocks: [], users: [], excludedEligibility: 0 }),
    statistics: async () => statistics,
    context: async () => context,
    hasCompletedCare: async () => false,
    models: { DecisionSnapshot: { create: jest.fn(async ([row]) => [{ ...row, _id: 'match' }]) } }
  };
  const routingProvider = { cacheTtlMs: 0, matrix: jest.fn(async points => ({
    map: new Map(points.flatMap(a => points.map(b => [edgeKey(a, b), a === b ? 0 : 10])))
  })) };
  return { repository, routingProvider, profiles, policy, clock };
}

test('operational M2 shares one route lookup with 32 probes and preserves raw ties and missing origin', async () => {
  const f = fixture();
  f.profiles.push({ ...profile, userId: 'c', starts: [] });
  const rank = createOperationalRanker(f);
  const out = await rank({ visit, sitterIds: ['c','b','a'] });
  expect(out.sitterIds).toEqual(['b','a','c']);
  expect(f.routingProvider.matrix).toHaveBeenCalledTimes(1);
  const { a, b, c } = out.evaluationsBySitterId;
  expect(a.rank).toBe(1);
  expect(a).toEqual(b);
  expect(c.unavailableReason).toBe('DAY_ORIGIN_MISSING');
  expect(a.breakdown.map(line => line.key)).toEqual(M2_KEYS);
  expect(a.breakdown[5].normalized).toBe(1);
  expect(a.breakdown[6].normalized).toBeLessThan(1);
  expect(a.breakdown.reduce((sum, line) => sum + line.points, 0)).toBeCloseTo(a.score, 12);
  expect(out.featureSnapshot.version).toBe('PWC_MATCH_FEATURES_V2');
  expect(Object.keys(out.featureSnapshot.featuresAsOf)).toEqual(M2_KEYS);
  expect(JSON.stringify(out)).not.toContain('105.81');
  const replay = await rank({ visit, sitterIds: ['a','b'] });
  expect(replay.evaluationsBySitterId.b).toEqual(b);
});

test('recommendations persist a seven-factor decision and apply the separate customer tie rule', async () => {
  const f = fixture();
  const result = await createAiService(f).recommend('owner', {
    serviceId, petIds: [petId], addressId, startAt: visit.startAt, endAt: visit.endAt
  });
  expect(result.featureVersion).toBe('PWC_MATCH_FEATURES_V2');
  expect(result.candidates.map(c => c.sitterId)).toEqual(['a','b']);
  expect(result.candidates[0].breakdown.map(row => row.key)).toEqual(M2_KEYS);
  expect(result.candidates[0].breakdown.every(row => row.explanation)).toBe(true);
  expect(result.candidates[0]).not.toHaveProperty('rawScore');
  expect(f.repository.models.DecisionSnapshot.create.mock.calls[0][0][0]).toMatchObject({
    ownerId: 'owner', kind: 'MATCH', snapshot: { result: { featureVersion: 'PWC_MATCH_FEATURES_V2' } }
  });
});

test('M2 abort and budget expiry terminate work without fallback points', async () => {
  for (const cancel of [true, false]) {
    const controller = new globalThis.AbortController();
    const session = createRankingSession({ policy: fixture().policy, context, slot,
      signal: controller.signal, budgetMs: cancel ? 2000 : 0 });
    const pending = session.score({ profile, blocks: [], matrix: () => 0, statistics, plan: {} });
    if (cancel) controller.abort();
    await expect(pending).rejects.toMatchObject({ code: 'M2_TIMEOUT' });
    await session.close();
  }
});

test('wrong species and incomplete input never silently earn v1 points', async () => {
  const f = fixture();
  f.profiles[0].species = ['CAT'];
  f.repository.statistics = async () => ({ ...statistics, asOf: null });
  const out = await createOperationalRanker(f)({ visit, sitterIds: ['b','a'] });
  expect(out.scoresBySitterId).toEqual({});
  expect(out.evaluationsBySitterId.b.unavailableReason).toBe('M2_UNAVAILABLE');
  expect(out.evaluationsBySitterId.a.unavailableReason).toBe('M2_UNAVAILABLE');
});

test('an exhausted worker budget is an incomplete search, not a shortage of sitters', async () => {
  const f = fixture();
  const sessions = [1, 2].map(() => createRankingSession({ policy: f.policy, context, slot }));
  const pending = sessions.map(session => session.score({ profile, blocks: [], matrix: () => 0,
    statistics, plan: { extraTravelMinutes: 15, busyMinutes: 75 } }));
  try {
    const result = await createAiService(f).recommend('owner', {
      serviceId, petIds: [petId], addressId, startAt: visit.startAt, endAt: visit.endAt
    });
    expect(result).toMatchObject({ status: 'SEARCH_INCOMPLETE', candidates: [], exclusions: { M2_BUSY: 2 } });
  } finally {
    await Promise.allSettled(pending);
    await Promise.all(sessions.map(session => session.close()));
  }
});
