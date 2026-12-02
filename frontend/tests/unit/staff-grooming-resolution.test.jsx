import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { jest, test, expect } from '@jest/globals';
import { MemoryRouter } from 'react-router-dom';
import { StaffGroomingResolutionPage } from '../../src/pages/staff/StaffGroomingResolutionPage.jsx';

const appointmentId = 'aaaaaaaaaaaaaaaaaaaaaaaa', petId = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const sitterId = 'cccccccccccccccccccccccc';
function fixture({ checkedIn = false, pickup = false } = {}) {
  const doc = { id: appointmentId, code: 'GR-1234', status: checkedIn ? 'CHECKED_IN' : 'BOOKED',
    version: 2, startAt: '2026-11-30T03:00:00.000Z',
    hasPickup: pickup, paymentRecorded: true,
    pets: [{ id: petId, name: 'Bông', status: checkedIn ? 'CHECKED_IN' : 'BOOKED',
      assignedSitterId: null }] };
  const api = {
    search: jest.fn().mockResolvedValue(doc),
    read: jest.fn().mockResolvedValue({ ...doc, version: 3 }),
    candidates: jest.fn().mockResolvedValue([{ sitterId, name: 'Nhân viên grooming A' }]),
    refunds: jest.fn().mockResolvedValue({ items: [] }),
    assign: jest.fn().mockResolvedValue({ assignedSitterId: sitterId }),
    cancel: jest.fn().mockResolvedValue({ refundRecordedVnd: 180000 })
  };
  render(<MemoryRouter initialEntries={['/staff/grooming?code=GR-1234']}>
    <StaffGroomingResolutionPage api={api} />
  </MemoryRouter>);
  return api;
}

test('GBR-45 Staff cancels only after confirming customer call and entering reason', async () => {
  const api = fixture({ pickup: true });
  expect(await screen.findByText('Bông')).toBeVisible();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Staff hủy miễn phí' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Staff hủy miễn phí' }));
  const save = screen.getByRole('button', { name: 'Xác nhận hủy thú' });
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/Tôi xác nhận đã gọi/));
  fireEvent.change(screen.getByLabelText(/Lý do hủy/), { target: { value: 'Đã gọi khách, không có người thay' } });
  expect(save).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Trạng thái đón thú/), { target: { value: 'NOT_DEPARTED' } });
  fireEvent.click(save);
  await waitFor(() => expect(api.cancel).toHaveBeenCalledWith(appointmentId, petId, {
    customerContacted: true, reason: 'Đã gọi khách, không có người thay',
    expectedVersion: 2, pickupTransportState: 'NOT_DEPARTED'
  }));
  expect(await screen.findByText(/Khoản hoàn ghi nhận: 180.000 VNĐ/)).toBeVisible();
});

test('GBR-40 Staff can select a qualified groomer only at check-in', async () => {
  const api = fixture({ checkedIn: true });
  await screen.findByText('Bông');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Giao nhân viên' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Giao nhân viên' }));
  await screen.findByText('Nhân viên grooming A');
  fireEvent.change(screen.getByLabelText(/Chọn Pet Sitter đủ điều kiện/), { target: { value: sitterId } });
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận phân công' }));
  await waitFor(() => expect(api.assign).toHaveBeenCalledWith(appointmentId, petId, sitterId, 2));
});

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

