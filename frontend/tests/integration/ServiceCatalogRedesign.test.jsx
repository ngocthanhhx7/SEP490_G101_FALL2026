import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { NotificationProvider } from '../../src/contexts/NotificationContext.jsx';
import { MobileAppShell } from '../../src/layouts/MobileAppShell.jsx';
import { PublicSiteLayout } from '../../src/layouts/PublicSiteLayout.jsx';
import { ServiceDetailsPage } from '../../src/pages/public/ServiceDetailsPage.jsx';
import { ServiceListPage } from '../../src/pages/public/ServiceListPage.jsx';

jest.mock('../../src/styles/public-pages.css', () => ({}), { virtual: true });

const guestSession = { resolve: async () => ({ status: 'guest' }) };
const originalMatchMedia = window.matchMedia;
const originalScrollTo = window.scrollTo;
const { HTMLDialogElement } = window;

function mockPhoneViewport(isCompact) {
  window.matchMedia = jest.fn().mockImplementation((query) => ({
    matches: isCompact && /\(max-width:\s*768px\)/i.test(query),
    media: query,
    onchange: null,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    addListener: jest.fn(),
    removeListener: jest.fn(),
    dispatchEvent: jest.fn()
  }));
}

function buildServices() {
  const basePolicy = {
    version: 1,
    title: 'Chính sách dịch vụ',
    body: 'Nội dung tham chiếu.',
    effectiveAt: '2026-10-01T00:00:00.000Z'
  };
  return [
    {
      id: 'svc-nail-01',
      code: 'nail-trimming',
      name: 'Cắt móng',
      description: 'Cắt móng nhẹ nhàng và kiểm tra bàn chân cho thú cưng.',
      scope: 'Cả cửa hàng và tại nhà.',
      species: ['DOG', 'CAT'],
      details: { category: 'Làm đẹp', locations: ['FACILITY', 'HOME'], durationMinutes: 15 },
      price: { amountVnd: 55000, currency: 'VND', unitLabel: 'lần' },
      groomingBookingEnabled: true,
      policy: basePolicy
    },
    {
      id: 'svc-bath-02',
      code: 'bath-grooming',
      name: 'Cắt tỉa lông',
      description: 'Tạo kiểu theo giống và chải mượt lông an toàn.',
      scope: 'Tại cơ sở PawWorld.',
      species: ['DOG', 'CAT'],
      details: { category: 'Làm đẹp', locations: ['FACILITY'], durationMinutes: 90 },
      price: { amountVnd: 200000, currency: 'VND', unitLabel: 'lần' },
      groomingBookingEnabled: true,
      policy: basePolicy
    },
    {
      id: 'svc-walk-03',
      code: 'dog-walking',
      name: 'Dắt chó đi dạo',
      description: 'Đi dạo và giải phóng năng lượng hằng ngày.',
      scope: 'Ngoài trời quanh khu vực.',
      species: ['DOG'],
      details: { category: 'Chăm sóc', locations: ['OUTDOOR'], durationMinutes: 30 },
      price: { amountVnd: 80000, currency: 'VND', unitLabel: '30 phút' },
      groomingBookingEnabled: true,
      policy: basePolicy
    },
    {
      id: 'svc-boarding-04',
      code: 'pet-boarding',
      name: 'Nhà nghỉ thú cưng',
      description: 'Lưu trú tách khu yên tĩnh và theo dõi sinh hoạt.',
      scope: 'Tại cơ sở PawWorld.',
      species: ['DOG', 'CAT'],
      details: { category: 'Lưu trú', locations: ['FACILITY'] },
      price: { amountVnd: 250000, currency: 'VND', unitLabel: 'ngày' },
      groomingBookingEnabled: true,
      policy: basePolicy
    },
    {
      id: 'svc-transport-05',
      code: 'pet-transport',
      name: 'Đưa đón thú cưng',
      description: 'Vận chuyển an toàn giữa nhà và điểm hẹn.',
      scope: 'Theo quãng đường.',
      species: ['DOG', 'CAT'],
      details: { category: 'Vận chuyển', locations: ['HOME'] },
      price: { amountVnd: 10000, currency: 'VND', unitLabel: 'km' },
      groomingBookingEnabled: true,
      policy: basePolicy
    },
    {
      id: 'svc-vet-06',
      code: 'vet-escort',
      name: 'Đưa thú cưng đến lịch hẹn thú y và theo dõi chỉ dẫn bác sĩ dài kỳ',
      description: 'Đồng hành đưa bé tới phòng khám thú y.',
      scope: 'Chưa mở đặt trực tuyến.',
      species: ['DOG', 'CAT'],
      details: {},
      price: null,
      groomingBookingEnabled: true,
      policy: basePolicy
    },
    {
      id: 'svc-train-07',
      code: 'basic-training',
      name: 'Huấn luyện hành vi cơ bản',
      description: 'Làm quen hiệu lệnh nền tảng theo nhịp độ của bé.',
      scope: 'Tại cơ sở hoặc tại gia.',
      species: ['DOG'],
      details: { category: 'Huấn luyện', locations: ['FACILITY', 'HOME'], durationMinutes: 60 },
      price: { amountVnd: 300000, currency: 'VND', unitLabel: 'tiếng' },
      groomingBookingEnabled: true,
      policy: basePolicy
    }
  ];
}

