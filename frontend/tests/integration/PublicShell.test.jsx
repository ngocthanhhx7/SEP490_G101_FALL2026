import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { PublicHeader } from '../../src/components/public/PublicHeader.jsx';
import { PublicFooter } from '../../src/components/public/PublicFooter.jsx';
import { PublicSiteLayout } from '../../src/layouts/PublicSiteLayout.jsx';
const guest = { resolve: async () => ({ status: 'guest' }) };
function Destination() { const location = useLocation(); return <p>{location.pathname + location.search}</p>; }
function show(element, adapter = guest) {
  return render(<MemoryRouter><SessionProvider adapter={adapter}><Routes>
    <Route path="/" element={element} /><Route path="/services" element={<Destination />} />
  </Routes></SessionProvider></MemoryRouter>);
}
test('guest header links the shop and offers login/register with a cart entry and without an avatar', async () => {
  show(<PublicHeader />);
  expect(screen.getByRole('link', { name: 'Đăng nhập' })).toHaveAttribute('href', '/sign-in');
  expect(screen.getByRole('link', { name: 'Đăng ký' })).toHaveAttribute('href', '/register');
  expect(screen.getByRole('link', { name: 'Dịch vụ', exact: true })).toHaveAttribute('href', '/services');
  expect(screen.getByRole('link', { name: 'Sản phẩm', exact: true })).toHaveAttribute('href', '/products');
  expect(screen.getByRole('link', { name: /Giỏ hàng/ })).toHaveAttribute('href', '/customer/cart');
  expect(screen.queryByRole('link', { name: 'Câu truyện' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Về chúng tôi' })).toHaveAttribute('href', '/about');
  expect(screen.queryByRole('button', { name: 'Tài khoản' })).not.toBeInTheDocument();
  const menu = screen.getByRole('button', { name: 'Mở menu' });
  expect(menu.nextElementSibling).toBe(screen.getByRole('link', { name: 'PawWorldCare — Trang chủ' }));
  fireEvent.click(menu);
  expect(screen.getByRole('button', { name: 'Đóng menu' })).toHaveAttribute('aria-expanded', 'true');
});
test('search submits the visitor query to the service catalog URL', () => {
  show(<PublicHeader />);
  fireEvent.click(screen.getByRole('button', { name: 'Tìm kiếm dịch vụ' }));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'dắt chó' } });
  fireEvent.submit(screen.getByRole('search'));
  expect(screen.getByText('/services?q=' + encodeURIComponent('dắt chó'))).toBeVisible();
});
test('signed-in header reuses the hover/pinned account menu and hides guest actions', async () => {
  const logout = jest.fn(async () => {});
  show(<PublicHeader />, { resolve: async () => ({ status: 'authenticated', user: { displayName: 'Synthetic Customer', roles: ['CUSTOMER'] } }), logout });
  const trigger = await screen.findByRole('button', { name: 'Tài khoản của Synthetic Customer' });
  expect(screen.queryByRole('link', { name: 'Đăng nhập', exact: true })).not.toBeInTheDocument();
  fireEvent.pointerEnter(trigger.closest('.pwc-avatar-menu'), { pointerType: 'mouse' });
  expect(trigger).toHaveAttribute('aria-expanded', 'true');
  for (const [name, href] of [['Hồ sơ cá nhân', '/account/profile'], ['Quản lý địa chỉ', '/account/addresses'], ['Quản lý hồ sơ các thú cưng', '/account/pets'], ['Đơn chăm sóc', '/account/bookings'], ['Đơn mua sản phẩm', '/customer/product-orders'], ['Thông báo', '/account/notifications']]) {
    expect(screen.getByRole('link', { name, exact: true })).toHaveAttribute('href', href);
  }
  expect(trigger.querySelector('svg')).toBeInTheDocument();
  fireEvent.click(trigger); fireEvent.pointerLeave(trigger.closest('.pwc-avatar-menu'), { pointerType: 'mouse' });
  expect(trigger).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Đăng xuất' }));
  expect(logout).toHaveBeenCalledTimes(1);
  expect(await screen.findByRole('link', { name: 'Đăng nhập', exact: true })).toBeVisible();
});
test('footer shows one Vietnamese link to each policy page', () => {
  show(<PublicFooter />);
  expect(screen.getAllByRole('link').filter(link => link.getAttribute('href') === '/policies/privacy'))
    .toEqual([screen.getByRole('link', { name: 'Chính sách bảo mật' })]);
  expect(screen.getAllByRole('link').filter(link => link.getAttribute('href') === '/policies/terms'))
    .toEqual([screen.getByRole('link', { name: 'Điều khoản sử dụng' })]);
  expect(screen.getByRole('link', { name: 'Vùng phục vụ' })).toHaveAttribute('href', '/service-areas');
  expect(screen.getByRole('link', { name: 'Chính sách dịch vụ' })).toHaveAttribute('href', '/service-policies');
  expect(screen.getByRole('link', { name: 'Chính sách mua hàng' })).toHaveAttribute('href', '/policies/purchase');
  expect(screen.getByRole('link', { name: 'Tất cả chính sách' })).toHaveAttribute('href', '/policies');
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
});

test('footer policy navigation scrolls to the top across public layouts and on a repeated click', async () => {
  const scroll = jest.spyOn(window, 'scrollTo').mockImplementation(() => {});
  try {
    render(<MemoryRouter><SessionProvider adapter={guest}><Routes>
      <Route element={<PublicSiteLayout />}>
        <Route index element={<Destination />} />
        <Route path="/service-areas" element={<Destination />} />
        <Route path="/service-policies" element={<Destination />} />
      </Route>
      <Route element={<PublicSiteLayout policyReading />}>
        <Route path="/policies" element={<Destination />} />
        <Route path="/policies/:slug" element={<Destination />} />
      </Route>
    </Routes></SessionProvider></MemoryRouter>);
    for (const [name, path] of [['Vùng phục vụ', '/service-areas'], ['Vùng phục vụ', '/service-areas'], ['Chính sách dịch vụ', '/service-policies'], ['Chính sách mua hàng', '/policies/purchase'], ['Chính sách mua hàng', '/policies/purchase'], ['Điều khoản sử dụng', '/policies/terms'], ['Chính sách bảo mật', '/policies/privacy'], ['Vùng phục vụ', '/service-areas'], ['Tất cả chính sách', '/policies']]) {
      scroll.mockClear();
      fireEvent.click(screen.getByRole('link', { name, exact: true }));
      expect(await screen.findByText(path)).toBeVisible();
      expect(scroll).toHaveBeenCalledWith(0, 0);
      expect(screen.getByRole('main')).toHaveFocus();
    }
  } finally { scroll.mockRestore(); }
});
