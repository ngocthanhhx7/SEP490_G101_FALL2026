import { expect, jest, test } from '@jest/globals';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MyProductOrdersPage } from '../../../src/pages/customer/MyProductOrdersPage.jsx';
import { useApiResource } from '../../../src/hooks/useApiResource.js';

jest.mock('../../../src/hooks/useProductCart.js', () => ({ useProductCart: () => ({ api: {} }) }));
jest.mock('../../../src/contexts/SessionContext.jsx', () => ({ useSession: () => ({ getCsrfToken: () => 'fixture' }) }));
jest.mock('../../../src/hooks/usePhoneApp.js', () => ({ usePhoneApp: () => false }));
jest.mock('../../../src/hooks/useApiResource.js', () => ({ useApiResource: jest.fn() }));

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
