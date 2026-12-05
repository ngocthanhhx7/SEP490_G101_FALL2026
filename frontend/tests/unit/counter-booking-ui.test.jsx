import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll } from '@jest/globals';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { RoleDashboardLayout } from '../../src/layouts/RoleDashboardLayout.jsx';
import { CounterBookingPage } from '../../src/pages/admin/CounterBookingPage.jsx';

jest.mock('qrcode', () => ({
  toDataURL: jest.fn(async () => 'data:image/png;base64,c3ludGhldGlj')
}), { virtual: true });

jest.mock('../../src/components/common/VietmapView.jsx', () => ({
  VietmapView: () => <div role="region" aria-label="Bản đồ địa chỉ" />
}));

beforeAll(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

const readCss = relativePath => readFileSync(join(globalThis.process.cwd(), relativePath), 'utf8');

const customerFixture = {
  id: 'customer-ui-1',
  displayName: 'N*** V** An',
  tierCode: 'SILVER',
  pets: [
    { id: 'pet-ui-1', name: 'Milo', species: 'DOG', breedName: 'Poodle', weightKg: 6 }
  ],
  addresses: [
    { id: 'addr-ui-1', label: '12 Đường kiểm thử, Cầu Giấy' }
  ]
};

const catalogFixture = [
  { id: 'svc-spa', name: 'Tắm và vệ sinh thú cưng', priceVnd: 100000, locations: ['FACILITY'], spa: true },
  { id: 'svc-home', name: 'Chăm sóc tại gia', priceVnd: 120000, locations: ['HOME'], spa: false }
];

function createApi() {
  return {
    catalog: jest.fn().mockResolvedValue(catalogFixture),
    lookup: jest.fn().mockResolvedValue({ customer: customerFixture }),
    createCustomer: jest.fn(),
    createPet: jest.fn(),
    petCatalog: jest.fn().mockResolvedValue({
      breeds: [{ code: 'dog-poodle', name: 'Poodle', species: 'DOG' }],
      traits: [],
      workAreas: [{ code: 'AREA-1', label: 'Cầu Giấy' }]
    }),
    createAddress: jest.fn(),
    slots: jest.fn().mockResolvedValue({ slots: ['09:00', '10:00'] }),
    pickupQuote: jest.fn().mockResolvedValue({ allowed: true, distanceKm: 3.2, feeVnd: 30000 }),
    preview: jest.fn().mockResolvedValue({ previewId: 'preview-ui', subtotalVnd: 100000, tierDiscountVnd: 5000, totalVnd: 95000 }),
    checkout: jest.fn().mockResolvedValue({ paid: true })
  };
}

async function renderCounterWithCustomer(api = createApi()) {
  const result = render(<CounterBookingPage api={api} initialDate="2026-12-06" initialPhone="0912345678" />);
  await screen.findByText('Tắm và vệ sinh thú cưng');
  fireEvent.click(screen.getByRole('button', { name: 'Tìm khách' }));
  await screen.findByText(/N\*\*\* V\*\* An/);
  fireEvent.click(screen.getByRole('checkbox', { name: /Milo/ }));
  return { ...result, api };
}

test.each([
  ['SALE_STAFF', 'Nhân viên bán hàng'],
  ['ADMIN', 'Quản trị viên']
])('RoleDashboardLayout keeps shared shell, brand mark, role title and footer on /sale-staff/counter-booking for %s', async (role, roleLabel) => {
  const { container } = render(
    <MemoryRouter initialEntries={['/sale-staff/counter-booking']}>
      <SessionProvider adapter={{ resolve: async () => ({ status: 'authenticated', user: { id: 'u1', displayName: 'Nhân viên mẫu', roles: [role] } }) }}>
        <RoleDashboardLayout
          role={role}
          navigationItems={[
            { label: 'Tổng quan', to: '/sale-staff/dashboard', group: 'Bán hàng' },
            { label: 'Đặt dịch vụ tại quầy', to: '/sale-staff/counter-booking', group: 'Bán hàng' }
          ]}
        >
          <h1>Đặt dịch vụ tại quầy</h1>
        </RoleDashboardLayout>
      </SessionProvider>
    </MemoryRouter>
  );

  expect(await screen.findByRole('heading', { name: 'Đặt dịch vụ tại quầy' })).toBeVisible();
  const shell = container.querySelector('.pwc-role-shell');
  expect(shell).not.toBeNull();
  expect(shell).not.toHaveClass('pwc-role-shell--counter-booking');
  expect(screen.getByRole('link', { name: 'Paw World Care — Trang chủ' })).toBeVisible();
  expect(container.querySelector('.pwc-role-shell__brand .pwc-brand-care')).toHaveTextContent('Care');
  expect(screen.getByRole('heading', { name: roleLabel, level: 2 })).toBeVisible();
  const footer = screen.getByRole('contentinfo');
  expect(footer).toHaveTextContent(`Paw World Care · ${roleLabel}`);

  const css = readCss('src/pages/admin/counter-booking.css');
  expect(css).not.toContain('pwc-role-shell--counter-booking');
});

test('CounterBookingPage uses shared heading, button disabled tokens, outline button and input/search styles', async () => {
  const { container } = render(<CounterBookingPage api={createApi()} initialDate="2026-12-06" />);
  await screen.findByText('Tắm và vệ sinh thú cưng');

  expect(container.querySelector('section.counter-booking-page')).toHaveClass('pwc-shop');

  const checkoutButton = screen.getByRole('button', { name: 'Đã nhận đủ tiền mặt · Đặt lịch' });
  expect(checkoutButton).toBeDisabled();
  expect(checkoutButton).toHaveClass('pwc-shop-primary-button');

  const lookupButton = screen.getByRole('button', { name: 'Tìm khách' });
  expect(lookupButton).toHaveClass('pwc-shop-outline-button');

  expect(screen.getByLabelText('Số điện thoại')).toHaveClass('pwc-shop-field');
  expect(screen.getByLabelText('Nhập tên dịch vụ').closest('label')).toHaveClass('pwc-shop-search');

  const css = readCss('src/pages/admin/counter-booking.css');
  expect(css).not.toMatch(/Comic Sans MS|Trebuchet MS/i);
  const disabledCheckoutRule = css.match(/\.cb-checkout-button:disabled\s*\{([^}]*)\}/);
  expect(disabledCheckoutRule).not.toBeNull();
  expect(disabledCheckoutRule[1]).toMatch(/--pwc-disabled-surface/);
  expect(disabledCheckoutRule[1]).toMatch(/--pwc-disabled-ink/);
  expect(disabledCheckoutRule[1]).not.toMatch(/opacity\s*:\s*\.?0?\.[0-8]/);
  expect(disabledCheckoutRule[1]).not.toMatch(/grayscale/i);
});

