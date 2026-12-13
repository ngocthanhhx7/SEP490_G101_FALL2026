import { jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { BookingCareInstructionsPage } from '../../src/pages/customer/BookingCareInstructionsPage.jsx';
import { VisitExecution } from '../../src/pages/sitter/VisitExecution.jsx';
import { SitterVisitPage } from '../../src/pages/sitter/SitterVisitPage.jsx';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';

const BOOKING_ID = '66f111111111111111111111';
const VISIT_1 = '66f222222222222222222222';
const VISIT_2 = '66f333333333333333333333';
const VISIT_3 = '66f444444444444444444444';
const PET_ID = '66f555555555555555555555';

test('Khách thấy đúng nhãn và cờ bắt buộc của việc khoá bắt buộc và tuỳ chọn', async () => {
  const visit = { visitId: VISIT_1, version: 0, state: 'SCHEDULED', instructionVersion: 1,
    startAt: '2026-12-15T02:00:00.000Z', pets: [{ petId: PET_ID, name: 'Milo' }],
    tasks: [
      { itemId: 'service-task-1', label: 'Chải lông', locked: true, required: true },
      { itemId: 'service-task-2', label: 'Chơi cùng bé', locked: true, required: false },
      { itemId: 'pet-condition', label: 'Ghi nhận tình trạng thú cưng sau chăm sóc', locked: true, required: true }
    ] };
  const api = { getBookingCareInstructions: jest.fn().mockResolvedValue({ data: { visits: [visit] } }),
    confirmVisitCareInstructions: jest.fn().mockResolvedValue({ pending: true }) };
  withSession(<BookingCareInstructionsPage api={api} bookingId={BOOKING_ID} />);
  await screen.findByText('Chơi cùng bé');
  expect(screen.getByText('Mặc định theo dịch vụ')).toBeVisible();
  expect(screen.getAllByText('Bắt buộc · Mặc định')).toHaveLength(2);
  expect(screen.getByRole('heading', { name: 'Việc cần làm trong buổi' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Xoá dặn dò 2' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Cập nhật hướng dẫn/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận hướng dẫn' }));
  await waitFor(() => expect(api.confirmVisitCareInstructions).toHaveBeenCalledWith(BOOKING_ID, VISIT_1,
    expect.objectContaining({ tasks: expect.arrayContaining([{ itemId: 'service-task-2', label: 'Chơi cùng bé', required: false }]) })));
});

function withSession(ui, route = `/account/bookings/${BOOKING_ID}/care-instructions`) {
  return render(
    <SessionProvider adapter={{
      getCsrfToken: () => 'csrf-token',
      resolve: async () => ({
        status: 'authenticated',
        user: { id: '66f999999999999999999999', roles: ['CUSTOMER'] },
        csrfToken: 'csrf-token'
      })
    }}>
      <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route path="/account/bookings/:bookingId/care-instructions" element={ui} />
          <Route path="/sitter/visits/:visitId" element={ui} />
        </Routes>
      </MemoryRouter>
    </SessionProvider>
  );
}

test('customer edits feeding instructions, adds task, confirms and sees MSG51 toast; under-2h visit explains next-visit rule', async () => {
  const initialData = {
    bookingId: BOOKING_ID,
    bookingCode: 'BK-001',
    bookingState: 'ASSIGNED',
    serverNow: '2026-11-27T03:00:00.000Z',
    visits: [
      {
        visitId: VISIT_1,
        version: 0,
        state: 'ASSIGNED',
        startAt: '2026-11-27T06:00:00.000Z',
        endAt: '2026-11-27T07:00:00.000Z',
        sitterAssigned: true,
        sitterName: 'Sitter 01',
        cancelled: false,
        locked: false,
        withinTwoHours: false,
        instructionVersion: 1,
        confirmedAt: '2026-11-27T01:00:00.000Z',
        acknowledgedAt: null,
        requiresAcknowledgement: false,
        pets: [{ petId: PET_ID, name: 'Milo', feeding: 'Ăn hạt', medicine: '', behavior: 'Hiền', careRequirements: 'Chải lông nhẹ' }],
        tasks: [
          { itemId: 'service-scope', label: 'Cho ăn và vệ sinh', required: true, locked: true },
          { itemId: 'pet-condition', label: 'Ghi nhận tình trạng', required: true, locked: true }
        ],
        homeAccessNote: 'Chìa dưới thảm'
      },
      {
        visitId: VISIT_2,
        version: 0,
        state: 'ASSIGNED',
        startAt: '2026-11-27T04:00:00.000Z',
        endAt: '2026-11-27T05:00:00.000Z',
        sitterAssigned: true,
        sitterName: 'Sitter 01',
        cancelled: false,
        locked: false,
        withinTwoHours: true,
        instructionVersion: 1,
        confirmedAt: '2026-11-27T01:00:00.000Z',
        acknowledgedAt: null,
        requiresAcknowledgement: false,
        pets: [{ petId: PET_ID, name: 'Milo', feeding: 'Ăn hạt', medicine: '', behavior: 'Hiền', careRequirements: 'Chải lông nhẹ' }],
        tasks: [
          { itemId: 'service-scope', label: 'Cho ăn và vệ sinh', required: true, locked: true },
          { itemId: 'pet-condition', label: 'Ghi nhận tình trạng', required: true, locked: true }
        ],
        homeAccessNote: ''
      },
      {
        visitId: VISIT_3,
        version: 0,
        state: 'CANCELLED',
        startAt: '2026-11-28T06:00:00.000Z',
        endAt: '2026-11-28T07:00:00.000Z',
        sitterAssigned: false,
        sitterName: null,
        cancelled: true,
        locked: false,
        withinTwoHours: false,
        instructionVersion: 1,
        confirmedAt: '2026-11-27T01:00:00.000Z',
        acknowledgedAt: null,
        requiresAcknowledgement: false,
        pets: [{ petId: PET_ID, name: 'Milo', feeding: 'Ăn hạt', medicine: '', behavior: 'Hiền', careRequirements: 'Chải lông nhẹ' }],
        tasks: [
          { itemId: 'service-scope', label: 'Cho ăn và vệ sinh', required: true, locked: true },
          { itemId: 'pet-condition', label: 'Ghi nhận tình trạng', required: true, locked: true }
        ],
        homeAccessNote: ''
      }
    ]
  };

  const api = {
    getBookingCareInstructions: jest.fn().mockResolvedValue({ data: initialData }),
    confirmVisitCareInstructions: jest.fn().mockResolvedValue({
      data: {
        ...initialData,
        visits: initialData.visits.map(row =>
          row.visitId === VISIT_1
            ? { ...row, version: 1, instructionVersion: 2, requiresAcknowledgement: true, pets: [{ ...row.pets[0], feeding: 'Pate gà' }] }
            : row
        )
      }
    })
  };

  withSession(<BookingCareInstructionsPage api={api} bookingId={BOOKING_ID} />);
  await screen.findByText('Chải lông nhẹ');
  const back = screen.getByRole('link', { name: 'Quay lại chi tiết lịch đặt' });
  expect(back).toHaveClass('pwc-action-link');
  expect(back).toHaveAttribute('href', `/account/bookings/${BOOKING_ID}`);
  expect(back).toHaveAttribute('data-page-back');
  expect(screen.getByText('Đã huỷ')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: /Cập nhật hướng dẫn/ }));
  const feedingBox = await screen.findByLabelText('Cho ăn (Milo)');
  expect(feedingBox).toHaveValue('Ăn hạt');
  expect(screen.getByDisplayValue('Chải lông nhẹ')).toBeVisible();

  fireEvent.change(feedingBox, { target: { value: 'Bản nháp không lưu' } });
  fireEvent.click(screen.getByRole('button', { name: 'Huỷ thay đổi' }));
  await screen.findByRole('button', { name: /Cập nhật hướng dẫn/ });
  expect(api.confirmVisitCareInstructions).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: /Cập nhật hướng dẫn/ }));
  fireEvent.change(await screen.findByLabelText('Cho ăn (Milo)'), { target: { value: 'Pate gà' } });
  fireEvent.click(screen.getByRole('button', { name: /Thêm việc/i }));
  const customInputs = screen.getAllByLabelText(/Dặn dò bổ sung \d+/);
  fireEvent.change(customInputs.at(-1), { target: { value: 'Chải lông' } });
  expect(screen.queryByRole('checkbox', { name: /Bắt buộc/i })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận hướng dẫn' }));
  await waitFor(() => expect(api.confirmVisitCareInstructions).toHaveBeenCalledTimes(1));
  expect(await screen.findByText('Đã lưu thay đổi.')).toBeInTheDocument();

  // Switch to under-2h visit and verify notice
  const picker = screen.getByLabelText('Chọn buổi chăm sóc');
  expect(picker.tagName).toBe('SELECT');
  expect(picker).toHaveValue(VISIT_1);
  picker.focus();
  expect(picker).toHaveFocus();
  fireEvent.change(picker, { target: { value: VISIT_2 } });
  expect(picker).toHaveValue(VISIT_2);
  expect(picker).toHaveFocus();
  expect(await screen.findByText(/dưới 2 giờ trước giờ bắt đầu/i)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Buổi 1/i }));
  expect(picker).toHaveValue(VISIT_1);
});

