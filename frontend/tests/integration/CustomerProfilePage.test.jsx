import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CustomerProfilePage } from '../../src/pages/customer/CustomerProfilePage.jsx';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';

jest.mock('../../src/pages/customer/customer-profile.css', () => ({}));

const initialProfile = {
  id: 'aaaaaaaaaaaaaaaaaaaaaaaa',
  displayName: 'Linh Customer',
  contacts: [{ channel: 'EMAIL', maskedValue: 'l•••@example.test', verifiedAt: '2026-10-14T00:00:00.000Z' }],
  version: 0,
  createdAt: '2026-10-14T00:00:00.000Z',
  updatedAt: '2026-10-14T00:00:00.000Z'
};

function renderProfile(apiRequest, sessionResult = { status: 'authenticated', user: { role: 'CUSTOMER' } }) {
  const sessionAdapter = { resolve: async () => sessionResult, getCsrfToken: () => 'synthetic-csrf' };
  return render(<MemoryRouter><SessionProvider adapter={sessionAdapter}>
    <CustomerProfilePage apiRequest={apiRequest} />
  </SessionProvider></MemoryRouter>);
}

test('shows a loading state before the Customer profile resolves', async () => {
  const apiRequest = () => new Promise(() => {});
  renderProfile(apiRequest);
  expect(await screen.findByRole('status', { name: 'Đang tải hồ sơ' })).toBeVisible();
});

test('loads the self profile with masked contacts and saves using the current version', async () => {
  let current = initialProfile;
  const apiRequest = jest.fn(async (_path, options = {}) => {
    if (options.method === 'PATCH') {
      current = {
        ...current,
        familyAndMiddleName: options.body.familyAndMiddleName,
        givenName: options.body.givenName,
        displayName: `${options.body.familyAndMiddleName} ${options.body.givenName}`,
        version: 1
      };
      return { data: current, meta: { schemaVersion: 1 } };
    }
    return { data: current, meta: { schemaVersion: 1 } };
  });
  renderProfile(apiRequest);

  expect(await screen.findByRole('heading', { name: 'Thông tin cá nhân' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Quản lý liên hệ' })).toHaveAttribute('href', '/account/settings');
  expect(screen.getByText('l•••@example.test')).toBeVisible();
  expect(screen.queryByText('linh@example.test')).not.toBeInTheDocument();
  const family = await screen.findByRole('textbox', { name: 'Họ và tên đệm' });
  const given = screen.getByRole('textbox', { name: 'Tên' });
  await waitFor(() => expect(family).toHaveValue('Linh'));
  expect(given).toHaveValue('Customer');
  fireEvent.change(family, { target: { value: 'Lê' } });
  fireEvent.change(given, { target: { value: 'An' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));

  await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/me/profile', {
    method: 'PATCH', body: { familyAndMiddleName: 'Lê', givenName: 'An', expectedVersion: 0 }
  }));
  expect(await screen.findByRole('heading', { name: 'Đã lưu thay đổi' })).toBeVisible();
  expect(await screen.findByRole('textbox', { name: 'Họ và tên đệm' })).toHaveValue('Lê');
  expect(screen.getByRole('textbox', { name: 'Tên' })).toHaveValue('An');
});

test('formats birth date as DD/MM/YYYY and sends the API date as YYYY-MM-DD', async () => {
  let current = { ...initialProfile, birthDate: '1998-04-12' };
  const apiRequest = jest.fn(async (_path, options = {}) => {
    if (options.method === 'PATCH') current = { ...current, ...options.body, version: 1 };
    return { data: current, meta: { schemaVersion: 1 } };
  });
  renderProfile(apiRequest);

  const birthDate = await screen.findByRole('textbox', { name: 'Ngày sinh' });
  expect(birthDate).toHaveValue('12/04/1998');
  fireEvent.change(birthDate, { target: { value: '01/02/2000' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));

  await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/me/profile', {
    method: 'PATCH', body: { birthDate: '2000-02-01', expectedVersion: 0 }
  }));
});

test('mobile profile shows the masked email and contact actions', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia');
  const media = new window.EventTarget();
  media.matches = true;
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => media });
  const view = renderProfile(async () => ({ data: {
    ...initialProfile,
    contacts: [{ channel: 'EMAIL', maskedValue: 'la•••an@example.test', verifiedAt: '2026-10-14T00:00:00.000Z' }]
  }, meta: { schemaVersion: 1 } }));
  try {
    expect(await screen.findByText('la•••an@example.test')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Thay đổi' })).toHaveAttribute('href', '/account/settings');
    expect(screen.queryByRole('link', { name: 'Xác minh OTP' })).not.toBeInTheDocument();
  } finally {
    view.unmount();
    if (descriptor) Object.defineProperty(window, 'matchMedia', descriptor);
    else Reflect.deleteProperty(window, 'matchMedia');
  }
});

