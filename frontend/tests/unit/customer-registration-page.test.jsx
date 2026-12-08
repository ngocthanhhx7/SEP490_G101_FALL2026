import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { CustomerRegistrationPage } from '../../src/pages/public/CustomerRegistrationPage.jsx';
import { PublicPolicyProvider } from '../../src/contexts/PublicPolicyContext.jsx';

const syntheticPolicies = ['terms', 'privacy'].map(slug => ({ slug, versionId: `test-${slug}`, status: 'APPROVED',
  effectiveAt: '2020-01-01T00:00:00Z', approvedAt: '2020-01-01T00:00:00Z' }));
const OTP_NAME = 'Mã OTP gồm 6 chữ số';
const MSG01 = 'Trường này là bắt buộc.';
const MSG02 = 'Vui lòng nhập địa chỉ email hợp lệ.';
const MSG03 = 'Vui lòng nhập số điện thoại hợp lệ (10 số, bắt đầu bằng 0).';
const SECOND_PHONE = { channel: 'PHONE', contact: '+84912345678' };
const SECOND_EMAIL = { channel: 'EMAIL', contact: 'hello@pawworld.com' };

function renderRegistration(api = {}, { policies = syntheticPolicies, intent, onVerified } = {}) {
  // The page only calls refresh(). A session check that stays pending cannot update SessionProvider
  // after a synchronous test has returned, which React reports as an update outside act(...).
  const sessionAdapter = { resolve: jest.fn(() => new Promise(() => {})) };
  const view = render(<MemoryRouter initialEntries={['/register']}>
    <SessionProvider adapter={sessionAdapter}><PublicPolicyProvider policies={policies}>
      <Routes><Route path="/register" element={<CustomerRegistrationPage api={api} intent={intent} onVerified={onVerified} />} /></Routes>
    </PublicPolicyProvider></SessionProvider>
  </MemoryRouter>);
  return { ...view, sessionAdapter };
}

function otpApi(overrides = {}) {
  return {
    requestOtp: jest.fn().mockResolvedValue({ challengeId: 'challenge-1', expiresInSeconds: 300, resendAfterSeconds: 60, maskedContact: 'h****@pawworld.com' }),
    verifyAndRegister: jest.fn().mockResolvedValue({ authenticated: true, user: { id: 'synthetic-id', displayName: 'Nguyễn Văn A' } }),
    ...overrides,
  };
}

function fillBasic({ family = '  Nguyễn   Văn  ', given = ' A ', birthDate = '05/09/1995', gender = 'MALE' } = {}) {
  fireEvent.change(screen.getByLabelText('Họ và tên đệm'), { target: { value: family } });
  fireEvent.change(screen.getByLabelText('Tên'), { target: { value: given } });
  fireEvent.change(screen.getByLabelText('Ngày sinh'), { target: { value: birthDate } });
  fireEvent.change(screen.getByLabelText('Giới tính'), { target: { value: gender } });
}
function clickContinue() { fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' })); }
function fillContact({ email = '  HELLO@PawWorld.com ', phone = '0912 345 678' } = {}) {
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: email } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Số điện thoại' }), { target: { value: phone } });
}
function chooseChannel(name) { fireEvent.click(screen.getByRole('radio', { name })); }
function clickSendOtp() { fireEvent.click(screen.getByRole('button', { name: 'Gửi mã OTP' })); }
async function reachOtpPhase({ channel } = {}) {
  fillBasic();
  clickContinue();
  fillContact();
  if (channel) chooseChannel(channel);
  clickSendOtp();
  return screen.findByRole('textbox', { name: OTP_NAME });
}
function completeButton() { return screen.getByRole('button', { name: 'Hoàn tất đăng ký' }); }
function currentStep() { return document.querySelector('[aria-current="step"]'); }

