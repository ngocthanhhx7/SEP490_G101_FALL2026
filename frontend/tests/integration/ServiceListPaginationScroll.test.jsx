import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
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