test('shows forbidden and server-pending states without fake profile data', async () => {
  const forbidden = Object.assign(new Error('denied'), { status: 403, code: 'FORBIDDEN' });
  const view = renderProfile(async () => { throw forbidden; });
  expect(await screen.findByRole('heading', { name: 'Không có quyền xem hồ sơ' })).toBeVisible();
  view.unmount();

  const pending = async () => ({ data: null, pending: true, meta: { schemaVersion: 1 } });
  renderProfile(pending);
  expect(await screen.findByRole('heading', { name: 'Đang chờ máy chủ xác nhận' })).toBeVisible();
  expect(screen.queryByRole('textbox', { name: 'Họ và tên đệm' })).not.toBeInTheDocument();
});

test.each([true, false])('keeps the active name draft when compact layout changes from %s', async (compact) => {
  const descriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia');
  const media = new window.EventTarget();
  media.matches = compact;
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => media });
  const label = 'Họ và tên đệm';
  const view = renderProfile(async () => ({ data: initialProfile, meta: { schemaVersion: 1 } }));
  try {
    fireEvent.change(await screen.findByRole('textbox', { name: label }), { target: { value: 'Tên đang chỉnh' } });
    act(() => { media.matches = !compact; media.dispatchEvent(new window.Event('change')); });
    expect(screen.getByRole('textbox', { name: label })).toHaveValue('Tên đang chỉnh');
  } finally {
    view.unmount();
    if (descriptor) Object.defineProperty(window, 'matchMedia', descriptor);
    else Reflect.deleteProperty(window, 'matchMedia');
  }
});

test('shows a retryable load error and keeps server detail out of the interface', async () => {
  const failure = Object.assign(new Error('synthetic internal detail'), { status: 503, code: 'PROFILE_UNAVAILABLE' });
  const apiRequest = jest.fn(async () => { throw failure; });
  renderProfile(apiRequest);
  expect(await screen.findByRole('heading', { name: 'Không tải được hồ sơ' })).toBeVisible();
  expect(screen.queryByText('synthetic internal detail')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
  await waitFor(() => expect(apiRequest).toHaveBeenCalledTimes(2));
  expect(await screen.findByRole('heading', { name: 'Không tải được hồ sơ' })).toBeVisible();
});

test.each([
  ['ADMIN', '/me/admin-personal-profile'],
  ['STAFF', '/me/staff-personal-profile'],
  ['SALE_STAFF', '/me/sale-staff-personal-profile'],
  ['PET_SITTER', '/me/sitter-personal-profile']
])('%s reads the name and can save other personal data', async (role, path) => {
  let current = { ...initialProfile, displayName: 'Trần Hoài', familyAndMiddleName: null, givenName: null };
  const api = jest.fn(async (_path, options = {}) => {
    if (options.method === 'PATCH') {
      current = { ...current, ...options.body, version: 1 };
    }
    return { data: current, meta: { schemaVersion: 1 } };
  });
  renderProfile(api, { status: 'authenticated', user: { roles: [role] } });
  const name = await screen.findByRole('textbox', { name: 'Họ tên' });
  expect(name).toHaveValue('Trần Hoài');
  expect(name).toHaveAttribute('readonly');
  expect(name).toHaveAccessibleDescription('Liên hệ Quản trị viên để sửa họ tên.');
  expect(screen.queryByRole('textbox', { name: 'Họ và tên đệm' })).not.toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'Tên' })).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox', { name: 'Ngày sinh' }), { target: { value: '29/02/2000' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
  expect(await screen.findByRole('heading', { name: 'Đã lưu thay đổi' })).toBeVisible();
  expect(await screen.findByRole('textbox', { name: 'Họ tên' })).toHaveValue('Trần Hoài');
  expect(api).toHaveBeenCalledWith(path, { method: 'PATCH', body: {
    birthDate: '2000-02-29', expectedVersion: 0
  } });
  await waitFor(() => expect(api.mock.calls.filter(([url, opts]) => url === path && !opts?.method)).toHaveLength(2));
  expect(screen.queryByRole('heading', { name: 'Hạng thành viên' })).not.toBeInTheDocument();
});

const syntheticTiers = [
  { code: 'MEMBER', minSpendVnd: 0, discountBps: 0 },
  { code: 'SILVER', minSpendVnd: 1_500_000, discountBps: 400 },
  { code: 'GOLD', minSpendVnd: 4_200_000, discountBps: 750 }
];

