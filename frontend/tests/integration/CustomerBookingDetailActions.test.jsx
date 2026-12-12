import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { CustomerBookingDetailPage } from '../../src/pages/customer/CustomerBookingDetailPage.jsx';
import { StaffBookingDetailPage } from '../../src/pages/staff/StaffBookingDetailPage.jsx';

const customerBookingsCss = fs.readFileSync(
  path.resolve(process.cwd(), 'src/pages/customer/customer-bookings.css'),
  'utf8'
);

const bookingId = '6b047c55e0b45d5aa4513c01';
const visitActiveId = '6b047c55e0b45d5aa4513d01';
const visitCancelledId = '6b047c55e0b45d5aa4513d02';

function jsonReply(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    json: async () => ({ data, meta: { schemaVersion: 1 } })
  };
}

function bookingPayload({ state = 'ASSIGNED', visits = [
  { id: visitActiveId, startAt: '2026-11-26T02:00:00.000Z', endAt: '2026-11-26T03:00:00.000Z', state: 'ASSIGNED', sitterName: 'Nguyễn An' },
  { id: visitCancelledId, startAt: '2026-11-27T02:00:00.000Z', endAt: '2026-11-27T03:00:00.000Z', state: 'CANCELLED', sitterName: null }
] } = {}) {
  return {
    id: bookingId,
    state,
    paymentMode: 'POSTPAY',
    paymentState: 'UNPAID',
    visits: [],
    details: {
      consentAt: '2026-11-24T01:00:00.000Z',
      terms: [{
        serviceName: 'Chăm sóc tại gia',
        durationMinutes: 60,
        serviceAddress: '12 Cầu Giấy, Hà Nội',
        areaName: 'Cầu Giấy',
        startAt: '2026-11-26T02:00:00.000Z',
        endAt: '2026-11-26T03:00:00.000Z',
        petNames: ['Milo'],
        careRequirements: []
      }],
      visits,
      price: { visitCount: visits.length, visitPricesVnd: [150000], discountVnd: 0, orderFeeVnd: 0, totalVnd: 150000 * visits.length }
    }
  };
}

function mountCustomer(routes) {
  globalThis.fetch = jest.fn(async url => {
    const path = String(url).replace(/^\/api\/v1/, '');
    const reply = routes[path];
    return reply ? reply() : jsonReply({}, 404);
  });
  return render(
    <MemoryRouter initialEntries={[`/account/bookings/${bookingId}`]}>
      <SessionProvider adapter={{
        getCsrfToken: () => 'csrf-token',
        resolve: async () => ({ status: 'authenticated', user: { id: 'cust-1', roles: ['CUSTOMER'] }, csrfToken: 'csrf-token' })
      }}>
        <Routes>
          <Route path="/account/bookings/:bookingId" element={<CustomerBookingDetailPage />} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>
  );
}

