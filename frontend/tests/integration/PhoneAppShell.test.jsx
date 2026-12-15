import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { MobileAppShell } from '../../src/layouts/MobileAppShell.jsx';
import { mobileRoute } from '../../src/routes/mobile-route-metadata.js';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { MobileAccountHub } from '../../src/pages/account/MobileAccountHub.jsx';

function show({ enabled = true, role, path = '/', search = '', state } = {}) {
  const session = { resolve: async () => role
    ? { status: 'authenticated', user: { id: 'fixture', roles: [role], displayName: 'Tài khoản thử' } }
    : { status: 'guest' } };
  return render(<MemoryRouter initialEntries={[{ pathname: path, search, state }]}>
    <SessionProvider adapter={session}>
      <MobileAppShell route={enabled ? mobileRoute(path, role) : null} lookupRoute={mobileRoute}><main>Nội dung hiện tại</main></MobileAppShell>
    </SessionProvider>
  </MemoryRouter>);
}

test('keeps desktop routes free of compact tabs and hides tabs on the install guide', async () => {
  const web = show({ enabled: false });
  expect(screen.queryByRole('navigation', { name: 'Điều hướng ứng dụng' })).not.toBeInTheDocument();
  web.unmount();
  await act(async () => { show({ path: '/install' }); });
  expect(screen.queryByRole('navigation', { name: 'Điều hướng ứng dụng' })).not.toBeInTheDocument();
});

test('compact deep links select their matching booking or pet tab', async () => {
  const booking = show({ role: 'CUSTOMER', path: '/account/bookings/fixture/visits/visit' });
  expect(await screen.findByRole('link', { name: 'Đơn chăm sóc' })).toHaveAttribute('aria-current', 'page');
  booking.unmount();
  show({ role: 'CUSTOMER', path: '/account/pets/fixture' });
  expect(await screen.findByRole('link', { name: 'Thú cưng' })).toHaveAttribute('aria-current', 'page');
});

test('sitter tabs use the existing work routes and do not show customer booking', async () => {
  show({ role: 'PET_SITTER', path: '/sitter/invitations' });
  const tabs = within(screen.getByRole('navigation', { name: 'Điều hướng ứng dụng' }));
  expect(await tabs.findByRole('link', { name: 'Lời mời' })).toHaveAttribute('href', '/sitter/invitations');
  expect(tabs.getByRole('link', { name: 'Ca làm' })).toHaveAttribute('href', '/sitter/schedule');
  expect(tabs.queryByRole('link', { name: 'Đơn chăm sóc' })).not.toBeInTheDocument();
});

test('UC-79 mobile route uses the day-off title and returns to the account hub', async () => {
  show({ role: 'PET_SITTER', path: '/sitter/day-off' });
  expect(await screen.findByText('Ngày nghỉ của tôi')).toBeVisible();
  expect(screen.queryByText('Không tìm thấy trang')).not.toBeInTheDocument();
  expect(await screen.findByRole('link', { name: 'Tài khoản' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('link', { name: 'Quay lại' })).toHaveAttribute('href', '/account');
});

test('UC-79 is accessible from the Pet Sitter account hub only', () => {
  const previous = Object.getOwnPropertyDescriptor(window, 'matchMedia');
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({
    matches: false, addEventListener: () => {}, removeEventListener: () => {}
  }) });
  try {
    const view = render(<MemoryRouter><MobileAccountHub role="PET_SITTER" user={{ displayName: 'Demo' }} logout={() => {}} /></MemoryRouter>);
    expect(screen.getByRole('link', { name: /Xin nghỉ/ })).toHaveAttribute('href', '/sitter/day-off');
    expect(screen.queryByRole('link', { name: /Sự cố/ })).not.toBeInTheDocument();
    view.rerender(<MemoryRouter><MobileAccountHub role="CUSTOMER" user={{ displayName: 'Demo' }} logout={() => {}} /></MemoryRouter>);
    expect(screen.queryByRole('link', { name: /Xin nghỉ/ })).not.toBeInTheDocument();
    view.unmount();
  } finally {
    if (previous) Object.defineProperty(window, 'matchMedia', previous);
    else delete window.matchMedia;
  }
});

