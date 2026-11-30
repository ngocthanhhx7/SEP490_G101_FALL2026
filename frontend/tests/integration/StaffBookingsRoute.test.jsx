import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { AppRoutes } from '../../src/routes/AppRoutes.jsx';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function show(role, path = '/account', status = 'authenticated') {
  globalThis.fetch = jest.fn(async path => {
    if (!path.startsWith('/api/v1/staff/visit-board?')) throw new Error('Unexpected request');
    return { ok: true, status: 200, json: async () => ({ meta: { schemaVersion: 1 }, data: {
      items: [{ id: 'synthetic-booking', kind: 'BOOKING', serviceName: 'Chăm sóc tại nhà',
        state: 'CONFIRMED', areaCode: 'SYNTHETIC_AREA', startAt: '2026-11-30T03:00:00Z', version: 0 }],
      nextCursor: null
    } }) };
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
  if (role === 'ADMIN') fireEvent.click(navigation.getByRole('button', { name: 'Vận hành dịch vụ' }));
  const link = navigation.getByRole('link', { name: 'Tất cả lịch đặt' });
  expect(link).toHaveAttribute('href', '/staff/bookings');
  fireEvent.click(link);
  expect(await screen.findByRole('heading', { name: 'Tất cả lịch đặt' })).toBeVisible();
  expect(screen.getByLabelText('Loại công việc', { exact: false })).toHaveValue('BOOKING');
  expect(await screen.findByText('Chăm sóc tại nhà')).toBeVisible();
  expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringMatching(/^\/api\/v1\/staff\/visit-board\?.*kind=BOOKING/),
    expect.objectContaining({ credentials: 'same-origin' }));
});

test.each(['CUSTOMER', 'PET_SITTER', 'SALE_STAFF'])('UC-32: %s cannot open or fetch the Staff booking list', async role => {
  show(role, '/staff/bookings');
  expect(await screen.findByRole('heading', { name: 'Không có quyền truy cập' })).toBeVisible();
  expect(globalThis.fetch).not.toHaveBeenCalled();
});