test('phase 1 shows only basic information with an accessible three-step progress bar', () => {
  renderRegistration();
  const steps = screen.getByRole('navigation', { name: 'Các bước đăng ký' });
  expect(within(steps).getAllByRole('listitem')).toHaveLength(3);
  expect(currentStep()).toHaveTextContent('Thông tin cơ bản');
  expect(screen.getByRole('heading', { name: 'Thông tin cơ bản' })).toBeVisible();
  for (const label of ['Họ và tên đệm', 'Tên', 'Ngày sinh', 'Giới tính']) expect(screen.getByLabelText(label)).toBeRequired();
  expect(screen.getByLabelText('Ngày sinh')).toHaveAttribute('placeholder', 'DD/MM/YYYY');
  const gender = screen.getByRole('combobox', { name: 'Giới tính' });
  expect(within(gender).getAllByRole('option').map(option => [option.value, option.textContent])).toEqual([
    ['', 'Chọn giới tính'], ['MALE', 'Nam'], ['FEMALE', 'Nữ'], ['OTHER', 'Khác'], ['UNDISCLOSED', 'Không muốn chia sẻ'],
  ]);
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'Email' })).not.toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: OTP_NAME })).not.toBeInTheDocument();
  expect(screen.queryByLabelText(/mật khẩu/i)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Quay lại bước/ })).not.toBeInTheDocument();
});

test('blocks phase 1 until all four fields are valid and links each error to its field', () => {
  const api = otpApi();
  renderRegistration(api);
  clickContinue();
  // MSG01 under each of the four empty fields.
  const fields = ['Họ và tên đệm', 'Tên', 'Ngày sinh', 'Giới tính'].map(label => screen.getByLabelText(label));
  expect(screen.getAllByText(MSG01)).toHaveLength(4);
  for (const field of fields) {
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(document.getElementById(field.getAttribute('aria-describedby'))).toHaveTextContent(MSG01);
  }
  const gender = screen.getByLabelText('Giới tính');
  expect(screen.getByLabelText('Họ và tên đệm')).toHaveFocus();
  expect(currentStep()).toHaveTextContent('Thông tin cơ bản');

  fillBasic({ gender: '' });
  clickContinue();
  expect(screen.getByText(MSG01)).toHaveAttribute('id', gender.getAttribute('aria-describedby'));
  expect(gender).toHaveFocus();
  expect(screen.queryByRole('textbox', { name: 'Email' })).not.toBeInTheDocument();
  expect(api.requestOtp).not.toHaveBeenCalled();
});

test.each([
  ['01/01/2999', 'Ngày sinh không được sau ngày hôm nay.'],
  ['31/02/2000', 'Ngày sinh không hợp lệ.'],
  ['29/02/2023', 'Ngày sinh không hợp lệ.'],
  ['5/9/95', 'Ngày sinh không hợp lệ.'],
  ['31/12/1899', 'Ngày sinh không hợp lệ.'],
])('rejects birth date %s at the field', (birthDate, message) => {
  renderRegistration(otpApi());
  fillBasic({ birthDate });
  clickContinue();
  const birth = screen.getByLabelText('Ngày sinh');
  expect(screen.getByText(message)).toHaveClass('registration-field-error');
  expect(birth).toHaveAttribute('aria-invalid', 'true');
  expect(birth).toHaveFocus();
  expect(screen.queryByRole('textbox', { name: 'Email' })).not.toBeInTheDocument();
});

test('formats typed birth date digits as DD/MM/YYYY and accepts a leap day', () => {
  renderRegistration(otpApi());
  const birth = screen.getByLabelText('Ngày sinh');
  fireEvent.change(birth, { target: { value: '29022000' } });
  expect(birth).toHaveValue('29/02/2000');
  fillBasic({ birthDate: '29022000' });
  clickContinue();
  expect(currentStep()).toHaveTextContent('Liên hệ');
  expect(screen.getByRole('textbox', { name: 'Email' })).toHaveFocus();
});

