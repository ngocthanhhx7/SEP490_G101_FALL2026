export const LEGACY_FACTORS = Object.freeze(['fit', 'travel', 'quality', 'reliability', 'workload']);
export const M2_FACTORS = Object.freeze([...LEGACY_FACTORS, 'robustness', 'capacityRetention']);
export const M2_ALGORITHM = 'M2-survey-v2-89';

export function rankingKeys(weights) {
  return weights && typeof weights === 'object' && ('robustness' in weights || 'capacityRetention' in weights) ? M2_FACTORS : LEGACY_FACTORS;
}

export function matchesFactors(lines, keys) {
  return Array.isArray(lines) && lines.length === keys.length
    && keys.every(key => lines.some(line => line?.key === key));
}
