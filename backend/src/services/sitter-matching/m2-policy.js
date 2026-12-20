import { SURVEY_VERSION, validateM2Weights } from './m2-scoring.js';
import { fail, weights } from '../../validators/pet-care.validator.js';

export const M2_FEATURE_VERSION = 'PWC_MATCH_FEATURES_V2';
export const M2_WEIGHTS = Object.freeze({
  fit: 100 * 104 / 441, travel: 100 * 86 / 441, quality: 100 * 78 / 441,
  reliability: 100 * 75 / 441, workload: 100 * 33 / 441,
  robustness: 100 * 47 / 441, capacityRetention: 100 * 18 / 441
});
export const M2_KEYS = Object.freeze(Object.keys(M2_WEIGHTS));

export function assertPolicy(policy) {
  if (policy.algorithm === undefined) {
    weights(policy.weights);
    return;
  }
  if (policy.algorithm === SURVEY_VERSION &&
      M2_KEYS.every(key => policy.weights?.[key] === M2_WEIGHTS[key])) {
    validateM2Weights(policy.algorithm, policy.weights);
    return;
  }
  fail('RANKING_POLICY_UNAVAILABLE', 'Invalid fixed ranking policy', 409);
}

export function newSurveyPolicy(version, now) {
  return {
    version, algorithm: SURVEY_VERSION, status: 'APPROVED', effectiveAt: now, approvedAt: now,
    approvalSource: 'OWNER_M2_2026_12_20', weights: { ...M2_WEIGHTS },
    reason: 'Áp dụng M2-survey-v2-89 cho xếp hạng mới. Giữ nguyên kiểm tra điều kiện và quyền nhận ca.'
  };
}
