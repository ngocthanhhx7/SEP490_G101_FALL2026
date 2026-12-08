import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { CustomerBookingsPage } from '../../src/pages/customer/CustomerBookingsPage.jsx';
import { OperationalDashboard } from '../../src/pages/dashboards/OperationalDashboard.jsx';
import { ServiceBookingPage } from '../../src/pages/public/ServiceBookingPage.jsx';

const customerSession = {
  getCsrfToken: () => 'csrf-token',
  resolve: async () => ({
    status: 'authenticated',
    user: { id: 'cust-1', displayName: 'Nguyễn Thị Hoa', roles: ['CUSTOMER'] },
    csrfToken: 'csrf-token'
  })
};

const catalog = {
  services: [
    {
      id: 'walk-1',
      code: 'dog-walking',
      name: 'Dắt chó đi dạo',
      price: { amountVnd: 120000, unitLabel: 'lượt' },
      details: { locations: ['OUTDOOR'] }
    },
    {
      id: 'home-1',
      code: 'home-care',
      name: 'Chăm sóc tại nhà',
      price: { amountVnd: 180000, unitLabel: 'lượt' },
      details: { locations: ['HOME'] }
    }
  ]
};

describe('IT-N01 customer booking entry points and /booking service selector', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test('CustomerBookingsPage and customer OperationalDashboard link Đặt dịch vụ to /booking while keeping Khám phá dịch vụ on /services', async () => {
    const request = jest.fn(async () => ({ data: [], meta: { nextCursor: null } }));
    const { unmount } = render(
      <MemoryRouter initialEntries={['/account/bookings']}>
        <SessionProvider adapter={customerSession}>
          <CustomerBookingsPage request={request} showOverview={false} />
        </SessionProvider>
      </MemoryRouter>
    );
    expect(await screen.findByRole('link', { name: 'Đặt dịch vụ' })).toHaveAttribute('href', '/booking');
    expect(screen.getByRole('link', { name: 'Khám phá dịch vụ' })).toHaveAttribute('href', '/services');
    unmount();

    const dashboardApi = { read: jest.fn(async () => ({ data: { metrics: [], items: [], total: 0 } })) };
    render(
      <MemoryRouter initialEntries={['/customer']}>
        <SessionProvider adapter={customerSession}>
          <OperationalDashboard kind="customer" api={dashboardApi} />
        </SessionProvider>
      </MemoryRouter>
    );
    expect(await screen.findByRole('link', { name: 'Đặt dịch vụ' })).toHaveAttribute('href', '/booking');
  });

  test('opening /booking renders ServiceBookingPage with a service selector and switches between online services', async () => {
    globalThis.fetch = jest.fn(async url => {
      if (String(url).includes('/setup')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              pets: [{ id: 'pet-1', name: 'Milo', species: 'DOG', careProfile: {} }],
              addresses: [{ id: 'addr-1', label: '12 Nguyễn Trãi', served: true }],
              options: { bookingNoticeMinutes: 120, facilityAddress: 'Cơ sở Hà Nội', paymentWindowMinutes: 15 }
            },
            meta: { schemaVersion: 1 }
          })
        };
      }
      return { ok: true, status: 200, json: async () => ({ data: {}, meta: { schemaVersion: 1 } }) };
    });

    render(
      <MemoryRouter initialEntries={['/booking']}>
        <SessionProvider adapter={customerSession}>
          <Routes>
            <Route path="/booking" element={<ServiceBookingPage loadCatalog={async () => ({ data: catalog })} />} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>
    );

    const picker = await screen.findByLabelText('Chọn dịch vụ');
    const back = screen.getByRole('link', { name: /Danh mục dịch vụ/ });
    expect(back).toHaveClass('pwc-action-link');
    expect(back).toHaveAttribute('href', '/services');
    expect(back).toHaveAttribute('data-page-back');
    expect(picker).toHaveValue('walk-1');
    expect(screen.getByRole('heading', { name: 'Dắt chó đi dạo' })).toBeVisible();

    fireEvent.change(picker, { target: { value: 'home-1' } });
    expect(await screen.findByRole('heading', { name: 'Chăm sóc tại nhà' })).toBeVisible();
  });
});
