import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { CustomerRegistrationPage } from '../../src/pages/public/CustomerRegistrationPage.jsx';
import { PublicPolicyProvider } from '../../src/contexts/PublicPolicyContext.jsx';

const syntheticPolicies = ['terms', 'privacy'].map(slug => ({ slug, versionId: `test-${slug}`, status: 'APPROVED',
  effectiveAt: '2020-01-01T00:00:00Z', approvedAt: '2020-01-01T00:00:00Z' }));

function renderRegistration(api = {}) {
  const sessionAdapter = { resolve: jest.fn().mockResolvedValue({ status: 'guest' }) };
  const view = render(<MemoryRouter initialEntries={['/register']}>
    <SessionProvider adapter={sessionAdapter}><PublicPolicyProvider policies={syntheticPolicies}>
      <Routes><Route path="/register" element={<CustomerRegistrationPage api={api} />} /></Routes>
    </PublicPolicyProvider></SessionProvider>
  </MemoryRouter>);
  return { ...view, sessionAdapter };
}

function fillNameAndEmail() {
  fireEvent.change(screen.getByLabelText('Họ và tên đệm'), { target: { value: '  Nguyễn   Văn  ' } });
  fireEvent.change(screen.getByLabelText('Tên'), { target: { value: ' A ' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: '  HELLO@PawWorld.com ' } });
}
function sendAfterDetails() {
  if (!screen.getByRole('checkbox').checked) fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Đăng ký', exact: true }));
}

test('renders accessible customer registration fields and OTP-only language', () => {
  renderRegistration();
  expect(screen.getByRole('heading', { name: 'Đăng ký tài khoản mới' })).toBeVisible();
  expect(screen.getByLabelText('Họ và tên đệm')).toBeRequired();
  expect(screen.getByLabelText('Tên')).toBeRequired();
  expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'Mã OTP gồm 6 chữ số' })).not.toBeInTheDocument();
  expect(screen.queryByLabelText(/mật khẩu/i)).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Điều khoản sử dụng tài khoản' })).toHaveAttribute('href', '/policies/terms');
  expect(screen.getByRole('link', { name: 'Chính sách quyền riêng tư' })).toHaveAttribute('href', '/policies/privacy');
});

