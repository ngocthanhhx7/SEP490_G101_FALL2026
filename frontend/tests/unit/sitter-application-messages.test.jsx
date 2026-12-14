import { beforeAll } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ApiError } from '../../src/services/api-client.js';
import { createSitterApplicationApi } from '../../src/services/sitter-application-api.js';
import { SitterApplicationPage } from '../../src/pages/public/SitterApplicationPage.jsx';

jest.mock('../../src/contexts/PublicPolicyContext.jsx', () => ({
  usePublicPolicyCatalog: () => [],
  usePublicPolicyState: () => ({ status: 'ready', catalog: [], live: false, retry: jest.fn() }),
  useRegistrationPolicies: () => ({
    ready: true,
    status: 'success',
    key: 'policy-v1',
    current: () => ({ ready: true, key: 'policy-v1', versions: [{ slug: 'terms', versionId: 'v1' }] }),
    retry: jest.fn()
  })
}));

jest.mock('../../src/services/public-catalog-api.js', () => ({
  loadPublicCatalog: jest.fn(async () => ({
    data: { available: true, services: [{ id: 'svc-1', name: 'Chăm sóc tại nhà' }] }
  }))
}));

function validImage(name = 'photo.jpg', type = 'image/jpeg', size = 1024) {
  const file = new globalThis.File([new Uint8Array(Math.min(size, 16))], name, { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

async function fillRequiredFields(residence = 'Cầu Giấy, Hà Nội') {
  await screen.findByText('Chăm sóc tại nhà');
  fireEvent.change(screen.getByLabelText(/Họ và tên đệm/), { target: { value: 'Nguyễn' } });
  fireEvent.change(screen.getByLabelText(/^Tên/), { target: { value: 'An' } });
  fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'an@example.test' } });
  fireEvent.change(screen.getByLabelText(/Số điện thoại/), { target: { value: '0912345678' } });
  fireEvent.change(screen.getByLabelText(/Ngày sinh/), { target: { value: '1998-05-10' } });
  fireEvent.change(screen.getByLabelText(/Giới tính theo giấy tờ/), { target: { value: 'Nam' } });
  fireEvent.change(screen.getByLabelText(/Nơi cư trú/), { target: { value: residence } });
  fireEvent.change(screen.getByLabelText(/Số CCCD/), { target: { value: '012345678901' } });
  fireEvent.change(screen.getByLabelText(/Ngày cấp giấy tờ/), { target: { value: '2020-05-10' } });
  fireEvent.change(screen.getByLabelText(/Nơi cấp giấy tờ/), { target: { value: 'Cơ quan kiểm thử' } });
  fireEvent.click(screen.getByLabelText(/Toàn thời gian/));
  fireEvent.click(screen.getByLabelText('Chăm sóc tại nhà'));
  fireEvent.change(screen.getByLabelText(/Khu vực mong muốn/), { target: { value: 'Cầu Giấy' } });
  fireEvent.change(screen.getByLabelText(/Kinh nghiệm chăm sóc thú cưng/), {
    target: { value: 'Có hai năm kinh nghiệm chăm sóc chó mèo tại nhà.' }
  });
  fireEvent.change(screen.getByLabelText(/Ảnh mặt trước CCCD/), { target: { files: [validImage('front.jpg')] } });
  fireEvent.change(screen.getByLabelText(/Mặt sau CCCD/), { target: { files: [validImage('back.jpg')] } });
  fireEvent.change(screen.getByLabelText(/Ảnh chân dung/), { target: { files: [validImage('portrait.jpg')] } });
  fireEvent.click(screen.getByLabelText(/Tôi đồng ý với Điều khoản dịch vụ/));
  // The form is split into three phases; every field is filled, so both steps advance.
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục →' }));
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục →' }));
  expect(screen.getByRole('button', { name: /Gửi hồ sơ ứng tuyển/ })).toBeVisible();
}