test('PR581: refunds remain scoped to the selected appointment across slow replies and switching back', async () => {
  const secondId = 'dddddddddddddddddddddddd';
  const docA = { id: appointmentId, code: 'GR-1234', version: 2, status: 'BOOKED',
    startAt: '2026-11-30T03:00:00Z', hasPickup: false, pets: [{ id: petId, name: 'Bông', status: 'BOOKED' }] };
  const docB = { ...docA, id: secondId, code: 'GR-5678', version: 3 };
  const pendingA = deferred(), pendingB = deferred(), secondA = deferred();
  const api = {
    search: jest.fn(code => Promise.resolve(code === docA.code ? docA : docB)),
    refunds: jest.fn().mockImplementationOnce(() => pendingA.promise)
      .mockImplementationOnce(() => pendingB.promise).mockImplementationOnce(() => secondA.promise)
  };
  render(<MemoryRouter initialEntries={['/staff/grooming?code=GR-1234']}><StaffGroomingResolutionPage api={api} /></MemoryRouter>);
  expect(await screen.findByRole('heading', { name: /GR-1234/ })).toBeVisible();
  expect(screen.getByText(/Đang tải khoản hoàn của GR-1234/)).toBeVisible();
  fireEvent.change(screen.getByLabelText(/Mã lịch grooming/), { target: { value: 'GR-5678' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tìm lịch' }));
  expect(await screen.findByRole('heading', { name: /GR-5678/ })).toBeVisible();
  await act(async () => pendingA.resolve({ items: [{ id: 'a', kind: 'PET', amountVnd: 125000, state: 'RECORDED' }] }));
  expect(screen.queryByText('125.000')).toBeNull();
  expect(screen.getByText(/Đang tải khoản hoàn của GR-5678/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Staff hủy miễn phí' })).toBeDisabled();
  await act(async () => pendingB.resolve({ items: [{ id: 'b', kind: 'PET', amountVnd: 220000, state: 'RECORDED' }] }));
  expect(await screen.findByText('220.000')).toBeVisible();
  fireEvent.change(screen.getByLabelText(/Mã lịch grooming/), { target: { value: 'GR-1234' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tìm lịch' }));
  expect(await screen.findByRole('heading', { name: /GR-1234/ })).toBeVisible();
  expect(screen.queryByText('220.000')).toBeNull();
  await act(async () => secondA.resolve({ items: [{ id: 'a2', kind: 'PET', amountVnd: 125000, state: 'PAID' }] }));
  expect(await screen.findByText('125.000')).toBeVisible();
  expect(screen.queryByText('220.000')).toBeNull();
});

test('PR581: refund fetch failure blocks stale actions and retry recovers for the same appointment', async () => {
  const doc = { id: appointmentId, code: 'GR-1234', version: 1, status: 'BOOKED',
    startAt: '2026-11-30T03:00:00Z', hasPickup: false, pets: [{ id: petId, name: 'Bông', status: 'BOOKED' }] };
  const api = {
    search: jest.fn().mockResolvedValue(doc),
    refunds: jest.fn().mockRejectedValueOnce(new Error('provider failed'))
      .mockResolvedValueOnce({ items: [{ id: 'refund', kind: 'PET', amountVnd: 78000, state: 'RECORDED' }] }),
    cancel: jest.fn()
  };
  render(<MemoryRouter initialEntries={['/staff/grooming?code=GR-1234']}><StaffGroomingResolutionPage api={api} /></MemoryRouter>);
  expect(await screen.findByRole('alert')).toHaveTextContent('Không tải được khoản hoàn của GR-1234');
  expect(screen.getByRole('button', { name: 'Staff hủy miễn phí' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Tải lại khoản hoàn' }));
  expect(await screen.findByText('78.000')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Staff hủy miễn phí' })).toBeEnabled();
  expect(api.cancel).not.toHaveBeenCalled();
});

test('shows cancelled grooming, its refund and the appointment time in Vietnamese', async () => {
  const doc = { id: appointmentId, code: 'GR-1234', status: 'CANCELLED', version: 2,
    startAt: '2026-12-06T08:00:32.000Z', paymentRecorded: true,
    pets: [{ id: petId, name: 'Bông', status: 'CANCELLED_NO_CHARGE' }] };
  const api = {
    search: jest.fn().mockResolvedValue(doc),
    refunds: jest.fn().mockResolvedValue({ items: [{ id: 'refund', kind: 'PET', amountVnd: 110000, state: 'RECORDED' }] })
  };
  render(<MemoryRouter initialEntries={['/staff/grooming?code=GR-1234']}><StaffGroomingResolutionPage api={api} /></MemoryRouter>);
  expect(await screen.findByRole('heading', { name: 'GR-1234 — Đã huỷ' })).toBeVisible();
  expect(screen.getByText('Đã huỷ, không tính phí', { exact: false })).toBeVisible();
  expect(screen.getByText('15:00 06/12/2026')).toBeVisible();
  expect(screen.queryByText(/GBR-40\/45:/)).not.toBeInTheDocument();
  const table = await screen.findByRole('table', { name: 'Các khoản hoàn của lịch grooming này' });
  expect(table).toHaveTextContent('Đã ghi nhận');
  expect(screen.getByRole('row', { name: /Tổng của lịch này.*110[.\s]000/ })).toBeVisible();
});

test('UC-59 GBR-40: shows No-show status badge, enables button after 30 minutes, hides for checked-in/picked-up, and shows MSG142 toast', async () => {
  const readyDoc = {
    id: appointmentId, code: 'GR-2001', status: 'BOOKED', version: 0,
    startAt: '2026-12-03T02:00:00.000Z', customerName: 'Khách A',
    hasPickup: true, pickedUpAt: null, checkInAt: null,
    canShowNoShowAction: true, canMarkNoShow: true,
    pets: [{ id: petId, name: 'Milo', status: 'BOOKED', assignedSitterId: null }]
  };
  const earlyDoc = {
    id: '222222222222222222222222', code: 'GR-2002', status: 'BOOKED', version: 0,
    startAt: '2026-12-03T02:45:00.000Z', customerName: 'Khách B',
    hasPickup: false, pickedUpAt: null, checkInAt: null,
    canShowNoShowAction: true, canMarkNoShow: false,
    pets: [{ id: '333333333333333333333333', name: 'Bơ', status: 'BOOKED', assignedSitterId: null }]
  };
  const pickedUpDoc = {
    id: '444444444444444444444444', code: 'GR-2003', status: 'BOOKED', version: 0,
    startAt: '2026-12-03T02:00:00.000Z', customerName: 'Khách C',
    hasPickup: true, pickedUpAt: '2026-12-03T01:50:00.000Z', checkInAt: null,
    canShowNoShowAction: false, canMarkNoShow: false,
    pets: [{ id: '555555555555555555555555', name: 'Mướp', status: 'BOOKED', assignedSitterId: null }]
  };
  const noShowDoc = {
    id: '666666666666666666666666', code: 'GR-2004', status: 'NO_SHOW', version: 1,
    startAt: '2026-12-02T02:00:00.000Z', customerName: 'Khách D',
    hasPickup: false, noShowAt: '2026-12-02T02:35:00.000Z',
    canShowNoShowAction: false, canMarkNoShow: false,
    pets: [{ id: '777777777777777777777777', name: 'Lu', status: 'CANCELLED_NO_CHARGE', assignedSitterId: null }]
  };
  const api = {
    list: jest.fn()
      .mockResolvedValueOnce({ items: [readyDoc, earlyDoc, pickedUpDoc, noShowDoc] })
      .mockResolvedValue({ items: [{ ...readyDoc, status: 'NO_SHOW', canShowNoShowAction: false, canMarkNoShow: false }, earlyDoc, pickedUpDoc, noShowDoc] }),
    search: jest.fn().mockResolvedValue(readyDoc),
    read: jest.fn().mockResolvedValue({ ...readyDoc, status: 'NO_SHOW', version: 1, canShowNoShowAction: false, canMarkNoShow: false }),
    refunds: jest.fn().mockResolvedValue({ items: [] }),
    markNoShow: jest.fn().mockResolvedValue({ appointmentId, status: 'NO_SHOW', version: 1, refundRecordedVnd: 0, messageCode: 'MSG142' })
  };
  render(<MemoryRouter initialEntries={['/staff/grooming']}><StaffGroomingResolutionPage api={api} /></MemoryRouter>);

  const table = await screen.findByRole('table', { name: 'Danh sách lịch spa' });
  const readyRow = within(table).getByText('GR-2001').closest('tr');
  const earlyRow = within(table).getByText('GR-2002').closest('tr');
  const pickedRow = within(table).getByText('GR-2003').closest('tr');
  const noShowRow = within(table).getByText('GR-2004').closest('tr');

  expect(within(readyRow).getByRole('button', { name: 'Ghi khách không đến' })).toBeEnabled();
  expect(within(earlyRow).getByRole('button', { name: 'Ghi khách không đến' })).toBeDisabled();
  expect(within(pickedRow).queryByRole('button', { name: 'Ghi khách không đến' })).toBeNull();
  expect(within(noShowRow).getByText('Không đến')).toBeVisible();
  expect(within(noShowRow).queryByRole('button', { name: 'Ghi khách không đến' })).toBeNull();

  fireEvent.click(within(readyRow).getByRole('button', { name: 'Ghi khách không đến' }));
  await waitFor(() => expect(api.markNoShow).toHaveBeenCalledWith(appointmentId, { expectedVersion: 0 }));
  expect(await screen.findByRole('status')).toHaveTextContent('Đã ghi nhận khách không đến.');
});

test('UC-59 detail view shows MSG142 with recorded refund and maps GROOMING_NO_SHOW_TOO_EARLY cleanly', async () => {
  const doc = {
    id: appointmentId, code: 'GR-3001', status: 'BOOKED', version: 1,
    startAt: '2026-12-03T02:00:00.000Z', hasPickup: true, pickedUpAt: null,
    paymentRecorded: true, canShowNoShowAction: true, canMarkNoShow: true,
    pets: [{ id: petId, name: 'Milo', status: 'BOOKED', assignedSitterId: null }]
  };
  const api = {
    search: jest.fn().mockResolvedValue(doc),
    read: jest.fn().mockResolvedValue({ ...doc, status: 'NO_SHOW', version: 2, canShowNoShowAction: false, canMarkNoShow: false }),
    refunds: jest.fn()
      .mockResolvedValueOnce({ items: [] })
      .mockResolvedValue({ items: [{ id: 'ns-1', kind: 'PET', amountVnd: 150000, state: 'RECORDED' }] }),
    markNoShow: jest.fn()
      .mockRejectedValueOnce(Object.assign(new Error('early'), { code: 'GROOMING_NO_SHOW_TOO_EARLY' }))
      .mockResolvedValueOnce({ appointmentId, status: 'NO_SHOW', version: 2, refundRecordedVnd: 150000, messageCode: 'MSG142' })
  };
  render(<MemoryRouter initialEntries={['/staff/grooming?code=GR-3001']}><StaffGroomingResolutionPage api={api} /></MemoryRouter>);
  const button = await screen.findByRole('button', { name: 'Ghi khách không đến' });
  await waitFor(() => expect(button).toBeEnabled());

  fireEvent.click(button);
  expect(await screen.findByRole('alert')).toHaveTextContent('Chỉ có thể ghi nhận khách không đến sau 30 phút kể từ đầu khung giờ.');

  fireEvent.click(button);
  expect(await screen.findByRole('status')).toHaveTextContent('Đã ghi nhận khách không đến.');
  expect(screen.getByRole('status')).toHaveTextContent('150.000 VNĐ');
  expect(await screen.findByRole('heading', { name: 'GR-3001 — Không đến' })).toBeVisible();
});
