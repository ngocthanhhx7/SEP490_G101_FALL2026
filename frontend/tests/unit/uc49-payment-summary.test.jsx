import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BookingConfirmation } from '../../src/pages/public/BookingCheckout.jsx';

const booking = {
  id: 'demo-booking', bookingCode: 'BK-DEMO-001', state: 'AWAITING_PAYMENT', paymentMode: 'PREPAY',
  paymentState: 'UNPAID', totalVnd: 158595, paymentDeadlineAt: '2099-01-01T02:15:00Z',
  visits: [], details: { terms: [{ serviceName: 'Đưa thú cưng đến lịch hẹn thú y',
    petSummaries: [{ name: 'Milo', species: 'DOG', weightKg: 8 }], serviceAddress: 'Nhà demo', durationMinutes: 60,
    location: 'HOME', startAt: '2099-01-02T03:00:00Z', endAt: '2099-01-02T04:00:00Z', visitPriceVnd: 165000 }],
  price: { visitCount: 1, baseVnd: 150000, surchargeVnd: 15000, grossVnd: 165000,
    comboBps: 100, discountVnd: 1500, tierCode: 'SILVER', tierDiscountBps: 300, tierDiscountVnd: 4905, totalVnd: 158595 }
}};
const show = (value = booking, route = '/account/bookings/demo-booking?view=payment') => {
  const api = { booking: jest.fn().mockResolvedValue(value), paymentLink: jest.fn() };
  render(<MemoryRouter initialEntries={[route]}><BookingConfirmation bookingId={value.id} api={api} paymentView /></MemoryRouter>);
  return api;
};

test('UC49 renders saved visit prices and discounts separately with exact original payable total', async () => {
  const api = show();
  const bill = await screen.findByRole('region', { name: 'Chi tiết thanh toán' });
  const row = label => within(bill).getByText(label, { selector: 'dt' }).nextElementSibling;
  expect(screen.getByText('BK-DEMO-001')).toBeVisible();
  expect(screen.getByText('Milo · Chó · 8 kg')).toBeVisible();
  expect(screen.getByText('02/01/2099 · 10:00 – 11:00')).toBeVisible();
  expect(within(screen.getByRole('region', { name: 'Lịch chăm sóc đã đặt' })).getByText(/165\.000/)).toBeVisible();
  expect(row('Giá cơ bản')).toHaveTextContent('150.000');
  expect(row('Phụ phí thú cưng')).toHaveTextContent('15.000');
  expect(row('Giảm nhiều buổi (1%)')).toHaveTextContent('− 1.500');
  expect(row('Ưu đãi hạng Silver (3%)')).toHaveTextContent('− 4.905');
  expect(row('Tổng thanh toán')).toHaveTextContent('158.595');
  expect(screen.getByRole('button', { name: 'Thanh toán qua payOS' })).toBeEnabled();
  expect(screen.queryByText(/tip|voucher/i)).not.toBeInTheDocument();
  expect(api.paymentLink).not.toHaveBeenCalled();
});

test('UC49 server failed attempt shows MSG32 even without a cancel query and permits a retry', async () => {
  show({ ...booking, paymentAttemptState: 'FAILED' });
  expect(await screen.findByText('Thanh toán chưa thành công. Vui lòng thử lại.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Thanh toán qua payOS' })).toBeEnabled();
});

test('UC49 amount mismatch blocks payment instead of recalculating a stored total', async () => {
  const api = show({ ...booking, totalVnd: 1 });
  expect(await screen.findByText(/Chi tiết giá chưa khớp/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Thanh toán qua payOS' })).not.toBeInTheDocument();
  expect(api.paymentLink).not.toHaveBeenCalled();
});

test('UC49 expired booking displays refund obligation and no payment action', async () => {
  const api = show({ ...booking, state: 'PAYMENT_EXPIRED', paymentDeadlineAt: '2000-01-01T00:00:00Z',
    details: { ...booking.details, refunds: [{ id: 'refund', amountVnd: 158595, state: 'RECORDED' }] } });
  expect(await screen.findByText(/Chờ Paw World chuyển khoản hoàn tiền/)).toBeVisible();
  expect(screen.getByText('Hết hạn thanh toán')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Thanh toán qua payOS' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Cập nhật trạng thái đơn' }));
  await screen.findByText('Hết hạn thanh toán');
  expect(api.paymentLink).not.toHaveBeenCalled();
});

test('UC49 keeps a long schedule collapsed with all 60 original visit prices available on demand', async () => {
  const terms = Array.from({ length: 60 }, (_, i) => ({
    ...booking.details.terms[0], visitPriceVnd: 165000 + i
  }));
  const api = show({ ...booking, totalVnd: 9166500,
    details: { ...booking.details, terms, price: { ...booking.details.price, visitCount: 60, totalVnd: 9166500 } } });
  const schedule = await screen.findByRole('region', { name: 'Lịch chăm sóc đã đặt' });
  const disclosure = within(schedule).getByText('Xem tất cả 60 buổi và giá từng buổi');
  expect(disclosure.closest('details')).not.toHaveAttribute('open');
  expect(screen.getByRole('button', { name: 'Thanh toán qua payOS' })).toBeEnabled();
  expect(within(screen.getByRole('region', { name: 'Chi tiết thanh toán' })).getByText(/9\.166\.500/)).toBeVisible();
  fireEvent.click(disclosure);
  expect(disclosure.closest('details')).toHaveAttribute('open');
  expect(within(schedule).getAllByRole('listitem')).toHaveLength(60);
  expect(within(schedule).getByText(/165\.059/)).toBeVisible();
  fireEvent.click(disclosure);
  expect(disclosure.closest('details')).not.toHaveAttribute('open');
  expect(api.paymentLink).not.toHaveBeenCalled();
});
