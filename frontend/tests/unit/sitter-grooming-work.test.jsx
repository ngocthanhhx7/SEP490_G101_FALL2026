import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { jest, test, expect } from '@jest/globals';
import { MemoryRouter } from 'react-router-dom';
import { SitterGroomingWorkPage } from '../../src/pages/sitter/SitterGroomingWorkPage.jsx';
import { SitterShopShiftBanner } from '../../src/pages/sitter/SitterShopShiftBanner.jsx';
import { mobileRoute } from '../../src/routes/mobile-route-metadata.js';

const appId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const petWaitingId = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const petProgressId = 'cccccccccccccccccccccccc';

jest.mock('../../src/contexts/SessionContext.jsx', () => ({
  useSession: () => ({
    user: { id: '111111111111111111111111', roles: ['PET_SITTER'], displayName: 'Nguyễn Đức Anh' },
    getCsrfToken: () => 'csrf-token'
  })
}));

test('SitterShopShiftBanner shows today shop shift, assigned pet count and link to Grooming Work', async () => {
  const api = {
    listWork: jest.fn().mockResolvedValue({
      date: '2026-12-03',
      shifts: [{ date: '2026-12-03', startLocalTime: '08:00', endLocalTime: '12:00', assignedPetCount: 2 }],
      totalAssignedPets: 2,
      items: []
    })
  };
  const { container } = render(
    <MemoryRouter>
      <SitterShopShiftBanner api={api} />
    </MemoryRouter>
  );
  expect(await screen.findByText(/Ca tại cửa hàng hôm nay/)).toBeVisible();
  expect(screen.getByText(/Ca 08:00–12:00/)).toBeVisible();
  expect(screen.getByText(/2 bé được giao/)).toBeVisible();
  expect(screen.getByRole('link', { name: 'Xem ca chăm sóc' })).toHaveAttribute('href', '/sitter/grooming-work');
  expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);
});

test('IT-N13 (IT-PSD-03): SitterShopShiftBanner shows empty state when part-time sitter has no shop shifts', async () => {
  const api = {
    listWork: jest.fn().mockResolvedValue({
      date: '2026-12-06',
      shifts: [],
      totalAssignedPets: 0,
      items: []
    })
  };
  const { container } = render(
    <MemoryRouter>
      <SitterShopShiftBanner api={api} />
    </MemoryRouter>
  );
  expect(await screen.findByRole('heading', { name: 'Ca ở cửa hàng' })).toBeVisible();
  expect(screen.getByText('Không có ca ở cửa hàng')).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Xem ca chăm sóc' })).not.toBeInTheDocument();
  expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);
});

