import { beforeAll } from '@jest/globals';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SitterSchedulePage } from '../../src/pages/sitter/SitterSchedulePage.jsx';
import { SitterVisitPage } from '../../src/pages/sitter/SitterVisitPage.jsx';

beforeAll(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});
afterEach(cleanup);

const visitId = 'a'.repeat(24);
const startAt = '2026-12-11T23:30:00Z';
const endAt = '2026-12-12T00:30:00Z';

async function withdrawFromDetail(mode, reviewRequired = true) {
  const visit = {
    visitId, startAt, endAt, state: 'ASSIGNED', location: 'HOME', serviceName: 'Chăm sóc tại gia',
    // Pin the page clock so withdrawal stays open regardless of the real date.
    serverNow: mode === 'EARLY' ? '2026-12-11T10:00:00Z' : '2026-12-11T14:00:00Z'
  };
  const assignedVisitSummary = jest.fn().mockResolvedValueOnce({ data: visit })
    .mockResolvedValue({ data: { ...visit, withdrawalPending: true } });
  if (!reviewRequired) {
    assignedVisitSummary.mockResolvedValueOnce({ data: visit }).mockRejectedValue({ status: 404 });
  }
  const api = {
    assignedVisitSummary,
    care: jest.fn().mockResolvedValue({ data: null }),
    execution: jest.fn().mockResolvedValue({ data: null }),
    travel: jest.fn().mockResolvedValue({ data: null }),
    withdrawalOptions: jest.fn().mockResolvedValue({ data: {
      visitId, startAt, version: 1, mode, reasonCodes: ['SCHEDULE_CONFLICT'],
      serverNow: mode === 'EARLY' ? '2026-12-11T10:00:00Z' : '2026-12-11T14:00:00Z'
    } }),
    withdraw: jest.fn().mockResolvedValue({ data: { visitId, startAt, mode, version: 2, ...(reviewRequired && { reviewRequired }) } })
  };
  const scheduleApi = { read: jest.fn().mockResolvedValue({ data: { items: [] } }) };
  render(<MemoryRouter initialEntries={['/sitter/visits/' + visitId]}>
    <Routes>
      <Route path="/sitter/visits/:visitId" element={<SitterVisitPage api={api} visitId={visitId} />} />
      <Route path="/sitter/schedule" element={<SitterSchedulePage api={scheduleApi} />} />
    </Routes>
  </MemoryRouter>);

  fireEvent.click(await screen.findByRole('button', { name: 'Rút khỏi buổi' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.change(await dialog.findByRole('combobox', { name: /Lý do/ }), { target: { value: 'SCHEDULE_CONFLICT' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Gửi cho nhân viên' }));
  await waitFor(() => expect(api.withdraw).toHaveBeenCalledWith(visitId, {
    expectedVersion: 1, expectedMode: mode, reasonCode: 'SCHEDULE_CONFLICT'
  }, expect.stringMatching(/^schedule:/)));
  return api;
}

test('legacy early withdrawal replay shows the dated MSG57 toast on the sitter schedule', async () => {
  const api = await withdrawFromDetail('EARLY', false);
  const message = await screen.findByText('Bạn đã rút khỏi buổi ngày 12/12/2026 lúc 06:30.');
  expect(message.closest('.pwc-toast')).toHaveAttribute('role', 'status');
  expect(screen.getByRole('heading', { name: 'Ca đã nhận' })).toBeVisible();
  expect(screen.getByLabelText('Ngày xem · Giờ Việt Nam')).toHaveValue('2026-12-12');
  expect(api.assignedVisitSummary).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Đóng thông báo' }));
  expect(message).not.toBeInTheDocument();
});

test.each(['EARLY', 'LATE'])('%s withdrawal stays on the visit and shows its pending status', async mode => {
  await withdrawFromDetail(mode);
  const message = await screen.findByText('Đã gửi yêu cầu rút buổi. Buổi vẫn thuộc lịch của bạn trong lúc chờ duyệt.');
  expect(message.closest('[role="status"]')).toBeVisible();
  expect(message.closest('.pwc-toast')).toBeNull();
  expect(screen.getByRole('button', { name: 'Đã gửi yêu cầu' })).toBeDisabled();
  expect(screen.getByRole('heading', { name: 'Chăm sóc tại gia' })).toBeVisible();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Ca đã nhận' })).not.toBeInTheDocument();
});

test.each(['EARLY', 'LATE'])('IT-N08 / IT-WDV-02 (%s): VisitWithdrawalDialog shows MSG01 under Lý do without sending when reason is unselected', async mode => {
  const visit = {
    visitId, startAt, endAt, state: 'ASSIGNED', location: 'HOME', serviceName: 'Chăm sóc tại gia',
    // Pin the page clock so withdrawal stays open regardless of the real date.
    serverNow: mode === 'EARLY' ? '2026-12-11T10:00:00Z' : '2026-12-11T14:00:00Z'
  };
  const api = {
    assignedVisitSummary: jest.fn().mockResolvedValue({ data: visit }),
    care: jest.fn().mockResolvedValue({ data: null }),
    execution: jest.fn().mockResolvedValue({ data: null }),
    travel: jest.fn().mockResolvedValue({ data: null }),
    withdrawalOptions: jest.fn().mockResolvedValue({
      data: {
        visitId, startAt, version: 1, mode, reasonCodes: ['ILLNESS', 'SCHEDULE_CONFLICT'],
        serverNow: mode === 'EARLY' ? '2026-12-11T10:00:00Z' : '2026-12-11T14:00:00Z'
      }
    }),
    withdraw: jest.fn()
  };
  render(<MemoryRouter initialEntries={['/sitter/visits/' + visitId]}>
    <Routes>
      <Route path="/sitter/visits/:visitId" element={<SitterVisitPage api={api} visitId={visitId} />} />
    </Routes>
  </MemoryRouter>);

  fireEvent.click(await screen.findByRole('button', { name: 'Rút khỏi buổi' }));
  const dialog = within(screen.getByRole('dialog'));
  const select = await dialog.findByRole('combobox', { name: /Lý do/ });
  const submit = dialog.getByRole('button', { name: 'Gửi cho nhân viên' });
  expect(submit).toBeEnabled();
  fireEvent.click(submit);

  const alert = await dialog.findByRole('alert');
  expect(alert).toHaveTextContent('Trường này là bắt buộc.');
  expect(select).toHaveAttribute('aria-invalid', 'true');
  expect(api.withdraw).not.toHaveBeenCalled();
});