function makeApi(submitImpl) {
  return {
    uploadsAvailable: true,
    uploadDocument: jest.fn(async (_file, { documentType }) => ({
      documentId: `doc-${documentType}`,
      storageRef: `ref_${documentType}_1234567890`
    })),
    createIdempotencyKey: () => 'synthetic-key-0001',
    submit: jest.fn(submitImpl)
  };
}

beforeAll(() => {
  globalThis.URL.createObjectURL = jest.fn(() => 'blob:synthetic-preview');
  globalThis.URL.revokeObjectURL = jest.fn();
});

test('submits without a residence and keeps the issuer required', async () => {
  const api = makeApi(async () => ({ id: 'app-1', state: 'PENDING', applicationCode: 'a'.repeat(24) }));
  render(<MemoryRouter><SitterApplicationPage api={api} /></MemoryRouter>);
  const address = screen.getByLabelText(/Nơi cư trú/);
  expect(address).not.toBeRequired();
  expect(address.closest('label')).not.toHaveTextContent('*');
  expect(screen.getByLabelText(/Nơi cấp giấy tờ/)).toBeRequired();
  await fillRequiredFields('');
  fireEvent.click(screen.getByRole('button', { name: /Gửi hồ sơ ứng tuyển/ }));
  expect(document.getElementById('sitter-error-residence')).toBeNull();
  expect(await screen.findByText('Đã tiếp nhận hồ sơ')).toBeVisible();
  expect(api.submit.mock.calls[0][0].residence).toBe('');
});

test('requires document particulars before uploading or submitting an application', async () => {
  const api = makeApi(async () => ({ id: 'app-1', state: 'PENDING', applicationCode: 'a'.repeat(24) }));
  render(<MemoryRouter><SitterApplicationPage api={api} /></MemoryRouter>);
  await fillRequiredFields();
  fireEvent.change(screen.getByLabelText(/Giới tính theo giấy tờ/), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: /Gửi hồ sơ ứng tuyển/ }));
  expect(document.getElementById('sitter-error-gender')).toHaveTextContent('Trường này là bắt buộc.');
  expect(api.uploadDocument).not.toHaveBeenCalled();
  expect(api.submit).not.toHaveBeenCalled();
});

test.each([
  ['phone', 'Hồ sơ dùng số điện thoại này vẫn đang được xét duyệt.'],
  ['email', 'Hồ sơ dùng email này vẫn đang được xét duyệt.'],
  ['identityNumber', 'Hồ sơ dùng số CCCD này vẫn đang được xét duyệt.']
])('ST-ONB-09 shows MSG37 at top of form for duplicate %s', async (conflictField, expectedText) => {
  const api = makeApi(async () => {
    throw new ApiError('APPLICATION_ALREADY_PENDING', 409, { conflictField });
  });
  render(<MemoryRouter><SitterApplicationPage api={api} /></MemoryRouter>);
  await fillRequiredFields();
  fireEvent.click(screen.getByRole('button', { name: /Gửi hồ sơ ứng tuyển/ }));
  const alert = await screen.findByText(expectedText);
  expect(alert).toBeVisible();
  const form = screen.getByRole('button', { name: /Gửi hồ sơ ứng tuyển/ }).closest('form');
  expect(form.firstElementChild.textContent).toContain(expectedText);
});

test('unverified submission conflict shows generic MSG37 without disclosing status lookup', async () => {
  const api = makeApi(async () => { throw new ApiError('APPLICATION_SUBMISSION_UNAVAILABLE', 409); });
  render(<MemoryRouter><SitterApplicationPage api={api} /></MemoryRouter>);
  await fillRequiredFields();
  fireEvent.click(screen.getByRole('button', { name: /Gửi hồ sơ ứng tuyển/ }));
  expect(await screen.findByText('Chưa thể tiếp nhận hồ sơ với thông tin này. Nếu bạn đã nộp hồ sơ, vui lòng chờ Paw World gọi điện hoặc liên hệ Paw World.')).toBeVisible();
});

