import { describe, expect, jest, test } from '@jest/globals';
import { Types } from 'mongoose';
import { createOperationalRanker } from '../../src/services/sitter-matching/operational-ranker.service.js';
import { edgeKey } from '../../src/services/sitter-matching/routing.service.js';

const NOW_ISO = '2026-11-10T01:00:00.000Z';
const clock = () => Date.parse(NOW_ISO);
const serviceId = String(new Types.ObjectId());
const petId = String(new Types.ObjectId());
const visitPoint = { type: 'Point', coordinates: [105.82, 21.03] };
const originPoint = { type: 'Point', coordinates: [105.81, 21.02] };

const makeVisit = (overrides = {}) => ({
  id: String(new Types.ObjectId()),
  serviceId,
  areaCode: 'DISTRICT_CAU_GIAY',
  location: 'HOME',
  startAt: new Date('2026-11-10T02:00:00.000Z'), // 09:00 VN
  endAt: new Date('2026-11-10T03:00:00.000Z'), // 10:00 VN
  point: visitPoint,
  pets: [{ id: petId, species: 'DOG', weightKg: 8, traits: [] }],
  ...overrides
});

const defaultWindows = [{ weekday: 2, startMinute: 480, endMinute: 1080 }]; // Tuesday 08:00-18:00 VN
const makeProfile = (userId, overrides = {}) => ({
  userId: new Types.ObjectId(userId),
  windows: defaultWindows,
  dayOffDates: [],
  starts: [{
    localDate: '2026-11-10',
    point: originPoint,
    availableFrom: new Date('2026-11-10T01:00:00.000Z'),
    availableUntil: new Date('2026-11-10T11:00:00.000Z')
  }],
  ...overrides
});

function createRepoFixture({ policy, profiles, statsByUserId, blocks = [] }) {
  return {
    models: {
      RoutingMatrixCache: { find: jest.fn(), bulkWrite: jest.fn() }
    },
    ranking: jest.fn(async () => ({ policy })),
    candidates: jest.fn(async () => ({
      profiles,
      blocks,
      truncated: false,
      statisticsSnapshot: { asOf: NOW_ISO }
    })),
    statistics: jest.fn(async profile => ({
      stats: statsByUserId[String(profile.userId)],
      historyCounts: [profile.petHistoryCount ?? 0],
      asOf: NOW_ISO,
      source: 'VERIFIED_VISIT_OUTCOMES',
      windows: { experienceDays: 180, reliabilityDays: 90 }
    }))
  };
}

function makeRoutingProvider(minutes = 10) {
  return {
    cacheTtlMs: 0,
    validatePoints: jest.fn(),
    matrix: jest.fn(async points => ({
      map: new Map(points.flatMap(a => points.map(b => [edgeKey(a, b), a === b ? 0 : minutes]))),
      recordedAt: new Date(NOW_ISO),
      source: 'SYNTHETIC_ROAD'
    }))
  };
}

