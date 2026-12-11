import { describe, expect, test } from '@jest/globals';
import { roundBreakdownToTotal } from '../../src/utils/score-breakdown.js';

const WEIGHTS = [30, 25, 20, 15, 10];
const sumTenths = values => values.reduce((sum, value) => sum + Math.round(value * 10), 0);

describe('roundBreakdownToTotal', () => {
  test('UC-31: factors add up to the shown total when separate rounding would not', () => {
    // 17.47 + 13.96 + 7.05 = 38.48, shown as 38.5; rounding each factor alone gives 17.5 + 14 + 7.1 = 38.6.
    const points = [0, 0, 17.47, 13.96, 7.05];
    expect(points.map(value => Math.round(value * 10) / 10)).toEqual([0, 0, 17.5, 14, 7.1]);
    const shown = roundBreakdownToTotal(points, 38.48, WEIGHTS);
    expect(sumTenths(shown)).toBe(385);
    expect(shown).toEqual([0, 0, 17.5, 14, 7]);
  });

  test('keeps factors that already add up and leaves exact values alone', () => {
    expect(roundBreakdownToTotal([0, 0, 17.52, 14, 7.08], 38.6, WEIGHTS)).toEqual([0, 0, 17.5, 14, 7.1]);
    expect(roundBreakdownToTotal([30, 25, 20, 15, 10], 100, WEIGHTS)).toEqual([30, 25, 20, 15, 10]);
    expect(roundBreakdownToTotal([0, 0, 0, 0, 0], 0, WEIGHTS)).toEqual([0, 0, 0, 0, 0]);
  });

  test('every random breakdown adds up to its rounded total and moves each factor by at most 0.1', () => {
    let seed = 7;
    const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    for (let run = 0; run < 2000; run++) {
      const points = WEIGHTS.map(weight => random() * weight);
      const total = points.reduce((sum, value) => sum + value, 0);
      const shown = roundBreakdownToTotal(points, total, WEIGHTS);
      expect(sumTenths(shown)).toBe(Math.round(total * 10));
      shown.forEach((value, index) => {
        expect(Math.abs(value - points[index])).toBeLessThan(0.1 + 1e-9);
        expect(value).toBeLessThanOrEqual(WEIGHTS[index]);
        expect(value).toBeGreaterThanOrEqual(0);
      });
    }
  });

  test('falls back to rounding each factor when the inputs do not match the total', () => {
    expect(roundBreakdownToTotal([10.04, 10.04], 50, [30, 30])).toEqual([10, 10]);
    expect(roundBreakdownToTotal([10.04, Number.NaN], 10, [30, 30])).toEqual([10, Number.NaN]);
    expect(roundBreakdownToTotal([10.04, 5.06], null, [30, 30])).toEqual([10, 5.1]);
  });
});
