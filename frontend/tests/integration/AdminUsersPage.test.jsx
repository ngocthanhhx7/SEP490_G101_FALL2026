import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AdminUsersPage } from '../../src/pages/admin/AdminUsersPage.jsx';
import { App } from '../../src/app/App.jsx';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';

const { HTMLDialogElement } = window;
const admin = { id: '507f1f77bcf86cd799439001', displayName: 'Nguyễn Admin', roles: ['ADMIN'] };
const userRecord = {
  id: '507f1f77bcf86cd799439011', displayName: 'Lê Minh An', roles: ['CUSTOMER'], state: 'ACTIVE', version: 0,
  createdAt: '2026-10-01T08:00:00.000Z', updatedAt: '2026-10-01T08:00:00.000Z',
  contacts: [{ channel: 'EMAIL', maskedValue: 'm•••@example.test' }]
};

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = jest.fn(function () { this.setAttribute('open', ''); });
  HTMLDialogElement.prototype.close = jest.fn(function () { this.removeAttribute('open'); });
});

test.each(['PET_SITTER', 'STAFF', 'SALE_STAFF'])('Admin saves a corrected %s name from details', async role => {
  let record = { ...userRecord, fullName: userRecord.displayName, roles: [role] };
  const api = jest.fn(async (path, options = {}) => {
    if (path.endsWith('/name-corrections')) {
      const { fullName, expectedVersion } = options.body;
      record = { ...record, displayName: fullName, fullName, version: expectedVersion + 1 };
      return { status: 200, data: { userId: record.id, fullName, version: record.version } };
    }
    return { status: 200, data: path.startsWith('/users?') ? { users: [record], nextCursor: null } : record };
  });
  renderPage(api);
  fireEvent.click(await screen.findByRole('button', { name: 'Xem chi tiết Lê Minh An' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Chi tiết tài khoản' }));
  const field = await dialog.findByRole('textbox', { name: 'Họ tên' });
  const save = dialog.getByRole('button', { name: 'Lưu họ tên' });
  for (const invalid of [' ', 'Á', 'Á'.repeat(51), 'An 2', 'An!']) {
    fireEvent.change(field, { target: { value: invalid } });
    fireEvent.click(save);
    expect(field).toHaveAccessibleDescription('Họ tên phải có từ 2 đến 50 chữ cái và khoảng trắng.');
  }
  expect(api.mock.calls.filter(([path]) => path.endsWith('/name-corrections'))).toHaveLength(0);
  fireEvent.change(field, { target: { value: 'Án' } });
  fireEvent.click(save);
  const dismissToast = await dialog.findByRole('button', { name: 'Đóng thông báo' });
  expect(dismissToast.closest('.pwc-toast')).toHaveTextContent('Đã lưu thay đổi.');
  expect(await dialog.findByDisplayValue('Án')).toBeVisible();
  fireEvent.click(dismissToast);
  expect(dialog.queryByText('Đã lưu thay đổi.')).not.toBeInTheDocument();
  await screen.findByRole('button', { name: 'Xem chi tiết Án' });
  fireEvent.change(dialog.getByRole('textbox', { name: 'Họ tên' }), { target: { value: 'Á'.repeat(50) } });
  fireEvent.click(dialog.getByRole('button', { name: 'Lưu họ tên' }));
  await waitFor(() => expect(api).toHaveBeenCalledWith(`/users/${userRecord.id}/name-corrections`, {
    method: 'POST', body: { fullName: 'Á'.repeat(50), expectedVersion: 1 }
  }));
});

test.each(['CUSTOMER', 'ADMIN'])('Admin sees a read-only %s name', async role => {
  const record = { ...userRecord, roles: [role] };
  renderPage(async path => ({ status: 200, data: path.startsWith('/users?') ? { users: [record], nextCursor: null } : record }));
  fireEvent.click(await screen.findByRole('button', { name: 'Xem chi tiết Lê Minh An' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Chi tiết tài khoản' }));
  expect(await dialog.findByRole('textbox', { name: 'Họ tên' })).toHaveAttribute('readonly');
  expect(dialog.queryByRole('button', { name: 'Lưu họ tên' })).not.toBeInTheDocument();
});

test('changes roles from details only after confirmation and refreshes acknowledged roles', async () => {
  let roles = ['CUSTOMER'], version = 0;
  const api = jest.fn(async (path, options = {}) => {
    if (path.endsWith('/role-decisions')) { roles = options.body.roles; version++; return { status: 200, data: { userId: userRecord.id, roles, version } }; }
    if (path.startsWith('/users?')) return { status: 200, data: { users: [{ ...userRecord, roles, version }], nextCursor: null } };
    return { status: 200, data: { ...userRecord, roles, version } };
  });
  renderPage(api);
  fireEvent.click(await screen.findByRole('button', { name: 'Xem chi tiết Lê Minh An' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Đổi vai trò' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Đổi vai trò' }));
  expect(dialog.getByRole('radio', { name: 'Pet sitter' })).toBeDisabled();
  fireEvent.click(dialog.getByRole('radio', { name: 'Nhân viên' }));
  expect(dialog.getByRole('radio', { name: 'Nhân viên' })).toBeChecked();
  expect(dialog.getByRole('radio', { name: 'Khách hàng' })).not.toBeChecked();
  expect(dialog.queryByRole('checkbox')).not.toBeInTheDocument();
  fireEvent.change(dialog.getByLabelText(/^Lý do đổi vai trò/), { target: { value: 'Phân công hỗ trợ vận hành' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Tiếp tục' }));
  expect(api.mock.calls.filter(([path]) => path.endsWith('/role-decisions'))).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thay đổi' }));
  await screen.findByText('Đã cập nhật vai trò');
  expect(screen.queryByRole('dialog', { name: 'Chi tiết tài khoản' })).not.toBeInTheDocument();
  expect(api).toHaveBeenCalledWith(`/users/${userRecord.id}/role-decisions`, { method: 'POST', body: { roles: ['STAFF'], expectedVersion: 0, reason: 'Phân công hỗ trợ vận hành' } });
});

test('a pending lock closes the details dialog so the admin can reload the account state', async () => {
  const api = jest.fn(async path => {
    if (path.endsWith('/lock-decisions')) return { status: 202, pending: true };
    return { status: 200, data: path.startsWith('/users?') ? { users: [userRecord], nextCursor: null } : userRecord };
  });
  renderPage(api);
  fireEvent.click(await screen.findByRole('button', { name: 'Xem chi tiết Lê Minh An' }));
  const details = within(await screen.findByRole('dialog', { name: 'Chi tiết tài khoản' }));
  fireEvent.click(await details.findByRole('button', { name: 'Khóa tài khoản' }));
  const confirmation = within(screen.getByRole('alertdialog', { name: 'Xác nhận khóa tài khoản' }));
  fireEvent.change(confirmation.getByLabelText(/Lý do quyết định/), { target: { value: 'Kiểm tra trạng thái' } });
  fireEvent.click(confirmation.getByRole('button', { name: 'Khóa tài khoản' }));

  const reload = await screen.findByRole('button', { name: 'Tải lại trạng thái' });
  expect(screen.queryByRole('dialog', { name: 'Chi tiết tài khoản' })).not.toBeInTheDocument();
  fireEvent.click(reload);
  await waitFor(() => expect(api.mock.calls.filter(([path]) => path.startsWith('/users?'))).toHaveLength(2));
  expect(api.mock.calls.filter(([path]) => path.endsWith('/lock-decisions'))).toHaveLength(1);
});

test('uncertain role responses require reload and never show success or resubmit', async () => {
  const api = jest.fn(async path => {
    if (path.endsWith('/role-decisions')) throw { code: 'TIMEOUT' };
    return { status: 200, data: path.startsWith('/users?') ? { users: [userRecord], nextCursor: null } : userRecord };
  });
  renderPage(api);
  fireEvent.click(await screen.findByRole('button', { name: 'Xem chi tiết Lê Minh An' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Đổi vai trò' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Nhân viên' }));
  fireEvent.change(screen.getByLabelText(/^Lý do đổi vai trò/), { target: { value: 'Synthetic reason' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thay đổi' }));
  await screen.findByText(/Chưa xác nhận được kết quả/);
  expect(screen.queryByText('Đã cập nhật vai trò')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Xác nhận thay đổi' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Tải lại trạng thái' })).toBeVisible();
});

function renderPage(apiRequest, adapter = { resolve: async () => ({ status: 'authenticated', user: admin }) }) {
  return render(<MemoryRouter><SessionProvider adapter={adapter}>
    <AdminUsersPage apiRequest={apiRequest} />
  </SessionProvider></MemoryRouter>);
}

test('Pet sitter keeps one read-only role and directs administration to the approved application workflow', async () => {
  const sitter = { ...userRecord, roles: ['PET_SITTER'] };
  const api = jest.fn(async path => ({ status: 200, data: path.startsWith('/users?') ? { users: [sitter], nextCursor: null } : sitter }));
  renderPage(api);
  fireEvent.click(await screen.findByRole('button', { name: 'Xem chi tiết Lê Minh An' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Đổi vai trò' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Đổi vai trò' }));
  expect(dialog.getByRole('radio', { name: 'Pet sitter' })).toBeChecked();
  for (const radio of dialog.getAllByRole('radio')) expect(radio).toBeDisabled();
  expect(dialog.getByRole('link', { name: 'xét hồ sơ ứng tuyển' })).toHaveAttribute('href', '/admin/sitter-applications');
  expect(dialog.queryByRole('button', { name: 'Tiếp tục' })).not.toBeInTheDocument();
  fireEvent.submit(document.getElementById('admin-role-decision'));
  expect(api.mock.calls.some(([path]) => path.endsWith('/role-decisions'))).toBe(false);
});

test('legacy mixed-role data is flagged for reload rather than silently selecting a privileged role', async () => {
  const malformed = { ...userRecord, roles: ['CUSTOMER', 'ADMIN'] };
  const api = jest.fn(async path => ({ status: 200, data: path.startsWith('/users?') ? { users: [malformed], nextCursor: null } : malformed }));
  renderPage(api);
  expect(await screen.findByText('Cần kiểm tra vai trò')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết Lê Minh An' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Đổi vai trò' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Đổi vai trò' }));
  expect(dialog.getByRole('button', { name: 'Tải lại trạng thái' })).toBeVisible();
  expect(dialog.queryByRole('button', { name: 'Tiếp tục' })).not.toBeInTheDocument();
  expect(dialog.getAllByRole('radio').filter(radio => radio.checked)).toHaveLength(0);
});

test('Admin account screen loads the server projection and exposes its personal account/logout dropdown on hover', async () => {
  const apiRequest = jest.fn(async () => ({ data: { users: [userRecord], nextCursor: null }, status: 200 }));
  const logout = jest.fn(async () => {});
  renderPage(apiRequest, { resolve: async () => ({ status: 'authenticated', user: admin }), logout });

  expect(await screen.findByRole('heading', { name: 'Quản lý tài khoản' })).toBeVisible();
  expect(await screen.findByText('Lê Minh An')).toBeVisible();
  expect(screen.getByText('m•••@example.test')).toBeVisible();
  expect(apiRequest).toHaveBeenCalledWith('/users?limit=20', expect.objectContaining({ signal: expect.anything() }));

  const accountMenu = document.querySelector('.admin-account-menu');
  fireEvent.pointerEnter(accountMenu);
  const accountLink = screen.getAllByRole('link', { name: 'Quản lý tài khoản' })[0];
  expect(accountLink).toHaveAttribute('href', '/account');
  expect(screen.getByRole('button', { name: 'Mở tùy chọn tài khoản' })).toHaveAttribute('aria-expanded', 'true');
  fireEvent.pointerLeave(accountMenu);
  fireEvent.focus(screen.getByRole('button', { name: 'Mở tùy chọn tài khoản' }));
  expect(screen.getByRole('button', { name: 'Mở tùy chọn tài khoản' })).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Đăng xuất' }));
  await waitFor(() => expect(logout).toHaveBeenCalledTimes(1));
});

test.each([
  ['empty', async () => ({ data: { users: [], nextCursor: null }, status: 200 }), 'Chưa có tài khoản phù hợp'],
  ['pending', async () => ({ data: { users: [], nextCursor: null }, status: 202, pending: true }), 'Danh sách chưa có phản hồi hoàn tất.'],
  ['forbidden', async () => { throw { status: 403, code: 'FORBIDDEN' }; }, 'Chỉ quản trị viên được xem danh sách tài khoản.'],
  ['error', async () => { throw { code: 'NETWORK_ERROR' }; }, 'Không thể kết nối máy chủ. Kiểm tra kết nối rồi thử tải lại.']
])('renders the %s account list state without claiming a result', async (_state, apiRequest, message) => {
  renderPage(jest.fn(apiRequest));
  expect(await screen.findByText(message)).toBeVisible();
});

test('shows loading, then follows and returns through opaque server pages', async () => {
  let releaseFirst;
  const firstResponse = new Promise(resolve => { releaseFirst = resolve; });
  const apiRequest = jest.fn()
    .mockImplementationOnce(() => firstResponse)
    .mockResolvedValueOnce({ data: { users: [userRecord], nextCursor: null }, status: 200 })
    .mockResolvedValueOnce({ data: { users: [userRecord], nextCursor: 'next-page-token' }, status: 200 });
  renderPage(apiRequest);
  expect(screen.getByRole('status', { name: 'Đang tải danh sách' })).toBeVisible();
  releaseFirst({ data: { users: [userRecord], nextCursor: 'next-page-token' }, status: 200 });
  await screen.findByText('Lê Minh An');
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp theo' }));
  await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/users?limit=20&cursor=next-page-token', expect.anything()));
  await screen.findByText('Trang 2');
  fireEvent.click(screen.getByRole('button', { name: 'Trước' }));
  await screen.findByText('Trang 1');
  expect(apiRequest).toHaveBeenCalledTimes(3);
});

test('Admin filters, opens account details and confirms an audited state change from the server', async () => {
  let state = 'ACTIVE';
  let version = 0;
  const record = () => ({ ...userRecord, state, version });
  const apiRequest = jest.fn(async (path, options = {}) => {
    if (path.startsWith('/users?')) return { data: { users: [record()], nextCursor: null }, status: 200 };
    if (path === `/users/${userRecord.id}`) return { data: record(), status: 200 };
    if (path.endsWith('/lock-decisions') && options.method === 'POST') {
      state = options.body.action === 'LOCK' ? 'LOCKED' : 'ACTIVE';
      version += 1;
      return { data: { userId: userRecord.id, state, version }, status: 200 };
    }
    throw new Error('Unexpected synthetic request');
  });
  renderPage(apiRequest);

  await screen.findByText('Lê Minh An');
  fireEvent.change(screen.getByLabelText('Tìm tài khoản'), { target: { value: 'Le Minh' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tìm kiếm' }));
  await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/users?limit=20&search=Le+Minh', expect.anything()));

  fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết Lê Minh An' }));
  expect(await screen.findByText('99439011')).toBeInTheDocument();
  fireEvent.click(await screen.findByRole('button', { name: 'Khóa tài khoản' }));
  expect(screen.getByRole('alertdialog', { name: 'Xác nhận khóa tài khoản' })).toBeVisible();
  fireEvent.change(await screen.findByLabelText('Lý do quyết định', { exact: false }), { target: { value: 'Yêu cầu kiểm tra' } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Khóa tài khoản' }).at(-1));

  expect(await screen.findByRole('status', { name: 'Đã khóa tài khoản' })).toHaveTextContent('Máy chủ đã xác nhận');
  expect(apiRequest).toHaveBeenCalledWith(`/users/${userRecord.id}/lock-decisions`, {
    method: 'POST', body: { action: 'LOCK', expectedVersion: 0, reason: 'Yêu cầu kiểm tra' }
  });
  await waitFor(() => expect(screen.getAllByText('Đã khóa').length).toBeGreaterThan(0));
});

test('embedded account management preserves a single main landmark and a named section', async () => {
  const apiRequest = jest.fn(async () => ({ data: { users: [], nextCursor: null }, status: 200 }));
  render(<MemoryRouter><SessionProvider adapter={{ resolve: async () => ({ status: 'authenticated', user: admin }) }}>
    <main><AdminUsersPage embedded apiRequest={apiRequest} /></main>
  </SessionProvider></MemoryRouter>);
  expect(await screen.findByRole('region', { name: 'Quản lý tài khoản' })).toBeVisible();
  expect(screen.getAllByRole('main')).toHaveLength(1);
});

test('embedded row menu opens a profile popup and loads private contacts only on reveal', async () => {
  const row = { ...userRecord, hasAvatar: true };
  const contacts = [
    { channel: 'EMAIL', value: 'minh@example.test', verified: true },
    { channel: 'EMAIL', value: 'pwc.test.fixture@gmail.com', verified: false },
    { channel: 'PHONE', value: '+84912345678', verified: true }
  ];
  const apiRequest = jest.fn(async path => {
    if (path.endsWith('/contacts')) return { data: { contacts } };
    if (path.startsWith('/users?')) return { data: { users: [row], nextCursor: null } };
    return { data: { ...row, fullName: 'Lê Minh An', birthDate: '1998-04-07', gender: 'FEMALE' } };
  });
  render(<MemoryRouter><SessionProvider adapter={{ resolve: async () => ({ status: 'authenticated', user: admin }) }}>
    <AdminUsersPage embedded apiRequest={apiRequest} />
  </SessionProvider></MemoryRouter>);

  const avatar = await screen.findByRole('button', { name: 'Mở hồ sơ Lê Minh An' });
  const photo = avatar.querySelector('img');
  expect(photo).toHaveAttribute('src', `/api/v1/avatars/admin/users/${row.id}/content`);
  expect(photo).toHaveAttribute('loading', 'lazy');
  fireEvent.error(photo);
  expect(avatar).toHaveTextContent('LM');
  fireEvent.click(screen.getByRole('button', { name: 'Thao tác Lê Minh An' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Xem chi tiết' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Chi tiết tài khoản' }));
  expect(await dialog.findByText('07/04/1998')).toBeVisible();
  expect(dialog.getByText('Nữ')).toBeVisible();
  expect(dialog.getByText('m•••@example.test')).toBeVisible();
  expect(apiRequest.mock.calls.some(([path]) => path.endsWith('/contacts'))).toBe(false);

  fireEvent.click(dialog.getByRole('button', { name: 'Hiện liên hệ' }));
  expect(await dialog.findByRole('link', { name: 'minh@example.test' })).toHaveAttribute('href', 'mailto:minh@example.test');
  expect(dialog.getByRole('link', { name: '+84912345678' })).toHaveAttribute('href', 'tel:+84912345678');
  const unverifiedEmail = dialog.getByRole('link', { name: 'pwc.test.fixture@gmail.com' });
  expect(within(unverifiedEmail.closest('li')).getByText('Chưa xác minh')).toBeVisible();
  fireEvent.click(dialog.getByRole('button', { name: 'Ẩn liên hệ' }));
  expect(dialog.queryByText('minh@example.test')).not.toBeInTheDocument();
  fireEvent.click(dialog.getByRole('button', { name: 'Đóng' }));
  expect(screen.queryByRole('dialog', { name: 'Chi tiết tài khoản' })).not.toBeInTheDocument();

  fireEvent.click(avatar);
  expect(await screen.findByRole('dialog', { name: 'Chi tiết tài khoản' })).toBeVisible();
  expect(screen.queryByText('minh@example.test')).not.toBeInTheDocument();
});

test('customer and Staff sessions cannot open the Admin route', async () => {
  for (const role of ['CUSTOMER', 'STAFF']) {
    const adapter = { resolve: async () => ({ status: 'authenticated', user: { ...admin, roles: [role] } }) };
    const view = render(<MemoryRouter initialEntries={['/admin/users']}><App sessionAdapter={adapter} /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('không có quyền');
    expect(screen.queryByRole('heading', { name: 'Quản lý tài khoản' })).not.toBeInTheDocument();
    view.unmount();
  }
});

test('IT-N36 hides lock/unlock actions for ADMIN and PET_SITTER in detail dialog and row menu while keeping role change', async () => {
  const selfAdmin = { ...userRecord, id: admin.id, displayName: 'Quản trị hiện tại', roles: ['ADMIN'], state: 'ACTIVE' };
  const otherAdmin = { ...userRecord, id: '65f000000000000000000098', displayName: 'Quản trị khác', roles: ['ADMIN'], state: 'ACTIVE' };
  const sitter = { ...userRecord, id: '65f000000000000000000097', displayName: 'Người chăm thú', roles: ['PET_SITTER'], state: 'ACTIVE' };
  const lockedSitter = { ...userRecord, id: '65f000000000000000000096', displayName: 'Người chăm thú đã khóa', roles: ['PET_SITTER'], state: 'LOCKED' };
  const customer = { ...userRecord, id: '65f000000000000000000095', displayName: 'Khách hàng thử', roles: ['CUSTOMER'], state: 'ACTIVE' };
  const all = [selfAdmin, otherAdmin, sitter, lockedSitter, customer];
  const byId = new Map(all.map(u => [u.id, u]));
  const apiRequest = jest.fn(async path => {
    if (path.startsWith('/users?')) return { status: 200, data: { users: all, nextCursor: null } };
    const id = path.split('/').pop();
    return { status: 200, data: byId.get(id) };
  });

  render(<MemoryRouter><SessionProvider adapter={{ resolve: async () => ({ status: 'authenticated', user: admin }) }}>
    <AdminUsersPage embedded apiRequest={apiRequest} />
  </SessionProvider></MemoryRouter>);

  // Row menu for self Admin: no lock/unlock, no role change
  fireEvent.click(await screen.findByRole('button', { name: 'Thao tác Quản trị hiện tại' }));
  const selfMenu = within(await screen.findByRole('menu', { name: 'Thao tác Quản trị hiện tại' }));
  expect(selfMenu.getByRole('menuitem', { name: 'Xem chi tiết' })).toBeInTheDocument();
  expect(selfMenu.queryByRole('menuitem', { name: 'Khóa tài khoản' })).not.toBeInTheDocument();
  expect(selfMenu.queryByRole('menuitem', { name: 'Đổi vai trò' })).not.toBeInTheDocument();
  fireEvent.keyDown(document, { key: 'Escape' });

  // Row menu for other Admin: no lock/unlock, keeps role change
  fireEvent.click(screen.getByRole('button', { name: 'Thao tác Quản trị khác' }));
  const otherMenu = within(await screen.findByRole('menu', { name: 'Thao tác Quản trị khác' }));
  expect(otherMenu.getByRole('menuitem', { name: 'Đổi vai trò' })).toBeInTheDocument();
  expect(otherMenu.queryByRole('menuitem', { name: 'Khóa tài khoản' })).not.toBeInTheDocument();

  // Detail dialog for other Admin: no lock button, keeps role change button
  fireEvent.click(otherMenu.getByRole('menuitem', { name: 'Xem chi tiết' }));
  const adminDialog = within(await screen.findByRole('dialog', { name: 'Chi tiết tài khoản' }));
  expect(await adminDialog.findByRole('button', { name: 'Đổi vai trò' })).toBeVisible();
  expect(adminDialog.queryByRole('button', { name: 'Khóa tài khoản' })).not.toBeInTheDocument();
  expect(adminDialog.queryByRole('button', { name: 'Mở khóa tài khoản' })).not.toBeInTheDocument();
  fireEvent.click(adminDialog.getByRole('button', { name: 'Đóng' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Chi tiết tài khoản' })).not.toBeInTheDocument());

  // Detail dialog for active & locked Pet Sitter: no lock/unlock button
  fireEvent.click(screen.getByRole('button', { name: 'Mở hồ sơ Người chăm thú' }));
  const sitterDialog = within(await screen.findByRole('dialog', { name: 'Chi tiết tài khoản' }));
  expect(await sitterDialog.findByText('Người chăm thú')).toBeVisible();
  expect(sitterDialog.queryByRole('button', { name: 'Khóa tài khoản' })).not.toBeInTheDocument();
  fireEvent.click(sitterDialog.getByRole('button', { name: 'Đóng' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Chi tiết tài khoản' })).not.toBeInTheDocument());

  fireEvent.click(screen.getByRole('button', { name: 'Mở hồ sơ Người chăm thú đã khóa' }));
  const lockedSitterDialog = within(await screen.findByRole('dialog', { name: 'Chi tiết tài khoản' }));
  expect(await lockedSitterDialog.findByText('Người chăm thú đã khóa')).toBeVisible();
  expect(lockedSitterDialog.queryByRole('button', { name: 'Mở khóa tài khoản' })).not.toBeInTheDocument();
  fireEvent.click(lockedSitterDialog.getByRole('button', { name: 'Đóng' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Chi tiết tài khoản' })).not.toBeInTheDocument());

  // Customer still shows lock action in row menu and detail dialog
  fireEvent.click(screen.getByRole('button', { name: 'Thao tác Khách hàng thử' }));
  const customerMenu = within(await screen.findByRole('menu', { name: 'Thao tác Khách hàng thử' }));
  expect(customerMenu.getByRole('menuitem', { name: 'Khóa tài khoản' })).toBeInTheDocument();
  fireEvent.click(customerMenu.getByRole('menuitem', { name: 'Xem chi tiết' }));
  const customerDialog = within(await screen.findByRole('dialog', { name: 'Chi tiết tài khoản' }));
  expect(await customerDialog.findByRole('button', { name: 'Khóa tài khoản' })).toBeVisible();
});

test('closeDetail cancels pending focus restoration when a row action menu opens before the next animation frame', async () => {
  const scheduled = [];
  const rafSpy = jest.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
    const id = scheduled.length + 1;
    scheduled.push({ id, callback, cancelled: false });
    return id;
  });
  const cafSpy = jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => {
    const entry = scheduled.find(item => item.id === id);
    if (entry) entry.cancelled = true;
  });
  try {
    const customer = { ...userRecord, id: '65f000000000000000000095', displayName: 'Khách hàng thử', roles: ['CUSTOMER'], state: 'ACTIVE' };
    const apiRequest = jest.fn(async path => {
      if (path.startsWith('/users?')) return { status: 200, data: { users: [customer], nextCursor: null } };
      return { status: 200, data: customer };
    });
    render(<MemoryRouter><SessionProvider adapter={{ resolve: async () => ({ status: 'authenticated', user: admin }) }}>
      <AdminUsersPage embedded apiRequest={apiRequest} />
    </SessionProvider></MemoryRouter>);
    const opener = await screen.findByRole('button', { name: 'Mở hồ sơ Khách hàng thử' });
    opener.focus();
    fireEvent.click(opener);
    const detailDialog = within(await screen.findByRole('dialog', { name: 'Chi tiết tài khoản' }));
    expect(await detailDialog.findByText('Khách hàng thử')).toBeVisible();

    // Close detail (queues rAF focus restore), then immediately open row action menu before rAF fires.
    fireEvent.click(detailDialog.getByRole('button', { name: 'Đóng' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Chi tiết tài khoản' })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Thao tác Khách hàng thử' }));
    const menu = await screen.findByRole('menu', { name: 'Thao tác Khách hàng thử' });

    // Even if queued animation frames are drained now, the menu stays open and focused.
    for (const entry of scheduled) {
      if (!entry.cancelled) entry.callback(0);
    }
    expect(menu).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Khóa tài khoản' })).toBeInTheDocument();
  } finally {
    rafSpy.mockRestore();
    cafSpy.mockRestore();
  }
});

test('shows status counts in the existing state selector and filters suspended sitters', async () => {
  const suspendedSitter = {
    ...userRecord,
    id: '507f1f77bcf86cd799439022',
    displayName: 'Nguyễn Sitter Tạm Ngưng',
    roles: ['PET_SITTER'],
    state: 'SUSPENDED'
  };
  const api = jest.fn(async path => {
    if (path.includes('state=SUSPENDED')) {
      return {
        status: 200,
        data: {
          users: [suspendedSitter],
          nextCursor: null,
          counts: { all: 5, active: 3, locked: 1, suspended: 1 }
        }
      };
    }
    return {
      status: 200,
      data: {
        users: [userRecord, suspendedSitter],
        nextCursor: null,
        counts: { all: 5, active: 3, locked: 1, suspended: 1 }
      }
    };
  });
  renderPage(api);
  const stateSelect = await screen.findByLabelText('Trạng thái');
  await waitFor(() => expect(within(stateSelect).getByRole('option', { name: 'Tạm ngưng (1)' })).toBeInTheDocument());
  expect(within(stateSelect).getByRole('option', { name: 'Tất cả trạng thái (5)' })).toBeInTheDocument();
  expect(within(stateSelect).getByRole('option', { name: 'Đang hoạt động (3)' })).toBeInTheDocument();
  expect(within(stateSelect).getByRole('option', { name: 'Đã khóa (1)' })).toBeInTheDocument();

  fireEvent.change(stateSelect, { target: { value: 'SUSPENDED' } });
  await waitFor(() => expect(api).toHaveBeenCalledWith(expect.stringContaining('state=SUSPENDED'), expect.anything()));
  expect(await screen.findByText('Nguyễn Sitter Tạm Ngưng')).toBeVisible();
});
