import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
  fireEvent.click(screen.getByRole('button', { name: 'Giao nhân viên' }));
  await screen.findByText('Nhân viên grooming A');
  fireEvent.change(screen.getByLabelText(/Chọn Pet Sitter đủ điều kiện/), { target: { value: sitterId } });
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận phân công' }));
  await waitFor(() => expect(api.assign).toHaveBeenCalledWith(appointmentId, petId, sitterId, 2));
});
