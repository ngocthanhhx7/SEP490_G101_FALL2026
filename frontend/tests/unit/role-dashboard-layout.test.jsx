import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { RoleDashboardLayout } from '../../src/layouts/RoleDashboardLayout.jsx';

const sessionAdapter = (result) => ({ resolve: async () => result });

function renderLayout({ role = 'CUSTOMER', result, navigationItems, collapsibleNavigation = false, searchableNavigation = false, initialEntries = ['/customer'], children = <h1>Trang tổng quan</h1> }) {
  return render(<MemoryRouter initialEntries={initialEntries}>
    <SessionProvider adapter={sessionAdapter(result)}>
      <RoleDashboardLayout
        role={role}
        navigationItems={navigationItems}
        collapsibleNavigation={collapsibleNavigation}
        searchableNavigation={searchableNavigation}
      >
        {children}
      </RoleDashboardLayout>
    </SessionProvider>
  </MemoryRouter>);
}

test('authenticated role gets shared shell, role navigation, and route focus', async () => {
  renderLayout({
    role: 'CUSTOMER',
    result: { status: 'authenticated', user: { id: 'synthetic-user-1', displayName: 'Nguyễn An', roles: ['CUSTOMER'] } },
    navigationItems: [{ key: 'pets', label: 'Thú cưng', to: '/customer/pets' }],
  });
  expect(await screen.findByRole('heading', { name: 'Trang tổng quan' })).toBeVisible();
  expect(screen.getByRole('img', { name: 'Paw World Care' })).toHaveAttribute('src', '/assets/figma-public/header-Vector.svg');
  expect(screen.getByRole('navigation', { name: 'Điều hướng khách hàng' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Thú cưng' })).toHaveAttribute('href', '/customer/pets');
  await waitFor(() => expect(screen.getByRole('main')).toHaveFocus());
});

test('wrong role fails closed with a forbidden state', async () => {
  renderLayout({
    role: 'ADMIN',
    result: { status: 'authenticated', user: { id: 'synthetic-user-1', displayName: 'Nguyễn An', roles: ['CUSTOMER'] } },
  });
  expect(await screen.findByRole('alert')).toHaveTextContent('Bạn không có quyền truy cập');
  expect(screen.queryByRole('banner')).not.toBeInTheDocument();
});

test.each(['ADMIN', 'STAFF', 'PET_SITTER'])('operational %s navigation has named groups and no redundant header label or chevron', async role => {
 const { container } = renderLayout({ role,
   result: { status: 'authenticated', user: { id: 'operator', displayName: 'Nguyễn An', roles: [role] } },
   navigationItems: [{ label: 'Tổng quan', to: '/overview', group: 'Công việc' }, { label: 'Tài khoản của tôi', to: '/account', group: 'Cá nhân' }]
 });
 await screen.findByRole('heading', { name: 'Trang tổng quan' });
 expect(screen.getByRole('heading', { name: 'Công việc', level: 3 })).toBeVisible();
 expect(screen.getByRole('heading', { name: 'Cá nhân', level: 3 })).toBeVisible();
 expect(container.querySelector('.pwc-role-shell__workspace')).not.toBeInTheDocument();
 expect(container.querySelector('.pwc-avatar-menu__chevron')).not.toBeInTheDocument();
});

test('Customer mobile menu expands inline, closes on Escape and returns focus', async () => {
  const previous = window.matchMedia;
  window.matchMedia = jest.fn().mockReturnValue({ matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn() });
  try {
    const { container } = renderLayout({ result: { status: 'authenticated', user: { id: 'synthetic', displayName: 'An', roles: ['CUSTOMER'] } },
      navigationItems: [{ label: 'Hồ sơ', to: '/account/profile', group: 'Tài khoản của tôi' }] });
    await screen.findByRole('heading', { name: 'Trang tổng quan' });
    const menu = container.querySelector('#pwc-customer-navigation');
    const toggle = screen.getByRole('button', { name: /Menu tài khoản/ });
    expect(menu).toHaveAttribute('inert');
    fireEvent.click(toggle);
    expect(menu).not.toHaveAttribute('inert');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('link', { name: 'Hồ sơ', exact: true })).toHaveAttribute('href', '/account/profile');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(toggle).toHaveFocus();
    expect(menu).toHaveAttribute('inert');
  } finally { window.matchMedia = previous; }
});

test('Admin may use the Staff shell where Staff UX is allowed', async () => {
  renderLayout({
    role: 'STAFF',
    result: { status: 'authenticated', user: { id: 'synthetic-user-2', displayName: 'Nhân viên mẫu', roles: ['ADMIN'] } },
    children: <h1>Trang làm việc của nhân viên</h1>,
  });
  expect(await screen.findByRole('heading', { name: 'Trang làm việc của nhân viên' })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Nhân viên', level: 2 })).toBeVisible();
});

test('pending session renders an explicit pending state without fake identity', async () => {
  render(<MemoryRouter><SessionProvider>
    <RoleDashboardLayout role="CUSTOMER"><h1>Không hiển thị</h1></RoleDashboardLayout>
  </SessionProvider></MemoryRouter>);
  expect(await screen.findByText('Khu vực tài khoản sẽ khả dụng sau khi đăng nhập được kết nối.')).toBeVisible();
  expect(screen.queryByText('Không hiển thị')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Tài khoản/ })).not.toBeInTheDocument();
});

test('session error provides a real retry action', async () => {
  const resolve = jest.fn()
    .mockRejectedValueOnce(new Error('synthetic network error'))
    .mockResolvedValueOnce({
      status: 'authenticated',
      user: { id: 'synthetic-user-3', displayName: 'Nguyễn An', roles: ['CUSTOMER'] },
    });
  render(<MemoryRouter><SessionProvider adapter={{ resolve }}>
    <RoleDashboardLayout role="CUSTOMER"><h1>Trang tổng quan</h1></RoleDashboardLayout>
  </SessionProvider></MemoryRouter>);
  expect(await screen.findByRole('alert')).toHaveTextContent('Không thể kiểm tra phiên');
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
  expect(await screen.findByRole('heading', { name: 'Trang tổng quan' })).toBeVisible();
});

test('empty route content has an explicit state', async () => {
  renderLayout({
    result: { status: 'authenticated', user: { id: 'synthetic-user-1', displayName: 'Nguyễn An', roles: ['CUSTOMER'] } },
    children: null,
  });
  expect(await screen.findByText('Chưa có trang trong khu vực này')).toBeVisible();
});

test('mobile navigation uses a dismissible drawer with focus return', async () => {
  const previousMatchMedia = window.matchMedia;
  window.matchMedia = jest.fn().mockReturnValue({
    matches: true,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    addListener: jest.fn(),
    removeListener: jest.fn(),
  });
  try {
    const { container } = renderLayout({
      role: 'ADMIN',
      result: { status: 'authenticated', user: { id: 'synthetic-user-1', displayName: 'Nguyễn An', roles: ['ADMIN'] } },
      navigationItems: [{ key: 'pets', label: 'Thú cưng', to: '/customer/pets' }],
    });
    expect(await screen.findByRole('heading', { name: 'Trang tổng quan' })).toBeVisible();

    const toggle = screen.getByRole('button', { name: 'Mở điều hướng' });
    const brand = screen.getByRole('link', { name: 'Paw World Care — Trang chủ' });
    expect(toggle.nextElementSibling).toBe(brand);
    expect(toggle.closest('header').querySelector('.pwc-role-shell__header-actions')).not.toContainElement(toggle);
    const sidebar = container.querySelector('#pwc-role-sidebar');
    expect(sidebar).toHaveAttribute('inert');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('complementary')).toHaveAttribute('data-open', 'true');
    expect(sidebar).not.toHaveAttribute('inert');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveFocus();

    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('button', { name: 'Đóng lớp phủ điều hướng' }));
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveFocus();

    fireEvent.click(toggle);
    const media = window.matchMedia.mock.results[0].value;
    const onResize = media.addEventListener.mock.calls[0][1];
    act(() => onResize({ matches: false }));
    act(() => onResize({ matches: true }));
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(sidebar).toHaveAttribute('inert');
  } finally {
    window.matchMedia = previousMatchMedia;
  }
});

