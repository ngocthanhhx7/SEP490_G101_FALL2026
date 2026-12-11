import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll } from '@jest/globals';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { VisitBoard } from '../../src/pages/staff/visit-board/VisitBoard.jsx';
import { EmployeeDispatchPage } from '../../src/pages/staff/EmployeeDispatchPage.jsx';
import { actionFor, formatDuration, formatPhone, formatReasonTime } from '../../src/utils/visit-board-format.js';
import { ApiError } from '../../src/services/api-client.js';

beforeAll(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

const MIN = 60000;
const workAreas = [{ code: 'DISTRICT_CAU_GIAY', label: 'Cầu Giấy' }, { code: 'DISTRICT_DONG_DA', label: 'Đống Đa' }];
// Synthetic rows. Times are Vietnam time on 04/11/2026.
const base = { version: 1, areaCode: 'DISTRICT_CAU_GIAY', state: 'ASSIGNED', reviewCode: null, serviceName: 'Chăm sóc tại gia',
  serviceDisplayName: 'Chăm sóc sinh hoạt thú cưng', petNames: ['Bơ'], location: 'HOME' };
const rows = {
  notCheckedIn: { ...base, id: 'v-51', bookingId: '6720a1b2c3d4e5f6a7b8c951', bookingCode: 'BK-0051', startAt: '2026-11-04T01:05:00Z', endAt: '2026-11-04T02:05:00Z',
    customerName: 'Ngô Minh Đức', sitterId: 's-1', sitterName: 'Trịnh Văn Hoà', reasons: [{ code: 'NOT_CHECKED_IN_30M', late: true, ms: 35 * MIN }] },
  notCheckedOut: { ...base, id: 'v-33', bookingId: '6720a1b2c3d4e5f6a7b8c933', bookingCode: 'BK-0033', startAt: '2026-11-03T23:00:00Z', endAt: '2026-11-03T23:30:00Z',
    state: 'IN_PROGRESS', customerName: 'Bùi Thanh Tâm', sitterId: 's-2', sitterName: 'Lê Văn Minh', reasons: [{ code: 'NOT_CHECKED_OUT_2H', late: true, ms: 130 * MIN }] },
  withdrawal: { ...base, id: 'v-38', bookingId: '6720a1b2c3d4e5f6a7b8c938', bookingCode: 'BK-0038', startAt: '2026-11-04T07:30:00Z', endAt: '2026-11-04T08:30:00Z',
    customerName: 'Vũ Hồng Nhung', sitterId: 's-3', sitterName: 'Đoàn Minh Khôi', reasons: [{ code: 'WITHDRAWAL_UNDER_12H', late: false, ms: 5 * 60 * MIN }] },
  noSitter: { ...base, id: 'v-42', bookingId: '6720a1b2c3d4e5f6a7b8c942', bookingCode: null, startAt: '2026-11-04T07:00:00Z', endAt: '2026-11-04T08:00:00Z', state: 'SCHEDULED',
    customerName: 'Trần Thị Lan', sitterId: null, sitterName: null, reasons: [{ code: 'NO_SITTER_24H', late: false, ms: 19 * 60 * MIN }] },
  shiftReached: { ...base, id: 'v-47', bookingId: '6720a1b2c3d4e5f6a7b8c947', bookingCode: 'BK-0047', startAt: '2026-11-04T01:50:00Z', endAt: '2026-11-04T02:50:00Z', state: 'SCHEDULED',
    reviewCode: 'SHIFT_START_REACHED', customerName: 'Đỗ Khánh Linh', sitterId: null, sitterName: null, reasons: [{ code: 'NO_SITTER_24H', late: true, ms: 50 * MIN }] },
  bookingChange: { ...base, id: '6af6837bddad30d9548707d8', itemKind: 'BOOKING_CHANGE', bookingChangeRequestId: '6af6837bddad30d9548707d8',
    changeScope: 'VISIT', changeVisitCount: 1, bookingId: '6720a1b2c3d4e5f6a7b8c974', bookingCode: 'BK-0074',
    startAt: '2026-11-07T10:00:00Z', endAt: '2026-11-07T10:30:00Z', expiresAt: '2026-11-07T04:00:00Z',
    customerName: 'Nguyễn Minh Anh', sitterId: 's-4', sitterName: 'Lê Hoàng An',
    reasons: [{ code: 'BOOKING_CHANGE_PENDING', late: false, ms: 72 * 60 * MIN }] },
  multi: { ...base, id: 'v-60', bookingId: '6720a1b2c3d4e5f6a7b8c960', bookingCode: 'BK-0060', startAt: '2026-11-04T01:00:00Z', endAt: '2026-11-04T02:00:00Z',
    customerName: 'Phạm Gia Hân', sitterId: 's-1', sitterName: 'Trịnh Văn Hoà', reasons: [{ code: 'NOT_CHECKED_IN_30M', late: true, ms: 40 * MIN }, { code: 'WITHDRAWAL_UNDER_12H', late: false, ms: 0 }] }
};
const needsPage = (items, extra = {}) => ({ data: { tab: 'needs-action', counts: { needsAction: items.length, needsActionLimited: false }, items, hasMore: false, ...extra } });
const allPage = (items, extra = {}) => ({ data: { tab: 'all', counts: { needsAction: 3, needsActionLimited: false }, items, hasMore: false, ...extra } });

function board(overrides = {}) {
  return {
    visitBoard: jest.fn(async params => (params.tab === 'all' ? allPage([]) : needsPage(Object.values(rows).slice(0, 5)))),
    visitContact: jest.fn().mockResolvedValue({ data: { party: 'sitter', displayName: 'Trịnh Văn Hoà', phone: '0912345678' } }),
    closureDetails: jest.fn().mockResolvedValue({ data: { ...rows.notCheckedOut, checkInAt: '2026-11-03T23:02:00Z', hasCheckInPhoto: true } }),
    closeVisit: jest.fn().mockResolvedValue({ data: { visitId: 'v-33', state: 'STAFF_CLOSED', version: 2 } }),
    ...overrides
  };
}
function Harness({ api, todayTotal = 7, ...props }) {
  const [tab, setTab] = useState('needs');
  return <MemoryRouter><VisitBoard api={api} tab={tab} onTab={setTab} todayTotal={todayTotal} workAreas={workAreas} {...props} /></MemoryRouter>;
}
const tabNamed = name => screen.getByRole('tab', { name });

test('JOB-07: opening the board from a visit notification lists only that visit', async () => {
  const api = board({ visitBoard: jest.fn(async params => (params.tab === 'all' ? allPage([rows.notCheckedIn]) : needsPage([]))) });
  const visitId = 'a'.repeat(24);
  function FromNotification() {
    const [tab, setTab] = useState('all');
    return <MemoryRouter><VisitBoard api={api} tab={tab} onTab={setTab} todayTotal={1} workAreas={workAreas} initialHandoverVisitId={visitId} /></MemoryRouter>;
  }
  render(<FromNotification />);
  expect(await screen.findByText('Buổi chăm sóc mở từ thông báo.')).toBeInTheDocument();
  expect(api.visitBoard).toHaveBeenCalledWith({ tab: 'all', visitId }, expect.anything());
  expect(await screen.findByText(rows.notCheckedIn.customerName)).toBeInTheDocument();
});

describe('tabs and counts', () => {
  test('Needs action navigates pages with Trang sau / Trang trước cursor stack', async () => {
    const api = board({ visitBoard: jest.fn(async params => params.cursor
      ? needsPage([{ ...rows.notCheckedIn, id: 'last-visit', bookingCode: 'BK-LAST' }], { nextCursor: null, hasMore: false })
      : needsPage([rows.notCheckedIn], { nextCursor: 'needs-next', hasMore: true })) });
    render(<Harness api={api} />);
    expect(await screen.findByText('Trang 1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Trang trước' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Trang sau' }));
    expect(await screen.findByText('BK-LAST')).toBeInTheDocument();
    expect(screen.getByText('Trang 2')).toBeInTheDocument();
    expect(screen.queryByText(rows.notCheckedIn.bookingCode)).not.toBeInTheDocument();
    expect(api.visitBoard).toHaveBeenCalledWith({ tab: 'needs-action', limit: 20, cursor: 'needs-next' }, expect.objectContaining({ signal: expect.anything() }));
    expect(screen.getByRole('button', { name: 'Trang sau' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Trang trước' }));
    expect(await screen.findByText(rows.notCheckedIn.bookingCode)).toBeInTheDocument();
    expect(screen.getByText('Trang 1')).toBeInTheDocument();
  });
  test('three tabs: the count of Cần xử lý comes from the API, Buổi hôm nay from the page, Tất cả buổi has none', async () => {
    render(<Harness api={board()} />);
    expect(await screen.findByRole('tab', { name: 'Cần xử lý (5)' })).toHaveAttribute('aria-selected', 'true');
    expect(tabNamed('Buổi hôm nay (7)')).toHaveAttribute('aria-selected', 'false');
    expect(tabNamed('Tất cả buổi')).toBeInTheDocument();
    expect(screen.getAllByRole('tab')).toHaveLength(3);
  });

  test('the counts do not change while searching or filtering', async () => {
    const api = board({ visitBoard: jest.fn(async params => needsPage(params.search ? [rows.notCheckedIn] : Object.values(rows).slice(0, 5), { counts: { needsAction: 5, needsActionLimited: false } })) });
    render(<Harness api={api} />);
    await screen.findByRole('tab', { name: 'Cần xử lý (5)' });
    fireEvent.change(screen.getByLabelText('Tìm buổi'), { target: { value: 'Ngô Minh' } });
    await waitFor(() => expect(api.visitBoard).toHaveBeenCalledWith({ tab: 'needs-action', limit: 20, search: 'Ngô Minh' }, expect.anything()));
    expect(await screen.findByRole('tab', { name: 'Cần xử lý (5)' })).toBeInTheDocument();
    expect(within(await screen.findByRole('region', { name: 'Buổi cần xử lý' })).getAllByRole('row')).toHaveLength(2);
  });

  test('without the board API there are two tabs and no search or filters', async () => {
    render(<Harness api={{}} todayTotal={4} />);
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Cần xử lý', 'Buổi hôm nay (4)']);
    expect(screen.queryByLabelText('Tìm buổi')).not.toBeInTheDocument();
  });

  test('the Buổi hôm nay tab hides the search and filters and the lists; the page owns that section', async () => {
    const api = board();
    render(<Harness api={api} />);
    await screen.findByRole('region', { name: 'Buổi cần xử lý' });
    fireEvent.click(tabNamed('Buổi hôm nay (7)'));
    expect(screen.queryByLabelText('Tìm buổi')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Buổi cần xử lý' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Tất cả buổi' })).not.toBeInTheDocument();
  });
});

describe('Cần xử lý table', () => {
  test('shows booking, customer, main reason, time, sitter and an action for each visit', async () => {
    render(<Harness api={board()} />);
    const table = within(await screen.findByRole('region', { name: 'Buổi cần xử lý' }));
    expect(table.getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['Buổi chăm sóc', 'Khách hàng', 'Lý do', 'Thời gian', 'Khu vực', 'Người chăm sóc', 'Thao tác']);
    const row = table.getByText('BK-0051').closest('tr');
    const [visit, customer] = within(row).getAllByRole('cell');
    expect(within(row).getByText('Cầu Giấy')).toBeVisible();
    expect(visit.querySelector('strong')).toHaveTextContent('Chăm sóc sinh hoạt thú cưng');
    expect(visit).toHaveTextContent('Bơ');
    expect(visit).toHaveTextContent('Tại nhà');
    expect(customer).toHaveTextContent('Mã lịch BK-0051');
    expect(customer.textContent).not.toContain('Mã lịch ·');
    expect(within(customer).getByRole('link', { name: 'BK-0051' })).toHaveAttribute('href', '/staff/bookings/6720a1b2c3d4e5f6a7b8c951');
    expect(within(row).getByText('Ngô Minh Đức')).toBeInTheDocument();
    expect(within(row).getByText('Chưa check-in sau 30 phút')).toBeInTheDocument();
    expect(within(row).getByText('Trễ 35 phút')).toHaveClass('visit-board__late');
    expect(within(row).getByText('Trịnh Văn Hoà')).toBeInTheDocument();
    expect(within(row).getByText('04/11/2026 · 08:05 – 09:05')).toBeInTheDocument();
  });

  test('a visit that is not late reads "Còn …" without the late style; a booking without a code shows the end of its id', async () => {
    render(<Harness api={board()} />);
    const table = within(await screen.findByRole('region', { name: 'Buổi cần xử lý' }));
    expect(table.getByText('Còn 19 giờ')).not.toHaveClass('visit-board__late');
    expect(table.getByText('Gấp')).toBeInTheDocument();
    expect(table.getByText('Còn 5 giờ')).toBeInTheDocument();
    expect(table.getByRole('button', { name: 'Giao người' })).toHaveClass('pwc-button', 'visit-board__action-btn');
    expect(table.getByRole('link', { name: '…b8c942' })).toHaveAttribute('href', '/staff/bookings/6720a1b2c3d4e5f6a7b8c942');
  });

  test('one row per visit: the main reason leads and the other reasons stay visible', async () => {
    const api = board({ visitBoard: jest.fn().mockResolvedValue(needsPage([rows.multi])) });
    render(<Harness api={api} />);
    const table = within(await screen.findByRole('region', { name: 'Buổi cần xử lý' }));
    expect(table.getAllByText('BK-0060')).toHaveLength(1);
    expect(table.getByText('Chưa check-in sau 30 phút')).toBeInTheDocument();
    expect(table.getByText('Yêu cầu rút buổi')).toBeInTheDocument();
    expect(table.getByRole('button', { name: 'Gọi người chăm sóc' })).toBeInTheDocument();
  });

  test('an overdue unassigned visit shows the overdue label when there are also no eligible sitters', async () => {
    const overdue = { ...rows.shiftReached, reviewCode: 'NO_ELIGIBLE_CANDIDATES', unassignedOverdue: true,
      reasons: [{ code: 'NO_SITTER_TO_OFFER', late: true, ms: 50 * MIN }, ...rows.shiftReached.reasons] };
    const api = board({ visitBoard: jest.fn().mockResolvedValue(needsPage([overdue])) });
    render(<Harness api={api} />);
    const table = within(await screen.findByRole('region', { name: 'Buổi cần xử lý' }));
    expect(table.getByText('Đã qua giờ hẹn, chưa có người nhận')).toBeVisible();
    expect(table.getByText('Hết người để mời')).toBeVisible();
  });

  test('says so when nothing needs action, and when a search matches nothing', async () => {
    const api = board({ visitBoard: jest.fn().mockResolvedValue(needsPage([])) });
    render(<Harness api={api} />);
    expect(await screen.findByText('Không có buổi nào cần xử lý.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Tìm buổi'), { target: { value: 'không có' } });
    expect(await screen.findByText('Không có buổi nào khớp.')).toBeInTheDocument();
  });

  test('a note tells that the list is limited when the API says so', async () => {
    const api = board({ visitBoard: jest.fn().mockResolvedValue(needsPage([rows.notCheckedIn], { counts: { needsAction: 900, needsActionLimited: true } })) });
    render(<Harness api={api} />);
    expect(await screen.findByText(/Đang hiển thị các buổi gần giờ nhất ở mỗi lý do/)).toBeInTheDocument();
  });
});

describe('search and filters', () => {
  test('search waits for 2 characters and the filters are sent to the API', async () => {
    const api = board();
    render(<Harness api={api} />);
    await screen.findByRole('region', { name: 'Buổi cần xử lý' });
    fireEvent.change(screen.getByLabelText('Tìm buổi'), { target: { value: 'N' } });
    expect(screen.getByText('Nhập ít nhất 2 ký tự để tìm.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Khu vực phục vụ'), { target: { value: 'DISTRICT_DONG_DA' } });
    fireEvent.change(screen.getByLabelText('Lý do'), { target: { value: 'NOT_CHECKED_IN_30M' } });
    await waitFor(() => expect(api.visitBoard).toHaveBeenLastCalledWith({ tab: 'needs-action', limit: 20, areaCode: 'DISTRICT_DONG_DA', reason: 'NOT_CHECKED_IN_30M' }, expect.anything()));
    expect(api.visitBoard.mock.calls.some(([params]) => 'search' in params)).toBe(false);
  });

  test('the reason filter includes UC-41 handover and UC-84 booking change reasons', async () => {
    render(<Harness api={board()} />);
    await screen.findByRole('region', { name: 'Buổi cần xử lý' });
    expect(within(screen.getByLabelText('Lý do')).getAllByRole('option').map(option => option.textContent)).toEqual([
      'Tất cả lý do', 'Nhiệm vụ hoặc sự cố cần xử lý', 'Hết người để mời', 'Chưa có người 24 giờ trước', 'Chưa check-in sau 30 phút', 'Chưa xác nhận bàn giao', 'Yêu cầu rút buổi', 'Yêu cầu đổi giờ chờ duyệt', 'Cần xác minh kết thúc', 'Chờ quản trị xác minh', 'Cần đối soát phí dịch vụ']);
    expect(within(screen.getByLabelText('Khu vực phục vụ')).getAllByRole('option').map(option => option.textContent)).toEqual(['Tất cả khu vực phục vụ', 'Cầu Giấy', 'Đống Đa']);
  });

  test('the page is told which visits are listed and whether Staff are filtering', async () => {
    const onState = jest.fn();
    render(<Harness api={board()} onState={onState} />);
    await waitFor(() => expect(onState).toHaveBeenLastCalledWith({ ids: new Set(Object.values(rows).slice(0, 5).map(row => row.id)), filtering: false }));
    fireEvent.change(screen.getByLabelText('Khu vực phục vụ'), { target: { value: 'DISTRICT_DONG_DA' } });
    await waitFor(() => expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ filtering: true })));
  });

  test('filter selects stay real labelled selects without native/custom arrows, preserve focus and leak zero R3 codes', async () => {
    const api = board();
    const { container } = render(<Harness api={api} />);
    await screen.findByRole('region', { name: 'Buổi cần xử lý' });
    const areaSelect = screen.getByLabelText('Khu vực phục vụ');
    const reasonSelect = screen.getByLabelText('Lý do');
    for (const select of [areaSelect, reasonSelect]) {
      expect(select.tagName).toBe('SELECT');
      expect(select.closest('.visit-board__filters')).not.toBeNull();
      select.focus();
      expect(document.activeElement).toBe(select);
    }
    fireEvent.change(areaSelect, { target: { value: 'DISTRICT_DONG_DA' } });
    expect(areaSelect).toHaveValue('DISTRICT_DONG_DA');
    await waitFor(() => expect(api.visitBoard).toHaveBeenLastCalledWith({ tab: 'needs-action', limit: 20, areaCode: 'DISTRICT_DONG_DA' }, expect.anything()));

    const css = readFileSync(join(globalThis.process.cwd(), 'src/pages/staff/visit-board/visit-board.css'), 'utf8');
    const selectBlocks = [...css.matchAll(/\.visit-board__filters\s+select\s*\{([^}]*)\}/g)].map(match => match[1]);
    expect(selectBlocks.length).toBeGreaterThan(0);
    const declarations = selectBlocks.join('\n');
    expect(declarations).toMatch(/\bappearance\s*:\s*none\b/);
    expect(declarations).toMatch(/-webkit-appearance\s*:\s*none\b/);
    expect(declarations).toMatch(/-moz-appearance\s*:\s*none\b/);
    expect(declarations).toMatch(/\bbackground-image\s*:\s*none\b/);
    expect(declarations).not.toMatch(/url\s*\(|linear-gradient|conic-gradient|data:image/i);
    expect(css).toMatch(/\.visit-board__filters\s+select::-ms-expand\s*\{[^}]*display\s*:\s*none/i);
    expect(css).toMatch(/\.visit-board__filters\s+select:focus-visible\s*\{[^}]*outline\s*:/i);
    expect(css).not.toMatch(/\.visit-board__filters[^}]*select\s*::(?:before|after)/i);
    expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);
  });
});

