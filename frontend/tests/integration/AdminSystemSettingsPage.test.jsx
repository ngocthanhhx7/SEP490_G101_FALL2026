import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AdminSystemSettingsPage } from '../../src/pages/admin/AdminSystemSettingsPage.jsx';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';

const overview = {
  currency: { code: 'VND', unitVnd: 1, input: 'NON_NEGATIVE_INTEGER', rounding: 'REJECT_FRACTIONAL_NO_ROUNDING' },
  catalogVisibility: {
    key: 'SERVICE_CATALOG_VISIBLE', version: 2, enabled: true,
    effectiveAt: '2026-10-14T00:00:00.000Z', changedBy: '507f1f77bcf86cd799439001', reason: 'Đã duyệt',
    recordedAt: '2026-10-14T00:00:00.000Z'
  },
  latestVersion: 2,
  history: [{
    key: 'SERVICE_CATALOG_VISIBLE', version: 2, enabled: true,
    effectiveAt: '2026-10-14T00:00:00.000Z', changedBy: '507f1f77bcf86cd799439001', reason: 'Đã duyệt',
    recordedAt: '2026-10-14T00:00:00.000Z'
  }],
  faultyProductReportDays: {
    key: 'FAULTY_PRODUCT_REPORT_DAYS', version: 1, days: 7,
    effectiveAt: '2026-10-15T00:00:00.000Z', changedBy: '507f1f77bcf86cd799439001',
    reason: 'Chính sách mặc định', recordedAt: '2026-10-15T00:00:00.000Z'
  },
  faultyProductReportDaysHistory: [{
    key: 'FAULTY_PRODUCT_REPORT_DAYS', version: 1, days: 7,
    effectiveAt: '2026-10-15T00:00:00.000Z', changedBy: '507f1f77bcf86cd799439001',
    reason: 'Chính sách mặc định', recordedAt: '2026-10-15T00:00:00.000Z'
  }]
};

function renderPage(apiRequest, role = 'ADMIN') {
  const adapter = {
    resolve: async () => ({
      status: 'authenticated',
      user: { id: '507f1f77bcf86cd799439001', displayName: 'Synthetic User', roles: [role] }
    })
  };
  return render(
    <MemoryRouter>
      <SessionProvider adapter={adapter}>
        <AdminSystemSettingsPage apiRequest={apiRequest} />
      </SessionProvider>
    </MemoryRouter>
  );
}