test('UC-91 SitterGroomingWorkPage runs Start, Ready (MSG144), Safety Stop (MSG01/MSG145), Pet Profile Notes (MSG01/MSG51) with zero R3 codes in UI', async () => {
  const initialWork = {
    date: '2026-12-03',
    today: '2026-12-03',
    shifts: [{ date: '2026-12-03', startLocalTime: '08:00', endLocalTime: '12:00', assignedPetCount: 2 }],
    totalAssignedPets: 2,
    items: [
      {
        appointmentId: appId, appointmentCode: 'GR-5001', version: 1, localDate: '2026-12-03',
        startAt: '2026-12-03T02:00:00.000Z', startLocalTime: '09:00', checkInAt: '2026-12-03T02:05:00.000Z',
        customerName: 'Trần Văn Minh', petId: petWaitingId, petName: 'Milo', careNote: 'Sợ tiếng máy sấy', species: 'DOG',
        breedName: 'Corgi', weightKg: 12, services: [{ name: 'Tắm và vệ sinh thú cưng', durationMinutes: 60 }],
        status: 'CHECKED_IN', answers: { biteOrScratch: 'NO', skinCondition: 'NO' },
        checkInCondition: 'Lông hơi rối ở đuôi', groomingNotes: []
      },
      {
        appointmentId: appId, appointmentCode: 'GR-5001', version: 1, localDate: '2026-12-03',
        startAt: '2026-12-03T02:00:00.000Z', startLocalTime: '09:00', checkInAt: '2026-12-03T02:05:00.000Z',
        customerName: 'Trần Văn Minh', petId: petProgressId, petName: 'Bơ', species: 'CAT',
        breedName: 'Anh lông ngắn', weightKg: 4, services: [{ name: 'Cắt móng', durationMinutes: 15 }],
        status: 'IN_PROGRESS', answers: { biteOrScratch: 'SOMETIMES', skinCondition: 'NO' },
        checkInCondition: 'Hơi nhát máy sấy', groomingNotes: []
      }
    ]
  };
  const api = {
    listWork: jest.fn().mockResolvedValue(initialWork),
    start: jest.fn().mockResolvedValue({ status: 'IN_PROGRESS', version: 2 }),
    ready: jest.fn().mockResolvedValue({ status: 'READY', version: 2, messageCode: 'MSG144' }),
    stop: jest.fn().mockResolvedValue({
      status: 'STOPPED', version: 2, messageCode: 'MSG145',
      message: 'Bơ đã được dừng. Lý do đã được ghi trong lịch hẹn.'
    }),
    addNote: jest.fn().mockResolvedValue({ messageCode: 'MSG51' })
  };

  const { container } = render(
    <MemoryRouter>
      <SitterGroomingWorkPage api={api} />
    </MemoryRouter>
  );

  expect(await screen.findByText('Milo')).toBeVisible();
  expect(screen.getByText('Sợ tiếng máy sấy')).toBeVisible();
  expect(screen.getByText('Bơ')).toBeVisible();
  expect(screen.getByText('Chờ làm')).toBeVisible();
  expect(screen.getByText('Đang làm')).toBeVisible();
  expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);

  // Start Milo.
  fireEvent.click(screen.getByRole('button', { name: 'Bắt đầu' }));
  await waitFor(() => expect(api.start).toHaveBeenCalledWith(appId, petWaitingId, 1));

  // Mark Bơ ready -> MSG144.
  fireEvent.click(screen.getByRole('button', { name: 'Xong, sẵn sàng' }));
  await waitFor(() => expect(api.ready).toHaveBeenCalledWith(appId, petProgressId, 1));
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Bơ đã sẵn sàng. Khách sẽ được báo khi mọi bé của lịch đã xong.'
  );

  // Open safety stop on Bơ, submit blank -> MSG01 (ST3-24 / ST-GRM-09), then submit valid reason -> MSG145.
  const stopButtons = screen.getAllByRole('button', { name: 'Dừng vì nguy hiểm' });
  fireEvent.click(stopButtons[1]);
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận dừng' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Trường này là bắt buộc.');
  expect(api.stop).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText(/Lý do dừng vì nguy hiểm/), {
    target: { value: 'Bé hoảng sợ mạnh khi sấy.' }
  });
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận dừng' }));
  await waitFor(() => expect(api.stop).toHaveBeenCalledWith(appId, petProgressId, {
    reason: 'Bé hoảng sợ mạnh khi sấy.', expectedVersion: 1
  }));
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Bơ đã được dừng. Lý do đã được ghi trong lịch hẹn.'
  );

  // Save pet profile note -> blank triggers MSG01, non-empty triggers MSG51.
  const saveNoteButtons = screen.getAllByRole('button', { name: 'Lưu ghi chú' });
  fireEvent.click(saveNoteButtons[0]);
  expect(await screen.findByRole('alert')).toHaveTextContent('Trường này là bắt buộc.');

  fireEvent.change(screen.getByLabelText(/Nội dung ghi chú cho Milo/), {
    target: { value: 'Cần dùng khăn ấm lau mặt nhẹ nhàng.' }
  });
  fireEvent.click(saveNoteButtons[0]);
  await waitFor(() => expect(api.addNote).toHaveBeenCalledWith(appId, petWaitingId, {
    note: 'Cần dùng khăn ấm lau mặt nhẹ nhàng.',
    clientNoteId: expect.any(String)
  }));
  expect(await screen.findByRole('status')).toHaveTextContent('Thay đổi của bạn đã được lưu.');
  expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);
});

