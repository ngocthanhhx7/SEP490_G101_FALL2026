import { useEffect as mockUseEffect } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AdminUsersPage } from '../../src/pages/admin/AdminUsersPage.jsx';
import { SitterApplicationReviewPage } from '../../src/pages/admin/SitterApplicationReviewPage.jsx';
import { SitterApplicationPage } from '../../src/pages/public/SitterApplicationPage.jsx';

jest.mock('../../src/contexts/SessionContext.jsx', () => ({
  useSession: () => ({
    status: 'authenticated',
    user: { id: 'admin-1', displayName: 'Quản trị viên', roles: ['ADMIN'] },
    getCsrfToken: () => 'synthetic-csrf',
    invalidate: jest.fn(),
    logout: jest.fn()
  })
}));
jest.mock('../../src/components/common/WorkspaceAnalytics.jsx', () => ({
  WorkspaceAnalytics: () => <section aria-label="Phân tích tổng quan" />
}));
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
jest.mock('../../src/components/payroll/EmploymentContractEditor.jsx', () => ({
  EmploymentContractEditor: ({ onVerified }) => {
    mockUseEffect(() => { onVerified?.(true); }, [onVerified]);
    return <section aria-label="Hợp đồng lao động" />;
  }
}));

beforeEach(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  globalThis.URL.createObjectURL = jest.fn(() => 'blob:synthetic-preview');
  globalThis.URL.revokeObjectURL = jest.fn();
});

