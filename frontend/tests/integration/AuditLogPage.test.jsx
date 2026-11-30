import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuditLogPage } from '../../src/pages/admin/AuditLogPage.jsx';

test('explains the access event, links its booking, and filters by visit without exposing identifiers by default', async () => {
  const visitId = '507f1f77bcf86cd799439001';
  const bookingId = '507f1f77bcf86cd799439002';
  const row = {
    id: 'audit-1', visitId, actorId: '507f1f77bcf86cd799439003', actorName: 'Nguyễn Văn An',
    openedAt: '2026-11-29T23:32:19Z',
    visit: { serviceName: 'Chăm sóc tại nhà', petNames: ['Bông'], startAt: '2026-11-30T00:00:00Z', endAt: '2026-11-30T01:00:00Z' },
    booking: { id: bookingId, code: 'PWC-AUDIT-01' }
  };
  const list = jest.fn().mockResolvedValue({ data: { items: [row], nextCursor: null } });
  render(<MemoryRouter><AuditLogPage api={{ accessNoteAudit: list }} /></MemoryRouter>);
  const entry = within(await screen.findByRole('listitem'));
  expect(entry.getByText('Nguyễn Văn An', { exact: false })).toBeVisible();
  expect(entry.getByText('Đã cấp quyền')).toBeVisible();
  expect(entry.getByText('Chăm sóc tại nhà')).toBeVisible();
  expect(entry.getByText('Bông')).toBeVisible();
  expect(entry.getByText('PWC-AUDIT-01')).toBeVisible();
  expect(entry.getByText(/06:32:19/)).toHaveAttribute('datetime', row.openedAt);
  expect(entry.getByRole('link', { name: 'Mở chi tiết đơn chăm sóc' })).toHaveAttribute('href', '/staff/bookings/' + bookingId);
  expect(entry.getByText('Mã buổi ' + visitId).closest('details')).not.toHaveAttribute('open');
  fireEvent.click(entry.getByRole('button', { name: 'Xem các lượt mở của buổi này' }));
  await waitFor(() => expect(list).toHaveBeenLastCalledWith({ visitId, cursor: '', signal: expect.anything() }));
  expect(screen.getByLabelText('Mã buổi chăm sóc')).toHaveValue(visitId);
});

test('keeps the audit event readable when visit or account records are gone', async () => {
  const list = jest.fn().mockResolvedValue({ data: { items: [{
    id: 'audit-older', visitId: '507f1f77bcf86cd799439001', actorId: '507f1f77bcf86cd799439003',
    actorName: null, openedAt: '2026-11-29T23:32:19Z', visit: null, booking: null
  }], nextCursor: null } });
  render(<MemoryRouter><AuditLogPage api={{ accessNoteAudit: list }} /></MemoryRouter>);
  expect(await screen.findByText('Chi tiết buổi này hiện không còn khả dụng.')).toBeVisible();
  expect(screen.getByText('Tài khoản chưa có tên', { exact: false })).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Mở chi tiết đơn chăm sóc' })).not.toBeInTheDocument();
});

test('shows withdrawal decisions and cancellations in the visit changes view', async () => {
  const visitId = '507f1f77bcf86cd799439001';
  const accessNoteAudit = jest.fn(async ({ kind }) => ({ data: { items: kind === 'visitChanges'
    ? ['VisitWithdrawalApproved', 'VisitCancelled'].map(type => ({ id: type, type, visitId,
      actorId: '507f1f77bcf86cd799439003', actorName: 'Người xử lý', openedAt: '2026-11-29T23:32:19Z' }))
    : [] } }));
  render(<MemoryRouter><AuditLogPage api={{ accessNoteAudit }} /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Hủy lịch và rút buổi' }));
  expect(await screen.findByRole('heading', { name: 'Đã duyệt yêu cầu rút buổi' })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Đã hủy buổi chăm sóc' })).toBeVisible();
  expect(accessNoteAudit).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'visitChanges' }));
});
