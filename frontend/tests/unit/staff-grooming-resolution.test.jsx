import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
