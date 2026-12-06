import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BookingPaymentAction, canPayBooking } from '../../src/components/common/BookingPaymentAction.jsx';

const current = () => ({ id: '6af12574c1cc582ac5cbe5aa', state: 'AWAITING_PAYMENT',
  paymentMode: 'PREPAY', paymentState: 'UNPAID', paymentDeadlineAt: '2099-01-01T00:00:00Z' });

beforeEach(() => {
  Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: jest.fn(() => 'test-payment-key') });
});

test('server-owned states gate PayOS CTA, including expired, paid and postpay', () => {
  const pay = current();
  expect(canPayBooking(pay)).toBe(true);
  for (const row of [{ ...pay, paymentState: 'PAID' }, { ...pay, state: 'PAYMENT_EXPIRED' },
    { ...pay, paymentMode: 'POSTPAY' }, { ...pay, paymentMode: null },
    { ...pay, paymentDeadlineAt: '2020-01-01T00:00:00Z' }]) {
    expect(canPayBooking(row)).toBe(false);
  }
  render(<BookingPaymentAction booking={{ ...pay, paymentMode: 'POSTPAY' }}
    api={{ paymentLink: jest.fn() }} />);
  expect(screen.queryByRole('button', { name: 'Thanh toán ngay' })).not.toBeInTheDocument();
});

test('one tap creates a safe link with an idempotency key, and reuses key after deterministic refusal', async () => {
  const paymentLink = jest.fn().mockRejectedValueOnce({ code: 'PROVIDER_UNAVAILABLE' })
    .mockResolvedValueOnce({ checkoutUrl: 'https://pay.payos.vn/web/ready' });
  const openCheckout = jest.fn();
  render(<BookingPaymentAction booking={current()} api={{ paymentLink }} openCheckout={openCheckout} />);
  fireEvent.click(screen.getByRole('button', { name: 'Thanh toán ngay' }));
  expect(await screen.findByText('Chưa thể mở trang thanh toán lúc này. Vui lòng thử lại sau vài phút.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Thanh toán ngay' }));
  await waitFor(() => expect(openCheckout).toHaveBeenCalledWith('https://pay.payos.vn/web/ready'));
  expect(paymentLink).toHaveBeenCalledTimes(2);
  expect(paymentLink.mock.calls[0]).toEqual([current().id, 'payment-link:test-payment-key']);
  expect(paymentLink.mock.calls[1]).toEqual(paymentLink.mock.calls[0]);
});

test('uncertain payment response disables retry until booking is refreshed', async () => {
  const paymentLink = jest.fn().mockRejectedValue({ code: 'TIMEOUT' });
  const onRefresh = jest.fn();
  render(<BookingPaymentAction booking={current()} api={{ paymentLink }} onRefresh={onRefresh} />);
  fireEvent.click(screen.getByRole('button', { name: 'Thanh toán ngay' }));
  expect(await screen.findByText('Chưa nhận được phản hồi. Hãy cập nhật trạng thái trước khi thử lại.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Thanh toán ngay' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra lại trạng thái' }));
  expect(onRefresh).toHaveBeenCalledTimes(1);
  expect(paymentLink).toHaveBeenCalledTimes(1);
});

test('refuses a provider link that is not the exact HTTPS PayOS checkout host', async () => {
  const openCheckout = jest.fn();
  render(<BookingPaymentAction booking={current()} api={{ paymentLink: jest.fn().mockResolvedValue({
    checkoutUrl: 'https://pay.payos.vn.evil.test/web/redirect'
  }) }} openCheckout={openCheckout} />);
  fireEvent.click(screen.getByRole('button', { name: 'Thanh toán ngay' }));
  expect(await screen.findByText('Chưa thể mở trang thanh toán lúc này. Vui lòng thử lại sau vài phút.')).toBeVisible();
  expect(openCheckout).not.toHaveBeenCalled();
});

test('fixture payment-link 409 reveals simulated payment button and refreshes booking after confirmation', async () => {
  const paymentLink = jest.fn().mockRejectedValueOnce({ code: 'FIXTURE_PAYMENT_SIMULATED_ONLY', status: 409 });
  const simulatedPayment = jest.fn().mockResolvedValueOnce({ id: current().id, paymentState: 'PAID' });
  const onRefresh = jest.fn();
  render(<BookingPaymentAction booking={current()} api={{ paymentLink, simulatedPayment }} onRefresh={onRefresh} />);

  fireEvent.click(screen.getByRole('button', { name: 'Thanh toán ngay' }));
  expect(await screen.findByText('Tài khoản mô phỏng dùng thanh toán mô phỏng nội bộ, không mở cổng payOS thật.')).toBeVisible();

  const simButton = screen.getByRole('button', { name: 'Xác nhận thanh toán mô phỏng (Đồ án)' });
  expect(simButton).toBeEnabled();
  fireEvent.click(simButton);

  await waitFor(() => expect(simulatedPayment).toHaveBeenCalledWith(current().id, 'simulated-payment:test-payment-key'));
  await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
});
