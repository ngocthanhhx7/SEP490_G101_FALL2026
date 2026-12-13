import { beforeAll } from '@jest/globals';
import { act, render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { EmployeeInvitationsPage } from '../../src/pages/sitter/EmployeeInvitationsPage.jsx';
import { SitterVisitCard } from '../../src/pages/sitter/SitterVisitCard.jsx';
import { EmployeeDispatchPage } from '../../src/pages/staff/EmployeeDispatchPage.jsx';
import { createEmployeeSchedulingApi } from '../../src/services/employee-scheduling-api.js';
import { MemoryRouter } from 'react-router-dom';
import { DirectedBookingProposalPage } from '../../src/pages/customer/DirectedBookingProposalPage.jsx';
import { StaffTravelMonitor } from '../../src/pages/staff/StaffTravelMonitor.jsx';

afterEach(cleanup);
// The dispatch page also asks for the Staff visit board; answer it here so these tests keep checking the travel requests only.
const withoutClosures = request => (path, ...rest) => (/\/(closable-visits|visit-board)(\?|$)/.test(path) ? Promise.resolve({ data: { items: [], counts: { needsAction: 0 } } }) : request(path, ...rest));
test.each([false, undefined])('dispatch omits travel requests when travel capability is %s', async visitTravelEnabled => {
  const request = jest.fn().mockResolvedValue({ data: { items: [], visitTravelEnabled } });
  render(<EmployeeDispatchPage api={createEmployeeSchedulingApi(withoutClosures(request))} />);
  await waitFor(() => expect(screen.queryByText('Đang tải ca…')).not.toBeInTheDocument());

  expect(screen.queryByRole('heading', { name: 'Hàng đợi tìm người của hệ thống' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Ca đang đến điểm chăm sóc' })).not.toBeInTheDocument();
  expect(screen.queryByText('Chưa tải được các ca di chuyển.')).not.toBeInTheDocument();
  expect(request.mock.calls.map(([path]) => path)).toEqual(['/employee-scheduling/dispatch']);
});

test('dispatch hides travel card when travel capability is enabled but empty, and shows it when travel rows exist', async () => {
  const emptyRequest = jest.fn()
    .mockResolvedValueOnce({ data: { items: [], visitTravelEnabled: true } })
    .mockResolvedValueOnce({ data: { items: [], nextCursor: null } });
  const { unmount } = render(<EmployeeDispatchPage api={createEmployeeSchedulingApi(withoutClosures(emptyRequest))} />);
  await waitFor(() => expect(emptyRequest.mock.calls.map(([path]) => path)).toEqual([
    '/employee-scheduling/dispatch', '/employee-scheduling/travel-visits'
  ]));
  expect(screen.queryByRole('heading', { name: 'Ca đang đến điểm chăm sóc' })).not.toBeInTheDocument();
  expect(screen.queryByText('Chưa có ca trong thời gian di chuyển.')).not.toBeInTheDocument();
  unmount();

  const request = jest.fn()
    .mockResolvedValueOnce({ data: { items: [], visitTravelEnabled: true } })
    .mockResolvedValueOnce({ data: { items: [{ id: 'visit', serviceName: 'Synthetic travel row',
      startAt: '2026-11-03T02:00:00Z', endAt: '2026-11-03T03:00:00Z' }] } })
    .mockResolvedValue({ data: { items: [], visitTravelEnabled: true } });
  render(<EmployeeDispatchPage api={createEmployeeSchedulingApi(withoutClosures(request))} />);

  expect(await screen.findByText('Synthetic travel row')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Ca đang đến điểm chăm sóc' })).toBeVisible();
  expect(request.mock.calls.map(([path]) => path)).toEqual([
    '/employee-scheduling/dispatch', '/employee-scheduling/travel-visits'
  ]);

  fireEvent.click(screen.getByRole('button', { name: 'Tải lại lịch điều phối' }));
  await waitFor(() => expect(screen.queryByText('Đang tải ca…')).not.toBeInTheDocument());
  expect(screen.getByText('Synthetic travel row')).toBeVisible();
  expect(request.mock.calls.map(([path]) => path)).toEqual([
    '/employee-scheduling/dispatch', '/employee-scheduling/travel-visits', '/employee-scheduling/dispatch'
  ]);
});

test.each([['HTTP 500', { status: 500 }], ['network', new Error('Offline')]])(
  'dispatch shows the travel error for an enabled feature with a %s failure', async (_label, error) => {
    const request = jest.fn()
      .mockResolvedValueOnce({ data: { items: [], visitTravelEnabled: true } })
      .mockRejectedValueOnce(error);
    render(<EmployeeDispatchPage api={createEmployeeSchedulingApi(withoutClosures(request))} />);

    expect(await screen.findByText('Chưa tải được các ca di chuyển.')).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Hàng đợi tìm người của hệ thống' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Các ca đang di chuyển' })).not.toBeInTheDocument();
  }
);

test('Staff travel monitor pages assigned visits without exposing employee mutation controls', async () => {
  const api = { travelVisits: jest.fn().mockResolvedValueOnce({ data: { items: [{ id: 'visit', sitterId: 'employee',
    serviceName: 'Synthetic live care', areaCode: 'HANOI', startAt: '2026-12-05T02:47:00Z', endAt: '2026-12-05T03:47:00Z' }], nextCursor: 'next' } })
    .mockResolvedValue({ data: { items: [], nextCursor: null } }) };
  render(<StaffTravelMonitor api={api} />);
  expect(await screen.findByText('Synthetic live care')).toBeInTheDocument();
  expect(screen.getByText('05/12/2026 09:47')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Chia sẻ vị trí' })).not.toBeInTheDocument();
  const pagination = screen.getByRole('navigation', { name: 'Phân trang ca di chuyển' });
  const tableRegion = screen.getByRole('region', { name: 'Các ca đang di chuyển' });
  expect(tableRegion.nextElementSibling).toBe(pagination);
  fireEvent.click(screen.getByRole('button', { name: 'Trang ca di chuyển sau' }));
  await waitFor(() => expect(api.travelVisits).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'next' })));
  expect(screen.getByRole('navigation', { name: 'Phân trang ca di chuyển' })).toBeInTheDocument();
});