test('crossing the cutoff requires rereading the affected visits and confirming a second time', async () => {
  const visit = { version: 0, state: 'SCHEDULED', instructionVersion: 1, withinTwoHours: false,
    pets: [{ petId: PET_ID, name: 'Milo', feeding: 'Ăn hạt', medicine: '', behavior: '' }], tasks: [] };
  const visits = [
    { ...visit, visitId: VISIT_1, startAt: '2026-11-27T06:00:00.000Z' },
    { ...visit, visitId: VISIT_2, startAt: '2026-11-28T06:00:00.000Z' }
  ];
  const api = {
    getBookingCareInstructions: jest.fn().mockResolvedValueOnce({ data: { visits } })
      .mockResolvedValueOnce({ data: { visits: [{ ...visits[0], withinTwoHours: true }, visits[1]] } }),
    confirmVisitCareInstructions: jest.fn()
      .mockRejectedValueOnce({ code: 'CARE_INSTRUCTIONS_SCOPE_CHANGED' })
      .mockResolvedValueOnce({ data: { visits } })
  };
  withSession(<BookingCareInstructionsPage api={api} bookingId={BOOKING_ID} />);
  fireEvent.click(await screen.findByRole('button', { name: /Cập nhật hướng dẫn/ }));
  fireEvent.change(await screen.findByLabelText('Cho ăn (Milo)'), { target: { value: 'Pate gà' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận hướng dẫn' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Tải lại phạm vi' }));
  await screen.findByText(/kiểm tra các buổi áp dụng/i);
  expect(api.confirmVisitCareInstructions).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('Cho ăn (Milo)')).toHaveValue('Pate gà');
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận hướng dẫn' }));
  await waitFor(() => expect(api.confirmVisitCareInstructions).toHaveBeenLastCalledWith(BOOKING_ID, VISIT_1,
    expect.objectContaining({ applyToLater: true, applyFromNextVisit: true,
      targetVersions: [{ visitId: VISIT_2, version: 0 }] })));
});

