import { bookingActions } from '../../src/utils/shop-grooming.js';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { ServiceBookingPage } from '../../src/pages/public/ServiceBookingPage.jsx';
import { ServiceDetailsPage } from '../../src/pages/public/ServiceDetailsPage.jsx';
import { ServiceListPage } from '../../src/pages/public/ServiceListPage.jsx';

jest.mock('../../src/styles/public-pages.css', () => ({}), { virtual: true });

const { HTMLDialogElement } = window;

beforeEach(() => {
  if (HTMLDialogElement?.prototype) {
    HTMLDialogElement.prototype.showModal = jest.fn(function () {
      this.setAttribute('open', '');
    });
    HTMLDialogElement.prototype.close = jest.fn(function () {
      this.removeAttribute('open');
    });
  }
});

const guest = { resolve: async () => ({ status: 'guest' }) };
// A guest session makes no booking requests; the pages only need a fetch to exist when they build their clients.
globalThis.fetch = jest.fn(async () => { throw new Error('no network in this test'); });
const base = { species: ['DOG', 'CAT'], price: { amountVnd: 100000, currency: 'VND', unitLabel: 'mỗi lượt' }, policy: { version: 1, title: 'Chính sách', body: 'Nội dung', effectiveAt: '2026-10-01T00:00:00.000Z' } };
const services = [
  { ...base, id: 'bath-1', name: 'Tắm và vệ sinh thú cưng', description: 'Tắm tại cửa hàng.', scope: 'Tại cửa hàng.', details: { category: 'Vệ sinh', locations: ['FACILITY'], durationMinutes: 60 } },
  { ...base, id: 'nail-2', name: 'Cắt móng', description: 'Cắt móng tại cửa hàng hoặc tại nhà.', scope: 'Cả hai.', details: { category: 'Vệ sinh', locations: ['FACILITY', 'HOME'], durationMinutes: 15 } },
  { ...base, id: 'walk-3', code: 'dog-walking', name: 'Dắt chó đi dạo', description: 'Dắt chó.', scope: 'Tại nhà.', details: { category: 'Chăm sóc', locations: ['HOME'], durationMinutes: 60 } }
];
const loadCatalog = () => Promise.resolve({ data: { available: true, services } });

function Where() {
  const location = useLocation();
  return <p data-testid="where">{location.pathname + location.search}</p>;
}
function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SessionProvider adapter={guest}>
        <Routes>
          <Route path="/services" element={<ServiceListPage loadCatalog={loadCatalog} />} />
          <Route path="/services/:serviceId" element={<ServiceDetailsPage loadCatalog={loadCatalog} />} />
          <Route path="/booking/:serviceId" element={<ServiceBookingPage loadCatalog={loadCatalog} />} />
          <Route path="/grooming-booking" element={<main><h1>Trang đặt lịch cửa hàng</h1></main>} />
        </Routes>
        <Where />
      </SessionProvider>
    </MemoryRouter>
  );
}

