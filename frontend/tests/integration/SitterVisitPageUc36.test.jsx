import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SitterVisitPage } from '../../src/pages/sitter/SitterVisitPage.jsx';
import { VisitExecution } from '../../src/pages/sitter/VisitExecution.jsx';

afterEach(cleanup);

const VISIT_ID = '507f1f77bcf86cd799439011';

function buildCareResponse(overrides = {}) {
  return {
    data: {
      visitId: VISIT_ID,
      version: 'a'.repeat(64),
      capturedAt: '2026-12-10T01:00:00.000Z',
      acknowledged: true,
      accessOpensAt: '2026-12-10T01:00:00.000Z',
      accessExpiresAt: null,
      pets: [
        {
          id: 'pet-1',
          name: 'Milo',
          species: 'DOG',
          breedName: 'Poodle tiêu chuẩn',
          weightKg: 8,
          ageMonths: 24,
          sex: 'MALE',
          traits: [],
          careProfile: {
            allergies: { status: 'KNOWN', value: 'Dị ứng thịt gà' },
            health: { status: 'KNOWN', value: 'Nhạy cảm tiếng ồn' },
            handling: { status: 'UNKNOWN' }
          }
        }
      ],
      traitCatalog: [],
      careInstructions: {
        version: 1,
        confirmedAt: '2026-12-10T01:00:00.000Z',
        acknowledgedAt: '2026-12-10T01:15:00.000Z',
        requiresAcknowledgement: false,
        pets: [{ petId: 'pet-1', name: 'Milo', feeding: 'Ăn hạt', medicine: '', behavior: 'Hiền' }],
        tasks: []
      },
      ...overrides
    }
  };
}

