import { roundBreakdownToTotal } from '../../utils/score-breakdown.js';
import { scoreSitter } from './scoring.service.js';

export const SURVEY_VERSION = 'M2-survey-v2-89';
const keys = ['fit', 'travel', 'quality', 'reliability', 'workload', 'robustness', 'capacityRetention'];
const survey = [104, 86, 78, 75, 33, 47, 18];
const controls = new Map([
  ['Lab', [25, 20, 18, 14, 8, 10, 5]],
  ['NoC', [104, 86, 78, 75, 33, 47, 0]],
  ['NoH', [104, 86, 78, 75, 33, 0, 18]],
  ...['Survey32', 'MainOnly', 'E15', 'Survey8', 'Survey128', 'Survey32B', 'Duration45']
    .map(name => [name, survey])
]);

export function validateM2Weights(version, weights) {
  if (![SURVEY_VERSION, 'M2-lab'].includes(version) ||
      !weights || Object.keys(weights).length !== keys.length ||
      !keys.every(key => Object.hasOwn(weights, key) && Number.isFinite(weights[key]) &&
        weights[key] >= 0 && weights[key] <= 100) ||
      Math.abs(Object.values(weights).reduce((a, b) => a + b, 0) - 100) > 1e-9)
    throw new RangeError('INVALID_M2_POLICY');
  return weights;
}

// Keep fractional points for analysis. Apportion display tenths by largest remainder.
function displayPoints(lines, score) {
  const shown = roundBreakdownToTotal(lines.map(line => line.points), score,
    lines.map(line => line.weight));
  return lines.map((line, i) => ({ ...line, displayPoints: shown[i] }));
}

export function scoreVariant(variant, input) {
  const baseline = scoreSitter(input);
  if (variant === 'PWC') return { ...baseline, breakdown: displayPoints(baseline.breakdown, baseline.score) };
  const counts = controls.get(variant);
  if (!counts) throw new RangeError('UNKNOWN_VARIANT');
  const { stats, historyCounts, robustness, capacityRetention } = input;
  const features = { ...baseline.features, robustness, capacityRetention };
  if (variant !== 'Lab' && variant !== 'MainOnly') {
    const experience = Math.min(1, stats.similarVisits / (variant === 'E15' ? 15 : 20));
    const familiarity = Math.min(1, Math.min(...historyCounts) / 5);
    const completion = (19 + stats.completed) / (20 + stats.completed + stats.faults);
    const punctuality = (9 + stats.onTime) / (10 + stats.onTime + stats.late);
    features.fit = (211 * experience + 129 * familiarity) / 340;
    features.reliability = (203 * completion + 141 * punctuality) / 344;
  }
  if (!Object.values(features).every(x => Number.isFinite(x) && x >= 0 && x <= 1))
    throw new RangeError('INVALID_M2_FEATURE');
  const version = variant === 'Lab' ? 'M2-lab' : SURVEY_VERSION;
  const denominator = counts.reduce((a, b) => a + b, 0);
  const weights = validateM2Weights(version,
    Object.fromEntries(keys.map((key, i) => [key, 100 * counts[i] / denominator])));
  let sum = 0;
  const lines = keys.map((key, i) => {
    const normalized = features[key];
    sum += normalized * counts[i];
    return { key, normalized, numerator: counts[i], denominator,
      weight: weights[key], points: weights[key] * normalized };
  });
  const rawScore = 100 * sum / denominator;
  const score = Math.round(rawScore * 10) / 10;
  return { version, variant, features, rawScore, score, rating: baseline.rating,
    breakdown: displayPoints(lines, score) };
}
