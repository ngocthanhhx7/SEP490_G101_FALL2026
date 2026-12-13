import { beforeAll, jest } from '@jest/globals';
import { act, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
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

test('the visit summary shows the booking code and street address when details arrive', async () => {
  const props = makeProps();
  const view = active => <MemoryRouter><DispatchDetailWorkspace {...props} active={active} /></MemoryRouter>;
  const { rerender } = render(view(props.active));
  await screen.findByRole('radio', { name: /Nguyễn Minh An/ });
  rerender(view({ ...props.active, bookingCode: 'BK-0042', serviceAddress: '45 Thái Hà' }));
  const summary = within(screen.getByRole('region', { name: 'Thông tin tóm tắt ca chăm sóc' }));
  expect(summary.getByText('BK-0042')).toBeVisible();
  expect(summary.getByText(/45 Thái Hà/)).toBeVisible();
});

test('837: ten tab round trips preserve candidates, selection, filter and scroll with one read', async () => {
  const props = makeProps();
  const { container } = render(<MemoryRouter><DispatchDetailWorkspace {...props} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('radio', { name: /Nguyễn Minh An/ }));
  const search = screen.getByLabelText('Tìm người chăm sóc');
  fireEvent.change(search, { target: { value: 'Minh An' } });
  const scroll = container.querySelector('.ddw-picker__scroll');
  scroll.scrollTop = 120;
  for (let index = 0; index < 10; index++) {
    fireEvent.click(screen.getByRole('tab', { name: 'Phân tích điều phối' }));
    expect(screen.queryByRole('radio', { name: /Nguyễn Minh An/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Chọn người chăm sóc' }));
  }
  expect(props.api.candidates).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('radio', { name: /Nguyễn Minh An/ })).toBeChecked();
  expect(screen.getByLabelText('Tìm người chăm sóc')).toHaveValue('Minh An');
  expect(scroll.scrollTop).toBe(120);
  expect(screen.getByText(/Danh sách cập nhật lúc \d{2}:\d{2}/)).toBeVisible();
});

test('837: revisiting picker refreshes only after two minutes, using time of last successful read', async () => {
  jest.useFakeTimers();
  try {
    const props = makeProps();
    render(<MemoryRouter><DispatchDetailWorkspace {...props} /></MemoryRouter>);
    await act(async () => {});
    expect(props.api.candidates).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('tab', { name: 'Phân tích điều phối' }));
    act(() => jest.advanceTimersByTime(120000));
    fireEvent.click(screen.getByRole('tab', { name: 'Chọn người chăm sóc' }));
    expect(props.api.candidates).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('tab', { name: 'Phân tích điều phối' }));
    act(() => jest.advanceTimersByTime(1));
    fireEvent.click(screen.getByRole('tab', { name: 'Chọn người chăm sóc' }));
    await act(async () => {});
    expect(props.api.candidates).toHaveBeenCalledTimes(2);
  } finally { jest.useRealTimers(); }
});

test('837: manual refresh and visit/time/mode changes each load the new key', async () => {
  const props = makeProps();
  const view = active => <MemoryRouter><DispatchDetailWorkspace {...props} active={active} /></MemoryRouter>;
  const { rerender } = render(view(props.active));
  await screen.findByRole('radio', { name: /Nguyễn Minh An/ });
  fireEvent.click(screen.getAllByRole('button', { name: 'Kiểm tra lại danh sách' })[0]);
  await waitFor(() => expect(props.api.candidates).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByText('Đang kiểm tra lịch, năng lực và hợp đồng…')).not.toBeInTheDocument());
  const other = { ...props.active, id: '9'.repeat(24) };
  rerender(view(other));
  await waitFor(() => expect(props.api.candidates).toHaveBeenLastCalledWith(other.id, { startAt: other.startAt, mode: 'MANUAL' }));
  const later = { ...other, startAt: '2026-12-02T03:00:00Z' };
  rerender(view(later));
  await waitFor(() => expect(props.api.candidates).toHaveBeenLastCalledWith(later.id, { startAt: later.startAt, mode: 'MANUAL' }));
  rerender(view({ ...later, requestedSitterId: sitterB }));
  await waitFor(() => expect(props.api.candidates).toHaveBeenLastCalledWith(later.id, { startAt: later.startAt, mode: 'REPLACEMENT' }));
  expect(props.api.candidates).toHaveBeenCalledTimes(5);
});