test('CounterBookingPage selects hide native arrows without replacement icons/images and keep 44px targets', async () => {
  const { container } = await renderCounterWithCustomer();
  const addButtons = screen.getAllByRole('button', { name: '+ Thêm' });
  fireEvent.click(addButtons[0]);
  await screen.findByRole('button', { name: '09:00' });
  fireEvent.click(addButtons[1]);

  const locationSelect = screen.getByRole('combobox', { name: 'Nơi làm Tắm và vệ sinh thú cưng' });
  expect(locationSelect.tagName).toBe('SELECT');
  expect(locationSelect.closest('.cb-select-wrap').querySelector('svg')).toBeNull();
  expect(screen.getByRole('combobox', { name: 'Địa chỉ' }).tagName).toBe('SELECT');
  expect(screen.getByRole('combobox', { name: /Có cắn hoặc cào/ }).tagName).toBe('SELECT');
  expect(screen.getByRole('combobox', { name: /Có bệnh da hoặc vết thương/ }).tagName).toBe('SELECT');
  expect(container.querySelectorAll('.cb-select-wrap svg')).toHaveLength(0);

  const css = readCss('src/pages/admin/counter-booking.css');
  const selectRule = css.match(/\.counter-booking-page\s+select,\s*\.counter-booking-dialog\s+select\s*\{([^}]*)\}/);
  expect(selectRule).not.toBeNull();
  const declarations = selectRule[1];
  expect(declarations).toMatch(/\bappearance\s*:\s*none\b/);
  expect(declarations).toMatch(/-webkit-appearance\s*:\s*none\b/);
  expect(declarations).toMatch(/-moz-appearance\s*:\s*none\b/);
  expect(declarations).toMatch(/\bbackground-image\s*:\s*none\b/);
  expect(declarations).toMatch(/min-height\s*:\s*(?:var\(--pwc-target(?:,\s*44px)?\)|44px)/);
  expect(declarations).not.toMatch(/url\s*\(|linear-gradient|conic-gradient|data:image/i);
  expect(css).toMatch(/\.counter-booking-page\s+select::-ms-expand,\s*\.counter-booking-dialog\s+select::-ms-expand\s*\{[^}]*display\s*:\s*none/i);
  expect(css).toMatch(/\.counter-booking-page\s+select:focus-visible,\s*\.counter-booking-dialog\s+select:focus-visible\s*\{[^}]*outline\s*:/i);

  for (const selector of [/\.cb-add-button,\s*\.cb-added-button\s*\{([^}]*)\}/, /\.cb-text-action\s*\{([^}]*)\}/, /\.cb-date-picker-btn\s*\{([^}]*)\}/, /\.cb-cart-remove\s*\{([^}]*)\}/]) {
    const match = css.match(selector);
    expect(match).not.toBeNull();
    expect(match[1]).toMatch(/min-height\s*:\s*(?:var\(--pwc-target(?:,\s*44px)?\)|44px)/);
  }
});

