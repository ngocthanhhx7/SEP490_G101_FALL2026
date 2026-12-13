import { render, screen } from '@testing-library/react';
import { jest, test, expect } from '@jest/globals';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { WorkspaceAnalytics } from '../../src/components/common/WorkspaceAnalytics.jsx';

jest.mock('chart.js', () => {
  const Chart = jest.fn(() => ({ destroy: jest.fn() }));
  Chart.register = jest.fn();
  return {
    Chart,
    BarController: {},
    BarElement: {},
    CategoryScale: {},
    LinearScale: {},
    DoughnutController: {},
    ArcElement: {},
    Tooltip: {},
    Legend: {}
  };
});

test('user role distribution uses Pet sitter label and omits multi-role disclaimer', async () => {
  const adminAdapter = {
    resolve: async () => ({ status: 'authenticated', user: { id: 'a'.repeat(24), roles: ['ADMIN'], displayName: 'Admin Demo' } })
  };
  const request = jest.fn(async () => ({
    data: {
      kind: 'users',
      days: 7,
      asOf: '2026-12-08T09:00:00.000Z',
      from: '2026-12-02',
      to: '2026-12-08',
      trendLabel: 'Tài khoản đăng ký',
      metrics: [{ label: 'Tổng tài khoản', value: 7 }],
      trend: [{ date: '2026-12-08', value: 7 }],
      distribution: [
        { key: 'ADMIN', value: 1 },
        { key: 'SALE_STAFF', value: 2 },
        { key: 'CUSTOMER', value: 3 },
        { key: 'PET_SITTER', value: 1 }
      ]
    }
  }));

  render(
    <SessionProvider adapter={adminAdapter}>
      <WorkspaceAnalytics kind="users" request={request} />
    </SessionProvider>
  );

  expect(await screen.findByText('Phân bố vai trò')).toBeVisible();
  expect(screen.getByText('Pet sitter')).toBeVisible();
  expect(screen.queryByText('Người chăm sóc')).not.toBeInTheDocument();
  expect(screen.queryByText('Một tài khoản có thể có nhiều vai trò.')).not.toBeInTheDocument();
});

test('users workspace metrics use calendar icon for Đăng ký trong kỳ instead of scissors', async () => {
  const adminAdapter = {
    resolve: async () => ({ status: 'authenticated', user: { id: 'a'.repeat(24), roles: ['ADMIN'], displayName: 'Admin Demo' } })
  };
  const request = jest.fn(async () => ({
    data: {
      kind: 'users',
      days: 7,
      asOf: '2026-12-13T09:00:00.000Z',
      from: '2026-12-07',
      to: '2026-12-13',
      trendLabel: 'Tài khoản đăng ký',
      metrics: [
        { label: 'Tổng tài khoản', value: 6 },
        { label: 'Đang hoạt động', value: 4 },
        { label: 'Tạm ngưng', value: 1 },
        { label: 'Đã khóa', value: 1 },
        { label: 'Đăng ký trong kỳ', value: 6 }
      ],
      trend: [{ date: '2026-12-13', value: 6 }],
      distribution: [{ key: 'ADMIN', value: 1 }]
    }
  }));

  const { container } = render(
    <SessionProvider adapter={adminAdapter}>
      <WorkspaceAnalytics kind="users" request={request} />
    </SessionProvider>
  );

  const signupsLabel = await screen.findByText('Đăng ký trong kỳ');
  const card = signupsLabel.closest('div')?.parentElement;
  expect(card?.querySelector('svg.lucide-calendar-days')).toBeInTheDocument();
  expect(container.querySelector('svg.lucide-scissors')).not.toBeInTheDocument();
});
