import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CustomerReviewsPage } from '../../src/pages/customer/CustomerReviewsPage.jsx';
import { BookingSitterRatings } from '../../src/pages/customer/BookingSitterRatings.jsx';
import { SitterReviewsPage } from '../../src/pages/sitter/SitterReviewsPage.jsx';
import { StaffQualityReviewsPage } from '../../src/pages/staff/StaffQualityReviewsPage.jsx';
import { SaleStaffProductRatingsPage } from '../../src/pages/sale-staff/SaleStaffProductRatingsPage.jsx';

jest.mock('../../src/contexts/SessionContext.jsx', () => ({
  useSession: () => ({ getCsrfToken: () => 'synthetic-csrf', status: 'authenticated', user: { id: 'u1' } })
}));

test('CustomerReviewsPage switches between pending, submitted, and expired tabs and filters by target type', async () => {
  const api = {
    listMyReviews: jest.fn().mockResolvedValue({
      data: {
        counts: { pending: 2, submitted: 1, expired: 1 },
        pending: [
          { id: 'p1', targetType: 'PRODUCT', title: 'Hạt dinh dưỡng', subtitle: 'Đơn DH-1001', deadlineAt: '2026-12-10T00:00:00.000Z', status: 'ELIGIBLE', actionUrl: '/customer/product-orders/o1' },
          { id: 's1', targetType: 'SITTER', title: 'Sitter Minh', subtitle: 'Tắm chó · BK-1001', deadlineAt: '2026-12-05T00:00:00.000Z', status: 'ELIGIBLE', actionUrl: '/account/bookings/b1' }
        ],
        submitted: [
          { id: 'sub1', targetType: 'PRODUCT', title: 'Sữa tắm', subtitle: 'Đơn DH-0999', rating: 5, comment: 'Rất sạch', submittedAt: '2026-11-28T00:00:00.000Z', status: 'PUBLISHED', actionUrl: '/customer/product-orders/o0' }
        ],
        expired: [
          { id: 'exp1', targetType: 'PRODUCT', title: 'Đồ chơi mèo', subtitle: 'Đơn DH-0800', deadlineAt: '2026-11-01T00:00:00.000Z', status: 'EXPIRED', actionUrl: '/customer/product-orders/o-old' }
        ]
      }
    })
  };
  render(<MemoryRouter><CustomerReviewsPage api={api} /></MemoryRouter>);
  expect(await screen.findByText('Hạt dinh dưỡng')).toBeVisible();
  expect(screen.getByText('Sitter Minh')).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: 'Pet Sitter' }));
  expect(screen.queryByText('Hạt dinh dưỡng')).not.toBeInTheDocument();
  expect(screen.getByText('Sitter Minh')).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: 'Tất cả' }));
  fireEvent.click(screen.getByRole('tab', { name: /Đã đánh giá/ }));
  expect(await screen.findByText('Sữa tắm')).toBeVisible();
  expect(screen.getByText('Rất sạch')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Pet Sitter' }));
  expect(screen.getByText(/Không có mục nào khớp bộ lọc/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Tất cả' }));
  expect(screen.getByText('Rất sạch')).toBeVisible();

  fireEvent.click(screen.getByRole('tab', { name: /Hết hạn/ }));
  expect(await screen.findByText('Đồ chơi mèo')).toBeVisible();
});

test('BookingSitterRatings keeps submitted review history visible even after the 7-day rating window expires', () => {
  const booking = {
    id: 'b1',
    state: 'COMPLETED',
    ratingDeadlineAt: '2025-01-01T00:00:00.000Z',
    ratedSitterIds: ['sitter-1'],
    careShifts: [{ id: 'v1', sitterId: 'sitter-1', sitterName: 'Lê Hoàng Sitter A', state: 'COMPLETED' }]
  };
  render(<MemoryRouter><BookingSitterRatings api={{}} booking={booking} /></MemoryRouter>);
  expect(screen.getByRole('heading', { name: 'Đánh giá đã gửi' })).toBeVisible();
  expect(screen.getByText('Lê Hoàng Sitter A')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Xem trong Đánh giá của tôi' })).toHaveAttribute('href', '/account/reviews');
});

test('SitterReviewsPage distinguishes missing check-in data from a zero rate', async () => {
  const api = { listSitterReviews: async () => ({ data: { items: [], total: 0 } }) };
  render(<SitterReviewsPage api={api} />);
  expect(await screen.findByText('Chưa có dữ liệu thời gian check-in')).toBeVisible();
  expect(screen.getByText('Chưa có điểm')).toBeVisible();
  expect(screen.getByText('Chưa có dữ liệu')).toBeVisible();
});

test('sitter reviews omit internal IDs and empty metadata for incomplete records', async () => {
  const api = { listSitterReviews: async () => ({ data: {
    items: [{ id: 'r1', visitId: 'internal-visit-id', rating: 3 }], total: 1
  } }) };
  render(<SitterReviewsPage api={api} />);
  expect(await screen.findByText('Buổi chăm sóc')).toBeVisible();
  expect(screen.getByText('Khách hàng')).toBeVisible();
  expect(screen.getByText('Khách hàng không để lại nhận xét.')).toBeVisible();
  expect(screen.queryByText(/internal-visit-id|Gửi lúc/)).not.toBeInTheDocument();
});

test('SitterReviewsPage renders received reviews without customer PII and shows history sufficiency', async () => {
  const api = {
    listSitterReviews: jest.fn().mockResolvedValue({
      data: {
        summary: { average: 4.8, count: 12, distribution: { 1: 0, 2: 0, 3: 1, 4: 1, 5: 10 }, trend: [] },
        performance: { completedVisits: 25, faults: 0, excused: 1, onTimeCount: 24, lateCount: 1, punctualityDenominator: 25, onTimeRate: 96, punctualityCoverage: 100, confidence: 'ESTABLISHED' },
        items: [{ id: 'r1', visitId: 'v1', bookingCode: 'BK-22', serviceName: 'Chăm sóc tại nhà', rating: 5, comment: 'Rất đúng giờ', tags: ['Đúng giờ'], createdAt: '2026-12-01T08:00:00.000Z', reviewerLabel: 'Nguyễn V. A.' }],
        page: 1, limit: 20, total: 1
      }
    })
  };
  render(<SitterReviewsPage api={api} />);
  expect(await screen.findByText('4,8/5')).toBeVisible();
  expect(screen.getByText('Đủ lịch sử')).toBeVisible();
  expect(screen.getByText('96%')).toBeVisible();
  expect(screen.getByText('Rất đúng giờ')).toBeVisible();
});

test('StaffQualityReviewsPage and SaleStaffProductRatingsPage enforce read-only UI without Hide/Show moderation buttons', async () => {
  const reviewApi = {
    listOperationsReviews: jest.fn().mockResolvedValue({
      data: { items: [{ id: 'r1', sitterName: 'Sitter A', serviceName: 'Cắt móng', bookingCode: 'BK-01', reviewerLabel: 'Trần V. B.', rating: 4, comment: 'Ổn', state: 'PUBLISHED', createdAt: '2026-12-01T08:00:00.000Z' }], page: 1, limit: 20, total: 1 }
    }),
    qualityOverview: jest.fn().mockResolvedValue({
      data: { days: 30, asOf: '2026-12-01T10:00:00.000Z', product: { average: 4.5, count: 2, shownCount: 2, hiddenCount: 0, negativeCount: 0, eligibleCount: 4, responseRate: 50, distribution: { 1: 0, 2: 0, 3: 0, 4: 1, 5: 1 }, trend: [] }, sitter: { average: 4, count: 1, negativeCount: 0, eligibleCount: 2, totalCount: 1, responseRate: 50, distribution: { 1: 0, 2: 0, 3: 0, 4: 1, 5: 0 }, trend: [] } }
    })
  };
  const productApi = {
    listSaleStaffRatings: jest.fn().mockResolvedValue({
      data: { items: [{ id: 'pr1', submittedAt: '2026-12-01T08:00:00.000Z', productCode: 'SP-01', productName: 'Hạt chó', orderCode: 'DH-01', customerName: 'Lê V. C.', rating: 5, comment: 'Bé thích ăn', status: 'SHOWN' }], total: 1 },
      meta: { page: { page: 1, limit: 20, total: 1 } }
    })
  };

  const { unmount } = render(<StaffQualityReviewsPage api={reviewApi} />);
  expect(await screen.findByText('Sitter A')).toBeVisible();
  expect(screen.queryByRole('option', { name: 'Tạm giữ' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Ẩn' })).not.toBeInTheDocument();
  unmount();

  render(<SaleStaffProductRatingsPage api={productApi} qualityApi={reviewApi} />);
  expect(await screen.findByText('Hạt chó')).toBeVisible();
  expect(screen.queryByRole('option', { name: 'Đã ẩn' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Ẩn' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Hiện lại' })).not.toBeInTheDocument();
});