test('a finished workflow still needs the saved customer checklist before checkout', async () => {
  const task = { itemId: 'custom-task-1', label: 'Chải lông nhẹ', required: true };
  const row = {
    visitId: VISIT_1, version: 2, state: 'IN_PROGRESS',
    workflow: { mode: 'VERSIONED', title: 'Quy trình chăm sóc', tasks: [], completed: 0 },
    checklistItemIds: [task.itemId], checklistItems: [task], checklist: []
  };
  const api = {
    execution: jest.fn().mockImplementation(async () => ({ data: { ...row } })),
    executeVisit: jest.fn().mockImplementation(async (_visitId, _action, payload) => {
      row.checklist = payload.items;
      row.version += 1;
      return { data: { version: row.version } };
    }),
    uploadEvidence: jest.fn()
  };
  withSession(<VisitExecution api={api} visitId={VISIT_1} />);
  const field = await screen.findByLabelText(task.label);
  const attachPhoto = () => fireEvent.change(screen.getByLabelText(/Chụp hoặc chọn ảnh/i), {
    target: { files: [new globalThis.File(['synthetic'], 'out.jpg', { type: 'image/jpeg' })] }
  });
  attachPhoto();
  const checkOut = () => screen.getByRole('button', { name: 'Check-out hoàn tất ca' });
  expect(checkOut()).toBeDisabled();
  fireEvent.change(field, { target: { value: 'DONE' } });
  expect(checkOut()).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Lưu nội dung chăm sóc' }));
  await waitFor(() => expect(api.executeVisit).toHaveBeenCalledWith(VISIT_1, 'checklists', {
    expectedVersion: 2, items: [{ itemId: task.itemId, status: 'DONE' }]
  }, expect.any(String)));
  await waitFor(() => expect(screen.getByLabelText(task.label)).toHaveValue('DONE'));
  attachPhoto();
  expect(checkOut()).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Ghi chú cho khách'), { target: { value: 'Bé đã ăn đủ và ngoan.' } });
  expect(checkOut()).toBeEnabled();
});