test('ST-ONB-13 shows MSG38 with Vietnam dd/mm/yyyy date at top of form when reapplying within 30 days', async () => {
  const api = makeApi(async () => {
    throw new ApiError('REAPPLY_NOT_AVAILABLE', 409, { reapplyAt: '2026-12-26T17:30:00.000Z', reapplyDate: '27/12/2026' });
  });
  render(<MemoryRouter><SitterApplicationPage api={api} /></MemoryRouter>);
  await fillRequiredFields();
  fireEvent.click(screen.getByRole('button', { name: /Gửi hồ sơ ứng tuyển/ }));
  const alert = await screen.findByText('Bạn có thể nộp lại từ 27/12/2026.');
  expect(alert).toBeVisible();
  const form = screen.getByRole('button', { name: /Gửi hồ sơ ứng tuyển/ }).closest('form');
  expect(form.firstElementChild.textContent).toContain('Bạn có thể nộp lại từ 27/12/2026.');
});

test('ST-ONB-11 rejects oversized image, non-image file and >4MP image with MSG49 under the exact field and clears file', async () => {
  const api = makeApi(async () => ({ id: 'app-1', state: 'PENDING', applicationCode: 'a'.repeat(24) }));
  render(<MemoryRouter><SitterApplicationPage api={api} /></MemoryRouter>);
  await fillRequiredFields();

  const portraitInput = screen.getByLabelText(/Ảnh chân dung/);
  fireEvent.change(portraitInput, { target: { files: [validImage('huge.jpg', 'image/jpeg', 6 * 1024 * 1024)] } });
  expect(screen.getByText('Mỗi tệp phải là ảnh JPG hoặc PNG, tối đa 5 MB và 4 megapixel.')).toBeVisible();
  expect(portraitInput.value).toBe('');
  expect(screen.queryByText('huge.jpg')).not.toBeInTheDocument();

  const docxFile = new globalThis.File(['doc'], 'cv.docx', {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  });
  fireEvent.change(portraitInput, { target: { files: [docxFile] } });
  expect(screen.getByText('Mỗi tệp phải là ảnh JPG hoặc PNG, tối đa 5 MB và 4 megapixel.')).toBeVisible();
  expect(portraitInput.value).toBe('');
  expect(screen.queryByText('cv.docx')).not.toBeInTheDocument();

  const largeDimFile = validImage('wide.png', 'image/png', 1024);
  fireEvent.change(portraitInput, { target: { files: [largeDimFile] } });
  const img = await screen.findByAltText('Ảnh đã chọn: wide.png');
  Object.defineProperty(img, 'naturalWidth', { value: 3000 });
  Object.defineProperty(img, 'naturalHeight', { value: 2000 });
  fireEvent.load(img);
  await waitFor(() => {
    expect(screen.getByText('Mỗi tệp phải là ảnh JPG hoặc PNG, tối đa 5 MB và 4 megapixel.')).toBeVisible();
  });
  expect(screen.queryByText('wide.png')).not.toBeInTheDocument();
  expect(api.submit).not.toHaveBeenCalled();
});