test('shows 0/17 auto vs 13/17 manual divergence, switches tabs via keyboard, and supports non-persisting simulator', async () => {
  render(<MemoryRouter><DispatchDetailWorkspace {...makeProps()} /></MemoryRouter>);
  const dialog = screen.getByRole('dialog');
  expect(await within(dialog).findByText(/Tự động:/)).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Xem so sánh' }));

  const analysis = within(dialog).getByLabelText('So sánh kết quả kiểm tra điều kiện');
  expect(within(analysis).getByText(/0 \/ 17/)).toBeInTheDocument();
  expect(within(analysis).getByText(/13 \/ 17/)).toBeInTheDocument();

  // Weight simulator is collapsed under "Nâng cao" by default
  expect(within(dialog).queryByLabelText('Mô phỏng trọng số chỉ xem trước')).not.toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', { name: /Nâng cao: Mô phỏng trọng số thử nghiệm/ }));
  const simulator = within(dialog).getByLabelText('Mô phỏng trọng số chỉ xem trước');
  expect(within(simulator).getByText(/Tổng trọng số hiện tại:/)).toBeInTheDocument();
  const fitInput = within(simulator).getByLabelText(/Phù hợp dịch vụ/);
  const travelInput = within(simulator).getByLabelText(/Di chuyển/);
  fireEvent.change(fitInput, { target: { value: '40' } });
  fireEvent.change(travelInput, { target: { value: '15' } });
  expect(within(simulator).getByText(/89/)).toBeInTheDocument();

  // Keyboard switching across tabs moves both aria-selected and DOM focus consecutively
  const tabs = within(dialog).getAllByRole('tab');
  tabs[1].focus();
  fireEvent.keyDown(document.activeElement, { key: 'ArrowRight' });
  expect(tabs[2]).toHaveAttribute('aria-selected', 'true');
  expect(tabs[2]).toHaveFocus();
  expect(within(dialog.querySelector('.ddw-history')).getByText(/Bản ghi lịch sử · Chính sách v1/)).toBeVisible();

  fireEvent.keyDown(document.activeElement, { key: 'ArrowRight' });
  expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
  expect(tabs[0]).toHaveFocus();

  fireEvent.keyDown(document.activeElement, { key: 'ArrowLeft' });
  expect(tabs[2]).toHaveAttribute('aria-selected', 'true');
  expect(tabs[2]).toHaveFocus();

  fireEvent.keyDown(document.activeElement, { key: 'Home' });
  expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
  expect(tabs[0]).toHaveFocus();

  fireEvent.keyDown(document.activeElement, { key: 'End' });
  expect(tabs[2]).toHaveAttribute('aria-selected', 'true');
  expect(tabs[2]).toHaveFocus();
});

test('handles malformed timestamps safely across score detail, analysis, and history tabs', async () => {
  const defaults = makeProps();
  const base = makeProps({
    active: {
      ...defaults.active,
      startAt: 'invalid-start',
      endAt: 'invalid-end',
      dispatchReviewAt: 'not-a-date',
      dispatchRanking: {
        at: 'invalid-at',
        minimumRequested: 5,
        eligibleCount: 1,
        invitedCount: 1,
        policyVersion: 1,
        candidates: [{ sitterId: sitterA, displayName: 'Nguyễn Minh An', score: 88, invited: true }]
      },
      latestOffers: [{ sitterId: sitterA, offeredAt: 'invalid-at', state: 'PENDING', deadline: 'bad-deadline' }]
    }
  });
  const baseCandidates = (await base.api.candidates()).data;
  const malformedApi = {
    ...base.api,
    candidates: jest.fn().mockResolvedValue({
      data: {
        ...baseCandidates,
        items: [
          {
            ...baseCandidates.items[0],
            ranking: {
              ...baseCandidates.items[0].ranking,
              evaluatedAt: 'bad-eval-date',
              inputs: { ...baseCandidates.items[0].ranking.inputs, statisticsAsOf: 'bad-stats-date' }
            }
          }
        ],
        evaluation: { ...baseCandidates.evaluation, evaluatedAt: 'bad-eval-date' }
      }
    })
  };
  render(<MemoryRouter><DispatchDetailWorkspace {...base} api={malformedApi} /></MemoryRouter>);
  const dialog = screen.getByRole('dialog');
  expect(await within(dialog).findByLabelText(/Chi tiết điểm của Nguyễn Minh An/)).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', { name: /Cách tính điểm/ }));
  fireEvent.click(within(dialog).getAllByRole('button', { name: 'Công thức & dữ liệu' })[0]);
  fireEvent.click(within(dialog).getByRole('tab', { name: 'Phân tích điều phối' }));
  expect(within(dialog).getByText(/Kiểm tra tự động đã ghi nhận/)).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('tab', { name: 'Lịch sử điều phối' }));
  expect(within(dialog.querySelector('.ddw-history')).getByText(/Xếp hạng tự động gần nhất/)).toBeVisible();
});

test('shows petNames, location, unified time format in dialog summary and customer/pet in direct assign confirm', async () => {
  const defaults = makeProps();
  const props = makeProps({
    active: {
      ...defaults.active,
      serviceName: 'Chăm sóc thú cưng tại nhà',
      petNames: ['Milo'],
      location: 'HOME',
      startAt: '2026-12-10T02:00:00Z',
      endAt: '2026-12-10T03:00:00Z'
    }
  });
  render(<MemoryRouter><DispatchDetailWorkspace {...props} /></MemoryRouter>);
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText('Thứ Năm, 10/12/2026 · 09:00–10:00')).toBeVisible();
  expect(within(dialog).getByText('Milo')).toBeVisible();
  expect(within(dialog).getByText(/Tại nhà · Huyện Thạch Thất/)).toBeVisible();
  expect(within(dialog).queryByText('v4')).not.toBeInTheDocument();

  fireEvent.click(await within(dialog).findByRole('radio', { name: /Nguyễn Minh An/ }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Giao buổi', exact: true }));
  const confirmModal = screen.getByRole('alertdialog');
  expect(within(confirmModal).getByText('Dat Doan')).toBeVisible();
  expect(within(confirmModal).getByText('Milo')).toBeVisible();
});