const adminNavSample = [
  { label: 'Tổng quan', to: '/admin/dashboard', standalone: true, icon: 'dashboard', end: true, keywords: ['dashboard'] },
  { label: 'Dịch vụ và giá', to: '/admin/services', group: 'Dịch vụ', groupId: 'services', groupIcon: 'services', keywords: ['spa', 'gia'] },
  { label: 'Phạm vi phục vụ', to: '/admin/service-areas', group: 'Dịch vụ', groupId: 'services', groupIcon: 'services', keywords: ['ban do'] },
  { label: 'Cấu hình hệ thống', to: '/admin/system-settings', group: 'Hệ thống', groupId: 'system', groupIcon: 'system', keywords: ['phi don thu', 'bao loi'] },
  { label: 'Nhật ký thao tác', to: '/admin/audit-log', group: 'Hệ thống', groupId: 'system', groupIcon: 'system', keywords: ['audit'] },
];

function PathSpy() {
  const loc = useLocation();
  return <p data-testid="nav-current-path">{loc.pathname}</p>;
}

test('collapsible admin navigation auto-expands active group, enforces single-open accordion, and supports Icon Rail collapse', async () => {
  window.localStorage.removeItem('pwc.admin.sidebar.collapsed');
  const { container } = renderLayout({
    role: 'ADMIN',
    initialEntries: ['/admin/system-settings'],
    result: { status: 'authenticated', user: { id: 'admin-1', displayName: 'Nguyễn Thành', roles: ['ADMIN'] } },
    navigationItems: adminNavSample,
    collapsibleNavigation: true,
    searchableNavigation: true,
    children: <h1>Cấu hình hệ thống</h1>,
  });

  await screen.findByRole('heading', { name: 'Cấu hình hệ thống' });
  const servicesBtn = screen.getByRole('button', { name: 'Dịch vụ' });
  const systemBtn = screen.getByRole('button', { name: 'Hệ thống' });

  expect(systemBtn).toHaveAttribute('aria-expanded', 'true');
  expect(servicesBtn).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByRole('link', { name: 'Cấu hình hệ thống' })).toHaveClass('is-active');

  fireEvent.click(servicesBtn);
  expect(servicesBtn).toHaveAttribute('aria-expanded', 'true');
  expect(systemBtn).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByRole('link', { name: 'Dịch vụ và giá' })).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: /Thu gọn menu/ }));
  expect(container.querySelector('.pwc-workspace-shell')).toHaveAttribute('data-sidebar-collapsed', 'true');
  expect(screen.getByRole('button', { name: 'Tìm tính năng quản lý' })).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: 'Tìm tính năng quản lý' }));
  expect(container.querySelector('.pwc-workspace-shell')).not.toHaveAttribute('data-sidebar-collapsed', 'true');
  expect(screen.getByRole('searchbox', { name: 'Tìm tính năng quản lý' })).toHaveFocus();
  window.localStorage.removeItem('pwc.admin.sidebar.collapsed');
});

