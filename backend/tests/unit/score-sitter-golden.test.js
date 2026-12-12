import { describe, expect, test } from '@jest/globals';
import { DEFAULT_WEIGHTS, scoreSitter } from '../../src/services/sitter-matching/scoring.service.js';

describe('scoreSitter golden hand-calculation parity', () => {
  test('matches exact Super Prompt §8.2 worked example', () => {
    const result = scoreSitter({
      stats: {
        similarVisits: 16,
        ratingSum: 42,
        ratingCount: 10,
        completed: 18,
        faults: 2,
        onTime: 15,
        late: 3
      },
      historyCounts: [3, 5],
      extraTravelMinutes: 18,
      busyMinutes: 240,
      weights: DEFAULT_WEIGHTS
    });

    expect(result.features.fit).toBeCloseTo(22 / 30, 6);
    expect(result.features.travel).toBeCloseTo(0.7, 6);
    expect(result.features.quality).toBeCloseTo(0.8375, 6);
    expect(result.features.reliability).toBeCloseTo(0.6 * (37 / 40) + 0.4 * (24 / 28), 6);
    expect(result.features.workload).toBeCloseTo(0.5, 6);
    expect(result.rawScore).toBeCloseTo(74.717857, 4);
    expect(result.score).toBe(74.7);
    expect(result.rating).toBeCloseTo(4.2, 6);
    expect(result.confidence).toBe('LIMITED_HISTORY');
  });
});
