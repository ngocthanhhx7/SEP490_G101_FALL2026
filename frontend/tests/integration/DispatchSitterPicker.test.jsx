import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DispatchSitterPicker } from '../../src/pages/staff/DispatchSitterPicker.jsx';
const id = 'a'.repeat(24), blocked = 'b'.repeat(24);
const row = { id: 'c'.repeat(24), startAt: '2026-11-10T02:39:00Z', version: 3 };
function fixture(items = [{ sitterId: id, displayName: 'Sitter mới' }], extra = {}, rowOverrides = {}) {
  const api = {
    candidates: jest.fn().mockResolvedValue({
      data: {
        items,
        blocked: [{ sitterId: blocked, displayName: 'Cần xác minh', reason: 'SERVICE_CAPABILITY_REQUIRED' }],
        ...extra
      }
    }),
    invite: jest.fn().mockResolvedValue({ data: {} })
  };
  const command = { execute: jest.fn(fn => fn('stable-operation-key')) };
  render(<MemoryRouter initialEntries={['/admin/dispatch']}><DispatchSitterPicker row={{ ...row, ...rowOverrides }} api={api} command={command} /></MemoryRouter>);
  return { api, command };
}
test('shows a newcomer, explains blocked profiles and sends an invitation only after selection', async () => {
  const { api } = fixture();
  const invite = screen.getByRole('button', { name: 'Gửi lời mời' }); expect(invite).toBeDisabled();
  fireEvent.click(await screen.findByRole('radio', { name: /Sitter mới/ }));
  expect(api.candidates).toHaveBeenCalledWith(row.id, { startAt: row.startAt, mode: 'MANUAL' });
  expect(screen.queryByText(/Chưa có năng lực dịch vụ đã xác minh/)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Chưa đủ điều kiện (1)' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Chưa đủ điều kiện (1)' }));
  expect(screen.getByText(/Chưa có năng lực dịch vụ đã xác minh/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Mở hồ sơ để xử lý' })).toHaveAttribute('href', '/admin/sitters/' + blocked + '?tab=capability');
  fireEvent.click(screen.getByRole('button', { name: 'Chưa đủ điều kiện (1)' }));
  expect(screen.queryByText(/Chưa có năng lực dịch vụ đã xác minh/)).not.toBeInTheDocument();
  fireEvent.click(invite); await waitFor(() => expect(api.invite).toHaveBeenCalledWith(row.id, row.version, 'stable-operation-key', id, 'INVITE'));
});
test('keeps the workload order supplied by the candidates API', async () => {
  fixture([
    { sitterId: id, displayName: 'Uyên' },
    { sitterId: 'd'.repeat(24), displayName: 'Bình' },
    { sitterId: 'e'.repeat(24), displayName: 'An' }
  ]);
  const people = await screen.findAllByRole('radio');
  expect(people.map(person => person.value)).toEqual([id, 'd'.repeat(24), 'e'.repeat(24)]);
});

