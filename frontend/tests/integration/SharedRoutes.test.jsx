import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route } from 'react-router-dom';
import { App } from '../../src/app/App.jsx';
import { registrationPolicyReadiness } from '../../src/contexts/PublicPolicyContext.jsx';
import { sitterApplicationApi } from '../../src/services/sitter-application-api.js';

jest.mock('../../src/services/sitter-application-api.js', () => ({
  ...jest.requireActual('../../src/services/sitter-application-api.js'),
  sitterApplicationApi: { loadIntake: jest.fn(async () => ({ data: { uploadsAvailable: true, application: null } })) }
}));

jest.mock('../../src/services/customer-registration-api.js', () => ({
  ...jest.requireActual('../../src/services/customer-registration-api.js'),
  customerRegistrationApi: {
    requestOtp: jest.fn(async () => ({ challengeId: 'synthetic-challenge', expiresInSeconds: 300, resendAfterSeconds: 60, maskedContact: 'h****@example.test' })),
    verifyAndRegister: jest.fn()
  }
}));

const unresolved = { resolve: () => new Promise(() => {}) };
function fillRegistrationUntilContact() {
  fireEvent.change(screen.getByLabelText('Họ và tên đệm'), { target: { value: 'Nguyễn Văn' } });
  fireEvent.change(screen.getByLabelText('Tên'), { target: { value: 'A' } });
  fireEvent.change(screen.getByLabelText('Ngày sinh'), { target: { value: '05/09/1995' } });
  fireEvent.change(screen.getByLabelText('Giới tính'), { target: { value: 'OTHER' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'hello@example.test' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Số điện thoại' }), { target: { value: '0912345678' } });
}
async function reachRegistrationOtpPhase() {
  fillRegistrationUntilContact();
  fireEvent.click(screen.getByRole('button', { name: 'Gửi mã OTP' }));
  await screen.findByRole('textbox', { name: 'Mã OTP gồm 6 chữ số' });
}
function show(path, props = {}) {
  return render(<MemoryRouter initialEntries={[path]}><App sessionAdapter={unresolved} {...props} /></MemoryRouter>);
}

test.each(['/policies', '/policies/terms', '/policies/privacy/draft-v1'])('public policy deep link %s remains reachable with unresolved session', path => {
  show(path);
  expect(screen.getByText(/Chưa có phiên bản được phê duyệt để công khai|Hiện chưa có chính sách nào được phê duyệt/)).toBeVisible();
  expect(screen.queryByText('Không tìm thấy trang')).not.toBeInTheDocument();
});

test('P45 fragment replaces fallback inside the actual App router and remains public', () => {
  show('/policies/terms/v1', { publicPolicyRouteElements: <>
    <Route path="policies" element={<h1>Synthetic policy index</h1>} />
    <Route path="policies/:slug/:version" element={<h1>Synthetic approved article</h1>} />
  </> });
  expect(screen.getByRole('heading', { name: 'Synthetic approved article' })).toBeVisible();
  expect(screen.getAllByRole('banner')).toHaveLength(1);
  expect(screen.getAllByRole('contentinfo')).toHaveLength(1);
  expect(screen.getAllByRole('main')).toHaveLength(1);
  expect(screen.queryByText('Chính sách chưa được xuất bản')).not.toBeInTheDocument();
});

test('published policy routes remain reachable after an operational session resolves', async () => {
  show('/policies/terms', { sessionAdapter: { resolve: async () => ({ status: 'authenticated',
    user: { id: 'synthetic-admin', displayName: 'Synthetic Admin', roles: ['ADMIN'] } }) } });
  expect(await screen.findByRole('button', { name: /Tài khoản/i })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Chính sách chưa được xuất bản' })).toBeVisible();
});

test('account uses the merged P48 shell with only registered destinations', async () => {
  show('/account', { sessionAdapter: { resolve: async () => ({ status: 'authenticated',
    user: { id: 'synthetic-admin', displayName: 'Synthetic Admin', roles: ['ADMIN'] } }) } });
  const navigation = await screen.findByRole('navigation', { name: 'Điều hướng quản trị' });
  expect(navigation).toBeVisible();
  fireEvent.click(within(navigation).getByRole('button', { name: 'Đặt lịch & dịch vụ', exact: true }));
  expect(screen.getByRole('link', { name: 'Dịch vụ và giá', exact: true })).toHaveAttribute('href', '/admin/services');
  expect(screen.queryByRole('navigation', { name: 'Điều hướng chính' })).not.toBeInTheDocument();
});

test.each([
  ['ADMIN', 'Điều hướng quản trị'],
  ['STAFF', 'Điều hướng nhân viên']
])('PR581 merge keeps incident and UC79 work navigation for %s', async (role, name) => {
  show('/account', { sessionAdapter: { resolve: async () => ({
    status: 'authenticated', user: { id: 'synthetic-' + role.toLowerCase(), roles: [role] }
  }) } });
  const navigation = within(await screen.findByRole('navigation', { name }));
  if (role === 'ADMIN') {
    fireEvent.click(navigation.getByRole('button', { name: 'Đặt lịch & dịch vụ' }));
    for (const [label, path] of [
      ['Đặt dịch vụ tại quầy', '/sale-staff/counter-booking'],
      ['Tất cả lịch đặt', '/staff/bookings'],
      ['Lịch tại cửa hàng', '/staff/grooming']
    ]) {
      expect(navigation.getByRole('link', { name: label })).toHaveAttribute('href', path);
    }
    fireEvent.click(navigation.getByRole('button', { name: 'Điều phối & vận hành' }));
    for (const [label, path] of [
      ['Điều phối buổi chăm sóc', '/staff/dispatch'],
      ['Phân tích & xếp hạng Sitter', '/admin/sitter-ranking'],
      ['Duyệt đơn nghỉ', '/staff/day-off-requests'],
      ['Sự cố', '/incidents']
    ]) {
      expect(navigation.getByRole('link', { name: label })).toHaveAttribute('href', path);
    }
    fireEvent.click(navigation.getByRole('button', { name: 'Chất lượng & phản hồi' }));
    expect(navigation.getByRole('link', { name: 'Đánh giá & chất lượng' })).toHaveAttribute('href', '/admin/product-ratings');
    fireEvent.click(navigation.getByRole('button', { name: 'Tài chính' }));
    expect(navigation.getByRole('link', { name: 'Hóa đơn & chứng từ' })).toHaveAttribute('href', '/admin/billing-documents');
  } else {
    for (const [label, path] of [
      ['Điều phối buổi chăm sóc', '/staff/dispatch'],
      ['Duyệt đơn nghỉ', '/staff/day-off-requests'],
      ['Lịch tại cửa hàng', '/staff/grooming'],
      ['Đánh giá dịch vụ & Sitter', '/staff/reviews'],
      ['Hóa đơn & chứng từ', '/admin/billing-documents'],
      ['Sự cố', '/incidents']
    ]) {
      expect(navigation.getByRole('link', { name: label })).toHaveAttribute('href', path);
    }
  }
});

test('default registration cannot accept unpublished policies or send registration', () => {
  show('/register');
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  fillRegistrationUntilContact();
  expect(screen.getByRole('status')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Gửi mã OTP' })).toBeDisabled();
  fireEvent.submit(screen.getByRole('button', { name: 'Gửi mã OTP' }).closest('form'));
  expect(screen.getByRole('alert')).toHaveTextContent('Chính sách chưa sẵn sàng');
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'Mã OTP gồm 6 chữ số' })).not.toBeInTheDocument();
});

test.each(['/admin/services', '/admin/service-prices', '/admin/system-settings', '/admin/sitter-applications',
  '/admin/sitter-applications/id', '/account/addresses', '/sitter/availability'])('merged page %s is guarded before page API access', async path => {
  show(path, { sessionAdapter: { resolve: async () => ({ status: 'authenticated', user: { role: 'STAFF' } }) } });
  expect(await screen.findByRole('heading', { name: 'Không có quyền truy cập' })).toBeVisible();
});

test.each(['CUSTOMER', 'PET_SITTER', 'SALE_STAFF'])('UC-86 Incident List /incidents shows MSG15 for %s', async role => {
  show('/incidents', { sessionAdapter: { resolve: async () => ({ status: 'authenticated', user: { id: 'u-' + role, roles: [role] } }) } });
  expect(await screen.findByRole('heading', { name: 'Không có quyền truy cập' })).toBeVisible();
  expect(screen.getByText('Bạn không có quyền mở trang này.')).toBeVisible();
});

test('policy metadata must be approved, effective, unexpired and unambiguous', () => {
  const now = Date.parse('2026-10-14T00:00:00Z');
  const approved = ['terms', 'privacy'].map(slug => ({ slug, versionId: `${slug}-v1`, status: 'APPROVED',
    effectiveAt: '2026-10-01T00:00:00Z', approvedAt: '2026-09-30T00:00:00Z' }));
  expect(registrationPolicyReadiness(approved, now).ready).toBe(true);
  for (const patch of [{ status: 'DRAFT' }, { effectiveAt: '2027-01-01T00:00:00Z' },
    { approvedAt: 'invalid' }, { expiresAt: '2026-10-14T00:00:00Z' }, { versionId: '' }]) {
    expect(registrationPolicyReadiness([{ ...approved[0], ...patch }, approved[1]], now).ready).toBe(false);
  }
  expect(registrationPolicyReadiness([approved[0]], now).ready).toBe(false);
  expect(registrationPolicyReadiness([...approved, { ...approved[0], versionId: 'other' }], now).ready).toBe(false);
});

test('a newly published version requires consent again instead of reusing the old checkbox', async () => {
  const policies = ['terms', 'privacy'].map(slug => ({ slug, versionId: `${slug}-v1`, status: 'APPROVED',
    effectiveAt: '2020-01-01T00:00:00Z', approvedAt: '2020-01-01T00:00:00Z' }));
  const view = show('/register', { registrationPolicies: policies });
  await reachRegistrationOtpPhase();
  fireEvent.click(screen.getByRole('checkbox'));
  expect(screen.getByRole('checkbox')).toBeChecked();
  view.rerender(<MemoryRouter initialEntries={['/register']}><App sessionAdapter={unresolved}
    registrationPolicies={[{ ...policies[0], versionId: 'terms-v2' }, policies[1]]} /></MemoryRouter>);
  expect(screen.getByRole('checkbox')).not.toBeChecked();
});

test('policy expiry is checked on forced submit even without a metadata refresh', async () => {
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-14T00:00:00Z'));
  try {
    const policies = ['terms', 'privacy'].map(slug => ({ slug, versionId: `${slug}-v1`, status: 'APPROVED',
      effectiveAt: '2020-01-01T00:00:00Z', approvedAt: '2020-01-01T00:00:00Z', expiresAt: '2026-10-14T00:01:00Z' }));
    show('/register', { registrationPolicies: policies });
    await reachRegistrationOtpPhase();
    expect(screen.getByRole('checkbox')).toBeEnabled();
    clock.mockReturnValue(Date.parse('2026-10-14T00:01:00Z'));
    fireEvent.submit(screen.getByRole('button', { name: 'Hoàn tất đăng ký' }).closest('form'));
    expect(screen.getByRole('alert')).toHaveTextContent('Chính sách chưa sẵn sàng');
  } finally { clock.mockRestore(); }
});


test('tracking deep link waits for session before exposing private application or optional guest verification', () => {
  show('/sitter/application-status');
  expect(screen.getByRole('status')).toHaveTextContent('Đang kiểm tra phiên đăng nhập');
  expect(screen.queryByRole('textbox', { name: /Mã hồ sơ/ })).not.toBeInTheDocument();
  expect(screen.queryByText('Không tìm thấy trang')).not.toBeInTheDocument();
});


test('actual Customer profile route loads its runtime API and appears in role navigation', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({
    meta: { schemaVersion: 1 }, data: { id: 'aaaaaaaaaaaaaaaaaaaaaaaa', displayName: 'Runtime Customer',
      version: 0, contacts: [], createdAt: '2026-10-14T00:00:00Z', updatedAt: '2026-10-14T00:00:00Z' }
  }) }));
  try {
    show('/account/profile', { sessionAdapter: { resolve: async () => ({ status: 'authenticated',
      user: { id: 'aaaaaaaaaaaaaaaaaaaaaaaa', displayName: 'Runtime Customer', roles: ['CUSTOMER'] } }),
      getCsrfToken: () => 'synthetic-csrf' } });
    expect(await screen.findByRole('heading', { name: 'Thông tin cá nhân' })).toBeVisible();
    expect(await screen.findByRole('textbox', { name: 'Họ và tên đệm' })).toHaveValue('Runtime');
    expect(screen.getByRole('textbox', { name: 'Tên' })).toHaveValue('Customer');
    expect(screen.getByRole('link', { name: 'Hồ sơ', exact: true })).toHaveAttribute('href', '/account/profile');
    expect(globalThis.fetch).toHaveBeenCalledWith('/api/v1/me/profile', expect.objectContaining({ credentials: 'same-origin' }));
  } finally { globalThis.fetch = original; }
});


