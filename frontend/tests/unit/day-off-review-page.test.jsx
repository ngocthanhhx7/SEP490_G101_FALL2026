import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { jest, test, expect } from '@jest/globals';
import { MemoryRouter } from 'react-router-dom';
import { DayOffReviewPage } from '../../src/pages/staff/DayOffReviewPage.jsx';

const requestId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const baseRow = {
  id: requestId, sitterName: 'Người chăm sóc A', contractType: 'FULL_TIME',
  startDate: '2026-12-10', endDate: '2026-12-12', reason: 'Việc gia đình',
  state: 'PENDING', sentAt: '2026-11-28T04:00:00.000Z',
  affectedVisitCount: 1, affectedGroomingCount: 1
};
const detail = { ...baseRow, visits: [{ id: 'bbbbbbbbbbbbbbbbbbbbbbbb',
  serviceName: 'Trông thú cưng', startAt: '2026-12-10T03:00:00.000Z' }],
grooming: [{ id: 'cccccccccccccccccccccccc', code: 'GR-0001',
  startAt: '2026-12-10T05:00:00.000Z', affectedPets: [{ name: 'Milo', status: 'BOOKED' }] }] };

function mount() {
  const api = {
    listStaff: jest.fn().mockResolvedValue({ items: [baseRow], counts: { PENDING: 1, APPROVED: 0, REJECTED: 0 } }),
    staffDetail: jest.fn().mockResolvedValue(detail),
    decide: jest.fn().mockResolvedValue({ state: 'REJECTED' })
  };
  render(<MemoryRouter><DayOffReviewPage api={api} /></MemoryRouter>);
  return api;
}

test('UC-79 Staff can review the affected visit and grooming appointment and reject only with a note', async () => {
  const api = mount();
  expect(await screen.findByText('Người chăm sóc A')).toBeVisible();
  expect(screen.getByText('10/12/2026 – 12/12/2026')).toBeVisible();
  expect(screen.getByText('Chờ duyệt (1)')).toBeVisible();
  fireEvent.click(screen.getByText('Xem đơn'));
  expect(await screen.findByText('Đơn nghỉ 10/12/2026 – 12/12/2026')).toBeVisible();
  expect(await screen.findByText('Trông thú cưng', { exact: false })).toBeVisible();
  expect(screen.getByText(/GR-0001/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Từ chối' }));
  expect(screen.getByText('Cần nhập ghi chú khi từ chối.')).toBeVisible();
  expect(api.decide).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/Ghi chú Staff/), { target: { value: 'Không đủ người trực ca' } });
  fireEvent.click(screen.getByRole('button', { name: 'Từ chối' }));
  await waitFor(() => expect(api.decide).toHaveBeenCalledWith(requestId, 'reject',
    'Không đủ người trực ca', expect.any(String)));
  await waitFor(() => expect(api.listStaff).toHaveBeenCalledTimes(2));
});

test('UC-79 Staff approval uses the approve API and returns to the list', async () => {
  const api = mount();
  await screen.findByText('Người chăm sóc A');
  fireEvent.click(screen.getByText('Xem đơn'));
  await screen.findByText(/GR-0001/);
  fireEvent.click(screen.getByRole('button', { name: 'Duyệt đơn' }));
  await waitFor(() => expect(api.decide).toHaveBeenCalledWith(requestId, 'approve', '', expect.any(String)));
  await waitFor(() => expect(api.listStaff).toHaveBeenCalledTimes(2));
});

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test('PR581: responses arriving out of order cannot replace the selected request or approve another sitter', async () => {
  const idB = 'dddddddddddddddddddddddd';
  const rowB = { ...baseRow, id: idB, sitterName: 'Người chăm sóc B', startDate: '2026-12-20', endDate: '2026-12-21' };
  const a = deferred(), b = deferred();
  const api = {
    listStaff: jest.fn().mockResolvedValue({ items: [baseRow, rowB], counts: { PENDING: 2, APPROVED: 0, REJECTED: 0 } }),
    staffDetail: jest.fn(id => id === requestId ? a.promise : b.promise),
    decide: jest.fn().mockResolvedValue({ state: 'APPROVED' })
  };
  render(<MemoryRouter><DayOffReviewPage api={api} /></MemoryRouter>);
  const buttons = await screen.findAllByRole('button', { name: 'Xem đơn' });
  fireEvent.click(buttons[0]); fireEvent.click(buttons[1]);
  b.resolve({ ...detail, ...rowB, visits: [], grooming: [] });
  expect(await screen.findByRole('heading', { name: 'Đơn nghỉ 20/12/2026 – 21/12/2026' })).toBeVisible();
  expect(screen.getAllByText(/Người chăm sóc B/)).toHaveLength(2);
  a.resolve(detail);
  await waitFor(() => expect(api.staffDetail).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('heading', { name: 'Đơn nghỉ 10/12/2026 – 12/12/2026' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Duyệt đơn' }));
  await waitFor(() => expect(api.decide).toHaveBeenCalledWith(idB, 'approve', '', expect.any(String)));
  expect(api.decide).toHaveBeenCalledTimes(1);
});

test('PR581: closing a pending detail and changing tabs invalidate late responses', async () => {
  const first = deferred(), second = deferred();
  const api = {
    listStaff: jest.fn().mockResolvedValue({ items: [baseRow], counts: { PENDING: 1, APPROVED: 0, REJECTED: 0 } }),
    staffDetail: jest.fn().mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise),
    decide: jest.fn()
  };
  render(<MemoryRouter><DayOffReviewPage api={api} /></MemoryRouter>);
  const show = await screen.findByRole('button', { name: 'Xem đơn' });
  fireEvent.click(show);
  expect(screen.getByText('Đang tải chi tiết đơn…')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Đóng chi tiết' }));
  first.resolve(detail);
  expect(screen.queryByText(/Đơn nghỉ 10\/12\/2026 – 12\/12\/2026/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Xem đơn' }));
  fireEvent.click(screen.getByRole('button', { name: /Đã duyệt/ }));
  second.resolve(detail);
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Duyệt đơn' })).toBeNull());
  expect(api.decide).not.toHaveBeenCalled();
});