test('empty eligible pool hides filters/detail panel, summarizes reasons, offers proposal action for NEEDS_STAFF and drops selection footer prompt', async () => {
  fixture([], {
    diagnostics: { registered: 2, eligible: 0, rejected: { PET_CAPABILITY_MISMATCH: 1, CONTRACT_REQUIRED: 1 } },
    blocked: [
      { sitterId: blocked, displayName: 'Cần xác minh', reason: 'PET_CAPABILITY_MISMATCH' },
      { sitterId: 'd'.repeat(24), displayName: 'Chưa có hợp đồng', reason: 'CONTRACT_REQUIRED' }
    ]
  }, { dispatchState: 'NEEDS_STAFF' });
  await screen.findByText('Chưa có người chăm sóc đủ điều kiện cho khung giờ này');
  expect(screen.getByText(/2 người chưa đạt:/)).toBeInTheDocument();
  expect(screen.queryByLabelText('Tìm người chăm sóc')).not.toBeInTheDocument();
  expect(screen.queryByLabelText(/Chi tiết đánh giá/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Chọn một người chăm sóc từ danh sách/)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Gửi lời mời' })).not.toBeInTheDocument();
  const proposeBtn = screen.getByRole('button', { name: 'Đề xuất lịch hoặc người thay thế' });
  expect(proposeBtn).toBeEnabled();
  fireEvent.click(proposeBtn);
  expect(screen.getByLabelText(/Bắt đầu đề xuất/)).toBeInTheDocument();
});

test('empty eligible pool does not show proposal button when dispatchState is absent', async () => {
  fixture([], {
    diagnostics: { registered: 1, eligible: 0, rejected: { CONTRACT_REQUIRED: 1 } },
    blocked: [{ sitterId: blocked, displayName: 'Chưa có hợp đồng', reason: 'CONTRACT_REQUIRED' }]
  });
  await screen.findByText('Chưa có người chăm sóc đủ điều kiện cho khung giờ này');
  expect(screen.queryByRole('button', { name: 'Đề xuất lịch hoặc người thay thế' })).not.toBeInTheDocument();
});

test('selecting a candidate updates detail panel and detail panel "Chọn người này" button selects candidate', async () => {
  fixture([
    { sitterId: id, displayName: 'Hà Toàn Thời Gian', employmentType: 'FULL_TIME', canAssignDirectly: true },
    { sitterId: blocked, displayName: 'Đức Bán Thời Gian', employmentType: 'PART_TIME', canAssignDirectly: false }
  ]);
  const table = await screen.findByRole('table');
  expect(screen.getByRole('button', { name: 'Gửi lời mời' })).toBeDisabled();

  const detailButtons = within(table).getAllByRole('button', { name: /Xem chi tiết|Đang xem/ });
  fireEvent.click(detailButtons[1]);
  const panel = screen.getByLabelText(/Chi tiết điểm của Đức Bán Thời Gian/);
  fireEvent.click(within(panel).getByRole('button', { name: 'Chọn người này' }));

  expect(screen.getByRole('radio', { name: /Đức Bán Thời Gian/ })).toBeChecked();
  expect(screen.getByRole('button', { name: 'Gửi lời mời' })).toBeEnabled();

  fireEvent.click(screen.getByRole('radio', { name: /Hà Toàn Thời Gian/ }));
  expect(screen.getByLabelText(/Chi tiết điểm của Hà Toàn Thời Gian/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Giao buổi' })).toBeEnabled();
});

test('a replacement sends a customer proposal and never directly invites the alternate sitter', async () => {
  const api = { candidates: jest.fn().mockResolvedValue({ data: { items: [{ sitterId: id, displayName: 'Người thay thế' }] } }),
    propose: jest.fn().mockResolvedValue({ data: { id: 'proposal' } }), invite: jest.fn() };
  const command = { execute: jest.fn(fn => fn('replacement-operation-key')) }, onProposed = jest.fn();
  render(<MemoryRouter><DispatchSitterPicker row={{ ...row, requestedSitterId: blocked }} api={api} command={command} onProposed={onProposed} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('radio', { name: /Người thay thế/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Gửi đề xuất đổi người cho khách' }));
  await waitFor(() => expect(api.propose).toHaveBeenCalledWith(row.id,
    { expectedVersion: row.version, startAt: row.startAt, sitterId: id }, 'replacement-operation-key'));
  expect(api.invite).not.toHaveBeenCalled();
  expect(onProposed).toHaveBeenCalledWith({ id: 'proposal' });
});

test('manual full-time candidate requires explicit confirmation before DIRECT_ASSIGN commit', async () => {
  const { api } = fixture([{ sitterId: id, displayName: 'Full-time sitter', employmentType: 'FULL_TIME', canAssignDirectly: true }]);
  fireEvent.click(await screen.findByRole('radio', { name: /Full-time sitter/ }));
  expect(within(screen.getByRole('table')).getByText(/Toàn thời gian · Giao buổi trực tiếp/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Giao buổi' }));
  const confirmModal = screen.getByRole('alertdialog');
  expect(api.invite).not.toHaveBeenCalled();
  fireEvent.click(within(confirmModal).getByRole('button', { name: 'Hủy' }));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  expect(api.invite).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Giao buổi' }));
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Xác nhận giao buổi' }));
  await waitFor(() => expect(api.invite).toHaveBeenCalledWith(row.id, row.version, 'stable-operation-key', id, 'DIRECT_ASSIGN'));
});

test('manual part-time and outside-hours candidates retain invitation action', async () => {
  fixture([{ sitterId: id, displayName: 'Part-time sitter', employmentType: 'PART_TIME', canAssignDirectly: false },
    { sitterId: blocked, displayName: 'Full-time outside', employmentType: 'FULL_TIME', canAssignDirectly: false }]);
  fireEvent.click(await screen.findByRole('radio', { name: /Part-time sitter/ }));
  const table = screen.getByRole('table');
  expect(within(table).getByText(/Bán thời gian · Gửi lời mời/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Gửi lời mời' })).toBeEnabled();
  fireEvent.click(screen.getByRole('radio', { name: /Full-time outside/ }));
  expect(within(table).getByText(/Toàn thời gian · Gửi lời mời/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Gửi lời mời' })).toBeEnabled();
});

test('requestedSitterId separates designatedSitter actions from replacement customer proposals', async () => {
  const designatedId = blocked, replacementId = id;
  const api = {
    candidates: jest.fn().mockResolvedValue({ data: {
      designatedSitter: { sitterId: designatedId, displayName: 'Người được chỉ định', employmentType: 'FULL_TIME', canAssignDirectly: true },
      items: [{ sitterId: replacementId, displayName: 'Người thay thế', canAssignDirectly: false }]
    } }),
    propose: jest.fn().mockResolvedValue({ data: { id: 'proposal' } }),
    invite: jest.fn().mockResolvedValue({ data: { state: 'ASSIGNED' } })
  };
  const command = { execute: jest.fn(fn => fn('directed-action-key')) }, onProposed = jest.fn();
  render(<MemoryRouter><DispatchSitterPicker row={{ ...row, requestedSitterId: designatedId }} api={api} command={command} onProposed={onProposed} /></MemoryRouter>);
  const designatedRegion = await screen.findByRole('region', { name: 'Người chăm sóc khách đã chọn' });
  expect(within(designatedRegion).getByText(/Toàn thời gian · Giao buổi trực tiếp/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Giao buổi' }));
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Xác nhận giao buổi' }));
  await waitFor(() => expect(api.invite).toHaveBeenCalledWith(row.id, row.version, 'directed-action-key', designatedId, 'DIRECT_ASSIGN'));

  fireEvent.click(screen.getByRole('radio', { name: /Người thay thế/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Gửi đề xuất đổi người cho khách' }));
  await waitFor(() => expect(api.propose).toHaveBeenCalledWith(row.id,
    { expectedVersion: row.version, startAt: row.startAt, sitterId: replacementId }, 'directed-action-key'));
  expect(onProposed).toHaveBeenCalledWith({ id: 'proposal' });
});

test('requestedSitterId outside hours shows Gửi lời mời for designatedSitter and reloads after ACTION_CHANGED', async () => {
  const designatedId = blocked;
  const api = {
    candidates: jest.fn()
      .mockResolvedValueOnce({ data: { designatedSitter: { sitterId: designatedId, displayName: 'Chỉ định ngoài giờ', employmentType: 'FULL_TIME', canAssignDirectly: false }, items: [] } })
      .mockResolvedValueOnce({ data: { designatedSitter: { sitterId: designatedId, displayName: 'Chỉ định ngoài giờ', employmentType: 'FULL_TIME', canAssignDirectly: true }, items: [] } }),
    invite: jest.fn().mockRejectedValueOnce({ status: 409, code: 'ACTION_CHANGED' })
  };
  const command = { execute: jest.fn(fn => Promise.resolve().then(() => fn('key')).catch(() => {})) };
  render(<MemoryRouter><DispatchSitterPicker row={{ ...row, requestedSitterId: designatedId }} api={api} command={command} /></MemoryRouter>);
  const btn = await screen.findByRole('button', { name: 'Gửi lời mời' });
  fireEvent.click(btn);
  await waitFor(() => expect(api.invite).toHaveBeenCalledWith(row.id, row.version, 'key', designatedId, 'INVITE'));
  await waitFor(() => expect(api.candidates).toHaveBeenCalledTimes(2));
  expect(await screen.findByRole('button', { name: 'Giao buổi' })).toBeInTheDocument();
});

test('displays SCORED 5-factor breakdown with cold-start note and UNAVAILABLE reason without showing 0 score', async () => {
  const scoredId = '1'.repeat(24);
  const unavailId = '2'.repeat(24);
  fixture([
    {
      sitterId: scoredId,
      displayName: 'Nguyễn Minh An',
      employmentType: 'FULL_TIME',
      canAssignDirectly: true,
      eligibility: { mode: 'MANUAL', eligible: true, action: 'DIRECT_ASSIGN' },
      ranking: {
        status: 'SCORED',
        score: 84.5,
        rawScore: 84.5,
        rank: 1,
        confidence: 'LIMITED_HISTORY',
        publicRating: null,
        ratingCount: 0,
        policyVersion: 2,
        modelVersion: null,
        evaluatedAt: '2026-11-10T01:00:00.000Z',
        breakdown: [
          { key: 'fit', normalized: 0.5, weight: 30, maximum: 30, points: 15, explanation: 'Fit explanation' },
          { key: 'travel', normalized: 0.8, weight: 25, maximum: 25, points: 20, explanation: 'Travel explanation' },
          { key: 'quality', normalized: 0.875, weight: 20, maximum: 20, points: 17.5, explanation: 'Quality explanation' },
          { key: 'reliability', normalized: 0.94, weight: 15, maximum: 15, points: 14.1, explanation: 'Reliability explanation' },
          { key: 'workload', normalized: 0.9, weight: 10, maximum: 10, points: 9, explanation: 'Workload explanation' }
        ],
        inputs: {
          similarVisits: 5,
          petHistoryCounts: [1],
          minPetHistoryCount: 1,
          extraTravelMinutes: 12,
          busyMinutes: 48,
          ratingSum: 0,
          ratingCount: 0,
          publicRating: null,
          completed: 0,
          faults: 0,
          onTime: 0,
          late: 0,
          statisticsAsOf: '2026-11-10T01:00:00.000Z',
          statisticsSource: 'VERIFIED_VISIT_OUTCOMES',
          windows: { experienceDays: 180, reliabilityDays: 90 }
        }
      }
    },
    {
      sitterId: unavailId,
      displayName: 'Trần Bảo Thiếu Điểm Xuất Phát',
      employmentType: 'PART_TIME',
      canAssignDirectly: false,
      eligibility: { mode: 'MANUAL', eligible: true, action: 'INVITE' },
      ranking: {
        status: 'UNAVAILABLE',
        score: null,
        rank: null,
        unavailableReason: 'DAY_ORIGIN_MISSING',
        policyVersion: 2,
        modelVersion: null,
        evaluatedAt: '2026-11-10T01:00:00.000Z',
        breakdown: [],
        inputs: null
      }
    }
  ], {
    evaluation: {
      mode: 'MANUAL',
      visitVersion: 3,
      rankingStatus: 'PARTIAL',
      policyVersion: 2,
      modelVersion: null,
      evaluatedAt: '2026-11-10T01:00:00.000Z'
    }
  });

  const table = await screen.findByRole('table');
  expect(within(table).getByText('84,5 / 100')).toBeInTheDocument();
  expect(screen.getAllByText(/Chính sách v2/).length).toBeGreaterThanOrEqual(1);
  expect(screen.queryByText(/^0 \/ 100$/)).not.toBeInTheDocument();

  const detailButtons = within(table).getAllByRole('button', { name: /Xem chi tiết|Đang xem/ });
  fireEvent.click(detailButtons[0]);
  const panel = screen.getByLabelText(/Chi tiết điểm của Nguyễn Minh An/);
  fireEvent.click(within(panel).getByRole('button', { name: /Cách tính điểm/ }));
  expect(within(panel).getByText('Chấm điểm trọng số (không dùng mô hình ML)', { exact: false })).toBeInTheDocument();
  const formulaBtn = within(panel).getAllByRole('button', { name: 'Công thức & dữ liệu' })[2];
  fireEvent.click(formulaBtn);
  expect(within(panel).getByText(/0 lượt \(chưa hiển thị sao công khai\)/)).toBeInTheDocument();

  fireEvent.click(within(table).getAllByRole('button', { name: /Xem chi tiết/ })[0]);
  const unavailPanel = screen.getByLabelText(/Chi tiết điểm của Trần Bảo Thiếu Điểm Xuất Phát/);
  expect(within(unavailPanel).getAllByText('Chưa tính được điểm').length).toBeGreaterThanOrEqual(1);
  expect(within(unavailPanel).getAllByText(/Chưa khai báo điểm xuất phát trong ngày/).length).toBeGreaterThanOrEqual(1);
});

test('explains fit = 0 clearly when an eligible candidate has no prior matching visits', async () => {
  fixture([
    {
      sitterId: id,
      displayName: 'Nguyễn Thu Hà',
      employmentType: 'FULL_TIME',
      canAssignDirectly: true,
      ranking: {
        status: 'SCORED',
        score: 46.4,
        rank: 1,
        confidence: 'LIMITED_HISTORY',
        breakdown: [
          { key: 'fit', normalized: 0, weight: 30, maximum: 30, points: 0 },
          { key: 'travel', normalized: 0.28, weight: 25, maximum: 25, points: 7.1 },
          { key: 'quality', normalized: 0.88, weight: 20, maximum: 20, points: 17.5 },
          { key: 'reliability', normalized: 0.93, weight: 15, maximum: 15, points: 14 },
          { key: 'workload', normalized: 0.79, weight: 10, maximum: 10, points: 7.9 }
        ]
      }
    }
  ]);
  const panel = await screen.findByLabelText(/Chi tiết điểm của Nguyễn Thu Hà/);
  expect(within(panel).getByText('Đã đạt điều kiện dịch vụ & thú cưng; điểm 0 vì chưa có lượt hoàn thành trước đây.')).toBeVisible();
});

test('900-1080 px: desktop table without side panel never reports "Đang xem" and opens the detail on click', async () => {
  const originalMatchMedia = window.matchMedia;
  window.matchMedia = jest.fn().mockImplementation(query => ({
    // Simulate a 1000 px viewport: stacked detail (<= 1080) but not the compact card list (<= 899).
    matches: query.includes('1080px'),
    media: query,
    onchange: null,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    addListener: jest.fn(),
    removeListener: jest.fn(),
    dispatchEvent: jest.fn()
  }));
  try {
    fixture([
      { sitterId: id, displayName: 'Nguyễn Thu Hà', employmentType: 'FULL_TIME', canAssignDirectly: true },
      { sitterId: blocked, displayName: 'Trần Minh Đức', employmentType: 'PART_TIME', canAssignDirectly: false }
    ]);
    const table = await screen.findByRole('table');
    const detailBtns = within(table).getAllByRole('button', { name: 'Xem chi tiết' });
    expect(detailBtns).toHaveLength(2);
    expect(within(table).queryByRole('button', { name: 'Đang xem' })).not.toBeInTheDocument();
    detailBtns.forEach(button => expect(button).not.toHaveAttribute('aria-pressed'));

    fireEvent.click(detailBtns[1]);
    expect(screen.getByLabelText(/Chi tiết điểm của Trần Minh Đức/)).toBeInTheDocument();
  } finally {
    window.matchMedia = originalMatchMedia;
  }
});

test('stacked mobile view always labels card actions "Xem chi tiết" and detail sheet selects with "Chọn người này" -> "Đã chọn"', async () => {
  const originalMatchMedia = window.matchMedia;
  window.matchMedia = jest.fn().mockImplementation(query => ({
    matches: query.includes('max-width'),
    media: query,
    onchange: null,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    addListener: jest.fn(),
    removeListener: jest.fn(),
    dispatchEvent: jest.fn()
  }));
  try {
    fixture([
      { sitterId: id, displayName: 'Nguyễn Thu Hà', employmentType: 'FULL_TIME', canAssignDirectly: true },
      { sitterId: blocked, displayName: 'Trần Minh Đức', employmentType: 'PART_TIME', canAssignDirectly: false }
    ]);
    const list = await screen.findByRole('list', { name: 'Danh sách người chăm sóc' });
    const detailBtns = within(list).getAllByRole('button', { name: 'Xem chi tiết' });
    expect(detailBtns).toHaveLength(2);
    expect(within(list).queryByRole('button', { name: 'Đang xem' })).not.toBeInTheDocument();

    fireEvent.click(detailBtns[1]);
    const panel = screen.getByLabelText(/Chi tiết điểm của Trần Minh Đức/);
    fireEvent.click(within(panel).getByRole('button', { name: 'Chọn người này' }));
    expect(within(panel).getByText('Đã chọn')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Gửi lời mời' })).toBeEnabled();
  } finally {
    window.matchMedia = originalMatchMedia;
  }
});

test('direct assign confirmation dialog traps focus, handles Escape locally, and restores focus to trigger', async () => {
  const outerKeyDown = jest.fn();
  const command = { execute: jest.fn(fn => fn('trap-op-key')) };
  const api = {
    candidates: jest.fn().mockResolvedValue({
      data: {
        items: [{ sitterId: id, displayName: 'Full-time trapped', employmentType: 'FULL_TIME', canAssignDirectly: true }],
        blocked: []
      }
    }),
    invite: jest.fn().mockResolvedValue({ data: {} })
  };
  render(
    <MemoryRouter initialEntries={['/admin/dispatch']}>
      <div onKeyDown={outerKeyDown}>
        <DispatchSitterPicker row={row} api={api} command={command} />
      </div>
    </MemoryRouter>
  );
  fireEvent.click(await screen.findByRole('radio', { name: /Full-time trapped/ }));
  const triggerBtn = screen.getByRole('button', { name: 'Giao buổi' });
  triggerBtn.focus();
  fireEvent.click(triggerBtn);

  const confirmDialog = screen.getByRole('alertdialog');
  const cancelBtn = within(confirmDialog).getByRole('button', { name: 'Hủy' });
  const confirmBtn = within(confirmDialog).getByRole('button', { name: 'Xác nhận giao buổi' });
  expect(cancelBtn).toHaveFocus();

  fireEvent.keyDown(document.activeElement, { key: 'Tab' });
  expect(confirmBtn).toHaveFocus();
  fireEvent.keyDown(document.activeElement, { key: 'Tab' });
  expect(cancelBtn).toHaveFocus();
  fireEvent.keyDown(document.activeElement, { key: 'Tab', shiftKey: true });
  expect(confirmBtn).toHaveFocus();

  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  expect(outerKeyDown).not.toHaveBeenCalled();
  expect(triggerBtn).toHaveFocus();
});