describe('actions', () => {
  test('Giao người and Đổi lịch với khách open the dispatch dialog of the visit', async () => {
    const onOpenDispatch = jest.fn();
    render(<Harness api={board()} onOpenDispatch={onOpenDispatch} />);
    const table = within(await screen.findByRole('region', { name: 'Buổi cần xử lý' }));
    fireEvent.click(within(table.getByText('Trần Thị Lan').closest('tr')).getByRole('button', { name: 'Giao người' }));
    expect(onOpenDispatch).toHaveBeenLastCalledWith('v-42');
    fireEvent.click(within(table.getByText('Đỗ Khánh Linh').closest('tr')).getByRole('button', { name: 'Đổi lịch với khách' }));
    expect(onOpenDispatch).toHaveBeenLastCalledWith('v-47');
  });

  test('a visit outside the rows the page can open has Giao người and Đổi lịch với khách locked with the reason; the other actions stay usable', async () => {
    const onOpenDispatch = jest.fn();
    const note = 'Buổi nằm ngoài 50 ca đầu của hàng đợi. Xử lý các ca sớm hơn rồi tải lại.';
    render(<Harness api={board()} onOpenDispatch={onOpenDispatch} openableIds={new Set(['v-42', 'v-51', 'v-33', 'v-38'])} />);
    const table = within(await screen.findByRole('region', { name: 'Buổi cần xử lý' }));
    const locked = within(table.getByText('Đỗ Khánh Linh').closest('tr'));
    const button = locked.getByRole('button', { name: 'Đổi lịch với khách' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(note);
    expect(locked.getByText(note)).toBeInTheDocument();
    fireEvent.click(button);
    expect(onOpenDispatch).not.toHaveBeenCalled();
    const open = within(table.getByText('Trần Thị Lan').closest('tr'));
    expect(open.getByRole('button', { name: 'Giao người' })).toBeEnabled();
    expect(open.queryByText(note)).not.toBeInTheDocument();
    expect(table.getByRole('button', { name: 'Đóng buổi' })).toBeEnabled();
    expect(table.getByRole('button', { name: 'Gọi người chăm sóc' })).toBeEnabled();
    expect(table.getByRole('button', { name: 'Xử lý yêu cầu rút' })).toBeEnabled();
    expect(table.getAllByText(note)).toHaveLength(1);
  });

  test('Xử lý yêu cầu rút opens the withdrawal review dialog directly from Cần xử lý', async () => {
    const api = board({
      withdrawalReview: jest.fn().mockResolvedValue({ data: { visitId: 'v-38', version: 3, serviceName: 'Chăm sóc tại gia',
        sitterName: 'Đoàn Minh Khôi', startAt: rows.withdrawal.startAt, endAt: rows.withdrawal.endAt, reasonCode: 'SICK', note: 'Bận đột xuất' } })
    });
    render(<Harness api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Xử lý yêu cầu rút' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(await dialog.findByText(/Đoàn Minh Khôi/)).toBeVisible();
    expect(api.withdrawalReview).toHaveBeenCalledWith('v-38', expect.anything());
  });

  test('Xem yêu cầu on a booking change row opens the UC-85 dialog, counts in tab, and filters by reason', async () => {
    const onChanged = jest.fn();
    const bookingChangeApi = {
      detail: jest.fn().mockResolvedValue({ data: {
        id: rows.bookingChange.id, bookingId: rows.bookingChange.bookingId, bookingCode: 'BK-0074',
        customerName: 'Nguyễn Minh Anh', state: 'PENDING', scope: 'VISIT', version: 2,
        sentAt: '2026-11-04T00:12:00Z', expiresAt: rows.bookingChange.expiresAt, serverNow: '2026-11-04T01:40:00Z',
        items: [{ visitId: 'v-74', oldStartAt: rows.bookingChange.startAt, oldEndAt: rows.bookingChange.endAt,
          newStartAt: '2026-11-08T10:00:00Z', newEndAt: '2026-11-08T10:30:00Z',
          sitterName: 'Lê Hoàng An', availability: 'AVAILABLE', priceVnd: 90000 }]
      } }),
      decide: jest.fn().mockResolvedValue({ data: { id: rows.bookingChange.id, state: 'APPROVED', messageCode: 'MSG126' } })
    };
    const api = board({
      bookingChange: bookingChangeApi,
      visitBoard: jest.fn(async params => needsPage(
        params.reason === 'BOOKING_CHANGE_PENDING' ? [rows.bookingChange] : [rows.notCheckedIn, rows.bookingChange],
        { counts: { needsAction: 2, needsActionLimited: false } }
      ))
    });
    render(<Harness api={api} onChanged={onChanged} />);
    expect(await screen.findByRole('tab', { name: 'Cần xử lý (2)' })).toBeInTheDocument();
    const table = within(await screen.findByRole('region', { name: 'Buổi cần xử lý' }));
    expect(table.getByText('Yêu cầu đổi giờ chờ duyệt')).toBeVisible();
    expect(table.getByText('Còn 3 ngày')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Lý do'), { target: { value: 'BOOKING_CHANGE_PENDING' } });
    await waitFor(() => expect(api.visitBoard).toHaveBeenLastCalledWith({ tab: 'needs-action', limit: 20, reason: 'BOOKING_CHANGE_PENDING' }, expect.anything()));
    fireEvent.click(await screen.findByRole('button', { name: 'Xem yêu cầu' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Yêu cầu đổi giờ' }));
    expect(await dialog.findByText(/BK-0074/)).toBeVisible();
    fireEvent.click(dialog.getByRole('button', { name: 'Duyệt' }));
    expect(await screen.findByText(/Đã lưu giờ mới/)).toBeVisible();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  test('Đóng buổi opens the close dialog; closing shows MSG71 and reloads the list and the page', async () => {
    const api = board();
    const onChanged = jest.fn();
    render(<Harness api={api} onChanged={onChanged} />);
    const row = (await screen.findByText('BK-0033')).closest('tr');
    fireEvent.click(within(row).getByRole('button', { name: 'Đóng buổi' }));
    const modal = within(await screen.findByRole('dialog'));
    fireEvent.change(await modal.findByLabelText(/Lý do/), { target: { value: 'Đã gọi xác nhận lúc 08:40.' } });
    fireEvent.click(modal.getByRole('button', { name: 'Đóng buổi' }));
    expect(await screen.findByText('Đã đóng buổi.')).toBeInTheDocument();
    expect(api.closeVisit).toHaveBeenCalledWith('v-33', { expectedVersion: 1, reason: 'Đã gọi xác nhận lúc 08:40.' }, expect.stringMatching(/^schedule:/));
    expect(onChanged).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(api.visitBoard.mock.calls.filter(([params]) => params.tab === 'needs-action').length).toBeGreaterThanOrEqual(2));
  });
});

describe('Gọi', () => {
  test('the number appears only after the click, as a phone link, and the list never had it', async () => {
    const api = board();
    render(<Harness api={api} />);
    const row = (await screen.findByText('BK-0051')).closest('tr');
    expect(row).not.toHaveTextContent(/0912/);
    expect(api.visitContact).not.toHaveBeenCalled();
    fireEvent.click(within(row).getByRole('button', { name: 'Gọi người chăm sóc' }));
    const link = await within(row).findByRole('link', { name: '0912 345 678' });
    expect(link).toHaveAttribute('href', 'tel:0912345678');
    expect(api.visitContact).toHaveBeenCalledWith('v-51', 'sitter');
    expect(api.visitContact).toHaveBeenCalledTimes(1);
  });

  test('a sitter without a verified phone number says so', async () => {
    const api = board({ visitContact: jest.fn().mockResolvedValue({ data: { party: 'sitter', displayName: 'Trịnh Văn Hoà', phone: null } }) });
    render(<Harness api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Gọi người chăm sóc' }));
    expect(await screen.findByText('Chưa có số điện thoại đã xác minh')).toBeInTheDocument();
  });

  test.each([['RESOURCE_NOT_FOUND', 404, 'Buổi này chưa có người chăm sóc để gọi.'], ['CONTACT_LOOKUP_UNAVAILABLE', 503, 'Chưa tra được số điện thoại trên hệ thống này.'],
    ['RATE_LIMITED', 429, 'Bạn xem số điện thoại quá nhanh. Thử lại sau ít phút.'], ['NETWORK_ERROR', undefined, 'Chưa lấy được số điện thoại. Thử lại.']])(
    'a %s answer shows a message and keeps the button for another try', async (code, status, message) => {
      const api = board({ visitContact: jest.fn().mockRejectedValue(new ApiError(code, status)) });
      render(<Harness api={api} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Gọi người chăm sóc' }));
      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Gọi người chăm sóc' })).toBeEnabled();
    });
});

describe('real API error', () => {
  test('a failing board API shows an alert in the Cần xử lý area with a retry, and retry loads the list', async () => {
    const visitBoard = jest.fn().mockRejectedValueOnce(new ApiError('HTTP_ERROR', 500)).mockResolvedValue(needsPage([rows.notCheckedIn]));
    render(<Harness api={board({ visitBoard })} />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Chưa tải được danh sách cần xử lý.');
    expect(screen.queryByRole('region', { name: 'Buổi cần xử lý' })).not.toBeInTheDocument();
    fireEvent.click(within(alert).getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByText('BK-0051')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('a forbidden answer is also shown as an error and never as an empty list', async () => {
    const visitBoard = jest.fn().mockRejectedValue(new ApiError('FORBIDDEN', 403));
    render(<Harness api={board({ visitBoard })} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Chưa tải được danh sách cần xử lý.');
    expect(screen.queryByText('Không có buổi nào cần xử lý.')).not.toBeInTheDocument();
  });
});

describe('Tất cả buổi', () => {
  const visit = (id, extra = {}) => ({ ...base, id, bookingId: `6720a1b2c3d4e5f6a7b8c${id.padStart(3, '0')}`, bookingCode: `BK-${id.padStart(4, '0')}`, startAt: '2026-11-04T01:30:00Z', endAt: '2026-11-04T02:30:00Z',
    customerName: 'Ngô Minh Đức', sitterId: 's-1', sitterName: 'Trịnh Văn Hoà', ...extra });

  test('lists time, booking, service, area, sitter and state; the default note explains the order', async () => {
    const api = board({ visitBoard: jest.fn().mockResolvedValue(allPage([visit('1'), visit('2', { state: 'SCHEDULED', sitterName: null, areaCode: 'DISTRICT_DONG_DA' })])) });
    render(<Harness api={api} />);
    fireEvent.click(tabNamed('Tất cả buổi'));
    const table = within(await screen.findByRole('region', { name: 'Tất cả buổi' }));
    expect(table.getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['Buổi chăm sóc', 'Khách hàng', 'Khu vực', 'Người chăm sóc', 'Trạng thái']);
    expect(table.getByText('Đống Đa')).toBeInTheDocument();
    expect(table.getByText('Chờ phân công')).toBeInTheDocument();
    expect(table.getByText('Đã nhận')).toBeInTheDocument();
    expect(screen.getByText('Các buổi từ 00:00 hôm nay trở đi, theo giờ bắt đầu.')).toBeInTheDocument();
    expect(api.visitBoard).toHaveBeenCalledWith({ tab: 'all', limit: 20 }, expect.anything());
  });

  test('searching says that past visits are included, newest first', async () => {
    const api = board({ visitBoard: jest.fn().mockResolvedValue(allPage([visit('1')])) });
    render(<Harness api={api} />);
    fireEvent.click(tabNamed('Tất cả buổi'));
    await screen.findByRole('region', { name: 'Tất cả buổi' });
    fireEvent.change(screen.getByLabelText('Tìm buổi'), { target: { value: 'Ngô Minh' } });
    expect(await screen.findByText('Kết quả tìm kiếm gồm cả các buổi đã qua, buổi mới nhất trước.')).toBeInTheDocument();
    expect(api.visitBoard).toHaveBeenCalledWith({ tab: 'all', limit: 20, search: 'Ngô Minh' }, expect.anything());
    expect(api.visitBoard.mock.calls.filter(([params]) => params.tab === 'needs-action' && params.search)).toEqual([]);
  });

  test('All visits paginates with Trang sau / Trang trước, page size selector, date filters, and Xóa bộ lọc', async () => {
    const visitBoard = jest.fn(async params => (params.cursor
      ? allPage([visit('3')])
      : allPage([visit('1'), visit('2')], { hasMore: true, nextCursor: 'cursor-1' })));
    render(<Harness api={board({ visitBoard })} />);
    fireEvent.click(tabNamed('Tất cả buổi'));
    fireEvent.click(await screen.findByRole('button', { name: 'Trang sau' }));
    await waitFor(() => expect(visitBoard).toHaveBeenCalledWith({ tab: 'all', limit: 20, cursor: 'cursor-1' }, expect.objectContaining({ signal: expect.anything() })));
    expect(await screen.findByText('BK-0003')).toBeInTheDocument();
    expect(screen.queryByText('BK-0001')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Trang sau' })).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Từ ngày'), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText('Đến ngày'), { target: { value: '2026-12-07' } });
    await waitFor(() => expect(visitBoard).toHaveBeenLastCalledWith({ tab: 'all', limit: 20, fromDate: '2026-12-01', toDate: '2026-12-07' }, expect.anything()));
    fireEvent.change(await screen.findByLabelText('Số buổi mỗi trang'), { target: { value: '50' } });
    await waitFor(() => expect(visitBoard).toHaveBeenLastCalledWith({ tab: 'all', limit: 50, fromDate: '2026-12-01', toDate: '2026-12-07' }, expect.anything()));
    expect(screen.getByText('Trang 1')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Xóa bộ lọc' }));
    await waitFor(() => expect(visitBoard).toHaveBeenLastCalledWith({ tab: 'all', limit: 50 }, expect.anything()));
  });

  test('a failed next page shows an alert with retry and still lets staff go back with Trang trước', async () => {
    const visitBoard = jest.fn(async params => {
      if (params.cursor) throw new ApiError('NETWORK_ERROR');
      return allPage([visit('1')], { hasMore: true, nextCursor: 'cursor-1' });
    });
    render(<Harness api={board({ visitBoard })} />);
    fireEvent.click(tabNamed('Tất cả buổi'));
    fireEvent.click(await screen.findByRole('button', { name: 'Trang sau' }));
    expect(await screen.findByText(/Chưa tải được danh sách buổi/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Trang trước' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Trang trước' }));
    expect(await screen.findByText('BK-0001')).toBeInTheDocument();
  });

  test('an API error shows an alert with a retry', async () => {
    let failed = false;
    const visitBoard = jest.fn(async params => {
      if (params.tab === 'needs-action') return needsPage([rows.notCheckedIn]);
      if (!failed) { failed = true; throw new ApiError('HTTP_ERROR', 500); }
      return allPage([visit('1')]);
    });
    render(<Harness api={board({ visitBoard })} />);
    fireEvent.click(tabNamed('Tất cả buổi'));
    fireEvent.click(within(await screen.findByRole('alert')).getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByText('BK-0001')).toBeInTheDocument();
  });

  test('SCHEDULED visits in Tất cả buổi show pending invitation count and Xem điều phối action', async () => {
    const onOpenDispatch = jest.fn();
    const api = board({
      visitBoard: jest.fn(async params => (params.tab === 'all'
        ? allPage([
          visit('1', { state: 'ASSIGNED' }),
          visit('2', { state: 'SCHEDULED', sitterId: null, sitterName: null, pendingInvitationCount: 5 })
        ])
        : needsPage([])))
    });
    render(<Harness api={api} onOpenDispatch={onOpenDispatch} />);
    fireEvent.click(tabNamed('Tất cả buổi'));
    const table = within(await screen.findByRole('region', { name: 'Tất cả buổi' }));
    expect(table.getByText('Đang chờ phản hồi (5 lời mời)')).toBeVisible();
    const buttons = table.getAllByRole('button', { name: 'Xem điều phối' });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(onOpenDispatch).toHaveBeenCalledWith('2');
  });
});

describe('the dispatch page', () => {
  const startAt = '2026-11-04T01:00:00Z';
  const legacy = id => ({ id, serviceName: `Ca ${id}`, startAt, endAt: '2026-11-04T02:00:00Z', areaCode: 'DISTRICT_CAU_GIAY', customerName: 'Khách thử', dispatchState: 'NEEDS_STAFF' });
  function pageApi(overrides = {}) {
    return {
      ...board({
        visitBoard: jest.fn(async params => (params.tab === 'all'
          ? allPage([{ ...base, id: 'legacy-only', bookingId: '6720a1b2c3d4e5f6a7b8c999', bookingCode: 'BK-9999',
            serviceName: 'Ca legacy-only', serviceDisplayName: 'Ca legacy-only', startAt, endAt: '2026-11-04T02:00:00Z',
            state: 'SCHEDULED', sitterId: null, sitterName: null, customerName: 'Khách thử', pendingInvitationCount: 5 }])
          : needsPage(Object.values(rows).slice(0, 5))))
      }),
      queue: jest.fn().mockResolvedValue({ data: { items: [legacy('v-42'), legacy('legacy-only')], workAreas, today: { date: '04/11/2026', asOf: startAt, summary: { total: 7, inProgress: 1, completed: 2, late: 0 } } } }),
      ...overrides
    };
  }

  test('shows stored scores and can add an eligible sitter while offers are pending via Tất cả buổi -> Xem điều phối', async () => {
    const row = { ...legacy('legacy-only'), version: 3, dispatchState: 'AWAITING_RESPONSE',
      pendingInvitation: { deadline: startAt }, pendingInvitationCount: 5,
      dispatchRanking: { at: startAt, minimumRequested: 5, eligibleCount: 6, invitedCount: 5,
        candidates: [{ sitterId: 's-1', displayName: 'Người Có Tâm', invited: true, score: 92.5,
          breakdown: [{ key: 'fit', points: 25, maximum: 30 }] }] },
      latestOffers: [{ sitterId: 's-1', offeredAt: startAt, deadline: startAt, state: 'PENDING', displayName: 'Người Có Tâm' }] };
    const api = pageApi({
      dispatchDetails: jest.fn().mockResolvedValue({ data: row }),
      candidates: jest.fn().mockResolvedValue({ data: { items: [{ sitterId: 's-6', displayName: 'Người bổ sung' }], blocked: [] } }),
      invite: jest.fn().mockResolvedValue({ data: { invitationCount: 1 } })
    });
    render(<MemoryRouter><EmployeeDispatchPage api={api} /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('tab', { name: 'Tất cả buổi' }));
    const allTable = within(await screen.findByRole('region', { name: 'Tất cả buổi' }));
    expect(allTable.getByText('Đang chờ phản hồi (5 lời mời)')).toBeVisible();
    fireEvent.click(within(allTable.getByText('Ca legacy-only').closest('tr')).getByRole('button', { name: 'Xem điều phối' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(await dialog.findByText('92,5 / 100')).toBeVisible();
    fireEvent.click(dialog.getByText('Chi tiết điểm'));
    expect(dialog.getByText('Phù hợp dịch vụ')).toBeVisible();
    expect(dialog.getByText('25 / 30')).toBeVisible();
    expect(dialog.getByText('5 lời mời đang chờ phản hồi')).toBeVisible();
    expect(dialog.getByText(/Hạn gần nhất/)).toBeVisible();
    expect(dialog.getByText(/Chờ phản hồi đến/)).toBeVisible();
    fireEvent.click(dialog.getByRole('button', { name: 'Gửi thêm lời mời' }));
    fireEvent.click(await dialog.findByRole('radio', { name: /Người bổ sung/ }));
    fireEvent.click(dialog.getByRole('button', { name: 'Gửi lời mời bổ sung', exact: true }));
    await waitFor(() => expect(api.invite).toHaveBeenCalledWith(row.id, 3, expect.any(String), 's-6', 'INVITE'));
    await waitFor(() => expect(api.dispatchDetails).toHaveBeenCalledTimes(2));
  });

  test('shows the three tabs with counts and removes the legacy system dispatch queue and duplicate withdrawal table', async () => {
    const api = pageApi({
      queue: jest.fn().mockResolvedValue({ data: {
        items: [legacy('v-42'), legacy('legacy-only')],
        withdrawalRequests: [{ id: 'v-38', serviceName: 'Chăm sóc tại gia', startAt, sitterName: 'Đoàn Minh Khôi', reasonCode: 'SICK', note: 'Bận' }],
        workAreas, today: { date: '04/11/2026', asOf: startAt, summary: { total: 7, inProgress: 1, completed: 2, late: 0 } }
      } })
    });
    render(<MemoryRouter><EmployeeDispatchPage api={api} /></MemoryRouter>);
    expect(await screen.findByRole('tab', { name: 'Cần xử lý (5)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Buổi hôm nay (7)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Tất cả buổi' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Hàng đợi tìm người của hệ thống' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Ca cần điều phối' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Yêu cầu rút buổi' })).not.toBeInTheDocument();
    expect(screen.getAllByText('Đoàn Minh Khôi')).toHaveLength(1);
  });

  test('filtering Cần xử lý updates the board without showing any legacy system queue', async () => {
    render(<MemoryRouter><EmployeeDispatchPage api={pageApi()} /></MemoryRouter>);
    await screen.findByRole('region', { name: 'Buổi cần xử lý' });
    fireEvent.change(screen.getByLabelText('Khu vực phục vụ'), { target: { value: 'DISTRICT_DONG_DA' } });
    expect(screen.queryByRole('heading', { name: 'Hàng đợi tìm người của hệ thống' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Ca cần điều phối' })).not.toBeInTheDocument();
  });

  test('Giao người on Cần xử lý and Xem điều phối on Tất cả buổi open the same dispatch dialog', async () => {
    const api = pageApi({ proposals: jest.fn(), sitters: jest.fn().mockResolvedValue({ data: { items: [] } }) });
    render(<MemoryRouter><EmployeeDispatchPage api={api} /></MemoryRouter>);
    fireEvent.click(within((await screen.findByText('Trần Thị Lan')).closest('tr')).getByRole('button', { name: 'Giao người' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Tất cả buổi' }));
    const allRow = (await screen.findByText('Ca legacy-only')).closest('tr');
    fireEvent.click(within(allRow).getByRole('button', { name: 'Xem điều phối' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  test('a visit outside the first queue page opens through its scoped detail endpoint', async () => {
    const api = pageApi({ dispatchDetails: jest.fn(async id => ({ data: { ...legacy(id), reviewCode: 'SHIFT_START_REACHED' } })) });
    render(<MemoryRouter><EmployeeDispatchPage api={api} /></MemoryRouter>);
    const table = within(await screen.findByRole('region', { name: 'Buổi cần xử lý' }));
    const action = within(table.getByText('Đỗ Khánh Linh').closest('tr')).getByRole('button', { name: 'Đổi lịch với khách' });
    expect(action).toBeEnabled();
    fireEvent.click(action);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(api.dispatchDetails).toHaveBeenCalledWith('v-47', expect.objectContaining({ signal: expect.anything() }));
  });

  test('legacy adapters without a detail endpoint keep their explicit queue limitation', async () => {
    const api = pageApi({ queue: jest.fn().mockResolvedValue({ data: { items: [legacy('v-42')], workAreas, today: { date: '04/11/2026', asOf: startAt, summary: { total: 7, inProgress: 1, completed: 2, late: 0 } } } }),
      sitters: jest.fn().mockResolvedValue({ data: { items: [] } }) });
    render(<MemoryRouter><EmployeeDispatchPage api={api} /></MemoryRouter>);
    const table = within(await screen.findByRole('region', { name: 'Buổi cần xử lý' }));
    expect(within(table.getByText('Đỗ Khánh Linh').closest('tr')).getByRole('button', { name: 'Đổi lịch với khách' })).toBeDisabled();
    expect(table.getByText('Buổi nằm ngoài 50 ca đầu của hàng đợi. Xử lý các ca sớm hơn rồi tải lại.')).toBeInTheDocument();
    fireEvent.click(within(table.getByText('Trần Thị Lan').closest('tr')).getByRole('button', { name: 'Giao người' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  test('a board error is shown in the Cần xử lý area without rendering the removed legacy queue', async () => {
    const api = pageApi({ visitBoard: jest.fn().mockRejectedValue(new ApiError('HTTP_ERROR', 500)) });
    render(<MemoryRouter><EmployeeDispatchPage api={api} /></MemoryRouter>);
    expect(await screen.findByText('Chưa tải được danh sách cần xử lý.')).toBeVisible();
    expect(screen.getByRole('tab', { name: 'Cần xử lý' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Ca cần điều phối' })).not.toBeInTheDocument();
  });

  test('the Buổi hôm nay tab shows today with unified Vietnam dates and no legacy tables', async () => {
    const api = pageApi({
      queue: jest.fn().mockResolvedValue({
        data: {
          items: [legacy('legacy-only')],
          workAreas,
          today: {
            date: '2026-12-05',
            asOf: '2026-12-05T02:47:00Z',
            summary: { total: 1, inProgress: 0, completed: 0, late: 0 },
            items: [{ ...rows.notCheckedIn, id: 'today-1' }]
          },
          withdrawalRequests: [{
            id: 'w-1',
            serviceName: 'Dắt chó đi dạo',
            startAt: '2026-12-06T09:00:00Z',
            sitterName: 'Lê Hoàng An',
            reasonCode: 'SICK',
            note: 'Cần đổi lịch.'
          }]
        }
      })
    });
    const { container } = render(<MemoryRouter><EmployeeDispatchPage api={api} /></MemoryRouter>);
    expect(await screen.findByText('Ngày 05/12/2026 · Giờ Việt Nam · Cập nhật 05/12/2026 09:47')).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Yêu cầu rút buổi' })).not.toBeInTheDocument();
    expect(container.textContent).not.toContain('2026-12-05');
    expect(container.textContent).not.toContain('05-12');
    expect(container.textContent).not.toContain('06-12');
    fireEvent.click(await screen.findByRole('tab', { name: 'Buổi hôm nay (1)' }));
    expect(screen.getByRole('heading', { name: 'Buổi hôm nay' })).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Ca cần điều phối' })).not.toBeInTheDocument();
    const todayTable = within(screen.getByRole('region', { name: 'Buổi chăm sóc hôm nay' }));
    expect(todayTable.getByRole('link', { name: 'BK-0051' })).toHaveAttribute('href', '/staff/bookings/6720a1b2c3d4e5f6a7b8c951');
  });
});

describe('format helpers', () => {
  test.each([[35 * MIN, 'Trễ 35 phút'], [130 * MIN, 'Trễ 2 giờ 10 phút'], [120 * MIN, 'Trễ 2 giờ'], [49 * 3600000, 'Trễ 2 ngày']])('late %d ms reads %s', (ms, text) =>
    expect(formatReasonTime({ late: true, ms })).toBe(text));
  test.each([[50 * MIN, 'Còn 50 phút'], [5 * 60 * MIN, 'Còn 5 giờ'], [19 * 60 * MIN, 'Còn 19 giờ'], [49 * 3600000, 'Còn 2 ngày']])('%d ms left reads %s', (ms, text) =>
    expect(formatReasonTime({ late: false, ms })).toBe(text));
  test('negative durations read as zero', () => expect(formatDuration(-5)).toBe('0 phút'));
  test.each([['0912345678', '0912 345 678'], ['02437654321', '02437654321']])('formatPhone(%s)', (input, expected) => expect(formatPhone(input)).toBe(expected));
  test('actionFor picks the action of the main reason and none for a row without reasons', () => {
    expect(actionFor(rows.noSitter)).toEqual({ kind: 'dispatch', label: 'Giao người' });
    expect(actionFor(rows.shiftReached)).toEqual({ kind: 'dispatch', label: 'Đổi lịch với khách' });
    expect(actionFor(rows.notCheckedIn)).toMatchObject({ kind: 'call', party: 'sitter' });
    expect(actionFor(rows.withdrawal)).toEqual({ kind: 'withdrawal', label: 'Xử lý yêu cầu rút' });
    expect(actionFor(rows.bookingChange)).toEqual({ kind: 'booking-change', label: 'Xem yêu cầu' });
    expect(actionFor(rows.notCheckedOut)).toEqual({ kind: 'close', label: 'Đóng buổi' });
    expect(actionFor({ reasons: [] })).toBeNull();
  });
});

// UC-38: Giao lại from "Tất cả buổi" and from the withdrawal review dialog.
describe('UC-38 Giao lại entry points', () => {
  const visit = (id, extra = {}) => ({ ...base, id, bookingId: `6720a1b2c3d4e5f6a7b8c${id.padStart(3, '0')}`, bookingCode: `BK-${id.padStart(4, '0')}`, startAt: '2026-11-04T01:30:00Z', endAt: '2026-11-04T02:30:00Z',
    customerName: 'Ngô Minh Đức', sitterId: 's-1', sitterName: 'Trịnh Văn Hoà', ...extra });

  test('the all-visits list offers it for an accepted visit that has a sitter, with the board view to return to', async () => {
    const api = board({ visitWorkflow: jest.fn(), visitBoard: jest.fn(async params => (params.tab === 'all' ? allPage([visit('1'), visit('2', { state: 'SCHEDULED', sitterId: null, sitterName: null })]) : needsPage([]))) });
    render(<Harness api={api} />);
    fireEvent.click(tabNamed('Tất cả buổi'));
    const table = within(await screen.findByRole('region', { name: 'Tất cả buổi' }));
    const links = table.getAllByRole('link', { name: 'Giao lại' });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', expect.stringMatching(/^\/staff\/visits\/1\/reassign$/));
  });

  test('the withdrawal review dialog keeps its two choices and adds Giao lại', async () => {
    const onReassign = jest.fn();
    const api = board({ withdrawalReview: jest.fn().mockResolvedValue({ data: { visitId: 'v-38', version: 3, serviceName: 'Chăm sóc tại nhà', sitterName: 'Đoàn Minh Khôi',
      startAt: '2026-11-04T07:30:00Z', endAt: '2026-11-04T08:30:00Z', reasonCode: 'SICK', note: null } }) });
    render(<Harness api={api} onReassign={onReassign} initialWithdrawalId={'a'.repeat(24)} />);
    const dialog = within(await screen.findByRole('dialog'));
    await dialog.findByText(/Đoàn Minh Khôi/);
    expect(dialog.getByRole('option', { name: 'Chấp nhận rút, sắp xếp lại ca' })).toBeInTheDocument();
    expect(dialog.getByRole('option', { name: 'Chưa chấp nhận, giữ phân công' })).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Giao lại' }));
    expect(onReassign).toHaveBeenCalledWith('a'.repeat(24), '/staff/dispatch?tab=needs');
  });

  test('a directed withdrawal opens review without a direct reassignment shortcut', async () => {
    const onReassign = jest.fn();
    const api = board({
      visitBoard: jest.fn().mockResolvedValue(needsPage([{ ...rows.withdrawal, withdrawalRequiresCustomerConfirmation: true }])),
      withdrawalReview: jest.fn().mockResolvedValue({ data: { visitId: 'v-38', version: 3,
        startAt: rows.withdrawal.startAt, endAt: rows.withdrawal.endAt, requiresCustomerConfirmation: true } })
    });
    render(<Harness api={api} onReassign={onReassign} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Xử lý yêu cầu rút' }));
    const dialog = within(await screen.findByRole('dialog'));
    await dialog.findByText(/Lịch khách chỉ định cần khách xác nhận/);
    expect(dialog.queryByRole('button', { name: 'Giao lại' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Giao lại' })).not.toBeInTheDocument();
    expect(onReassign).not.toHaveBeenCalled();
  });
});