function Where() {
  const location = useLocation();
  return <p data-testid="where">{location.pathname + location.search}</p>;
}

function renderDesktop(initialPath, loadCatalog) {
  mockPhoneViewport(false);
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <SessionProvider adapter={guestSession}>
        <Routes>
          <Route element={<PublicSiteLayout />}>
            <Route path="/services" element={<ServiceListPage loadCatalog={loadCatalog} />} />
            <Route path="/services/:serviceId" element={<ServiceDetailsPage loadCatalog={loadCatalog} />} />
          </Route>
        </Routes>
      </SessionProvider>
    </MemoryRouter>
  );
}

function renderMobile(initialPath, loadCatalog) {
  mockPhoneViewport(true);
  const serviceRoute = { id: 'M31', title: 'Dịch vụ', kind: 'root', tab: 'services', roles: [] };
  const detailRoute = { id: 'M35', title: 'Chi tiết dịch vụ', kind: 'child', tab: 'services', roles: [] };
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <SessionProvider adapter={guestSession}>
        <NotificationProvider>
          <Routes>
            <Route
              path="/services"
              element={
                <MobileAppShell route={serviceRoute}>
                  <ServiceListPage loadCatalog={loadCatalog} />
                </MobileAppShell>
              }
            />
            <Route
              path="/services/:serviceId"
              element={
                <MobileAppShell route={detailRoute}>
                  <ServiceDetailsPage loadCatalog={loadCatalog} />
                </MobileAppShell>
              }
            />
            <Route path="/grooming-booking" element={<h1>Grooming Booking</h1>} />
            <Route path="/booking/:serviceId" element={<h1>Home Booking</h1>} />
          </Routes>
          <Where />
        </NotificationProvider>
      </SessionProvider>
    </MemoryRouter>
  );
}

beforeEach(() => {
  window.sessionStorage?.clear?.();
  window.scrollTo = jest.fn();
  if (HTMLDialogElement?.prototype) {
    HTMLDialogElement.prototype.showModal = jest.fn(function () {
      this.setAttribute('open', '');
    });
    HTMLDialogElement.prototype.close = jest.fn(function () {
      this.removeAttribute('open');
    });
  }
});

afterEach(() => {
  window.matchMedia = originalMatchMedia;
  window.scrollTo = originalScrollTo;
});

test.each([['desktop', renderDesktop], ['mobile', renderMobile]])(
  '%s cards display catalog descriptions, reference prices and only permitted actions',
  async (_layout, renderCatalog) => {
    const services = buildServices();
    delete services[1].description;
    renderCatalog('/services', async () => ({ data: { available: true, services } }));
    await screen.findByRole('heading', { name: 'Cắt móng' });

    const card = name => screen.getByRole('heading', { name }).closest('article');
    const nail = within(card('Cắt móng'));
    expect(nail.getByText(services[0].description)).toBeVisible();
    expect(nail.getByText('Giá tham khảo')).toBeVisible();
    expect(nail.getByText('55.000 ₫')).toBeVisible();
    expect(nail.getByText('/ lần')).toBeVisible();
    expect(nail.getByRole('link', { name: 'Xem chi tiết' })).toHaveAttribute('href', '/services/svc-nail-01');
    expect(nail.getByRole('button', { name: 'Đặt dịch vụ' })).toHaveAttribute('aria-haspopup', 'dialog');

    const bathCard = card('Cắt tỉa lông');
    expect(bathCard.querySelector('.pwc-svc-card__desc')).toBeNull();
    expect(within(bathCard).getByRole('link', { name: 'Đặt dịch vụ' }))
      .toHaveAttribute('href', '/grooming-booking?serviceId=svc-bath-02');
    expect(within(bathCard).getByRole('link', { name: 'Xem chi tiết' }))
      .toHaveAttribute('href', '/services/svc-bath-02');

    const walk = within(card('Dắt chó đi dạo'));
    expect(walk.getByText('80.000 ₫')).toBeVisible();
    expect(walk.getByText('/ 30 phút')).toBeVisible();
    expect(walk.getByRole('link', { name: 'Đặt dịch vụ' })).toHaveAttribute('href', '/booking/svc-walk-03');

    const closed = within(card(/Đưa thú cưng đến lịch hẹn thú y/));
    expect(closed.getByText('Giá tham khảo')).toBeVisible();
    expect(closed.getByText('Chưa công bố giá')).toBeVisible();
    expect(closed.getAllByRole('link', { name: 'Xem chi tiết' })).toHaveLength(1);
    expect(closed.queryByRole('link', { name: 'Đặt dịch vụ' })).not.toBeInTheDocument();
    expect(closed.queryByRole('button', { name: 'Đặt dịch vụ' })).not.toBeInTheDocument();
  }
);

