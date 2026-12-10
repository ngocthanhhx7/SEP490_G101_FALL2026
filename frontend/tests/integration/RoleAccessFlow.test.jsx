import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { SessionProvider, useSession } from '../../src/contexts/SessionContext.jsx';
import { RequireSession } from '../../src/routes/RequireSession.jsx';
import { PublicSiteLayout } from '../../src/layouts/PublicSiteLayout.jsx';
import { SignInPage } from '../../src/pages/public/SignInPage.jsx';
import { createApiClient, SESSION_INVALIDATED_EVENT } from '../../src/services/api-client.js';
import { createApiSessionAdapter } from '../../src/services/session-adapter.js';

const expiredMessage = 'Phiên đăng nhập đã hết. Vui lòng đăng nhập lại.';
const lockedMessage = 'Tài khoản của bạn đã bị khóa. Vui lòng liên hệ Paw World.';

beforeEach(() => window.sessionStorage.clear());

function Location() {
  const location = useLocation();
  return <p data-testid="location">{location.pathname + location.search}</p>;
}
function Staff() {
  const session = useSession();
  return <><h1>Staff</h1><button onClick={session.logout}>Đăng xuất</button>
    <button onClick={session.revalidate}>Kiểm tra lại phiên</button></>;
}
function show(roles, path, from, suppliedAdapter) {
  const adapter = suppliedAdapter ?? { resolve: async () => roles ? { status: 'authenticated', user: { id: 'synthetic', roles } } : { status: 'guest' }, logout: async () => {} };
  return render(<MemoryRouter initialEntries={[{ pathname: path, state: { from } }]}>
    <SessionProvider adapter={adapter}>
      <Location /><Routes>
        <Route element={<PublicSiteLayout />}>
          <Route path="/" element={<h1>Public</h1>} />
          <Route path="/contact" element={<h1>Help</h1>} />
          <Route path="/policies/:slug/:version" element={<h1>Policy</h1>} />
          <Route path="/sign-in" element={<SignInPage />} />
          <Route element={<RequireSession roles={['CUSTOMER']} />}>
            <Route path="/booking/service" element={<h1>Purchase</h1>} />
          </Route>
        </Route>
        <Route element={<RequireSession roles={['ADMIN']} />}>
          <Route path="/admin/dashboard" element={<h1>Admin</h1>} />
        </Route>
        <Route element={<RequireSession roles={['STAFF']} />}>
          <Route path="/staff" element={<Staff />} />
          <Route path="/staff/dispatch" element={<h1>Dispatch</h1>} />
        </Route>
        <Route element={<RequireSession roles={['PET_SITTER']} />}>
          <Route path="/sitter" element={<h1>Sitter</h1>} />
        </Route>
      </Routes>
    </SessionProvider>
  </MemoryRouter>);
}

test.each([
  [['ADMIN'], 'Admin'], [['STAFF'], 'Staff'], [['PET_SITTER'], 'Sitter'],
])('operational session %j opening storefront returns to %s', async (roles, title) => {
  show(roles, '/');
  expect(await screen.findByRole('heading', { name: title })).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Public' })).not.toBeInTheDocument();
});

test('guest must authenticate before purchase and Customer can purchase', async () => {
  const view = show(null, '/booking/service');
  expect(await screen.findByRole('heading', { name: /Chào mừng/ })).toBeVisible();
  expect(screen.getByTestId('location')).toHaveTextContent('/sign-in');
  expect(screen.queryByText(expiredMessage)).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Purchase' })).not.toBeInTheDocument();
  view.unmount();
  show(['CUSTOMER'], '/booking/service');
  expect(await screen.findByRole('heading', { name: 'Purchase' })).toBeVisible();
});

test.each([['/contact', 'Help'], ['/policies/privacy/v1', 'Policy'], ['/booking/service', 'Sitter']])(
  'Sitter reaches support URLs and retains the purchase guard for %s', async (path, heading) => {
    show(['PET_SITTER'], path);
    expect(await screen.findByRole('heading', { name: heading })).toBeVisible();
  }
);

test('login preserves an authorized Staff deep link within the public layout', async () => {
  show(['ADMIN'], '/sign-in', '/staff/dispatch');
  expect(await screen.findByRole('heading', { name: 'Dispatch' })).toBeVisible();
});

test('Customer cannot open management by direct URL', async () => {
  show(['CUSTOMER'], '/admin/dashboard');
  expect(await screen.findByRole('heading', { name: 'Không có quyền truy cập' })).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Admin' })).not.toBeInTheDocument();
});

