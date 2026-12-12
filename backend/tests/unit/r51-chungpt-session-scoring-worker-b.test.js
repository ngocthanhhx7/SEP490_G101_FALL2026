import { describe, it, expect, jest } from '@jest/globals';
import { createSessionService } from '../../src/services/session.service.js';
import { scoreSitter } from '../../src/services/sitter-matching/scoring.service.js';

const now = Date.parse('2026-11-27T03:00:00Z');
const hour = 60 * 60 * 1000;
const uid = '500000000000000000000001';

describe('Original session scenarios, M004', () => {
  const fixtures = [
    ['CUSTOMER', false, 12], ['CUSTOMER', true, 720],
    ['PET_SITTER', false, 12], ['PET_SITTER', true, 720],
    ['STAFF', false, 12], ['STAFF', true, 12],
    ['SALE_STAFF', false, 12], ['SALE_STAFF', true, 12],
    ['ADMIN', false, 12], ['ADMIN', true, 12],
  ];
  for (const [role, rememberDevice, hours] of fixtures) {
    it(`SESSION-01-SRSNEW-${role}-${rememberDevice} GBR-08 explicit device choice`, async () => {
      const AuthSession = { create: jest.fn(async rows => rows) };
      const service = createSessionService({
        User: {}, models: { AuthSession },
        tokenSecret: 'unit-test-only-session-secret-'.repeat(2),
        csrfSecret: 'unit-test-only-csrf-secret-'.repeat(2),
        clock: () => now, randomBytesImpl: () => Buffer.alloc(32, 3),
      });
      const user = { _id: uid, displayName: 'Test Customer', state: 'ACTIVE', roles: [role], authEpoch: 1, synthetic: false };
      const mongoSession = { id: 'mock-transaction' };
      const result = await service.issueInTransaction(user, mongoSession, { rememberDevice });
      const expiresAt = now + hours * hour;
      expect(result).toMatchObject({ maxAge: hours * hour, expiresAt });
      expect(AuthSession.create).toHaveBeenCalledTimes(1);
      expect(AuthSession.create).toHaveBeenCalledWith([expect.objectContaining({
        userId: uid, expiresAt: new Date(expiresAt), authEpochAtIssue: 1, revokedAt: null,
      })], { session: mongoSession });
    });
  }
});

const zeroStats = Object.freeze({ similarVisits: 0, ratingSum: 0, ratingCount: 0, completed: 0, faults: 0, onTime: 0, late: 0 });
const score = ({ stats = {}, historyCounts = [0], extraTravelMinutes = 0, busyMinutes = 0 } = {}) =>
  scoreSitter({ stats: { ...zeroStats, ...stats }, historyCounts, extraTravelMinutes, busyMinutes });
const points = (result, key) => result.breakdown.find(part => part.key === key).points;

describe('Original ranking scenarios, M040; R3 III.26.2 pp. 412-414', () => {
  it('AI-SCORE-01-SRSNEW-01 verifies newcomer priors and all five components', () => {
    const result = score();
    for (const [key, expected] of Object.entries({ fit: 0, travel: 25, quality: 17.5, reliability: 13.95, workload: 10 })) {
      expect(points(result, key)).toBeCloseTo(expected, 8);
    }
    expect(result.rawScore).toBeCloseTo(66.45, 8);
  });
  it('AI-SCORE-01-SRSNEW-02 fit saturates at 30 for both original fixtures', () => {
    expect(points(score({ stats: { similarVisits: 20 }, historyCounts: [5] }), 'fit')).toBeCloseTo(30, 8);
    expect(points(score({ stats: { similarVisits: 40 }, historyCounts: [10] }), 'fit')).toBeCloseTo(30, 8);
  });
  it('AI-SCORE-01-SRSNEW-03 ten similar visits and two visits with pet score fit 14', () => {
    expect(points(score({ stats: { similarVisits: 10 }, historyCounts: [2] }), 'fit')).toBeCloseTo(14, 8);
  });
  it('AI-SCORE-01-SRSNEW-04 extra travel 30, 60 and 90 minutes', () => {
    expect([30, 60, 90].map(extraTravelMinutes => points(score({ extraTravelMinutes }), 'travel'))).toEqual([12.5, 0, 0]);
  });
  it('AI-SCORE-01-SRSNEW-05 workload 240 and 480 minutes', () => {
    expect([240, 480].map(busyMinutes => points(score({ busyMinutes }), 'workload'))).toEqual([5, 0]);
  });
  it('AI-SCORE-01-SRSNEW-06 ten five-star ratings score quality 18.75', () => {
    expect(points(score({ stats: { ratingCount: 10, ratingSum: 50 } }), 'quality')).toBeCloseTo(18.75, 8);
  });
  it('AI-SCORE-01-SRSNEW-07 reliability follows independent 60/40 formula', () => {
    const result = score({ stats: { completed: 20, faults: 2, onTime: 18, late: 2 } });
    expect(points(result, 'reliability')).toBeCloseTo(15 * (0.6 * 39 / 42 + 0.4 * 27 / 30), 8);
  });
  it('AI-SCORE-01-SRSNEW-08 raw ranking preserves differences hidden in display', () => {
    const a = score({ extraTravelMinutes: 10 });
    const b = score({ extraTravelMinutes: 10.0001 });
    expect(a.rawScore).toBeGreaterThan(b.rawScore);
    expect(a.score).toBe(b.score);
  });

  // Exact worked example inputs from R3 page 414, expected displayed totals from page 413.
  it.each([
    ['C', 20, 0, 20, 96, 35, 0, 33, 2, 14, 263, 76.62],
    ['A', 14, 0, 30, 138, 40, 0, 38, 2, 17, 272, 68.61],
    ['B', 25, 5, 10, 42, 30, 1, 26, 4, 50, 305, 68.46],
    ['E', 12, 0, 10, 46, 15, 0, 14, 1, 25, 285, 62.66],
    ['D', 10, 0, 0, 0, 0, 0, 0, 0, 20, 280, 62.28],
    ['F', 22, 0, 20, 94, 45, 0, 44, 1, 83, 333, 55.87],
  ])('AI-SCORE-01-SRS2243-RANK-%s matches the current approved worked example', (_, similarVisits, petVisits, ratingCount, ratingSum, completed, faults, onTime, late, extraTravelMinutes, busyMinutes, total) => {
    const result = score({ stats: { similarVisits, ratingCount, ratingSum, completed, faults, onTime, late },
      historyCounts: [petVisits], extraTravelMinutes, busyMinutes });
    expect(Number(result.rawScore.toFixed(2))).toBe(total);
  });
});
