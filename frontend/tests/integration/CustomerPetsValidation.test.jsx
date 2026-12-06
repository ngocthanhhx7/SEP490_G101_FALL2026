import { beforeAll } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { CustomerPetsPage } from '../../src/pages/customer/CustomerPetsPage.jsx';

const session = { resolve: async () => ({ status: 'authenticated', user: { id: 'a'.repeat(24), roles: ['CUSTOMER'] } }) };
const catalog = {
  breeds: [
    { code: 'dog-corgi', species: 'DOG', name: 'Corgi' },
    { code: 'cat-british', species: 'CAT', name: 'Mèo Anh lông ngắn' }
  ],
  traits: []
};

beforeAll(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

test.each([
  ['DOG', 'Milo', 'dog-corgi', 8.5],
  ['CAT', 'Miu', 'cat-british', 4.2]
])('IT-N23 (%s): edit pet form uses noValidate and shows MSG01 under Name, Breed, and Weight without saving', async (species, name, breedCode, weightKg) => {
  const pet = { id: 'b'.repeat(24), name, species, breedCode, weightKg, version: 0, careNeedsConfirmed: true };
  const api = {
    load: jest.fn().mockResolvedValue({ data: { ...catalog, items: [pet] } }),
    save: jest.fn()
  };
  render(
    <MemoryRouter>
      <SessionProvider adapter={session}>
        <CustomerPetsPage api={api} />
      </SessionProvider>
    </MemoryRouter>
  );

  fireEvent.click(await screen.findByRole('button', { name: 'Sửa hồ sơ' }));
  const form = screen.getByRole('form', { name: 'Hồ sơ thú cưng' });
  expect(form).toHaveAttribute('novalidate');

  const nameInput = screen.getByLabelText(/Tên thú cưng/);
  const breedSelect = screen.getByLabelText(/Giống/);
  const weightInput = screen.getByLabelText(/Cân nặng/);

  // Clear Breed -> MSG01 under Breed
  fireEvent.change(breedSelect, { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thú cưng' }));
  expect(breedSelect).toHaveAttribute('aria-invalid', 'true');
  expect(breedSelect).toHaveAccessibleDescription(/Trường này là bắt buộc\./);
  expect(api.save).not.toHaveBeenCalled();

  // Restore Breed, clear Weight -> MSG01 under Weight
  fireEvent.change(breedSelect, { target: { value: breedCode } });
  expect(breedSelect).not.toHaveAttribute('aria-invalid', 'true');
  fireEvent.change(weightInput, { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thú cưng' }));
  expect(weightInput).toHaveAttribute('aria-invalid', 'true');
  expect(weightInput).toHaveAccessibleDescription(/Trường này là bắt buộc\./);
  expect(api.save).not.toHaveBeenCalled();

  // Restore Weight, clear Name -> MSG01 under Name
  fireEvent.change(weightInput, { target: { value: String(weightKg) } });
  expect(weightInput).not.toHaveAttribute('aria-invalid', 'true');
  fireEvent.change(nameInput, { target: { value: '   ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thú cưng' }));
  expect(nameInput).toHaveAttribute('aria-invalid', 'true');
  expect(nameInput).toHaveAccessibleDescription(/Trường này là bắt buộc\./);
  expect(api.save).not.toHaveBeenCalled();
});
