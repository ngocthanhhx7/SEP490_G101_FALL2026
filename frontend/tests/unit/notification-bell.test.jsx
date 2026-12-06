import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { NotificationBell } from '../../src/components/common/NotificationBell.jsx';

const mockUseNotifications = jest.fn();
jest.mock('../../src/contexts/NotificationContext.jsx', () => ({
  useNotifications: () => mockUseNotifications()
}));

test('ST3-09 (ST-BKG-42): opening NotificationBell refreshes notifications immediately and shows check-in notice', () => {
  const refresh = jest.fn();
  mockUseNotifications.mockReturnValue({
    status: 'success',
    unreadCount: 1,
    items: [{
      id: 'n1',
      title: 'Đã bắt đầu chăm sóc',
      message: 'Người chăm sóc đã ghi nhận bắt đầu buổi chăm sóc.',
      deepLink: '/account/bookings/aaaaaaaaaaaaaaaaaaaaaaaa/visits/bbbbbbbbbbbbbbbbbbbbbbbb',
      createdAt: '2026-12-06T08:00:00.000Z',
      readAt: null
    }],
    refresh,
    markRead: jest.fn(),
    readError: ''
  });

  render(
    <MemoryRouter>
      <NotificationBell />
    </MemoryRouter>
  );

  fireEvent.click(screen.getByRole('button', { name: /Thông báo/ }));
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Đã bắt đầu chăm sóc')).toBeVisible();
});
