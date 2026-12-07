import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ServiceWorkspacePage } from '../../src/pages/admin/ServiceWorkspacePage.jsx';
import { AdminServicesPage } from '../../src/pages/admin/AdminServicesPage.jsx';

jest.mock('../../src/contexts/SessionContext.jsx', () => ({
  useSession: () => ({
    status: 'authenticated',
    user: { roles: ['ADMIN'] },
    getCsrfToken: () => 'synthetic-csrf',
    invalidate: jest.fn()
  })
}));
jest.mock('../../src/components/common/WorkspaceAnalytics.jsx', () => ({
  WorkspaceAnalytics: () => <section aria-label="Phân tích tổng quan" />
}));

beforeEach(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

const mixedServices = [
  {
    id: '1'.repeat(24),
    code: 'home-care',
    name: 'Chăm sóc tại nhà',
    species: ['DOG', 'CAT'],
    scope: 'Cho ăn và chơi cùng bé',
    description: 'Mô tả tại nhà',
    state: 'ACTIVE',
    version: 2,
    effectiveAt: '2026-10-01T00:00:00Z',
    locations: ['HOME'],
    durationMinutes: 60,
    price: { amountVnd: 120000, unitLabel: 'buổi' }
  },
  {
    id: '2'.repeat(24),
    code: 'pet-bathing',
    name: 'Tắm và vệ sinh thú cưng',
    species: ['DOG', 'CAT'],
    scope: 'Tắm và sấy khô tại cửa hàng',
    description: 'Mô tả tại cửa hàng',
    state: 'ACTIVE',
    version: 2,
    effectiveAt: '2026-10-01T00:00:00Z',
    locations: ['FACILITY'],
    durationMinutes: 60,
    price: { amountVnd: 100000, unitLabel: 'lần' }
  },
  {
    id: '3'.repeat(24),
    code: 'nail-trimming',
    name: 'Cắt móng',
    species: ['DOG', 'CAT'],
    scope: 'Cắt móng an toàn',
    description: 'Làm tại nhà hoặc cửa hàng',
    state: 'INACTIVE',
    version: 2,
    effectiveAt: '2026-10-01T00:00:00Z',
    locations: ['HOME', 'FACILITY'],
    durationMinutes: 30,
    price: { amountVnd: 50000, unitLabel: 'lần' }
  }
];

function createMockRequest(catalog = mixedServices) {
  return jest.fn(async (path, options = {}) => {
    if (options.method) return { data: { version: 3 }, status: 201 };
    if (path.includes('/policy')) {
      return {
        status: 200,
        data: {
          latestVersion: 2,
          serviceSpecies: ['DOG', 'CAT'],
          basePrice: { amountVnd: 120000, unitLabel: 'buổi' },
          traits: [
            { code: 'prescribed-medication', label: 'Uống thuốc theo chỉ dẫn', species: ['DOG', 'CAT'] },
            { code: 'long-coat', label: 'Lông dài', species: ['DOG', 'CAT'] }
          ],
          policy: {
            version: 2,
            billingMode: 'PER_VISIT',
            maxSurchargeBps: 13500,
            rules: [
              {
                code: 'DOG_MEDIUM',
                label: 'Phụ phí cân nặng',
                explanation: 'Chó 5-15 kg',
                exclusiveGroup: 'WEIGHT',
                scope: 'PET',
                bps: 1000,
                flatVnd: 0,
                when: { species: 'DOG', minWeightKg: 5, maxWeightKg: 15, maxWeightInclusive: true }
              }
            ]
          }
        }
      };
    }
    return { data: catalog, status: 200 };
  });
}

test('IT-N27: ServiceWorkspacePage separates home and shop services into location groups and shows multi-location services in each group', async () => {
  const request = createMockRequest();
  render(<ServiceWorkspacePage apiRequest={request} />);

  const homeGroup = await screen.findByRole('region', { name: /Tại nhà/i });
  const shopGroup = screen.getByRole('region', { name: /Tại cửa hàng/i });

  expect(within(homeGroup).getByText('Chăm sóc tại nhà')).toBeInTheDocument();
  expect(within(homeGroup).getByText('Cắt móng')).toBeInTheDocument();
  expect(within(homeGroup).queryByText('Tắm và vệ sinh thú cưng')).not.toBeInTheDocument();

  expect(within(shopGroup).getByText('Tắm và vệ sinh thú cưng')).toBeInTheDocument();
  expect(within(shopGroup).getByText('Cắt móng')).toBeInTheDocument();
  expect(within(shopGroup).queryByText('Chăm sóc tại nhà')).not.toBeInTheDocument();
});

test('ST3-35: unchecking all locations and saving shows MSG01 under Nơi thực hiện without submitting', async () => {
  const request = createMockRequest([mixedServices[0]]);
  render(<ServiceWorkspacePage apiRequest={request} />);

  fireEvent.click(await screen.findByRole('button', { name: /Thao tác Chăm sóc tại nhà/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Nơi thực hiện' }));

  const dialog = screen.getByRole('dialog', { name: 'Nơi thực hiện dịch vụ' });
  const homeCheckbox = await within(dialog).findByLabelText('Tại nhà');
  const form = dialog.querySelector('form');
  expect(form).toHaveAttribute('novalidate');

  fireEvent.click(homeCheckbox);
  expect(within(dialog).queryByText(/Chọn ít nhất một nơi thực hiện/)).not.toBeInTheDocument();

  const saveBtn = within(dialog).getByRole('button', { name: 'Lưu nơi thực hiện' });
  expect(saveBtn).toBeEnabled();
  fireEvent.click(saveBtn);

  const errors = await within(dialog).findAllByText('Trường này là bắt buộc.');
  expect(errors.length).toBeGreaterThanOrEqual(1);
  expect(request).not.toHaveBeenCalledWith(expect.stringContaining('/locations'), expect.objectContaining({ method: 'PUT' }));
});

test('ST3-35: AdminServicesPage ServiceLocationsForm uses noValidate and shows MSG01 when all locations are unchecked', async () => {
  const request = createMockRequest([mixedServices[0]]);
  render(<AdminServicesPage apiRequest={request} />);

  const checkbox = await screen.findByLabelText('Tại nhà');
  const form = checkbox.closest('form');
  expect(form).toHaveAttribute('novalidate');

  fireEvent.click(checkbox);
  expect(screen.queryByText(/Chọn ít nhất một nơi làm/)).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Lưu nơi làm' }));
  const errors = await screen.findAllByText('Trường này là bắt buộc.');
  expect(errors.length).toBeGreaterThanOrEqual(1);
  expect(request).not.toHaveBeenCalledWith(expect.stringContaining('/locations'), expect.objectContaining({ method: 'PUT' }));
});

test('IT-N28: creating a home service requires durationMinutes with MSG01, while shop-only service does not', async () => {
  const request = createMockRequest([mixedServices[0]]);
  render(<ServiceWorkspacePage apiRequest={request} />);

  fireEvent.click(await screen.findByRole('button', { name: 'Tạo dịch vụ' }));
  const dialog = screen.getByRole('dialog', { name: 'Tạo dịch vụ' });
  expect(dialog.querySelector('form')).toHaveAttribute('novalidate');

  fireEvent.change(within(dialog).getByLabelText(/Mã dịch vụ/), { target: { value: 'home-new' } });
  fireEvent.change(within(dialog).getByLabelText(/Tên dịch vụ/), { target: { value: 'Dịch vụ mới tại nhà' } });
  fireEvent.change(within(dialog).getByLabelText(/Phạm vi chăm sóc/), { target: { value: 'Chăm sóc tại nhà cho bé' } });
  fireEvent.change(within(dialog).getByLabelText(/Lý do thay đổi/), { target: { value: 'Thêm dịch vụ mới' } });
  fireEvent.click(within(dialog).getByLabelText('Tại nhà'));

  // Leave duration empty -> submit -> MSG01
  fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo dịch vụ' }));
  expect(await within(dialog).findByText('Trường này là bắt buộc.')).toBeInTheDocument();
  expect(request).not.toHaveBeenCalledWith('/services/admin', expect.objectContaining({ method: 'POST' }));

  // Switch to shop-only -> duration not required -> submits cleanly
  fireEvent.click(within(dialog).getByLabelText('Tại nhà'));
  fireEvent.click(within(dialog).getByLabelText('Tại cửa hàng / trung tâm'));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo dịch vụ' }));
  await waitFor(() => expect(request).toHaveBeenCalledWith('/services/admin', expect.objectContaining({
    method: 'POST',
    body: expect.objectContaining({ code: 'home-new', locations: ['FACILITY'] })
  })));
});

test('ST3-33 & ST3-23: Admin adds a pet trait surcharge and saves pricing rules in ServiceWorkspacePage', async () => {
  const request = createMockRequest([mixedServices[0]]);
  render(<ServiceWorkspacePage apiRequest={request} />);

  fireEvent.click(await screen.findByRole('button', { name: /Thao tác Chăm sóc tại nhà/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Phụ phí bảng giá' }));

  const dialog = screen.getByRole('dialog', { name: 'Phụ phí bảng giá' });
  await within(dialog).findByText(/Phụ phí theo cân nặng/i);
  expect(within(dialog).getByText('Chó · 5–15 kg')).toBeInTheDocument();

  fireEvent.change(within(dialog).getByLabelText(/Đặc điểm thú cưng/i), { target: { value: 'prescribed-medication' } });
  fireEvent.change(within(dialog).getByLabelText(/Phụ phí đặc điểm \(%\)/i), { target: { value: '25' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Thêm phụ phí đặc điểm' }));

  fireEvent.change(within(dialog).getByLabelText(/Lý do thay đổi/i), { target: { value: 'Thêm phụ phí uống thuốc' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu bảng phụ phí' }));

  await waitFor(() => expect(request).toHaveBeenCalledWith(
    '/pricing/services/' + mixedServices[0].id + '/rules',
    expect.objectContaining({
      method: 'POST',
      body: expect.objectContaining({
        expectedVersion: 2,
        rules: expect.arrayContaining([
          expect.objectContaining({ code: 'DOG_MEDIUM', exclusiveGroup: 'WEIGHT', bps: 1000 }),
          expect.objectContaining({ bps: 2500, when: { traitCode: 'prescribed-medication' } })
        ])
      })
    })
  ));
});

test('PR #797 review: editing a FACILITY-only service omits durationMinutes instead of sending null', async () => {
  const request = createMockRequest([mixedServices[1]]);
  render(<ServiceWorkspacePage apiRequest={request} />);

  fireEvent.click(await screen.findByRole('button', { name: /Thao tác Tắm và vệ sinh thú cưng/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Chỉnh sửa' }));

  const dialog = screen.getByRole('dialog', { name: 'Chỉnh sửa dịch vụ' });
  expect(within(dialog).queryByLabelText(/Thời lượng mỗi buổi/)).not.toBeInTheDocument();

  fireEvent.change(within(dialog).getByLabelText(/Tên dịch vụ/), { target: { value: 'Tắm và vệ sinh nâng cao' } });
  fireEvent.change(within(dialog).getByLabelText(/Lý do thay đổi/), { target: { value: 'Cập nhật tên dịch vụ tại cửa hàng' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu thay đổi' }));

  await waitFor(() => expect(request).toHaveBeenCalledWith(
    '/services/admin/' + mixedServices[1].id,
    expect.objectContaining({ method: 'PUT' })
  ));
  const putCall = request.mock.calls.find(([path, options]) => path === '/services/admin/' + mixedServices[1].id && options?.method === 'PUT');
  expect(putCall).toBeDefined();
  expect(Object.hasOwn(putCall[1].body, 'durationMinutes')).toBe(false);
  expect(putCall[1].body.locations).toEqual(['FACILITY']);
});

test('PR #797 review: editing a HOME service with blank durationMinutes still blocks submit with MSG01', async () => {
  const request = createMockRequest([mixedServices[0]]);
  render(<ServiceWorkspacePage apiRequest={request} />);

  fireEvent.click(await screen.findByRole('button', { name: /Thao tác Chăm sóc tại nhà/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Chỉnh sửa' }));

  const dialog = screen.getByRole('dialog', { name: 'Chỉnh sửa dịch vụ' });
  const durationInput = within(dialog).getByLabelText(/Thời lượng mỗi buổi/);
  expect(durationInput).toHaveValue('60');
  fireEvent.change(durationInput, { target: { value: '' } });
  fireEvent.change(within(dialog).getByLabelText(/Lý do thay đổi/), { target: { value: 'Thử bỏ trống thời lượng' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu thay đổi' }));

  expect(await within(dialog).findByText('Trường này là bắt buộc.')).toBeInTheDocument();
  expect(request).not.toHaveBeenCalledWith('/services/admin/' + mixedServices[0].id, expect.objectContaining({ method: 'PUT' }));
});

test('PR #797 review: ServiceLocationsEditor shows pre-filled duration when adding HOME to FACILITY-only service and requires valid duration', async () => {
  const catalog = [{ ...mixedServices[1] }];
  const request = createMockRequest(catalog);
  render(<ServiceWorkspacePage apiRequest={request} />);

  fireEvent.click(await screen.findByRole('button', { name: /Thao tác Tắm và vệ sinh thú cưng/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Nơi thực hiện' }));

  const dialog = screen.getByRole('dialog', { name: 'Nơi thực hiện dịch vụ' });
  await within(dialog).findByLabelText('Tại cửa hàng / trung tâm');
  expect(within(dialog).queryByLabelText(/Thời lượng mỗi buổi/)).not.toBeInTheDocument();

  // Checking "Tại nhà" reveals required duration input pre-filled with 60.
  fireEvent.click(within(dialog).getByLabelText('Tại nhà'));
  const durationInput = within(dialog).getByLabelText(/Thời lượng mỗi buổi/);
  expect(durationInput).toHaveValue('60');

  fireEvent.change(within(dialog).getByLabelText(/Lý do thay đổi nơi thực hiện/), { target: { value: 'Mở rộng dịch vụ tại nhà' } });

  // Blank duration -> MSG01 and no PUT request.
  fireEvent.change(durationInput, { target: { value: '' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu nơi thực hiện' }));
  expect(await within(dialog).findByText('Trường này là bắt buộc.')).toBeInTheDocument();
  expect(request).not.toHaveBeenCalledWith(expect.stringContaining('/locations'), expect.objectContaining({ method: 'PUT' }));

  // Non-positive integer -> MSG01 and no PUT request.
  fireEvent.change(durationInput, { target: { value: '0' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu nơi thực hiện' }));
  expect(await within(dialog).findByText('Trường này là bắt buộc.')).toBeInTheDocument();
  expect(request).not.toHaveBeenCalledWith(expect.stringContaining('/locations'), expect.objectContaining({ method: 'PUT' }));

  // Valid confirmed duration -> submits durationMinutes: 45.
  fireEvent.change(durationInput, { target: { value: '45' } });
  request.mockImplementationOnce(async (_path, options) => ({
    status: 200,
    data: {
      serviceId: catalog[0].id,
      version: 3,
      locations: options.body.locations,
      durationMinutes: options.body.durationMinutes
    }
  }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu nơi thực hiện' }));

  await waitFor(() => expect(request).toHaveBeenCalledWith(
    '/services/admin/' + catalog[0].id + '/locations',
    expect.objectContaining({
      method: 'PUT',
      body: {
        expectedVersion: 2,
        locations: ['FACILITY', 'HOME'],
        reason: 'Mở rộng dịch vụ tại nhà',
        durationMinutes: 45
      }
    })
  ));
});