test('Staff travel monitor hides the whole card when empty and hides pagination on a single page', async () => {
  const emptyApi = { travelVisits: jest.fn().mockResolvedValue({ data: { items: [], nextCursor: null } }) };
  const { unmount } = render(<StaffTravelMonitor api={emptyApi} />);
  await waitFor(() => expect(emptyApi.travelVisits).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('heading', { name: 'Ca đang đến điểm chăm sóc' })).not.toBeInTheDocument();
  expect(screen.queryByText('Chưa có ca trong thời gian di chuyển.')).not.toBeInTheDocument();
  expect(screen.queryByRole('navigation', { name: 'Phân trang ca di chuyển' })).not.toBeInTheDocument();
  unmount();

  const singlePageApi = { travelVisits: jest.fn().mockResolvedValue({ data: { items: [{ id: 'visit-1', sitterId: 'employee',
    serviceName: 'Single travel row', areaCode: 'HANOI', startAt: '2026-12-05T02:47:00Z', endAt: '2026-12-05T03:47:00Z' }], nextCursor: null } }) };
  render(<StaffTravelMonitor api={singlePageApi} />);
  expect(await screen.findByText('Single travel row')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Ca đang đến điểm chăm sóc' })).toBeVisible();
  expect(screen.queryByRole('navigation', { name: 'Phân trang ca di chuyển' })).not.toBeInTheDocument();
});

test('Staff travel monitor maps known areaCode to Vietnamese area name and keeps unknown code as-is', async () => {
  const workAreas = [{ code: 'DISTRICT_DONG_DA', label: 'Khu vực Đống Đa' }];
  const api = {
    travelVisits: jest.fn().mockResolvedValue({
      data: {
        items: [
          { id: 'visit-known', sitterId: 'emp-1', sitterName: 'Lê Hoàng An', serviceName: 'Dắt chó đi dạo', areaCode: 'DISTRICT_DONG_DA', startAt: '2026-12-05T09:00:00Z', endAt: '2026-12-05T09:30:00Z' },
          { id: 'visit-unknown', sitterId: 'emp-2', sitterName: 'Phạm Thu Hà', serviceName: 'Chăm sóc tại nhà', areaCode: 'UNKNOWN_AREA_99', startAt: '2026-12-05T09:10:00Z', endAt: '2026-12-05T09:40:00Z' }
        ],
        nextCursor: null
      }
    })
  };
  const { unmount } = render(<StaffTravelMonitor api={api} workAreas={workAreas} />);
  expect(await screen.findByText('Khu vực Đống Đa')).toBeVisible();
  expect(screen.queryByText('DISTRICT_DONG_DA')).not.toBeInTheDocument();
  expect(screen.getByText('UNKNOWN_AREA_99')).toBeVisible();
  unmount();

  const request = jest.fn()
    .mockResolvedValueOnce({ data: { items: [], visitTravelEnabled: true, workAreas } })
    .mockResolvedValueOnce({ data: { items: [{ id: 'visit-page', sitterName: 'Lê Hoàng An', serviceName: 'Dắt chó đi dạo', areaCode: 'DISTRICT_DONG_DA', startAt: '2026-12-05T09:00:00Z', endAt: '2026-12-05T09:30:00Z' }] } });
  render(<EmployeeDispatchPage api={createEmployeeSchedulingApi(withoutClosures(request))} />);
  expect(await screen.findByText('Khu vực Đống Đa')).toBeVisible();
  expect(screen.queryByText('DISTRICT_DONG_DA')).not.toBeInTheDocument();
});
const fixture = () => ({
  offers: jest.fn().mockResolvedValue({ data: { items: [{ id: 'offer', version: 2, canRespond: true, serviceName: 'Chăm sóc tại gia',
    startAt: '2026-11-03T02:00:00Z', endAt: '2026-11-03T03:00:00Z', deadline: '2026-11-01T02:15:00Z', areaCode: 'CITY_HANOI', state: 'PENDING', pets: [{ name: 'Milo' }] }] } }),
  assignments: jest.fn().mockResolvedValue({ data: { items: [] } }),
  load: jest.fn().mockResolvedValue({ data: { options: [{ code: 'DISTRICT_DONG_DA', label: 'Khu vực Đống Đa' }] } }),
  respond: jest.fn().mockResolvedValue({ data: { state: 'ASSIGNED' } }),
  queue: jest.fn().mockResolvedValue({ data: { items: [] } }), plans: jest.fn().mockResolvedValue({ data: { items: [{ id: 'booking', version: 3, customerVisitCount: 1, paymentState: 'PAID' }] } }),
  preview: jest.fn().mockResolvedValue({ data: { bookingId: 'booking', version: 3, shifts: [{ sequence: 0, serviceName: 'Lưu trú', startAt: '2026-11-03T01:00:00Z', endAt: '2026-11-03T09:00:00Z' }] } }),
  finalize: jest.fn().mockResolvedValue({ data: { state: 'SCHEDULED' } }), invite: jest.fn().mockResolvedValue({ data: { state: 'PENDING' } })
});

test('employee sees scoped invitations and explicitly accepts their version', async () => {
  const api = fixture(); render(<MemoryRouter><EmployeeInvitationsPage api={api} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Nhận việc' }));
  await waitFor(() => expect(api.respond).toHaveBeenCalledWith('offer', 'acceptances', 2, expect.stringMatching(/^schedule:/)));
  await waitFor(() => expect(api.offers.mock.calls.length).toBeGreaterThan(1));
  expect(await screen.findByText('Bạn đã nhận buổi ngày 03/11/2026 lúc 09:00.')).toBeVisible();
});

test('employee can page through invitation history and return without changing assignment pagination', async () => {
  const api = fixture();
  api.offers.mockResolvedValueOnce({ data: { items: [], nextCursor: 'next-offer' } }).mockResolvedValue({ data: { items: [], nextCursor: null } });
  render(<MemoryRouter><EmployeeInvitationsPage api={api} /></MemoryRouter>);
  const next = await screen.findByRole('button', { name: 'Trang lời mời sau' });
  await waitFor(() => expect(next).toBeEnabled()); fireEvent.click(next);
  await waitFor(() => expect(api.offers).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'next-offer' })));
  fireEvent.click(screen.getByRole('button', { name: 'Trang lời mời trước' }));
  await waitFor(() => expect(api.offers).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: undefined })));
  expect(api.assignments).toHaveBeenCalledTimes(1);
});

