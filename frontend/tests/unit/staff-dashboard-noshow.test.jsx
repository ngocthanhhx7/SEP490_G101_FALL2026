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

test('R3 10.2.1 Staff Dashboard analytics renders completed, cancelled and no-show grooming counts', async () => {
  const staffAdapter = {
    resolve: async () => ({ status: 'authenticated', user: { id: 'a'.repeat(24), roles: ['STAFF'], displayName: 'Staff Demo' } })
  };
  const request = jest.fn(async () => ({
    data: {
      kind: 'staff',
      days: 7,
      asOf: '2026-12-03T03:00:00.000Z',
      from: '2026-11-27',
      to: '2026-12-03',
      trendLabel: 'Buổi chăm sóc theo ngày',
      metrics: [
        { label: 'Buổi trong kỳ', value: 5 },
        { label: 'Đã hoàn thành', value: 2 },
        { label: 'Đang chăm sóc', value: 1 },
        { label: 'Chờ phân công', value: 2 },
        { label: 'Lịch spa đã xong', value: 4 },
        { label: 'Lịch spa đã huỷ', value: 1 },
        { label: 'Lịch spa không đến (No-show)', value: 3 }
      ],
      trend: [{ date: '2026-12-03', value: 5 }],
      distribution: [{ key: 'COMPLETED', value: 2 }]
    }
  }));

  render(
    <SessionProvider adapter={staffAdapter}>
      <WorkspaceAnalytics kind="staff" request={request} />
    </SessionProvider>
  );

  expect(await screen.findByText('Lịch spa không đến (No-show)')).toBeVisible();
  expect(screen.getByText('Lịch spa đã xong')).toBeVisible();
  expect(screen.getByText('Lịch spa đã huỷ')).toBeVisible();
  expect(screen.getByText('Lịch spa không đến (No-show)').closest('div')).toHaveTextContent('3');
});
