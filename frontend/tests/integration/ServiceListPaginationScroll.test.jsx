import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ServiceListPage } from '../../src/pages/public/ServiceListPage.jsx';

jest.mock('../../src/pages/public/ServiceBasket.jsx', () => ({ ServiceBasket: () => null }));

const services = Array.from({ length: 26 }, (_, index) => ({
  id: `service-${index + 1}`,
  code: `service-${index + 1}`,
  name: `Dịch vụ ${String(index + 1).padStart(2, '0')}`,
  description: 'Chăm sóc thú cưng.',
  scope: 'Chăm sóc tại nhà.',
  species: ['DOG'],
  details: { category: 'Chăm sóc', locations: ['HOME'], durationMinutes: 60 },
  price: { amountVnd: 100000, currency: 'VND', unitLabel: 'lượt' }
}));

function CatalogHistory() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  return <>
    <output data-testid="catalog-url">{pathname + search}</output>
    <button type="button" onClick={() => navigate(-1)}>Browser Back</button>
  </>;
}

test('switching service pages scrolls to the top after rendering the new results', async () => {
  const scroll = jest.spyOn(window, 'scrollTo').mockImplementation(() => {});
  try {
    render(<MemoryRouter initialEntries={['/services']}>
      <ServiceListPage loadCatalog={async () => ({ data: { available: true, services } })} />
    </MemoryRouter>);

    expect(await screen.findByRole('button', { name: 'Sau' })).toBeEnabled();
    expect(scroll).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Dịch vụ 01' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Sau' }));
    expect(screen.getByRole('heading', { name: 'Dịch vụ 13' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Dịch vụ 01' })).not.toBeInTheDocument();
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll).toHaveBeenLastCalledWith(0, 0);

    fireEvent.click(screen.getByRole('button', { name: 'Trang 2' }));
    expect(scroll).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Trang cuối' }));
    expect(screen.getByRole('heading', { name: 'Dịch vụ 26' })).toBeInTheDocument();
    expect(scroll).toHaveBeenCalledTimes(2);
    expect(scroll).toHaveBeenLastCalledWith(0, 0);

    fireEvent.click(screen.getByRole('button', { name: 'Trang đầu' }));
    expect(screen.getByRole('heading', { name: 'Dịch vụ 01' })).toBeInTheDocument();
    expect(scroll).toHaveBeenCalledTimes(3);
    expect(scroll).toHaveBeenLastCalledWith(0, 0);
  } finally {
    scroll.mockRestore();
  }
});

test('normalizing an out-of-range page does not scroll until the displayed page changes', async () => {
  const scroll = jest.spyOn(window, 'scrollTo').mockImplementation(() => {});
  try {
    render(<MemoryRouter initialEntries={['/services?page=99']}>
      <ServiceListPage loadCatalog={async () => ({ data: { available: true, services } })} />
    </MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Dịch vụ 26' })).toBeVisible();
    expect(scroll).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Trang 3' }));
    expect(scroll).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Trước' }));
    expect(screen.getByRole('heading', { name: 'Dịch vụ 13' })).toBeVisible();
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll).toHaveBeenLastCalledWith(0, 0);
  } finally {
    scroll.mockRestore();
  }
});

test('desktop page changes retain all filters and Back restores the filtered page and scroll position', async () => {
  const scroll = jest.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const originalScrollY = Object.getOwnPropertyDescriptor(window, 'scrollY');
  const filters = new globalThis.URLSearchParams({
    q: 'Dịch vụ', species: 'DOG', category: 'Chăm sóc', location: 'HOME', sort: 'NAME'
  });
  const initialPath = '/services?' + filters.toString();
  const loadCatalog = async () => ({ data: { available: true, services } });
  window.sessionStorage.clear();
  try {
    render(<MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route path="/services" element={<ServiceListPage loadCatalog={loadCatalog} />} />
        <Route path="/services/:serviceId" element={<h1>Service details</h1>} />
      </Routes>
      <CatalogHistory />
    </MemoryRouter>);
    await screen.findByRole('heading', { name: 'Dịch vụ 01' });
    fireEvent.click(screen.getByRole('button', { name: 'Sau' }));
    const filteredPage = initialPath + '&page=2';
    expect(screen.getByTestId('catalog-url')).toHaveTextContent(filteredPage);
    expect(scroll).toHaveBeenLastCalledWith(0, 0);
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 720 });
    const card = screen.getByRole('heading', { name: 'Dịch vụ 13' }).closest('article');
    fireEvent.click(within(card).getByRole('link', { name: 'Xem chi tiết' }));
    expect(screen.getByRole('heading', { name: 'Service details' })).toBeVisible();
    expect(window.sessionStorage.getItem('pwc:svc:scroll:' + filteredPage)).toBe('720');
    fireEvent.click(screen.getByRole('button', { name: 'Browser Back' }));
    await screen.findByRole('heading', { name: 'Dịch vụ 13' });
    expect(screen.getByTestId('catalog-url')).toHaveTextContent(filteredPage);
    expect(screen.getByRole('button', { name: 'Trang 2' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('heading', { name: 'Dịch vụ 01' })).not.toBeInTheDocument();
    await waitFor(() => expect(scroll).toHaveBeenLastCalledWith(0, 720));
    expect(window.sessionStorage.getItem('pwc:svc:scroll:' + filteredPage)).toBeNull();
  } finally {
    if (originalScrollY) Object.defineProperty(window, 'scrollY', originalScrollY);
    else delete window.scrollY;
    window.sessionStorage.clear();
    scroll.mockRestore();
  }
});