test('Admin updates catalog visibility and faulty report days on Cấu hình chung tab and sees contextual audit links instead of standalone history tab', async () => {
  const apiRequest = jest.fn(async (path, options = {}) => {
    if (path === '/system-settings/service-catalog' && !options.method) return { data: overview, status: 200 };
    if (path === '/system-settings/service-catalog/visibility' && options.method === 'POST') {
      return { data: { version: 3, enabled: false }, status: 201 };
    }
    if (path === '/system-settings/faulty-product-report-days' && options.method === 'PUT') {
      return { data: { version: 2, days: 10 }, status: 200 };
    }
    throw new Error(`Unexpected settings request: ${path}`);
  });
  renderPage(apiRequest);

  expect(await screen.findByRole('heading', { name: 'Cài đặt hệ thống' })).toBeVisible();
  expect(screen.queryByText(/HỆ THỐNG · CẤU HÌNH/)).not.toBeInTheDocument();
  expect(screen.getByRole('tab', { name: 'Cấu hình chung' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('tab', { name: 'Phí đón thú' })).toBeVisible();
  expect(screen.queryByRole('tab', { name: /Lịch sử thay đổi/ })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Xem lịch sử cấu hình' })).toHaveAttribute('href', '/admin/audit-log?module=SYSTEM');

  const contextualLinks = screen.getAllByRole('link', { name: 'Xem lịch sử thay đổi' });
  expect(contextualLinks.map(el => el.getAttribute('href'))).toEqual([
    '/admin/audit-log?module=SYSTEM&resource=service-catalog-visibility',
    '/admin/audit-log?module=SYSTEM&resource=faulty-product-report-days'
  ]);
  expect(screen.getByText('Từ chối số lẻ; không tự làm tròn')).toBeVisible();

  // Inline reason validation blocks short reason
  fireEvent.change(screen.getByLabelText('Danh mục dịch vụ'), { target: { value: 'false' } });
  fireEvent.change(screen.getByLabelText('Lý do thay đổi', { exact: false }), { target: { value: 'ab' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu phiên bản cài đặt' }));
  expect(await screen.findByText('Lý do thay đổi cần từ 3 đến 500 ký tự.')).toBeVisible();

  fireEvent.change(screen.getByLabelText('Lý do thay đổi', { exact: false }), { target: { value: 'Tạm dừng nhận booking' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu phiên bản cài đặt' }));

  await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/system-settings/service-catalog/visibility',
    expect.objectContaining({
      method: 'POST',
      body: expect.objectContaining({
        expectedVersion: 2, enabled: false, reason: 'Tạm dừng nhận booking', effectiveAt: expect.stringMatching(/Z$/)
      })
    })));
  expect(await screen.findByText('Máy chủ đã ghi nhận cấu hình mới.')).toBeVisible();

  // Faulty days upper-bound error then valid save
  const daysInput = screen.getByLabelText('Thời hạn báo sản phẩm lỗi (ngày)', { exact: false });
  fireEvent.change(daysInput, { target: { value: '400' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thời hạn báo lỗi' }));
  expect(await screen.findByText('Vui lòng nhập số nguyên từ 1 đến 365.')).toBeVisible();

  fireEvent.change(daysInput, { target: { value: '10' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thời hạn báo lỗi' }));
  await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/system-settings/faulty-product-report-days', {
    method: 'PUT',
    body: { expectedVersion: 1, days: 10 }
  }));
  expect(await screen.findByText('Đã lưu thay đổi.')).toBeVisible();
});

test('Admin manages auto-synced pickup tiers and handles 503 storage validator errors', async () => {
  const pickupCurrent = {
    version: 1,
    maxKm: 5,
    effectiveAt: '2026-11-29T00:00:00.000Z',
    tiers: [{ fromKm: 0, toKm: 5, feeVnd: 20000 }],
    changedBy: '507f1f77bcf86cd799439001',
    reason: 'Bảng giá khởi tạo'
  };
  let shouldFail503 = false;
  const apiRequest = jest.fn(async (path, options = {}) => {
    if (path === '/system-settings/service-catalog' && !options.method) return { data: overview, status: 200 };
    if (path === '/system-settings/pickup' && !options.method) return { data: pickupCurrent, status: 200 };
    if (path === '/system-settings/pickup/history' && !options.method) return { data: { versions: [pickupCurrent] }, status: 200 };
    if (path === '/system-settings/pickup' && options.method === 'POST') {
      if (shouldFail503) {
        const error = new Error('SYSTEM_SETTING_STORAGE_NOT_READY');
        error.status = 503;
        error.code = 'SYSTEM_SETTING_STORAGE_NOT_READY';
        throw error;
      }
      return { data: { version: 2, maxKm: 10 }, status: 201 };
    }
    throw new Error(`Unexpected request: ${path}`);
  });
  renderPage(apiRequest);

  await screen.findByRole('heading', { name: 'Cài đặt hệ thống' });
  fireEvent.click(screen.getByRole('tab', { name: 'Phí đón thú' }));

  expect(await screen.findByRole('heading', { name: 'Phí đón thú' })).toBeVisible();
  expect(screen.getByText('5 km')).toBeVisible();

  // Add second tier -> auto-starts at 5 km
  fireEvent.click(screen.getByRole('button', { name: 'Thêm bậc khoảng cách' }));
  expect(screen.getByLabelText('Từ km bậc 2')).toHaveValue(5);

  // Edit tier 1 upper bound to 3 -> tier 2 fromKm auto-syncs to 3
  fireEvent.change(screen.getByLabelText('Đến km bậc 1'), { target: { value: '3' } });
  expect(screen.getByLabelText('Từ km bậc 2')).toHaveValue(3);

  fireEvent.change(screen.getByLabelText('Đến km bậc 2'), { target: { value: '10' } });
  fireEvent.change(screen.getByLabelText('Phí VND bậc 2'), { target: { value: '45000' } });
  expect(screen.getByText('10 km')).toBeVisible();
  expect(screen.getByText('Các bậc khoảng cách hợp lệ.')).toBeVisible();

  fireEvent.change(screen.getByLabelText('Lý do thay đổi phí đón', { exact: false }), {
    target: { value: 'Điều chỉnh theo khoảng cách mới' }
  });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu phiên bản phí đón' }));

  await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/system-settings/pickup', expect.objectContaining({
    method: 'POST',
    body: expect.objectContaining({
      expectedVersion: 1,
      maxKm: 10,
      reason: 'Điều chỉnh theo khoảng cách mới',
      tiers: [
        { fromKm: 0, toKm: 3, feeVnd: 20000 },
        { fromKm: 3, toKm: 10, feeVnd: 45000 }
      ]
    })
  })));
  expect(await screen.findByText('Đã lưu phiên bản phí đón mới.')).toBeVisible();

  // Test 503 validator error surface
  shouldFail503 = true;
  fireEvent.change(screen.getByLabelText('Lý do thay đổi phí đón', { exact: false }), {
    target: { value: 'Thử lại khi validator cũ' }
  });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu phiên bản phí đón' }));
  expect(await screen.findByText(/Kho lưu trữ cấu hình chưa sẵn sàng/)).toBeVisible();
});

test('Staff sees read-only general config without edit controls, pickup tab, or admin audit links', async () => {
  renderPage(jest.fn(async path => {
    if (path === '/system-settings/service-catalog') return { data: overview, status: 200 };
    throw new Error(`Unexpected request: ${path}`);
  }), 'STAFF');

  expect(await screen.findByRole('heading', { name: 'Cài đặt hệ thống' })).toBeVisible();
  expect(screen.queryByRole('tab', { name: 'Phí đón thú' })).not.toBeInTheDocument();
  expect(screen.queryByRole('tab', { name: /Lịch sử thay đổi/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Lưu phiên bản cài đặt' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /Xem lịch sử/ })).not.toBeInTheDocument();
});