test('UC-40 shows the selected visit, lists matching-pet targets and keeps other pets out of the payload', async () => {
  const visit = { version: 0, state: 'SCHEDULED', instructionVersion: 1,
    pets: [{ petId: PET_ID, name: 'Milo', feeding: '', medicine: '', behavior: '' }],
    tasks: [{ itemId: 'service-scope', label: 'Thực hiện dịch vụ chăm sóc đầy đủ', locked: true, required: true }] };
  const visits = [
    { ...visit, visitId: VISIT_1, serviceName: 'Dắt chó đi dạo', sitterName: 'Sitter A', sitterAssigned: true,
      startAt: '2026-12-04T02:00:00.000Z', endAt: '2026-12-04T02:30:00.000Z' },
    { ...visit, visitId: VISIT_2, startAt: '2026-12-05T02:00:00.000Z' },
    { ...visit, visitId: VISIT_3, startAt: '2026-12-06T02:00:00.000Z',
      pets: [{ petId: '66f666666666666666666666', name: 'Bơ' }] }
  ];
  const api = { getBookingCareInstructions: jest.fn().mockResolvedValue({ data: { visits } }),
    confirmVisitCareInstructions: jest.fn().mockResolvedValue({ pending: true }) };
  withSession(<BookingCareInstructionsPage api={api} bookingId={BOOKING_ID} />);
  expect(await screen.findByRole('heading', { name: 'Dắt chó đi dạo' })).toBeVisible();
  expect(screen.getByText('04/12/2026 · 09:00–09:30')).toBeVisible();
  expect(screen.getByText('Người chăm sóc: Sitter A')).toBeVisible();
  expect(screen.getByText('Thực hiện dịch vụ chăm sóc đầy đủ')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /Cập nhật hướng dẫn/ }));
  fireEvent.click(screen.getByLabelText(/Áp dụng cho các buổi sau/));
  expect(screen.getByRole('list', { name: 'Các buổi sẽ cập nhật' })).toHaveTextContent('05/12/2026');
  expect(screen.getByRole('list', { name: 'Các buổi sẽ cập nhật' })).not.toHaveTextContent('06/12/2026');
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận hướng dẫn' }));
  await waitFor(() => expect(api.confirmVisitCareInstructions).toHaveBeenCalledWith(BOOKING_ID, VISIT_1,
    expect.objectContaining({ targetVersions: [{ visitId: VISIT_2, version: 0 }] })));
  expect(await screen.findByText(/Chưa xác nhận được kết quả lưu/)).toBeVisible();
  expect(screen.queryByText('Đã lưu thay đổi.')).not.toBeInTheDocument();
});

