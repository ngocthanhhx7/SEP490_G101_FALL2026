import { beforeAll, describe, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SitterRankingPolicyPage } from '../../src/pages/admin/SitterRankingPolicyPage.jsx';

jest.mock('../../src/contexts/SessionContext.jsx', () => ({
  useSession: () => ({ user: { role: 'ADMIN' }, getCsrfToken: () => 'csrf-test' })
}));

beforeAll(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

function buildMockApi(overrides = {}) {
  return {
    status: jest.fn(async () => ({
      data: {
        rankingSource: 'EXPLAINABLE_RULES',
        policyVersion: 2,
        policyWeights: { fit: 30, travel: 25, quality: 20, reliability: 15, workload: 10 }
      }
    })),
    analytics: jest.fn(async () => ({
      data: {
        asOf: '2026-12-10T10:00:00Z',
        windowDays: 30,
        kpis: [
          {
            id: 'completion_rate',
            label: 'Tỷ lệ hoàn thành',
            value: 95,
            unit: '%',
            numerator: 19,
            denominator: 20,
            coverage: 100,
            status: 'OK',
            formula: 'completed / (completed + sitterFaults)',
            source: 'aivisitoutcomes',
            exclusions: 'EXCUSED excluded'
          }
        ],
        diagnostics: [
          { id: 'diag-1', severity: 'INFO', title: 'Độ phủ dữ liệu ổn định', detail: '19/20 ca có outcome.' }
        ],
        byService: [
          { serviceId: 'svc-1', serviceName: 'Chăm sóc tại nhà', total: 20, completed: 19, onTimeRate: 95, avgRating: 4.8 }
        ],
        sitterCoverage: { activeProfiles: 4, established: 2, limitedHistory: 2, zeroOutcomes: 0 },
        dataQuality: {
          totalOutcomes: 20,
          completed: 19,
          faults: 1,
          excused: 1,
          ratingCount: 15,
          missingRatingOnCompleted: 4,
          ratingCoveragePct: 78.9,
          punctualityCount: 19,
          missingOnTimeOnCompleted: 0,
          punctualityCoveragePct: 100,
          trainingEligibleFalseCount: 2
        }
      }
    })),
    listPolicies: jest.fn(async () => ({
      data: {
        activeVersion: 2,
        nextVersion: 4,
        items: [
          {
            id: 'p-3',
            version: 3,
            status: 'DRAFT',
            weights: { fit: 25, travel: 25, quality: 25, reliability: 15, workload: 10 },
            effectiveAt: '2026-12-15T00:00:00Z',
            reason: 'Bản nháp ưu tiên chất lượng'
          },
          {
            id: 'p-2',
            version: 2,
            status: 'APPROVED',
            weights: { fit: 30, travel: 25, quality: 20, reliability: 15, workload: 10 },
            effectiveAt: '2026-12-01T00:00:00Z',
            reason: 'Chính sách hiện hành'
          },
          {
            id: 'p-1',
            version: 1,
            canRollback: true,
            status: 'APPROVED',
            weights: { fit: 35, travel: 20, quality: 20, reliability: 15, workload: 10 },
            effectiveAt: '2026-11-01T00:00:00Z',
            reason: 'Chính sách khởi tạo'
          }
        ]
      }
    })),
    createPolicy: jest.fn(async (body) => ({ data: { id: 'p-4', ...body } })),
    approvePolicy: jest.fn(async (version) => ({ data: { version, status: 'APPROVED' } })),
    rollbackPolicy: jest.fn(async (version, body) => ({ data: { version: 4, clonedFrom: version, ...body } })),
    simulate: jest.fn(async () => ({
      data: {
        disclaimer: 'Mô phỏng chỉ chạy trên đặc trưng lịch sử và giả định tham số, không cập nhật dữ liệu thật.',
        baselinePolicy: { version: 2 },
        summary: { cohortSize: 2, top1Changed: true, avgAbsScoreDelta: 2.4 },
        candidates: [
          {
            sitterId: 's-1',
            displayName: 'Nguyễn Minh An',
            rankBefore: 2,
            rankAfter: 1,
            rankDelta: 1,
            scoreBefore: 74.5,
            scoreAfter: 78.2,
            scoreDelta: 3.7,
            confidence: 'ESTABLISHED',
            stats: { completed: 25 },
            publicRating: 4.9,
            ratingCount: 15
          }
        ]
      }
    })),
    ...overrides
  };
}

function renderWithSession(api) {
  return render(<SitterRankingPolicyPage api={api} fullWorkspace />);
}

describe('SitterRankingPolicyPage (6-tab workspace)', () => {
  test('renders overview KPIs, validates 100% weight sum, runs simulation, and manages draft/rollback history', async () => {
    const api = buildMockApi();
    renderWithSession(api);

    expect(await screen.findByText('Tỷ lệ hoàn thành')).toBeInTheDocument();
    expect(screen.getByText('95%')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Phân tích vận hành' }));
    expect(await screen.findByText('Độ phủ dữ liệu ổn định')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Cấu hình trọng số' }));
    const fitInput = screen.getByLabelText('Phù hợp (F)');
    fireEvent.change(fitInput, { target: { value: '40' } });
    expect(screen.getByText(/Cần điều chỉnh để tổng bằng đúng 100%/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Lưu bản nháp' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Chạy mô phỏng tác động' })).toBeDisabled();

    fireEvent.change(fitInput, { target: { value: '25' } });
    fireEvent.change(screen.getByLabelText('Chất lượng (Q)'), { target: { value: '25' } });
    fireEvent.change(screen.getByLabelText('Lý do điều chỉnh *'), { target: { value: 'Tăng trọng số chất lượng lên 25%' } });

    const saveDraftBtn = screen.getByRole('button', { name: 'Lưu bản nháp' });
    expect(saveDraftBtn).toBeEnabled();
    fireEvent.click(saveDraftBtn);
    await waitFor(() => expect(api.createPolicy).toHaveBeenCalledWith(expect.objectContaining({
      version: 4,
      status: 'DRAFT',
      reason: 'Tăng trọng số chất lượng lên 25%',
      weights: { fit: 25, travel: 25, quality: 25, reliability: 15, workload: 10 }
    })));

    fireEvent.click(screen.getByRole('button', { name: 'Chạy mô phỏng tác động' }));
    await waitFor(() => expect(api.simulate).toHaveBeenCalled());
    expect(await screen.findByText('Nguyễn Minh An')).toBeInTheDocument();
    expect(screen.getByText('#2 → #1')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Chất lượng dữ liệu' }));
    expect(await screen.findByText('78.9%')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Lịch sử chính sách' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Phê duyệt bản nháp' }));
    await waitFor(() => expect(api.approvePolicy).toHaveBeenCalledWith(3, {}));

    fireEvent.click(screen.getByRole('button', { name: 'Khôi phục thành bản mới' }));
    fireEvent.change(screen.getByLabelText('Lý do khôi phục *'), { target: { value: 'Quay lại bản cân bằng v1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận khôi phục' }));
    await waitFor(() => expect(api.rollbackPolicy).toHaveBeenCalledWith(1, { reason: 'Quay lại bản cân bằng v1' }));
  });
});