describe('OperationalRanker explainability and integrity', () => {
  test('computes verifiable 5-factor breakdown matching independent manual math and hides sensitive PII', async () => {
    const s1 = String(new Types.ObjectId());
    const policy = { version: 1, weights: { fit: 30, travel: 25, quality: 20, reliability: 15, workload: 10 } };
    const stats = { similarVisits: 10, ratingSum: 96, ratingCount: 20, completed: 25, faults: 1, onTime: 22, late: 2 };
    const profile = makeProfile(s1, { petHistoryCount: 2 });
    const repo = createRepoFixture({ policy, profiles: [profile], statsByUserId: { [s1]: stats } });
    const ranker = createOperationalRanker({ repository: repo, routingProvider: makeRoutingProvider(10), clock });

    const out = await ranker({ visit: makeVisit(), sitterIds: [s1] });
    const eval1 = out.evaluationsBySitterId[s1];

    const [context] = repo.candidates.mock.calls[0];
    expect(context.pets[0]._id).toBeInstanceOf(Types.ObjectId);
    expect(String(context.pets[0]._id)).toBe(petId);
    expect(out.policyVersion).toBe(1);
    expect(out.modelVersion).toBeNull();
    expect(out.evaluatedAt).toBe(NOW_ISO);
    expect(eval1.status).toBe('SCORED');
    expect(eval1.rank).toBe(1);
    expect(eval1.confidence).toBe('ESTABLISHED');
    expect(eval1.publicRating).toBe(4.8);
    expect(eval1.ratingCount).toBe(20);
    expect(eval1.modelVersion).toBeNull();

    // Independent manual math check against documented rules:
    // Leg 1 (START -> VISIT): ceil(10) + max(10, ceil(0.2*10)) = 20m
    // Leg 2 (VISIT -> END): 20m + handover 15m (previous kind === 'VISIT') = 35m
    // => extraTravelMinutes = 55m, busyMinutes = 60m + 55m = 115m
    const expE = Math.min(1, 10 / 20);
    const expH = Math.min(1, 2 / 5);
    const expFit = (20 * expE + 10 * expH) / 30;
    const expTravel = Math.max(0, 1 - 55 / 60);
    const expQuality = ((45 + 96) / (10 + 20) - 1) / 4;
    const expRel = 0.6 * ((19 + 25) / (20 + 25 + 1)) + 0.4 * ((9 + 22) / (10 + 22 + 2));
    const expWork = Math.max(0, 1 - 115 / 480);
    const expectedRaw = expFit * 30 + expTravel * 25 + expQuality * 20 + expRel * 15 + expWork * 10;

    const sumFromBreakdown = eval1.breakdown.reduce((acc, row) => acc + row.normalized * row.weight, 0);
    expect(Math.abs(sumFromBreakdown - expectedRaw)).toBeLessThan(1e-6);
    expect(Math.abs(eval1.rawScore - expectedRaw)).toBeLessThan(1e-6);
    expect(eval1.score).toBe(Math.round(expectedRaw * 10) / 10);
    // Shown factor points (one decimal) add up exactly to the shown total.
    const shownTenths = eval1.breakdown.map(row => row.points * 10);
    shownTenths.forEach(value => expect(Math.abs(value - Math.round(value))).toBeLessThan(1e-9));
    expect(shownTenths.reduce((acc, value) => acc + Math.round(value), 0)).toBe(Math.round(eval1.score * 10));
    eval1.breakdown.forEach(row => expect(Math.abs(row.points - row.normalized * row.weight)).toBeLessThan(0.1 + 1e-9));

    // No coordinates or PII leaked in DTO
    const serialized = JSON.stringify(eval1);
    expect(serialized).not.toContain('105.81');
    expect(serialized).not.toContain('105.82');
  });

  test('marks DAY_ORIGIN_MISSING and OUTSIDE_WORKING_HOURS sitters as UNAVAILABLE with null score without calling routing', async () => {
    const sNoOrigin = String(new Types.ObjectId());
    const sOutside = String(new Types.ObjectId());
    const policy = { version: 1, weights: { fit: 30, travel: 25, quality: 20, reliability: 15, workload: 10 } };
    const zero = { similarVisits: 0, ratingSum: 0, ratingCount: 0, completed: 0, faults: 0, onTime: 0, late: 0 };
    const routingProvider = makeRoutingProvider(10);
    const repo = createRepoFixture({
      policy,
      profiles: [
        makeProfile(sNoOrigin, { starts: [] }),
        makeProfile(sOutside, { windows: [{ weekday: 2, startMinute: 780, endMinute: 1080 }] })
      ],
      statsByUserId: { [sNoOrigin]: zero, [sOutside]: zero }
    });
    const ranker = createOperationalRanker({ repository: repo, routingProvider, clock });

    const out = await ranker({ visit: makeVisit(), sitterIds: [sNoOrigin, sOutside] });
    expect(routingProvider.matrix).not.toHaveBeenCalled();
    expect(out.evaluationsBySitterId[sNoOrigin]).toMatchObject({
      status: 'UNAVAILABLE',
      score: null,
      rank: null,
      unavailableReason: 'DAY_ORIGIN_MISSING'
    });
    expect(out.evaluationsBySitterId[sOutside]).toMatchObject({
      status: 'UNAVAILABLE',
      score: null,
      rank: null,
      unavailableReason: 'OUTSIDE_WORKING_HOURS'
    });
  });

  test('marks unverified route (ROUTE_UNAVAILABLE) and provider error (ROUTING_UNAVAILABLE) without fabricating zero scores', async () => {
    const sNullRoute = String(new Types.ObjectId());
    const sErrRoute = String(new Types.ObjectId());
    const policy = { version: 1, weights: { fit: 30, travel: 25, quality: 20, reliability: 15, workload: 10 } };
    const zero = { similarVisits: 0, ratingSum: 0, ratingCount: 0, completed: 0, faults: 0, onTime: 0, late: 0 };

    const repo1 = createRepoFixture({ policy, profiles: [makeProfile(sNullRoute)], statsByUserId: { [sNullRoute]: zero } });
    const ranker1 = createOperationalRanker({ repository: repo1, routingProvider: makeRoutingProvider(null), clock });
    const out1 = await ranker1({ visit: makeVisit(), sitterIds: [sNullRoute] });
    expect(out1.evaluationsBySitterId[sNullRoute]).toMatchObject({
      status: 'UNAVAILABLE',
      score: null,
      rank: null,
      unavailableReason: 'ROUTE_UNAVAILABLE'
    });

    const repo2 = createRepoFixture({ policy, profiles: [makeProfile(sErrRoute)], statsByUserId: { [sErrRoute]: zero } });
    const failProvider = {
      cacheTtlMs: 0,
      validatePoints: jest.fn(),
      matrix: jest.fn(async () => { const e = new Error('OSRM down'); e.code = 'ROUTING_UNAVAILABLE'; throw e; })
    };
    const ranker2 = createOperationalRanker({ repository: repo2, routingProvider: failProvider, clock });
    const out2 = await ranker2({ visit: makeVisit(), sitterIds: [sErrRoute] });
    expect(out2.evaluationsBySitterId[sErrRoute]).toMatchObject({
      status: 'UNAVAILABLE',
      score: null,
      rank: null,
      unavailableReason: 'ROUTING_UNAVAILABLE'
    });
  });

  test('keeps cold-start publicRating as null and assigns competition rank with ties under custom policy v2', async () => {
    const sNew1 = String(new Types.ObjectId());
    const sNew2 = String(new Types.ObjectId());
    const sLow = String(new Types.ObjectId());
    const policy = { version: 2, weights: { fit: 40, travel: 15, quality: 20, reliability: 15, workload: 10 } };
    const zero = { similarVisits: 0, ratingSum: 0, ratingCount: 0, completed: 0, faults: 0, onTime: 0, late: 0 };
    const lowStats = { similarVisits: 0, ratingSum: 2, ratingCount: 2, completed: 1, faults: 3, onTime: 0, late: 2 };
    const repo = createRepoFixture({
      policy,
      profiles: [makeProfile(sNew1), makeProfile(sNew2), makeProfile(sLow)],
      statsByUserId: { [sNew1]: zero, [sNew2]: zero, [sLow]: lowStats }
    });
    const ranker = createOperationalRanker({ repository: repo, routingProvider: makeRoutingProvider(8), clock });

    const out = await ranker({ visit: makeVisit(), sitterIds: [sLow, sNew1, sNew2] });
    expect(out.policyVersion).toBe(2);
    expect(out.sitterIds).toEqual([sNew1, sNew2, sLow]);
    expect(out.evaluationsBySitterId[sNew1]).toMatchObject({
      status: 'SCORED',
      rank: 1,
      confidence: 'LIMITED_HISTORY',
      publicRating: null,
      ratingCount: 0,
      policyVersion: 2
    });
    expect(out.evaluationsBySitterId[sNew2].rank).toBe(1);
    expect(out.evaluationsBySitterId[sLow].rank).toBe(3);
  });

  test('returns explicit VISIT_CONTEXT_INCOMPLETE when coordinates or pets are missing', async () => {
    const s1 = String(new Types.ObjectId());
    const ranker = createOperationalRanker({
      repository: createRepoFixture({ policy: { version: 1, weights: { fit: 30, travel: 25, quality: 20, reliability: 15, workload: 10 } }, profiles: [], statsByUserId: {} }),
      routingProvider: makeRoutingProvider(5),
      clock
    });
    const out = await ranker({ visit: makeVisit({ point: null }), sitterIds: [s1] });
    expect(out.unavailableReason).toBe('VISIT_CONTEXT_INCOMPLETE');
    expect(out.evaluationsBySitterId[s1]).toMatchObject({
      status: 'UNAVAILABLE',
      score: null,
      rank: null,
      unavailableReason: 'VISIT_CONTEXT_INCOMPLETE'
    });
  });
});
