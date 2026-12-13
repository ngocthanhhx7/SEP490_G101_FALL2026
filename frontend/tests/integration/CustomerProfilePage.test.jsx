import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CustomerProfilePage } from '../../src/pages/customer/CustomerProfilePage.jsx';
import { AccountSettingsPage } from '../../src/pages/account/AccountSettingsPage.jsx';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { vietnamDate } from '../../src/utils/calendar-date.js';

jest.mock('../../src/pages/customer/customer-profile.css', () => ({}));

const initialProfile = {
  id: 'aaaaaaaaaaaaaaaaaaaaaaaa',
  displayName: 'Linh Customer',
  contacts: [{ channel: 'EMAIL', maskedValue: 'l•••@example.test', verifiedAt: '2026-10-14T00:00:00.000Z' }],
  version: 0,
  createdAt: '2026-10-14T00:00:00.000Z',
  updatedAt: '2026-10-14T00:00:00.000Z'
};

function renderProfile(apiRequest, sessionResult = { status: 'authenticated', user: { role: 'CUSTOMER' } }, contactApi = { getContacts: async () => [] }) {
  window.HTMLDialogElement.prototype.showModal ??= function showModal() { this.open = true; };
  window.HTMLDialogElement.prototype.close ??= function close() { this.open = false; };
  const sessionAdapter = { resolve: async () => sessionResult, getCsrfToken: () => 'synthetic-csrf' };
  return render(<MemoryRouter><SessionProvider adapter={sessionAdapter}>
    <CustomerProfilePage apiRequest={apiRequest} renderContactSettings={onContactSaved =>
      <AccountSettingsPage embedded api={contactApi} onContactSaved={onContactSaved} />} />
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
  expect(screen.getByRole('heading', { name: 'Liên hệ & bảo mật' })).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Cập nhật email và số điện thoại' })).not.toBeInTheDocument();
  expect(screen.getByText('l•••@example.test')).toBeVisible();
  expect(screen.getByText('Chưa cập nhật')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Thay đổi Email/SĐT' })).toBeVisible();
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

test('reveals and hides email and phone independently without exposing them in the initial profile', async () => {
  const profile = { ...initialProfile, contacts: [
    initialProfile.contacts[0], { channel: 'PHONE', maskedValue: '••••••••5678', verifiedAt: '2026-10-14T00:00:00.000Z' }
  ] };
  const apiRequest = jest.fn(async path => path.endsWith('/contacts/EMAIL')
    ? { data: { channel: 'EMAIL', value: 'linh@example.test' } }
    : path.endsWith('/contacts/PHONE')
      ? { data: { channel: 'PHONE', value: '+84912345678' } }
      : { data: profile, meta: { schemaVersion: 1 } });
  renderProfile(apiRequest);
  expect(await screen.findByText('l•••@example.test')).toBeVisible();
  expect(screen.getByText('••••••••5678')).toBeVisible();
  expect(screen.getAllByText('Đã xác nhận')).toHaveLength(2);
  expect(screen.queryByText('linh@example.test')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Hiện email' }));
  expect(await screen.findByText('linh@example.test')).toBeVisible();
  expect(screen.getByText('••••••••5678')).toBeVisible();
  expect(screen.getAllByText('Đã xác nhận')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'Hiện số điện thoại' }));
  expect(await screen.findByText('+84912345678')).toBeVisible();
  expect(screen.getAllByText('Đã xác nhận')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'Ẩn email' }));
  expect(screen.getByText('l•••@example.test')).toBeVisible();
  expect(screen.queryByText('linh@example.test')).not.toBeInTheDocument();
  expect(screen.getByText('+84912345678')).toBeVisible();
  expect(screen.getAllByText('Đã xác nhận')).toHaveLength(2);
  expect(apiRequest).toHaveBeenCalledWith('/me/profile/contacts/EMAIL');
  expect(apiRequest).toHaveBeenCalledWith('/me/profile/contacts/PHONE');
});

