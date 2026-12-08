import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { MobileCareHome } from '../../src/pages/customer/MobileCareHome.jsx';
import { PublicFooter } from '../../src/components/public/PublicFooter.jsx';
import { PhoneHomePage } from '../../src/pages/public/PhoneHomePage.jsx';

beforeEach(() => {
  window.matchMedia = jest.fn().mockReturnValue({ matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn() });
});

const service = (id, code, name) => ({ id, code, name, species: ['DOG'], description: 'Dịch vụ chăm sóc thú cưng.', details: { category: 'Chăm sóc', locations: ['HOME'], durationMinutes: 30 } });
const walking = { ...service('walking', 'dog-walking', 'Dắt chó đi dạo'), price: { amountVnd: 80000, unitLabel: '30 phút', currency: 'VND' } };
const homeCare = service('care', 'home-care', 'Chăm sóc tại gia');
const catalog = { data: { available: true, services: [
  service('nails', 'nail-trimming', 'Cắt móng'), walking, homeCare,
  service('vet', 'vet-escort', 'Đưa thú cưng đến lịch hẹn thú y')
] } };

function showGuest(loadCatalog) {
  const productApi = { listProducts: async () => ({ data: [] }) };
  function SignInDestination() {
    return <p>{useLocation().state?.from}</p>;
  }
  return render(<MemoryRouter><Routes>
    <Route index element={<><PhoneHomePage loadCatalog={loadCatalog} productApi={productApi} /><PublicFooter /></>} />
    <Route path="/sign-in" element={<SignInDestination />} />
  </Routes></MemoryRouter>);
}

test('guest home includes the seven UC-06 sections and published service actions', async () => {
  showGuest(async () => catalog);
  expect(screen.getByRole('heading', { name: /Chăm pet/ })).toBeVisible();
  const benefits = screen.getByRole('region', { name: 'Chăm bé chu đáo, mua sắm thuận tiện' });
  expect(within(benefits).getAllByRole('article')).toHaveLength(4);
  const steps = screen.getByRole('region', { name: 'Đặt lịch chăm sóc bé thật dễ dàng' });
  expect(within(steps).getAllByRole('listitem')).toHaveLength(3);
  const browse = screen.getByRole('region', { name: 'Dịch vụ có sẵn' });
  const card = (await within(browse).findByRole('link', { name: walking.name })).closest('article');
  expect(card).toHaveTextContent(/Chó.*Dịch vụ chăm sóc thú cưng.*Tại nhà.*30 phút.*80[.\s]000/);
  expect(within(card).getByRole('link', { name: 'Đặt ngay' })).toHaveAttribute('href', '/booking/walking');
  expect(within(browse).getByRole('link', { name: 'Xem tất cả dịch vụ' })).toHaveAttribute('href', '/services');
  expect(within(browse).getByRole('link', { name: 'Xem tất cả dịch vụ' })).toHaveClass('pwc-action-link');
  expect(within(card).getByRole('link', { name: walking.name })).not.toHaveClass('pwc-action-link');
  fireEvent.click(within(browse).getByRole('button', { name: 'Sản phẩm' }));
  expect(screen.getByRole('link', { name: 'Xem tất cả sản phẩm' })).toHaveAttribute('href', '/products');
  expect(screen.getByRole('link', { name: 'Xem tất cả sản phẩm' })).toHaveClass('pwc-action-link');
  expect(await screen.findByRole('link', { name: 'Khám phá cửa hàng' })).toHaveClass('pwc-action-link');
  expect(screen.getByRole('link', { name: 'Khám phá sản phẩm' })).toHaveAttribute('href', '/products');
  expect(screen.getByRole('link', { name: 'Tìm hiểu về chúng tôi' })).toHaveAttribute('href', '/about');
  const stories = screen.getByRole('region', { name: 'Chia sẻ từ cộng đồng PawWorld' });
  expect(within(stories).getAllByRole('article')).toHaveLength(3);
  expect(within(stories).getByText('Câu chuyện minh họa từ PawWorld.')).toBeVisible();
  const footer = screen.getByRole('contentinfo');
  for (const [name, path] of [['Liên hệ', '/contact'], ['Điều khoản sử dụng', '/policies/terms'],
    ['Vùng phục vụ', '/service-areas'], ['Chính sách dịch vụ', '/service-policies'], ['Chính sách mua hàng', '/policies/purchase'], ['Tất cả chính sách', '/policies'], ['Chính sách bảo mật', '/policies/privacy'], ['Trở thành Pet Sitter', '/sitter/apply']]) {
    expect(within(footer).getByRole('link', { name })).toHaveAttribute('href', path);
    expect(within(footer).getByRole('link', { name })).not.toHaveClass('pwc-action-link');
  }
  fireEvent.click(screen.getByRole('link', { name: 'Đặt dịch vụ ngay' }));
  expect(screen.getByText('/services')).toBeVisible();
});

test('guest loading, network retry and empty catalog have separate states', async () => {
  const loadCatalog = jest.fn().mockRejectedValueOnce(Object.assign(new Error('Offline'), { code: 'NETWORK_ERROR' }))
    .mockResolvedValueOnce({ data: { available: false, services: [] } });
  showGuest(loadCatalog);
  expect(screen.getByRole('status')).toHaveTextContent('Đang tải');
  expect(await screen.findByRole('alert')).toHaveTextContent('Không thể kết nối máy chủ');
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
  expect(await screen.findByText('Danh mục đang được cập nhật')).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('customer shows tracking before catalog when a visit is in progress', async () => {
  const row = { id: 'visit', bookingId: 'booking', serviceName: 'Buổi đang diễn ra', state: 'IN_PROGRESS', startsAt: '2026-11-20T10:00:00Z' };
  const api = { read: jest.fn().mockResolvedValue({ data: { items: [row], metrics: [{ key: 'awaitingPaymentBookings', value: 2 }] } }) };
  render(<MemoryRouter><MobileCareHome api={api} loadCatalog={async () => catalog} /></MemoryRouter>);
  const track = await screen.findByRole('link', { name: 'Theo dõi buổi chăm sóc' });
  expect(track).toHaveAttribute('href', '/account/bookings/booking/visits/visit');
  const paymentLink = screen.getByRole('link', { name: '2 đơn đang chờ thanh toán' });
  expect(paymentLink).toHaveClass('pwc-action-link');
  expect(paymentLink).toHaveAttribute('href', '/account/bookings?group=payment');
  const service = await screen.findByRole('link', { name: /Dắt chó đi dạo/ });
  expect(track.compareDocumentPosition(service) & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