test('assigned-visit filters send date, area and status to the server and reset the cursor', async () => {
  const api = fixture();
  api.assignments.mockResolvedValueOnce({ data: { items: [], nextCursor: 'assignment-page-2' } });
  render(<MemoryRouter><EmployeeInvitationsPage api={api} /></MemoryRouter>);
  await screen.findByRole('heading', { name: 'Ca đã nhận' });
  expect(Array.from(screen.getByLabelText('Trạng thái').options, option => option.value))
    .toEqual(['', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']);
  fireEvent.click(await screen.findByRole('button', { name: 'Trang ca sau' }));
  await waitFor(() => expect(api.assignments).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'assignment-page-2' })));
  fireEvent.change(screen.getByLabelText('Từ ngày'), { target: { value: '2026-10-01' } });
  await waitFor(() => expect(api.assignments).toHaveBeenLastCalledWith(expect.objectContaining({ fromDate: '2026-10-01', cursor: undefined })));
  fireEvent.change(screen.getByLabelText('Đến ngày'), { target: { value: '2026-10-31' } });
  fireEvent.change(screen.getByLabelText('Khu vực'), { target: { value: 'DISTRICT_DONG_DA' } });
  fireEvent.change(screen.getByLabelText('Trạng thái'), { target: { value: 'IN_PROGRESS' } });
  await waitFor(() => expect(api.assignments).toHaveBeenLastCalledWith(expect.objectContaining({
    fromDate: '2026-10-01', toDate: '2026-10-31', areaCode: 'DISTRICT_DONG_DA', state: 'IN_PROGRESS', cursor: undefined
  })));
});

test('uncertain invitation response freezes other commands and repeats exactly the same operation', async () => {
  const api = fixture(); api.respond.mockRejectedValueOnce({ code: 'TIMEOUT' }); render(<MemoryRouter><EmployeeInvitationsPage api={api} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Nhận việc' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Kiểm tra lại yêu cầu' }));
  await waitFor(() => expect(api.respond).toHaveBeenCalledTimes(2));
  expect(api.respond.mock.calls[0]).toEqual(api.respond.mock.calls[1]);
  expect(await screen.findByText('Bạn đã nhận buổi ngày 03/11/2026 lúc 09:00.')).toBeVisible();
});