test.each(['unsupported file type', 'image read failure'])('blocks submission after a supporting image %s until the selection is discarded', async failure => {
  const api = makeApi(async () => ({ id: 'app-1', state: 'PENDING', applicationCode: 'a'.repeat(24) }));
  render(<MemoryRouter><SitterApplicationPage api={api} /></MemoryRouter>);
  await fillRequiredFields();
  const input = screen.getByLabelText(/Ảnh chứng chỉ hoặc tài liệu bổ sung/);
  const file = failure === 'unsupported file type'
    ? validImage('certificate.pdf', 'application/pdf')
    : validImage('certificate.jpg');
  fireEvent.change(input, { target: { files: [file] } });
  if (failure === 'image read failure') {
    fireEvent.error(await screen.findByAltText('Ảnh đã chọn: certificate.jpg'));
  }
  const submit = screen.getByRole('button', { name: /Gửi hồ sơ ứng tuyển/ });
  fireEvent.click(submit);
  fireEvent.click(submit);
  expect(api.uploadDocument).not.toHaveBeenCalled();
  expect(api.submit).not.toHaveBeenCalled();
  expect(input).toHaveFocus();
  expect(input).toHaveAttribute('aria-invalid', 'true');

  fireEvent.click(screen.getByRole('button', { name: 'Bỏ ảnh bổ sung lỗi' }));
  fireEvent.click(submit);
  await waitFor(() => expect(api.submit).toHaveBeenCalledTimes(1));
  expect(api.uploadDocument).toHaveBeenCalledTimes(3);
});

