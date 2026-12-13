import { MemoryRouter } from 'react-router-dom';

import { beforeAll } from '@jest/globals';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EmployeeInvitationsPage } from '../../src/pages/sitter/EmployeeInvitationsPage.jsx';
import { EmployeeDispatchPage } from '../../src/pages/staff/EmployeeDispatchPage.jsx';

beforeAll(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

const startAt = '2026-11-03T02:00:00Z';
const assignments = { data: { items: [{ id: 'visit', state: 'ASSIGNED', canWithdraw: true, version: 2, serviceName: 'Chăm sóc tại gia',
  startAt, endAt: '2026-11-03T03:00:00Z' }] } };
const reasons = ['ILLNESS', 'FAMILY_EMERGENCY', 'SCHEDULE_CONFLICT', 'OTHER'];
function fixture(mode = 'EARLY') {
  return {
    offers: jest.fn().mockResolvedValue({ data: { items: [] } }),
    assignments: jest.fn().mockResolvedValue(assignments),
    withdrawalOptions: jest.fn().mockResolvedValue({ data: { visitId: 'visit', mode, version: 2, startAt, reasonCodes: reasons,
      serverNow: mode === 'EARLY' ? '2026-11-02T06:00:00Z' : '2026-11-02T18:00:00Z' } }),
    withdraw: jest.fn().mockResolvedValue({ data: { visitId: 'visit', mode, startAt, version: 3, reviewRequired: true } })
  };
}

async function openWithdrawal() {
  fireEvent.click(await screen.findByRole('button', { name: 'Rút khỏi buổi' }));
  return within(await screen.findByRole('dialog'));
}

test.each(['EARLY', 'LATE'])('UC-82 IT-N08 / IT-WDV-02 (%s): submitting without a reason shows MSG01 under Reason and does not call withdraw', async mode => {
  const api = fixture(mode);
  render(<MemoryRouter><EmployeeInvitationsPage api={api} /></MemoryRouter>);
  const modal = await openWithdrawal();
  const reasonSelect = await modal.findByLabelText(/Lý do/);
  const submit = modal.getByRole('button', { name: 'Gửi cho nhân viên' });
  expect(submit).toBeEnabled();
  expect(reasonSelect.closest('form')).toHaveAttribute('novalidate');

  fireEvent.click(submit);
  expect(await modal.findByText('Trường này là bắt buộc.')).toBeVisible();
  expect(reasonSelect).toHaveAttribute('aria-invalid', 'true');
  expect(reasonSelect).toHaveFocus();
  expect(api.withdraw).not.toHaveBeenCalled();

  fireEvent.change(reasonSelect, { target: { value: 'ILLNESS' } });
  expect(modal.queryByText('Trường này là bắt buộc.')).not.toBeInTheDocument();

  fireEvent.click(modal.getByRole('button', { name: 'Quay lại' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(api.withdraw).not.toHaveBeenCalled();
});

test.each(['EARLY', 'LATE'])('UC-82 submits one request and leaves it pending for %s', async mode => {
  const api = fixture(mode);
  render(<MemoryRouter><EmployeeInvitationsPage api={api} /></MemoryRouter>);
  const modal = await openWithdrawal();
  fireEvent.change(await modal.findByLabelText(/Lý do/), { target: { value: 'ILLNESS' } });
  const submit = modal.getByRole('button', { name: 'Gửi cho nhân viên' });
  fireEvent.click(submit);
  fireEvent.click(submit);
  expect(await screen.findByText('Đã gửi yêu cầu rút khỏi buổi ngày 03/11/2026 lúc 09:00. Bạn vẫn phụ trách buổi cho đến khi nhân viên quyết định.')).toBeInTheDocument();
  expect(api.withdraw).toHaveBeenCalledTimes(1);
  expect(api.withdraw).toHaveBeenCalledWith('visit', { expectedVersion: 2, expectedMode: mode, reasonCode: 'ILLNESS' }, expect.any(String));
});

test('UC-82 shows the withdrawal once in Cần xử lý and opens the review dialog with sitter and reason', async () => {
  const api = {
    queue: jest.fn().mockResolvedValue({ data: { items: [], withdrawalRequests: [
      { id: 'visit', serviceName: 'Chăm sóc tại gia', startAt, sitterName: 'Người chăm sóc thử', reasonCode: 'ILLNESS', note: 'Ghi chú thử' }
    ] } }),
    visitBoard: jest.fn().mockResolvedValue({ data: {
      tab: 'needs-action', counts: { needsAction: 1, needsActionLimited: false }, hasMore: false,
      items: [{ id: 'visit', bookingId: '6720a1b2c3d4e5f6a7b8c901', bookingCode: 'BK-0091', state: 'ASSIGNED',
        serviceName: 'Chăm sóc tại gia', startAt, endAt: '2026-11-03T03:00:00Z', customerName: 'Khách thử',
        sitterId: 's-1', sitterName: 'Người chăm sóc thử', reasons: [{ code: 'WITHDRAWAL_UNDER_12H', late: false, ms: 5 * 3600000 }] }]
    } }),
    withdrawalReview: jest.fn().mockResolvedValue({ data: {
      visitId: 'visit', version: 3, serviceName: 'Chăm sóc tại gia', startAt, endAt: '2026-11-03T03:00:00Z',
      sitterName: 'Người chăm sóc thử', reasonCode: 'ILLNESS', note: 'Ghi chú thử'
    } })
  };
  render(<MemoryRouter><EmployeeDispatchPage api={api} /></MemoryRouter>);
  const table = within(await screen.findByRole('region', { name: 'Buổi cần xử lý' }));
  expect(table.getByText('Người chăm sóc thử')).toBeInTheDocument();
  expect(screen.queryByRole('table', { name: 'Yêu cầu rút buổi' })).not.toBeInTheDocument();
  expect(screen.getAllByText('Người chăm sóc thử')).toHaveLength(1);
  fireEvent.click(table.getByRole('button', { name: 'Xử lý yêu cầu rút' }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(await dialog.findByText(/Ốm, không đi được/)).toBeInTheDocument();
  expect(dialog.getByText('Ghi chú thử')).toBeInTheDocument();
});

test('UC-82 keeps the selected reason and requires confirmation again when the server changes mode', async () => {
  const api = fixture('LATE');
  api.withdrawalOptions.mockResolvedValueOnce(await fixture('EARLY').withdrawalOptions());
  api.withdraw.mockRejectedValueOnce({ status: 409, code: 'WITHDRAWAL_MODE_CHANGED' });
  render(<MemoryRouter><EmployeeInvitationsPage api={api} /></MemoryRouter>);
  const modal = await openWithdrawal();
  fireEvent.change(await modal.findByLabelText(/Lý do/), { target: { value: 'ILLNESS' } });
  fireEvent.change(modal.getByLabelText('Ghi chú thêm'), { target: { value: 'Cần người thay' } });
  fireEvent.click(modal.getByRole('button', { name: 'Gửi cho nhân viên' }));
  const confirm = await modal.findByRole('button', { name: 'Gửi cho nhân viên' });
  expect(modal.getByLabelText(/Lý do/)).toHaveValue('ILLNESS');
  expect(modal.getByLabelText('Ghi chú thêm')).toHaveValue('Cần người thay');
  expect(api.withdraw).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(confirm).toBeEnabled());
  fireEvent.click(confirm);
  expect(await screen.findByText('Đã gửi yêu cầu rút khỏi buổi ngày 03/11/2026 lúc 09:00. Bạn vẫn phụ trách buổi cho đến khi nhân viên quyết định.')).toBeInTheDocument();
  expect(api.withdraw.mock.calls[0][2]).not.toBe(api.withdraw.mock.calls[1][2]);
});
