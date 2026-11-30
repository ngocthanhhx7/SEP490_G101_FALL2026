import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { CustomerBookingsPage } from '../../src/pages/customer/CustomerBookingsPage.jsx';
const session = { resolve: async () => ({ status: 'authenticated', user: { id: 'synthetic', roles: ['CUSTOMER'] } }) };
beforeEach(() => { window.scrollTo = jest.fn(); });
function show(request, options = {}) { render(<MemoryRouter initialEntries={[options.path ?? '/account/bookings']}>
  <SessionProvider adapter={session}><CustomerBookingsPage request={request} showOverview={false} {...options} /></SessionProvider>
</MemoryRouter>); }
test('requests all states and follows older-page cursor', async () => {
  const request = jest.fn().mockResolvedValueOnce({ data: [
    { id: 'a', reference: 'DON-1', state: 'COMPLETED' }, { id: 'b', reference: 'DON-2', state: 'CANCELLED' }
  ], meta: { nextCursor: 'older-page' } }).mockResolvedValueOnce({ data: [{ id: 'c', reference: 'DON-3', state: 'CONFIRMED' }] });
  show(request);
  expect(await screen.findByText(/DON-1/)).toBeVisible();
  expect(screen.getByText('Đã hủy')).toBeVisible();
  expect(request).toHaveBeenNthCalledWith(1, '/bookings?limit=20', expect.any(Object));
  fireEvent.click(screen.getByRole('button', { name: 'Xem đơn cũ hơn' }));
  expect(await screen.findByText(/DON-3/)).toBeVisible();
  expect(request).toHaveBeenNthCalledWith(2, '/bookings?limit=20&cursor=older-page', expect.any(Object));
});
test('does not present an unavailable API as an empty booking history and can retry', async () => {
  const request = jest.fn().mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValueOnce({ data: [] });
  show(request);
  expect(await screen.findByText('Chưa tải được đơn chăm sóc')).toBeVisible();
  expect(screen.queryByText('Không có đơn chăm sóc phù hợp')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
  expect(await screen.findByText('Không có đơn chăm sóc phù hợp')).toBeVisible();
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
});

test('renders each booking only once when the response contains duplicate rows', async () => {
  show(jest.fn().mockResolvedValue({ data: [
    { id: 'same-booking', reference: 'DON-TRUNG', state: 'COMPLETED' },
    { id: 'same-booking', reference: 'DON-TRUNG', state: 'COMPLETED' },
  ] }));
  expect(await screen.findAllByText(/DON-TRUNG/)).toHaveLength(1);
});


test('service, pet, date and amount identify an order; white detail action targets its dedicated account route', async () => {
  const id = '6af12574c1cc582ac5cbe5aa';
  show(jest.fn().mockResolvedValue({ data: { items: [{ id, state: 'DISPATCH_PENDING', serviceName: 'Cắt móng',
    petNames: ['Milo', 'Miu'], firstVisitAt: '2026-11-12T02:00:00Z', visitCount: 2, totalVnd: 240000 }], nextCursor: null } }));
  expect(await screen.findByRole('heading', { name: 'Cắt móng' })).toBeVisible();
  expect(screen.queryByRole('heading', { name: id })).not.toBeInTheDocument();
  expect(screen.getByText('Milo, Miu')).toBeVisible();
  expect(screen.getByText('2 buổi chăm sóc · Giờ Việt Nam')).toBeVisible();
  const link = screen.getByRole('link', { name: /Xem chi tiết Cắt móng/ });
  expect(link).toHaveAttribute('href', `/account/bookings/${id}`);
  expect(link).toHaveClass('customer-bookings__detail-button');
  expect(link.closest('li')).toContainElement(screen.getByText('Đã xác nhận'));
});

test('one unified bookings screen filters status and date through API before paging', async () => {
  const request = jest.fn().mockResolvedValue({ data: [] });
  show(request);
  await screen.findByText('Không có đơn chăm sóc phù hợp');
  fireEvent.click(within(screen.getByRole('group', { name: 'Lọc đơn chăm sóc' })).getByRole('button', { name: 'Chờ thanh toán' }));
  await waitFor(() => expect(request).toHaveBeenLastCalledWith('/bookings?limit=20&group=payment', expect.any(Object)));
  fireEvent.click(screen.getByText('Lọc theo ngày chăm sóc'));
  fireEvent.change(screen.getByLabelText('Từ ngày'), { target: { value: '2026-11-10' } });
  fireEvent.change(screen.getByLabelText('Đến ngày'), { target: { value: '2026-11-12' } });
  fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
  await waitFor(() => expect(request).toHaveBeenLastCalledWith('/bookings?limit=20&group=payment&from=2026-11-10&to=2026-11-12', expect.any(Object)));
});

test('mobile and desktop card shows all saved pets, and only payable prepay has a PayOS CTA', async () => {
  const payableId = '6af12574c1cc582ac5cbe5aa';
  const paidId = '6af12574c1cc582ac5cbe5ab';
  const request = jest.fn().mockResolvedValue({ data: [{ id: payableId, state: 'AWAITING_PAYMENT', paymentMode: 'PREPAY', paymentState: 'UNPAID',
    paymentDeadlineAt: '2099-01-01T00:00:00Z', serviceName: 'Chăm sóc tại nhà', petNames: ['Milo', 'Miu'], totalVnd: 240000 },
  { id: paidId, state: 'DISPATCH_PENDING', paymentMode: 'PREPAY', paymentState: 'PAID',
    serviceName: 'Trông thú cưng', petNames: ['Bơ'], totalVnd: 120000 }] });
  const api = { paymentLink: jest.fn().mockResolvedValue({ checkoutUrl: 'https://pay.payos.vn/web/test-booking' }) };
  const openCheckout = jest.fn();
  show(request, { paymentApi: api, openCheckout });
  expect(await screen.findByText('Milo, Miu')).toBeVisible();
  expect(screen.getByText('Bơ')).toBeVisible();
  expect(screen.getAllByRole('button', { name: 'Thanh toán ngay' })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Thanh toán ngay' }));
  await waitFor(() => expect(api.paymentLink).toHaveBeenCalledWith(payableId, expect.stringMatching(/^payment-link:/)));
  expect(openCheckout).toHaveBeenCalledWith('https://pay.payos.vn/web/test-booking');
});

test.each([
  ['ASSIGNED', true],
  ['ASSIGNED', false],
  ['IN_PROGRESS', false]
])('UC-33 shows the server late notice in the unified bookings overview for %s and late=%s', async (state, late) => {
  const next = { id: 'visit-1', bookingId: 'booking-1', state, late,
    startsAt: '2026-11-30T03:00:00Z', serviceName: 'Chăm sóc tại nhà' };
  const request = jest.fn().mockResolvedValue({ data: [] });
  const overviewApi = { read: jest.fn().mockResolvedValue({ data: { items: [next], metrics: [] } }) };
  const groomingApi = { listAppointments: jest.fn().mockResolvedValue({ items: [] }) };
  show(request, { showOverview: true, overviewApi, groomingApi });
  const overview = within(await screen.findByRole('region', { name: 'Tổng quan chăm sóc' }));
  expect(await overview.findByRole('link', { name: 'Xem buổi' })).toHaveAttribute('href', '/account/bookings/booking-1/visits/visit-1');
  const notice = overview.queryByText('Người chăm sóc chưa check-in và buổi đã quá giờ hẹn.');
  if (late) expect(notice).toBeVisible();
  else expect(notice).not.toBeInTheDocument();
});