test('IT-FE01-UC01-04: shows MSG12 in red under the invalid name field or name group', () => {
  const api = otpApi();
  renderRegistration(api);
  fillBasic({ family: 'Nguyễn 123', given: 'An' });
  clickContinue();
  const familyInput = screen.getByLabelText('Họ và tên đệm');
  const familyError = screen.getByText('Họ tên phải có từ 2 đến 50 chữ cái và khoảng trắng.');
  expect(familyError).toHaveClass('registration-field-error');
  expect(familyInput).toHaveAttribute('aria-invalid', 'true');
  expect(familyInput).toHaveAttribute('aria-describedby', familyError.id);

  fireEvent.change(familyInput, { target: { value: 'Nguyễn Văn' } });
  fireEvent.change(screen.getByLabelText('Tên'), { target: { value: 'An9' } });
  clickContinue();
  const givenInput = screen.getByLabelText('Tên');
  const givenError = screen.getByText('Họ tên phải có từ 2 đến 50 chữ cái và khoảng trắng.');
  expect(givenError).toHaveClass('registration-field-error');
  expect(givenInput).toHaveAttribute('aria-invalid', 'true');
  expect(givenInput).toHaveAttribute('aria-describedby', givenError.id);

  fireEvent.change(familyInput, { target: { value: 'Nguyễn'.repeat(5) } });
  fireEvent.change(givenInput, { target: { value: 'Hoàng'.repeat(5) } });
  clickContinue();
  const groupError = screen.getByText('Họ tên phải có từ 2 đến 50 chữ cái và khoảng trắng.');
  expect(groupError.id).toBe('registration-name-error');
  expect(familyInput).toHaveAttribute('aria-invalid', 'true');
  expect(givenInput).toHaveAttribute('aria-invalid', 'true');
  expect(screen.queryByRole('textbox', { name: 'Email' })).not.toBeInTheDocument();
  expect(api.requestOtp).not.toHaveBeenCalled();
});

test('phase 2 requires both a valid email and phone before sending any OTP', () => {
  const api = otpApi();
  renderRegistration(api);
  fillBasic();
  clickContinue();
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  expect(screen.getByRole('radio', { name: 'Email' })).toBeChecked();
  expect(screen.getByRole('group', { name: 'Nhận mã OTP qua' })).toHaveAccessibleDescription(
    'Số điện thoại vẫn được lưu và sẽ được xác minh vào lần đầu bạn đăng nhập bằng số điện thoại.'
  );
  expect(screen.getByText('Số di động 10 số, đầu 03, 05, 07, 08 hoặc 09. Ví dụ: 0912 345 678.')).toBeVisible();
  clickSendOtp();
  expect(screen.getAllByText(MSG01)).toHaveLength(2);
  expect(screen.getByRole('textbox', { name: 'Email' })).toHaveFocus();

  const phone = screen.getByRole('textbox', { name: 'Số điện thoại' });
  // MSG03: a ten-digit mobile number (03, 05, 07, 08, 09) or the same number with +84; landlines and other countries are refused.
  for (const value of ['12345', '091234567', '+12025550123', '0012345678', '0212345678', '+84612345678']) {
    fillContact({ email: 'hello@pawworld.com', phone: value });
    clickSendOtp();
    expect(screen.getByText(MSG03)).toHaveAttribute('id', phone.getAttribute('aria-describedby'));
    expect(phone).toHaveFocus();
  }
  expect(api.requestOtp).not.toHaveBeenCalled();

  fillContact({ email: 'not-an-email', phone: '0912345678' });
  clickSendOtp();
  expect(screen.getByText(MSG02)).toBeVisible();
  expect(api.requestOtp).not.toHaveBeenCalled();
});

test.each([
  ['Email', { channel: 'EMAIL', contact: 'hello@pawworld.com', secondaryContact: SECOND_PHONE }, 'Mã được gửi tới email'],
  ['Số điện thoại', { channel: 'PHONE', contact: '+84912345678', secondaryContact: SECOND_EMAIL }, 'Mã được gửi tới số điện thoại'],
])('sends the OTP only to the chosen channel and has the other contact checked: %s', async (channelLabel, expected, sentToLabel) => {
  const api = otpApi();
  renderRegistration(api);
  await reachOtpPhase({ channel: channelLabel });
  expect(api.requestOtp).toHaveBeenCalledTimes(1);
  expect(api.requestOtp).toHaveBeenCalledWith(expected);
  expect(screen.getByLabelText(sentToLabel)).toHaveAttribute('readonly');
  expect(currentStep()).toHaveTextContent('Xác thực');
  expect(screen.getByRole('textbox', { name: OTP_NAME })).toHaveFocus();
});

