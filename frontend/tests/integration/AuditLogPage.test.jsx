import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuditLogPage } from '../../src/pages/admin/AuditLogPage.jsx';
import { addCalendarDays, vietnamDate } from '../../src/utils/calendar-date.js';

test('renders R3 read-only audit log table with 7-day default, role, customer, and free-text filters', async () => {
  const today = vietnamDate();
  const sevenDaysAgo = addCalendarDays(today, -6);
  const visitId = '507f1f77bcf86cd799439001';
  const bookingId = '507f1f77bcf86cd799439002';
  const rows = [
    {
      id: 'audit-2',
      visitId,
      actorId: '507f1f77bcf86cd799439004',
      actorName: 'Điều phối Hạnh',
      actorRole: 'STAFF',
      openedAt: '2026-11-30T01:15:00Z',
      visit: {
        serviceName: 'Chăm sóc tại nhà',
        petNames: ['Bông'],
        startAt: '2026-11-30T02:00:00Z',
        endAt: '2026-11-30T03:00:00Z'
      },
      booking: { id: bookingId, code: 'PWC-AUDIT-02' },
      customer: { id: '507f1f77bcf86cd799439010', displayName: 'Trần Quốc Bảo' }
    },
    {
      id: 'audit-1',
      visitId,
      actorId: '507f1f77bcf86cd799439003',
      actorName: 'Nguyễn Văn An',
      actorRole: 'PET_SITTER',
      openedAt: '2026-11-29T23:32:19Z',
      visit: {
        serviceName: 'Chăm sóc tại nhà',
        petNames: ['Bông'],
        startAt: '2026-11-30T00:00:00Z',
        endAt: '2026-11-30T01:00:00Z'
      },
      booking: { id: bookingId, code: 'PWC-AUDIT-01' },
      customer: { id: '507f1f77bcf86cd799439011', displayName: 'Nguyễn Thị Lan' }
    }
  ];
  const list = jest.fn().mockResolvedValue({ data: { items: rows, nextCursor: null } });

  render(<MemoryRouter><AuditLogPage api={{ accessNoteAudit: list }} /></MemoryRouter>);

  expect(screen.getByRole('heading', { level: 1, name: 'Nhật ký truy cập' })).toBeVisible();
  expect(screen.queryByLabelText('Mã buổi chăm sóc')).not.toBeInTheDocument();

  const table = await screen.findByRole('table', { name: 'Bảng nhật ký truy cập ghi chú vào nhà' });
  const bodyRows = within(table).getAllByRole('row').slice(1);
  expect(bodyRows).toHaveLength(2);
  expect(within(bodyRows[0]).getByText('Điều phối Hạnh')).toBeVisible();
  expect(within(bodyRows[0]).getByText('Nhân viên')).toBeVisible();
  expect(within(bodyRows[0]).getByText('Trần Quốc Bảo')).toBeVisible();
  expect(within(bodyRows[0]).getByRole('link', { name: 'PWC-AUDIT-02' })).toHaveAttribute('href', '/staff/bookings/' + bookingId);

  expect(within(bodyRows[1]).getByText('Nguyễn Văn An')).toBeVisible();
  expect(within(bodyRows[1]).getByText('Người chăm sóc')).toBeVisible();
  expect(within(bodyRows[1]).getByText('Nguyễn Thị Lan')).toBeVisible();
  expect(within(bodyRows[1]).getByText(/06:32:19/)).toHaveAttribute('datetime', rows[1].openedAt);

  expect(list).toHaveBeenCalledWith(expect.objectContaining({
    from: sevenDaysAgo,
    to: today,
    search: '',
    role: '',
    cursor: ''
  }));

  const form = screen.getByLabelText('Tìm kiếm').closest('form');
  expect(form).toHaveAttribute('novalidate');
  expect(screen.queryByRole('button', { name: /xóa bản ghi|chỉnh sửa/i })).not.toBeInTheDocument();

  fireEvent.change(screen.getByPlaceholderText('Tìm theo mã lịch đặt, tên khách hoặc tên người mở'), {
    target: { value: 'PWC-AUDIT-01' }
  });
  fireEvent.change(screen.getByLabelText('Từ ngày'), { target: { value: '2026-11-01' } });
  fireEvent.change(screen.getByLabelText('Đến ngày'), { target: { value: '2026-11-30' } });
  fireEvent.change(screen.getByLabelText('Vai trò'), { target: { value: 'PET_SITTER' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tra cứu' }));

  await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({
    search: 'PWC-AUDIT-01',
    from: '2026-11-01',
    to: '2026-11-30',
    role: 'PET_SITTER',
    cursor: ''
  })));
});

test('shows MSG136 Vietnamese text when no records match and validates date order without native popups', async () => {
  const list = jest.fn().mockResolvedValue({ data: { items: [], nextCursor: null } });
  render(<MemoryRouter><AuditLogPage api={{ accessNoteAudit: list }} /></MemoryRouter>);

  expect(await screen.findByText('Không tìm thấy bản ghi nào.')).toBeVisible();
  expect(screen.queryByText(/MSG136/)).not.toBeInTheDocument();

  const initialCalls = list.mock.calls.length;
  fireEvent.change(screen.getByLabelText('Từ ngày'), { target: { value: '2026-11-20' } });
  fireEvent.change(screen.getByLabelText('Đến ngày'), { target: { value: '2026-11-10' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tra cứu' }));

  expect(await screen.findByText('Ngày bắt đầu không được sau ngày kết thúc.')).toBeVisible();
  expect(list).toHaveBeenCalledTimes(initialCalls);
});

test('keeps the audit event readable when visit or account records are gone', async () => {
  const list = jest.fn().mockResolvedValue({
    data: {
      items: [{
        id: 'audit-older',
        visitId: '507f1f77bcf86cd799439001',
        actorId: '507f1f77bcf86cd799439003',
        actorName: null,
        actorRole: 'PET_SITTER',
        openedAt: '2026-11-29T23:32:19Z',
        visit: null,
        booking: null,
        customer: null
      }],
      nextCursor: null
    }
  });
  render(<MemoryRouter><AuditLogPage api={{ accessNoteAudit: list }} /></MemoryRouter>);
  expect(await screen.findByText('Chi tiết buổi này hiện không còn khả dụng.')).toBeVisible();
  expect(screen.getByText('Tài khoản chưa có tên')).toBeVisible();
  expect(screen.queryByRole('link', { name: /PWC-/ })).not.toBeInTheDocument();
});

test('shows withdrawal decisions and cancellations in the visit changes view', async () => {
  const visitId = '507f1f77bcf86cd799439001';
  const accessNoteAudit = jest.fn(async ({ kind }) => ({
    data: {
      items: kind === 'visitChanges'
        ? ['VisitWithdrawalApproved', 'VisitCancelled'].map(type => ({
          id: type,
          type,
          visitId,
          actorId: '507f1f77bcf86cd799439003',
          actorName: 'Người xử lý',
          openedAt: '2026-11-29T23:32:19Z'
        }))
        : []
    }
  }));
  render(<MemoryRouter><AuditLogPage api={{ accessNoteAudit }} /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Hủy lịch và rút buổi' }));
  expect(await screen.findByRole('heading', { name: 'Đã duyệt yêu cầu rút buổi' })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Đã hủy buổi chăm sóc' })).toBeVisible();
  expect(accessNoteAudit).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'visitChanges' }));
});

test('renders derived #XXXXXXXX display booking code link and submits #XXXXXXXX search cleanly', async () => {
  const bookingId = '507f1f77bcf86cd7994390ab';
  const expectedCode = '#994390AB';
  const list = jest.fn().mockResolvedValue({
    data: {
      items: [{
        id: 'audit-derived',
        visitId: '507f1f77bcf86cd799439001',
        actorId: '507f1f77bcf86cd799439003',
        actorName: 'Lê Minh Tuấn',
        actorRole: 'PET_SITTER',
        openedAt: '2026-11-30T01:15:00Z',
        visit: {
          serviceName: 'Chăm sóc tại nhà',
          petNames: ['Milo'],
          startAt: '2026-11-30T02:00:00Z',
          endAt: '2026-11-30T03:00:00Z'
        },
        booking: { id: bookingId, code: null },
        customer: { id: '507f1f77bcf86cd799439010', displayName: 'Nguyễn Thị Lan' }
      }],
      nextCursor: null
    }
  });

  render(<MemoryRouter><AuditLogPage api={{ accessNoteAudit: list }} /></MemoryRouter>);

  const link = await screen.findByRole('link', { name: expectedCode });
  expect(link).toHaveAttribute('href', `/staff/bookings/${bookingId}`);

  fireEvent.change(screen.getByPlaceholderText('Tìm theo mã lịch đặt, tên khách hoặc tên người mở'), {
    target: { value: expectedCode }
  });
  fireEvent.click(screen.getByRole('button', { name: 'Tra cứu' }));

  await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({
    search: expectedCode,
    cursor: ''
  })));
});