test('UC-91 PR690 [P2]: locks Save note while submitting, reuses clientNoteId on retry, paginates Xem thêm ghi chú and hides input on closed appointments with zero R3 codes', async () => {
  let resolveSecond;
  const recentFive = Array.from({ length: 5 }, (_, idx) => ({
    text: `Ghi chú #${30 - idx}`,
    kind: 'NOTE',
    createdAt: `2026-12-03T0${5 - idx}:00:00.000Z`
  }));
  const page1Notes = Array.from({ length: 20 }, (_, idx) => ({
    text: `Ghi chú #${30 - idx}`,
    kind: 'NOTE',
    createdAt: `2026-12-02T${String(23 - idx).padStart(2, '0')}:00:00.000Z`
  }));
  const page2Notes = Array.from({ length: 10 }, (_, idx) => ({
    text: `Ghi chú #${10 - idx}`,
    kind: 'NOTE',
    createdAt: `2026-12-01T${String(20 - idx).padStart(2, '0')}:00:00.000Z`
  }));
  const api = {
    listWork: jest.fn().mockResolvedValue({
      date: '2026-12-03',
      today: '2026-12-03',
      shifts: [{ date: '2026-12-03', startLocalTime: '08:00', endLocalTime: '12:00', assignedPetCount: 2 }],
      totalAssignedPets: 2,
      items: [
        {
          appointmentId: appId, appointmentCode: 'GR-5001', version: 1, localDate: '2026-12-03',
          startAt: '2026-12-03T02:00:00.000Z', startLocalTime: '09:00', checkInAt: '2026-12-03T02:05:00.000Z',
          customerName: 'Trần Văn Minh', petId: petWaitingId, petName: 'Milo', species: 'DOG',
          services: [{ name: 'Tắm và vệ sinh thú cưng', durationMinutes: 60 }],
          status: 'IN_PROGRESS', canAddNote: true,
          groomingNotes: recentFive, groomingNotesTotal: 30
        },
        {
          appointmentId: appId, appointmentCode: 'GR-5002', version: 3, localDate: '2026-12-03',
          startAt: '2026-12-03T02:00:00.000Z', startLocalTime: '09:00', checkInAt: '2026-12-03T02:05:00.000Z',
          customerName: 'Lê Thị Hoa', petId: petProgressId, petName: 'Bơ', species: 'CAT',
          services: [{ name: 'Cắt móng', durationMinutes: 15 }],
          status: 'READY', canAddNote: false,
          groomingNotes: [{ text: 'Ghi chú lịch đã đóng', kind: 'NOTE', createdAt: '2026-12-03T02:10:00.000Z' }],
          groomingNotesTotal: 1
        }
      ]
    }),
    addNote: jest.fn()
      .mockRejectedValueOnce(new Error('temporary network glitch'))
      .mockImplementationOnce(() => new Promise(resolve => { resolveSecond = resolve; })),
    listNotes: jest.fn()
      .mockResolvedValueOnce({ items: page1Notes, page: 1, limit: 20, total: 30, hasMore: true })
      .mockResolvedValueOnce({ items: page2Notes, page: 2, limit: 20, total: 30, hasMore: false })
  };

  const { container } = render(
    <MemoryRouter>
      <SitterGroomingWorkPage api={api} />
    </MemoryRouter>
  );

  // Initially renders only the 5 newest notes for Milo + Xem thêm ghi chú; closed appointment Bơ hides textarea.
  expect(await screen.findByText('Ghi chú #30')).toBeVisible();
  expect(screen.getByText('Ghi chú #26')).toBeVisible();
  expect(screen.queryByText('Ghi chú #25')).toBeNull();
  expect(screen.getByText(/Lịch đã trả thú hoặc đã đóng, không thể thêm ghi chú mới/)).toBeVisible();
  expect(screen.queryByLabelText(/Nội dung ghi chú cho Bơ/)).toBeNull();

  // Click Xem thêm ghi chú -> loads page 1 (20 notes), then page 2 (remaining 10 notes) and hides button.
  fireEvent.click(screen.getByRole('button', { name: 'Xem thêm ghi chú' }));
  await waitFor(() => expect(api.listNotes).toHaveBeenCalledWith(appId, petWaitingId, { page: 1, limit: 20 }));
  expect(await screen.findByText('Ghi chú #11')).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: 'Xem thêm ghi chú' }));
  await waitFor(() => expect(api.listNotes).toHaveBeenCalledWith(appId, petWaitingId, { page: 2, limit: 20 }));
  expect(await screen.findByText('Ghi chú #1')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Xem thêm ghi chú' })).toBeNull();

  // First Save fails -> retry keeps the EXACT same clientNoteId and locks button while in flight.
  fireEvent.change(screen.getByLabelText(/Nội dung ghi chú cho Milo/), { target: { value: 'Bé thích sấy ấm.' } });
  const saveBtn = screen.getByRole('button', { name: 'Lưu ghi chú' });
  fireEvent.click(saveBtn);
  await waitFor(() => expect(api.addNote).toHaveBeenCalledTimes(1));
  const firstKey = api.addNote.mock.calls[0][2].clientNoteId;
  expect(firstKey).toBeTruthy();

  fireEvent.click(saveBtn);
  await waitFor(() => expect(api.addNote).toHaveBeenCalledTimes(2));
  expect(api.addNote.mock.calls[1][2].clientNoteId).toBe(firstKey);
  expect(screen.getByRole('button', { name: 'Đang lưu…' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Đang lưu…' }));
  expect(api.addNote).toHaveBeenCalledTimes(2);

  resolveSecond({ messageCode: 'MSG51', duplicate: false });
  expect(await screen.findByRole('status')).toHaveTextContent('Thay đổi của bạn đã được lưu.');
  expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);
});

test('mobile route metadata registers /sitter/grooming-work under schedule tab', () => {
  const route = mobileRoute('/sitter/grooming-work', 'PET_SITTER');
  expect(route?.path).toBe('/sitter/grooming-work');
  expect(route?.title).toBe('Chăm sóc tại cửa hàng');
  expect(route?.tab).toBe('schedule');
});