test('navigation search filters features without diacritics, navigates on Enter, and resets cleanly', async () => {
  window.localStorage.removeItem('pwc.admin.sidebar.collapsed');
  render(
    <MemoryRouter initialEntries={['/admin/dashboard']}>
      <SessionProvider adapter={sessionAdapter({ status: 'authenticated', user: { id: 'admin-1', displayName: 'Nguyễn Thành', roles: ['ADMIN'] } })}>
        <Routes>
          <Route
            path="*"
            element={
              <RoleDashboardLayout
                role="ADMIN"
                navigationItems={adminNavSample}
                collapsibleNavigation
                searchableNavigation
              >
                <PathSpy />
              </RoleDashboardLayout>
            }
          />
        </Routes>
      </SessionProvider>
    </MemoryRouter>
  );

  const searchInput = await screen.findByRole('searchbox', { name: 'Tìm tính năng quản lý' });
  fireEvent.change(searchInput, { target: { value: 'phi don' } });
  expect(screen.getByText('1 tính năng phù hợp')).toBeVisible();
  expect(screen.getByRole('link', { name: /Cấu hình hệ thống/ })).toHaveAttribute('href', '/admin/system-settings');

  fireEvent.keyDown(searchInput, { key: 'Enter' });
  expect(screen.getByTestId('nav-current-path')).toHaveTextContent('/admin/system-settings');
  expect(searchInput).toHaveValue('');

  fireEvent.change(searchInput, { target: { value: 'khong co gi' } });
  expect(screen.getByText('Không tìm thấy tính năng phù hợp.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Xóa tìm kiếm' }));
  expect(searchInput).toHaveValue('');
});