test('Quay lại keeps every value entered in phases 1 and 2', () => {
  renderRegistration(otpApi());
  fillBasic({ family: 'Trần Thị', given: 'Bình', birthDate: '12/04/1990', gender: 'UNDISCLOSED' });
  clickContinue();
  fillContact({ email: 'binh@example.test', phone: '0987654321' });
  chooseChannel('Số điện thoại');
  fireEvent.click(screen.getByRole('button', { name: 'Quay lại' }));
  expect(currentStep()).toHaveTextContent('Thông tin cơ bản');
  expect(screen.getByLabelText('Họ và tên đệm')).toHaveFocus();
  expect(screen.getByLabelText('Họ và tên đệm')).toHaveValue('Trần Thị');
  expect(screen.getByLabelText('Tên')).toHaveValue('Bình');
  expect(screen.getByLabelText('Ngày sinh')).toHaveValue('12/04/1990');
  expect(screen.getByLabelText('Giới tính')).toHaveValue('UNDISCLOSED');
  clickContinue();
  expect(screen.getByRole('textbox', { name: 'Email' })).toHaveValue('binh@example.test');
  expect(screen.getByRole('textbox', { name: 'Số điện thoại' })).toHaveValue('0987654321');
  expect(screen.getByRole('radio', { name: 'Số điện thoại' })).toBeChecked();
});

test('IT-FE01-UC01-03: keeps an already registered email or phone on phase 2 with MSG05 and sign-in link under the input', async () => {
  const api = otpApi({ requestOtp: jest.fn().mockRejectedValue({ code: 'CONTACT_ALREADY_LINKED', status: 409 }) });
  renderRegistration(api);
  fillBasic();
  clickContinue();
  fillContact();
  clickSendOtp();
  const emailInput = screen.getByRole('textbox', { name: 'Email' });
  const emailError = await screen.findByText(/Email này đã được tài khoản khác sử dụng\./);
  expect(emailError).toHaveClass('registration-field-error');
  expect(emailInput).toHaveAttribute('aria-invalid', 'true');
  expect(emailInput).toHaveAttribute('aria-describedby', emailError.id);
  expect(within(emailError).getByRole('link', { name: 'Đăng nhập' })).toHaveAttribute('href', '/sign-in');
  expect(screen.queryByRole('textbox', { name: OTP_NAME })).not.toBeInTheDocument();

  chooseChannel('Số điện thoại');
  clickSendOtp();
  const phoneInput = screen.getByRole('textbox', { name: 'Số điện thoại' });
  const phoneError = await screen.findByText(/Số điện thoại này đã được tài khoản khác sử dụng\./);
  expect(phoneInput).toHaveAttribute('aria-invalid', 'true');
  expect(within(phoneError).getByRole('link', { name: 'Đăng nhập' })).toHaveAttribute('href', '/sign-in');
  expect(api.requestOtp).toHaveBeenLastCalledWith({ channel: 'PHONE', contact: '+84912345678', secondaryContact: SECOND_EMAIL });
  expect(currentStep()).toHaveTextContent('Liên hệ');
});

test('MSG05 from the server goes under the field it names, also for the contact that receives no code', async () => {
  const api = otpApi({ requestOtp: jest.fn().mockRejectedValue({ code: 'CONTACT_ALREADY_LINKED', status: 409, fieldErrors: { phone: 'MSG05' } }) });
  renderRegistration(api);
  fillBasic();
  clickContinue();
  fillContact();
  clickSendOtp();
  const phoneError = await screen.findByText(/Số điện thoại này đã được tài khoản khác sử dụng\./);
  expect(screen.getByRole('textbox', { name: 'Số điện thoại' })).toHaveFocus();
  expect(within(phoneError).getByRole('link', { name: 'Đăng nhập' })).toBeVisible();
  expect(screen.queryByText(/Email này đã được tài khoản khác sử dụng/)).not.toBeInTheDocument();
});

