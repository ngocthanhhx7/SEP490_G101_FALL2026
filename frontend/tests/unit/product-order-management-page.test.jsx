import { expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ProductOrderManagementPage } from '../../src/pages/admin/ProductOrderManagementPage.jsx';

const checkoutUrl = code => 'https://pay.payos.vn/web/' + code;
const readyLink = code => ({ state: 'READY', orderCode: code, checkoutUrl: checkoutUrl(code) });
const msg32 = 'Thanh toán chưa thành công. Vui lòng thử lại.';
const msg105 = 'Đơn hàng này chưa được thanh toán đủ. Vui lòng thu tiền trước.';
const msg106 = 'Đơn hàng DH-ORD67 đã được cập nhật.';

async function renderPickup(overrides, actions = {}) {
  let order = {
    id: 'a'.repeat(24), code: 'DH-ORD67', receiveMethod: 'PICKUP', status: 'READY',
    paymentMethod: 'PAY_AT_SHOP', paid: false, customer: { id: 'customer', displayName: 'Khách thử' },
    lines: [], subtotal: 80000, tierDiscount: 0, shippingFee: 0, total: 80000, ...overrides
  };
  const api = {
    listOrders: jest.fn(async () => ({ data: [order], meta: {} })),
    readOrder: jest.fn(async () => order),
    ...actions
  };
  render(<MemoryRouter initialEntries={['/admin/product-orders?tab=AWAITING_PICKUP']}>
    <ProductOrderManagementPage api={api} />
  </MemoryRouter>);
  const detail = await screen.findByRole('complementary', { name: 'Chi tiết đơn DH-ORD67' });
  return { api, detail: within(detail), replaceOrder: fields => { order = { ...order, ...fields }; } };
}

test('shows the pickup cash action and explains a still-open VietQR payment', async () => {
  const recordPayment = jest.fn().mockRejectedValue({ code: 'ORDER_PAYMENT_IN_PROGRESS', status: 409 });
  const { detail } = await renderPickup({ paymentLink: readyLink('111') }, { recordPayment });
  fireEvent.click(detail.getByRole('radio', { name: 'Tiền mặt' }));
  fireEvent.click(detail.getByRole('button', { name: 'Đã thu tiền' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/VietQR.*kiểm tra payOS.*trước khi thu tiền mặt/i);
  expect(screen.queryByText(/thanh toán của bạn đã được nhận/i)).not.toBeInTheDocument();
  expect(detail.getByText('Trả tại cửa hàng · chưa thu')).toBeInTheDocument();
  expect(recordPayment).toHaveBeenCalledTimes(1);
});

test('shows a replacement VietQR link immediately after MSG32', async () => {
  const createPaymentLink = jest.fn().mockResolvedValue(readyLink('222'));
  const { detail, replaceOrder } = await renderPickup({ paymentLink: { state: 'FAILED', orderCode: '111' } }, { createPaymentLink });
  expect(detail.getByText(msg32)).toBeInTheDocument();
  fireEvent.click(detail.getByRole('button', { name: 'Tạo mã VietQR mới' }));
  expect(await detail.findByRole('link', { name: 'Mở trang VietQR payOS' })).toHaveAttribute('href', checkoutUrl('222'));
  expect(detail.queryByText(msg32)).not.toBeInTheDocument();

  replaceOrder({ paymentLink: { state: 'FAILED', orderCode: '222' } });
  fireEvent.focus(window);
  expect(await detail.findByText(msg32)).toBeInTheDocument();
  expect(detail.queryByRole('link', { name: 'Mở trang VietQR payOS' })).not.toBeInTheDocument();
});

test('shows MSG105 inline for an unpaid pickup', async () => {
  const handToCustomer = jest.fn().mockRejectedValue({ code: 'ORDER_NOT_PAID', status: 409 });
  const { detail } = await renderPickup({}, { handToCustomer });
  fireEvent.click(detail.getByRole('button', { name: 'Giao cho khách' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(msg105);
});

test('shows the collected state and a MSG106 toast after pickup handover', async () => {
  const handToCustomer = jest.fn(async () => ({ code: 'DH-ORD67', status: 'PICKED_UP', paid: true }));
  const { detail } = await renderPickup({ paid: true }, { handToCustomer });
  expect(detail.getByText('Trả tại cửa hàng · đã thu')).toBeInTheDocument();
  fireEvent.click(detail.getByRole('button', { name: 'Giao cho khách' }));
  const toast = await screen.findByRole('status');
  expect(toast).toHaveTextContent(msg106);
  fireEvent.click(within(toast).getByRole('button', { name: 'Đóng thông báo' }));
  expect(screen.queryByText(msg106)).not.toBeInTheDocument();
});