describe('Customer Booking Details actions column (UC-27, UC-78)', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = originalFetch; });

  test.each([
    ['AWAITING_PAYMENT', 'UNPAID', 'Chờ thanh toán trước'],
    ['DISPATCH_PENDING', 'PAID', 'Đang tìm người']
  ])('shows the scheduled visit status for booking %s', async (state, paymentState, label) => {
    const payload = bookingPayload({ state, visits: [
      { id: visitActiveId, startAt: '2026-11-26T02:00:00.000Z', endAt: '2026-11-26T03:00:00.000Z', state: 'SCHEDULED' },
      { id: visitCancelledId, startAt: '2026-11-27T02:00:00.000Z', endAt: '2026-11-27T03:00:00.000Z', state: 'CANCELLED' }
    ] });
    mountCustomer({ [`/checkout/bookings/${bookingId}`]: () => jsonReply({ ...payload, paymentMode: 'PREPAY', paymentState }) });
    const table = await screen.findByRole('table', { name: 'Các buổi chăm sóc' });
    expect(within(table).getByText(label)).toBeVisible();
    expect(within(table).getByText('Đã huỷ')).toBeVisible();
  });

  test('renders Theo dõi buổi, Đổi giờ, Gửi khiếu nại in order and hides actions for cancelled visits', async () => {
    mountCustomer({
      [`/checkout/bookings/${bookingId}`]: () => jsonReply(bookingPayload()),
      [`/bookings/${bookingId}/change-options`]: () => jsonReply({
        bookingId,
        canChangeBooking: true,
        serverNow: '2026-11-24T02:00:00.000Z',
        slotNumbers: [1, 2],
        visits: [{
          id: visitActiveId,
          customerVisitId: visitActiveId,
          startAt: '2026-11-26T02:00:00.000Z',
          endAt: '2026-11-26T03:00:00.000Z',
          canSelect: true,
          keepsOldTime: false
        }]
      }),
      [`/complaints/eligibility/bookings/${bookingId}`]: () => jsonReply({
        booking: { id: bookingId, state: 'ASSIGNED' },
        wholeBooking: { eligible: false, aboveVisitTable: false },
        visits: [
          { id: visitActiveId, customerVisitId: visitActiveId, state: 'COMPLETED', canSubmit: true, startAt: '2026-11-26T02:00:00.000Z' },
          { id: visitCancelledId, customerVisitId: visitCancelledId, state: 'CANCELLED', canSubmit: false, startAt: '2026-11-27T02:00:00.000Z' }
        ]
      })
    });

    const table = await screen.findByRole('table', { name: 'Các buổi chăm sóc' });
    expect(within(table).getByRole('columnheader', { name: 'Thao tác' })).toBeVisible();
    const scheduleLink = screen.getByRole('link', { name: 'Xem cả 2 buổi' });
    expect(scheduleLink).toHaveAttribute('href', `/account/bookings/${bookingId}/visits`);
    expect(scheduleLink).toHaveClass('pwc-action-link');

    const rows = within(table).getAllByRole('row');
    const activeCells = within(rows[1]).getAllByRole('cell');
    const actionCell = activeCells.at(-1);
    const trackLink = within(actionCell).getByRole('link', { name: 'Theo dõi buổi' });
    const changeButton = await within(actionCell).findByRole('button', { name: /Đổi giờ/ });
    const complaintLink = await within(actionCell).findByRole('link', { name: 'Gửi khiếu nại' });

    expect(trackLink).toHaveAttribute('href', `/account/bookings/${bookingId}/visits/${visitActiveId}`);
    expect(trackLink.compareDocumentPosition(changeButton) & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(changeButton.compareDocumentPosition(complaintLink) & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const cancelledCell = within(rows[2]).getAllByRole('cell').at(-1);
    expect(within(cancelledCell).queryByRole('link', { name: 'Theo dõi buổi' })).toBeNull();
    expect(within(cancelledCell).queryByRole('button', { name: /Đổi giờ/ })).toBeNull();
    expect(within(cancelledCell).queryByRole('link', { name: 'Gửi khiếu nại' })).toBeNull();
  });

  test('hides Theo dõi buổi and the Thao tác column when the entire booking is cancelled', async () => {
    mountCustomer({
      [`/checkout/bookings/${bookingId}`]: () => jsonReply(bookingPayload({
        state: 'CANCELLED',
        visits: [{ id: visitActiveId, startAt: '2026-11-26T02:00:00.000Z', endAt: '2026-11-26T03:00:00.000Z', state: 'ASSIGNED', sitterName: 'Nguyễn An' }]
      })),
      [`/bookings/${bookingId}/change-options`]: () => jsonReply({
        bookingId,
        canChangeBooking: false,
        serverNow: '2026-11-24T02:00:00.000Z',
        slotNumbers: [1, 2],
        visits: []
      }),
      [`/complaints/eligibility/bookings/${bookingId}`]: () => jsonReply({
        booking: { id: bookingId, state: 'CANCELLED' },
        wholeBooking: { eligible: false, aboveVisitTable: false },
        visits: []
      })
    });

    const table = await screen.findByRole('table', { name: 'Các buổi chăm sóc' });
    expect(within(table).queryByRole('columnheader', { name: 'Thao tác' })).toBeNull();
    expect(within(table).queryByRole('link', { name: 'Theo dõi buổi' })).toBeNull();
    expect(screen.queryByRole('link', { name: /Xem cả .* buổi/ })).toBeNull();
  });

  test('does not render Xem cả N buổi when a customer booking has only one visit', async () => {
    mountCustomer({
      [`/checkout/bookings/${bookingId}`]: () => jsonReply(bookingPayload({
        state: 'ASSIGNED',
        visits: [{ id: visitActiveId, startAt: '2026-11-26T02:00:00.000Z', endAt: '2026-11-26T03:00:00.000Z', state: 'ASSIGNED', sitterName: 'Nguyễn An' }]
      })),
      [`/bookings/${bookingId}/change-options`]: () => jsonReply({
        bookingId,
        canChangeBooking: false,
        serverNow: '2026-11-24T02:00:00.000Z',
        slotNumbers: [1, 2],
        visits: []
      }),
      [`/complaints/eligibility/bookings/${bookingId}`]: () => jsonReply({
        booking: { id: bookingId, state: 'ASSIGNED' },
        wholeBooking: { eligible: false, aboveVisitTable: false },
        visits: []
      })
    });

    await screen.findByRole('table', { name: 'Các buổi chăm sóc' });
    expect(screen.queryByRole('link', { name: /Xem cả .* buổi/ })).toBeNull();
  });

  test('does not render Theo dõi buổi, Thao tác column or Xem cả N buổi on Staff Booking Details', async () => {
    globalThis.fetch = jest.fn(async () => jsonReply(bookingPayload()));
    render(
      <MemoryRouter initialEntries={[`/staff/bookings/${bookingId}`]}>
        <SessionProvider adapter={{
          getCsrfToken: () => 'csrf-token',
          resolve: async () => ({ status: 'authenticated', user: { id: 'staff-1', roles: ['STAFF'] }, csrfToken: 'csrf-token' })
        }}>
          <Routes>
            <Route path="/staff/bookings/:bookingId" element={<StaffBookingDetailPage />} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>
    );

    const table = await screen.findByRole('table', { name: 'Các buổi chăm sóc' });
    expect(within(table).queryByRole('columnheader', { name: 'Thao tác' })).toBeNull();
    expect(within(table).queryByRole('link', { name: 'Theo dõi buổi' })).toBeNull();
    expect(screen.queryByRole('link', { name: /Xem cả .* buổi/ })).toBeNull();
  });

  test('Staff pickup locks repeated clicks until the command completes and reloads saved handover', async () => {
    const pickup = { addressText: 'Địa chỉ thử', distanceMeters: 2000, feeVnd: 20000, canPickUp: true, canReturn: false };
    const visit = { id: visitActiveId, startAt: '2026-11-26T02:00:00.000Z', endAt: '2026-11-26T03:00:00.000Z', state: 'ASSIGNED', pickup };
    let resolvePickup, recorded = false;
    const pending = new Promise(resolve => { resolvePickup = resolve; });
    globalThis.fetch = jest.fn(async (url, options) => {
      if (options?.method === 'POST') return pending;
      return jsonReply(bookingPayload({ visits: [{ ...visit, pickup: recorded
        ? { ...pickup, canPickUp: false, pickedUpAt: '2026-11-26T01:00:00.000Z' } : pickup }] }));
    });
    render(<MemoryRouter initialEntries={[`/staff/bookings/${bookingId}`]}>
      <SessionProvider adapter={{ getCsrfToken: () => 'csrf-token',
        resolve: async () => ({ status: 'authenticated', user: { id: 'staff-1', roles: ['STAFF'] }, csrfToken: 'csrf-token' }) }}>
        <Routes><Route path="/staff/bookings/:bookingId" element={<StaffBookingDetailPage />} /></Routes>
      </SessionProvider>
    </MemoryRouter>);
    const button = await screen.findByRole('button', { name: 'Đã đón' });
    act(() => { fireEvent.click(button); fireEvent.click(button); });
    expect(button).toBeDisabled();
    expect(globalThis.fetch.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1);
    recorded = true;
    await act(async () => { resolvePickup(jsonReply({ petNames: ['Milo'] })); });
    expect(await screen.findByText('Đã ghi nhận đã đón Milo.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Đã đón' })).toBeNull();
  });

  test.each(['CUSTOMER', 'STAFF', 'ADMIN'])('UC-27 renders the saved combined discount once for %s', async role => {
    const payload = bookingPayload();
    payload.paymentMode = 'PREPAY';
    payload.paymentState = 'PAID';
    payload.details.visits.push({ ...payload.details.visits[0], id: '6b047c55e0b45d5aa4513d03' });
    payload.details.price = { visitCount: 3, visitPricesVnd: [132000], discountVnd: 3000, tierDiscountVnd: 7800,
      tierCode: 'MEMBER', orderFeeVnd: 0, totalVnd: 385200 };
    if (role === 'CUSTOMER') {
      mountCustomer({ [`/checkout/bookings/${bookingId}`]: () => jsonReply(payload) });
    } else {
      globalThis.fetch = jest.fn(async () => jsonReply(payload));
      render(<MemoryRouter initialEntries={[`/staff/bookings/${bookingId}`]}>
        <SessionProvider adapter={{ resolve: async () => ({ status: 'authenticated', user: { id: 'operator', roles: [role] } }) }}>
          <Routes><Route path="/staff/bookings/:bookingId" element={<StaffBookingDetailPage />} /></Routes>
        </SessionProvider>
      </MemoryRouter>);
    }
    const payment = within((await screen.findByRole('heading', { name: 'Giá và thanh toán' })).parentElement);
    expect(payment.getByText('Giảm giá nhiều buổi', { selector: 'dt' }).nextElementSibling).toHaveTextContent('−3.000 đ');
    expect(payment.getByText('Ưu đãi hạng thành viên', { selector: 'dt' }).nextElementSibling).toHaveTextContent('−7.800 đ');
    expect(payment.getByText('Tổng', { selector: 'dt' }).nextElementSibling).toHaveTextContent('385.200 ₫');
  });

  test.each([[0, null, '0 đ'], [null, null, '0 đ'], [null, 7800, '−7.800 đ']])(
    'UC-27 displays the discount when saved amounts are %s and %s', async (discountVnd, tierDiscountVnd, expected) => {
      const payload = bookingPayload();
      payload.details.price = { ...payload.details.price, discountVnd, tierDiscountVnd };
      mountCustomer({ [`/checkout/bookings/${bookingId}`]: () => jsonReply(payload) });
      const tierLabel = await screen.findByText('Ưu đãi hạng thành viên', { selector: 'dt' });
      expect(tierLabel.nextElementSibling).toHaveTextContent(expected);
    }
  );

  test.each([
    ['CUSTOMER', 'CONFIRMED', 'Đã xác nhận'],
    ['CUSTOMER', 'CLOSED', 'Đã đóng'],
    ['STAFF', 'CONFIRMED', 'Đã xác nhận'],
    ['STAFF', 'CLOSED', 'Đã đóng'],
    ['ADMIN', 'CONFIRMED', 'Đã xác nhận'],
    ['ADMIN', 'CLOSED', 'Đã đóng']
  ])('UC-27 displays %s booking status label for %s as %s', async (role, state, expectedLabel) => {
    const payload = bookingPayload({ state });
    if (role === 'CUSTOMER') {
      mountCustomer({ [`/checkout/bookings/${bookingId}`]: () => jsonReply(payload) });
    } else {
      globalThis.fetch = jest.fn(async () => jsonReply(payload));
      render(
        <MemoryRouter initialEntries={[`/staff/bookings/${bookingId}`]}>
          <SessionProvider adapter={{ resolve: async () => ({ status: 'authenticated', user: { id: 'operator', roles: [role] } }) }}>
            <Routes><Route path="/staff/bookings/:bookingId" element={<StaffBookingDetailPage />} /></Routes>
          </SessionProvider>
        </MemoryRouter>
      );
    }
    const header = await screen.findByRole('heading', { name: /Chăm sóc tại gia/ });
    const statusBadge = header.closest('header').querySelector('.booking-details__status');
    expect(statusBadge).toHaveTextContent(expectedLabel);
  });

  test.each(['CUSTOMER', 'STAFF', 'ADMIN'])(
    'UC-27 shows the Xem report button only for visits with a ready care report for %s',
    async role => {
      window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
      window.HTMLDialogElement.prototype.close = function () { this.open = false; };
      const reportedId = '6b047c55e0b45d5aa4513d11';
      const scheduledId = '6b047c55e0b45d5aa4513d12';
      const assignedId = '6b047c55e0b45d5aa4513d13';
      const inProgressId = '6b047c55e0b45d5aa4513d14';
      const cancelledId = '6b047c55e0b45d5aa4513d15';
      const noReportId = '6b047c55e0b45d5aa4513d16';
      const payload = bookingPayload({
        state: 'CONFIRMED',
        visits: [
          {
            id: reportedId, startAt: '2026-11-25T02:00:00.000Z', endAt: '2026-11-25T03:00:00.000Z',
            state: 'COMPLETED', sitterName: 'Nguyễn An',
            checkInAt: '2026-11-25T02:01:00.000Z', checkOutAt: '2026-11-25T03:02:00.000Z',
            reportReady: true,
            customerNote: 'Milo ăn hết khẩu phần và ngủ ngoan.',
            checklist: [{ itemId: 'feed', label: 'Cho ăn đúng giờ', status: 'DONE' }]
          },
          { id: scheduledId, startAt: '2026-11-26T02:00:00.000Z', endAt: '2026-11-26T03:00:00.000Z', state: 'SCHEDULED', sitterName: null, reportReady: false },
          { id: assignedId, startAt: '2026-11-27T02:00:00.000Z', endAt: '2026-11-27T03:00:00.000Z', state: 'ASSIGNED', sitterName: 'Trần Bình', reportReady: false },
          { id: inProgressId, startAt: '2026-11-28T02:00:00.000Z', endAt: '2026-11-28T03:00:00.000Z', state: 'IN_PROGRESS', sitterName: 'Trần Bình', checkInAt: '2026-11-28T02:00:00.000Z', reportReady: false },
          { id: cancelledId, startAt: '2026-11-29T02:00:00.000Z', endAt: '2026-11-29T03:00:00.000Z', state: 'CANCELLED', sitterName: null, reportReady: false },
          { id: noReportId, startAt: '2026-11-30T02:00:00.000Z', endAt: '2026-11-30T03:00:00.000Z', state: 'COMPLETED', sitterName: 'Trần Bình', checkOutAt: '2026-11-30T03:00:00.000Z', reportReady: false }
        ]
      });

      if (role === 'CUSTOMER') {
        mountCustomer({
          [`/checkout/bookings/${bookingId}`]: () => jsonReply(payload),
          [`/complaints/eligibility/bookings/${bookingId}`]: () => jsonReply({
            booking: { id: bookingId, state: 'CONFIRMED' },
            wholeBooking: { eligible: false, aboveVisitTable: false },
            visits: [{
              id: reportedId, customerVisitId: reportedId, state: 'COMPLETED', canSubmit: true,
              startAt: '2026-11-25T02:00:00.000Z',
              eligibility: { eligible: true, reason: null, deadlineAt: '2026-12-02T03:00:00.000Z', deadlineSource: 'VISIT_END' }
            }]
          })
        });
      } else {
        globalThis.fetch = jest.fn(async () => jsonReply(payload));
        render(
          <MemoryRouter initialEntries={[`/staff/bookings/${bookingId}`]}>
            <SessionProvider adapter={{ resolve: async () => ({ status: 'authenticated', user: { id: 'operator', roles: [role] } }) }}>
              <Routes><Route path="/staff/bookings/:bookingId" element={<StaffBookingDetailPage />} /></Routes>
            </SessionProvider>
          </MemoryRouter>
        );
      }

      const table = await screen.findByRole('table', { name: 'Các buổi chăm sóc' });
      const rows = within(table).getAllByRole('row');
      expect(rows).toHaveLength(7);
      expect(within(table).queryByRole('button', { name: 'Xem báo cáo và ảnh' })).toBeNull();

      const reportButtons = within(table).getAllByRole('button', { name: 'Xem' });
      expect(reportButtons).toHaveLength(1);
      const firstCells = within(rows[1]).getAllByRole('cell');
      expect(firstCells[3]).toHaveTextContent('Đã xong');
      expect(firstCells[3].querySelector('.booking-details__status')).toHaveAttribute('data-state', 'COMPLETED');
      const noReportStatusCell = within(rows[6]).getAllByRole('cell')[3];
      expect(noReportStatusCell).toHaveTextContent('Đã xong');
      expect(noReportStatusCell.querySelector('.booking-details__status')).toHaveAttribute('data-state', 'COMPLETED');
      const firstReportCell = firstCells[4];
      const viewButton = within(firstReportCell).getByRole('button', { name: 'Xem' });

      for (const [rowIndex, expectedText] of [
        [2, 'Chưa có báo cáo'],
        [3, 'Chưa có báo cáo'],
        [4, 'Chưa có báo cáo'],
        [5, 'Không áp dụng'],
        [6, 'Chưa có báo cáo']
      ]) {
        const cell = within(rows[rowIndex]).getAllByRole('cell')[4];
        expect(cell).toHaveTextContent(expectedText);
        expect(within(cell).queryByRole('button')).toBeNull();
      }

      fireEvent.click(viewButton);
      const dialog = await screen.findByRole('dialog', { name: 'Báo cáo buổi chăm sóc' });
      expect(within(dialog).getByText('Cho ăn đúng giờ')).toBeVisible();
      expect(within(dialog).getByText('Milo ăn hết khẩu phần và ngủ ngoan.')).toBeVisible();
      if (role === 'CUSTOMER') {
        expect(await within(dialog).findByRole('link', { name: 'Gửi khiếu nại' })).toBeVisible();
      } else {
        expect(within(dialog).queryByRole('link', { name: 'Gửi khiếu nại' })).toBeNull();
      }
    }
  );

  test('UC-27 places Google Maps link inside Địa chỉ row, removes bottom refresh button and groups Thay đổi lịch hẹn actions with separated outline-danger cancel button', async () => {
    const payload = bookingPayload({
      state: 'DISPATCH_PENDING',
      visits: [
        { id: visitActiveId, startAt: '2026-11-26T02:00:00.000Z', endAt: '2026-11-26T03:00:00.000Z', state: 'SCHEDULED', sitterName: null, location: 'OUTDOOR' }
      ]
    });
    payload.paymentMode = 'PREPAY';
    payload.paymentState = 'PAID';
    payload.visits = [{ id: visitActiveId, serviceAddress: '12 Cầu Giấy, Hà Nội' }];
    mountCustomer({
      [`/checkout/bookings/${bookingId}`]: () => jsonReply(payload),
      [`/bookings/${bookingId}/change-options`]: () => jsonReply({
        bookingId,
        canChangeBooking: true,
        serverNow: '2026-11-24T02:00:00.000Z',
        slotNumbers: [1, 2],
        visits: [{
          id: visitActiveId,
          customerVisitId: visitActiveId,
          startAt: '2026-11-26T02:00:00.000Z',
          endAt: '2026-11-26T03:00:00.000Z',
          canSelect: true,
          keepsOldTime: false
        }]
      }),
      [`/complaints/eligibility/bookings/${bookingId}`]: () => jsonReply({
        booking: { id: bookingId, state: 'DISPATCH_PENDING' },
        wholeBooking: { eligible: false, aboveVisitTable: false },
        visits: []
      })
    });

    const table = await screen.findByRole('table', { name: 'Các buổi chăm sóc' });
    expect(within(table).getByText('Ngoài trời')).toBeVisible();
    const helpLink = screen.getByRole('link', { name: 'Hỗ trợ lịch hẹn' });
    expect(helpLink).toHaveClass('pwc-button', 'pwc-button--secondary');
    expect(helpLink.closest('.booking-change-actions')).toBeNull();

    // Only one Maps link on the page, located inside Thông tin lịch đặt Địa chỉ row.
    const allMapsLinks = screen.getAllByRole('link', { name: 'Chỉ đường bằng Google Maps' });
    expect(allMapsLinks).toHaveLength(1);
    expect(allMapsLinks[0]).toHaveClass('pwc-button', 'pwc-button--secondary');
    expect(allMapsLinks[0]).toHaveAttribute('target', '_blank');
    const termsCard = screen.getByRole('heading', { name: 'Thông tin lịch đặt' }).closest('section');
    const addressCell = within(termsCard).getByText('Địa chỉ', { selector: 'dt' }).nextElementSibling;
    expect(within(addressCell).getByRole('link', { name: 'Chỉ đường bằng Google Maps' })).toHaveClass('pwc-button', 'pwc-button--secondary');

    expect(screen.queryByRole('link', { name: 'Chi tiết lịch đặt' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Cập nhật trạng thái/ })).toBeNull();

    // Action button grouping: Đổi giờ + Hướng dẫn chăm sóc in primary group, Huỷ lịch đặt separated below.
    const actionsSection = screen.getByRole('heading', { name: 'Thay đổi lịch hẹn' }).closest('section');
    const changeButton = await within(actionsSection).findByRole('button', { name: 'Đổi giờ cho cả lịch đặt' });
    const careLink = within(actionsSection).getByRole('link', { name: 'Hướng dẫn chăm sóc' });
    const cancelButton = within(actionsSection).getByRole('button', { name: 'Huỷ lịch đặt' });
    const primaryGroup = actionsSection.querySelector('.customer-booking-detail__primary-actions');
    const dangerGroup = actionsSection.querySelector('.customer-booking-detail__danger-actions');
    expect(primaryGroup).not.toBeNull();
    expect(dangerGroup).not.toBeNull();
    expect(primaryGroup.contains(changeButton)).toBe(true);
    expect(primaryGroup.contains(careLink)).toBe(true);
    expect(primaryGroup.contains(cancelButton)).toBe(false);
    expect(dangerGroup.contains(cancelButton)).toBe(true);
    expect(primaryGroup.compareDocumentPosition(dangerGroup) & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(customerBookingsCss).toMatch(/\.customer-booking-detail__primary-actions\s*\{[^}]*gap:\s*12px/i);
    expect(customerBookingsCss).toMatch(/\.customer-booking-detail__danger-actions\s*\{[^}]*margin-top:\s*(?:16px|1rem|var\(--pwc-space-4\))/i);
    expect(customerBookingsCss).toMatch(/customer-booking-detail__cancel-button[\s\S]*--pwc-error/i);
  });

  test('UC-27 silent auto-refresh on CustomerBookingDetailPage does not flash loading, close open dialogs or wipe typed input', async () => {
    window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
    const originalVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    try {
      const payload = bookingPayload({
        state: 'DISPATCH_PENDING',
        visits: [
          { id: visitActiveId, startAt: '2026-11-26T02:00:00.000Z', endAt: '2026-11-26T03:00:00.000Z', state: 'SCHEDULED', sitterName: null, location: 'OUTDOOR' }
        ]
      });
      payload.paymentMode = 'PREPAY';
      payload.paymentState = 'PAID';
      let bookingCalls = 0;
      let changeOptionCalls = 0;
      mountCustomer({
        [`/checkout/bookings/${bookingId}`]: () => {
          bookingCalls += 1;
          return jsonReply(payload);
        },
        [`/bookings/${bookingId}/change-options`]: () => {
          changeOptionCalls += 1;
          return jsonReply({
            bookingId,
            canChangeBooking: true,
            serverNow: '2026-11-24T02:00:00.000Z',
            slotNumbers: [1, 2],
            visits: [{
              id: visitActiveId,
              customerVisitId: visitActiveId,
              startAt: '2026-11-26T02:00:00.000Z',
              endAt: '2026-11-26T03:00:00.000Z',
              canSelect: true,
              keepsOldTime: false
            }]
          });
        },
        [`/complaints/eligibility/bookings/${bookingId}`]: () => jsonReply({
          booking: { id: bookingId, state: 'DISPATCH_PENDING' },
          wholeBooking: { eligible: false, aboveVisitTable: false },
          visits: []
        })
      });

      const changeButton = await screen.findByRole('button', { name: 'Đổi giờ cho cả lịch đặt' });
      expect(bookingCalls).toBe(1);
      expect(changeOptionCalls).toBe(1);
      fireEvent.click(changeButton);

      const dialog = within(await screen.findByRole('dialog', { name: 'Gửi yêu cầu đổi giờ' }));
      const timeInput = dialog.getByLabelText(/Giờ mới/);
      fireEvent.change(timeInput, { target: { value: '18:30' } });
      expect(timeInput).toHaveValue('18:30');

      await act(async () => {
        document.dispatchEvent(new window.Event('visibilitychange'));
        await Promise.resolve();
      });

      expect(bookingCalls).toBe(2);
      expect(changeOptionCalls).toBe(1);
      expect(screen.queryByText('Đang tải đơn…')).toBeNull();
      expect(screen.queryByText('Đang kiểm tra điều kiện đổi giờ…')).toBeNull();
      expect(screen.getByRole('dialog', { name: 'Gửi yêu cầu đổi giờ' })).toBeVisible();
      expect(dialog.getByLabelText(/Giờ mới/)).toHaveValue('18:30');
    } finally {
      if (originalVisibility) Object.defineProperty(document, 'visibilityState', originalVisibility);
      else delete document.visibilityState;
    }
  });

  test('IT-N02 renders full-page MSG15 without booking chrome or data when signed-in customer receives 404', async () => {
    mountCustomer({
      [`/checkout/bookings/${bookingId}`]: () => ({
        ok: false,
        status: 404,
        json: async () => ({ error: { code: 'RESOURCE_NOT_FOUND', message: 'Booking unavailable' } })
      })
    });

    expect(await screen.findByText('Bạn không có quyền mở trang này.')).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Chi tiết đơn chăm sóc' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Thanh toán lịch đặt' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Lịch đã đặt, người chăm sóc/)).not.toBeInTheDocument();
    expect(screen.queryByText(/BK-/)).not.toBeInTheDocument();
  });
});
