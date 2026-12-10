import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { AppRoutes } from '../../src/routes/AppRoutes.jsx';
import { ComplaintManagementPage } from '../../src/pages/staff/ComplaintManagementPage.jsx';
import { StaffBookingDetailPage } from '../../src/pages/staff/StaffBookingDetailPage.jsx';
import { NotificationsPage } from '../../src/pages/notifications/NotificationsPage.jsx';

const session = role => ({
  getCsrfToken: () => 'synthetic-csrf',
  resolve: async () => ({ status: 'authenticated', user: { id: 'a'.repeat(24), roles: [role] } })
});

const originalFetch = globalThis.fetch;
beforeEach(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  window.HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { globalThis.fetch = originalFetch; });

function jsonResponse(payload, status = 200) {
  const envelope = { ...payload, meta: { schemaVersion: 1, ...(payload.meta ?? {}) } };
  const raw = JSON.stringify(envelope);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: name => name.toLowerCase() === 'content-type' ? 'application/json' : null },
    text: async () => raw,
    json: async () => envelope
  };
}

function LocationProbe() {
  const { pathname, search } = useLocation();
  return <div data-testid="location-probe">{pathname + search}</div>;
}

describe('IT-N03: Staff Bookings list page and /staff/bookings route', () => {
  test('renders R3 7.1.2 booking table, search/date/status filters, payment deadline, close reason and MSG88', async () => {
    const bookingId = '675000000000000000000011';
    const closedId = '675000000000000000000012';
    const calls = [];
    globalThis.fetch = jest.fn(async url => {
      const href = String(url);
      calls.push(href);
      if (href.includes('/api/v1/staff/bookings')) {
        const isEmpty = href.includes('search=khong-co');
        return jsonResponse({
          data: {
            items: isEmpty ? [] : [
              {
                id: bookingId,
                bookingCode: 'BK-2026-0011',
                customerName: 'Nguyễn Minh Anh',
                serviceName: 'Chăm sóc tại nhà',
                durationMinutes: 60,
                petNames: ['Milo'],
                visitCount: 2,
                firstVisitAt: '2026-12-11T02:00:00.000Z',
                lastVisitAt: '2026-12-12T07:00:00.000Z',
                visitTimes: ['2026-12-11T02:00:00.000Z', '2026-12-12T07:00:00.000Z'],
                state: 'AWAITING_PAYMENT',
                paymentMode: 'PREPAY',
                paymentState: 'UNPAID',
                paymentDeadlineAt: '2026-12-10T02:15:00.000Z',
                closeReason: null
              },
              {
                id: closedId,
                bookingCode: 'BK-2026-0012',
                customerName: 'Trần Quốc Bảo',
                serviceName: 'Dắt chó đi dạo',
                durationMinutes: 30,
                petNames: ['Bơ'],
                visitCount: 1,
                firstVisitAt: '2026-12-10T02:00:00.000Z',
                lastVisitAt: '2026-12-10T02:00:00.000Z',
                visitTimes: ['2026-12-10T02:00:00.000Z'],
                state: 'CANCELLED',
                paymentMode: 'PREPAY',
                paymentState: 'PAID',
                paymentDeadlineAt: null,
                closeReason: 'Huỷ không tính phí'
              }
            ],
            nextCursor: null
          }
        });
      }
      return jsonResponse({ data: { items: [], unreadCount: 0 } });
    });

    render(
      <MemoryRouter initialEntries={['/staff/bookings']}>
        <SessionProvider adapter={session('STAFF')}>
          <AppRoutes />
        </SessionProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText('BK-2026-0011')).toBeVisible();
    expect(calls.some(href => href.includes('/api/v1/staff/bookings'))).toBe(true);
    expect(calls.some(href => href.includes('/api/v1/staff/visit-board'))).toBe(false);
    expect(screen.getByText('Nguyễn Minh Anh')).toBeVisible();
    expect(screen.getByText(/Chăm sóc tại nhà.*60 phút/)).toBeVisible();
    expect(screen.getByText('Milo')).toBeVisible();
    expect(screen.getByText(/Thanh toán trước 10\/12\/2026 09:15/)).toBeVisible();
    expect(screen.getByText('Huỷ không tính phí')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Thao tác BK-2026-0011' }));
    const viewMenuItem = await screen.findByRole('menuitem', { name: 'Xem chi tiết' });
    expect(viewMenuItem).toHaveAttribute('href', `/staff/bookings/${bookingId}`);
    expect(screen.getByRole('menuitem', { name: 'Xem & In phiếu thu' })).toBeVisible();

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'khong-co' } });
    fireEvent.click(screen.getByRole('button', { name: 'Tìm kiếm' }));
    expect(await screen.findByText('Không tìm thấy lịch đặt nào.')).toBeVisible();
  });
});