test('UC-11 displays the customer tier, discount, all three policy tiers and nightly note read-only', async () => {
  const profileWithTier = {
    ...initialProfile,
    tier: {
      code: 'SILVER',
      discountBps: 400,
      policyVersion: 2,
      discountBlocked: false,
      tiers: syntheticTiers
    }
  };
  renderProfile(async () => ({ data: profileWithTier, meta: { schemaVersion: 1 } }));

  const heading = await screen.findByRole('heading', { name: 'Hạng thành viên' });
  const section = heading.closest('section');
  expect(section).toBeTruthy();
  expect(section).toHaveTextContent('Bạc · giảm 4%');
  expect(section).toHaveTextContent('Thành viên');
  expect(section).toHaveTextContent('0 đ');
  expect(section).toHaveTextContent('Giảm 0%');
  expect(section).toHaveTextContent('1.500.000 đ');
  expect(section).toHaveTextContent('Giảm 4%');
  expect(section).toHaveTextContent('Vàng');
  expect(section).toHaveTextContent('4.200.000 đ');
  expect(section).toHaveTextContent('Giảm 7,5%');
  expect(section).toHaveTextContent('Hạng được cập nhật mỗi đêm theo số tiền bạn đã thanh toán trong 12 tháng gần nhất.');
  expect(section).not.toHaveTextContent('Tạm thời chưa được giảm theo hạng');
  expect(section.querySelectorAll('button')).toHaveLength(0);
  expect(section).not.toHaveTextContent(/điểm|voucher/i);

  const items = section.querySelectorAll('[data-tier-code]');
  expect(items).toHaveLength(3);
  expect(section.querySelector('[data-tier-code="SILVER"]')).toHaveAttribute('aria-current', 'true');
  expect(section.querySelector('[data-tier-code="MEMBER"]')).not.toHaveAttribute('aria-current');
  expect(section.querySelector('[data-tier-code="GOLD"]')).not.toHaveAttribute('aria-current');
});

test('GBR-42 keeps the current tier and discount while showing the temporary blocked notice', async () => {
  const blockedProfile = {
    ...initialProfile,
    tier: {
      code: 'SILVER',
      discountBps: 400,
      policyVersion: 2,
      discountBlocked: true,
      tiers: syntheticTiers
    }
  };
  renderProfile(async () => ({ data: blockedProfile, meta: { schemaVersion: 1 } }));

  const heading = await screen.findByRole('heading', { name: 'Hạng thành viên' });
  const section = heading.closest('section');
  expect(section).toHaveTextContent('Bạc · giảm 4%');
  expect(section).toHaveTextContent('Tạm thời chưa được giảm theo hạng');
  expect(section.querySelector('[data-tier-code="SILVER"]')).toHaveAttribute('aria-current', 'true');
});

test('shows the tier card with a fallback sentence when no approved tier policy is active', async () => {
  renderProfile(async () => ({ data: { ...initialProfile, tier: null }, meta: { schemaVersion: 1 } }));

  const heading = await screen.findByRole('heading', { name: 'Hạng thành viên' });
  const section = heading.closest('section');
  expect(section).toHaveTextContent('Chưa có thông tin hạng thành viên.');
  expect(section.querySelectorAll('[data-tier-code]')).toHaveLength(0);
  expect(section.querySelectorAll('button')).toHaveLength(0);
});

test('UC-11 validates emergency contact as an optional group and saves with MSG51', async () => {
  let current = initialProfile;
  const apiRequest = jest.fn(async (_path, options = {}) => {
    if (options.method === 'PATCH') {
      current = { ...current, ...options.body, version: current.version + 1 };
      return { data: current, meta: { schemaVersion: 1 } };
    }
    return { data: current, meta: { schemaVersion: 1 } };
  });
  renderProfile(apiRequest);

  const nameInput = await screen.findByRole('textbox', { name: 'Họ tên người liên hệ' });
  const phoneInput = screen.getByRole('textbox', { name: 'Số điện thoại' });
  const relSelect = screen.getByRole('combobox', { name: 'Quan hệ với bạn' });

  fireEvent.change(nameInput, { target: { value: 'Nguyễn An' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
  expect(screen.getAllByText('Trường này là bắt buộc.')).toHaveLength(2);
  expect(apiRequest.mock.calls.filter(([, opts]) => opts?.method === 'PATCH')).toHaveLength(0);

  fireEvent.change(phoneInput, { target: { value: '12345' } });
  fireEvent.change(relSelect, { target: { value: 'SPOUSE' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
  expect(screen.getByText('Vui lòng nhập số điện thoại hợp lệ (10 số, bắt đầu bằng 0).')).toBeVisible();

  fireEvent.change(phoneInput, { target: { value: '0912345678' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));

  await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/me/profile', {
    method: 'PATCH',
    body: {
      emergencyContact: { name: 'Nguyễn An', phone: '0912345678', relationship: 'SPOUSE' },
      expectedVersion: 0
    }
  }));
  expect(await screen.findByText('Thay đổi của bạn đã được lưu.')).toBeVisible();
});

test('UC-11 displays legacy FAMILY emergency contact option and hides emergency contact for staff roles', async () => {
  const view = renderProfile(async () => ({
    data: { ...initialProfile, emergencyContact: { name: 'Trần Bình', phone: '0987654321', relationship: 'FAMILY' } },
    meta: { schemaVersion: 1 }
  }));
  const relSelect = await screen.findByRole('combobox', { name: 'Quan hệ với bạn' });
  expect(relSelect).toHaveValue('FAMILY');
  expect(screen.getByRole('option', { name: 'Người thân' })).toBeInTheDocument();
  view.unmount();

  renderProfile(
    async () => ({ data: initialProfile, meta: { schemaVersion: 1 } }),
    { status: 'authenticated', user: { roles: ['STAFF'] } }
  );
  expect(await screen.findByRole('textbox', { name: 'Họ tên' })).toBeVisible();
  expect(screen.queryByRole('textbox', { name: 'Họ tên người liên hệ' })).not.toBeInTheDocument();
});
