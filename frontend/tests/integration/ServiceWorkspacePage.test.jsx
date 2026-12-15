import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ServiceWorkspacePage } from '../../src/pages/admin/ServiceWorkspacePage.jsx';
import { ApiError } from '../../src/services/api-client.js';

let mockRole = 'ADMIN';
jest.mock('../../src/contexts/SessionContext.jsx', () => ({ useSession: () => ({ user: { roles: [mockRole] }, getCsrfToken: () => 'synthetic-csrf' }) }));
jest.mock('../../src/components/common/WorkspaceAnalytics.jsx', () => ({ WorkspaceAnalytics: () => <section aria-label="Phân tích tổng quan" /> }));
const services = Array.from({ length: 13 }, (_, i) => ({ id: String(i + 1), code: `care-${i}`, name: `Dịch vụ ${String(i).padStart(2, '0')}`,
  species: ['DOG'], scope: 'Chăm sóc tại nhà', description: 'Mô tả', state: i ? 'ACTIVE' : 'DRAFT', version: 2,
  effectiveAt: '2026-10-01T00:00:00Z', locations: ['HOME'], price: { amountVnd: 100000, unitLabel: 'buổi' } }));
beforeEach(() => {
  mockRole = 'ADMIN';
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});
function setup(catalog = services) {
  const request = jest.fn(async (path, options = {}) => {
    if (options.method) return { data: { version: 3 }, status: 201 };
    if (path.includes('/workflow')) {
      return {
        data: {
          serviceId: catalog[0].id,
          revision: 1,
          draft: { title: 'Quy trình test', steps: [] },
          published: null,
          history: [],
          nextCursor: null
        },
        status: 200
      };
    }
    if (path.includes('/combo')) return { data: { latestVersion: 2, policies: [{ version: 2, comboPerVisitBps: 100, comboMaxBps: 1000, effectiveAt: catalog[0].effectiveAt }] } };
    if (path.startsWith('/service-prices')) return { data: { latestVersion: 4, prices: [{ version: 4, amountVnd: 100000, unitLabel: 'buổi', effectiveAt: catalog[0].effectiveAt }] } };
    return { data: catalog, status: 200 };
  });
  render(<ServiceWorkspacePage apiRequest={request} />);
  return request;
}
async function action(name) {
  fireEvent.click((await screen.findAllByRole('button', { name: /^Thao tác Dịch vụ/ }))[0]);
  fireEvent.click(screen.getByRole('menuitem', { name, exact: true }));
}
test('full service table filters and paginates without losing the create command', async () => {
  setup();
  await screen.findByText('Hiển thị 1–10 trên 13 dịch vụ');
  const table = screen.getByRole('table');
  expect(within(table).getAllByRole('columnheader')).toHaveLength(5);
  expect(within(table).queryByRole('columnheader', { name: 'Phiên bản / hiệu lực' })).toBeNull();
  expect(screen.getAllByRole('row')).toHaveLength(11);
  fireEvent.click(screen.getByRole('button', { name: 'Sau' }));
  expect(screen.getAllByRole('row')).toHaveLength(4);
  fireEvent.change(screen.getByLabelText('Tìm dịch vụ'), { target: { value: 'Dịch vụ 00' } });
  expect(screen.getByText('Hiển thị 1–1 trên 1 dịch vụ')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Tạo dịch vụ' }));
  expect(screen.getByRole('dialog', { name: 'Tạo dịch vụ' })).toBeVisible();
  expect(screen.getByLabelText(/Mã dịch vụ/)).toBeRequired();
});
test('price and combo edits carry independent expected versions and integer backend values', async () => {
  const request = setup();
  await action('Cập nhật giá');
  const priceDialog = screen.getByRole('dialog');
  fireEvent.change(await within(priceDialog).findByLabelText(/Giá \(VND\)/), { target: { value: '150000' } });
  fireEvent.change(within(priceDialog).getByLabelText(/Lý do thay đổi/), { target: { value: 'Giá mới được duyệt' } });
  fireEvent.click(within(priceDialog).getByRole('button', { name: 'Lưu phiên bản mới' }));
  await waitFor(() => expect(request).toHaveBeenCalledWith('/service-prices/admin/1', expect.objectContaining({ method: 'POST', body: expect.objectContaining({ expectedVersion: 4, amountVnd: 150000, unitLabel: 'buổi' }) })));
  await screen.findByText('Đã lưu thay đổi');
  await action('Ưu đãi nhiều buổi');
  const comboDialog = screen.getByRole('dialog');
  fireEvent.change(await within(comboDialog).findByLabelText('Giảm mỗi lượt (%)'), { target: { value: '1.25' } });
  fireEvent.change(within(comboDialog).getByLabelText(/Lý do thay đổi/), { target: { value: 'Điều chỉnh được duyệt' } });
  fireEvent.click(within(comboDialog).getByRole('button', { name: 'Lưu phiên bản mới' }));
  await waitFor(() => expect(request).toHaveBeenCalledWith('/pricing/services/1/combo', expect.objectContaining({ method: 'POST', body: expect.objectContaining({ expectedVersion: 2, comboPerVisitBps: 125, comboMaxBps: 1000 }) })));
});
test('archive creates a historical service revision and stale writes stay visible as errors', async () => {
  const request = setup();
  await action('Lưu trữ');
  const dialog = screen.getByRole('alertdialog');
  fireEvent.change(within(dialog).getByLabelText(/Lý do thay đổi/), { target: { value: 'Ngừng cung cấp' } });
  request.mockRejectedValueOnce({ status: 409 });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận lưu trữ' }));
  expect(await within(dialog).findByText(/Dữ liệu đã thay đổi/)).toBeInTheDocument();
  expect(request).toHaveBeenLastCalledWith('/services/admin/1', expect.objectContaining({ method: 'PUT', body: expect.objectContaining({ state: 'ARCHIVED', expectedVersion: 2 }) }));
  expect(dialog).toBeVisible();
});

test('workflow action opens dedicated workflow-editor-dialog while keeping other modals on workspace-dialog', async () => {
  setup([{ ...services[0], id: '1'.repeat(24) }]);
  await action('Quy trình thực hiện');
  const workflowDialog = screen.getByRole('dialog', { name: 'Quy trình thực hiện' });
  expect(workflowDialog).toBeVisible();
  expect(workflowDialog).toHaveClass('workflow-editor-dialog');
  expect(workflowDialog).not.toHaveClass('workspace-dialog');
  expect(await within(workflowDialog).findByDisplayValue('Quy trình test')).toBeInTheDocument();
  fireEvent.click(within(workflowDialog).getByRole('button', { name: 'Đóng' }));

  await action('Cập nhật giá');
  const priceDialog = screen.getByRole('dialog', { name: 'Giá dịch vụ' });
  await within(priceDialog).findByLabelText(/Giá \(VND\)/);
  expect(priceDialog).toHaveClass('workspace-dialog');
  expect(priceDialog).not.toHaveClass('workflow-editor-dialog');
});


test('location action saves current version with a reason and refreshed details show the result', async () => {
  const catalog = [{ ...services[0], id: '1'.repeat(24) }];
  const request = setup(catalog);
  await action('Nơi thực hiện');
  const dialog = screen.getByRole('dialog', { name: 'Nơi thực hiện dịch vụ' });
  expect(await within(dialog).findByLabelText('Tại nhà')).toBeChecked();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu nơi thực hiện' }));
  expect(await within(dialog).findByText('Trường này là bắt buộc.')).toBeInTheDocument();
  fireEvent.click(within(dialog).getByLabelText('Tại cửa hàng / trung tâm'));
  fireEvent.change(within(dialog).getByLabelText(/Lý do thay đổi nơi thực hiện/), { target: { value: '  Mở dịch vụ tại trung tâm  ' } });
  request.mockImplementationOnce(async (_path, options) => {
    catalog[0] = { ...catalog[0], version: 3, locations: options.body.locations };
    return { status: 200, data: { serviceId: catalog[0].id, version: 3, locations: options.body.locations } };
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu nơi thực hiện' }));
  await screen.findByText('Đã lưu thay đổi');
  expect(request).toHaveBeenCalledWith('/services/admin/' + catalog[0].id + '/locations', expect.objectContaining({
    method: 'PUT', body: { expectedVersion: 2, locations: ['HOME', 'FACILITY'], reason: 'Mở dịch vụ tại trung tâm' }
  }));
  await action('Xem chi tiết');
  expect(screen.getByRole('dialog')).toHaveTextContent('Tại nhà, Tại cửa hàng / trung tâm');
});

test.each([409, 500, 202])('location uncertain/stale result %s requires a fresh read before resubmitting', async status => {
  const catalog = [{ ...services[0], id: '1'.repeat(24) }];
  const request = setup(catalog);
  await action('Nơi thực hiện');
  await screen.findByLabelText('Tại nhà');
  fireEvent.click(screen.getByLabelText('Tại nhà'));
  fireEvent.click(screen.getByRole('button', { name: 'Lưu nơi thực hiện' }));
  expect((await screen.findAllByText('Trường này là bắt buộc.')).length).toBeGreaterThanOrEqual(1);
  fireEvent.click(screen.getByLabelText('Ngoài trời'));
  fireEvent.change(screen.getByLabelText(/Lý do thay đổi nơi thực hiện/), { target: { value: 'Cập nhật nơi làm' } });
  if (status === 202) request.mockResolvedValueOnce({ status, pending: true });
  else request.mockRejectedValueOnce({ status });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu nơi thực hiện' }));
  await screen.findByText('Chưa hoàn tất');
  expect(screen.getByRole('button', { name: 'Lưu nơi thực hiện' })).toBeDisabled();
  expect(screen.getByLabelText('Ngoài trời')).toBeChecked();
  const writes = () => request.mock.calls.filter(([, options]) => options?.method === 'PUT').length;
  expect(writes()).toBe(1);
  catalog[0] = { ...catalog[0], version: 4, locations: ['FACILITY'] };
  fireEvent.click(screen.getByRole('button', { name: 'Tải lại nơi thực hiện' }));
  expect(await screen.findByLabelText('Tại cửa hàng / trung tâm')).toBeChecked();
  expect(screen.getByLabelText(/Lý do thay đổi nơi thực hiện/)).toHaveValue('');
  expect(writes()).toBe(1);
});

test('Staff cannot find a service location mutation action', async () => {
  mockRole = 'STAFF';
  setup();
  fireEvent.click((await screen.findAllByRole('button', { name: /^Thao tác Dịch vụ/ }))[0]);
  expect(screen.queryByRole('menuitem', { name: 'Nơi thực hiện' })).not.toBeInTheDocument();
});

test('Admin thêm, xoá, đánh dấu bắt buộc và gửi tên việc đã trim khi tạo dịch vụ', async () => {
  const request = setup();
  await screen.findByText('Hiển thị 1–10 trên 13 dịch vụ');
  fireEvent.click(screen.getByRole('button', { name: 'Tạo dịch vụ' }));
  const dialog = screen.getByRole('dialog');
  for (const [label, value] of [['Mã dịch vụ', 'new-care'], ['Tên dịch vụ', 'Chăm sóc mới'], ['Phạm vi chăm sóc', 'Chăm sóc tại cửa hàng'], ['Lý do thay đổi', 'Thêm dịch vụ mới']]) {
    fireEvent.change(within(dialog).getByLabelText(new RegExp(label)), { target: { value } });
  }
  fireEvent.click(within(dialog).getByLabelText('Tại cửa hàng / trung tâm'));
  fireEvent.click(within(dialog).getByRole('button', { name: '+ Thêm việc' }));
  fireEvent.change(within(dialog).getByLabelText(/Tên việc 1/), { target: { value: '  Chải lông  ' } });
  fireEvent.click(within(dialog).getByLabelText('Bắt buộc'));
  fireEvent.click(within(dialog).getByRole('button', { name: '+ Thêm việc' }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Xoá việc 2' }));
  expect(within(dialog).queryByLabelText(/Tên việc 2/)).not.toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo dịch vụ' }));
  await waitFor(() => expect(request).toHaveBeenCalledWith('/services/admin', expect.objectContaining({ method: 'POST',
    body: expect.objectContaining({ tasks: [{ label: 'Chải lông', required: true }] }) })));
});

test('Admin chỉ thêm tối đa 15 việc và tên trống hiển thị MSG01 tại ô nhập', async () => {
  const request = setup([{ ...services[0], durationMinutes: 60 }]);
  await action('Chỉnh sửa');
  const dialog = screen.getByRole('dialog');
  const add = within(dialog).getByRole('button', { name: '+ Thêm việc' });
  for (let index = 0; index < 15; index++) fireEvent.click(add);
  expect(add).toBeDisabled();
  const limitHint = within(dialog).getByText('Đã đủ 15 việc, tối đa cho mỗi dịch vụ.');
  expect(add).toHaveAttribute('aria-describedby', limitHint.id);
  expect(add).toHaveAccessibleDescription('Đã đủ 15 việc, tối đa cho mỗi dịch vụ.');
  expect(within(dialog).getAllByLabelText(/Tên việc /)).toHaveLength(15);
  fireEvent.change(within(dialog).getByLabelText(/Lý do thay đổi/), { target: { value: 'Bổ sung việc' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu thay đổi' }));
  const input = within(dialog).getByLabelText(/Tên việc 1 \*/);
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(document.getElementById(input.getAttribute('aria-describedby'))).toHaveTextContent('Trường này là bắt buộc.');
  expect(request.mock.calls.some(([, options]) => options?.method)).toBe(false);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Xoá việc 15' }));
  expect(add).toBeEnabled();
  expect(within(dialog).queryByText('Đã đủ 15 việc, tối đa cho mỗi dịch vụ.')).not.toBeInTheDocument();
  expect(add).not.toHaveAttribute('aria-describedby');
});

test.each([
  ['MEDICATION_TASK_NOT_ALLOWED', 'tasks.1.label', 'Không được thêm việc cho thú cưng dùng thuốc.',
    'Có việc trong mỗi buổi liên quan đến dùng thuốc. Sửa việc được đánh dấu đỏ rồi lưu lại.'],
  ['VALIDATION_FAILED', 'tasks.1.label', 'Tên việc không hợp lệ.',
    'Kiểm tra lại việc trong mỗi buổi được đánh dấu đỏ.'],
  ['VALIDATION_FAILED', 'scope', 'Phạm vi chăm sóc không hợp lệ.',
    'Kiểm tra các trường bắt buộc, số nguyên và thời điểm hiệu lực.']
])('Admin thấy thông báo chung và lỗi riêng đúng với %s tại %s', async (code, field, message, feedback) => {
  const request = setup([{ ...services[0], durationMinutes: 60, tasks: [
    { taskId: 'service-task-1', label: 'Chải lông', required: false },
    { taskId: 'service-task-2', label: 'Chơi cùng bé', required: false }
  ] }]);
  await action('Chỉnh sửa');
  const dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText(/Tên việc 2/), { target: { value: 'Cho bé uống thuốc sau khi cắt' } });
  fireEvent.change(within(dialog).getByLabelText(/Lý do thay đổi/), { target: { value: 'Cập nhật việc' } });
  request.mockRejectedValueOnce(new ApiError(code, 422, { fieldErrors: { [field]: message } }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu thay đổi' }));
  expect(await within(dialog).findByText(feedback)).toBeVisible();
  expect(within(dialog).getByText(message)).toBeVisible();
  const input = within(dialog).getByLabelText(field === 'scope' ? /Phạm vi chăm sóc/ : /Tên việc 2/);
  expect(input).toHaveAttribute('aria-invalid', 'true');
  if (field.startsWith('tasks.')) expect(document.getElementById(input.getAttribute('aria-describedby'))).toHaveTextContent(message);
  expect(within(dialog).getByLabelText(/Tên việc 1/)).not.toHaveAttribute('aria-invalid', 'true');
  expect(request).toHaveBeenLastCalledWith('/services/admin/1', expect.objectContaining({ method: 'PUT',
    body: expect.objectContaining({ tasks: [{ label: 'Chải lông', required: false },
      { label: 'Cho bé uống thuốc sau khi cắt', required: false }], expectedVersion: 2 }) }));
});

test('Hộp xem dịch vụ hiển thị việc và nhãn bắt buộc', async () => {
  setup([{ ...services[0], tasks: [{ label: 'Chải lông', required: true }, { label: 'Chơi cùng bé', required: false }] }]);
  await action('Xem chi tiết');
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText('Chải lông').closest('li')).toHaveTextContent('Bắt buộc');
  expect(within(dialog).getByText('Chơi cùng bé').closest('li')).not.toHaveTextContent('Bắt buộc');
});

test.each([0, 5, 10])('combo editor previews and saves equal per-visit and maximum discounts of %i%%', async rate => {
  const request = setup();
  await action('Ưu đãi nhiều buổi');
  const dialog = screen.getByRole('dialog');
  const preview = await within(dialog).findByLabelText('Xem trước mức giảm theo số buổi');
  expect(within(preview).getByText('1 buổi').nextSibling).toHaveTextContent('1%');
  expect(within(preview).getByText('2 buổi').nextSibling).toHaveTextContent('2%');
  expect(within(preview).getByText('5 buổi').nextSibling).toHaveTextContent('5%');
  expect(within(preview).getByText('10 buổi').nextSibling).toHaveTextContent('10%');

  const perVisitInput = within(dialog).getByLabelText('Giảm mỗi lượt (%)');
  const maxInput = within(dialog).getByLabelText('Giảm tối đa (%)');
  fireEvent.change(perVisitInput, { target: { value: '10' } });
  fireEvent.change(maxInput, { target: { value: '9' } });
  expect(within(dialog).getByText(/Mức giảm mỗi lượt đang vượt quá mức giảm tối đa/)).toBeVisible();
  fireEvent.change(within(dialog).getByLabelText(/Lý do thay đổi/), { target: { value: 'Điều chỉnh mức trần' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu phiên bản mới' }));
  expect(request.mock.calls.filter(([, opt]) => opt?.method === 'POST')).toHaveLength(0);

  fireEvent.change(perVisitInput, { target: { value: String(rate) } });
  fireEvent.change(maxInput, { target: { value: String(rate) } });
  expect(within(dialog).queryByText(/khách đặt 1 buổi đã đạt mức giảm tối đa/i)).not.toBeInTheDocument();
  for (const visits of [1, 2, 5, 10]) {
    expect(within(preview).getByText(visits + ' buổi').nextSibling).toHaveTextContent(rate + '%');
  }
  fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu phiên bản mới' }));
  await waitFor(() => expect(request).toHaveBeenCalledWith(
    '/pricing/services/1/combo',
    expect.objectContaining({ method: 'POST', body: expect.objectContaining({ comboPerVisitBps: rate * 100, comboMaxBps: rate * 100 }) })
  ));
});

test('Admin opens service photo dialog, uploads with CAS version, and deletes photo without FC DK Cool Crayon', async () => {
  const catalog = [{
    ...services[0],
    photosVersion: 1,
    photos: [{ url: '/api/v1/services/1/photos/' + 'a'.repeat(64), alt: 'Ảnh chính ban đầu', role: 'HERO', position: '50% 35%' }]
  }];
  const request = setup(catalog);
  request.mockImplementation(async (path, options = {}) => {
    if (options.method === 'POST' && path === '/services/admin/1/photos') {
      return {
        status: 200,
        data: {
          serviceId: '1',
          photosVersion: 2,
          photos: [
            ...catalog[0].photos,
            { url: '/api/v1/services/1/photos/' + 'b'.repeat(64), alt: 'Ảnh thư viện mới', role: 'GALLERY', position: '50% 35%' }
          ]
        }
      };
    }
    if (options.method === 'DELETE' && path.startsWith('/services/admin/1/photos/')) {
      return { status: 200, data: { serviceId: '1', photosVersion: 3, photos: [catalog[0].photos[0]] } };
    }
    return { data: catalog, status: 200 };
  });

  await action('Hình ảnh');
  const dialog = screen.getByRole('dialog', { name: 'Hình ảnh dịch vụ' });
  expect(within(dialog).getByText('Ảnh chính ban đầu')).toBeVisible();
  expect(within(dialog).getByRole('img', { name: 'Ảnh chính ban đầu' }))
    .toHaveAttribute('src', '/api/v1/services/admin/1/photos/' + 'a'.repeat(64));

  const file = new window.File([new Uint8Array([137, 80, 78, 71])], 'sample.png', { type: 'image/png' });
  fireEvent.change(within(dialog).getByLabelText(/Mô tả ảnh/), { target: { value: 'Ảnh thư viện mới' } });
  fireEvent.change(within(dialog).getByLabelText(/Chọn tệp ảnh/), { target: { files: [file] } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Tải ảnh lên' }));

  await waitFor(() => expect(request).toHaveBeenCalledWith(
    '/services/admin/1/photos',
    expect.objectContaining({
      method: 'POST',
      binaryBody: file,
      servicePhotosVersion: 1,
      servicePhotoMeta: expect.objectContaining({ role: 'GALLERY', alt: 'Ảnh thư viện mới' })
    })
  ));
  expect(await within(dialog).findByText('Ảnh thư viện mới')).toBeVisible();

  fireEvent.click(within(dialog).getByRole('button', { name: 'Xóa ảnh 2' }));
  await waitFor(() => expect(request).toHaveBeenCalledWith(
    '/services/admin/1/photos/1',
    expect.objectContaining({ method: 'DELETE', servicePhotosVersion: 2 })
  ));
  expect(within(dialog).queryByText('Ảnh thư viện mới')).not.toBeInTheDocument();
});

test('blocks zero and negative base prices before sending POST in service price editor', async () => {
  const request = setup();
  await action('Cập nhật giá');
  const priceDialog = screen.getByRole('dialog');
  fireEvent.change(await within(priceDialog).findByLabelText(/Lý do thay đổi/), { target: { value: 'Kiểm tra giá 0 và âm' } });
  for (const invalidAmount of ['0', '-1000']) {
    fireEvent.change(within(priceDialog).getByLabelText(/Giá \(VND\)/), { target: { value: invalidAmount } });
    fireEvent.click(within(priceDialog).getByRole('button', { name: 'Lưu phiên bản mới' }));
    expect(within(priceDialog).getByLabelText(/Giá \(VND\)/)).toHaveAttribute('aria-invalid', 'true');
    expect(within(priceDialog).getAllByText('Nhập số hợp lệ. Giá dùng VND nguyên, tỷ lệ tối đa 2 chữ số thập phân.').length).toBeGreaterThan(0);
  }
  expect(request.mock.calls.filter(([path, opts]) => path.startsWith('/service-prices/admin/') && opts?.method === 'POST')).toHaveLength(0);
});

test('valid price 95000 or combo rates with missing unit, effectiveAt or reason block POST and report each field error without flagging price', async () => {
  const request = setup();
  await action('Cập nhật giá');
  const priceDialog = screen.getByRole('dialog', { name: 'Giá dịch vụ' });
  const amountInput = await within(priceDialog).findByLabelText(/Giá \(VND\)/);
  const unitInput = within(priceDialog).getByLabelText(/Đơn vị áp dụng/);
  const effectiveInput = within(priceDialog).getByLabelText(/Thời điểm hiệu lực/);
  const reasonInput = within(priceDialog).getByLabelText(/Lý do thay đổi/);
  const savePriceBtn = within(priceDialog).getByRole('button', { name: 'Lưu phiên bản mới' });

  // Valid price 95000 + missing reason
  fireEvent.change(amountInput, { target: { value: '95000' } });
  fireEvent.change(unitInput, { target: { value: 'mỗi lượt' } });
  fireEvent.change(reasonInput, { target: { value: '' } });
  fireEvent.click(savePriceBtn);
  expect(reasonInput).toHaveAttribute('aria-invalid', 'true');
  expect(reasonInput).toHaveAccessibleDescription('Trường này là bắt buộc.');
  expect(amountInput).not.toHaveAttribute('aria-invalid', 'true');
  expect(within(priceDialog).queryByText('Nhập số hợp lệ. Giá dùng VND nguyên, tỷ lệ tối đa 2 chữ số thập phân.')).not.toBeInTheDocument();

  // Valid price 95000 + missing unit + short reason + missing effectiveAt
  fireEvent.change(unitInput, { target: { value: '' } });
  fireEvent.change(reasonInput, { target: { value: 'ok' } });
  fireEvent.change(effectiveInput, { target: { value: '' } });
  fireEvent.click(savePriceBtn);
  expect(unitInput).toHaveAttribute('aria-invalid', 'true');
  expect(unitInput).toHaveAccessibleDescription('Trường này là bắt buộc.');
  expect(reasonInput).toHaveAccessibleDescription('Nhập lý do từ 3 đến 500 ký tự.');
  expect(effectiveInput).toHaveAccessibleDescription('Trường này là bắt buộc.');
  expect(amountInput).not.toHaveAttribute('aria-invalid', 'true');
  expect(within(priceDialog).queryByText('Nhập số hợp lệ. Giá dùng VND nguyên, tỷ lệ tối đa 2 chữ số thập phân.')).not.toBeInTheDocument();
  expect(request.mock.calls.filter(([path, opts]) => path.startsWith('/service-prices/admin/') && opts?.method === 'POST')).toHaveLength(0);

  fireEvent.click(within(priceDialog).getByRole('button', { name: 'Đóng' }));

  // Combo form: valid rates + missing reason / effectiveAt blocks POST and flags the right fields
  await action('Ưu đãi nhiều buổi');
  const comboDialog = screen.getByRole('dialog');
  const perVisitInput = await within(comboDialog).findByLabelText('Giảm mỗi lượt (%)');
  const comboEffective = within(comboDialog).getByLabelText(/Thời điểm hiệu lực/);
  const comboReason = within(comboDialog).getByLabelText(/Lý do thay đổi/);
  fireEvent.change(perVisitInput, { target: { value: '1.25' } });
  fireEvent.change(comboReason, { target: { value: '' } });
  fireEvent.change(comboEffective, { target: { value: '' } });
  fireEvent.click(within(comboDialog).getByRole('button', { name: 'Lưu phiên bản mới' }));
  expect(comboReason).toHaveAttribute('aria-invalid', 'true');
  expect(comboReason).toHaveAccessibleDescription('Trường này là bắt buộc.');
  expect(comboEffective).toHaveAttribute('aria-invalid', 'true');
  expect(comboEffective).toHaveAccessibleDescription('Trường này là bắt buộc.');
  expect(request.mock.calls.filter(([path, opts]) => path.includes('/combo') && opts?.method === 'POST')).toHaveLength(0);
});
