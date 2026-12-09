import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ServiceWorkspacePage } from '../../src/pages/admin/ServiceWorkspacePage.jsx';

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

test('combo editor shows live 1/2/5/10-visit preview, warns and blocks 10/10 single-visit cap, and allows 0/0', async () => {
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
  fireEvent.change(maxInput, { target: { value: '10' } });
  expect(await within(dialog).findByText(/khách đặt 1 buổi đã đạt mức giảm tối đa/i)).toBeVisible();
  expect(within(preview).getByText('1 buổi').nextSibling).toHaveTextContent('10%');

  fireEvent.change(within(dialog).getByLabelText(/Lý do thay đổi/), { target: { value: 'Thử lưu mức trần ở 1 buổi' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu phiên bản mới' }));
  expect(await within(dialog).findByText(/Mức giảm mỗi lượt phải nhỏ hơn mức giảm tối đa/)).toBeVisible();
  expect(request.mock.calls.filter(([, opt]) => opt?.method === 'POST')).toHaveLength(0);

  fireEvent.change(perVisitInput, { target: { value: '0' } });
  fireEvent.change(maxInput, { target: { value: '0' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu phiên bản mới' }));
  await waitFor(() => expect(request).toHaveBeenCalledWith(
    '/pricing/services/1/combo',
    expect.objectContaining({ method: 'POST', body: expect.objectContaining({ comboPerVisitBps: 0, comboMaxBps: 0 }) })
  ));
});