test('ST-ONB-10 shows MSG01 under empty email and phone fields while keeping format messages for invalid values', async () => {
  const api = makeApi(async () => ({ id: 'app-1', state: 'PENDING', applicationCode: 'a'.repeat(24) }));
  render(<MemoryRouter><SitterApplicationPage api={api} /></MemoryRouter>);
  await fillRequiredFields();

  const emailInput = screen.getByLabelText(/^Email/);
  const phoneInput = screen.getByLabelText(/Số điện thoại/);
  fireEvent.change(emailInput, { target: { value: '' } });
  fireEvent.change(phoneInput, { target: { value: '   ' } });
  fireEvent.click(screen.getByRole('button', { name: /Gửi hồ sơ ứng tuyển/ }));

  expect(document.getElementById('sitter-error-contactValue')).toHaveTextContent('Trường này là bắt buộc.');
  expect(document.getElementById('sitter-error-phone')).toHaveTextContent('Trường này là bắt buộc.');
  expect(api.submit).not.toHaveBeenCalled();

  expect(emailInput).toHaveFocus();
  expect(screen.queryByRole('button', { name: /Gửi hồ sơ ứng tuyển/ })).not.toBeInTheDocument();

  fireEvent.change(emailInput, { target: { value: 'khong-hop-le' } });
  fireEvent.change(phoneInput, { target: { value: '12345' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục →' }));

  expect(document.getElementById('sitter-error-contactValue')).toHaveTextContent('Vui lòng nhập địa chỉ email hợp lệ.');
  expect(document.getElementById('sitter-error-phone')).toHaveTextContent('Vui lòng nhập số điện thoại hợp lệ (10 số, bắt đầu bằng 0).');
  expect(api.submit).not.toHaveBeenCalled();
});

test.each([
  ['email', 'sitter-error-contactValue', 'Email này đã thuộc về một tài khoản. Vui lòng dùng email khác.'],
  ['phone', 'sitter-error-phone', 'Số điện thoại này đã thuộc về một tài khoản. Vui lòng dùng số điện thoại khác.']
])('ST-ONB-08 shows MSG40 under %s field when contact already belongs to an account', async (conflictField, errorId, expectedText) => {
  const api = makeApi(async () => {
    throw new ApiError('CONTACT_UNAVAILABLE', 409, {
      conflictField,
      fieldErrors: { [conflictField]: expectedText }
    });
  });
  render(<MemoryRouter><SitterApplicationPage api={api} /></MemoryRouter>);
  await fillRequiredFields();
  fireEvent.click(screen.getByRole('button', { name: /Gửi hồ sơ ứng tuyển/ }));

  await waitFor(() => {
    expect(document.getElementById(errorId)).toHaveTextContent(expectedText);
    // The contact fields live in phase 1, so the form moves back there to show the error.
    expect(document.getElementById(errorId)).toBeVisible();
  });
  expect(screen.getByRole('button', { name: 'Tiếp tục →' })).toBeVisible();
  expect(screen.getAllByText(expectedText)).toHaveLength(1);
});

test('ST-ONB-08 shows the generic MSG37 above the form for a signed-out guest', async () => {
  const fetchImpl = jest.fn(async path => {
    if (path.endsWith('/intake')) {
      return { ok: true, status: 200, json: async () => ({ meta: { schemaVersion: 1 }, data: { csrfToken: 'a'.repeat(64) } }) };
    }
    return {
      ok: false,
      status: 409,
      json: async () => ({
        meta: { schemaVersion: 1 },
        error: {
          code: 'APPLICATION_SUBMISSION_UNAVAILABLE',
          message: 'An application cannot be submitted at this time'
        }
      })
    };
  });
  const api = createSitterApplicationApi({
    fetchImpl,
    getCsrfToken: () => null,
    uploadDocumentImpl: jest.fn(async (_file, { documentType }) => ({
      documentId: `doc-${documentType}`,
      storageRef: `ref_${documentType}_1234567890`
    })),
    keyFactory: () => 'synthetic-guest-key-0001'
  });
  await api.loadIntake();

  render(<MemoryRouter><SitterApplicationPage api={api} /></MemoryRouter>);
  await fillRequiredFields();
  const submit = screen.getByRole('button', { name: /Gửi hồ sơ ứng tuyển/ });
  fireEvent.click(submit);

  const message = await screen.findByText('Chưa thể tiếp nhận hồ sơ với thông tin này. Nếu bạn đã nộp hồ sơ, vui lòng chờ Paw World gọi điện hoặc liên hệ Paw World.');
  expect(message).toBeVisible();
  expect(submit.closest('form').firstElementChild).toContainElement(message);
  expect(document.getElementById('sitter-error-contactValue')).toBeNull();
  expect(document.getElementById('sitter-error-phone')).toBeNull();
  const submitCall = fetchImpl.mock.calls.find(([path]) => path === '/api/v1/applications');
  expect(submitCall[1].headers).not.toHaveProperty('X-CSRF-Token');
});

test('ST-ONB-08 R3 MSG50 shows MSG50 with Vietnam hh:mm at top of form when rate limited', async () => {
  const fetchImpl = jest.fn(async path => {
    if (path.endsWith('/intake')) {
      return { ok: true, status: 200, json: async () => ({ meta: { schemaVersion: 1 }, data: { csrfToken: 'a'.repeat(64) } }) };
    }
    return {
      ok: false,
      status: 429,
      json: async () => ({
        meta: { schemaVersion: 1 },
        error: {
          code: 'APPLICATION_RATE_LIMITED',
          message: 'Too many applications have been sent. Please try again after 15:30.',
          retryAfterAt: '2026-11-29T08:30:00.000Z',
          retryAfterSeconds: 2400
        }
      })
    };
  });
  const api = createSitterApplicationApi({
    fetchImpl,
    getCsrfToken: () => null,
    uploadDocumentImpl: jest.fn(async (_file, { documentType }) => ({
      documentId: `doc-${documentType}`,
      storageRef: `ref_${documentType}_1234567890`
    })),
    keyFactory: () => 'synthetic-guest-rate-0001'
  });
  await api.loadIntake();

  render(<MemoryRouter><SitterApplicationPage api={api} /></MemoryRouter>);
  await fillRequiredFields();
  fireEvent.click(screen.getByRole('button', { name: /Gửi hồ sơ ứng tuyển/ }));

  const expectedText = 'Bạn đã gửi quá nhiều hồ sơ. Vui lòng thử lại sau 15:30.';
  const alert = await screen.findByText(expectedText);
  expect(alert).toBeVisible();
  const form = screen.getByRole('button', { name: /Gửi hồ sơ ứng tuyển/ }).closest('form');
  expect(form.firstElementChild.textContent).toContain(expectedText);
  expect(document.getElementById('sitter-error-contactValue')).toBeNull();
  expect(document.getElementById('sitter-error-phone')).toBeNull();
});

test('ST3-40a / ST-ONB-24 step 4 shows MSG01 under policy consent checkbox when unticked and does not submit', async () => {
  const api = makeApi(async () => ({ id: 'app-1', state: 'PENDING', applicationCode: 'a'.repeat(24) }));
  render(<MemoryRouter><SitterApplicationPage api={api} /></MemoryRouter>);
  await fillRequiredFields();

  const consentCheckbox = screen.getByLabelText(/Tôi đồng ý với Điều khoản dịch vụ/);
  fireEvent.click(consentCheckbox);
  expect(consentCheckbox).not.toBeChecked();

  fireEvent.click(screen.getByRole('button', { name: /Gửi hồ sơ ứng tuyển/ }));

  const consentContainer = consentCheckbox.closest('.registration-consent');
  expect(consentContainer.querySelector('[role="alert"]')).toHaveTextContent('Trường này là bắt buộc.');
  expect(consentCheckbox).toHaveFocus();
  expect(api.uploadDocument).not.toHaveBeenCalled();
  expect(api.submit).not.toHaveBeenCalled();
});

test.each([
  ['under 18 today (MSG39)', () => { const d = new Date(); return `${d.getFullYear() - 17}-01-01`; },
    'Bạn phải đủ 18 tuổi để trở thành người chăm sóc thú cưng.'],
  ['after today', () => '2999-01-01', 'Ngày sinh không được sau ngày hôm nay.'],
  ['before 1900', () => '1899-12-31', 'Ngày sinh không hợp lệ.'],
])('date of birth %s is refused under the field before submitting', async (_, birthDate, message) => {
  const api = makeApi(async () => ({ id: 'app-1', state: 'PENDING', applicationCode: 'a'.repeat(24) }));
  render(<MemoryRouter><SitterApplicationPage api={api} /></MemoryRouter>);
  await fillRequiredFields();
  fireEvent.click(screen.getByRole('button', { name: 'Quay lại bước 1: Thông tin cá nhân' }));
  fireEvent.change(screen.getByLabelText(/Ngày sinh/), { target: { value: birthDate() } });
  fireEvent.change(screen.getByLabelText(/Ngày cấp giấy tờ/), { target: { value: '2020-05-10' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục →' }));
  expect(document.getElementById('sitter-error-dateOfBirth')).toHaveTextContent(message);
  expect(screen.getByLabelText(/Ngày sinh/)).toHaveFocus();
  expect(api.submit).not.toHaveBeenCalled();
});

test('the server MSG39 for an under-age applicant shows under the date of birth', async () => {
  const api = makeApi(async () => { throw Object.assign(new Error('age'), { code: 'AGE_REQUIREMENT_NOT_MET', status: 422 }); });
  render(<MemoryRouter><SitterApplicationPage api={api} /></MemoryRouter>);
  await fillRequiredFields();
  fireEvent.click(screen.getByRole('button', { name: /Gửi hồ sơ ứng tuyển/ }));
  await waitFor(() => expect(document.getElementById('sitter-error-dateOfBirth'))
    .toHaveTextContent('Bạn phải đủ 18 tuổi để trở thành người chăm sóc thú cưng.'));
});

test('ST-ONB-01 shows application code and Pending status label on confirmation screen', async () => {
  const code = 'PWC-APP-20261213-001';
  const api = makeApi(async () => ({ id: 'app-1', state: 'PENDING', applicationCode: code }));
  render(<MemoryRouter><SitterApplicationPage api={api} /></MemoryRouter>);
  await fillRequiredFields();
  fireEvent.click(screen.getByRole('button', { name: /Gửi hồ sơ ứng tuyển/ }));
  expect(await screen.findByRole('heading', { name: 'Đã tiếp nhận hồ sơ' })).toBeVisible();
  expect(screen.getByText(code)).toBeVisible();
  expect(screen.getByText('Trạng thái: Chờ duyệt')).toBeVisible();
});
