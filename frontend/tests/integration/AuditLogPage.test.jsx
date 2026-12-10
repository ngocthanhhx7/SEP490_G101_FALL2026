import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuditLogPage } from '../../src/pages/admin/AuditLogPage.jsx';
import { addCalendarDays, vietnamDate } from '../../src/utils/calendar-date.js';

const SAMPLE_EVENTS = [
  {
    eventId: 'sys_setting:6ae4944bb629a97d2cbc016c',
    module: 'SYSTEM',
    action: 'FAULTY_PRODUCT_REPORT_DAYS_CHANGED',
    actionLabel: 'Đổi thời hạn báo sản phẩm lỗi',
    category: 'CHANGE',
    occurredAt: '2026-12-02T14:54:00.000Z',
    recordedAt: '2026-12-02T14:54:00.000Z',
    effectiveAt: '2026-12-02T14:54:00.000Z',
    scheduledFuture: false,
    actor: {
      type: 'USER',
      userId: '507f1f77bcf86cd799439001',
      displayName: 'Nguyễn Văn A',
      email: 'admin@example.com',
      emailVerified: true,
      emailChangedSinceEvent: false,
      accountState: 'ACTIVE',
      roleAtEvent: 'ADMIN',
      identitySource: 'CURRENT'
    },
    target: {
      type: 'SYSTEM_SETTING',
      id: '6ae4944bb629a97d2cbc016c',
      displayCode: 'faulty-product-report-days',
      displayName: 'Thời hạn báo sản phẩm lỗi',
      resourceCode: 'faulty-product-report-days',
      version: 2
    },
    changes: [{ field: 'valueDays', before: 6, after: 7 }],
    reason: 'Cập nhật thời hạn báo sản phẩm lỗi',
    outcome: 'SUCCESS',
    source: {
      type: 'systemsettingversions',
      sourceKey: 'sys_setting',
      recordId: '6ae4944bb629a97d2cbc016c',
      version: 2,
      previousVersion: 1
    }
  },
  {
    eventId: 'sched_evt:6ae4944bb629a97d2cbc0222',
    module: 'DISPATCH_CARE',
    action: 'VisitAccessNotesViewed',
    actionLabel: 'Mở ghi chú vào nhà',
    category: 'ACCESS',
    occurredAt: '2026-12-02T02:15:30.000Z',
    recordedAt: '2026-12-02T02:15:30.000Z',
    effectiveAt: '2026-12-02T02:15:30.000Z',
    scheduledFuture: false,
    actor: {
      type: 'USER',
      userId: '507f1f77bcf86cd799439003',
      displayName: 'Lê Minh Tuấn',
      email: 'sitter@example.com',
      emailVerified: true,
      emailChangedSinceEvent: false,
      accountState: 'ACTIVE',
      roleAtEvent: 'PET_SITTER',
      identitySource: 'HISTORICAL'
    },
    target: {
      type: 'BOOKING',
      id: '507f1f77bcf86cd799439002',
      displayCode: 'PWC-AUDIT-01',
      displayName: 'Chăm sóc tại nhà',
      customerName: 'Nguyễn Thị Lan',
      petNames: ['Milo']
    },
    changes: [],
    reason: 'Truy cập thông tin phục vụ buổi chăm sóc theo phân quyền (không lưu nội dung bí mật).',
    sensitiveNotice: 'Nội dung ghi chú vào nhà được bảo vệ và không lưu hoặc hiển thị trong nhật ký.',
    outcome: 'SUCCESS',
    source: {
      type: 'employeescheduleevents',
      sourceKey: 'sched_evt',
      recordId: '6ae4944bb629a97d2cbc0222'
    }
  }
];

function createMockApi(overrides = {}) {
  return {
    auditEvents: jest.fn().mockResolvedValue({
      data: { items: SAMPLE_EVENTS, nextCursor: null, partialFailures: [] }
    }),
    auditEventDetail: jest.fn().mockImplementation(async eventId => ({
      data: { event: SAMPLE_EVENTS.find(e => e.eventId === eventId) ?? SAMPLE_EVENTS[0] }
    })),
    auditEventFacets: jest.fn().mockResolvedValue({
      data: {
        actionsByModule: {
          SYSTEM: [{ code: 'FAULTY_PRODUCT_REPORT_DAYS_CHANGED', label: 'Đổi thời hạn báo sản phẩm lỗi', category: 'CHANGE' }]
        }
      }
    }),
    ...overrides
  };
}

