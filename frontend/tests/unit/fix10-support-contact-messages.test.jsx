import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeAll } from '@jest/globals';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MSG15 } from '../../src/constants/common-messages.js';
import { MSG195 } from '../../src/constants/storefront-directory-messages.js';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { StorefrontDirectoryProvider } from '../../src/contexts/StorefrontDirectoryContext.jsx';
import { PublicFooter } from '../../src/components/public/PublicFooter.jsx';
import { StorefrontSupport } from '../../src/components/support/StorefrontSupport.jsx';
import { StorefrontDirectorySettings } from '../../src/pages/admin/StorefrontDirectorySettings.jsx';
import { RequireSession } from '../../src/routes/RequireSession.jsx';

beforeAll(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

function mockDirectoryFetch(payload) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = jest.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ meta: { schemaVersion: 1 }, data: payload })
  }));
  return () => {
    if (originalFetch === undefined) delete globalThis.fetch;
    else globalThis.fetch = originalFetch;
  };
}

test('UC-99 support assistant shows the updated greeting and exactly five suggested questions in R3 order', async () => {
  const restore = mockDirectoryFetch({ contacts: {}, branches: [], aiAvailable: false });
  try {
    render(
      <MemoryRouter>
        <StorefrontDirectoryProvider enabled>
          <StorefrontSupport />
        </StorefrontDirectoryProvider>
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Mở trợ lý Pô' }));
    expect(screen.getByRole('button', { name: 'Đóng trợ lý Pô' })).toHaveFocus();
    expect(screen.getByRole('log')).toHaveAttribute('tabindex', '0');
    const dialog = screen.getByRole('dialog');
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    expect(dialog).toHaveTextContent('tìm dịch vụ, theo dõi đơn mua hàng hoặc xem địa chỉ cửa hàng');
    const group = within(dialog).getByRole('group', { name: 'Câu hỏi gợi ý' });
    const labels = within(group).getAllByRole('button').map(button => button.textContent);
    expect(labels).toEqual([
      'Đặt dịch vụ',
      'Mua sản phẩm',
      'Xem đơn mua hàng',
      'Địa chỉ cửa hàng',
      'Thú cưng không khỏe'
    ]);
    expect(labels).not.toContain('Có những dịch vụ gì?');
  } finally {
    restore();
  }
});

test('UC-100 public footer displays published phone, email and shops and hides them when unpublished', async () => {
  const restore = mockDirectoryFetch({
    contacts: { phone: '0987654321', email: 'support@pawworld.example' },
    branches: [
      { name: 'FPT University Hanoi', address: 'Khu CNC Hòa Lạc, Thạch Thất, Hà Nội', hours: '08:00–18:00' },
      { name: 'Shop 3', address: '99 Nguyễn Trãi, Thanh Xuân, Hà Nội', hours: '09:00–20:00' }
    ],
    aiAvailable: false
  });
  try {
    const { unmount } = render(
      <MemoryRouter>
        <StorefrontDirectoryProvider enabled>
          <PublicFooter />
        </StorefrontDirectoryProvider>
      </MemoryRouter>
    );
    const phoneLink = await screen.findByRole('link', { name: '0987654321' });
    expect(phoneLink).toHaveAttribute('href', 'tel:0987654321');
    const emailLink = screen.getByRole('link', { name: 'support@pawworld.example' });
    expect(emailLink).toHaveAttribute('href', 'mailto:support@pawworld.example');
    expect(screen.getByText('FPT University Hanoi')).toBeVisible();
    expect(screen.getByText('Khu CNC Hòa Lạc, Thạch Thất, Hà Nội')).toBeVisible();
    expect(screen.getByText('Shop 3')).toBeVisible();
    expect(screen.getByText('99 Nguyễn Trãi, Thanh Xuân, Hà Nội')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Chính sách bảo mật' })).toHaveAttribute('href', '/policies/privacy');
    unmount();
  } finally {
    restore();
  }

  const restoreEmpty = mockDirectoryFetch({ contacts: {}, branches: [], aiAvailable: false });
  try {
    render(
      <MemoryRouter>
        <StorefrontDirectoryProvider enabled>
          <PublicFooter />
        </StorefrontDirectoryProvider>
      </MemoryRouter>
    );
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: 'Liên hệ và cửa hàng' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'LIÊN HỆ' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'CỬA HÀNG' })).not.toBeInTheDocument();
  } finally {
    restoreEmpty();
  }
});

test('RequireSession displays MSG15 and keeps the link back to the role home page', async () => {
  const adapter = {
    resolve: async () => ({
      status: 'authenticated',
      user: { id: 'staff-1', roles: ['STAFF'], displayName: 'Staff User' }
    })
  };
  render(
    <MemoryRouter initialEntries={['/admin/service-prices']}>
      <SessionProvider adapter={adapter}>
        <Routes>
          <Route element={<RequireSession roles={['ADMIN']} />}>
            <Route path="/admin/service-prices" element={<p>Secret prices</p>} />
          </Route>
        </Routes>
      </SessionProvider>
    </MemoryRouter>
  );
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent(MSG15);
  expect(screen.queryByText('Secret prices')).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Về khu vực của tôi' })).toHaveAttribute('href', '/staff');
});

test('UC-100 StorefrontDirectorySettings disables native required popups and shows inline MSG195 under empty required fields', async () => {
  const initial = {
    version: 2,
    contacts: { phone: '0901234567', email: 'hello@pawworld.example', zalo: '', facebook: '', tiktok: '', instagram: '' },
    branches: [{ name: 'FPT University Hanoi', address: 'Hòa Lạc, Hà Nội', hours: '08:00–18:00', mapUrl: '' }]
  };
  const request = jest.fn(async (_path, options) => {
    if (!options?.method) return { data: initial };
    return { data: { ...options.body, version: 3 } };
  });
  render(<StorefrontDirectorySettings request={request} />);

  const nameInput = await screen.findByLabelText(/Tên cửa hàng \*/);
  const addressInput = screen.getByLabelText(/Địa chỉ \*/);
  const form = nameInput.closest('form');
  expect(form).toHaveAttribute('novalidate');
  expect(nameInput).not.toHaveAttribute('required');
  expect(nameInput).toHaveAttribute('aria-required', 'true');
  expect(addressInput).not.toHaveAttribute('required');
  expect(addressInput).toHaveAttribute('aria-required', 'true');

  fireEvent.change(nameInput, { target: { value: '   ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu và công bố' }));

  const nameLabel = nameInput.closest('label');
  expect(within(nameLabel).getByText(MSG195)).toBeVisible();
  expect(nameInput).toHaveAttribute('aria-invalid', 'true');
  expect(within(addressInput.closest('label')).queryByText(MSG195)).not.toBeInTheDocument();
  expect(request).toHaveBeenCalledTimes(1);

  fireEvent.change(nameInput, { target: { value: 'FPT University Hanoi' } });
  fireEvent.change(addressInput, { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu và công bố' }));
  expect(within(addressInput.closest('label')).getByText(MSG195)).toBeVisible();
  expect(request).toHaveBeenCalledTimes(1);
});
