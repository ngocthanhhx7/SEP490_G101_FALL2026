import { ApiError } from './api-client.js';

const factors = ['fit', 'travel', 'quality', 'reliability', 'workload'];

function validateWeightsMap(weights) {
  const values = factors.map((factor) => weights?.[factor]);
  if (
    values.some((weight) => !Number.isFinite(weight) || weight < 0 || weight > 100) ||
    Math.abs(values.reduce((sum, weight) => sum + weight, 0) - 100) > 0.00001
  ) {
    throw new ApiError('INVALID_RESPONSE');
  }
}

export function createSitterRankingPolicyApi(request) {
  return {
    async status({ signal } = {}) {
      const result = await request('/ai/admin/status', { signal });
      const { data } = result;
      if (
        data?.rankingSource !== 'EXPLAINABLE_RULES' ||
        !Number.isSafeInteger(data.policyVersion) ||
        data.policyVersion < 1
      ) {
        throw new ApiError('INVALID_RESPONSE');
      }
      validateWeightsMap(data.policyWeights);
      return result;
    },
    async analytics({ days = '30', signal } = {}) {
      const result = await request(`/ai/admin/ranking-analytics?days=${encodeURIComponent(String(days))}`, { signal });
      if (!result?.data || !Array.isArray(result.data.kpis)) throw new ApiError('INVALID_RESPONSE');
      return result;
    },
    async listPolicies({ signal } = {}) {
      const result = await request('/ai/admin/ranking-policies', { signal });
      if (!result?.data || !Array.isArray(result.data.items)) throw new ApiError('INVALID_RESPONSE');
      return result;
    },
    async createPolicy(body) {
      return request('/ai/admin/ranking-policies', { method: 'POST', body });
    },
    async approvePolicy(version, body = {}) {
      return request(`/ai/admin/ranking-policies/${encodeURIComponent(String(version))}/approve`, { method: 'POST', body });
    },
    async rollbackPolicy(version, body) {
      return request(`/ai/admin/ranking-policies/${encodeURIComponent(String(version))}/rollback`, { method: 'POST', body });
    },
    async simulate(body) {
      const result = await request('/ai/admin/ranking-policies/simulate', { method: 'POST', body });
      if (!result?.data || !Array.isArray(result.data.candidates)) throw new ApiError('INVALID_RESPONSE');
      return result;
    }
  };
}