test('renders centralized Audit Console with 30-day default, email display, no raw ObjectId in main view, and zero path breadcrumbs', async () => {
  const today = vietnamDate();
  const thirtyDaysAgo = addCalendarDays(today, -29);
  const api = createMockApi();

  render(
    <MemoryRouter>
      <AuditLogPage api={api} />
    </MemoryRouter>
  );

  expect(screen.getByRole('heading', { level: 1, name: 'Nhật ký thao tác' })).toBeVisible();
  expect(screen.queryByText(/Hệ thống \/ Nhật ký/i)).not.toBeInTheDocument();
  expect(screen.queryByText(/Sản phẩm & kho \/ /i)).not.toBeInTheDocument();

  const table = await screen.findByRole('table', { name: 'Bảng nhật ký thao tác' });
  const bodyRows = within(table).getAllByRole('row').slice(1);
  expect(bodyRows).toHaveLength(2);

  expect(within(bodyRows[0]).getByText('Nguyễn Văn A')).toBeVisible();
  expect(within(bodyRows[0]).getByText('admin@example.com')).toBeVisible();
  expect(within(bodyRows[0]).getByText('Đổi thời hạn báo sản phẩm lỗi')).toBeVisible();
  expect(within(bodyRows[0]).getByText('Thành công')).toBeVisible();

  // Raw 24-hex ObjectId must NOT be displayed in the main table
  expect(within(table).queryByText('6ae4944bb629a97d2cbc016c')).not.toBeInTheDocument();
  expect(within(table).queryByText('507f1f77bcf86cd799439001')).not.toBeInTheDocument();

  expect(api.auditEvents).toHaveBeenCalledWith(
    expect.objectContaining({
      from: thirtyDaysAgo,
      to: today,
      limit: 25
    }),
    expect.any(Object)
  );
});

test('opens Detail Drawer with before/after comparison, keeps technical IDs collapsed, and preserves filters on close', async () => {
  const api = createMockApi();
  render(
    <MemoryRouter>
      <AuditLogPage api={api} />
    </MemoryRouter>
  );

  await screen.findByRole('table', { name: 'Bảng nhật ký thao tác' });

  // Apply search filter
  fireEvent.change(screen.getByLabelText('Tìm kiếm'), { target: { value: 'admin@example.com' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tra cứu' }));

  await waitFor(() => expect(api.auditEvents).toHaveBeenLastCalledWith(
    expect.objectContaining({ search: 'admin@example.com' }),
    expect.any(Object)
  ));

  // Open detail drawer
  const detailBtn = screen.getByRole('button', { name: 'Xem chi tiết Đổi thời hạn báo sản phẩm lỗi' });
  fireEvent.click(detailBtn);

  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('6 ngày')).toBeVisible();
  expect(within(dialog).getByText('7 ngày')).toBeVisible();
  expect(within(dialog).getByText('Cập nhật thời hạn báo sản phẩm lỗi')).toBeVisible();
  expect(within(dialog).getByText('Thông tin kỹ thuật')).toBeVisible();

  // Close drawer -> filter stays intact
  fireEvent.click(within(dialog).getByRole('button', { name: 'Đóng' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(screen.getByLabelText('Tìm kiếm')).toHaveValue('admin@example.com');
});

test('hydrates contextual deep-link query params, supports tabs, and renders empty/no-results/partial-error/forbidden states', async () => {
  const api = createMockApi({
    auditEvents: jest.fn().mockResolvedValue({
      data: {
        items: [],
        nextCursor: null,
        partialFailures: [{ source: 'fin_evt', label: 'Sự kiện tài chính và hoàn tiền' }]
      }
    })
  });

  render(
    <MemoryRouter initialEntries={['/admin/audit-log?module=SYSTEM&resource=faulty-product-report-days']}>
      <AuditLogPage api={api} />
    </MemoryRouter>
  );

  expect(await screen.findByText('Một số nguồn dữ liệu tạm thời chưa tải được')).toBeVisible();
  expect(screen.getByText('Không có thao tác phù hợp trong khoảng thời gian đã chọn.')).toBeVisible();
  expect(screen.getByText('Nhóm cấu hình: Thời hạn báo sản phẩm lỗi')).toBeVisible();
  expect(api.auditEvents).toHaveBeenCalledWith(
    expect.objectContaining({
      module: 'SYSTEM',
      resource: 'faulty-product-report-days'
    }),
    expect.any(Object)
  );

  // Switch tab
  fireEvent.click(screen.getByRole('tab', { name: 'Truy cập & bảo mật' }));
  await waitFor(() => expect(api.auditEvents).toHaveBeenLastCalledWith(
    expect.objectContaining({ category: 'ACCESS_SECURITY' }),
    expect.any(Object)
  ));

  // Forbidden state
  const forbiddenApi = createMockApi({
    auditEvents: jest.fn().mockRejectedValue(Object.assign(new Error('Forbidden'), { status: 403 }))
  });
  render(
    <MemoryRouter>
      <AuditLogPage api={forbiddenApi} />
    </MemoryRouter>
  );
  expect(await screen.findByText('Chỉ quản trị viên được xem nhật ký thao tác')).toBeVisible();
});

test('validates custom date order without native popups and prevents edit/delete actions', async () => {
  const api = createMockApi();
  render(
    <MemoryRouter>
      <AuditLogPage api={api} />
    </MemoryRouter>
  );

  await screen.findByRole('table', { name: 'Bảng nhật ký thao tác' });
  expect(screen.queryByRole('button', { name: /xóa bản ghi|chỉnh sửa/i })).not.toBeInTheDocument();

  const initialCount = api.auditEvents.mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: 'Bộ lọc nâng cao' }));
  fireEvent.change(screen.getByLabelText('Từ ngày'), { target: { value: '2026-12-20' } });
  fireEvent.change(screen.getByLabelText('Đến ngày'), { target: { value: '2026-12-10' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tra cứu' }));

  expect(await screen.findByText('Ngày bắt đầu không được sau ngày kết thúc.')).toBeVisible();
  expect(api.auditEvents).toHaveBeenCalledTimes(initialCount);
});
