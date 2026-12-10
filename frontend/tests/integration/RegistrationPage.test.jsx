import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { SessionProvider, useSession } from '../../src/contexts/SessionContext.jsx';
import { PublicPolicyProvider } from '../../src/contexts/PublicPolicyContext.jsx';
import { RegistrationPage } from '../../src/pages/public/RegistrationPage.jsx';
import { loadPublicCatalog } from '../../src/services/public-catalog-api.js';

jest.mock('../../src/services/public-catalog-api.js', () => ({ loadPublicCatalog: jest.fn() }));
const policies = ['terms', 'privacy'].map(slug => ({ slug, versionId: `synthetic-${slug}`, status: 'APPROVED', approvedAt: '2020-01-01', effectiveAt: '2020-01-01' }));
const user = { id: 'synthetic-user', displayName: 'Nguyễn Văn A', roles: ['CUSTOMER'] };
function applicationApi(overrides = {}) {
  return { uploadsAvailable: true, loadIntake: jest.fn(async () => ({ data: { contactValue: 'sitter@example.test', uploadsAvailable: true, application: null } })),
    getMine: jest.fn(async () => ({ data: { application: null } })),
    uploadDocument: jest.fn(async () => ({ documentId: 'synthetic-doc-id', storageRef: 'synthetic-storage-ref' })),
    createIdempotencyKey: () => 'synthetic-application-key', submit: jest.fn(async () => ({ id: 'app-1', state: 'PENDING', applicationCode: 'synthetic-secret-receipt-code' })), ...overrides };
}
function LocationProbe(){const location=useLocation();return <output data-testid="application-route">{location.pathname}</output>;}
function view({ adapter = { resolve: async () => ({ status: 'authenticated', user }) }, api = applicationApi(), registrationApi, route = '/register?role=sitter', currentPolicies = policies } = {}) {
  render(<MemoryRouter initialEntries={[route]}><SessionProvider adapter={adapter}><PublicPolicyProvider policies={currentPolicies}>
    <LocationProbe />
    <Routes>
      <Route path="/" element={<h1>Trang chủ</h1>} />
      <Route path="/register" element={<RegistrationPage applicationApi={api} registrationApi={registrationApi} />} />
      <Route path="/sitter/apply" element={<RegistrationPage initialSitter applicationApi={api} />} />
      <Route path="/sitter/application-status" element={<h1>Hồ sơ ứng tuyển</h1>} />
    </Routes>
  </PublicPolicyProvider></SessionProvider></MemoryRouter>);
  return api;
}
async function fillPersonalPhase() {
  const region = await screen.findByRole('region', { name: 'Kể chúng mình nghe về bạn' });
  const page = within(region);
  fireEvent.change(page.getByLabelText(/^Họ và tên đệm/), { target: { value: 'Nguyễn Văn' } });
  fireEvent.change(page.getByLabelText(/^Tên/), { target: { value: 'A' } });
  fireEvent.change(page.getByLabelText(/^Email/), { target: { value: 'sitter@example.test' } });
  fireEvent.change(page.getByLabelText(/^Số điện thoại/), { target: { value: '0912345678' } });
  fireEvent.change(page.getByLabelText(/^Ngày sinh/), { target: { value: '1998-04-12' } });
  fireEvent.change(page.getByLabelText(/^Giới tính theo giấy tờ/), { target: { value: 'Nữ' } });
  fireEvent.change(page.getByLabelText(/^Nơi cư trú/), { target: { value: 'Cầu Giấy, Hà Nội' } });
  fireEvent.change(page.getByLabelText(/^Số CCCD/), { target: { value: 'TEST12345678' } });
  fireEvent.change(page.getByLabelText(/^Ngày cấp giấy tờ/), { target: { value: '2020-04-12' } });
  fireEvent.change(page.getByLabelText(/^Nơi cấp giấy tờ/), { target: { value: 'Cơ quan kiểm thử' } });
  fireEvent.click(page.getByRole('button', { name: 'Tiếp tục →' }));
  return page;
}
async function fillApplication() {
  const page = await fillPersonalPhase();
  fireEvent.click(page.getByLabelText('Bán thời gian (Part-time)'));
  fireEvent.click(await page.findByRole('checkbox', { name: 'Dắt chó đi dạo' }));
  fireEvent.change(page.getByLabelText(/^Khu vực mong muốn/), { target: { value: 'Khu vực thử nghiệm, Hà Nội' } });
  fireEvent.change(page.getByLabelText(/^Kinh nghiệm/), { target: { value: 'Có kinh nghiệm chăm sóc chó mèo tại nhà.' } });
  fireEvent.click(page.getByRole('button', { name: 'Tiếp tục →' }));
  fireEvent.change(page.getByLabelText(/^Ảnh mặt trước CCCD/), { target: { files: [new globalThis.File(['synthetic-image'], 'identity.png', { type: 'image/png' })] } });
  for (const label of ['Mặt sau CCCD','Ảnh chân dung']) fireEvent.change(page.getByLabelText(new RegExp('^'+label)), {target:{files:[new globalThis.File(['synthetic-'+label], label+'.png',{type:'image/png'})]}});
  fireEvent.click(page.getByRole('checkbox', { name: /Tôi đồng ý/ }));
  return page;
}
function backToWorkPhase(page) {
  fireEvent.click(page.getByRole('button', { name: 'Quay lại bước 2: Công việc mong muốn' }));
}
async function fillCustomerBasics() {
  fireEvent.change(await screen.findByLabelText('Họ và tên đệm'), { target: { value: 'Nguyễn Văn' } });
  fireEvent.change(screen.getByLabelText('Tên'), { target: { value: 'A' } });
  fireEvent.change(screen.getByLabelText('Ngày sinh'), { target: { value: '05/09/1995' } });
  fireEvent.change(screen.getByLabelText('Giới tính'), { target: { value: 'FEMALE' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
}
async function registerCustomer(email) {
  await fillCustomerBasics();
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: email } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Số điện thoại' }), { target: { value: '0912345678' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi mã OTP' }));
  fireEvent.change(await screen.findByRole('textbox', { name: 'Mã OTP gồm 6 chữ số' }), { target: { value: '123456' } });
  fireEvent.click(screen.getByLabelText('Tôi đồng ý với các chính sách áp dụng của Paw World Care.'));
  fireEvent.click(screen.getByRole('button', { name: 'Hoàn tất đăng ký' }));
}
beforeEach(() => {
  URL.createObjectURL = jest.fn(() => 'blob:synthetic-private-preview');
  URL.revokeObjectURL = jest.fn();
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  loadPublicCatalog.mockResolvedValue({ data: { available: true, services: [{ id: 'walk', name: 'Dắt chó đi dạo' }, { id: 'visit', name: 'Ghé thăm và chơi cùng bé' }] } });
});