test('TN-WBS-B-03 redirects to sign-in with MSG16 when the active session ends', async () => {
  show(['STAFF'], '/staff');
  expect(await screen.findByRole('heading', { name: 'Staff' })).toBeVisible();
  act(() => window.dispatchEvent(new window.Event(SESSION_INVALIDATED_EVENT)));
  expect(await screen.findByRole('heading', { name: /Chào mừng/ })).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent(expiredMessage);
  expect(screen.getByTestId('location')).toHaveTextContent('/sign-in');
  expect(screen.queryByRole('heading', { name: 'Staff' })).not.toBeInTheDocument();
});

test('TN-WBS-B-03 shows MSG16 after reloading a protected route whose /me now returns 401', async () => {
  const view = show(['STAFF'], '/staff');
  expect(await screen.findByRole('heading', { name: 'Staff' })).toBeVisible();
  view.unmount();
  const fetchImpl = jest.fn(async () => ({ status: 401, ok: false, json: async () => ({ error: { code: 'UNAUTHENTICATED' } }) }));
  show(null, '/staff', undefined, createApiSessionAdapter({ request: createApiClient({ fetchImpl }) }));
  expect(await screen.findByText(expiredMessage)).toBeVisible();
  expect(fetchImpl).toHaveBeenCalledWith('/api/v1/me', expect.any(Object));
  expect(screen.getByTestId('location')).toHaveTextContent('/sign-in');
});

test('TN-WBS-B-03 shows MSG16 when foreground revalidation resolves to guest', async () => {
  const adapter = { resolve: jest.fn().mockResolvedValueOnce({ status: 'authenticated', user: { id: 'staff', roles: ['STAFF'] } })
    .mockResolvedValueOnce({ status: 'guest' }) };
  show(null, '/staff', undefined, adapter);
  fireEvent.click(await screen.findByRole('button', { name: 'Kiểm tra lại phiên' }));
  expect(await screen.findByText(expiredMessage)).toBeVisible();
});

test('IT-FE01-UC02-22: locking an active session ends it immediately and shows MSG17 on sign-in', async () => {
  const fetchImpl = jest.fn()
    .mockResolvedValueOnce({ status: 200, ok: true, json: async () => ({ data: { user: { id: 'cust-1', displayName: 'Khách', roles: ['CUSTOMER'] }, csrfToken: 'a'.repeat(48) }, meta: { schemaVersion: 1 } }) })
    .mockResolvedValueOnce({ status: 401, ok: false, json: async () => ({ error: { code: 'UNAUTHENTICATED', reason: 'ACCOUNT_LOCKED' } }) });
  const adapter = createApiSessionAdapter({ request: createApiClient({ fetchImpl }) });
  show(null, '/staff', undefined, {
    resolve: jest.fn()
      .mockResolvedValueOnce({ status: 'authenticated', user: { id: 'staff-1', displayName: 'Staff', roles: ['STAFF'] } })
      .mockImplementationOnce(() => adapter.resolve())
  });
  expect(await screen.findByRole('heading', { name: 'Staff' })).toBeVisible();
  await adapter.resolve(); // prime adapter then trigger 401 ACCOUNT_LOCKED on revalidation
  fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra lại phiên' }));
  expect(await screen.findByText(lockedMessage)).toBeVisible();
  expect(screen.queryByText(expiredMessage)).not.toBeInTheDocument();
  expect(screen.getByTestId('location')).toHaveTextContent('/sign-in');
});

test('IT-FE01-UC02-21: fresh tab with expired session cookie shows MSG16 on sign-in', async () => {
  const fetchImpl = jest.fn(async () => ({
    status: 401, ok: false,
    json: async () => ({ error: { code: 'UNAUTHENTICATED', reason: 'SESSION_EXPIRED' } })
  }));
  show(null, '/staff', undefined, createApiSessionAdapter({ request: createApiClient({ fetchImpl }) }));
  expect(await screen.findByText(expiredMessage)).toBeVisible();
  expect(screen.getByTestId('location')).toHaveTextContent('/sign-in');
});

test('IT-FE01-UC03-03: explicit logout opens Home Page without MSG16, and a later protected route opens sign-in without MSG16', async () => {
  const view = show(['STAFF'], '/staff');
  fireEvent.click(await screen.findByRole('button', { name: 'Đăng xuất' }));
  expect(await screen.findByRole('heading', { name: 'Public' })).toBeVisible();
  expect(screen.getByTestId('location')).toHaveTextContent('/');
  expect(screen.queryByText(expiredMessage)).not.toBeInTheDocument();
  view.unmount();
  show(null, '/staff');
  expect(await screen.findByRole('heading', { name: /Chào mừng/ })).toBeVisible();
  expect(screen.queryByText(expiredMessage)).not.toBeInTheDocument();
});

test.each(['ADMIN', 'STAFF', 'PET_SITTER'])('mixed Customer/%s session cannot open a private route', async role => {
  show(['CUSTOMER', role], '/admin/dashboard');
  expect(await screen.findByRole('heading', { name: 'Không thể kiểm tra phiên' })).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Admin' })).not.toBeInTheDocument();
});