test.each(['/register', '/sitter/apply'])('guest registration entry %s keeps PawWorld header, footer and role choices', async path => {
  show(path, { sessionAdapter: { resolve: async () => ({ status: 'guest' }) } });
  expect(screen.getByRole('navigation', { name: 'Điều hướng chính' })).toBeVisible();
  expect(screen.getAllByRole('navigation', { name: 'Điều hướng chính' })).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Khách hàng', exact: true })).toHaveAttribute('aria-pressed', String(path === '/register'));
  expect(screen.getByRole('button', { name: 'Pet Sitter', exact: true })).toHaveAttribute('aria-pressed', String(path === '/sitter/apply'));
  expect(screen.getByRole('contentinfo', { name: 'Paw World Care' })).toBeVisible();
  if (path === '/sitter/apply') {
    expect(await screen.findByRole('heading', { name: 'Kể chúng mình nghe về bạn' })).toBeVisible();
    expect(screen.getByLabelText(/^Email/)).toBeVisible();
    expect(screen.getByLabelText(/^Số điện thoại/)).toBeVisible();
    expect(sitterApplicationApi.loadIntake).toHaveBeenCalled();
    expect(screen.getByText(/Bạn có thể ứng tuyển khi chưa có tài khoản/)).toBeVisible();
  }

  fireEvent.click(screen.getByRole('button', { name: 'Khách hàng', exact: true }));
  expect(await screen.findByRole('navigation', { name: 'Các bước đăng ký' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Khách hàng', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByRole('heading', { name: 'Kể chúng mình nghe về bạn' })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Pet Sitter', exact: true }));
  expect(await screen.findByRole('heading', { name: 'Kể chúng mình nghe về bạn' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Pet Sitter', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getAllByRole('navigation', { name: 'Điều hướng chính' })).toHaveLength(1);
  expect(screen.getAllByRole('contentinfo', { name: 'Paw World Care' })).toHaveLength(1);
  expect(screen.getByRole('navigation', { name: 'Điều hướng chính' })).toBeVisible();
});