test('shows MSG49 under the invalid identity side without disclosing the selected filename', async () => {
  const api = view();
  const page = await fillApplication();
  const input = page.getByLabelText(/^Mặt sau CCCD/);
  fireEvent.change(input, { target: { files: [new globalThis.File(['invalid'], 'private-filename.pdf', { type: 'application/pdf' })] } });
  expect(await page.findByText('Mỗi tệp phải là ảnh JPG hoặc PNG, tối đa 5 MB và 4 megapixel.')).toBeVisible();
  expect(page.queryByText(/private-filename\.pdf/)).not.toBeInTheDocument();
  fireEvent.click(page.getByRole('button', { name: 'Gửi hồ sơ ứng tuyển →' }));
  expect(api.uploadDocument).not.toHaveBeenCalled();
});

test('Guest opens the application directly without registering an account or verifying email first', async () => {
  const adapter = { resolve: jest.fn().mockResolvedValueOnce({ status: 'guest' }).mockResolvedValue({ status: 'authenticated', user }) };
  const registrationApi = { requestOtp: jest.fn(async () => ({ challengeId: 'synthetic-challenge', resendAfterSeconds: 60, expiresInSeconds: 300 })),
    verifyAndRegister: jest.fn(async () => ({ authenticated: true, user })) };
  const api = view({ adapter, registrationApi });
  expect(await screen.findByRole('heading', { name: 'Kể chúng mình nghe về bạn' })).toBeVisible();
  expect(screen.getByLabelText(/^Email/)).not.toHaveAttribute('readonly');
  expect(screen.getByLabelText(/^Số điện thoại/)).toBeRequired();
  expect(registrationApi.requestOtp).not.toHaveBeenCalled();
  expect(registrationApi.verifyAndRegister).not.toHaveBeenCalled();
  expect(api.loadIntake).toHaveBeenCalled();
});