test('CounterBookingPage payment method radio shows visible keyboard focus style matching counter sale', async () => {
  await renderCounterWithCustomer();
  const cashRadio = screen.getByRole('radio', { name: 'Tiền mặt' });
  const vietQrRadio = screen.getByRole('radio', { name: 'VietQR' });
  expect(cashRadio).toBeChecked();
  vietQrRadio.focus();
  expect(vietQrRadio).toHaveFocus();

  const css = readCss('src/pages/admin/counter-booking.css');
  expect(css).toMatch(/\.cb-payment-method\s+label:has\(input:focus-visible\)\s*\{[^}]*outline\s*:/i);
  expect(css).not.toMatch(/\.cb-payment-method\s+input\s*\{[^}]*opacity\s*:\s*0/i);
});

test('Add Pet modal uses shared Dialog, focuses inside on open, closes on Escape and returns focus to trigger', async () => {
  await renderCounterWithCustomer();
  const trigger = screen.getByRole('button', { name: /Thêm thú cưng/ });
  trigger.focus();
  fireEvent.click(trigger);

  const dialog = await screen.findByRole('dialog', { name: 'Thêm thú cưng' });
  await within(dialog).findByRole('option', { name: 'Poodle' });
  expect(dialog.tagName).toBe('DIALOG');
  expect(dialog).toHaveClass('pwc-dialog');
  expect(dialog).toHaveAttribute('open');
  expect(dialog.contains(document.activeElement)).toBe(true);
  expect(within(dialog).getByRole('combobox', { name: 'Loài' }).tagName).toBe('SELECT');
  expect(within(dialog).getByRole('combobox', { name: 'Giống' }).tagName).toBe('SELECT');
  expect(within(dialog).getByRole('button', { name: 'Đóng' })).toBeVisible();
  expect(within(dialog).queryByRole('button', { name: /Hủy|Huỷ/ })).not.toBeInTheDocument();
  expect(within(dialog).getAllByRole('button').map(button => button.textContent.trim())).toEqual(['Đóng', 'Lưu thú cưng']);

  fireEvent(dialog, new window.Event('cancel', { cancelable: true }));
  expect(screen.queryByRole('dialog', { name: 'Thêm thú cưng' })).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();

  fireEvent.click(trigger);
  const reopened = await screen.findByRole('dialog', { name: 'Thêm thú cưng' });
  fireEvent.click(within(reopened).getByRole('button', { name: 'Đóng' }));
  expect(screen.queryByRole('dialog', { name: 'Thêm thú cưng' })).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});

test('SaleStaffDashboard table header scopes position: relative so visually hidden action label does not overflow 390px viewport', () => {
  const css = readCss('src/pages/dashboards/sale-staff-dashboard.css');
  const thRule = css.match(/\.pwc-sales-dashboard__table\s+th\s*\{([^}]*)\}/);
  expect(thRule).not.toBeNull();
  expect(thRule[1]).toMatch(/position\s*:\s*relative/i);
});