test('hides the saved profile notice after five seconds', async () => {
  let current = initialProfile;
  const apiRequest = jest.fn(async (_path, options = {}) => {
    if (options.method === 'PATCH') current = { ...current, ...options.body, version: 1 };
    return { data: current, meta: { schemaVersion: 1 } };
  });
  renderProfile(apiRequest);
  const family = await screen.findByRole('textbox', { name: 'Họ và tên đệm' });
  jest.useFakeTimers();
  try {
    fireEvent.change(family, { target: { value: 'Lê' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Đã lưu thay đổi' })).toBeVisible());
    act(() => { jest.advanceTimersByTime(4999); });
    expect(screen.getByRole('heading', { name: 'Đã lưu thay đổi' })).toBeVisible();
    act(() => { jest.advanceTimersByTime(1); });
    expect(screen.queryByRole('heading', { name: 'Đã lưu thay đổi' })).not.toBeInTheDocument();
  } finally {
    jest.useRealTimers();
  }
});

test('keeps birth date editing available on other role profiles', async () => {
  let current = { ...initialProfile, birthDate: '1998-04-12' };
  const apiRequest = jest.fn(async (_path, options = {}) => {
    if (options.method === 'PATCH') current = { ...current, ...options.body, version: 1 };
    return { data: current, meta: { schemaVersion: 1 } };
  });
  renderProfile(apiRequest, { status: 'authenticated', user: { roles: ['PET_SITTER'] } });

  const text = await screen.findByRole('textbox', { name: 'Ngày sinh' });
  expect(text).toHaveValue('12/04/1998');
  expect(text.tabIndex).toBe(0);
  const birthDate = screen.getByLabelText('Lịch ngày sinh');
  expect(birthDate).toHaveAttribute('type', 'date');
  expect(birthDate).toHaveValue('1998-04-12');
  const picker = jest.fn();
  birthDate.showPicker = picker;
  fireEvent.click(screen.getByRole('button', { name: 'Chọn ngày sinh từ lịch' }));
  expect(picker).toHaveBeenCalledTimes(1);
  fireEvent.change(birthDate, { target: { value: '2000-02-01' } });
  expect(text).toHaveValue('01/02/2000');
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));

  await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/me/sitter-personal-profile', {
    method: 'PATCH', body: { birthDate: '2000-02-01', expectedVersion: 0 }
  }));
});

test('shows a field error for a future birth date on other role profiles', async () => {
  const apiRequest = jest.fn(async () => ({ data: initialProfile, meta: { schemaVersion: 1 } }));
  renderProfile(apiRequest, { status: 'authenticated', user: { roles: ['PET_SITTER'] } });
  const birthDate = await screen.findByLabelText('Ngày sinh');
  const save = screen.getByRole('button', { name: 'Lưu thay đổi' });
  fireEvent.change(birthDate, { target: { value: '29/02/2025' } });
  expect(birthDate).toHaveAccessibleDescription('Nhập ngày sinh hợp lệ theo định dạng DD/MM/YYYY.');
  expect(save).toBeDisabled();
  fireEvent.change(birthDate, { target: { value: '31/12/9999' } });
  expect(save).toBeDisabled();
  const error = screen.getByText('Ngày sinh không thể là ngày trong tương lai.');
  expect(error.closest('.customer-profile-birth-date')).toBeVisible();
  expect(birthDate).toHaveAttribute('aria-invalid', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
  expect(apiRequest.mock.calls.some(([, options]) => options?.method === 'PATCH')).toBe(false);
  expect(screen.queryByRole('heading', { name: 'Chưa xác nhận thay đổi' })).not.toBeInTheDocument();
  fireEvent.change(birthDate, { target: { value: vietnamDate().split('-').reverse().join('/') } });
  expect(save).toBeEnabled();
  expect(screen.queryByText('Ngày sinh không thể là ngày trong tương lai.')).not.toBeInTheDocument();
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
    expect(screen.queryByRole('heading', { name: 'Cập nhật email và số điện thoại' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thay đổi Email/SĐT' })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Xác minh OTP' })).not.toBeInTheDocument();
  } finally {
    view.unmount();
    if (descriptor) Object.defineProperty(window, 'matchMedia', descriptor);
    else Reflect.deleteProperty(window, 'matchMedia');
  }
});

