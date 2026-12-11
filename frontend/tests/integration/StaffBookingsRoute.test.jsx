import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { AppRoutes } from '../../src/routes/AppRoutes.jsx';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function show(role, path = '/account', status = 'authenticated') {
  globalThis.fetch = jest.fn(async requestPath => {
    if (!requestPath.startsWith('/api/v1/staff/bookings?')) throw new Error('Unexpected request: ' + requestPath);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        meta: { schemaVersion: 1 },
        data: {
          items: [{
            id: '675000000000000000000001',
            bookingCode: 'BK-2026-0001',
            customerName: 'Nguyễn Minh Anh',
            serviceName: 'Chăm sóc tại nhà',
            durationMinutes: 60,
            petNames: ['Milo'],
            visitCount: 1,
            firstVisitAt: '2026-11-30T03:00:00Z',
            lastVisitAt: '2026-11-30T03:00:00Z',
            visitTimes: ['2026-11-30T03:00:00Z'],
            state: 'CONFIRMED',
            paymentMode: 'PREPAY',
            paymentState: 'PAID',
            paymentDeadlineAt: null,
            closeReason: null
          }],
          nextCursor: null
        }
      })
    };
  });
  const adapter = { resolve: async () => ({ status, user: status === 'authenticated'
    ? { id: 'synthetic-user', roles: [role] } : null }) };
  render(<MemoryRouter initialEntries={[path]}><SessionProvider adapter={adapter}><AppRoutes /></SessionProvider></MemoryRouter>);
}

test.each([
  ['STAFF', 'Điều hướng nhân viên'], ['ADMIN', 'Điều hướng quản trị']
])('UC-32: %s opens the booking list from its actual application menu', async (role, name) => {
  show(role);
  const navigation = within(await screen.findByRole('navigation', { name }));
  fireEvent.click(navigation.getByRole('button', { name: role === 'ADMIN' ? 'Đặt lịch & dịch vụ' : 'Điều phối & vận hành' }));
  const link = navigation.getByRole('link', { name: 'Tất cả lịch đặt' });
  expect(link).toHaveAttribute('href', '/staff/bookings');
  fireEvent.click(link);
  expect(await screen.findByRole('heading', { name: 'Tất cả lịch đặt' })).toBeVisible();
  expect(await screen.findByText('BK-2026-0001')).toBeVisible();
  expect(screen.getByText(/Chăm sóc tại nhà/)).toBeVisible();
  expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringMatching(/^\/api\/v1\/staff\/bookings\?/),
    expect.objectContaining({ credentials: 'same-origin' }));
});

test.each(['CUSTOMER', 'PET_SITTER', 'SALE_STAFF'])('UC-32: %s cannot open or fetch the Staff booking list', async role => {
  show(role, '/staff/bookings');
  expect(await screen.findByRole('heading', { name: 'Không có quyền truy cập' })).toBeVisible();
  expect(globalThis.fetch).not.toHaveBeenCalled();
});
