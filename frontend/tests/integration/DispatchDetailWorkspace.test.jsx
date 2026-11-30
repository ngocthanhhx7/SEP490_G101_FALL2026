import { beforeAll, jest } from '@jest/globals';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DispatchDetailWorkspace } from '../../src/pages/staff/dispatch-detail/DispatchDetailWorkspace.jsx';

beforeAll(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

const sitterA = '1'.repeat(24);
const sitterB = '2'.repeat(24);
const visitId = '3'.repeat(24);

function makeProps(overrides = {}) {
  const active = {
    id: visitId,
    version: 4,
    serviceName: 'Cắt móng',
    customerName: 'Dat Doan',
    areaCode: 'DISTRICT_THACH_THAT',
    startAt: '2026-12-02T02:00:00Z',
    endAt: '2026-12-02T02:15:00Z',
    dispatchState: 'NEEDS_STAFF',
    reviewCode: 'STAFF_REVIEW_REQUIRED',
    dispatchReviewAt: '2026-12-01T21:14:00Z',
    diagnostics: {
      registered: 17,
      eligible: 0,
      rejected: {
        CONTRACT_REQUIRED: 2,
        TRAVEL_REVIEW_REQUIRED: 8,
        DAY_ORIGIN_MISSING: 5,
        PET_CAPABILITY_MISMATCH: 1,
        OUTSIDE_WORKING_HOURS: 1
      }
    },
    dispatchRanking: {
      at: '2026-12-01T21:14:00Z',
      minimumRequested: 5,
      eligibleCount: 0,
      invitedCount: 0,
      policyVersion: 1,
      candidates: []
    },
    latestOffers: [],
    ...overrides.active
  };
  const candidatesPayload = {
    items: [
      {
        sitterId: sitterA,
        displayName: 'Nguyễn Minh An',
        employmentType: 'FULL_TIME',
        canAssignDirectly: true,
        eligibility: { mode: 'MANUAL', eligible: true, action: 'DIRECT_ASSIGN' },
        ranking: {
          status: 'SCORED',
          score: 88,
          rawScore: 88,
          rank: 1,
          confidence: 'ESTABLISHED',
          policyVersion: 2,
          modelVersion: null,
          evaluatedAt: '2026-12-01T21:20:00Z',
          breakdown: [
            { key: 'fit', normalized: 0.9, weight: 30, maximum: 30, points: 27 },
            { key: 'travel', normalized: 0.8, weight: 25, maximum: 25, points: 20 },
            { key: 'quality', normalized: 0.9, weight: 20, maximum: 20, points: 18 },
            { key: 'reliability', normalized: 0.9, weight: 15, maximum: 15, points: 13.5 },
            { key: 'workload', normalized: 0.95, weight: 10, maximum: 10, points: 9.5 }
          ],
          inputs: { similarVisits: 18, petHistoryCounts: [5], minPetHistoryCount: 5, extraTravelMinutes: 12, busyMinutes: 24, ratingSum: 50, ratingCount: 10, publicRating: 5, completed: 20, faults: 0, onTime: 20, late: 0 }
        }
      },
      {
        sitterId: sitterB,
        displayName: 'Chăm sóc tổng hợp C',
        employmentType: 'PART_TIME',
        canAssignDirectly: false,
        eligibility: { mode: 'MANUAL', eligible: true, action: 'INVITE' },
        ranking: { status: 'UNAVAILABLE', score: null, rank: null, unavailableReason: 'DAY_ORIGIN_MISSING', policyVersion: 2, modelVersion: null, evaluatedAt: '2026-12-01T21:20:00Z', breakdown: [], inputs: null }
      }
    ],
    blocked: [],
    diagnostics: { registered: 17, eligible: 13, rejected: { CONTRACT_REQUIRED: 2, PET_CAPABILITY_MISMATCH: 1, OUTSIDE_WORKING_HOURS: 1 } },
    evaluation: {
      mode: 'MANUAL',
      visitVersion: 4,
      rankingStatus: 'PARTIAL',
      policyVersion: 2,
      modelVersion: null,
      weights: { fit: 30, travel: 25, quality: 20, reliability: 15, workload: 10 },
      evaluatedAt: '2026-12-01T21:20:00Z'
    }
  };
  return {
    active,
    api: { candidates: jest.fn().mockResolvedValue({ data: candidatesPayload }), invite: jest.fn() },
    command: { busy: false, pending: false, message: '', execute: jest.fn(), retry: jest.fn() },
    commandMessage: '',
    selectedSitter: undefined,
    validSelection: true,
    workAreas: [{ code: 'DISTRICT_THACH_THAT', label: 'Huyện Thạch Thất' }],
    selectedDetails: { status: 'ready', retry: jest.fn() },
    addingInvitation: false,
    proposal: null,
    toastMessage: '',
    reviewLabel: () => 'Cần nhân viên chọn người.',
    onToggleAddingInvitation: jest.fn(),
    onProposed: jest.fn(),
    onDismissToast: jest.fn(),
    onClose: jest.fn(),
    ...overrides
  };
}

test('shows 0/17 auto vs 13/17 manual divergence, switches tabs via keyboard, and supports non-persisting simulator', async () => {
  render(<MemoryRouter><DispatchDetailWorkspace {...makeProps()} /></MemoryRouter>);
  const dialog = screen.getByRole('dialog');
  expect(await within(dialog).findByText(/Tự động:/)).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Xem so sánh' }));

  const analysis = within(dialog).getByLabelText('So sánh kết quả kiểm tra điều kiện');
  expect(within(analysis).getByText(/0 \/ 17/)).toBeInTheDocument();
  expect(within(analysis).getByText(/13 \/ 17/)).toBeInTheDocument();

  const simulator = within(dialog).getByLabelText('Mô phỏng trọng số chỉ xem trước');
  expect(within(simulator).getByText(/Tổng trọng số hiện tại:/)).toBeInTheDocument();
  const fitInput = within(simulator).getByLabelText(/Phù hợp dịch vụ/);
  const travelInput = within(simulator).getByLabelText(/Di chuyển/);
  fireEvent.change(fitInput, { target: { value: '40' } });
  fireEvent.change(travelInput, { target: { value: '15' } });
  expect(within(simulator).getByText(/89/)).toBeInTheDocument();

  // Keyboard switching to History tab keeps historical snapshot badge distinct
  const tabs = within(dialog).getAllByRole('tab');
  fireEvent.keyDown(tabs[1], { key: 'ArrowRight' });
  expect(await within(dialog).findByText(/Bản ghi lịch sử · Chính sách v1/)).toBeInTheDocument();
});