test('UC-40 mobile deep link uses the care title, booking tab and booking-detail Back', async () => {
  const id = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  show({ role: 'CUSTOMER', path: '/account/bookings/' + id + '/care-instructions' });
  expect(await screen.findByText('Hướng dẫn chăm sóc')).toBeVisible();
  expect(await screen.findByRole('link', { name: 'Đơn chăm sóc' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('link', { name: 'Quay lại' })).toHaveAttribute('href', '/account/bookings/' + id);
});

test.each([undefined, 'CUSTOMER'])('purchase policy mobile Back returns to its source product (%s)', async role => {
  const id = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  show({ role, path: '/policies/purchase', state: { purchasePolicyProductId: id } });
  expect(await screen.findByRole('link', { name: 'Quay lại' })).toHaveAttribute('href', '/products/' + id);
});

test.each([
  ['/policies/purchase', undefined],
  ['/policies/purchase', { purchasePolicyProductId: '../account' }],
  ['/policies/privacy', { purchasePolicyProductId: 'aaaaaaaaaaaaaaaaaaaaaaaa' }]
])('policy header retains default Back for %s (%j)', async (path, state) => {
  show({ role: 'CUSTOMER', path, state });
  expect(await screen.findByRole('link', { name: 'Quay lại' })).toHaveAttribute('href', '/policies');
});

test.each([undefined, { mobileBack: '/account' }, { mobileBack: '/account/bookings?group=history' }])(
  'UC-28 Back returns to the same booking details even with a different source (%j)', async state => {
    const id = 'aaaaaaaaaaaaaaaaaaaaaaaa';
    const parent = '/account/bookings/' + id;
    const path = parent + '/visits';
    const session = { resolve: async () => ({ status: 'authenticated',
      user: { id: 'fixture', roles: ['CUSTOMER'], displayName: 'Tài khoản thử' } }) };
    function BookingShell() {
      const { pathname } = useLocation();
      return <MobileAppShell route={mobileRoute(pathname, 'CUSTOMER')} lookupRoute={mobileRoute}>
        <main>{pathname}</main>
      </MobileAppShell>;
    }
    render(<MemoryRouter initialEntries={[{ pathname: path, state }]}>
      <SessionProvider adapter={session}><BookingShell /></SessionProvider>
    </MemoryRouter>);
    expect(await screen.findByText('Lịch các buổi')).toBeVisible();
    expect(await screen.findByRole('link', { name: 'Đơn chăm sóc' })).toHaveAttribute('aria-current', 'page');
    const back = screen.getByRole('link', { name: 'Quay lại' });
    expect(back).toHaveAttribute('href', parent);
    fireEvent.click(back);
    expect(await screen.findByText('Chi tiết đơn')).toBeVisible();
    expect(screen.getByRole('main')).toHaveTextContent(parent);
    expect(screen.getByRole('main')).not.toHaveTextContent('/visits');
    expect(screen.getByRole('link', { name: 'Đơn chăm sóc' })).toHaveAttribute('aria-current', 'page');
  }
);

test('UC-63 mobile Back preserves order filters without payment parameters', () => {
  const filters = 'search=DH-91&date=2026-12-02&orderStatus=READY&page=2';
  show({ role: 'CUSTOMER', path: '/customer/product-orders', search: '?order=aaaaaaaaaaaaaaaaaaaaaaaa&status=PAID&' + filters });
  expect(screen.getByRole('link', { name: 'Quay lại' })).toHaveAttribute('href', '/customer/product-orders?' + filters);
});

test('a product deep link and a notification resolve Back separately from the selected tab', async () => {
  const order = show({ role: 'CUSTOMER', path: '/customer/product-orders', search: '?page=3&order=aaaaaaaaaaaaaaaaaaaaaaaa' });
  expect(screen.getByRole('link', { name: 'Quay lại' })).toHaveAttribute('href', '/customer/product-orders?page=3');
  order.unmount();
  show({ role: 'CUSTOMER', path: '/account/notifications', state: { mobileTab: 'services', mobileBack: '/account/bookings?group=history' } });
  expect(await screen.findByRole('link', { name: 'Dịch vụ' })).toHaveAttribute('aria-current', 'page');
  await waitFor(() => expect(screen.getByRole('link', { name: 'Quay lại' })).toHaveAttribute('href', '/account/bookings?group=history'));
});

test('changing compact layout preserves the open form', async () => {
  const session = { resolve: async () => ({ status: 'guest' }) };
  const shell = route => <MemoryRouter><SessionProvider adapter={session}>
    <MobileAppShell route={route}><main><input aria-label="Tên đang nhập" defaultValue="" /></main></MobileAppShell>
  </SessionProvider></MemoryRouter>;
  const view = render(shell(mobileRoute('/register', 'GUEST')));
  await act(async () => {});
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Nội dung đang nhập' } });
  view.rerender(shell(null));
  expect(screen.getByRole('textbox')).toHaveValue('Nội dung đang nhập');
});

test('Back from an application status deep link does not send a guest into the account guard', async () => {
  await act(async () => { show({ path: '/sitter/application-status' }); });
  expect(screen.getByRole('link', { name: 'Quay lại' })).toHaveAttribute('href', '/');
});

test('a product list never uses itself as the Back destination', async () => {
  await act(async () => {
    show({ role: 'CUSTOMER', path: '/customer/product-orders/', search: '?page=3',
      state: { mobileBack: '/customer/product-orders?page=3' } });
  });
  expect(screen.getByRole('link', { name: 'Quay lại' })).toHaveAttribute('href', '/account');
});

test('booking picker Back opens the service catalog, matching desktop', async () => {
  show({ role: 'CUSTOMER', path: '/booking' });
  expect(await screen.findByRole('link', { name: 'Quay lại' })).toHaveAttribute('href', '/services');
});

test('booking Back opens the selected service, with the catalog as fallback for an invalid ID', async () => {
  const id = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const booking = show({ role: 'CUSTOMER', path: '/booking/' + id });
  await waitFor(() => expect(screen.getByRole('link', { name: 'Quay lại' })).toHaveAttribute('href', '/services/' + id));
  booking.unmount();
  await act(async () => { show({ role: 'CUSTOMER', path: '/booking/invalid' }); });
  expect(screen.getByRole('link', { name: 'Quay lại' })).toHaveAttribute('href', '/services');
});

test.each([
  ['CUSTOMER', '/account/reviews', 'Đánh giá của tôi'],
  ['CUSTOMER', '/account/complaints/abc', 'Theo dõi khiếu nại'],
  ['PET_SITTER', '/sitter/reviews', 'Đánh giá & hiệu suất'],
])('%s sees the title and account fallback on %s', async (role, path, title) => {
  show({ role, path });
  expect(await screen.findByText(title)).toBeVisible();
  expect(screen.getByRole('link', { name: 'Quay lại' })).toHaveAttribute('href', '/account');
});

test('complaint returns to the purchase with its filters', async () => {
  const mobileBack = '/customer/product-orders?order=123456789012345678901234&page=2';
  show({ role: 'CUSTOMER', path: '/account/complaints/abc', state: { mobileBack } });
  await waitFor(() => expect(screen.getByRole('link', { name: 'Quay lại' })).toHaveAttribute('href', mobileBack));
});