test('unavailable SMS keeps the customer on registration and suggests email', async () => {
  const adapter = { resolve: async () => ({ status: 'guest' }) };
  const registrationApi = { requestOtp: jest.fn().mockRejectedValue({ code: 'SMS_UNAVAILABLE', status: 503 }) };
  view({ adapter, registrationApi, route: '/register?role=customer' });
  await fillCustomerBasics();
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'customer@example.test' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Số điện thoại' }), { target: { value: '0912345678' } });
  fireEvent.click(within(screen.getByRole('group', { name: 'Nhận mã OTP qua' })).getByRole('radio', { name: 'Số điện thoại' }));
  fireEvent.click(screen.getByRole('button', { name: 'Gửi mã OTP' }));
  expect(await screen.findByText('SMS hiện không khả dụng. Bạn có thể đăng ký bằng email.')).toBeVisible();
  expect(registrationApi.requestOtp).toHaveBeenCalledWith({ channel: 'PHONE', contact: '+84912345678',
    secondaryContact: { channel: 'EMAIL', contact: 'customer@example.test' } });
  expect(within(screen.getByRole('group', { name: 'Nhận mã OTP qua' })).getByRole('radio', { name: 'Email' })).toBeEnabled();
  expect(screen.getByRole('textbox', { name: 'Email' })).toHaveValue('customer@example.test');
  expect(screen.queryByLabelText('Mã OTP gồm 6 chữ số')).not.toBeInTheDocument();
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
});