function renderVisit(api) {
  return render(
    <MemoryRouter initialEntries={[`/sitter/visits/${VISIT_ID}`]}>
      <Routes>
        <Route path="/sitter/visits/:visitId" element={<SitterVisitPage api={api} visitId={VISIT_ID} />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('UC-36 SitterVisitPage UI improvements (#840)', () => {
  test('renders time range, customer/area metadata, pet summary with breed and careProfile alerts, and header address in ASSIGNED & IN_PROGRESS without duplication', async () => {
    const startAt = '2026-12-10T02:00:00.000Z';
    const endAt = '2026-12-10T03:30:00.000Z';
    let state = 'ASSIGNED';
    const api = {
      assignedVisitSummary: jest.fn(async () => ({
        data: {
          visitId: VISIT_ID,
          state,
          startAt,
          endAt,
          location: 'HOME',
          serviceName: 'Chăm sóc tại nhà',
          serviceAddress: '12 Bà Triệu, Hai Bà Trưng, Hà Nội',
          customerDisplayName: 'Nguyễn Minh Anh',
          serverNow: '2026-12-10T01:45:00.000Z',
          addressContact: { name: 'Trần Mai', phone: '0900000001' },
          serviceAreaLabel: 'Quận Hai Bà Trưng',
          handoverPending: false
        }
      })),
      care: jest.fn(async () => buildCareResponse()),
      accessNotes: jest.fn().mockResolvedValue({ data: { visitId: VISIT_ID, privateAccessNotes: 'Cổng số 2', expiresAt: null } }),
      execution: jest.fn(async () => ({
        data: {
          visitId: VISIT_ID,
          version: 2,
          state,
          startAt,
          endAt,
          serverNow: '2026-12-10T01:45:00.000Z',
          checkInOpensAt: '2026-12-10T01:30:00.000Z',
          checkInClosesAt: endAt,
          checkOutClosesAt: '2026-12-10T05:30:00.000Z',
          checklistSaved: false,
          checklistItemIds: ['service-scope'],
          checklistItems: [{ itemId: 'service-scope', label: 'Cho ăn và dọn khay', required: true }],
          checklist: [],
          evidence: [],
          workflow: {
            mode: 'VERSIONED',
            title: 'Quy trình chăm sóc',
            revision: 1,
            completed: 0,
            total: 1,
            tasks: [
              {
                taskKey: 't1',
                status: 'PENDING',
                petId: 'pet-1',
                petName: 'Milo',
                evidence: [],
                values: {},
                step: { title: 'Vệ sinh khay ăn', phase: 'EXECUTION', required: true, photoSlots: [], fields: [] }
              }
            ]
          }
        }
      })),
      travel: jest.fn().mockResolvedValue({ data: { available: false } })
    };

    const { rerender, container } = renderVisit(api);

    expect(await screen.findByText('09:00 – 10:30 · 10/12/2026 · Giờ Việt Nam')).toBeVisible();
    expect(container.querySelector('.sitter-workspace__visit-head .sitter-visit-card__status')).toHaveTextContent('Đã nhận');
    expect(screen.getByText('Khách: Nguyễn Minh Anh · Khu vực: Quận Hai Bà Trưng')).toBeVisible();
    expect(screen.getByText(/Trần Mai/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Gọi 0900000001' })).toHaveAttribute('href', 'tel:0900000001');
    expect(await screen.findByText('Milo · Chó · Poodle tiêu chuẩn · 8 kg')).toBeVisible();
    expect(screen.getByText('Dị ứng: Dị ứng thịt gà')).toBeVisible();
    expect(screen.getByText('Sức khỏe: Nhạy cảm tiếng ồn')).toBeVisible();
    expect(screen.queryByText(/Hành vi:/)).not.toBeInTheDocument();
    expect(screen.getAllByText('12 Bà Triệu, Hai Bà Trưng, Hà Nội')).toHaveLength(1);
    expect(screen.getAllByRole('link', { name: 'Chỉ đường bằng Google Maps' })).toHaveLength(1);

    state = 'IN_PROGRESS';
    rerender(
      <MemoryRouter initialEntries={[`/sitter/visits/${VISIT_ID}`]}>
        <Routes>
          <Route path="/sitter/visits/:visitId" element={<SitterVisitPage key="in-progress" api={api} visitId={VISIT_ID} />} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByText('12 Bà Triệu, Hai Bà Trưng, Hà Nội')).toBeVisible();
    expect(await screen.findByText('Bước tiếp theo: Thực hiện: Vệ sinh khay ăn (còn 1 bước chăm sóc)')).toBeVisible();
    expect(container.querySelector('.sitter-workspace__visit-head .sitter-visit-card__status')).toHaveTextContent('Đang làm');
    fireEvent.click(screen.getByRole('button', { name: 'Hướng dẫn chăm sóc' }));
    expect(await screen.findByRole('region', { name: 'Hướng dẫn chăm sóc' })).toBeVisible();
    expect(screen.getAllByText('12 Bà Triệu, Hai Bà Trưng, Hà Nội')).toHaveLength(1);
    expect(screen.getAllByRole('link', { name: 'Chỉ đường bằng Google Maps' })).toHaveLength(1);
  });

  test('omits null customerDisplayName or serviceAreaLabel cleanly', async () => {
    const startAt = '2026-12-10T02:00:00.000Z';
    const endAt = '2026-12-10T03:00:00.000Z';
    const api = {
      assignedVisitSummary: jest.fn().mockResolvedValue({
        data: {
          visitId: VISIT_ID,
          state: 'ASSIGNED',
          startAt,
          endAt,
          location: 'FACILITY',
          serviceName: 'Tắm và chải lông',
          serviceAddress: 'Cơ sở 1',
          customerDisplayName: null,
          serviceAreaLabel: 'Quận Cầu Giấy',
          handoverPending: false
        }
      }),
      care: jest.fn().mockResolvedValue(buildCareResponse()),
      execution: jest.fn().mockResolvedValue({ data: null }),
      travel: jest.fn().mockResolvedValue({ data: { available: false } })
    };
    renderVisit(api);
    expect(await screen.findByText('Khu vực: Quận Cầu Giấy')).toBeVisible();
    expect(screen.queryByText(/Khách:/)).not.toBeInTheDocument();
  });

  test.each([
    [
      'chưa tới giờ check-in',
      {
        startAt: '2026-12-10T03:00:00.000Z',
        endAt: '2026-12-10T04:00:00.000Z',
        serverNow: '2026-12-10T02:00:00.000Z',
        checkInOpensAt: '2026-12-10T02:30:00.000Z'
      },
      { acknowledged: true, pendingAck: false },
      'Có thể check-in từ 09:30.'
    ],
    [
      'quá giờ check-in',
      {
        startAt: '2026-12-10T02:00:00.000Z',
        endAt: '2026-12-10T03:00:00.000Z',
        serverNow: '2026-12-10T03:05:00.000Z',
        checkInOpensAt: '2026-12-10T01:30:00.000Z',
        checkInClosesAt: '2026-12-10T03:00:00.000Z'
      },
      { acknowledged: true, pendingAck: false },
      'Đã quá thời gian check-in. Liên hệ hỗ trợ công việc.'
    ],
    [
      'chưa xác nhận hồ sơ chăm sóc lần đầu',
      {
        startAt: '2026-12-10T02:00:00.000Z',
        endAt: '2026-12-10T03:00:00.000Z',
        serverNow: '2026-12-10T01:45:00.000Z',
        checkInOpensAt: '2026-12-10T01:30:00.000Z'
      },
      { acknowledged: false, requiresAcknowledgement: false },
      'Hãy đọc và bấm Xác nhận đã đọc hồ sơ trước khi check-in.'
    ],
    [
      'chưa xác nhận hướng dẫn mới',
      {
        startAt: '2026-12-10T02:00:00.000Z',
        endAt: '2026-12-10T03:00:00.000Z',
        serverNow: '2026-12-10T01:45:00.000Z',
        checkInOpensAt: '2026-12-10T01:30:00.000Z'
      },
      { acknowledged: false, requiresAcknowledgement: true },
      'Hãy đọc và xác nhận hướng dẫn chăm sóc mới trước khi check-in.'
    ],
    [
      'chưa xác nhận bàn giao',
      {
        startAt: '2026-12-10T02:00:00.000Z',
        endAt: '2026-12-10T03:00:00.000Z',
        serverNow: '2026-12-10T01:45:00.000Z',
        checkInOpensAt: '2026-12-10T01:30:00.000Z',
        handoverPending: true
      },
      { acknowledged: true },
      'Hãy xác nhận bàn giao ở thông báo bên dưới trước khi check-in.'
    ]
  ])('explains disabled Check-in reason via aria-describedby when %s', async (_label, summaryOverrides, careOverrides, expectedReason) => {
    const api = {
      assignedVisitSummary: jest.fn().mockResolvedValue({
        data: {
          visitId: VISIT_ID,
          state: 'ASSIGNED',
          location: 'HOME',
          serviceName: 'Chăm sóc tại nhà',
          serviceAddress: '12 Bà Triệu',
          handoverPending: false,
          ...summaryOverrides
        }
      }),
      care: jest.fn().mockResolvedValue(
        buildCareResponse({
          acknowledged: careOverrides.acknowledged ?? true,
          careInstructions: {
            version: 2,
            confirmedAt: '2026-12-10T01:00:00.000Z',
            requiresAcknowledgement: Boolean(careOverrides.requiresAcknowledgement),
            pets: [],
            tasks: []
          }
        })
      ),
      execution: jest.fn().mockResolvedValue({ data: null }),
      travel: jest.fn().mockResolvedValue({ data: { available: false } })
    };

    renderVisit(api);
    const checkInBtn = await screen.findByRole('button', { name: 'Check-in' });
    await waitFor(() => expect(checkInBtn).toBeDisabled());
    const describedId = checkInBtn.getAttribute('aria-describedby');
    expect(describedId).toBe('sitter-check-in-reason');
    expect(document.getElementById(describedId)).toHaveTextContent(expectedReason);
  });

  test('the header Check-in button opens the camera with that same tap', async () => {
    const api = {
      assignedVisitSummary: jest.fn().mockResolvedValue({
        data: { visitId: VISIT_ID, state: 'ASSIGNED', location: 'HOME', serviceName: 'Chăm sóc tại nhà', handoverPending: false }
      }),
      care: jest.fn().mockResolvedValue(buildCareResponse()),
      execution: jest.fn().mockResolvedValue({ data: { visitId: VISIT_ID, version: 1, state: 'ASSIGNED', checklistItemIds: [], checklist: [] } }),
      travel: jest.fn().mockResolvedValue({ data: { available: false } }),
      uploadEvidence: jest.fn()
    };
    renderVisit(api);
    const camera = await screen.findByLabelText('Chụp hoặc chọn ảnh');
    const open = jest.spyOn(camera, 'click').mockImplementation(() => {});
    const headerButton = await screen.findByRole('button', { name: 'Check-in' });
    await waitFor(() => expect(headerButton).toBeEnabled());
    fireEvent.click(headerButton);
    expect(open).toHaveBeenCalledTimes(1);
  });

  test('renders consistent HH:mm · dd/mm/yyyy in AssignedCare and supports retry when care load fails', async () => {
    const api = {
      assignedVisitSummary: jest.fn().mockResolvedValue({
        data: {
          visitId: VISIT_ID,
          state: 'ASSIGNED',
          startAt: '2026-12-10T02:00:00.000Z',
          endAt: '2026-12-10T03:00:00.000Z',
          location: 'HOME',
          serviceName: 'Chăm sóc tại nhà',
          serviceAddress: '12 Bà Triệu',
          handoverPending: false
        }
      }),
      care: jest
        .fn()
        .mockRejectedValueOnce({ code: 'NETWORK_ERROR' })
        .mockResolvedValueOnce(buildCareResponse()),
      execution: jest.fn().mockResolvedValue({
        data: {
          visitId: VISIT_ID,
          version: 1,
          state: 'ASSIGNED',
          startAt: '2026-12-10T02:00:00.000Z',
          endAt: '2026-12-10T03:00:00.000Z',
          checklistItemIds: [],
          checklist: []
        }
      }),
      uploadEvidence: jest.fn(),
      travel: jest.fn().mockResolvedValue({ data: { available: false } })
    };

    renderVisit(api);
    const careHeading = await screen.findByRole('heading', { name: 'Hồ sơ chưa khả dụng cho ca này.' });
    expect(careHeading.closest('[role="alert"]')).toBeVisible();
    const retryBtn = screen.getByRole('button', { name: 'Tải lại hồ sơ' });
    fireEvent.click(retryBtn);

    expect(await screen.findByText(/Khách xác nhận: 08:00 · 10\/12\/2026/)).toBeVisible();
    expect(screen.getByText(/Đã đọc lúc 08:15 · 10\/12\/2026/)).toBeVisible();
  });

  test('VisitExecution stage tabs link tab-tabpanel ARIA attributes and navigate via ArrowRight/ArrowLeft/Home/End', async () => {
    const api = {
      execution: jest.fn().mockResolvedValue({
        data: {
          visitId: VISIT_ID,
          version: 3,
          state: 'IN_PROGRESS',
          startAt: '2026-12-10T02:00:00.000Z',
          endAt: '2026-12-10T03:00:00.000Z',
          checklistItemIds: ['service-scope'],
          checklistItems: [{ itemId: 'service-scope', label: 'Dịch vụ', required: true }],
          checklist: []
        }
      })
    };

    render(<VisitExecution api={api} visitId={VISIT_ID} />);
    const checkoutTab = await screen.findByRole('tab', { name: 'Check-out' });
    const checkInTab = screen.getByRole('tab', { name: 'Đã check-in' });
    const executionTab = screen.getByRole('tab', { name: 'Chăm sóc' });

    expect(checkoutTab).toHaveAttribute('aria-selected', 'true');
    expect(checkoutTab).toHaveAttribute('tabindex', '0');
    expect(checkInTab).toHaveAttribute('tabindex', '-1');
    expect(executionTab).toHaveAttribute('tabindex', '-1');

    const panel = screen.getByRole('tabpanel');
    expect(panel).toHaveAttribute('id', checkoutTab.getAttribute('aria-controls'));
    expect(panel).toHaveAttribute('aria-labelledby', checkoutTab.getAttribute('id'));

    checkoutTab.focus();
    fireEvent.keyDown(checkoutTab, { key: 'ArrowLeft' });
    expect(executionTab).toHaveAttribute('aria-selected', 'true');
    expect(executionTab).toHaveFocus();
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', executionTab.getAttribute('id'));

    fireEvent.keyDown(executionTab, { key: 'ArrowRight' });
    expect(checkoutTab).toHaveAttribute('aria-selected', 'true');
    expect(checkoutTab).toHaveFocus();

    fireEvent.keyDown(checkoutTab, { key: 'Home' });
    expect(checkInTab).toHaveAttribute('aria-selected', 'true');
    expect(checkInTab).toHaveFocus();

    fireEvent.keyDown(checkInTab, { key: 'End' });
    expect(checkoutTab).toHaveAttribute('aria-selected', 'true');
    expect(checkoutTab).toHaveFocus();
  });

  test('allows withdrawal before startAt and locks it from startAt with aria-describedby guidance without reload', async () => {
    jest.useFakeTimers();
    try {
      const startAt = '2026-12-10T02:00:00.000Z';
      const endAt = '2026-12-10T03:00:00.000Z';
      const serverNow = '2026-12-10T01:59:50.000Z';
      const api = {
        assignedVisitSummary: jest.fn().mockResolvedValue({
          data: {
            visitId: VISIT_ID,
            state: 'ASSIGNED',
            startAt,
            endAt,
            location: 'HOME',
            serviceName: 'Chăm sóc tại nhà',
            serviceAddress: '12 Bà Triệu',
            handoverPending: false,
            withdrawalPending: false
          },
          meta: { serverNow }
        }),
        care: jest.fn().mockResolvedValue(buildCareResponse()),
        execution: jest.fn().mockResolvedValue({ data: null }),
        travel: jest.fn().mockResolvedValue({ data: { available: false } })
      };

      renderVisit(api);
      const withdrawBtn = await screen.findByRole('button', { name: 'Rút khỏi buổi' });
      expect(withdrawBtn).toBeEnabled();
      expect(withdrawBtn).not.toHaveAttribute('aria-describedby');

      await act(async () => {
        jest.advanceTimersByTime(15000);
      });

      expect(withdrawBtn).toBeDisabled();
      const describedId = withdrawBtn.getAttribute('aria-describedby');
      expect(describedId).toBe('sitter-withdrawal-closed-reason');
      expect(document.getElementById(describedId)).toHaveTextContent(
        'Đã đến giờ bắt đầu buổi, không thể rút. Cần hỗ trợ, hãy dùng Báo sự cố hoặc Hỗ trợ công việc.'
      );
    } finally {
      jest.useRealTimers();
    }
  });

  test('locks withdrawal immediately when opening from startAt and keeps Đã gửi yêu cầu when withdrawalPending is true', async () => {
    const startAt = '2026-12-10T02:00:00.000Z';
    const endAt = '2026-12-10T03:00:00.000Z';
    const baseSummary = {
      visitId: VISIT_ID,
      state: 'ASSIGNED',
      startAt,
      endAt,
      location: 'HOME',
      serviceName: 'Chăm sóc tại nhà',
      serviceAddress: '12 Bà Triệu',
      handoverPending: false
    };
    const atStartApi = {
      assignedVisitSummary: jest.fn().mockResolvedValue({
        data: { ...baseSummary, withdrawalPending: false },
        meta: { serverNow: startAt }
      }),
      care: jest.fn().mockResolvedValue(buildCareResponse()),
      execution: jest.fn().mockResolvedValue({ data: null }),
      travel: jest.fn().mockResolvedValue({ data: { available: false } })
    };

    const { unmount } = renderVisit(atStartApi);
    const withdrawBtn = await screen.findByRole('button', { name: 'Rút khỏi buổi' });
    expect(withdrawBtn).toBeDisabled();
    expect(withdrawBtn).toHaveAttribute('aria-describedby', 'sitter-withdrawal-closed-reason');
    expect(document.getElementById('sitter-withdrawal-closed-reason')).toHaveTextContent(
      'Đã đến giờ bắt đầu buổi, không thể rút. Cần hỗ trợ, hãy dùng Báo sự cố hoặc Hỗ trợ công việc.'
    );
    unmount();

    const pendingApi = {
      assignedVisitSummary: jest.fn().mockResolvedValue({
        data: { ...baseSummary, withdrawalPending: true },
        meta: { serverNow: '2026-12-10T02:05:00.000Z' }
      }),
      care: jest.fn().mockResolvedValue(buildCareResponse()),
      execution: jest.fn().mockResolvedValue({ data: null }),
      travel: jest.fn().mockResolvedValue({ data: { available: false } })
    };

    renderVisit(pendingApi);
    const sentBtn = await screen.findByRole('button', { name: 'Đã gửi yêu cầu' });
    expect(sentBtn).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Rút khỏi buổi' })).not.toBeInTheDocument();
  });

  test('renders full pet profile safely without crashing when careProfile is missing on a pet snapshot', async () => {
    const api = {
      assignedVisitSummary: jest.fn().mockResolvedValue({
        data: {
          visitId: VISIT_ID,
          state: 'ASSIGNED',
          startAt: '2026-12-10T02:00:00.000Z',
          endAt: '2026-12-10T03:00:00.000Z',
          location: 'HOME',
          serviceName: 'Chăm sóc tại nhà',
          serviceAddress: '12 Bà Triệu',
          handoverPending: false
        }
      }),
      care: jest.fn().mockResolvedValue(
        buildCareResponse({
          pets: [
            {
              id: 'pet-no-profile',
              name: 'Bông',
              species: 'CAT',
              breedName: 'Mèo Anh lông ngắn',
              weightKg: 4,
              ageMonths: 12,
              sex: 'FEMALE',
              traits: []
            }
          ]
        })
      ),
      execution: jest.fn().mockResolvedValue({ data: null }),
      travel: jest.fn().mockResolvedValue({ data: { available: false } })
    };

    renderVisit(api);
    const expandBtn = await screen.findByRole('button', { name: 'Xem hồ sơ thú cưng đầy đủ' });
    fireEvent.click(expandBtn);

    expect(await screen.findByRole('heading', { level: 4, name: 'Bông' })).toBeVisible();
    expect(screen.getAllByText('Chưa cung cấp')).toHaveLength(9);
  });

  test('renders error Notice with alert role and error state class when care acknowledgement fails', async () => {
    const api = {
      assignedVisitSummary: jest.fn().mockResolvedValue({
        data: {
          visitId: VISIT_ID,
          state: 'ASSIGNED',
          startAt: '2026-12-10T02:00:00.000Z',
          endAt: '2026-12-10T03:00:00.000Z',
          location: 'HOME',
          serviceName: 'Chăm sóc tại nhà',
          serviceAddress: '12 Bà Triệu',
          handoverPending: false
        }
      }),
      care: jest.fn().mockResolvedValue(buildCareResponse({ acknowledged: false })),
      acknowledgeCare: jest.fn().mockRejectedValue({ code: 'VERSION_CONFLICT', status: 409 }),
      execution: jest.fn().mockResolvedValue({ data: null }),
      travel: jest.fn().mockResolvedValue({ data: { available: false } })
    };

    renderVisit(api);
    const ackBtn = await screen.findByRole('button', { name: 'Xác nhận đã đọc hồ sơ' });
    fireEvent.click(ackBtn);

    const alertNotice = await screen.findByRole('alert', { name: 'Dữ liệu đã thay đổi. Hãy tải lại.' });
    expect(alertNotice).toHaveClass('pwc-notice--error');
  });
});
