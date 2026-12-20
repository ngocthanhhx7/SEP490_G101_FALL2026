import { fireEvent, render, screen, within } from '@testing-library/react';
import { SitterRankingPolicyPage } from '../../src/pages/admin/SitterRankingPolicyPage.jsx';
import { DispatchScoreDetailPanel } from '../../src/pages/staff/dispatch-detail/DispatchScoreDetailPanel.jsx';
import { DispatchAnalysisTab } from '../../src/pages/staff/dispatch-detail/DispatchAnalysisTab.jsx';
import { createSitterRankingPolicyApi } from '../../src/services/sitter-ranking-policy-api.js';
import { createSitterRecommendationApi } from '../../src/services/sitter-recommendation-api.js';
import { factorFormula, simulateWeightedScores, unavailableReasonLabel } from '../../src/utils/dispatch-format.js';

jest.mock('../../src/contexts/SessionContext.jsx', () => ({ useSession: () => ({ getCsrfToken: undefined }) }));

const keys = ['fit', 'travel', 'quality', 'reliability', 'workload', 'robustness', 'capacityRetention'];
const weights = Object.fromEntries(keys.map((key, i) => [key, 100 * [104,86,78,75,33,47,18][i] / 441]));
const status = { rankingSource: 'EXPLAINABLE_RULES', policyVersion: 3, algorithm: 'M2-survey-v2-89', policyWeights: weights };
const breakdown = keys.map(key => ({ key, normalized: 0.5, weight: weights[key], points: weights[key] / 2, explanation: key }));
const item = { sitterId: 'a'.repeat(24), displayName: 'Test A', ranking: { status: 'SCORED', rank: 1, score: 50, breakdown } };

test('M2 shows seven read-only weights, retaining previous five-factor history without rollback', async () => {
  const legacy = { fit: 30, travel: 25, quality: 20, reliability: 15, workload: 10 };
  const history = [
    { version: 3, id: '3', weights, algorithm: status.algorithm, status: 'APPROVED' },
    { version: 2, id: '2', weights: legacy, status: 'DRAFT', canRollback: true }
  ];
  const request = jest.fn(async path => ({ data: path === '/ai/admin/status' ? status : { activeVersion: 3, items: history } }));
  render(<SitterRankingPolicyPage api={createSitterRankingPolicyApi(request)} />);
  expect(await screen.findByText('Khả năng nhận thêm ca (C)')).toBeInTheDocument();
  expect(screen.getAllByRole('definition')).toHaveLength(7);
  expect(screen.queryByRole('tab', { name: /Cấu hình trọng số|Mô phỏng/ })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'Lịch sử chính sách' }));
  expect(await screen.findByText('30/25/20/15/10')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Phê duyệt|Khôi phục/ })).toBeNull();
});

test('admin rejects mixed policies and unexpected keys', async () => {
  for (const data of [{ ...status, algorithm: undefined }, { ...status, policyWeights: { ...weights, other: 0 } }]) {
    await expect(createSitterRankingPolicyApi(async () => ({ data })).status()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  }
});

test('staff sees seven criteria, explicit unavailable reasons and consistent local simulation', () => {
  render(<><DispatchScoreDetailPanel candidate={item} />
    <DispatchAnalysisTab previewData={{ items: [item], evaluation: { weights } }} /></>);
  const card = within(screen.getByLabelText('Bảng phân tích 7 tiêu chí'));
  expect(card.getByText('Độ bền của lịch')).toBeInTheDocument();
  expect(card.getByText('Khả năng nhận thêm ca')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Nâng cao/ }));
  expect(screen.getAllByRole('spinbutton')).toHaveLength(7);
  expect(simulateWeightedScores([item], weights).items[0].simulatedScore).toBe(50);
  expect(factorFormula('fit', true)).toContain('211');
  expect(factorFormula('reliability', true)).toContain('203');
  for (const code of ['M2_TIMEOUT', 'M2_BUSY', 'M2_UNAVAILABLE']) expect(unavailableReasonLabel(code)).toContain('M2');
});

test('customer requires seven distinct factors for versioned M2 explanations', async () => {
  const candidate = { ...item, score: 50, confidence: 'LIMITED_HISTORY', breakdown, plan: { extraTravelMinutes: 5 } };
  const data = { featureVersion: 'PWC_MATCH_FEATURES_V2', status: 'INSUFFICIENT_ELIGIBLE_SITTERS',
    matchId: item.sitterId, expiresAt: '2030-01-01T00:00:00Z', candidates: [candidate], shortfall: 4,
    searchTruncated: false, rankingSource: 'EXPLAINABLE_RULES' };
  const api = createSitterRecommendationApi({ request: async () => ({ data }) });
  await expect(api.recommend({})).resolves.toEqual(data);
  candidate.breakdown = [...breakdown.slice(0,6), breakdown[0]];
  await expect(api.recommend({})).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});