test('switches the custom OTP channel control between email and phone semantics', () => {
  renderRegistration();
  const channel = screen.getByRole('group', { name: 'Nhận mã qua' });
  expect(within(channel).getByRole('button', { name: 'Email' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(within(channel).getByRole('button', { name: 'Số điện thoại' }));
  expect(within(channel).getByRole('button', { name: 'Số điện thoại' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('textbox', { name: 'Số điện thoại' })).toHaveAttribute('type', 'tel');
  expect(screen.getByText('Nhập số Việt Nam hoặc số quốc tế có mã vùng.')).toBeVisible();
});

test('validates name, contact, OTP and consent before sending or registering', () => {
  renderRegistration({ requestOtp: jest.fn(), verifyAndRegister: jest.fn() });
  fireEvent.click(screen.getByRole('button', { name: 'Đăng ký', exact: true }));
  expect(screen.getByText('Vui lòng nhập họ và tên đệm.')).toBeVisible();
  expect(screen.getByText('Vui lòng nhập tên.')).toBeVisible();
  expect(screen.getByText('Nhập địa chỉ email hợp lệ.')).toBeVisible();
  expect(screen.getByText('Bạn cần xác nhận đồng ý để tiếp tục.')).toBeVisible();
});

test('shows the same 000000 OTP placeholder as sign-in', async () => {
  const api = { requestOtp: jest.fn().mockResolvedValue({ challengeId: 'challenge-placeholder', expiresInSeconds: 300, resendAfterSeconds: 60 }) };
  renderRegistration(api);
  fillNameAndEmail();
  sendAfterDetails();
  expect(await screen.findByPlaceholderText('000000')).toHaveAttribute('autocomplete', 'one-time-code');
});

test('IT-FE01-UC01-03: keeps an already registered email or phone on details with MSG05 and sign-in link under the input', async () => {
  const api = { requestOtp: jest.fn().mockRejectedValue({ code: 'CONTACT_ALREADY_LINKED', status: 409 }) };
  renderRegistration(api);
  fillNameAndEmail();
  sendAfterDetails();
  const emailInput = screen.getByRole('textbox', { name: 'Email' });
  const emailError = await screen.findByText(/Email này đã được tài khoản khác sử dụng\./);
  expect(emailError).toBeVisible();
  expect(emailError).toHaveClass('registration-field-error');
  expect(emailInput).toHaveAttribute('aria-invalid', 'true');
  expect(emailInput).toHaveAttribute('aria-describedby', emailError.id);
  expect(within(emailError).getByRole('link', { name: 'Đăng nhập' })).toHaveAttribute('href', '/sign-in');
  expect(api.requestOtp).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('textbox', { name: 'Mã OTP gồm 6 chữ số' })).not.toBeInTheDocument();

  fireEvent.click(within(screen.getByRole('group', { name: 'Nhận mã qua' })).getByRole('button', { name: 'Số điện thoại' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Số điện thoại' }), { target: { value: '0912345678' } });
  sendAfterDetails();
  const phoneInput = screen.getByRole('textbox', { name: 'Số điện thoại' });
  const phoneError = await screen.findByText(/Số điện thoại này đã được tài khoản khác sử dụng\./);
  expect(phoneError).toBeVisible();
  expect(phoneError).toHaveClass('registration-field-error');
  expect(phoneInput).toHaveAttribute('aria-invalid', 'true');
  expect(within(phoneError).getByRole('link', { name: 'Đăng nhập' })).toHaveAttribute('href', '/sign-in');
  expect(screen.queryByRole('textbox', { name: 'Mã OTP gồm 6 chữ số' })).not.toBeInTheDocument();
});

test('IT-FE01-UC01-04: shows MSG12 in red under the invalid name field or name group', () => {
  const api = { requestOtp: jest.fn(), verifyAndRegister: jest.fn() };
  renderRegistration(api);
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'person@example.test' } });
  fireEvent.click(screen.getByRole('checkbox'));

  fireEvent.change(screen.getByLabelText('Họ và tên đệm'), { target: { value: 'Nguyễn 123' } });
  fireEvent.change(screen.getByLabelText('Tên'), { target: { value: 'An' } });
  fireEvent.click(screen.getByRole('button', { name: 'Đăng ký', exact: true }));
  const familyInput = screen.getByLabelText('Họ và tên đệm');
  const familyError = screen.getByText('Họ tên phải có từ 2 đến 50 chữ cái và khoảng trắng.');
  expect(familyError).toHaveClass('registration-field-error');
  expect(familyInput).toHaveAttribute('aria-invalid', 'true');
  expect(familyInput).toHaveAttribute('aria-describedby', familyError.id);
  expect(api.requestOtp).not.toHaveBeenCalled();

  fireEvent.change(familyInput, { target: { value: 'Nguyễn Văn' } });
  fireEvent.change(screen.getByLabelText('Tên'), { target: { value: 'An9' } });
  fireEvent.click(screen.getByRole('button', { name: 'Đăng ký', exact: true }));
  const givenInput = screen.getByLabelText('Tên');
  const givenError = screen.getByText('Họ tên phải có từ 2 đến 50 chữ cái và khoảng trắng.');
  expect(givenError).toHaveClass('registration-field-error');
  expect(givenInput).toHaveAttribute('aria-invalid', 'true');
  expect(givenInput).toHaveAttribute('aria-describedby', givenError.id);

  fireEvent.change(familyInput, { target: { value: 'Nguyễn'.repeat(5) } });
  fireEvent.change(givenInput, { target: { value: 'Hoàng'.repeat(5) } });
  fireEvent.click(screen.getByRole('button', { name: 'Đăng ký', exact: true }));
  const groupError = screen.getByText('Họ tên phải có từ 2 đến 50 chữ cái và khoảng trắng.');
  expect(groupError).toHaveClass('registration-field-error');
  expect(groupError.id).toBe('registration-name-error');
  expect(familyInput).toHaveAttribute('aria-invalid', 'true');
  expect(givenInput).toHaveAttribute('aria-invalid', 'true');
  expect(api.requestOtp).not.toHaveBeenCalled();
});

test('shows provider delivery as pending and enforces resend cooldown', async () => {
  const api = { requestOtp: jest.fn().mockResolvedValue({
    challengeId: 'challenge-1', expiresInSeconds: 300, resendAfterSeconds: 60, maskedContact: 'h****@pawworld.com'
  }) };
  const { container } = renderRegistration(api);
  fillNameAndEmail();
  sendAfterDetails();
  expect(await screen.findByRole('status')).toHaveTextContent('Trạng thái gửi email/tin nhắn chưa được xác nhận');
  expect(api.requestOtp).toHaveBeenCalledWith({ channel: 'EMAIL', contact: 'hello@pawworld.com' });
  expect(screen.getByDisplayValue('h****@pawworld.com')).toHaveAttribute('readonly');
  expect(container.innerHTML).not.toContain('hello@pawworld.com');
  expect(screen.queryByDisplayValue('hello@pawworld.com')).not.toBeInTheDocument();
  const revealContact = screen.getByRole('button', { name: 'Hiện email' });
  expect(revealContact).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(revealContact);
  expect(screen.getByDisplayValue('hello@pawworld.com')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Ẩn email' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByPlaceholderText('000000').parentElement).toHaveClass('registration-otp-row');
  expect(screen.getByRole('button', { name: /gửi lại sau 00:59|gửi lại sau 01:00/i })).toBeDisabled();
});

test('registers with normalized contact and name only after code and consent', async () => {
  const api = {
    requestOtp: jest.fn().mockResolvedValue({ challengeId: 'challenge-2', expiresInSeconds: 300, resendAfterSeconds: 60 }),
    verifyAndRegister: jest.fn().mockResolvedValue({ authenticated: true, user: { id: 'synthetic-id', displayName: 'Nguyễn Văn A' } }),
  };
  const { sessionAdapter } = renderRegistration(api);
  fillNameAndEmail();
  sendAfterDetails();
  await screen.findByRole('status');
  fireEvent.change(screen.getByRole('textbox', { name: 'Mã OTP gồm 6 chữ số' }), { target: { value: '012345' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xác thực & hoàn tất đăng ký' }));
  expect(await screen.findByRole('heading', { name: 'Đăng ký thành công!' })).toBeVisible();
  expect(screen.getByText('Chào mừng Nguyễn Văn A đến với Paw World Care! Tài khoản của bạn đã sẵn sàng.')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Vào trang khách hàng' })).toHaveAttribute('href', '/');
  expect(api.verifyAndRegister).toHaveBeenCalledWith({
    challengeId: 'challenge-2', channel: 'EMAIL', contact: 'hello@pawworld.com', code: '012345',
    familyAndMiddleName: 'Nguyễn Văn', givenName: 'A', displayName: 'Nguyễn Văn A',
    policyVersions: { terms: 'test-terms', privacy: 'test-privacy' },
  });
  await waitFor(() => expect(sessionAdapter.resolve).toHaveBeenCalledTimes(2));
});

test('IT-FE01-UC01-02: registers a customer with phone number and shows MSG47 success step', async () => {
  const api = {
    requestOtp: jest.fn().mockResolvedValue({ challengeId: 'phone-challenge', expiresInSeconds: 300, resendAfterSeconds: 60, maskedContact: '+•••••••5678' }),
    verifyAndRegister: jest.fn().mockResolvedValue({ authenticated: true, user: { id: 'synthetic-phone-id', displayName: 'Trần Thị Bình' } }),
  };
  renderRegistration(api);
  fireEvent.click(within(screen.getByRole('group', { name: 'Nhận mã qua' })).getByRole('button', { name: 'Số điện thoại' }));
  expect(screen.queryByRole('textbox', { name: 'Email' })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Họ và tên đệm'), { target: { value: 'Trần Thị' } });
  fireEvent.change(screen.getByLabelText('Tên'), { target: { value: 'Bình' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Số điện thoại' }), { target: { value: '0912345678' } });
  sendAfterDetails();
  await screen.findByRole('textbox', { name: 'Mã OTP gồm 6 chữ số' });
  expect(api.requestOtp).toHaveBeenCalledWith({ channel: 'PHONE', contact: '+84912345678' });
  fireEvent.change(screen.getByRole('textbox', { name: 'Mã OTP gồm 6 chữ số' }), { target: { value: '654321' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xác thực & hoàn tất đăng ký' }));
  expect(await screen.findByText('Chào mừng Trần Thị Bình đến với Paw World Care! Tài khoản của bạn đã sẵn sàng.')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Vào trang khách hàng' })).toHaveAttribute('href', '/');
});

test('uses email registration and keeps an invalid OTP error visible', async () => {
  const api = {
    requestOtp: jest.fn().mockResolvedValue({ challengeId: 'challenge-3', expiresInSeconds: 300, resendAfterSeconds: 60 }),
    verifyAndRegister: jest.fn().mockRejectedValue(Object.assign(new Error('safe'), { code: 'OTP_INVALID_OR_EXPIRED' })),
  };
  renderRegistration(api);
  fireEvent.change(screen.getByLabelText('Họ và tên đệm'), { target: { value: 'Lê Thị' } });
  fireEvent.change(screen.getByLabelText('Tên'), { target: { value: 'B' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'person@example.test' } });
  sendAfterDetails();
  await screen.findByRole('status');
  expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  expect(api.requestOtp).toHaveBeenCalledWith({ channel: 'EMAIL', contact: 'person@example.test' });
  fireEvent.change(screen.getByRole('textbox', { name: 'Mã OTP gồm 6 chữ số' }), { target: { value: '999999' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xác thực & hoàn tất đăng ký' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Không thể xác thực mã này.');
  expect(screen.queryByRole('heading', { name: 'Đăng ký thành công!' })).not.toBeInTheDocument();
});

test('clears a challenge when the contact changes and does not persist registration values', async () => {
  const api = { requestOtp: jest.fn().mockResolvedValue({ challengeId: 'challenge-4', expiresInSeconds: 300, resendAfterSeconds: 60 }) };
  renderRegistration(api);
  fillNameAndEmail();
  sendAfterDetails();
  await screen.findByRole('status');
  const changeContact = screen.getByRole('button', { name: 'Thay đổi thông tin liên hệ' });
  expect(changeContact).toHaveClass('registration-text-button');
  changeContact.focus();
  expect(changeContact).toHaveFocus();
  fireEvent.click(changeContact);
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'next@pawworld.com' } });
  expect(screen.queryByText(/Hiệu lực trong/)).not.toBeInTheDocument();
  expect(window.localStorage.length).toBe(0);
  expect(window.sessionStorage.length).toBe(0);
});

test('UC-05: shows MSG07 remaining tries and MSG09 lockout time on registration', async () => {
  const api = {
    requestOtp: jest.fn().mockResolvedValueOnce({ challengeId: 'challenge-5', expiresInSeconds: 300, resendAfterSeconds: 0 }),
    verifyAndRegister: jest.fn()
      .mockRejectedValueOnce({ code: 'OTP_INCORRECT', status: 400, remainingAttempts: 2 })
      .mockRejectedValueOnce({ code: 'OTP_RATE_LIMITED', status: 429, reason: 'TOO_MANY_WRONG_CODES', retryAfterAt: '2026-11-24T03:45:00.000Z' }),
  };
  renderRegistration(api);
  fillNameAndEmail();
  sendAfterDetails();
  await screen.findByRole('textbox', { name: 'Mã OTP gồm 6 chữ số' });

  fireEvent.change(screen.getByRole('textbox', { name: 'Mã OTP gồm 6 chữ số' }), { target: { value: '111111' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xác thực & hoàn tất đăng ký' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Mã không đúng. Bạn còn 2 lần thử.');

  fireEvent.change(screen.getByRole('textbox', { name: 'Mã OTP gồm 6 chữ số' }), { target: { value: '222222' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xác thực & hoàn tất đăng ký' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Bạn đã nhập sai quá nhiều lần. Vui lòng thử lại sau 10:45.');
});

test('UC-05: shows MSG10 hourly limit time on registration OTP request', async () => {
  const api = {
    requestOtp: jest.fn().mockRejectedValueOnce({ code: 'OTP_RATE_LIMITED', status: 429, reason: 'HOURLY_LIMIT', retryAfterAt: '2026-11-24T05:10:00.000Z' }),
    verifyAndRegister: jest.fn(),
  };
  renderRegistration(api);
  fillNameAndEmail();
  sendAfterDetails();
  expect(await screen.findByText('Bạn đã yêu cầu quá nhiều mã. Vui lòng thử lại sau 12:10.')).toBeVisible();
});