describe('Service catalog desktop redesign states', () => {
  test('omits breadcrumb on list page, renders category chips from data, missing duration, unpublished price and image fallback', async () => {
    const services = buildServices();
    renderDesktop('/services', () => Promise.resolve({ data: { available: true, services } }));

    expect(await screen.findByRole('heading', { name: 'Cắt móng' })).toBeVisible();
    expect(screen.queryByRole('navigation', { name: 'Đường dẫn' })).not.toBeInTheDocument();
    expect(screen.getByText('7 dịch vụ')).toBeVisible();

    const chipsNav = screen.getByRole('group', { name: 'Nhóm dịch vụ' });
    expect(within(chipsNav).getByRole('button', { name: 'Tất cả' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(chipsNav).getByRole('button', { name: 'Làm đẹp' })).toBeVisible();
    expect(within(chipsNav).getByRole('button', { name: 'Lưu trú' })).toBeVisible();

    const boardingCard = screen.getByRole('heading', { name: 'Nhà nghỉ thú cưng' }).closest('article');
    expect(within(boardingCard).getByText('Chó, Mèo')).toBeVisible();
    expect(within(boardingCard).getByText('Tại cửa hàng')).toBeVisible();
    expect(within(boardingCard).queryByText(/phút/)).not.toBeInTheDocument();
    expect(within(boardingCard).getByText('250.000 ₫')).toBeVisible();
    expect(within(boardingCard).getByText('/ ngày')).toBeVisible();

    const longCard = screen
      .getByRole('heading', { name: 'Đưa thú cưng đến lịch hẹn thú y và theo dõi chỉ dẫn bác sĩ dài kỳ' })
      .closest('article');
    expect(within(longCard).getByText('Chưa công bố giá')).toBeVisible();
    expect(within(longCard).getByText('Chưa mở đặt lịch trực tuyến')).toBeVisible();
    expect(within(longCard).getByRole('link', { name: 'Xem chi tiết' })).toHaveAttribute('href', '/services/svc-vet-06');

    const nailImg = within(screen.getByRole('heading', { name: 'Cắt móng' }).closest('article')).getByRole('img');
    fireEvent.error(nailImg);
    const nailArticle = screen.getByRole('heading', { name: 'Cắt móng' }).closest('article');
    expect(within(nailArticle).queryByRole('img')).not.toBeInTheDocument();
    expect(
      within(nailArticle).getByRole('link', { name: 'Người chăm sóc cắt móng cho chó bằng kìm chuyên dụng' })
    ).toHaveAttribute('href', '/services/svc-nail-01');

    fireEvent.click(within(chipsNav).getByRole('button', { name: 'Làm đẹp' }));
    expect(screen.getByText('2 dịch vụ')).toBeVisible();
    const applied = screen.getByLabelText('Bộ lọc đang áp dụng');
    expect(within(applied).getByRole('button', { name: 'Bỏ lọc Nhóm: Làm đẹp' })).toBeVisible();

    fireEvent.click(within(applied).getByRole('button', { name: 'Bỏ lọc Nhóm: Làm đẹp' }));
    expect(screen.getByText('7 dịch vụ')).toBeVisible();

    const sidebar = screen.getByRole('complementary', { name: 'Bộ lọc dịch vụ' });
    expect(within(sidebar).getByRole('radio', { name: 'Tại cửa hàng' })).toBeVisible();
    fireEvent.click(within(sidebar).getByRole('radio', { name: 'Tại nhà' }));
    expect(screen.getByText('3 dịch vụ')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Đưa đón thú cưng' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Huấn luyện hành vi cơ bản' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Dắt chó đi dạo' })).not.toBeInTheDocument();
  });

  test('renders loading skeleton, network error with retry recovery, unavailable and empty states honestly', async () => {
    const services = buildServices().slice(0, 2);
    let attempt = 0;
    let rejectPending;
    const loader = jest.fn(() => {
      attempt += 1;
      if (attempt === 1) {
        return new Promise((_resolve, reject) => {
          rejectPending = reject;
        });
      }
      if (attempt === 2) {
        return Promise.reject(Object.assign(new Error('network down'), { status: 503 }));
      }
      return Promise.resolve({ data: { available: true, services } });
    });

    const { unmount } = renderDesktop('/services', loader);
    expect(screen.getByRole('status', { name: 'Đang tải danh mục dịch vụ' })).toBeInTheDocument();
    await waitFor(() => expect(typeof rejectPending).toBe('function'));
    rejectPending(Object.assign(new Error('failed'), { status: 503 }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Chưa tải được danh mục dịch vụ' })).toBeVisible();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Chưa tải được danh mục dịch vụ' })).toBeVisible();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByRole('heading', { name: 'Cắt móng' })).toBeVisible();
    unmount();

    const empty = renderDesktop('/services', () =>
      Promise.resolve({ data: { available: true, services: [] } })
    );
    expect(await screen.findByRole('heading', { name: 'Chưa có dịch vụ được công bố' })).toBeVisible();
    empty.unmount();

    renderDesktop('/services', () =>
      Promise.resolve({ data: { available: false, services: [] } })
    );
    expect(await screen.findByRole('heading', { name: 'Danh mục đang được cập nhật' })).toBeVisible();
  });
});

test('service details link to the four published R3 groups and mark the current link', async () => {
  const services = buildServices();
  services.push({ ...services[0], id: 'svc-home', code: 'home-care', name: 'Chăm sóc thú cưng tại nhà' });
  renderDesktop('/services/svc-home', async () => ({ data: { available: true, services } }));

  const other = await screen.findByRole('navigation', { name: 'Dịch vụ khác' });
  const pricing = screen.getByRole('region', { name: 'Giá và phụ phí' });
  expect(screen.queryByRole('group', { name: 'Thông tin đặt dịch vụ' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Kiểm tra khu vực phục vụ' })).toHaveAttribute('href', '/service-areas');
  fireEvent.click(screen.getByRole('button', { name: 'Chi tiết giá và phụ phí' }));
  expect(pricing).toHaveFocus();
  expect(within(other).getAllByRole('link').map(link => link.textContent)).toEqual([
    'Chăm sóc tại nhà', 'Dắt chó đi dạo', 'Đưa thú đi khám (Vet trip)', 'Tắm và cắt tỉa'
  ]);
  expect(within(other).getByRole('link', { name: 'Chăm sóc tại nhà' })).toHaveAttribute('aria-current', 'page');
  fireEvent.click(within(other).getByRole('link', { name: 'Tắm và cắt tỉa' }));
  expect(await screen.findByRole('heading', { name: 'Cắt tỉa lông', level: 1 })).toBeVisible();
  const current = screen.getByRole('navigation', { name: 'Dịch vụ khác' });
  expect(within(current).getByRole('link', { name: 'Tắm và cắt tỉa' })).toHaveAttribute('aria-current', 'page');
  expect(within(screen.getByRole('list', { name: 'Thông tin dịch vụ' })).getByText('Tại cửa hàng')).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Kiểm tra khu vực phục vụ' })).not.toBeInTheDocument();
});

test('service details hide the R3 groups that are absent from the catalog', async () => {
  const services = buildServices().filter(service => service.code === 'dog-walking');
  renderMobile('/services/svc-walk-03', async () => ({ data: { available: true, services } }));
  const other = await screen.findByRole('navigation', { name: 'Dịch vụ khác' });
  const quickActions = screen.getByRole('group', { name: 'Thông tin đặt dịch vụ' });
  expect(within(quickActions).getByRole('button', { name: 'Chi tiết giá và phụ phí' })).toHaveTextContent('Giá và phụ phí');
  expect(within(quickActions).getByRole('link', { name: 'Kiểm tra khu vực phục vụ' })).toHaveAttribute('href', '/service-areas');
  expect(within(quickActions).queryByRole('link', { name: 'Đặt dịch vụ này' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Tiện ích của dịch vụ' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Chính sách dịch vụ' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Chi tiết giá và phụ phí' }));
  expect(screen.getByRole('region', { name: 'Giá và phụ phí' })).toHaveFocus();
  expect(within(other).getAllByRole('link')).toHaveLength(1);
  expect(within(other).getByRole('link', { name: 'Dắt chó đi dạo' })).toHaveAttribute('aria-current', 'page');
});

describe('Service catalog mobile PWA redesign', () => {
  test('renders mobile horizontal list, filter bottom sheet, load-more, shop booking and back link preservation', async () => {
    const services = buildServices();
    renderMobile('/services', () => Promise.resolve({ data: { available: true, services } }));

    expect(await screen.findByRole('heading', { name: 'Cắt móng' })).toBeVisible();
    expect(screen.getByText('7 dịch vụ')).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Huấn luyện hành vi cơ bản' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Xem thêm dịch vụ (còn 1)' }));
    expect(screen.getByRole('heading', { name: 'Huấn luyện hành vi cơ bản' })).toBeVisible();

    const filterBtn = screen.getByRole('button', { name: 'Bộ lọc' });
    fireEvent.click(filterBtn);
    const sheet = screen.getByRole('dialog', { name: 'Bộ lọc' });
    expect(sheet).toHaveAttribute('open');
    fireEvent.click(within(sheet).getByRole('radio', { name: 'Làm đẹp' }));
    fireEvent.click(within(sheet).getByRole('radio', { name: 'Mèo' }));
    expect(within(sheet).getByRole('button', { name: 'Xem kết quả (2)' })).toBeVisible();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Xem kết quả (2)' }));

    expect(screen.getByRole('button', { name: 'Bộ lọc (2)' })).toBeVisible();
    expect(screen.getByText('2 dịch vụ')).toBeVisible();

    const nailCard = screen.getByRole('heading', { name: 'Cắt móng' }).closest('article');
    expect(within(nailCard).getByRole('button', { name: 'Đặt dịch vụ' })).toHaveAttribute('aria-haspopup', 'dialog');
    fireEvent.click(within(nailCard).getByRole('link', { name: 'Xem chi tiết' }));
    await waitFor(() => {
      expect(screen.getByTestId('where')).toHaveTextContent('/services/svc-nail-01');
    });

    const backLink = within(document.querySelector('.pwc-mobile-header')).getByRole('link', { name: 'Quay lại' });
    expect(backLink.getAttribute('href')).toMatch(/^\/services\?/);
    expect(backLink.getAttribute('href')).toContain('species=CAT');
    expect(backLink.getAttribute('href')).toContain('category=L');
  });
});


describe('Service detail navigation restores the catalog position', () => {
  test.each(['card CTA', 'bookable card CTA', 'method dialog'])('records scroll before leaving through %s', async (entry) => {
    const services = buildServices().map(service => service.code === 'vet-escort'
      ? { ...service, details: { ...service.details, locations: [] } } : service);
    const initialPath = '/services?shown=12&sort=NAME&species=CAT';
    const originalScrollY = Object.getOwnPropertyDescriptor(window, 'scrollY');
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 840 });
    try {
      renderMobile(initialPath, () => Promise.resolve({ data: { available: true, services } }));
      await screen.findByRole('heading', { name: 'Cắt móng' });
      if (entry === 'card CTA') {
        const card = screen.getByRole('heading', { name: /Đưa thú cưng đến lịch hẹn thú y/ }).closest('article');
        fireEvent.click(within(card).getByRole('link', { name: 'Xem chi tiết' }));
      } else if (entry === 'bookable card CTA') {
        const card = screen.getByRole('heading', { name: 'Cắt móng' }).closest('article');
        fireEvent.click(within(card).getByRole('link', { name: 'Xem chi tiết' }));
      } else {
        const card = screen.getByRole('heading', { name: 'Cắt móng' }).closest('article');
        fireEvent.click(within(card).getByRole('button', { name: 'Đặt dịch vụ' }));
        fireEvent.click(within(screen.getByRole('dialog', { name: 'Chọn hình thức đặt lịch' }))
          .getByRole('link', { name: 'Xem chi tiết dịch vụ' }));
      }
      expect(window.sessionStorage.getItem('pwc:svc:scroll:' + initialPath)).toBe('840');
      fireEvent.click(await within(document.querySelector('.pwc-mobile-header')).findByRole('link', { name: 'Quay lại' }));
      await screen.findByRole('heading', { name: 'Cắt móng' });
      await waitFor(() => expect(window.scrollTo).toHaveBeenCalledWith(0, 840));
      expect(screen.getByTestId('where')).toHaveTextContent(initialPath);
      expect(window.sessionStorage.getItem('pwc:svc:scroll:' + initialPath)).toBeNull();
      expect(screen.getByRole('button', { name: 'Bộ lọc (2)' })).toBeVisible();
    } finally {
      if (originalScrollY) Object.defineProperty(window, 'scrollY', originalScrollY);
      else delete window.scrollY;
    }
  });
});
