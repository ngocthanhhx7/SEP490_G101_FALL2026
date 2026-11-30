import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { OperationalDashboard } from '../../src/pages/dashboards/OperationalDashboard.jsx';
import { useSession } from '../../src/contexts/SessionContext.jsx';
import { WorkspaceAnalytics } from '../../src/components/common/WorkspaceAnalytics.jsx';

jest.mock('../../src/contexts/SessionContext.jsx', () => ({ useSession: jest.fn() }));
jest.mock('../../src/components/common/WorkspaceAnalytics.jsx', () => ({ WorkspaceAnalytics: jest.fn(() => null) }));

const items = page => Array.from({ length: page === 1 ? 20 : 5 }, (_, i) => ({
  id: String(page * 100 + i).padStart(24, 'a'),
  startsAt: '2026-11-24T02:00:00Z',
  state: 'ASSIGNED'
}));

test('dashboard uses numbered Service List controls and scrolls to top on each page change', async () => {
  useSession.mockReturnValue({ status: 'authenticated', user: { id: 'a'.repeat(24), displayName: 'Admin', roles: ['ADMIN'] } });
  const api = { read: jest.fn(async ({ page }) => ({ data: { items: items(page), total: 25, page,
    metrics: [], nextCursor: null } })) };
  const scroll = jest.spyOn(window, 'scrollTo').mockImplementation(() => {});
  try {
    render(<MemoryRouter><OperationalDashboard api={api} kind="admin" /></MemoryRouter>);
    expect(await screen.findByRole('button', { name: 'Trang cuối' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Trang 1' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByText('Hiển thị 1–20 trên 25 buổi chăm sóc')).toBeInTheDocument();
    expect(scroll).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Trang cuối' }));
    await waitFor(() => expect(screen.getByText('Hiển thị 21–25 trên 25 buổi chăm sóc')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Trang 2' })).toHaveAttribute('aria-current', 'page');
    expect(scroll).toHaveBeenLastCalledWith(0, 0);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(api.read).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, limit: 20 }));

    fireEvent.click(screen.getByRole('button', { name: 'Trang 2' }));
    expect(scroll).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Trang đầu' }));
    await waitFor(() => expect(screen.getByText('Hiển thị 1–20 trên 25 buổi chăm sóc')).toBeInTheDocument());
    expect(scroll).toHaveBeenCalledTimes(2);
    expect(scroll).toHaveBeenLastCalledWith(0, 0);

    fireEvent.click(screen.getByRole('button', { name: 'Trang 2' }));
    await waitFor(() => expect(screen.getByText('Hiển thị 21–25 trên 25 buổi chăm sóc')).toBeInTheDocument());
    expect(scroll).toHaveBeenCalledTimes(3);
    expect(scroll).toHaveBeenLastCalledWith(0, 0);
  } finally {
    scroll.mockRestore();
  }
});

test('sitter dashboard omits analytics charts and keeps operational information', async () => {
  WorkspaceAnalytics.mockClear();
  useSession.mockReturnValue({ status: 'authenticated', user: { id: 's'.repeat(24), displayName: 'Sitter', roles: ['PET_SITTER'] } });
  const api = { read: jest.fn(async () => ({ data: { items: [], total: 0, page: 1,
    metrics: [{ key: 'pendingOffers', label: 'Lời mời đang chờ', value: 2 }], nextCursor: null } })) };
  render(<MemoryRouter><OperationalDashboard api={api} kind="sitter" /></MemoryRouter>);
  expect(await screen.findByText('Lời mời đang chờ')).toBeVisible();
  expect(WorkspaceAnalytics).not.toHaveBeenCalled();
});