test('IT-N22: Admin creates staff account from AdminUsersPage with noValidate + MSG01, per-field MSG05 on duplicates, and keeps role change available', async () => {
  const createdStaff = {
    id: '2'.repeat(24),
    displayName: 'Nguyễn Minh Quân',
    roles: ['STAFF'],
    state: 'ACTIVE',
    version: 0,
    createdAt: '2026-12-06T12:00:00.000Z',
    updatedAt: '2026-12-06T12:00:00.000Z',
    contacts: [{ channel: 'EMAIL', maskedValue: 'q•••@example.test' }]
  };
  let users = [];
  let rejectDuplicateOnce = true;
  const api = jest.fn(async (path, options = {}) => {
    if (path === '/users/staff' && options.method === 'POST') {
      if (rejectDuplicateOnce) {
        rejectDuplicateOnce = false;
        throw {
          status: 409,
          code: 'CONTACT_ALREADY_LINKED',
          fieldErrors: {
            email: 'Email này đã được tài khoản khác sử dụng.',
            phone: 'Số điện thoại này đã được tài khoản khác sử dụng.'
          }
        };
      }
      users = [createdStaff];
      return { status: 201, data: createdStaff };
    }
    if (path.startsWith('/users')) return { status: 200, data: { users, nextCursor: null } };
    return { status: 200, data: {} };
  });

  render(<MemoryRouter><AdminUsersPage embedded apiRequest={api} /></MemoryRouter>);
  const createBtn = await screen.findByRole('button', { name: /Tạo tài khoản nhân viên/i });
  fireEvent.click(createBtn);

  const dialog = screen.getByRole('dialog', { name: /Tạo tài khoản nhân viên/i });
  const form = dialog.querySelector('form');
  expect(form).toHaveAttribute('novalidate');

  // Empty submit -> MSG01 under required fields, no API call
  fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo tài khoản' }));
  expect((await within(dialog).findAllByText('Trường này là bắt buộc.')).length).toBeGreaterThanOrEqual(3);
  expect(api).not.toHaveBeenCalledWith('/users/staff', expect.anything());

  // Duplicate submit -> separate MSG05 messages under Email and Số điện thoại
  fireEvent.change(within(dialog).getByLabelText(/Họ và tên/i), { target: { value: 'Nguyễn Minh Quân' } });
  fireEvent.change(within(dialog).getByLabelText(/Email/i), { target: { value: 'trung@example.test' } });
  fireEvent.change(within(dialog).getByLabelText(/Số điện thoại/i), { target: { value: '0911111111' } });
  fireEvent.change(within(dialog).getByLabelText(/Vai trò/i), { target: { value: 'STAFF' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo tài khoản' }));
  expect(await within(dialog).findByText('Email này đã được tài khoản khác sử dụng.')).toBeVisible();
  expect(await within(dialog).findByText('Số điện thoại này đã được tài khoản khác sử dụng.')).toBeVisible();

  // Fill unique staff data
  fireEvent.change(within(dialog).getByLabelText(/Email/i), { target: { value: 'quan.staff@example.test' } });
  fireEvent.change(within(dialog).getByLabelText(/Số điện thoại/i), { target: { value: '0912345678' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo tài khoản' }));

  await waitFor(() => expect(api).toHaveBeenLastCalledWith('/users/staff', expect.objectContaining({
    method: 'POST',
    body: {
      fullName: 'Nguyễn Minh Quân',
      email: 'quan.staff@example.test',
      phone: '0912345678',
      role: 'STAFF'
    }
  })));

  // Role CAN be changed after creation -> row menu includes "Đổi vai trò"
  await screen.findByText('Nguyễn Minh Quân');
  fireEvent.click(screen.getByRole('button', { name: /Thao tác Nguyễn Minh Quân/ }));
  expect(screen.getByRole('menuitem', { name: 'Đổi vai trò' })).toBeInTheDocument();
});

test('ST3-01: SitterApplicationReviewPage displays MSG74 on approval without asking applicant to re-login', async () => {
  const application = {
    id: 'a'.repeat(24),
    applicationCode: 'HS-2026-0001',
    state: 'INTERVIEW',
    version: 3,
    displayName: 'Nguyễn An',
    createdAt: '2026-12-06T01:00:00.000Z',
    updatedAt: '2026-12-06T03:00:00.000Z',
    ageEligible: true,
    contact: { channel: 'EMAIL', value: 'an@example.test' },
    experience: 'Hai năm chăm sóc chó mèo',
    employmentType: 'FULL_TIME',
    workAreas: ['Cầu Giấy'],
    requestedServices: ['home-care'],
    documents: [],
    assessment: {
      version: 2,
      checklist: { validIdentity: true, adult: true, portrait: true, petExperience: true },
      callAt: '2026-12-06T03:00:00.000Z',
      outcome: 'PASSED'
    },
    employmentContract: { state: 'SIGNED' },
    timeline: [],
    emailNotifications: []
  };
  const api = {
    get: jest.fn(async () => ({ status: 200, data: application })),
    decide: jest.fn(async () => ({ status: 200, data: { ...application, state: 'APPROVED', version: 4 } }))
  };

  render(<MemoryRouter><SitterApplicationReviewPage applicationId={application.id} api={api} /></MemoryRouter>);
  const approveReason = await screen.findByLabelText(/Lý do/i);
  fireEvent.change(approveReason, { target: { value: 'Đạt phỏng vấn và đã ký hợp đồng' } });
  fireEvent.click(screen.getByRole('button', { name: /Duyệt/i }));

  expect(await screen.findByText('Đơn ứng tuyển đã được duyệt. Tài khoản người chăm sóc đã sẵn sàng và email chào mừng đã được gửi.')).toBeInTheDocument();
  expect(screen.queryByText(/đăng nhập lại để nhận quyền/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Tài khoản Pet Sitter đã sẵn sàng/)).not.toBeInTheDocument();
});

test('ST3-40: SitterApplicationPage receipt displays MSG36 with the application code', async () => {
  const validImage = (name) => {
    const file = new globalThis.File([new Uint8Array(16)], name, { type: 'image/jpeg' });
    Object.defineProperty(file, 'size', { value: 1024 });
    return file;
  };
  const api = {
    uploadsAvailable: true,
    uploadDocument: jest.fn(async (_file, { documentType }) => ({
      documentId: `doc-${documentType}`,
      storageRef: `ref_${documentType}_1234567890`
    })),
    createIdempotencyKey: () => 'synthetic-key-0040',
    submit: jest.fn(async () => ({ id: 'app-40', state: 'PENDING', applicationCode: 'HS-2026-0040' }))
  };

  render(<MemoryRouter><SitterApplicationPage api={api} /></MemoryRouter>);
  await screen.findByText('Chăm sóc tại nhà');
  fireEvent.change(screen.getByLabelText(/Họ và tên đệm/), { target: { value: 'Nguyễn' } });
  fireEvent.change(screen.getByLabelText(/^Tên/), { target: { value: 'An' } });
  fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'an@example.test' } });
  fireEvent.change(screen.getByLabelText(/Số điện thoại/), { target: { value: '0912345678' } });
  fireEvent.change(screen.getByLabelText(/Ngày sinh/), { target: { value: '1998-05-10' } });
  fireEvent.change(screen.getByLabelText(/Giới tính theo giấy tờ/), { target: { value: 'Nam' } });
  fireEvent.change(screen.getByLabelText(/Nơi cư trú/), { target: { value: 'Cầu Giấy, Hà Nội' } });
  fireEvent.change(screen.getByLabelText(/Số CCCD/), { target: { value: '012345678901' } });
  fireEvent.change(screen.getByLabelText(/Ngày cấp giấy tờ/), { target: { value: '2020-05-10' } });
  fireEvent.change(screen.getByLabelText(/Nơi cấp giấy tờ/), { target: { value: 'Cơ quan kiểm thử' } });
  fireEvent.click(screen.getByLabelText(/Toàn thời gian/));
  fireEvent.click(screen.getByLabelText('Chăm sóc tại nhà'));
  fireEvent.change(screen.getByLabelText(/Khu vực mong muốn/), { target: { value: 'Cầu Giấy' } });
  fireEvent.change(screen.getByLabelText(/Kinh nghiệm chăm sóc thú cưng/), { target: { value: 'Có hai năm kinh nghiệm chăm sóc thú cưng.' } });
  fireEvent.change(screen.getByLabelText(/Ảnh mặt trước CCCD/), { target: { files: [validImage('front.jpg')] } });
  fireEvent.change(screen.getByLabelText(/Mặt sau CCCD/), { target: { files: [validImage('back.jpg')] } });
  fireEvent.change(screen.getByLabelText(/Ảnh chân dung/), { target: { files: [validImage('portrait.jpg')] } });
  fireEvent.click(screen.getByLabelText(/Tôi đồng ý với Điều khoản dịch vụ/));
  // The form has three phases; every field is filled, so both steps advance to the submit button.
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục →' }));
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục →' }));
  fireEvent.click(screen.getByRole('button', { name: /Gửi hồ sơ ứng tuyển/ }));

  expect(await screen.findByText('Cảm ơn bạn! Đơn ứng tuyển HS-2026-0040 của bạn đã được tiếp nhận. Paw World sẽ gọi cho bạn để hẹn phỏng vấn.')).toBeInTheDocument();
});