describe('IT-N04: ComplaintManagementPage care report link and auto-open on StaffBookingDetailPage', () => {
  test('shows "Xem báo cáo chăm sóc" link for visit complaints only, and StaffBookingDetailPage opens report for ?reportVisit', async () => {
    const bookingId = 'b'.repeat(24);
    const visitId = 'c'.repeat(24);
    const visitComplaint = {
      id: 'case-visit',
      code: 'KN-VISIT0000001',
      kind: 'COMPLAINT',
      state: 'OPEN',
      scope: 'VISIT',
      version: 1,
      bookingId,
      visitId,
      description: 'Cần xem lại báo cáo buổi.',
      evidenceRefs: [],
      customer: { displayName: 'Trần Thị Lan' },
      booking: { code: 'BK-0042', serviceName: 'Dắt chó đi dạo' },
      visit: { id: visitId, startAt: '2026-11-11T09:00:00Z', endAt: '2026-11-11T09:30:00Z', sitterName: 'Lê Văn Minh' },
      createdAt: '2026-11-12T02:05:00Z',
      openDays: null,
      billState: 'ON_HOLD',
      billing: { status: 'UNAVAILABLE', code: 'BILLING_SOURCE_UNAVAILABLE' }
    };
    const api = {
      list: jest.fn(async () => ({ data: { items: [visitComplaint], counts: { OPEN: 1, ESCALATED: 0, RESOLVED: 0 } } })),
      get: jest.fn(async () => ({ data: visitComplaint })),
      resolve: jest.fn(),
      decide: jest.fn()
    };

    const { unmount } = render(
      <MemoryRouter initialEntries={['/staff/complaints']}>
        <SessionProvider adapter={session('STAFF')}>
          <ComplaintManagementPage api={api} />
        </SessionProvider>
      </MemoryRouter>
    );

    const reportLink = await screen.findByRole('link', { name: 'Xem báo cáo chăm sóc' });
    expect(reportLink).toHaveAttribute('href', `/staff/bookings/${bookingId}?reportVisit=${visitId}`);
    unmount();

    const orderComplaint = {
      ...visitComplaint,
      id: 'case-order',
      code: 'KN-ORDER0000001',
      scope: 'ORDER',
      bookingId: null,
      visitId: null,
      orderId: 'd'.repeat(24),
      order: { code: 'DH-0001', status: 'DELIVERED' }
    };
    const orderApi = {
      list: jest.fn(async () => ({ data: { items: [orderComplaint], counts: { OPEN: 1, ESCALATED: 0, RESOLVED: 0 } } })),
      get: jest.fn(async () => ({ data: orderComplaint })),
      resolve: jest.fn(),
      decide: jest.fn()
    };
    const { unmount: unmountOrder } = render(
      <MemoryRouter initialEntries={['/staff/complaints']}>
        <SessionProvider adapter={session('STAFF')}>
          <ComplaintManagementPage api={orderApi} />
        </SessionProvider>
      </MemoryRouter>
    );
    expect(await screen.findByRole('heading', { name: 'KN-ORDER0000001' })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Xem báo cáo chăm sóc' })).toBeNull();
    unmountOrder();

    globalThis.fetch = jest.fn(async url => {
      if (String(url).includes(`/api/v1/staff/bookings/${bookingId}`)) {
        return jsonResponse({
          data: {
            id: bookingId,
            bookingCode: 'BK-0042',
            customerName: 'Trần Thị Lan',
            state: 'COMPLETED',
            paymentMode: 'PREPAY',
            paymentState: 'PAID',
            details: {
              consentAt: '2026-11-10T02:00:00Z',
              servicePolicies: [],
              terms: [{ serviceName: 'Dắt chó đi dạo', durationMinutes: 30, petNames: ['Bơ'], startAt: '2026-11-11T09:00:00Z' }],
              price: { visitCount: 1, visitPricesVnd: [100000], totalVnd: 100000 },
              refunds: [],
              visits: [{
                id: visitId,
                state: 'COMPLETED',
                reportReady: true,
                sitterName: 'Lê Văn Minh',
                startAt: '2026-11-11T09:00:00Z',
                endAt: '2026-11-11T09:30:00Z',
                checkInAt: '2026-11-11T09:01:00Z',
                checkOutAt: '2026-11-11T09:31:00Z',
                customerNote: 'Bơ ăn ngoan và đi dạo đầy đủ.',
                checklist: [{ itemId: 'c1', label: 'Cho uống nước', status: 'DONE' }],
                evidence: []
              }]
            }
          }
        });
      }
      return jsonResponse({ data: { items: [] } });
    });

    render(
      <MemoryRouter initialEntries={[`/staff/bookings/${bookingId}?reportVisit=${visitId}`]}>
        <SessionProvider adapter={session('STAFF')}>
          <Routes>
            <Route path="/staff/bookings/:bookingId" element={<StaffBookingDetailPage />} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText('Báo cáo buổi chăm sóc')).toBeVisible();
    expect(screen.getByText('Bơ ăn ngoan và đi dạo đầy đủ.')).toBeVisible();
  });
});

describe('IT-N24: Clicking notifications navigates Customer and Pet Sitter to visit/invitation pages', () => {
  test('Customer click resolves to /account/bookings/:bookingId/visits/:visitId and Sitter click resolves to /sitter/visits/:visitId', async () => {
    const bookingId = '1'.repeat(24);
    const visitId = '2'.repeat(24);
    const customerNotifId = 'a'.repeat(64);
    const customerPath = `/account/bookings/${bookingId}/visits/${visitId}`;
    const customerApi = {
      list: jest.fn(async () => ({
        data: {
          items: [{
            id: customerNotifId,
            title: 'Đã nhận ca chăm sóc',
            message: 'Người chăm sóc đã xác nhận nhận ca.',
            createdAt: '2026-12-10T01:00:00.000Z',
            readAt: null,
            deepLink: customerPath
          }],
          unreadCount: 1
        }
      })),
      markRead: jest.fn(async () => ({ data: { readAt: '2026-12-10T01:01:00.000Z' } })),
      resolveIntent: jest.fn(async () => ({ data: { to: customerPath } }))
    };

    const { unmount } = render(
      <MemoryRouter initialEntries={['/account/notifications']}>
        <Routes>
          <Route path="/account/notifications" element={<NotificationsPage api={customerApi} />} />
          <Route path="/account/bookings/:bookingId/visits/:visitId" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    );

    fireEvent.click(await screen.findByRole('link', { name: /Đã nhận ca chăm sóc/ }));
    await waitFor(() => expect(screen.getByTestId('location-probe')).toHaveTextContent(customerPath));
    unmount();

    const sitterNotifId = 'b'.repeat(64);
    const sitterPath = `/sitter/visits/${visitId}`;
    const sitterApi = {
      list: jest.fn(async () => ({
        data: {
          items: [{
            id: sitterNotifId,
            title: 'Đã giao buổi chăm sóc',
            message: 'Bạn được giao buổi chăm sóc.',
            createdAt: '2026-12-10T01:00:00.000Z',
            readAt: null,
            deepLink: sitterPath
          }],
          unreadCount: 1
        }
      })),
      markRead: jest.fn(async () => ({ data: { readAt: '2026-12-10T01:01:00.000Z' } })),
      resolveIntent: jest.fn(async () => ({ data: { to: sitterPath } }))
    };

    render(
      <MemoryRouter initialEntries={['/account/notifications']}>
        <Routes>
          <Route path="/account/notifications" element={<NotificationsPage api={sitterApi} />} />
          <Route path="/sitter/visits/:visitId" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    );

    fireEvent.click(await screen.findByRole('link', { name: /Đã giao buổi chăm sóc/ }));
    await waitFor(() => expect(screen.getByTestId('location-probe')).toHaveTextContent(sitterPath));
  });
});
