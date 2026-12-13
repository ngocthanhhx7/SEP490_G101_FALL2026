import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AdminServicePricesPage } from '../../src/pages/admin/AdminServicePricesPage.jsx';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';

const service = { id: '507f1f77bcf86cd799439011', code: 'dog-walk', name: 'Dắt chó đi dạo' };

function renderPage(apiRequest, role = 'ADMIN') {
  const adapter = { resolve: async () => ({
    status: 'authenticated', user: { id: '507f1f77bcf86cd799439001', displayName: 'Synthetic User', roles: [role] }
  }) };
  return render(<SessionProvider adapter={adapter}><AdminServicePricesPage apiRequest={apiRequest} /></SessionProvider>);
}

test('Admin writes an integer VND price with explicit unit and effective time', async () => {
  const apiRequest = jest.fn(async (path, options = {}) => {
    if (path === '/services/admin') return { data: [service], status: 200 };
    if (path === '/service-prices/admin/' + service.id + '/history?limit=20' && !options.method) {
      return { data: { prices: [], latestVersion: 0, nextCursor: null }, status: 200 };
    }
    if (path === '/service-prices/admin/' + service.id && options.method === 'POST') {
      return { data: { version: 1, amountVnd: 95000 }, status: 201 };
    }
    throw new Error('Unexpected price request');
  });
  renderPage(apiRequest);

  expect(await screen.findByRole('heading', { name: 'Cấu hình giá dịch vụ' })).toBeVisible();
  expect(await screen.findByText('Chưa cấu hình giá')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Giá (VND)', { exact: false }), { target: { value: '95000' } });
  fireEvent.change(screen.getByLabelText('Đơn vị áp dụng', { exact: false }), { target: { value: 'mỗi lượt' } });
  fireEvent.change(screen.getByLabelText('Lý do thay đổi', { exact: false }), { target: { value: 'Bảng giá đã được duyệt' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu phiên bản giá' }));

  await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/service-prices/admin/' + service.id,
    expect.objectContaining({ method: 'POST', body: expect.objectContaining({
      expectedVersion: 0, amountVnd: 95000, unitLabel: 'mỗi lượt', reason: 'Bảng giá đã được duyệt',
      effectiveAt: expect.stringMatching(/Z$/)
    }) })));
  expect(await screen.findByText('Đã lưu phiên bản giá mới.')).toBeVisible();
});

test('Admin is blocked from submitting 0 or negative base price before calling the API', async () => {
  const apiRequest = jest.fn(async (path, options = {}) => {
    if (path === '/services/admin') return { data: [service], status: 200 };
    if (path === '/service-prices/admin/' + service.id + '/history?limit=20' && !options.method) {
      return { data: { prices: [], latestVersion: 0, nextCursor: null }, status: 200 };
    }
    throw new Error('POST should not be called for invalid price');
  });
  renderPage(apiRequest);

  expect(await screen.findByRole('heading', { name: 'Cấu hình giá dịch vụ' })).toBeVisible();
  expect(await screen.findByText('Chưa cấu hình giá')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Đơn vị áp dụng', { exact: false }), { target: { value: 'mỗi lượt' } });
  fireEvent.change(screen.getByLabelText('Lý do thay đổi', { exact: false }), { target: { value: 'Kiểm tra biên giá' } });

  for (const invalidAmount of ['0', '-5000']) {
    fireEvent.change(screen.getByLabelText('Giá (VND)', { exact: false }), { target: { value: invalidAmount } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu phiên bản giá' }));
    expect(await screen.findByLabelText('Giá (VND)', { exact: false })).toHaveAccessibleDescription(expect.stringContaining('Vui lòng nhập số nguyên lớn hơn 0.'));
  }
  expect(apiRequest.mock.calls.filter(([, opts]) => opts?.method === 'POST')).toHaveLength(0);
});

test('Valid base price 95000 with missing or too-short unit, effectiveAt or reason blocks POST and flags only the invalid field', async () => {
  const apiRequest = jest.fn(async (path, options = {}) => {
    if (path === '/services/admin') return { data: [service], status: 200 };
    if (path === '/service-prices/admin/' + service.id + '/history?limit=20' && !options.method) {
      return { data: { prices: [], latestVersion: 0, nextCursor: null }, status: 200 };
    }
    throw new Error('POST should not be called when required fields are invalid');
  });
  renderPage(apiRequest);

  expect(await screen.findByText('Chưa cấu hình giá')).toBeVisible();
  const amountInput = screen.getByLabelText('Giá (VND)', { exact: false });
  const unitInput = screen.getByLabelText('Đơn vị áp dụng', { exact: false });
  const effectiveInput = screen.getByLabelText('Thời điểm hiệu lực', { exact: false });
  const reasonInput = screen.getByLabelText('Lý do thay đổi', { exact: false });
  const submit = screen.getByRole('button', { name: 'Lưu phiên bản giá' });

  // Valid price 95000 + valid unit + empty reason -> blocks POST, flags reason, does NOT show price error
  fireEvent.change(amountInput, { target: { value: '95000' } });
  fireEvent.change(unitInput, { target: { value: 'mỗi lượt' } });
  fireEvent.change(reasonInput, { target: { value: '' } });
  fireEvent.click(submit);
  expect(reasonInput).toHaveAttribute('aria-invalid', 'true');
  expect(reasonInput).toHaveAccessibleDescription('Trường này là bắt buộc.');
  expect(amountInput).not.toHaveAttribute('aria-invalid', 'true');
  expect(screen.queryByText('Vui lòng nhập số nguyên lớn hơn 0.')).not.toBeInTheDocument();

  // Short reason (< 3 chars)
  fireEvent.change(reasonInput, { target: { value: 'ab' } });
  fireEvent.click(submit);
  expect(reasonInput).toHaveAttribute('aria-invalid', 'true');
  expect(reasonInput).toHaveAccessibleDescription('Nhập lý do từ 3 đến 500 ký tự.');
  expect(screen.queryByText('Vui lòng nhập số nguyên lớn hơn 0.')).not.toBeInTheDocument();

  // Missing unit + valid reason
  fireEvent.change(reasonInput, { target: { value: 'Cập nhật giá hợp lệ' } });
  fireEvent.change(unitInput, { target: { value: '' } });
  fireEvent.click(submit);
  expect(unitInput).toHaveAttribute('aria-invalid', 'true');
  expect(unitInput).toHaveAccessibleDescription(expect.stringContaining('Trường này là bắt buộc.'));
  expect(amountInput).not.toHaveAttribute('aria-invalid', 'true');
  expect(screen.queryByText('Vui lòng nhập số nguyên lớn hơn 0.')).not.toBeInTheDocument();

  // Short unit (< 2 chars) and missing effectiveAt
  fireEvent.change(unitInput, { target: { value: 'x' } });
  fireEvent.change(effectiveInput, { target: { value: '' } });
  fireEvent.click(submit);
  expect(unitInput).toHaveAttribute('aria-invalid', 'true');
  expect(unitInput).toHaveAccessibleDescription(expect.stringContaining('Nhập đơn vị áp dụng từ 2 đến 80 ký tự.'));
  expect(effectiveInput).toHaveAttribute('aria-invalid', 'true');
  expect(effectiveInput).toHaveAccessibleDescription('Trường này là bắt buộc.');
  expect(screen.queryByText('Vui lòng nhập số nguyên lớn hơn 0.')).not.toBeInTheDocument();

  expect(apiRequest.mock.calls.filter(([, opts]) => opts?.method === 'POST')).toHaveLength(0);
});

test('Staff can view price history without a price editor', async () => {
  const apiRequest = jest.fn(async path => path === '/services/admin'
    ? { data: [service], status: 200 }
    : { data: { prices: [{ serviceId: service.id, version: 1, amountVnd: 95000, currency: 'VND',
      unitLabel: 'mỗi lượt', effectiveAt: '2026-10-14T00:00:00.000Z' }], latestVersion: 1 }, status: 200 });
  renderPage(apiRequest, 'STAFF');
  expect(await screen.findByText('95.000 ₫')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Lưu phiên bản giá' })).not.toBeInTheDocument();
});
