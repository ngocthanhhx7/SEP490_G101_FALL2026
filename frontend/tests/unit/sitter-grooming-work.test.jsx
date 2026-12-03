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
  expect(screen.getByRole('link', { name: 'Mở công việc spa' })).toHaveAttribute('href', '/sitter/grooming-work');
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
        customerName: 'Trần Văn Minh', petId: petWaitingId, petName: 'Milo', species: 'DOG',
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
    stop: jest.fn().mockResolvedValue({ status: 'STOPPED', version: 2, messageCode: 'MSG145' }),
    addNote: jest.fn().mockResolvedValue({ messageCode: 'MSG51' })
  };

  const { container } = render(
    <MemoryRouter>
      <SitterGroomingWorkPage api={api} />
    </MemoryRouter>
  );

  expect(await screen.findByText('Milo')).toBeVisible();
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

  // Open safety stop on Bơ, submit blank -> MSG01, then submit valid reason -> MSG145.
  const stopButtons = screen.getAllByRole('button', { name: 'Dừng vì nguy hiểm' });
  fireEvent.click(stopButtons[1]);
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận dừng' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Vui lòng nhập thông tin này.');
  expect(api.stop).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText(/Lý do dừng vì nguy hiểm/), {
    target: { value: 'Bé hoảng sợ mạnh khi sấy.' }
  });
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận dừng' }));
  await waitFor(() => expect(api.stop).toHaveBeenCalledWith(appId, petProgressId, {
    reason: 'Bé hoảng sợ mạnh khi sấy.', expectedVersion: 1
  }));
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Bơ đã được dừng. Lý do đã được ghi vào hồ sơ thú cưng.'
  );

  // Save pet profile note -> blank triggers MSG01, non-empty triggers MSG51.
  const saveNoteButtons = screen.getAllByRole('button', { name: 'Lưu ghi chú' });
  fireEvent.click(saveNoteButtons[0]);
  expect(await screen.findByRole('alert')).toHaveTextContent('Vui lòng nhập thông tin này.');

  fireEvent.change(screen.getByLabelText(/Nội dung ghi chú cho Milo/), {
    target: { value: 'Cần dùng khăn ấm lau mặt nhẹ nhàng.' }
  });
  fireEvent.click(saveNoteButtons[0]);
  await waitFor(() => expect(api.addNote).toHaveBeenCalledWith(appId, petWaitingId, {
    note: 'Cần dùng khăn ấm lau mặt nhẹ nhàng.'
  }));
  expect(await screen.findByRole('status')).toHaveTextContent('Thay đổi của bạn đã được lưu.');
  expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);
});

test('mobile route metadata registers /sitter/grooming-work under schedule tab', () => {
  const route = mobileRoute('/sitter/grooming-work', 'PET_SITTER');
  expect(route?.path).toBe('/sitter/grooming-work');
  expect(route?.title).toBe('Công việc spa');
  expect(route?.tab).toBe('schedule');
});