describe('Service Details', () => {
  test('a disabled shop feature shows availability honestly and does not send customers to an unavailable endpoint', async () => {
    const loadDisabled = () => Promise.resolve({ data: { available: true, services: services.map(service => ({ ...service, groomingBookingEnabled: false })) } });
    render(<MemoryRouter initialEntries={['/services/bath-1']}><Routes>
      <Route path="/services/:serviceId" element={<ServiceDetailsPage loadCatalog={loadDisabled} />} />
    </Routes></MemoryRouter>);
    await screen.findByRole('heading', { name: 'Tắm và vệ sinh thú cưng' });
    expect(screen.getByText('Đặt lịch chăm sóc tại cửa hàng chưa mở.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Đặt lịch tại cửa hàng' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Chọn dịch vụ này' })).not.toBeInTheDocument();
  });
  test('a shop-only service (Tắm) has the shop button alone', async () => {
    renderAt('/services/bath-1');
    expect(await screen.findByRole('heading', { name: 'Tắm và vệ sinh thú cưng' })).toBeVisible();
    for (const action of screen.getAllByRole('link', { name: 'Đặt lịch tại cửa hàng' })) {
      expect(action).toHaveAttribute('href', '/grooming-booking?serviceId=bath-1');
    }
    expect(screen.queryByRole('link', { name: 'Đặt tại nhà' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Đặt dịch vụ', exact: true })).not.toBeInTheDocument();
  });

  test('nail trimming exposes both published locations', async () => {
    renderAt('/services/nail-2');
    await screen.findByRole('heading', { name: 'Cắt móng' });
    const shop = screen.getAllByRole('link', { name: 'Đặt lịch tại cửa hàng' });
    expect(shop).toHaveLength(2);
    for (const action of screen.getAllByRole('link', { name: 'Đặt tại nhà' })) expect(action).toHaveAttribute('href', '/booking/nail-2');
    for (const action of shop) expect(action).toHaveAttribute('href', '/grooming-booking?serviceId=nail-2');
    expect(screen.queryByRole('link', { name: 'Đặt dịch vụ', exact: true })).not.toBeInTheDocument();
  });

  test('a service that is not shop grooming uses the R3 label "Đặt dịch vụ" and keeps its destination', async () => {
    renderAt('/services/walk-3');
    await screen.findByRole('heading', { name: 'Dắt chó đi dạo' });
    for (const action of screen.getAllByRole('link', { name: 'Đặt dịch vụ' })) {
      expect(action).toHaveAttribute('href', '/booking/walk-3');
    }
    expect(screen.queryByRole('link', { name: 'Đặt lịch tại cửa hàng' })).not.toBeInTheDocument();
  });
});

describe('service cards', () => {
  const card = name => screen.getByRole('heading', { name }).closest('article');

  test('each bookable card exposes the permitted destination', async () => {
    renderAt('/services');
    await screen.findByRole('heading', { name: 'Cắt móng' });

    const bath = within(card('Tắm và vệ sinh thú cưng'));
    expect(bath.getAllByRole('link', { name: 'Đặt dịch vụ' })).toHaveLength(1);
    expect(bath.getByRole('link', { name: 'Đặt dịch vụ' })).toHaveAttribute('href', '/grooming-booking?serviceId=bath-1');

    const walk = within(card('Dắt chó đi dạo'));
    expect(walk.getByRole('link', { name: 'Đặt dịch vụ' })).toHaveAttribute('href', '/booking/walk-3');

    const nail = within(card('Cắt móng'));
    fireEvent.click(nail.getByRole('button', { name: 'Đặt dịch vụ' }));
    const methods = within(screen.getByRole('dialog', { name: 'Chọn hình thức đặt lịch' }));
    expect(methods.getByRole('link', { name: /^Tại cửa hàng/ })).toHaveAttribute('href', '/grooming-booking?serviceId=nail-2');
    expect(methods.getByRole('link', { name: /^Tại nhà/ })).toHaveAttribute('href', '/booking/nail-2');
  });

  test('disabled shop booking hides shop action and falls back cleanly on single-shop vs dual services', async () => {
    const unavailableService = {
      ...base,
      id: 'vet-escort-4',
      name: 'Đưa thú cưng đến lịch hẹn thú y',
      description: 'Đồng hành đưa bé đến phòng khám.',
      scope: 'Chưa mở đặt lịch trực tuyến.',
      details: { category: 'Vận chuyển', locations: [] }
    };
    const loadMixed = () => Promise.resolve({
      data: {
        available: true,
        services: [
          ...services.map(service => ({ ...service, groomingBookingEnabled: false })),
          unavailableService
        ]
      }
    });
    render(
      <MemoryRouter initialEntries={['/services']}>
        <SessionProvider adapter={guest}>
          <Routes>
            <Route path="/services" element={<ServiceListPage loadCatalog={loadMixed} />} />
            <Route path="/services/:serviceId" element={<ServiceDetailsPage loadCatalog={loadMixed} />} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>
    );
    await screen.findByRole('heading', { name: 'Cắt móng' });

    const bath = within(card('Tắm và vệ sinh thú cưng'));
    expect(bath.getByText('Đặt lịch tại cửa hàng chưa mở')).toBeVisible();
    expect(bath.getByRole('link', { name: 'Xem chi tiết' })).toHaveAttribute('href', '/services/bath-1');
    expect(bath.queryByRole('link', { name: 'Đặt dịch vụ' })).not.toBeInTheDocument();

    const nail = within(card('Cắt móng'));
    expect(nail.getByRole('link', { name: 'Đặt dịch vụ' })).toHaveAttribute('href', '/booking/nail-2');

    const escort = within(card('Đưa thú cưng đến lịch hẹn thú y'));
    expect(escort.getByText('Chưa mở đặt lịch trực tuyến')).toBeVisible();
    expect(escort.getByRole('link', { name: 'Xem chi tiết' })).toHaveAttribute('href', '/services/vet-escort-4');
  });
});

describe('the old booking page', () => {
  test('a shop-only service sent to /booking/:id continues to the shop booking page with the service', async () => {
    renderAt('/booking/bath-1');
    expect(await screen.findByRole('heading', { name: 'Trang đặt lịch cửa hàng' })).toBeVisible();
    expect(screen.getByTestId('where')).toHaveTextContent('/grooming-booking?serviceId=bath-1');
  });

  test('a booking confirmation of that service (?booking=) is not redirected away', async () => {
    renderAt('/booking/bath-1?booking=b1');
    expect(await screen.findByRole('heading', { name: 'Tắm và vệ sinh thú cưng' })).toBeVisible();
    expect(screen.getByTestId('where')).toHaveTextContent('/booking/bath-1?booking=b1');
  });

  test('configured HOME keeps the nail trimming booking URL', async () => {
    renderAt('/booking/nail-2');
    expect(await screen.findByRole('heading', { name: 'Cắt móng' })).toBeVisible();
    expect(screen.getByTestId('where')).toHaveTextContent('/booking/nail-2');
    expect(screen.queryByRole('navigation', { name: 'Dịch vụ đặt lịch online' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Dắt chó đi dạo' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Chi tiết dịch vụ/ })).toHaveAttribute('href', '/services/nail-2');
  });
});

test('a service with both places offers both booking paths', () => {
  const service = { id: 'nails', code: 'nail-trimming', details: { category: 'Làm đẹp', locations: ['HOME', 'FACILITY'] } };
  expect(bookingActions(service)).toEqual([
    { kind: 'SHOP', to: '/grooming-booking?serviceId=nails', label: 'Đặt lịch tại cửa hàng' },
    { kind: 'HOME', to: '/booking/nails', label: 'Đặt tại nhà' }
  ]);
});