test('customer tab shows one three-step bar inside the card and the sitter tab keeps its process steps', async () => {
  const adapter = { resolve: async () => ({ status: 'guest' }) };
  view({ adapter, route: '/register' });
  const customerSteps = await screen.findByRole('navigation', { name: 'Các bước đăng ký' });
  expect(within(customerSteps).getAllByRole('listitem').map(item => item.textContent)).toEqual(
    expect.arrayContaining([expect.stringContaining('Thông tin cơ bản'), expect.stringContaining('Liên hệ'), expect.stringContaining('Xác thực')])
  );
  expect(screen.queryByText('Xác minh liên hệ')).not.toBeInTheDocument();
  expect(screen.queryByRole('list', { name: 'Các bước ứng tuyển' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Pet Sitter' }));
  expect(await screen.findByRole('list', { name: 'Các bước ứng tuyển' })).toBeVisible();
  expect(await screen.findByRole('navigation', { name: 'Các bước điền hồ sơ' })).toBeVisible();
  expect(screen.queryByRole('navigation', { name: 'Các bước đăng ký' })).not.toBeInTheDocument();
});

test('uses both submitted contacts, selected services and private upload references to submit once', async () => {
  const api = view();
  const page = await fillApplication();
  backToWorkPhase(page);
  fireEvent.click(page.getByRole('checkbox', { name: 'Ghé thăm và chơi cùng bé' }));
  fireEvent.click(page.getByRole('button', { name: 'Tiếp tục →' }));
  expect(page.getByRole('img', { name: 'Ảnh đã chọn: identity.png' })).toBeVisible();
  fireEvent.click(page.getByRole('button', { name: 'Gửi hồ sơ ứng tuyển →' }));
  expect(await screen.findByRole('heading', { name: 'Đã tiếp nhận hồ sơ' })).toBeVisible();
  expect(api.submit).toHaveBeenCalledTimes(1);
  expect(api.submit).toHaveBeenCalledWith(expect.objectContaining({ employmentType: 'PART_TIME', email: 'sitter@example.test', phone: '0912345678',
    gender: 'Nữ', residence: 'Cầu Giấy, Hà Nội', identityIssuedOn: '2020-04-12', identityIssuedBy: 'Cơ quan kiểm thử',
    requestedServices: ['Dắt chó đi dạo', 'Ghé thăm và chơi cùng bé'], documents: ['IDENTITY_FRONT','IDENTITY_BACK','PORTRAIT'].map(documentType=>({documentId:'synthetic-doc-id',storageRef:'synthetic-storage-ref',documentType})) }), { key: 'synthetic-application-key' });
  expect(screen.getByText('synthetic-secret-receipt-code')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Theo dõi hồ sơ →' })).toHaveAttribute('href', '/sitter/application-status');
});

test('an uncertain response retries with the same command and does not re-upload files', async () => {
  const api = view({ api: applicationApi({ submit: jest.fn().mockRejectedValueOnce({ code: 'TIMEOUT' })
    .mockResolvedValueOnce({ id: 'app-1', state: 'PENDING', applicationCode: 'same-key-receipt' }) }) });
  const page = await fillApplication();
  fireEvent.click(page.getByRole('button', { name: 'Gửi hồ sơ ứng tuyển →' }));
  await screen.findByText('Chưa gửi được hồ sơ');
  fireEvent.click(page.getByRole('button', { name: 'Gửi hồ sơ ứng tuyển →' }));
  expect(await screen.findByRole('heading', { name: 'Đã tiếp nhận hồ sơ' })).toBeVisible();
  expect(api.uploadDocument).toHaveBeenCalledTimes(3);
  expect(api.submit.mock.calls[0]).toEqual(api.submit.mock.calls[1]);
});

test('full-time selection is submitted instead of the previous part-time choice', async () => {
  const api = view();
  const page = await fillApplication();
  backToWorkPhase(page);
  fireEvent.click(page.getByRole('radio', { name: 'Toàn thời gian (Full-time)' }));
  expect(page.getByRole('radio', { name: 'Bán thời gian (Part-time)' })).not.toBeChecked();
  fireEvent.click(page.getByRole('button', { name: 'Tiếp tục →' }));
  fireEvent.click(page.getByRole('button', { name: 'Gửi hồ sơ ứng tuyển →' }));
  await screen.findByRole('heading', { name: 'Đã tiếp nhận hồ sơ' });
  expect(api.submit).toHaveBeenCalledWith(expect.objectContaining({ employmentType: 'FULL_TIME' }), expect.anything());
});

test('employment preference is required and starts without a default choice', async () => {
  const api = view();
  const region = await screen.findByRole('region', { name: 'Kể chúng mình nghe về bạn' });
  fireEvent.click(within(region).getByRole('button', { name: 'Tiếp tục →' }));
  expect(document.getElementById('sitter-error-gender')).toHaveTextContent('Trường này là bắt buộc.');
  expect(within(region).queryAllByRole('radio')).toHaveLength(0);
  const page = await fillPersonalPhase();
  const radios = page.getAllByRole('radio');
  expect(radios).toHaveLength(2);
  for (const radio of radios) expect(radio).not.toBeChecked();
  fireEvent.click(page.getByRole('button', { name: 'Tiếp tục →' }));
  expect(document.getElementById('sitter-error-employmentType')).toHaveTextContent('Trường này là bắt buộc.');
  expect(page.getByRole('navigation', { name: 'Các bước điền hồ sơ' }).querySelector('[aria-current="step"]')).toHaveTextContent('Công việc mong muốn');
  fireEvent.click(page.getByRole('button', { name: 'Quay lại bước 1: Thông tin cá nhân' }));
  expect(page.getByLabelText(/^Họ và tên đệm/)).toHaveValue('Nguyễn Văn');
  expect(page.getByLabelText(/^Họ và tên đệm/)).toHaveFocus();
  expect(api.uploadDocument).not.toHaveBeenCalled();
});

test.each(['PENDING', 'UNDER_REVIEW', 'INTERVIEW'])('opens the status page directly for a signed-in owner with a %s application', async state => {
  const api = view({ route: '/sitter/apply', api: applicationApi({
    getMine: jest.fn(async () => ({ data: { application: { id: 'owned', state } } }))
  }) });
  await waitFor(() => expect(screen.getByTestId('application-route')).toHaveTextContent('/sitter/application-status'));
  expect(api.getMine).toHaveBeenCalled();
  expect(api.loadIntake).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Gửi hồ sơ ứng tuyển →' })).not.toBeInTheDocument();
});

test('missing storage or unapproved policies never report a successful submission', async () => {
  const api = view({ api: applicationApi({ loadIntake: async () => ({ data: { contactValue: 'sitter@example.test', uploadsAvailable: false } }) }), currentPolicies: [] });
  expect(await screen.findByText('Chưa mở tiếp nhận giấy tờ')).toBeVisible();
  await fillApplication();
  expect(screen.getByRole('button', { name: 'Gửi hồ sơ ứng tuyển →' })).toBeDisabled();
  expect(api.submit).not.toHaveBeenCalled();
});

test('file and required-field validation happens before any upload', async () => {
  const api = view();
  const page = await fillApplication();
  fireEvent.change(page.getByLabelText(/^Ảnh mặt trước CCCD/), { target: { files: [new globalThis.File(['fake'], 'not-supported.pdf', { type: 'application/pdf' })] } });
  expect(await screen.findByText('Mỗi tệp phải là ảnh JPG hoặc PNG, tối đa 5 MB và 4 megapixel.')).toBeVisible();
  fireEvent.click(page.getByRole('button', { name: 'Gửi hồ sơ ứng tuyển →' }));
  expect(api.uploadDocument).not.toHaveBeenCalled();
});

test('selected images preview, enlarge and remove locally without uploading', async () => {
  const api = view();
  const page = await fillApplication();
  expect(page.getByRole('img', { name: 'Ảnh đã chọn: identity.png' })).toHaveAttribute('src', 'blob:synthetic-private-preview');
  fireEvent.click(page.getByRole('button', { name: 'Xem trước identity.png' }));
  expect(screen.getByRole('dialog', { name: 'Xem trước giấy tờ' })).toBeVisible();
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Đóng' }));
  fireEvent.click(page.getByRole('button', { name: 'Xóa identity.png' }));
  expect(page.queryByRole('img', { name: 'Ảnh đã chọn: identity.png' })).not.toBeInTheDocument();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:synthetic-private-preview');
  expect(api.uploadDocument).not.toHaveBeenCalled();
});

test('a rejected supporting image identifies that file without marking the identity image', async () => {
  const api = view({ api: applicationApi({ uploadDocument: jest.fn()
    .mockResolvedValueOnce({ documentId: 'identity-document', storageRef: 'identity-reference' })
    .mockResolvedValueOnce({ documentId: 'back-document', storageRef: 'back-reference' })
    .mockResolvedValueOnce({ documentId: 'portrait-document', storageRef: 'portrait-reference' })
    .mockRejectedValueOnce({ code: 'INVALID_DOCUMENT', status: 422 }) }) });
  const page = await fillApplication();
  fireEvent.change(page.getByLabelText(/^Ảnh chứng chỉ/), { target: { files: [new globalThis.File(['synthetic'], 'certificate.png', { type: 'image/png' })] } });
  fireEvent.click(page.getByRole('button', { name: 'Gửi hồ sơ ứng tuyển →' }));
  await waitFor(() => expect(page.getByLabelText(/^Ảnh chứng chỉ/)).toHaveFocus());
  expect(page.getByLabelText(/^Ảnh mặt trước CCCD/)).toHaveAttribute('aria-invalid', 'false');
  expect(page.getAllByText('Mỗi tệp phải là ảnh JPG hoặc PNG, tối đa 5 MB và 4 megapixel.').length).toBeGreaterThan(0);
  expect(api.submit).not.toHaveBeenCalled();
});

test('oversize pixel count blocks upload and server field errors focus their field', async () => {
  const api = view({ api: applicationApi({ submit: jest.fn().mockRejectedValue({ code: 'VALIDATION_FAILED', status: 422,
    fieldErrors: { workAreas: 'Khu vực tối đa 80 ký tự.' } }) }) });
  const page = await fillApplication();
  const image = page.getByRole('img', { name: 'Ảnh đã chọn: identity.png' });
  Object.defineProperties(image, { naturalWidth: { value: 3840, configurable: true }, naturalHeight: { value: 2160, configurable: true } });
  fireEvent.load(image);
  expect(await page.findByText('Mỗi tệp phải là ảnh JPG hoặc PNG, tối đa 5 MB và 4 megapixel.')).toBeVisible();
  expect(page.queryByRole('img', { name: 'Ảnh đã chọn: identity.png' })).not.toBeInTheDocument();
  fireEvent.click(page.getByRole('button', { name: 'Gửi hồ sơ ứng tuyển →' }));
  expect(api.uploadDocument).not.toHaveBeenCalled();
  fireEvent.change(page.getByLabelText(/^Ảnh mặt trước CCCD/), { target: { files: [new globalThis.File(['replacement'], 'new.png', { type: 'image/png' })] } });
  fireEvent.click(page.getByRole('button', { name: 'Gửi hồ sơ ứng tuyển →' }));
  await waitFor(() => expect(page.getByLabelText(/^Khu vực mong muốn/)).toHaveFocus());
  expect(page.getAllByText('Khu vực tối đa 80 ký tự.').length).toBeGreaterThan(0);
});

test('rejection uses server eligibility and refresh opens a new form without trusting the device date', async () => {
  const rejected = { id: 'owned-rejected', state: 'REJECTED',
    reapplyAt: '2026-12-27T17:30:00Z', reapplyDate: '28/12/2026', canReapply: false };
  const api = applicationApi({ getMine: jest.fn()
    .mockResolvedValueOnce({ data: { application: rejected } })
    .mockResolvedValueOnce({ data: { application: { ...rejected, canReapply: true } } }) });
  view({ api });
  expect(await screen.findByText('Bạn có thể nộp lại từ 28/12/2026.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Tiếp tục →' })).toBeDisabled();
  expect(api.loadIntake).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Cập nhật trạng thái hồ sơ' }));
  expect(await screen.findByRole('heading', { name: 'Kể chúng mình nghe về bạn' })).toBeVisible();
  expect(api.uploadDocument).not.toHaveBeenCalled();
  expect(api.submit).not.toHaveBeenCalled();
});

test('pending decision details are not displayed as a rejection reason', async () => {
  view({ api: applicationApi({ getMine: async () => ({ data: {
    application: { id: 'owned-interview', state: 'INTERVIEW', rejectionReason: 'Internal review note' }
  } }) }) });
  await waitFor(()=>expect(screen.getByTestId('application-route')).toHaveTextContent('/sitter/application-status'));
  expect(screen.queryByText('Internal review note')).not.toBeInTheDocument();
});

test('IT-FE01-UC01-08: keeps the registration success step visible with MSG47 and Go to my account opens Home Page', async () => {
  const adapter = {
    resolve: jest.fn()
      .mockResolvedValueOnce({ status: 'guest' })
      .mockResolvedValue({ status: 'authenticated', user }),
  };
  const registrationApi = {
    requestOtp: jest.fn(async () => ({ challengeId: 'reg-success-challenge', resendAfterSeconds: 60, expiresInSeconds: 300, maskedContact: 'n*****@example.test' })),
    verifyAndRegister: jest.fn(async () => ({ authenticated: true, user })),
  };
  view({ adapter, registrationApi, route: '/register' });
  await registerCustomer('new-customer@example.test');

  expect(await screen.findByText('Chào mừng Nguyễn Văn A đến với Paw World Care! Tài khoản của bạn đã sẵn sàng.')).toBeVisible();
  await waitFor(() => expect(adapter.resolve).toHaveBeenCalledTimes(2));
  expect(screen.getByTestId('application-route')).toHaveTextContent('/register');
  const goHome = screen.getByRole('link', { name: 'Vào trang khách hàng' });
  expect(goHome).toHaveAttribute('href', '/');
  fireEvent.click(goHome);
  expect(await screen.findByRole('heading', { name: 'Trang chủ' })).toBeVisible();
  expect(screen.getByTestId('application-route')).toHaveTextContent('/');
});

test('IT-FE01-UC01-08: preserves MSG47 success step even when identity shell remounts after registration', async () => {
  const adapter = {
    resolve: jest.fn()
      .mockResolvedValueOnce({ status: 'guest' })
      .mockResolvedValue({ status: 'authenticated', user }),
  };
  const registrationApi = {
    requestOtp: jest.fn(async () => ({ challengeId: 'remount-challenge', resendAfterSeconds: 60, expiresInSeconds: 300, maskedContact: 'n*****@example.test' })),
    verifyAndRegister: jest.fn(async () => ({ authenticated: true, user })),
  };
  function IdentityRemountShell() {
    const session = useSession();
    const identity = session.user ? `${session.user.id}:${session.user.roles[0]}` : 'guest';
    return <div key={identity}>
      <LocationProbe />
      <Routes>
        <Route path="/" element={<h1>Trang chủ</h1>} />
        <Route path="/register" element={<RegistrationPage applicationApi={applicationApi()} registrationApi={registrationApi} />} />
      </Routes>
    </div>;
  }
  render(<MemoryRouter initialEntries={['/register']}><SessionProvider adapter={adapter}><PublicPolicyProvider policies={policies}>
    <IdentityRemountShell />
  </PublicPolicyProvider></SessionProvider></MemoryRouter>);
  await registerCustomer('remount@example.test');

  await waitFor(() => expect(adapter.resolve).toHaveBeenCalledTimes(2));
  expect(await screen.findByText('Chào mừng Nguyễn Văn A đến với Paw World Care! Tài khoản của bạn đã sẵn sàng.')).toBeVisible();
  expect(screen.getByTestId('application-route')).toHaveTextContent('/register');
  fireEvent.click(screen.getByRole('link', { name: 'Vào trang khách hàng' }));
  expect(await screen.findByRole('heading', { name: 'Trang chủ' })).toBeVisible();
});
