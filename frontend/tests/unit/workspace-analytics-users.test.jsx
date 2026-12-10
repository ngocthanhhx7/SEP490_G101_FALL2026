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
