import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useSession } from '../../src/contexts/SessionContext.jsx';
import { SitterEarningsPage } from '../../src/pages/sitter/SitterEarningsPage.jsx';
import { AdminDashboardPage } from '../../src/pages/admin/AdminDashboardPage.jsx';
import { SitterProfilePage } from '../../src/pages/sitter/SitterProfilePage.jsx';
import { SitterListPage } from '../../src/pages/customer/SitterListPage.jsx';
import { CustomerDashboardPage } from '../../src/pages/customer/CustomerDashboardPage.jsx';
import { SitterDashboardPage } from '../../src/pages/sitter/SitterDashboardPage.jsx';
import { StaffDashboardPage } from '../../src/pages/staff/StaffDashboardPage.jsx';
import { AdminPayrollPage } from '../../src/pages/admin/AdminPayrollPage.jsx';
jest.mock('../../src/contexts/SessionContext.jsx', () => ({ useSession: jest.fn() }));
test.each([
  [SitterEarningsPage, 'PET_SITTER', 'Thu nhập của tôi'],
  [AdminDashboardPage, 'ADMIN', 'Tổng quan quản trị'],
  [SitterProfilePage, 'PET_SITTER', 'Hồ sơ người chăm sóc'],
  [SitterListPage, 'CUSTOMER', 'Danh sách người chăm sóc'],
  [CustomerDashboardPage, 'CUSTOMER', 'Chăm sóc của bạn'],
  [SitterDashboardPage, 'PET_SITTER', 'Công việc của tôi'],
  [StaffDashboardPage, 'STAFF', 'Tổng quan điều phối'],
  [StaffDashboardPage, 'ADMIN', 'Tổng quan điều phối'],
  [AdminPayrollPage, 'ADMIN', 'Theo dõi tất toán'],
])('entry page for %s role %s', async (Page, role, title) => {
  useSession.mockReturnValue({ status: 'authenticated', user: { id: 'a'.repeat(24), roles: [role] } });
  const api = { read: jest.fn(async () => ({ pending: true })) };
  render(<MemoryRouter><Page api={api} /></MemoryRouter>);
  expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
  await screen.findByText(Page === CustomerDashboardPage ? 'Chưa tải được lịch chăm sóc' : [AdminDashboardPage, SitterDashboardPage, StaffDashboardPage].includes(Page) ? 'Chưa có dữ liệu vận hành' : 'Đang chờ tích hợp dữ liệu');
  expect(api.read).toHaveBeenCalledTimes(1);
});

test('sitter directory expands authorized anonymous reviews and resets on account change', async () => {
  const owner = { status: 'authenticated', user: { id: 'a'.repeat(24), roles: ['CUSTOMER'] } };
  useSession.mockReturnValue(owner);
  const base = { displayName: 'Sitter A', bio: 'Bio', areas: ['HN'], rating: 4, reviewCount: 1 };
  const api = { read: jest.fn(async () => ({ data: { asOf: '2026-12-04T02:00:00Z', metrics: [], nextCursor: null, items: [
    { ...base, id: 'b'.repeat(24), ...(useSession() === owner ? { recentRatings: [{ rating: 4, createdAt: '2026-12-03T02:00:00Z', comment: 'Chăm sóc chu đáo' }] } : {}) },
    { ...base, id: 'c'.repeat(24), displayName: 'Sitter B' }
  ] } })) };
  const view = render(<MemoryRouter><SitterListPage api={api} /></MemoryRouter>);
  const toggle = await screen.findByRole('button', { name: 'Xem đánh giá (1)' });
  expect(screen.getAllByRole('button', { name: 'Xem đánh giá (1)' })).toHaveLength(1);
  expect(screen.queryByText('Chăm sóc chu đáo')).not.toBeInTheDocument();
  fireEvent.click(toggle);
  const panel = screen.getByRole('region', { name: 'Đánh giá gần đây của Sitter A' });
  expect(within(panel).getByText('Khách hàng ẩn danh')).toBeInTheDocument();
  expect(within(panel).getByText('03/12/2026')).toBeInTheDocument();
  expect(within(panel).getByText('4 sao')).toBeInTheDocument();
  expect(within(panel).getByText('Chăm sóc chu đáo')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Thu gọn đánh giá' }));
  expect(screen.queryByText('Chăm sóc chu đáo')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Xem đánh giá (1)' }));
  useSession.mockReturnValue({ ...owner, user: { ...owner.user, id: 'd'.repeat(24) } });
  view.rerender(<MemoryRouter><SitterListPage api={api} /></MemoryRouter>);
  await screen.findByRole('heading', { name: 'Sitter A' });
  expect(screen.queryByText('Chăm sóc chu đáo')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Xem đánh giá (1)' })).not.toBeInTheDocument();
});
