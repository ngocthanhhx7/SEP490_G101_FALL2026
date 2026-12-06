import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeAll, beforeEach } from '@jest/globals';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { SignInPage } from '../../src/pages/public/SignInPage.jsx';

beforeAll(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

beforeEach(() => window.sessionStorage.clear());

function renderPage(adapter) {
  return render(<MemoryRouter initialEntries={['/sign-in']}>
    <SessionProvider adapter={adapter}>
      <Routes><Route path="/sign-in" element={<SignInPage />} /><Route path="/register" element={<p>Registration</p>} /><Route path="/account" element={<p>Account</p>} /><Route path="/" element={<p>Home</p>} /><Route path="/admin/dashboard" element={<p>Admin</p>} /><Route path="/staff" element={<p>Staff</p>} /><Route path="/sitter" element={<p>Sitter</p>} /></Routes>
    </SessionProvider>
  </MemoryRouter>);
}

test.each([
  ['Email', 'person@example.test', 'p*****@example.test'],
  ['SMS', '0912345678', '+•••••••5678'],
  ['SMS', '+84912345678', '+•••••••5678']
])('shows only the masked %s destination during login OTP (%s)', async (channel, contact, maskedContact) => {
  const { container } = renderPage({
    resolve: async () => ({ status: 'guest' }),
    requestLoginOtp: async () => ({ challengeId: 'challenge', resendAfterSeconds: 60, maskedContact })
  });
  fireEvent.click(screen.getByRole('radio', { name: channel }));
  fireEvent.change(screen.getByRole('textbox', { name: channel === 'SMS' ? 'Số điện thoại' : 'Email' }),
    { target: { value: contact } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi mã OTP' }));

  expect(await screen.findByRole('status')).toHaveTextContent(maskedContact);
  expect(container.innerHTML).not.toContain(contact);
  expect(screen.queryByDisplayValue(contact)).not.toBeInTheDocument();
});

test.each([[403, 'ACCOUNT_LOCKED', 'Tài khoản của bạn đã bị khóa. Vui lòng liên hệ Paw World.'], [505, 'HTTP_ERROR', 'phiên bản HTTP'], [500, 'HTTP_ERROR', 'Máy chủ gặp lỗi xử lý']])('shows distinct %s login feedback', async (status, code, message) => {
  const adapter = { resolve: async () => ({ status: 'guest' }), requestLoginOtp: jest.fn().mockRejectedValue({ status, code, message: 'private upstream detail' }) };
  renderPage(adapter);
  fireEvent.change(await screen.findByRole('textbox', { name: 'Email' }), { target: { value: 'synthetic@example.test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi mã OTP' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(message);
  expect(screen.queryByText('private upstream detail')).not.toBeInTheDocument();
});

test.each([
  ['Customer', 'locked-customer@example.test'],
  ['Staff', 'locked-staff@example.test'],
  ['Sale Staff', 'locked-sale-staff@example.test']
])('IT-FE01-UC02-08/-09/-10: locked %s sees MSG17 on login without opening OTP Verification', async (_roleLabel, email) => {
  const adapter = {
    resolve: async () => ({ status: 'guest' }),
    requestLoginOtp: jest.fn().mockRejectedValue({ status: 403, code: 'ACCOUNT_LOCKED' }),
    login: jest.fn()
  };
  renderPage(adapter);
  fireEvent.change(await screen.findByRole('textbox', { name: 'Email' }), { target: { value: email } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi mã OTP' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Tài khoản của bạn đã bị khóa. Vui lòng liên hệ Paw World.');
  expect(screen.queryByLabelText('Mã OTP 6 chữ số')).not.toBeInTheDocument();
  expect(adapter.login).not.toHaveBeenCalled();
});

test.each([
  ['Email', 'person@example.test'],
  ['SMS', '0912345678']
])('IT-FE01-UC05-04/-06: %s delivery failure asks user to try again in a few minutes without opening OTP Verification', async (channel, contact) => {
  const adapter = {
    resolve: async () => ({ status: 'guest' }),
    requestLoginOtp: jest.fn().mockRejectedValue({ status: 503, code: 'PROVIDER_UNAVAILABLE' }),
    login: jest.fn()
  };
  renderPage(adapter);
  if (channel === 'SMS') fireEvent.click(screen.getByRole('radio', { name: 'SMS' }));
  fireEvent.change(screen.getByRole('textbox', { name: channel === 'SMS' ? 'Số điện thoại' : 'Email' }), { target: { value: contact } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi mã OTP' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Không thể gửi mã xác thực lúc này. Vui lòng thử lại sau vài phút.');
  expect(screen.queryByLabelText('Mã OTP 6 chữ số')).not.toBeInTheDocument();
  expect(screen.queryByText(/đã được tiếp nhận|đã gửi mã/i)).not.toBeInTheDocument();
});

test('requests a login OTP and verifies it before navigating the customer home', async () => {
  const adapter = {
    resolve: jest.fn(async () => ({ status: 'guest' })),
    requestLoginOtp: jest.fn(async () => ({ challengeId: 'challenge-1', resendAfterSeconds: 60, maskedContact: 'p*****@example.test' })),
    login: jest.fn(async () => ({ status: 'authenticated', user: { id: '1', displayName: 'Customer', roles: ['CUSTOMER'] } }))
  };
  renderPage(adapter);
  await waitFor(() => expect(adapter.resolve).toHaveBeenCalled());
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'person@example.test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi mã OTP' }));
  expect(await screen.findByText(/Yêu cầu gửi mã tới/)).toBeVisible();
  fireEvent.change(screen.getByLabelText('Mã OTP 6 chữ số'), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Không hỏi lại trên thiết bị này trong 30 ngày' }));
  fireEvent.click(screen.getByRole('button', { name: 'Xác thực & đăng nhập' }));
  await waitFor(() => expect(screen.getByText('Home')).toBeVisible());
  expect(adapter.login).toHaveBeenCalledWith(expect.objectContaining({ challengeId: 'challenge-1', code: '123456', rememberDevice: true }));
});

test('SMS normalizes Vietnamese numbers and verifies the same PHONE contact', async () => {
  const adapter = {
    resolve: async () => ({ status: 'guest' }),
    requestLoginOtp: jest.fn(async () => ({ challengeId: 'phone-challenge', resendAfterSeconds: 60 })),
    login: jest.fn(async () => ({ status: 'authenticated', user: { id: '1', displayName: 'Sitter', roles: ['PET_SITTER'] } }))
  };
  renderPage(adapter);
  fireEvent.click(screen.getByRole('radio', { name: 'SMS' }));
  fireEvent.change(screen.getByLabelText('Số điện thoại'), { target: { value: '0912 345 678' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi mã OTP' }));
  expect(await screen.findByRole('status')).toHaveTextContent('tin nhắn SMS');
  expect(adapter.requestLoginOtp).toHaveBeenCalledWith({ channel: 'PHONE', contact: '+84912345678' });
  expect(screen.getByRole('button', { name: 'Gửi lại sau 60s' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Mã OTP 6 chữ số'), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xác thực & đăng nhập' }));
  expect(await screen.findByText('Sitter')).toBeVisible();
  expect(adapter.login).toHaveBeenCalledWith({ challengeId: 'phone-challenge', channel: 'PHONE', contact: '+84912345678', code: '123456', rememberDevice: false });
});

test('switching channels clears the old contact and registration link opens registration', async () => {
  renderPage({ resolve: async () => ({ status: 'guest' }) });
  fireEvent.change(screen.getByLabelText('Email', { selector: 'input:not([type=radio])' }), { target: { value: 'person@example.test' } });
  fireEvent.click(screen.getByRole('radio', { name: 'SMS' }));
  expect(screen.getByLabelText('Số điện thoại')).toHaveValue('');
  fireEvent.click(screen.getByRole('button', { name: 'Gửi mã OTP' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Nhập số điện thoại hợp lệ.');
  fireEvent.click(screen.getByRole('link', { name: 'Đăng ký' }));
  expect(await screen.findByText('Registration')).toBeVisible();
});

test('wrong or expired OTP can be retried and resend replaces the challenge', async () => {
  const adapter = {
    resolve: async () => ({ status: 'guest' }),
    requestLoginOtp: jest.fn().mockResolvedValueOnce({ challengeId: 'old', resendAfterSeconds: 0 })
      .mockResolvedValueOnce({ challengeId: 'new', resendAfterSeconds: 60 }),
    login: jest.fn().mockRejectedValueOnce({ code: 'OTP_INVALID_OR_EXPIRED' })
      .mockResolvedValueOnce({ status: 'authenticated', user: { id: '1', displayName: 'Customer', roles: ['CUSTOMER'] } })
  };
  renderPage(adapter);
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'person@example.test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi mã OTP' }));
  const otp = await screen.findByLabelText('Mã OTP 6 chữ số');
  fireEvent.change(otp, { target: { value: '111111' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xác thực & đăng nhập' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Không thể xác thực mã này.');
  fireEvent.click(screen.getByRole('button', { name: 'Gửi lại mã' }));
  await waitFor(() => expect(otp).toHaveValue(''));
  fireEvent.change(otp, { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xác thực & đăng nhập' }));
  expect(await screen.findByText('Home')).toBeVisible();
  expect(adapter.login).toHaveBeenLastCalledWith(expect.objectContaining({ challengeId: 'new', code: '123456' }));
});

test('provider failure preserves the phone and allows switching to email', async () => {
  renderPage({ resolve: async () => ({ status: 'guest' }), requestLoginOtp: async () => { throw { code: 'SMS_UNAVAILABLE' }; } });
  fireEvent.click(screen.getByRole('radio', { name: 'SMS' }));
  const phone = screen.getByLabelText('Số điện thoại');
  fireEvent.change(phone, { target: { value: '+84912345678' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi mã OTP' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('SMS hiện không khả dụng');
  expect(phone).toHaveValue('+84912345678');
  fireEvent.click(screen.getByRole('radio', { name: 'Email' }));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('shows validation and provider errors without attempting login', async () => {
  const adapter = {
    resolve: jest.fn(async () => ({ status: 'guest' })),
    requestLoginOtp: jest.fn(async () => { const error = new Error(); error.code = 'OTP_RATE_LIMITED'; throw error; }),
  };
  renderPage(adapter);
  await waitFor(() => expect(adapter.resolve).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: 'Gửi mã OTP' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Nhập email hợp lệ.');
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'person@example.test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi mã OTP' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Bạn đã yêu cầu quá nhiều mã');
  expect(adapter.requestLoginOtp).toHaveBeenCalledTimes(1);
});


test.each([['CUSTOMER', 'Home'], ['ADMIN', 'Admin'], ['STAFF', 'Staff'], ['PET_SITTER', 'Sitter']])('an existing %s session uses the correct landing page', async (role, expected) => {
  renderPage({ resolve: async () => ({ status: 'authenticated', user: { id: 'synthetic', displayName: 'Synthetic', roles: [role] } }) });
  expect(await screen.findByText(expected)).toBeVisible();
});

test('a verified OTP without an account directs the user to registration and cannot be resubmitted', async () => {
  const adapter = {
    resolve: async () => ({ status: 'guest' }),
    requestLoginOtp: async () => ({ challengeId: 'new-contact', resendAfterSeconds: 60 }),
    login: jest.fn(async () => ({ status: 'guest', reason: 'REGISTRATION_REQUIRED' }))
  };
  renderPage(adapter);
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'person@example.test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi mã OTP' }));
  fireEvent.change(await screen.findByLabelText('Mã OTP 6 chữ số'), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xác thực & đăng nhập' }));
  expect(await screen.findByRole('dialog', { name: 'Bạn chưa đăng ký tài khoản' })).toBeVisible();
  expect(screen.queryByLabelText('Mã OTP 6 chữ số')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('link', { name: 'Đăng ký tài khoản' }));
  expect(await screen.findByText('Registration')).toBeVisible();
  expect(adapter.login).toHaveBeenCalledTimes(1);
});

test.each([['Email', 'new@example.test'], ['SMS', '+84988888888']])('unregistered %s opens a popup before OTP and can dismiss to edit contact', async (channel, contact) => {
  const adapter = { resolve: async () => ({ status: 'guest' }),
    requestLoginOtp: jest.fn().mockRejectedValue({ code: 'REGISTRATION_REQUIRED', status: 409 }), login: jest.fn() };
  renderPage(adapter);
  if (channel === 'SMS') fireEvent.click(screen.getByRole('radio', { name: 'SMS' }));
  fireEvent.change(screen.getByRole('textbox', { name: channel === 'SMS' ? 'Số điện thoại' : 'Email' }), { target: { value: contact } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi mã OTP' }));
  expect(await screen.findByRole('dialog', { name: 'Bạn chưa đăng ký tài khoản' })).toHaveTextContent('Vui lòng đăng ký trước khi đăng nhập.');
  expect(screen.queryByLabelText('Mã OTP 6 chữ số')).not.toBeInTheDocument();
  expect(adapter.login).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Dùng liên hệ khác' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Gửi mã OTP' })).toBeEnabled();
});

test('registration popup links to registration and resend handles a removed contact', async () => {
  renderPage({ resolve: async () => ({ status: 'guest' }),
    requestLoginOtp: jest.fn().mockResolvedValueOnce({ challengeId: 'old', resendAfterSeconds: 0 })
      .mockRejectedValueOnce({ code: 'REGISTRATION_REQUIRED', status: 409 }) });
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'new@example.test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi mã OTP' }));
  await screen.findByLabelText('Mã OTP 6 chữ số');
  fireEvent.click(screen.getByRole('button', { name: 'Gửi lại mã' }));
  expect(await screen.findByRole('dialog')).toBeVisible();
  expect(screen.queryByLabelText('Mã OTP 6 chữ số')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('link', { name: 'Đăng ký tài khoản' }));
  expect(await screen.findByText('Registration')).toBeVisible();
});

test.each([
  ['OTP_INCORRECT', 'Mã OTP không đúng.'],
  ['OTP_EXPIRED', 'Mã OTP đã hết hạn sau 5 phút.'],
  ['OTP_ALREADY_USED', 'Mã OTP này đã được sử dụng.'],
  ['OTP_REPLACED', 'Bạn đã yêu cầu mã mới.'],
])('shows the server-confirmed %s reason', async (code, message) => {
  renderPage({ resolve: async () => ({ status: 'guest' }),
    requestLoginOtp: async () => ({ challengeId: 'challenge', resendAfterSeconds: 60 }),
    login: async () => { throw { code }; } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'person@example.test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi mã OTP' }));
  fireEvent.change(await screen.findByLabelText('Mã OTP 6 chữ số'), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xác thực & đăng nhập' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(message);
});

test('UC-05: shows MSG07 remaining tries, MSG09 lockout time and MSG10 hourly limit on sign-in', async () => {
  renderPage({
    resolve: async () => ({ status: 'guest' }),
    requestLoginOtp: jest.fn()
      .mockResolvedValueOnce({ challengeId: 'challenge', resendAfterSeconds: 0 })
      .mockRejectedValueOnce({ code: 'OTP_RATE_LIMITED', status: 429, reason: 'HOURLY_LIMIT', retryAfterAt: '2026-11-24T04:45:00.000Z' }),
    login: jest.fn()
      .mockRejectedValueOnce({ code: 'OTP_INCORRECT', status: 400, remainingAttempts: 3 })
      .mockRejectedValueOnce({ code: 'OTP_RATE_LIMITED', status: 429, reason: 'TOO_MANY_WRONG_CODES', retryAfterAt: '2026-11-24T03:20:00.000Z' })
  });
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'person@example.test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi mã OTP' }));
  fireEvent.change(await screen.findByLabelText('Mã OTP 6 chữ số'), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xác thực & đăng nhập' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Mã không đúng. Bạn còn 3 lần thử.');

  fireEvent.click(screen.getByRole('button', { name: 'Xác thực & đăng nhập' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Bạn đã nhập sai quá nhiều lần. Vui lòng thử lại sau 10:20.');

  fireEvent.click(screen.getByRole('button', { name: 'Gửi lại mã' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Bạn đã yêu cầu quá nhiều mã. Vui lòng thử lại sau 11:45.');
});