test('Staff sees automatic search in Tất cả buổi and only intervenes on a dispatch escalation', async () => {
  const api = fixture();
  const searching = { id: 'searching', bookingId: '6720a1b2c3d4e5f6a7b8c801', serviceName: 'Ca hệ thống', state: 'SCHEDULED', dispatchState: 'SYSTEM_SEARCHING', startAt: '2026-11-03T01:00:00Z', endAt: '2026-11-03T02:00:00Z' };
  const review = { id: 'review', bookingId: '6720a1b2c3d4e5f6a7b8c802', serviceName: 'Ca cần xử lý', state: 'SCHEDULED', version: 3, dispatchState: 'NEEDS_STAFF', reviewCode: 'STAFF_REVIEW_REQUIRED', startAt: '2026-11-03T03:00:00Z', endAt: '2026-11-03T04:00:00Z', reasons: [{ code: 'NO_SITTER_TO_OFFER', late: false, ms: 3600000 }] };
  api.queue.mockResolvedValue({ data: { items: [searching, review] } });
  api.visitBoard = jest.fn(async params => params.tab === 'all'
    ? { data: { tab: 'all', counts: { needsAction: 1 }, items: [searching, review], hasMore: false } }
    : { data: { tab: 'needs-action', counts: { needsAction: 1 }, items: [review], hasMore: false } });
  render(<MemoryRouter><EmployeeDispatchPage api={api} /></MemoryRouter>);
  expect(await screen.findByText('Ca cần xử lý')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Xác nhận kế hoạch' })).not.toBeInTheDocument();
  expect(api.plans).not.toHaveBeenCalled(); expect(api.finalize).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Giao người' }));
  fireEvent.click(screen.getByRole('button', { name: 'Gửi mời tự động' }));
  await waitFor(() => expect(api.invite).toHaveBeenCalledWith('review', 3, expect.any(String), undefined));
});

test('Staff sees MSG91 after sending an offer with the server deadline, including after retry', async () => {
  const api = fixture(), sitterId = 'b'.repeat(24);
  const review = { id: 'review', bookingId: '6720a1b2c3d4e5f6a7b8c802', serviceName: 'Ca cần xử lý', state: 'SCHEDULED', version: 3, dispatchState: 'NEEDS_STAFF', reviewCode: 'STAFF_REVIEW_REQUIRED',
    startAt: '2026-11-03T03:00:00Z', endAt: '2026-11-03T04:00:00Z', reasons: [{ code: 'NO_SITTER_TO_OFFER', late: false, ms: 3600000 }] };
  api.queue.mockResolvedValue({ data: { items: [review] } });
  api.visitBoard = jest.fn().mockResolvedValue({ data: { tab: 'needs-action', counts: { needsAction: 1 }, items: [review], hasMore: false } });
  api.candidates = jest.fn().mockResolvedValue({ data: { items: [{ sitterId, displayName: 'Nhật Hạ', employmentType: 'PART_TIME' }] } });
  api.invite.mockRejectedValueOnce({ code: 'TIMEOUT' }).mockResolvedValueOnce({ data: {
    state: 'PENDING', sitterId, invitations: [{ sitterId, deadline: '2026-11-02T05:07:00Z' }]
  } });
  render(<MemoryRouter><EmployeeDispatchPage api={api} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Giao người' }));
  fireEvent.click(await screen.findByRole('radio', { name: /Nhật Hạ/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Gửi lời mời' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Kiểm tra lại yêu cầu' }));
  expect(await screen.findByText('Đã gửi lời mời cho Nhật Hạ. Hạn phản hồi là 12:07.')).toBeVisible();
  expect(api.invite.mock.calls[0]).toEqual(api.invite.mock.calls[1]);
});

test('legacy dispatch fallback button "Mời người đã chọn" omits DIRECT_ASSIGN', async () => {
  const api = fixture();
  const sitterId = 'a'.repeat(24);
  const review = { id: 'review', bookingId: '6720a1b2c3d4e5f6a7b8c802', serviceName: 'Ca cần xử lý', state: 'SCHEDULED', version: 3, dispatchState: 'NEEDS_STAFF', reviewCode: 'STAFF_REVIEW_REQUIRED', startAt: '2026-11-03T03:00:00Z', endAt: '2026-11-03T04:00:00Z', reasons: [{ code: 'NO_SITTER_TO_OFFER', late: false, ms: 3600000 }] };
  api.queue.mockResolvedValue({ data: { items: [review] } });
  api.visitBoard = jest.fn().mockResolvedValue({ data: { tab: 'needs-action', counts: { needsAction: 1 }, items: [review], hasMore: false } });
  render(<MemoryRouter><EmployeeDispatchPage api={api} selectedSitter={sitterId} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Giao người' }));
  fireEvent.click(screen.getByRole('button', { name: 'Mời người đã chọn' }));
  await waitFor(() => expect(api.invite).toHaveBeenCalledWith('review', 3, expect.any(String), sitterId));
});

test.each([
  ['STAFF_REVIEW_REQUIRED', 'Ca chưa có người nhận (hết lời mời hoặc vừa được trả ra). Cần nhân viên chọn người.'],
  ['PAYMENT_REQUIRED', 'Chưa xác nhận được khoản thanh toán của lịch đặt nên chưa gửi được lời mời.'],
  ['VISIT_UNAVAILABLE', 'Lịch đặt chưa ở trạng thái gửi được lời mời.']
])('Staff reads why a released visit could not be offered again (%s)', async (reviewCode, text) => {
  const api = fixture();
  const released = { id: 'released', bookingId: '6720a1b2c3d4e5f6a7b8c803', serviceName: 'Ca được trả ra', state: 'SCHEDULED', version: 2, dispatchState: 'NEEDS_STAFF', reviewCode, startAt: '2026-11-03T03:00:00Z', endAt: '2026-11-03T04:00:00Z', reasons: [{ code: 'NO_SITTER_TO_OFFER', late: false, ms: 3600000 }] };
  api.queue.mockResolvedValue({ data: { items: [released] } });
  api.visitBoard = jest.fn().mockResolvedValue({ data: { tab: 'needs-action', counts: { needsAction: 1 }, items: [released], hasMore: false } });
  render(<MemoryRouter><EmployeeDispatchPage api={api} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Giao người' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent(text);
});

test('two registration adapters use separate endpoints, cookie transport, shared expected versions and stable keys', async () => {
  const request = jest.fn().mockResolvedValue({ data: {} }), api = createEmployeeSchedulingApi(request);
  await api.saveAvailability({ expectedVersion: 7, zone: 'Asia/Ho_Chi_Minh', effectiveFrom: '2026-11-03', workingWindows: [], idempotencyKey: 'time-key-001' });
  await api.save({ expectedVersion: 8, areas: ['CITY_HANOI'], idempotencyKey: 'area-key-001' });
  expect(request.mock.calls[0]).toEqual(['/employee-scheduling/availability', { method: 'PUT', body: { expectedVersion: 7,
    zone: 'Asia/Ho_Chi_Minh', effectiveFrom: '2026-11-03', workingWindows: [] }, idempotencyKey: 'time-key-001', signal: undefined }]);
  expect(request.mock.calls[1][0]).toBe('/employee-scheduling/work-areas');
  expect(request.mock.calls[1][1].body).toEqual({ expectedVersion: 8, areas: ['CITY_HANOI'] });
});

test('departure point search uses the authenticated maps endpoints', async () => {
  const request = jest.fn().mockResolvedValue({ data: {} }), api = createEmployeeSchedulingApi(request);
  await api.searchAddress('Điểm thử');
  await api.resolveAddress({ provider: 'VIETMAP', refId: 'place-1' });
  await api.reverseAddress([105.8, 21]);
  expect(request.mock.calls).toEqual([
    ['/maps/search', { method: 'POST', body: { query: 'Điểm thử' } }],
    ['/maps/places/resolve', { method: 'POST', body: { provider: 'VIETMAP', refId: 'place-1' } }],
    ['/maps/reverse', { method: 'POST', body: { coordinates: [105.8, 21] } }]
  ]);
});

test('customer confirmation keeps the same slot and key after an unknown acknowledgement', async () => {
  const proposal = { id: 'proposal', version: 0, state: 'PENDING_CUSTOMER_CONFIRMATION', sitterId: 'employee',
    slots: [{ startAt: '2026-11-03T02:00:00Z', endAt: '2026-11-03T03:00:00Z' }] };
  const api = { confirmProposal: jest.fn().mockRejectedValueOnce({ code: 'TIMEOUT' }).mockResolvedValueOnce({ data: { offer: { state: 'PENDING' } } }) };
  render(<MemoryRouter><DirectedBookingProposalPage api={api} proposal={proposal} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('radio'));
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận lịch và gửi lời mời' }));
  await screen.findByText('Đang chờ xác nhận'); expect(screen.getByRole('radio')).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra lại xác nhận lịch' }));
  await waitFor(() => expect(api.confirmProposal).toHaveBeenCalledTimes(2));
  expect(api.confirmProposal.mock.calls[0]).toEqual(api.confirmProposal.mock.calls[1]);
});

test('overdue system visit proposes precise area and future time without inviting an expired shift', async () => {
  const api = fixture(), sitterId = '123456789012345678901234';
  const past = { id: 'past', bookingId: '6720a1b2c3d4e5f6a7b8c804', serviceName: 'Ca quá hạn', state: 'SCHEDULED', version: 4, areaCode: 'CITY_HANOI', location: 'HOME', dispatchState: 'NEEDS_STAFF', reviewCode: 'SHIFT_START_REACHED', startAt: '2026-11-03T01:00:00Z', endAt: '2026-11-03T02:00:00Z', reasons: [{ code: 'NO_SITTER_24H', late: true, ms: 60000 }] };
  api.queue.mockResolvedValue({ data: { workAreas: [{ code: 'CITY_HANOI', label: 'Hà Nội' }, { code: 'DISTRICT_HAI_BA_TRUNG', label: 'Hai Bà Trưng', parentCode: 'CITY_HANOI' }], items: [past] } });
  api.visitBoard = jest.fn().mockResolvedValue({ data: { tab: 'needs-action', counts: { needsAction: 1 }, items: [past], hasMore: false } });
  api.candidates = jest.fn().mockResolvedValue({ data: { items: [{ sitterId, displayName: 'Nhân viên phù hợp' }], startAt: '2026-11-10T02:00:00.000Z', areaCode: 'DISTRICT_HAI_BA_TRUNG' } });
  api.propose = jest.fn().mockRejectedValueOnce({ code: 'TIMEOUT' }).mockResolvedValue({ data: { id: 'proposal' } });
  render(<MemoryRouter><EmployeeDispatchPage api={api} /></MemoryRouter>);
  expect(await screen.findByText('Ca quá hạn')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Gửi mời tự động' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name:'Đổi lịch với khách'}));
  fireEvent.click(screen.getByText('Đề xuất lịch hoặc người thay thế'));
  fireEvent.change(screen.getByLabelText(/Bắt đầu đề xuất/), { target: { value: '2026-11-10T09:00' } });
  fireEvent.change(screen.getByLabelText('Khu vực tại địa chỉ đã đặt'), { target: { value: 'DISTRICT_HAI_BA_TRUNG' } });
  fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra người phù hợp' }));
  await screen.findByText('Nhân viên phù hợp');
  fireEvent.change(screen.getByLabelText('Người chăm sóc cho lịch đề xuất'), { target: { value: sitterId } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi đề xuất cho khách' }));
  await screen.findByText('Chưa nhận được xác nhận. Kiểm tra lại cùng yêu cầu.');
  expect(screen.getByLabelText(/Bắt đầu đề xuất/)).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra lại yêu cầu' }));
  await waitFor(() => expect(api.propose).toHaveBeenCalledTimes(2));
  expect(api.propose.mock.calls[0]).toEqual(api.propose.mock.calls[1]);
  expect(api.propose).toHaveBeenCalledWith('past', { expectedVersion: 4, startAt: '2026-11-10T02:00:00.000Z', areaCode: 'DISTRICT_HAI_BA_TRUNG', sitterId }, expect.any(String));
  expect(api.invite).not.toHaveBeenCalled();
});

beforeAll(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

test('GBR-13 tells a sitter that a concurrent acceptance took the visit and refreshes their offers', async () => {
  const api = fixture();
  api.respond.mockRejectedValueOnce({ status: 409, code: 'VISIT_ALREADY_ASSIGNED' });
  render(<MemoryRouter><EmployeeInvitationsPage api={api} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Nhận việc' }));
  expect(await screen.findByText('Buổi này không còn dành cho bạn: đã có người nhận, lời mời đã hết hạn hoặc bạn đã có buổi khác vào giờ này.')).toBeInTheDocument();
  await waitFor(() => expect(api.offers.mock.calls.length).toBeGreaterThan(1));
});
test('ST-BKG-05: declining an offer opens an inline form, shows MSG01 without reason, and shows MSG79 on submit', async () => {
  const api = fixture();
  api.respond.mockResolvedValueOnce({
    data: { state: 'DECLINED', startAt: '2026-11-03T02:00:00.000Z', reasonCode: 'SCHEDULE_CONFLICT', note: 'Bận lịch học', messageCode: 'MSG79' }
  });
  render(<MemoryRouter><EmployeeInvitationsPage api={api} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Từ chối' }));
  fireEvent.click(screen.getByRole('button', { name: 'Gửi từ chối' }));
  expect(await screen.findByText('Trường này là bắt buộc.')).toBeVisible();
  expect(api.respond).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Quay lại' }));
  expect(screen.queryByRole('button', { name: 'Gửi từ chối' })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Từ chối' }));
  fireEvent.change(screen.getByLabelText(/Lý do/), { target: { value: 'SCHEDULE_CONFLICT' } });
  fireEvent.change(screen.getByLabelText(/Ghi chú thêm/), { target: { value: 'Bận lịch học' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi từ chối' }));

  await waitFor(() => expect(api.respond).toHaveBeenCalledWith(
    'offer', 'declines', 2, expect.stringMatching(/^schedule:/),
    { reasonCode: 'SCHEDULE_CONFLICT', note: 'Bận lịch học' }
  ));
  expect(await screen.findByText('Bạn đã từ chối buổi ngày 03/11/2026 lúc 09:00.')).toBeVisible();
});

test('customer sees the previous and replacement sitter before choosing to confirm', async () => {
  const proposal = { id: 'replacement', version: 0, state: 'PENDING_CUSTOMER_CONFIRMATION', sitterId: 'new',
    previousSitterId: 'old', previousSitter: { displayName: 'Người ban đầu' }, sitter: { displayName: 'Người thay thế' },
    slots: [{ startAt: '2026-11-23T02:00:00Z', endAt: '2026-11-23T03:00:00Z' }] };
  const api = { confirmProposal: jest.fn() };
  render(<MemoryRouter><DirectedBookingProposalPage api={api} proposal={proposal} /></MemoryRouter>);
  expect(await screen.findByText('Đề xuất đổi người chăm sóc')).toBeInTheDocument();
  expect(screen.getByText(/Người đã chọn: Người ban đầu/)).toHaveTextContent('Người thay thế: Người thay thế');
  expect(api.confirmProposal).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Xác nhận lịch và gửi lời mời' })).toBeDisabled();
});

test('ST-BKG-51 MSG182: expired proposal shows MSG182 immediately and disables confirm button', async () => {
  const proposal = {
    id: 'expired-1',
    version: 1,
    state: 'EXPIRED',
    sitterId: 'sitter-2',
    expiresAt: '2026-12-10T02:00:00Z',
    slots: [{ startAt: '2026-12-19T02:00:00Z', endAt: '2026-12-19T03:00:00Z' }]
  };
  render(<MemoryRouter><DirectedBookingProposalPage api={{ confirmProposal: jest.fn() }} proposal={proposal} /></MemoryRouter>);
  expect(await screen.findByText('Đề xuất này đã hết hạn. Vui lòng yêu cầu đề xuất lịch mới.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Xác nhận lịch và gửi lời mời' })).toBeDisabled();
  expect(screen.getByRole('radio')).toBeDisabled();
});

test('ST-BKG-51 MSG182: pending proposal past expiresAt shows MSG182 immediately and disables confirm button', async () => {
  const proposal = {
    id: 'expired-2',
    version: 0,
    state: 'PENDING_CUSTOMER_CONFIRMATION',
    sitterId: 'sitter-2',
    expiresAt: '2020-01-01T00:00:00Z',
    slots: [{ startAt: '2026-12-19T02:00:00Z', endAt: '2026-12-19T03:00:00Z' }]
  };
  render(<MemoryRouter><DirectedBookingProposalPage api={{ confirmProposal: jest.fn() }} proposal={proposal} /></MemoryRouter>);
  expect(await screen.findByText('Đề xuất này đã hết hạn. Vui lòng yêu cầu đề xuất lịch mới.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Xác nhận lịch và gửi lời mời' })).toBeDisabled();
});

test('confirmed proposal with past expiresAt does not show MSG182', async () => {
  const proposal = {
    id: 'confirmed-1',
    version: 1,
    state: 'CONFIRMED',
    sitterId: 'sitter-2',
    expiresAt: '2020-01-01T00:00:00Z',
    slots: [{ startAt: '2026-12-19T02:00:00Z', endAt: '2026-12-19T03:00:00Z' }]
  };
  render(<MemoryRouter><DirectedBookingProposalPage api={{ confirmProposal: jest.fn() }} proposal={proposal} /></MemoryRouter>);
  expect(await screen.findByText('Đã gửi lời mời nhận ca')).toBeVisible();
  expect(screen.queryByText('Đề xuất này đã hết hạn. Vui lòng yêu cầu đề xuất lịch mới.')).not.toBeInTheDocument();
});

test('ST-BKG-51 MSG182: proposal expiring while open switches to expired and blocks confirmProposal', async () => {
  jest.useFakeTimers();
  try {
    const base = new Date('2026-12-19T01:00:00Z');
    jest.setSystemTime(base);
    const confirmProposal = jest.fn();
    const proposal = {
      id: 'expiring-live-1',
      version: 0,
      state: 'PENDING_CUSTOMER_CONFIRMATION',
      sitterId: 'sitter-2',
      expiresAt: new Date(base.getTime() + 5000).toISOString(),
      slots: [{ startAt: '2026-12-19T02:00:00Z', endAt: '2026-12-19T03:00:00Z' }]
    };
    render(<MemoryRouter><DirectedBookingProposalPage api={{ confirmProposal }} proposal={proposal} /></MemoryRouter>);
    await act(async () => { await Promise.resolve(); });
    const radio = screen.getByRole('radio');
    fireEvent.click(radio);
    const button = screen.getByRole('button', { name: 'Xác nhận lịch và gửi lời mời' });
    expect(button).toBeEnabled();
    expect(screen.queryByText('Đề xuất này đã hết hạn. Vui lòng yêu cầu đề xuất lịch mới.')).not.toBeInTheDocument();

    act(() => {
      jest.advanceTimersByTime(6000);
    });

    expect(screen.getByText('Đề xuất này đã hết hạn. Vui lòng yêu cầu đề xuất lịch mới.')).toBeVisible();
    expect(button).toBeDisabled();
    expect(radio).toBeDisabled();
    fireEvent.click(button);
    expect(confirmProposal).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

test('ST-BKG-51 MSG182: clicking confirm after expiresAt before timer fires skips confirmProposal and shows MSG182', async () => {
  jest.useFakeTimers();
  try {
    const base = new Date('2026-12-19T01:00:00Z');
    jest.setSystemTime(base);
    const confirmProposal = jest.fn();
    const proposal = {
      id: 'expiring-guard-1',
      version: 0,
      state: 'PENDING_CUSTOMER_CONFIRMATION',
      sitterId: 'sitter-2',
      expiresAt: new Date(base.getTime() + 5000).toISOString(),
      slots: [{ startAt: '2026-12-19T02:00:00Z', endAt: '2026-12-19T03:00:00Z' }]
    };
    render(<MemoryRouter><DirectedBookingProposalPage api={{ confirmProposal }} proposal={proposal} /></MemoryRouter>);
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getByRole('radio'));
    const button = screen.getByRole('button', { name: 'Xác nhận lịch và gửi lời mời' });
    expect(button).toBeEnabled();

    jest.setSystemTime(new Date(base.getTime() + 6000));
    fireEvent.click(button);

    expect(confirmProposal).not.toHaveBeenCalled();
    expect(screen.getByText('Đề xuất này đã hết hạn. Vui lòng yêu cầu đề xuất lịch mới.')).toBeVisible();
    expect(button).toBeDisabled();
  } finally {
    jest.useRealTimers();
  }
});

test('ST-BKG-51 MSG182: server 409 PROPOSAL_EXPIRED locks proposal even when client clock is 1 minute behind', async () => {
  jest.useFakeTimers();
  try {
    const clientNow = new Date('2026-12-19T01:00:00Z');
    jest.setSystemTime(clientNow);
    const confirmProposal = jest.fn().mockRejectedValue({ status: 409, code: 'PROPOSAL_EXPIRED' });
    const proposal = {
      id: 'server-expired-skew-1',
      version: 0,
      state: 'PENDING_CUSTOMER_CONFIRMATION',
      sitterId: 'sitter-2',
      expiresAt: new Date(clientNow.getTime() + 60_000).toISOString(),
      slots: [{ startAt: '2026-12-19T02:00:00Z', endAt: '2026-12-19T03:00:00Z' }]
    };
    render(<MemoryRouter><DirectedBookingProposalPage api={{ confirmProposal }} proposal={proposal} /></MemoryRouter>);
    await act(async () => { await Promise.resolve(); });
    const radio = screen.getByRole('radio');
    fireEvent.click(radio);
    const button = screen.getByRole('button', { name: 'Xác nhận lịch và gửi lời mời' });
    expect(button).toBeEnabled();

    await act(async () => {
      fireEvent.click(button);
      await Promise.resolve();
    });

    expect(confirmProposal).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Đề xuất này đã hết hạn. Vui lòng yêu cầu đề xuất lịch mới.')).toBeVisible();
    expect(button).toBeDisabled();
    expect(radio).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Tải lại đề xuất' })).not.toBeInTheDocument();

    fireEvent.click(button);
    expect(confirmProposal).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test.each(['OFFER_EXPIRED', 'OFFER_NOT_PENDING', 'OFFER_REVOKED', 'SLOT_UNAVAILABLE', 'TRAVEL_TIME_CONFLICT'])
('IT-MAS-04 MSG24: accepting an unavailable offer (%s) shows MSG24 and refreshes offers', async code => {
  const api = fixture();
  api.respond.mockRejectedValueOnce({ status: 409, code });
  render(<MemoryRouter><EmployeeInvitationsPage api={api} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Nhận việc' }));
  expect(await screen.findByText('Buổi này không còn dành cho bạn: đã có người nhận, lời mời đã hết hạn hoặc bạn đã có buổi khác vào giờ này.')).toBeInTheDocument();
  await waitFor(() => expect(api.offers.mock.calls.length).toBeGreaterThan(1));
});

test('IT-MAS-04: declining an expired offer keeps OFFER_EXPIRED wording instead of accept MSG24', async () => {
  const api = fixture();
  api.respond.mockRejectedValueOnce({ status: 409, code: 'OFFER_EXPIRED' });
  render(<MemoryRouter><EmployeeInvitationsPage api={api} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Từ chối' }));
  fireEvent.change(screen.getByLabelText(/Lý do/), { target: { value: 'SCHEDULE_CONFLICT' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi từ chối' }));
  expect(await screen.findByText('Lời mời đã hết hạn.')).toBeInTheDocument();
});

test('IT-FE14-UC43-01: completed visits show Đã xong in SitterVisitCard and EmployeeInvitationsPage', async () => {
  const api = fixture();
  api.assignments.mockResolvedValue({
    data: {
      items: [{
        id: 'completed-visit',
        state: 'COMPLETED',
        version: 4,
        serviceName: 'Chăm sóc tại nhà',
        startAt: '2026-12-13T02:00:00Z',
        endAt: '2026-12-13T03:00:00Z',
        areaCode: 'DISTRICT_HAI_BA_TRUNG',
        areaLabel: 'Khu vực Hai Bà Trưng',
        pets: [{ name: 'Milo' }]
      }]
    }
  });
  const { unmount } = render(<MemoryRouter><EmployeeInvitationsPage api={api} /></MemoryRouter>);
  expect(await screen.findByText('Chăm sóc tại nhà cho Milo')).toBeVisible();
  expect(screen.getAllByText('Đã xong').length).toBeGreaterThanOrEqual(2);
  expect(screen.queryByText('Đã hoàn thành')).not.toBeInTheDocument();
  unmount();

  render(<MemoryRouter><SitterVisitCard visit={{
    id: 'completed-visit',
    state: 'COMPLETED',
    serviceName: 'Chăm sóc tại nhà',
    startsAt: '2026-12-13T02:00:00Z',
    endsAt: '2026-12-13T03:00:00Z',
    location: 'HOME',
    petNames: ['Milo']
  }} back="/sitter/schedule" /></MemoryRouter>);
  expect(screen.getByText('Đã xong')).toBeVisible();
  expect(screen.queryByText('Đã hoàn thành')).not.toBeInTheDocument();
});
