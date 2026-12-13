import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { StaffDashboardPage } from '../../src/pages/staff/StaffDashboardPage.jsx';
import { AdminDashboardPage } from '../../src/pages/admin/AdminDashboardPage.jsx';
import { useSession } from '../../src/contexts/SessionContext.jsx';

jest.mock('../../src/contexts/SessionContext.jsx', () => ({ useSession: jest.fn() }));

const sampleOldCases = [
  {
    id: '507f1f77bcf86cd799439011',
    kind: 'INCIDENT',
    code: 'SC-2026-001',
    customerName: 'Nguyễn Văn A',
    bookingId: '507f1f77bcf86cd799439012',
    orderId: null,
    referenceCode: 'PWC-001',
    openDays: 5,
    openedAt: '2026-11-19T02:00:00.000Z',
    state: 'OPEN'
  },
  {
    id: '507f1f77bcf86cd799439013',
    kind: 'COMPLAINT',
    code: 'KN-2026-002',
    customerName: 'Trần Thị B',
    bookingId: '507f1f77bcf86cd799439014',
    orderId: null,
    referenceCode: 'PWC-002',
    openDays: 4,
    openedAt: '2026-11-20T02:00:00.000Z',
    state: 'OPEN'
  }
];

describe('StaffDashboardPage (UC-81, IT-N10, IT-N05)', () => {
  test('renders all six R3 tiles without charts, opens each list, and lists cases open more than 3 days', async () => {
    useSession.mockReturnValue({
      status: 'authenticated',
      user: { id: 'a'.repeat(24), displayName: 'Nhân viên A', roles: ['STAFF'] }
    });
    const api = {
      read: jest.fn(async () => ({
        data: {
          kind: 'staff-dashboard',
          asOf: '2026-11-24T03:00:00.000Z',
          timeZone: 'Asia/Ho_Chi_Minh',
          metrics: [],
          items: [],
          nextCursor: null,
          overview: {
            visitsToday: 12,
            shopAppointmentsToday: 5,
            needsAction: 3,
            lateVisits: 2,
            openIncidents: 4,
            openComplaints: 1,
            openIncidentsOver3Days: 1,
            openComplaintsOver3Days: 1
          },
          openOverThreeDays: sampleOldCases
        }
      }))
    };

    const { container } = render(<MemoryRouter><StaffDashboardPage api={api} /></MemoryRouter>);

    expect(await screen.findByRole('heading', { name: 'Buổi hôm nay' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Tổng quan điều phối' })).toBeVisible();
    expect(container.querySelector('canvas')).toBeNull();

    const expectedTiles = [
      ['Buổi hôm nay', '12', '/staff/dispatch?tab=today'],
      ['Lịch tại cửa hàng hôm nay', '5', '/staff/grooming'],
      ['Cần xử lý', '3', '/staff/dispatch?tab=needs'],
      ['Buổi trễ', '2', '/staff/dispatch?tab=today'],
      ['Sự cố đang mở', '4', '/incidents'],
      ['Khiếu nại đang mở', '1', '/staff/complaints']
    ];

    for (const [title, count, href] of expectedTiles) {
      const card = screen.getByRole('heading', { name: title }).closest('article');
      expect(card).not.toBeNull();
      expect(within(card).getByText(count)).toBeVisible();
      const link = within(card).getByRole('link', { name: /Xem danh sách/i });
      expect(link).toHaveAttribute('href', href);
      expect(link).toHaveClass('pwc-action-link', 'pwc-overview__link');
    }

    const oldSection = screen.getByRole('region', { name: 'Sự cố và khiếu nại tồn đọng' });
    expect(within(oldSection).getByText('SC-2026-001')).toBeVisible();
    expect(within(oldSection).getByText('Nguyễn Văn A')).toBeVisible();
    expect(within(oldSection).getByText('PWC-001')).toBeVisible();
    expect(within(oldSection).getByText('5 ngày')).toBeVisible();
    const viewLinks = within(oldSection).getAllByRole('link', { name: /Xem/i });
    expect(viewLinks[0]).toHaveAttribute('href', '/cases/507f1f77bcf86cd799439011');
    expect(viewLinks[0]).toHaveClass('pwc-action-link', 'pwc-overview__action-link');
    expect(viewLinks[1]).toHaveAttribute('href', '/staff/complaints?complaint=507f1f77bcf86cd799439013');
    expect(viewLinks[1]).toHaveClass('pwc-action-link', 'pwc-overview__action-link');
  });
});

describe('AdminDashboardPage (UC-54, IT-N29, IT-N30, IT-N05)', () => {
  test('renders operational tiles, monthly service revenue and product sales without charts, with See list links and Open > 3 days', async () => {
    useSession.mockReturnValue({
      status: 'authenticated',
      user: { id: 'b'.repeat(24), displayName: 'Quản trị A', roles: ['ADMIN'] }
    });
    const api = {
      read: jest.fn()
        .mockResolvedValueOnce({
          data: {
            kind: 'admin-dashboard',
            asOf: '2026-11-24T03:00:00.000Z',
            timeZone: 'Asia/Ho_Chi_Minh',
            metrics: [],
            items: [],
            nextCursor: null,
            overview: {
              visitsToday: 9,
              shopAppointmentsToday: 4,
              unassignedVisits: 2,
              openIncidents: 3,
              openComplaints: 2,
              openIncidentsOver3Days: 1,
              openComplaintsOver3Days: 1,
              serviceRevenueMonthVnd: 12500000,
              productSalesMonthVnd: 3400000,
              productSalesMonthUnits: 18
            },
            openOverThreeDays: sampleOldCases
          }
        })
        .mockResolvedValueOnce({
          data: {
            kind: 'admin-dashboard',
            asOf: '2026-11-24T03:05:00.000Z',
            timeZone: 'Asia/Ho_Chi_Minh',
            metrics: [],
            items: [],
            nextCursor: null,
            overview: {
              visitsToday: 9,
              shopAppointmentsToday: 4,
              unassignedVisits: 2,
              openIncidents: 2,
              openComplaints: 1,
              openIncidentsOver3Days: 0,
              openComplaintsOver3Days: 0,
              serviceRevenueMonthVnd: 12500000,
              productSalesMonthVnd: 3400000,
              productSalesMonthUnits: 18
            },
            openOverThreeDays: []
          }
        })
    };

    const { container } = render(<MemoryRouter><AdminDashboardPage api={api} /></MemoryRouter>);

    expect(await screen.findByRole('heading', { name: 'Buổi chăm sóc hôm nay' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Tổng quan quản trị' })).toBeVisible();
    expect(container.querySelector('canvas')).toBeNull();

    const expectedTiles = [
      ['Buổi chăm sóc hôm nay', '9', '/staff/dispatch?tab=today'],
      ['Lịch tại cửa hàng hôm nay', '4', '/staff/grooming'],
      ['Buổi chưa có người chăm sóc', '2', '/staff/dispatch?tab=needs'],
      ['Sự cố đang mở', '3', '/incidents'],
      ['Khiếu nại đang mở', '2', '/admin/complaints']
    ];
    for (const [title, count, href] of expectedTiles) {
      const card = screen.getByRole('heading', { name: title }).closest('article');
      expect(card).not.toBeNull();
      expect(within(card).getByText(count)).toBeVisible();
      const link = within(card).getByRole('link', { name: /Xem danh sách/i });
      expect(link).toHaveAttribute('href', href);
      expect(link).toHaveClass('pwc-action-link', 'pwc-overview__link');
    }

    const serviceCard = screen.getByRole('heading', { name: 'Doanh thu dịch vụ' }).closest('article');
    expect(within(serviceCard).getByText(/12\.500\.000/)).toBeVisible();
    expect(within(serviceCard).getByRole('link', { name: /Xem danh sách/i })).toHaveAttribute('href', '/admin/reports');
    expect(within(serviceCard).getByRole('link', { name: /Xem danh sách/i })).toHaveClass('pwc-action-link', 'pwc-overview__link');

    const productCard = screen.getByRole('heading', { name: 'Doanh số sản phẩm' }).closest('article');
    expect(within(productCard).getByText(/3\.400\.000/)).toBeVisible();
    expect(within(productCard).getByText(/18 sản phẩm/)).toBeVisible();
    expect(within(productCard).getByRole('link', { name: /Xem danh sách/i })).toHaveAttribute('href', '/admin/product-orders');
    expect(within(productCard).getByRole('link', { name: /Xem danh sách/i })).toHaveClass('pwc-action-link', 'pwc-overview__link');

    const oldSection = screen.getByRole('region', { name: 'Sự cố và khiếu nại tồn đọng' });
    const viewLinks = within(oldSection).getAllByRole('link', { name: /Xem/i });
    expect(viewLinks[0]).toHaveAttribute('href', '/cases/507f1f77bcf86cd799439011');
    expect(viewLinks[0]).toHaveClass('pwc-action-link', 'pwc-overview__action-link');
    expect(viewLinks[1]).toHaveAttribute('href', '/admin/complaints?complaint=507f1f77bcf86cd799439013');
    expect(viewLinks[1]).toHaveClass('pwc-action-link', 'pwc-overview__action-link');

    // Static note points to Reports
    expect(screen.getByText(/Báo cáo/i, { selector: 'p' })).toBeVisible();

    // Reload refreshes counts and clears resolved old cases
    fireEvent.click(screen.getByRole('button', { name: /Tải lại/i }));
    await waitFor(() => expect(screen.getByText('Không có sự cố hoặc khiếu nại tồn đọng quá 3 ngày.')).toBeVisible());
  });
});