test('shows provider delivery as pending, masks the contact and enforces resend cooldown', async () => {
  const api = otpApi();
  const { container } = renderRegistration(api);
  await reachOtpPhase();
  expect(screen.getByRole('status')).toHaveTextContent('Trạng thái gửi email/tin nhắn chưa được xác nhận');
  expect(screen.getByDisplayValue('h****@pawworld.com')).toHaveAttribute('readonly');
  expect(container.innerHTML).not.toContain('hello@pawworld.com');
  const revealContact = screen.getByRole('button', { name: 'Hiện email' });
  expect(revealContact).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(revealContact);
  expect(screen.getByDisplayValue('hello@pawworld.com')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Ẩn email' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByPlaceholderText('000000').parentElement).toHaveClass('registration-otp-row');
  expect(screen.getByRole('button', { name: /gửi lại sau 00:59|gửi lại sau 01:00/i })).toBeDisabled();
});

test('policy checkbox appears only in phase 3 and Hoàn tất stays disabled until code and consent', async () => {
  const api = otpApi();
  renderRegistration(api);
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  await reachOtpPhase();
  const checkbox = screen.getByRole('checkbox', { name: 'Tôi đồng ý với các chính sách áp dụng của Paw World Care.' });
  expect(screen.getByRole('link', { name: 'Điều khoản sử dụng tài khoản' })).toHaveAttribute('href', '/policies/terms');
  expect(completeButton()).toBeDisabled();
  expect(completeButton()).toHaveAccessibleDescription('Nhập đủ 6 chữ số mã OTP và đánh dấu đồng ý chính sách để hoàn tất.');

  fireEvent.change(screen.getByRole('textbox', { name: OTP_NAME }), { target: { value: '12345' } });
  fireEvent.click(checkbox);
  expect(completeButton()).toBeDisabled();
  expect(completeButton()).toHaveAccessibleDescription('Nhập đủ 6 chữ số mã OTP để hoàn tất.');

  fireEvent.change(screen.getByRole('textbox', { name: OTP_NAME }), { target: { value: '123456' } });
  fireEvent.click(checkbox);
  expect(completeButton()).toBeDisabled();
  expect(completeButton()).toHaveAccessibleDescription('Đánh dấu đồng ý chính sách để hoàn tất.');

  fireEvent.click(checkbox);
  expect(completeButton()).toBeEnabled();
  expect(api.verifyAndRegister).not.toHaveBeenCalled();
});

test('registers with birth date, gender and the second contact in the payload', async () => {
  const api = otpApi({ requestOtp: jest.fn().mockResolvedValue({ challengeId: 'challenge-2', expiresInSeconds: 300, resendAfterSeconds: 60 }) });
  const onVerified = jest.fn();
  const { sessionAdapter } = renderRegistration(api, { onVerified });
  await reachOtpPhase();
  fireEvent.change(screen.getByRole('textbox', { name: OTP_NAME }), { target: { value: '012345' } });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(completeButton());
  expect(await screen.findByRole('heading', { name: 'Đăng ký thành công!' })).toBeVisible();
  expect(screen.getByText('Chào mừng Nguyễn Văn A đến với Paw World Care! Tài khoản của bạn đã sẵn sàng.')).toBeVisible();
  expect(api.verifyAndRegister).toHaveBeenCalledWith({
    challengeId: 'challenge-2', channel: 'EMAIL', contact: 'hello@pawworld.com', code: '012345',
    familyAndMiddleName: 'Nguyễn Văn', givenName: 'A', displayName: 'Nguyễn Văn A',
    policyVersions: { terms: 'test-terms', privacy: 'test-privacy' },
    birthDate: '1995-09-05', gender: 'MALE', secondaryContact: SECOND_PHONE,
  });
  expect(onVerified).toHaveBeenCalledWith(expect.objectContaining({
    registrationProfile: { birthDate: '1995-09-05', gender: 'MALE', secondaryContact: { channel: 'PHONE', contact: '+84912345678' } },
  }));
  await waitFor(() => expect(sessionAdapter.resolve).toHaveBeenCalledTimes(2));
});

test('IT-FE01-UC01-02: registers a customer with phone number and shows MSG47 success step', async () => {
  const api = otpApi({
    requestOtp: jest.fn().mockResolvedValue({ challengeId: 'phone-challenge', expiresInSeconds: 300, resendAfterSeconds: 60, maskedContact: '+•••••••5678' }),
    verifyAndRegister: jest.fn().mockResolvedValue({ authenticated: true, user: { id: 'synthetic-phone-id', displayName: 'Trần Thị Bình' } }),
  });
  renderRegistration(api);
  fillBasic({ family: 'Trần Thị', given: 'Bình', gender: 'FEMALE' });
  clickContinue();
  fillContact({ email: 'binh@example.test', phone: '0912345678' });
  chooseChannel('Số điện thoại');
  clickSendOtp();
  fireEvent.change(await screen.findByRole('textbox', { name: OTP_NAME }), { target: { value: '654321' } });
  expect(api.requestOtp).toHaveBeenCalledWith({ channel: 'PHONE', contact: '+84912345678',
    secondaryContact: { channel: 'EMAIL', contact: 'binh@example.test' } });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(completeButton());
  expect(await screen.findByText('Chào mừng Trần Thị Bình đến với Paw World Care! Tài khoản của bạn đã sẵn sàng.')).toBeVisible();
  expect(api.verifyAndRegister).toHaveBeenCalledWith(expect.objectContaining({ channel: 'PHONE', contact: '+84912345678',
    gender: 'FEMALE', secondaryContact: { channel: 'EMAIL', contact: 'binh@example.test' } }));
  expect(screen.getByRole('link', { name: 'Vào trang khách hàng' })).toHaveAttribute('href', '/');
});

test('keeps an invalid OTP error visible in phase 3', async () => {
  const api = otpApi({ verifyAndRegister: jest.fn().mockRejectedValue(Object.assign(new Error('safe'), { code: 'OTP_INVALID_OR_EXPIRED' })) });
  renderRegistration(api);
  await reachOtpPhase();
  fireEvent.change(screen.getByRole('textbox', { name: OTP_NAME }), { target: { value: '999999' } });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(completeButton());
  expect(await screen.findByRole('alert')).toHaveTextContent('Không thể xác thực mã này.');
  expect(currentStep()).toHaveTextContent('Xác thực');
  expect(screen.queryByRole('heading', { name: 'Đăng ký thành công!' })).not.toBeInTheDocument();
});

test('Đổi thông tin liên hệ keeps the OTP while the chosen contact is unchanged and drops it when that contact changes', async () => {
  const api = otpApi();
  renderRegistration(api);
  await reachOtpPhase();
  fireEvent.click(screen.getByRole('button', { name: 'Đổi thông tin liên hệ' }));
  expect(currentStep()).toHaveTextContent('Liên hệ');
  expect(screen.getByRole('textbox', { name: 'Email' })).toHaveValue('HELLO@PawWorld.com');
  expect(screen.getByRole('button', { name: 'Chuyển tới bước 3: Xác thực' })).toBeEnabled();

  fireEvent.change(screen.getByRole('textbox', { name: 'Số điện thoại' }), { target: { value: '0987654321' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
  expect(await screen.findByRole('textbox', { name: OTP_NAME })).toBeVisible();
  expect(api.requestOtp).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole('button', { name: 'Đổi thông tin liên hệ' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'next@pawworld.com' } });
  expect(screen.queryByRole('button', { name: 'Chuyển tới bước 3: Xác thực' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Gửi mã OTP' })).toBeEnabled();
  expect(window.localStorage.length).toBe(0);
  expect(window.sessionStorage.length).toBe(0);
});

test('completed steps are keyboard buttons and step 3 opens from phase 1 only once an OTP exists', async () => {
  renderRegistration(otpApi());
  await reachOtpPhase();
  fireEvent.click(screen.getByRole('button', { name: 'Quay lại bước 1: Thông tin cơ bản' }));
  expect(currentStep()).toHaveTextContent('Thông tin cơ bản');
  expect(screen.getByLabelText('Ngày sinh')).toHaveValue('05/09/1995');
  fireEvent.click(screen.getByRole('button', { name: 'Chuyển tới bước 3: Xác thực' }));
  expect(currentStep()).toHaveTextContent('Xác thực');
  expect(screen.getByRole('textbox', { name: OTP_NAME })).toHaveFocus();
});

test('a server MSG12 name error after OTP returns to phase 1 and focuses the field', async () => {
  const api = otpApi({ verifyAndRegister: jest.fn().mockRejectedValue({ code: 'VALIDATION_FAILED', status: 422, fieldErrors: { givenName: 'MSG12' } }) });
  renderRegistration(api);
  await reachOtpPhase();
  fireEvent.change(screen.getByRole('textbox', { name: OTP_NAME }), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(completeButton());
  await waitFor(() => expect(screen.getByLabelText('Tên')).toHaveFocus());
  expect(currentStep()).toHaveTextContent('Thông tin cơ bản');
  expect(screen.getByText('Họ tên phải có từ 2 đến 50 chữ cái và khoảng trắng.')).toBeVisible();
});

test.each([
  [{ birthDate: 'BIRTH_DATE_FUTURE' }, 'Ngày sinh', 'Ngày sinh không được sau ngày hôm nay.', 'Thông tin cơ bản'],
  [{ gender: 'MSG01' }, 'Giới tính', MSG01, 'Thông tin cơ bản'],
  [{ phone: 'MSG03', email: 'MSG02' }, 'Email', MSG02, 'Liên hệ'],
])('server field errors %p are shown under their field on the step that owns it', async (fieldErrors, label, message, step) => {
  const api = otpApi({ verifyAndRegister: jest.fn().mockRejectedValue({ code: 'VALIDATION_FAILED', status: 422, fieldErrors }) });
  renderRegistration(api);
  await reachOtpPhase();
  fireEvent.change(screen.getByRole('textbox', { name: OTP_NAME }), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(completeButton());
  await waitFor(() => expect(currentStep()).toHaveTextContent(step));
  const field = label === 'Email' ? screen.getByRole('textbox', { name: 'Email' }) : screen.getByLabelText(label);
  await waitFor(() => expect(field).toHaveFocus());
  expect(document.getElementById(field.getAttribute('aria-describedby'))).toHaveTextContent(message);
  if (fieldErrors.phone) expect(screen.getByText(MSG03)).toBeVisible();
});

test('phase 2 cannot send an OTP while registration policies are unavailable, without showing the checkbox', () => {
  const api = otpApi();
  renderRegistration(api, { policies: [] });
  fillBasic();
  clickContinue();
  fillContact();
  expect(screen.getByRole('status')).toHaveTextContent('Chưa thể gửi mã: chính sách đăng ký hiện chưa có hiệu lực.');
  expect(screen.getByRole('button', { name: 'Gửi mã OTP' })).toBeDisabled();
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  expect(api.requestOtp).not.toHaveBeenCalled();
});

test('UC-05: shows MSG07 remaining tries and MSG09 lockout time on registration', async () => {
  const api = otpApi({
    requestOtp: jest.fn().mockResolvedValueOnce({ challengeId: 'challenge-5', expiresInSeconds: 300, resendAfterSeconds: 0 }),
    verifyAndRegister: jest.fn()
      .mockRejectedValueOnce({ code: 'OTP_INCORRECT', status: 400, remainingAttempts: 2 })
      .mockRejectedValueOnce({ code: 'OTP_RATE_LIMITED', status: 429, reason: 'TOO_MANY_WRONG_CODES', retryAfterAt: '2026-11-24T03:45:00.000Z' }),
  });
  renderRegistration(api);
  await reachOtpPhase();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.change(screen.getByRole('textbox', { name: OTP_NAME }), { target: { value: '111111' } });
  fireEvent.click(completeButton());
  expect(await screen.findByRole('alert')).toHaveTextContent('Mã không đúng. Bạn còn 2 lần thử.');

  fireEvent.change(screen.getByRole('textbox', { name: OTP_NAME }), { target: { value: '222222' } });
  fireEvent.click(completeButton());
  expect(await screen.findByRole('alert')).toHaveTextContent('Bạn đã nhập sai quá nhiều lần. Vui lòng thử lại sau 10:45.');
});

test('UC-05: shows MSG10 hourly limit time on registration OTP request in phase 2', async () => {
  const api = otpApi({
    requestOtp: jest.fn().mockRejectedValueOnce({ code: 'OTP_RATE_LIMITED', status: 429, reason: 'HOURLY_LIMIT', retryAfterAt: '2026-11-24T05:10:00.000Z' }),
  });
  renderRegistration(api);
  fillBasic();
  clickContinue();
  fillContact();
  clickSendOtp();
  expect(await screen.findByText('Bạn đã yêu cầu quá nhiều mã. Vui lòng thử lại sau 12:10.')).toBeVisible();
  expect(currentStep()).toHaveTextContent('Liên hệ');
});

test('PET_SITTER intent uses the same three phases and only changes the eyebrow', () => {
  renderRegistration(otpApi(), { intent: 'PET_SITTER' });
  expect(screen.getByText('PawWorld · Ứng tuyển Pet Sitter')).toBeVisible();
  expect(currentStep()).toHaveTextContent('Thông tin cơ bản');
  expect(screen.getByLabelText('Giới tính')).toBeRequired();
});
