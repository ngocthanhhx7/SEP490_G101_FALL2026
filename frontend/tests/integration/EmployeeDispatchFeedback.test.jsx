import { beforeAll } from '@jest/globals';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation, useSearchParams } from 'react-router-dom';
import { EmployeeDispatchPage } from '../../src/pages/staff/EmployeeDispatchPage.jsx';

beforeAll(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

const sitterId = 'a'.repeat(24);
const visit = (id, extra = {}) => ({
  id, bookingId: 'b'.repeat(24), serviceName: `Buổi ${id}`, customerName: 'Khách thử',
  state: 'SCHEDULED', version: 0, dispatchState: 'NEEDS_STAFF',
  reviewCode: 'STAFF_REVIEW_REQUIRED', sitterId: null,
  startAt: '2026-12-10T02:00:00Z', endAt: '2026-12-10T03:00:00Z',
  reasons: [{ code: 'NO_SITTER_TO_OFFER', late: false, ms: 3600000 }], ...extra
});

function fixture({ replacement = false, invitation = false, handoverRequired = false, note = false } = {}) {
  const visits = [visit('A', { handoverRequired, ...(note && { accessNoteToken: 'visit-context' }) }), visit('B', replacement ? { requestedSitterId: 'c'.repeat(24) } : {})];
  let assigned = false;
  const items = () => visits.filter(row => !assigned || row.id !== 'A');
  const api = {
    accessNotes: jest.fn(async id => ({ data: { visitId: id, privateAccessNotes: 'Cổng xanh' } })),
    queue: jest.fn(async () => ({ data: { items: items(), workAreas: [] } })),
    visitBoard: jest.fn(async () => ({ data: { items: items(), counts: { needsAction: items().length }, hasMore: false } })),
    dispatchDetails: jest.fn(async id => {
      if (assigned && id === 'A') throw { status: 404, code: 'RESOURCE_NOT_FOUND' };
      return { data: visits.find(row => row.id === id) };
    }),
    candidates: jest.fn(async () => ({ data: { items: [{
      sitterId, displayName: 'Nguyễn Thu Hà', employmentType: invitation ? 'PART_TIME' : 'FULL_TIME',
      canAssignDirectly: !invitation
    }], blocked: [] } })),
    invite: jest.fn(async id => {
      if (invitation) return { data: { state: 'PENDING', sitterName: 'Nguyễn Thu Hà',
        invitations: [{ deadline: '2026-12-10T01:00:00Z' }] } };
      assigned = true;
      return { data: { state: 'ASSIGNED', visitId: id, sitterId, sitterName: 'Nguyễn Thu Hà', version: 1 } };
    }),
    propose: jest.fn(async () => ({ data: { id: 'proposal-B', state: 'PENDING_CUSTOMER_CONFIRMATION' } }))
  };
  render(<MemoryRouter><EmployeeDispatchPage api={api} /></MemoryRouter>);
  return api;
}

async function openVisit(id) {
  const cell = await screen.findByText(`Buổi ${id}`);
  fireEvent.click(within(cell.closest('tr')).getByRole('button', { name: 'Giao người' }));
  const dialog = await screen.findByRole('dialog', { name: 'Chi tiết điều phối' });
  fireEvent.click(await within(dialog).findByRole('radio', { name: /Nguyễn Thu Hà/ }));
  return within(dialog);
}

test.each([true, false])('Assign displays the handover instructions only for a previous assignment (%s)', async handoverRequired => {
  fixture({ handoverRequired });
  const dialog = await openVisit('A');
  const note = dialog.queryByText('Buổi này đã có người chăm sóc trước. Người nhận mới phải xác nhận bàn giao ít nhất 1 giờ trước buổi; nếu nhận khi còn chưa tới 1 giờ thì xác nhận ngay, trước khi check-in.');
  if (handoverRequired) expect(note.closest('section')).toHaveAccessibleName('Thông tin tóm tắt ca chăm sóc');
  else expect(note).not.toBeInTheDocument();
});

test('Staff open a scoped note on demand from the board or dispatch and close it without retaining text', async () => {
  const api = fixture({ note: true });
  const button = { name: 'Xem ghi chú vào nhà' };
  const open = await screen.findByRole('button', button);
  expect(api.accessNotes).not.toHaveBeenCalled();
  fireEvent.click(open);
  expect(await screen.findByText('Cổng xanh')).toBeVisible();
  expect(api.accessNotes).toHaveBeenCalledWith('A', { visitContext: 'visit-context' });
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Đóng' }));
  expect(screen.queryByText('Cổng xanh')).not.toBeInTheDocument();
  const dialog = await openVisit('A');
  fireEvent.click(dialog.getByRole('button', button));
  expect(await screen.findByText('Cổng xanh')).toBeVisible();
  expect(api.accessNotes).toHaveBeenCalledTimes(2);
});

async function assignVisitA() {
  const dialog = await openVisit('A');
  fireEvent.click(dialog.getByRole('button', { name: 'Giao buổi', exact: true }));
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Xác nhận giao buổi' }));
  await screen.findByText('Giao buổi thành công');
}

test('direct assignment closes dispatch, preserves page success and never reloads the assigned visit', async () => {
  const api = fixture();
  await assignVisitA();
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  await waitFor(() => expect(api.queue).toHaveBeenCalledTimes(2));
  expect(screen.getByText('Giao buổi thành công')).toBeVisible();
  expect(screen.getByText(/Đã giao buổi cho Nguyễn Thu Hà/)).toBeVisible();
  expect(screen.queryByText(/Chưa tải được ca này/)).not.toBeInTheDocument();
  expect(api.dispatchDetails.mock.calls.map(([id]) => id)).toEqual(['A']);
});

test('opening another visit after assignment does not reuse the previous success message', async () => {
  fixture();
  await assignVisitA();
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  const dialog = await openVisit('B');
  expect(dialog.queryByText('Giao buổi thành công')).not.toBeInTheDocument();
  expect(dialog.queryByText(/Đã giao buổi cho Nguyễn Thu Hà/)).not.toBeInTheDocument();
});

test('reopening a visit clears its proposal and command feedback while keeping page feedback after close', async () => {
  const api = fixture({ replacement: true });
  const dialog = await openVisit('B');
  fireEvent.click(dialog.getByRole('button', { name: 'Gửi đề xuất đổi người cho khách' }));
  await dialog.findByText('Đã xác nhận.');
  await waitFor(() => expect(api.dispatchDetails).toHaveBeenCalledTimes(2));
  fireEvent.click(dialog.getByRole('button', { name: 'Đóng', exact: true }));
  expect(screen.getByText('Đã xác nhận.')).toBeVisible();
  expect(screen.getByText('Đã gửi đề xuất lịch mới, đang chờ khách xác nhận.')).toBeVisible();
  const reopened = await openVisit('B');
  expect(reopened.queryByText('Đã xác nhận.')).not.toBeInTheDocument();
  expect(reopened.getByRole('button', { name: 'Gửi mời tự động' })).toBeVisible();
  expect(screen.queryByText('Đã gửi đề xuất lịch mới, đang chờ khách xác nhận.')).not.toBeInTheDocument();
});

test('opening another visit clears the previous invitation toast and keeps invitation detail refresh', async () => {
  const api = fixture({ invitation: true });
  const dialog = await openVisit('A');
  fireEvent.click(dialog.getByRole('button', { name: 'Gửi lời mời', exact: true }));
  await dialog.findByText(/Nguyễn Thu Hà.*phản hồi/);
  await waitFor(() => expect(api.dispatchDetails).toHaveBeenCalledTimes(2));
  fireEvent.click(dialog.getByRole('button', { name: 'Đóng', exact: true }));
  expect(screen.getByText(/Nguyễn Thu Hà.*phản hồi/)).toBeVisible();
  const next = await openVisit('B');
  expect(next.queryByText(/Nguyễn Thu Hà.*phản hồi/)).not.toBeInTheDocument();
  expect(next.queryByText('Đã xác nhận.')).not.toBeInTheDocument();
});

test.each([
  ['Cần xử lý', 'Giao người'],
  ['Tất cả buổi', 'Xem điều phối']
])('explains a blocked visit opening from %s and reconciles with the original operation key', async (tab, action) => {
  const api = fixture();
  api.invite.mockRejectedValueOnce({ code: 'TIMEOUT' });
  const dialog = await openVisit('A');
  fireEvent.click(dialog.getByRole('button', { name: 'Giao buổi', exact: true }));
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Xác nhận giao buổi' }));
  await dialog.findByText('Chưa nhận được xác nhận. Kiểm tra lại cùng yêu cầu.');
  // Native close can reach the page even though the pending dialog's close controls are disabled.
  const modal = screen.getByRole('dialog');
  modal.close();
  fireEvent(modal, new window.Event('close'));
  if (tab === 'Tất cả buổi') fireEvent.click(screen.getByRole('tab', { name: tab }));
  const row = (await screen.findByText('Buổi B')).closest('tr');
  fireEvent.click(within(row).getByRole('button', { name: action }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('Yêu cầu trước chưa có xác nhận. Kiểm tra lại yêu cầu đó trước khi mở ca khác.');
  expect(api.dispatchDetails.mock.calls.map(([id]) => id)).toEqual(['A']);
  fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra lại cùng yêu cầu' }));
  await screen.findByText('Giao buổi thành công');
  expect(api.invite).toHaveBeenCalledTimes(2);
  expect(api.invite.mock.calls[1]).toEqual(api.invite.mock.calls[0]);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  const nextRow = (await screen.findByText('Buổi B')).closest('tr');
  fireEvent.click(within(nextRow).getByRole('button', { name: action }));
  expect(await screen.findByRole('dialog', { name: 'Chi tiết điều phối' })).toBeVisible();
  await waitFor(() => expect(api.dispatchDetails.mock.calls.map(([id]) => id)).toEqual(['A', 'B']));
});

test('keeps the reassignment notice when returning from Giao lại with tab=needs', async () => {
  const notice = 'Trần Thử Hà đã nhận buổi ngày 14/12/2026 lúc 05:00. Khách và cả hai người chăm sóc đã được báo.';
  const api = {
    queue: jest.fn(async () => ({ data: { items: [], workAreas: [] } })),
    visitBoard: jest.fn(async () => ({ data: { items: [], counts: { needsAction: 0 }, hasMore: false } }))
  };
  let currentSearch = '?tab=needs';
  function DispatchRouteHarness() {
    const location = useLocation();
    const [params] = useSearchParams();
    currentSearch = location.search;
    return <EmployeeDispatchPage api={api}
      initialTab={['needs', 'today', 'all'].includes(params.get('tab')) ? params.get('tab') : undefined}
      reassignedNotice={location.state?.reassigned} />;
  }
  render(
    <MemoryRouter initialEntries={[{ pathname: '/staff/dispatch', search: '?tab=needs', state: { reassigned: notice } }]}>
      <DispatchRouteHarness />
    </MemoryRouter>
  );
  await waitFor(() => expect(currentSearch).toBe(''));
  expect(screen.getByText('Đã đổi người chăm sóc')).toBeVisible();
  expect(screen.getByText(notice)).toBeVisible();
});
