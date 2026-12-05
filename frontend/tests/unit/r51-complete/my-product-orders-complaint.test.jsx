import { beforeEach, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MyProductOrdersPage } from '../../../src/pages/customer/MyProductOrdersPage.jsx';
import { useApiResource } from '../../../src/hooks/useApiResource.js';

const mockSubmitOrder = jest.fn();
jest.mock('../../../src/hooks/useProductCart.js', () => ({ useProductCart: () => ({ api: {} }) }));
jest.mock('../../../src/contexts/SessionContext.jsx', () => ({ useSession: () => ({ getCsrfToken: () => 'fixture' }) }));
jest.mock('../../../src/hooks/usePhoneApp.js', () => ({ usePhoneApp: () => false }));
jest.mock('../../../src/hooks/useApiResource.js', () => ({ useApiResource: jest.fn() }));
jest.mock('../../../src/services/complaint-api.js', () => ({
  createComplaintApi: () => ({ submitOrder: (...args) => mockSubmitOrder(...args) })
}));

beforeEach(() => {
  mockSubmitOrder.mockReset();
  window.HTMLDialogElement.prototype.showModal = jest.fn(function () { this.setAttribute('open', ''); });
  window.HTMLDialogElement.prototype.close = jest.fn(function () { this.removeAttribute('open'); });
});

function renderDeliveredOrder() {
  const order = {
    id: 'a'.repeat(24),
    code: 'DH-QA-01',
    customerId: 'customer-test',
    receiveMethod: 'DELIVERY',
    paymentMethod: 'PREPAID',
    paid: true,
    status: 'DELIVERED',
    deliveredBy: 'SYSTEM',
    createdAt: '2026-11-10T04:00:00Z',
    deliveredAt: '2026-11-27T04:00:00Z',
    lines: [],
    subtotal: 50000,
    total: 50000,
    tierDiscount: 0,
    shippingFee: 0
  };
  useApiResource.mockReturnValue({ status: 'success', data: [order] });
  render(<MemoryRouter initialEntries={['/customer/product-orders']}><MyProductOrdersPage /></MemoryRouter>);
  return within(screen.getByRole('complementary', { name: 'Chi tiết đơn DH-QA-01' }));
}

test('shows the details of the automatically delivered order', () => {
  const detail = renderDeliveredOrder();
  expect(detail.getByRole('heading', { name: /DH-QA-01/ })).toBeInTheDocument();
});

test('UC52-ORDER-SYSTEM shows the not-received complaint action on day one after automatic delivery', () => {
  const now = new Date('2026-11-28T04:00:00Z');
  jest.useFakeTimers().setSystemTime(now);
  try {
    const detail = renderDeliveredOrder();
    const actions = ['button', 'link'].flatMap(role => detail.queryAllByRole(role, { name: /chưa nhận được hàng/i }));
    expect(actions).toHaveLength(1);
  } finally {
    jest.useRealTimers();
  }
});

test('UC52 not-received dialog keeps submit enabled when empty, shows MSG01, focuses textarea, and locks while submitting', async () => {
  const now = new Date('2026-11-28T04:00:00Z');
  jest.useFakeTimers().setSystemTime(now);
  let resolveSubmit;
  mockSubmitOrder.mockImplementation(() => new Promise(resolve => { resolveSubmit = resolve; }));
  try {
    const detail = renderDeliveredOrder();
    fireEvent.click(detail.getByRole('button', { name: 'Chưa nhận được hàng' }));
    const dialog = screen.getByRole('dialog');
    const submitBtn = within(dialog).getByRole('button', { name: 'Gửi khiếu nại' });
    const textarea = within(dialog).getByLabelText(/Mô tả/);

    expect(submitBtn).toBeEnabled();
    fireEvent.click(submitBtn);
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Trường này là bắt buộc.');
    expect(textarea).toHaveAttribute('aria-invalid', 'true');
    expect(textarea).toHaveFocus();
    expect(mockSubmitOrder).not.toHaveBeenCalled();

    fireEvent.change(textarea, { target: { value: 'Đơn báo đã giao nhưng chưa nhận được kiện hàng.' } });
    expect(within(dialog).queryByText('Trường này là bắt buộc.')).not.toBeInTheDocument();
    fireEvent.click(submitBtn);
    expect(within(dialog).getByRole('button', { name: 'Đang xử lý…' })).toBeDisabled();
    resolveSubmit({ data: { complaint: { id: 'case-order-1', code: 'KN-2611-001' } } });
    expect(await screen.findByRole('link', { name: 'Theo dõi khiếu nại đã gửi' })).toBeInTheDocument();
  } finally {
    jest.useRealTimers();
  }
});
