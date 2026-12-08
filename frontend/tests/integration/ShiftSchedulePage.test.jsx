import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ShiftSchedulePage } from '../../src/pages/staff/ShiftSchedulePage.jsx';
import { useSession } from '../../src/contexts/SessionContext.jsx';

jest.mock('../../src/contexts/SessionContext.jsx', () => ({ useSession: jest.fn() }));

const days = [
  { weekday: 1, label: 'Thứ Hai', date: '2026-11-23' },
  { weekday: 2, label: 'Thứ Ba', date: '2026-11-24' },
  { weekday: 3, label: 'Thứ Tư', date: '2026-11-25' },
  { weekday: 4, label: 'Thứ Năm', date: '2026-11-26' },
  { weekday: 5, label: 'Thứ Sáu', date: '2026-11-27' },
  { weekday: 6, label: 'Thứ Bảy', date: '2026-11-28' },
  { weekday: 7, label: 'Chủ Nhật', date: '2026-11-29' }
];

const fullPayload = {
  data: {
    asOf: '2026-11-25T03:00:00.000Z',
    weekStart: '2026-11-23',
    weekEnd: '2026-11-29',
    workLocation: '',
    days,
    items: [
      {
        id: '507f1f77bcf86cd799439021',
        code: 'NV-001',
        displayName: 'Nguyễn An',
        employmentType: 'PART_TIME',
        workingWindows: [
          { weekday: 1, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'HOME' },
          { weekday: 3, startLocalTime: '14:00', endLocalTime: '18:00', workLocation: 'HOME' }
        ],
        approvedDaysOff: ['2026-11-25']
      },
      {
        id: '507f1f77bcf86cd799439022',
        code: 'NV-002',
        displayName: 'Trần Bình',
        employmentType: 'FULL_TIME',
        workingWindows: [
          { weekday: 2, startLocalTime: '09:00', endLocalTime: '17:00', workLocation: 'SHOP' }
        ],
        approvedDaysOff: []
      }
    ]
  }
};

describe('ShiftSchedulePage (UC-80, IT-N25, IT-SHS-01)', () => {
  test('renders read-only Mon-Sun grid, legend, Off/approved day off markers, profile link, and filters by place', async () => {
    useSession.mockReturnValue({
      status: 'authenticated',
      user: { id: 'a'.repeat(24), displayName: 'Nhân viên A', roles: ['STAFF'] }
    });
    const shiftSchedule = jest.fn(async query => {
      if (query?.workLocation === 'SHOP') {
        return {
          data: {
            ...fullPayload.data,
            workLocation: 'SHOP',
            items: [fullPayload.data.items[1]]
          }
        };
      }
      return fullPayload;
    });

    render(<MemoryRouter><ShiftSchedulePage api={{ shiftSchedule }} /></MemoryRouter>);

    expect(await screen.findByRole('heading', { name: 'Ca cố định hằng tuần' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Lịch ca' })).toBeVisible();
    // Read-only: no Add shift button
    expect(screen.queryByRole('button', { name: /Thêm ca/i })).not.toBeInTheDocument();

    // Mon-Sun headers
    for (const day of days) {
      expect(screen.getByRole('columnheader', { name: new RegExp(day.label) })).toBeVisible();
    }

    // Legend
    expect(screen.getByLabelText('Chú thích nơi làm')).toBeVisible();

    // Sitter rows, hours, place, Nghỉ, approved day off, profile link
    const anLink = screen.getByRole('link', { name: 'Nguyễn An' });
    expect(anLink).toHaveAttribute('href', '/staff/sitters/507f1f77bcf86cd799439021');
    const anRow = anLink.closest('tr');
    expect(within(anRow).getByText('NV-001')).toBeVisible();
    expect(within(anRow).getByText('Bán thời gian')).toBeVisible();
    expect(within(anRow).getByText('08:00–12:00')).toBeVisible();
    expect(within(anRow).getByText('Nghỉ phép đã duyệt')).toBeVisible();
    expect(within(anRow).getAllByText('Nghỉ').length).toBeGreaterThan(0);

    // Filter by place (Cửa hàng)
    fireEvent.change(screen.getByLabelText('Nơi làm'), { target: { value: 'SHOP' } });
    await waitFor(() => expect(shiftSchedule).toHaveBeenLastCalledWith({ workLocation: 'SHOP' }, expect.anything()));
    expect(await screen.findByRole('link', { name: 'Trần Bình' })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Nguyễn An' })).not.toBeInTheDocument();
  });

  test('links sitter names to Admin profile route when signed in as Admin', async () => {
    useSession.mockReturnValue({
      status: 'authenticated',
      user: { id: 'b'.repeat(24), displayName: 'Quản trị A', roles: ['ADMIN'] }
    });
    const shiftSchedule = jest.fn(async () => fullPayload);

    render(<MemoryRouter><ShiftSchedulePage api={{ shiftSchedule }} /></MemoryRouter>);
    const link = await screen.findByRole('link', { name: 'Nguyễn An' });
    expect(link).toHaveAttribute('href', '/admin/sitters/507f1f77bcf86cd799439021');
  });
});