test('sitter sees unread MSG80 and Check-in disabled until clicking Tôi đã đọc bản mới', async () => {
  let acked = false;
  const startAt = new Date(Date.now() + 20 * 60000).toISOString();
  const endAt = new Date(Date.now() + 80 * 60000).toISOString();
  const digestVersion = 'a'.repeat(64);

  const api = {
    assignedVisitSummary: jest.fn().mockResolvedValue({
      data: {
        visitId: VISIT_1,
        state: 'ASSIGNED',
        startAt,
        endAt,
        serviceName: 'Chăm sóc tại nhà',
        serviceAddress: '12 Bà Triệu',
        handoverPending: false
      }
    }),
    care: jest.fn().mockImplementation(async () => ({
      data: {
        visitId: VISIT_1,
        version: digestVersion,
        capturedAt: '2026-11-27T02:00:00.000Z',
        acknowledged: acked,
        careInstructions: {
          version: 2,
          confirmedAt: '2026-11-27T02:00:00.000Z',
          acknowledgedAt: acked ? '2026-11-27T02:30:00.000Z' : null,
          updatedAfterAssigned: true,
          requiresAcknowledgement: !acked,
          pets: [{ petId: PET_ID, name: 'Milo', feeding: 'Pate gà mới', medicine: '', behavior: 'Hiền' }],
          tasks: [
            { itemId: 'service-scope', label: 'Cho ăn và vệ sinh', required: true },
            { itemId: 'pet-condition', label: 'Ghi nhận tình trạng', required: true }
          ]
        },
        pets: [{ id: PET_ID, name: 'Milo', weightKg: 8, ageMonths: 24, sex: 'MALE', traits: [], careProfile: {} }],
        accessOpensAt: new Date(Date.now() - 10 * 60000).toISOString(),
        accessExpiresAt: endAt
      }
    })),
    acknowledgeCare: jest.fn().mockImplementation(async () => {
      acked = true;
      return { data: { acknowledged: true, version: digestVersion, instructionVersion: 2 } };
    }),
    execution: jest.fn().mockImplementation(async () => ({
      data: {
        visitId: VISIT_1,
        state: 'ASSIGNED',
        version: 1,
        startAt,
        endAt,
        serverNow: new Date().toISOString(),
        checkInOpensAt: new Date(Date.now() - 10 * 60000).toISOString(),
        checkInClosesAt: endAt,
        checkOutClosesAt: new Date(Date.now() + 200 * 60000).toISOString(),
        careInstructionsPendingAck: !acked,
        currentInstructionVersion: 2,
        acknowledgedInstructionVersion: acked ? 2 : 1,
        checklistItemIds: ['service-scope', 'pet-condition'],
        checklistItems: [
          { itemId: 'service-scope', label: 'Cho ăn và vệ sinh', required: true },
          { itemId: 'pet-condition', label: 'Ghi nhận tình trạng', required: true }
        ],
        checklist: [],
        evidence: []
      }
    })),
    uploadEvidence: jest.fn(),
    readEvidence: jest.fn(),
    getTravel: jest.fn().mockResolvedValue({ data: { available: false } })
  };

  withSession(<SitterVisitPage api={api} visitId={VISIT_1} />, `/sitter/visits/${VISIT_1}`);

  expect(await screen.findByText('chưa đọc')).toBeInTheDocument();
  expect(screen.getAllByText('Khách đã đổi hướng dẫn chăm sóc. Vui lòng đọc và xác nhận trước khi check-in.').length).toBeGreaterThan(0);
  expect(screen.getByText('Pate gà mới')).toBeInTheDocument();

  // Attach a valid photo: Check-in button MUST remain disabled while unread
  const fileInput = screen.getByLabelText(/Chụp hoặc chọn ảnh/i);
  const photo = new globalThis.File([new Uint8Array([0xff, 0xd8, 0xff])], 'checkin.jpg', { type: 'image/jpeg' });
  fireEvent.change(fileInput, { target: { files: [photo] } });
  const checkInBtn = screen.getByRole('button', { name: /Check-in bắt đầu ca/i });
  expect(checkInBtn).toBeDisabled();

  // Click "Tôi đã đọc bản mới" -> reloads execution & enables Check-in after photo is attached
  fireEvent.click(screen.getByRole('button', { name: 'Tôi đã đọc bản mới' }));
  await waitFor(() => expect(api.acknowledgeCare).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.queryByText('chưa đọc')).not.toBeInTheDocument());

  // Re-attach photo on refreshed VisitExecution and verify Check-in button is now enabled
  const refreshedFileInput = screen.getByLabelText(/Chụp hoặc chọn ảnh/i);
  fireEvent.change(refreshedFileInput, { target: { files: [photo] } });
  expect(screen.getByRole('button', { name: /Check-in bắt đầu ca/i })).toBeEnabled();
});