test('verifies a changed email in the personal profile and refreshes its masked text', async () => {
  let contacts = initialProfile.contacts;
  const contactApi = {
    getContacts: async () => [{ id: 'contact-1', channel: 'EMAIL', value: 'l•••@example.test', state: 'VERIFIED', verifiedAt: contacts[0].verifiedAt }],
    requestContactOtp: jest.fn(async () => ({ challengeId: 'challenge-1', expiresInSeconds: 300, resendAfterSeconds: 60 })),
    verifyContact: jest.fn(async () => {
      contacts = [{ ...contacts[0], maskedValue: 'n•••@example.test' }];
      return { verified: true };
    })
  };
  renderProfile(async () => ({ data: { ...initialProfile, contacts }, meta: { schemaVersion: 1 } }), undefined, contactApi);
  await screen.findByText('l•••@example.test');
  fireEvent.click(await screen.findByRole('button', { name: 'Thay đổi Email/SĐT' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Đổi email' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'new@example.test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi mã xác minh' }));
  await waitFor(() => expect(contactApi.requestContactOtp).toHaveBeenCalledWith({ channel: 'EMAIL', contact: 'new@example.test' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Mã OTP gồm 6 chữ số' }), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xác minh và lưu' }));
  await waitFor(() => expect(contactApi.verifyContact).toHaveBeenCalled());
  expect(await screen.findByText('n•••@example.test')).toBeVisible();
});

test('UC-11 Customer edits birth date and gender without changing emergency contact', async () => {
  let current = { ...initialProfile, birthDate: '1998-04-12', gender: 'MALE' };
  const api = jest.fn(async (_path, options = {}) => {
    if (options.method === 'PATCH') current = { ...current, ...options.body, version: 1 };
    return { data: current, meta: { schemaVersion: 1 } };
  });
  renderProfile(api);
  const date = await screen.findByLabelText('Ngày sinh');
  const gender = screen.getByLabelText('Giới tính');
  const save = screen.getByRole('button', { name: 'Lưu thay đổi' });
  expect(date).toHaveValue('12/04/1998');
  expect(gender).toHaveValue('MALE');
  fireEvent.change(gender, { target: { value: 'FEMALE' } });
  fireEvent.change(date, { target: { value: '31/02/2000' } });
  expect(save).toBeDisabled();
  fireEvent.change(date, { target: { value: '29/02/2000' } });
  fireEvent.click(save);
  expect(await screen.findByText('Thay đổi của bạn đã được lưu.')).toBeVisible();
  expect(api).toHaveBeenCalledWith('/me/profile', {
    method: 'PATCH', body: { birthDate: '2000-02-29', gender: 'FEMALE', expectedVersion: 0 }
  });
});

test('UC-11 edits emergency contact while keeping contact updates in Contact & Security', async () => {
  let current = { ...initialProfile, emergencyContact: { name: 'Mai Lan', phone: '0912345678', relationship: 'PARENT' } };
  const apiRequest = jest.fn(async (_path, options = {}) => {
    if (options.method === 'PATCH') current = { ...current, ...options.body, version: 1 };
    return { data: current, meta: { schemaVersion: 1 } };
  });
  const contactApi = { getContacts: async () => [
    { id: 'email-1', channel: 'EMAIL', value: 'l•••@example.test', state: 'VERIFIED' },
    { id: 'phone-1', channel: 'PHONE', value: '••••••••5678', state: 'VERIFIED' }
  ] };
  renderProfile(apiRequest, undefined, contactApi);

  expect(await screen.findByRole('heading', { name: 'Liên hệ & bảo mật' })).toBeVisible();
  expect(screen.getByLabelText('Ngày sinh')).toBeVisible();
  expect(screen.getByLabelText('Giới tính')).toBeVisible();
  expect(screen.getByRole('textbox', { name: 'Số điện thoại' })).toHaveValue('0912345678');
  fireEvent.change(screen.getByRole('textbox', { name: 'Số điện thoại' }), { target: { value: '0987654321' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));

  await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/me/profile', {
    method: 'PATCH', body: { emergencyContact: { name: 'Mai Lan', phone: '0987654321', relationship: 'PARENT' }, expectedVersion: 0 }
  }));
  expect(screen.getByRole('button', { name: 'Thay đổi Email/SĐT' })).toBeVisible();
});

test('validates emergency contact fields and preserves the draft until corrected or cancelled', async () => {
  const apiRequest = jest.fn(async () => ({ data: initialProfile, meta: { schemaVersion: 1 } }));
  renderProfile(apiRequest);
  const phone = await screen.findByRole('textbox', { name: 'Số điện thoại' });
  const family = screen.getByRole('textbox', { name: 'Họ và tên đệm' });
  fireEvent.change(family, { target: { value: 'Nguyễn' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Họ tên' }), { target: { value: 'Mai Lan' } });
  fireEvent.change(phone, { target: { value: '123' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Mối quan hệ' }), { target: { value: 'PARENT' } });
  expect(screen.getByText('Vui lòng nhập số điện thoại hợp lệ (10 số, bắt đầu bằng 0).')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Lưu thay đổi' })).toBeDisabled();
  expect(apiRequest.mock.calls.some(([, options]) => options?.method === 'PATCH')).toBe(false);

  fireEvent.click(screen.getByRole('button', { name: 'Hủy' }));
  expect(family).toHaveValue('Linh');
  expect(screen.getByRole('textbox', { name: 'Họ tên' })).toHaveValue('');
  expect(phone).toHaveValue('');
  expect(screen.getByRole('combobox', { name: 'Mối quan hệ' })).toHaveValue('');
  expect(screen.queryByText('Vui lòng nhập số điện thoại hợp lệ (10 số, bắt đầu bằng 0).')).not.toBeInTheDocument();
});

test('keeps a valid emergency contact draft after a recoverable server error', async () => {
  const failure = Object.assign(new Error('invalid profile'), { status: 422, code: 'VALIDATION_FAILED' });
  const apiRequest = jest.fn(async (_path, options = {}) => {
    if (options.method === 'PATCH') throw failure;
    return { data: initialProfile, meta: { schemaVersion: 1 } };
  });
  renderProfile(apiRequest);
  fireEvent.change(await screen.findByRole('textbox', { name: 'Họ tên' }), { target: { value: 'Mai Lan' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Số điện thoại' }), { target: { value: '0912345678' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Mối quan hệ' }), { target: { value: 'PARENT' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));

  expect(await screen.findByRole('heading', { name: 'Chưa xác nhận thay đổi' })).toBeVisible();
  expect(screen.getByRole('textbox', { name: 'Họ tên' })).toHaveValue('Mai Lan');
  expect(screen.getByRole('textbox', { name: 'Số điện thoại' })).toHaveValue('0912345678');
  expect(screen.getByRole('combobox', { name: 'Mối quan hệ' })).toHaveValue('PARENT');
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
  fireEvent.change(screen.getByLabelText('Ngày sinh'), { target: { value: '29/02/2000' } });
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
  expect(section.querySelector('[data-tier-icon="SILVER"]')).toBeVisible();
  expect(section.querySelector('[data-tier-icon="MEMBER"]')).toBeVisible();
  expect(section.querySelector('[data-tier-icon="GOLD"]')).toBeVisible();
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

  const nameInput = await screen.findByRole('textbox', { name: 'Họ tên' });
  const phoneInput = screen.getByRole('textbox', { name: 'Số điện thoại' });
  const relSelect = screen.getByRole('combobox', { name: 'Mối quan hệ' });

  expect(screen.getByRole('option', { name: 'Bố/Mẹ' })).toHaveValue('PARENT');
  expect(phoneInput).toHaveAttribute('maxlength', '10');
  fireEvent.change(nameInput, { target: { value: 'Nguyễn An' } });
  expect(screen.getByRole('button', { name: 'Lưu thay đổi' })).toBeDisabled();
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
  const relSelect = await screen.findByRole('combobox', { name: 'Mối quan hệ' });
  expect(relSelect).toHaveValue('FAMILY');
  expect(screen.getByRole('option', { name: 'Người thân' })).toBeInTheDocument();
  view.unmount();

  renderProfile(
    async () => ({ data: initialProfile, meta: { schemaVersion: 1 } }),
    { status: 'authenticated', user: { roles: ['STAFF'] } }
  );
  expect(await screen.findByRole('textbox', { name: 'Họ tên' })).toBeVisible();
  expect(screen.queryByRole('combobox', { name: 'Mối quan hệ' })).not.toBeInTheDocument();
});
