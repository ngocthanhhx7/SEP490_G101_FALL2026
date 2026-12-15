import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { jest, test, expect } from '@jest/globals';
import { MemoryRouter } from 'react-router-dom';
import { StaffGroomingResolutionPage } from '../../src/pages/staff/StaffGroomingResolutionPage.jsx';
import { StaffGroomingCheckInForm } from '../../src/pages/staff/StaffGroomingCheckInForm.jsx';

const appointmentId = 'aaaaaaaaaaaaaaaaaaaaaaaa', petId = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const sitterId = 'cccccccccccccccccccccccc';
function fixture({ checkedIn = false, pickup = false } = {}) {
  const doc = { id: appointmentId, code: 'GR-1234', status: checkedIn ? 'CHECKED_IN' : 'BOOKED',
    version: 2, startAt: '2026-11-30T03:00:00.000Z',
    hasPickup: pickup, paymentRecorded: true,
    pets: [{ id: petId, name: 'Bông', careNote: 'Sợ tiếng máy sấy', status: checkedIn ? 'CHECKED_IN' : 'BOOKED',
      assignedSitterId: null }] };
  const api = {
    search: jest.fn().mockResolvedValue(doc),
    read: jest.fn().mockResolvedValue({ ...doc, version: 3 }),
    candidates: jest.fn().mockResolvedValue([{ sitterId, name: 'Nhân viên grooming A' }]),
    refunds: jest.fn().mockResolvedValue({ items: [] }),
    assign: jest.fn().mockResolvedValue({ assignedSitterId: sitterId }),
    cancel: jest.fn().mockResolvedValue({ refundRecordedVnd: 180000 }),
    cancelAppointment: jest.fn().mockResolvedValue({ appointmentCancelled: true, refundRecordedVnd: 180000 })
  };
  render(<MemoryRouter initialEntries={['/staff/grooming?code=GR-1234']}>
    <StaffGroomingResolutionPage api={api} />
  </MemoryRouter>);
  return api;
}

test('GBR-45 Staff cancels a checked-in pet only after confirming customer call and entering reason', async () => {
  const api = fixture({ checkedIn: true, pickup: true });
  expect(await screen.findByText('Bông')).toBeVisible();
  expect(screen.getByText('Sợ tiếng máy sấy')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Cửa hàng huỷ lịch' })).toBeNull();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Huỷ không tính phí' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Huỷ không tính phí' }));
  expect(document.body.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);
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
  fireEvent.change(screen.getByLabelText(/Mã lịch tại cửa hàng/), { target: { value: 'GR-5678' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tìm lịch' }));
  expect(await screen.findByRole('heading', { name: /GR-5678/ })).toBeVisible();
  await act(async () => pendingA.resolve({ items: [{ id: 'a', kind: 'PET', amountVnd: 125000, state: 'RECORDED' }] }));
  expect(screen.queryByText('125.000')).toBeNull();
  expect(screen.getByText(/Đang tải khoản hoàn của GR-5678/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Cửa hàng huỷ lịch' })).toBeDisabled();
  await act(async () => pendingB.resolve({ items: [{ id: 'b', kind: 'PET', amountVnd: 220000, state: 'RECORDED' }] }));
  expect(await screen.findByText('220.000')).toBeVisible();
  fireEvent.change(screen.getByLabelText(/Mã lịch tại cửa hàng/), { target: { value: 'GR-1234' } });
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
  expect(screen.getByRole('button', { name: 'Cửa hàng huỷ lịch' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Tải lại khoản hoàn' }));
  expect(await screen.findByText('78.000')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Cửa hàng huỷ lịch' })).toBeEnabled();
  expect(api.cancel).not.toHaveBeenCalled();
});

test('shows cancelled grooming, its refund and the appointment time in Vietnamese', async () => {
  const doc = { id: appointmentId, code: 'GR-1234', status: 'CANCELLED', displayStatus: 'CANCELLED', version: 2,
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

test('UC-59 GBR-40: clicking rows opens detail, enables No-show after 30 minutes, locks early with Ghi được từ hh:mm, hides when picked up or NO_SHOW, and shows MSG142', async () => {
  const readyDoc = {
    id: appointmentId, code: 'GR-2001', status: 'BOOKED', displayStatus: 'NOT_ARRIVED', version: 0,
    startAt: '2026-12-03T02:00:00.000Z', localDate: '2026-12-03', startLocalTime: '09:00',
    customerName: 'Hoàng Anh Tuấn', customerPhone: '0912345128', pricingTotalVnd: 250000,
    hasPickup: true, pickup: { addressText: '25 Láng Hạ, Đống Đa', distanceMeters: 3200, feeVnd: 35000, pickedUpAt: null },
    pickedUpAt: null, checkInAt: null, noShowEligibleAt: '2026-12-03T02:30:00.000Z',
    canShowNoShowAction: true, canMarkNoShow: true, petCount: 1,
    pets: [{ id: petId, name: 'Milo', species: 'DOG', breedName: 'Corgi', weightKg: 12,
      services: [{ name: 'Tắm và vệ sinh' }], answers: { biteOrScratch: 'NO', skinCondition: 'NO' },
      status: 'BOOKED', assignedSitterId: null }]
  };
  const earlyDoc = {
    id: '222222222222222222222222', code: 'GR-2002', status: 'BOOKED', displayStatus: 'NOT_ARRIVED', version: 0,
    startAt: '2026-12-03T07:00:00.000Z', localDate: '2026-12-03', startLocalTime: '14:00',
    customerName: 'Đỗ Quang Huy', pricingTotalVnd: 180000,
    hasPickup: false, pickedUpAt: null, checkInAt: null, noShowEligibleAt: '2026-12-03T07:30:00.000Z',
    canShowNoShowAction: true, canMarkNoShow: false, petCount: 1,
    pets: [{ id: '333333333333333333333333', name: 'Bơ', status: 'BOOKED', assignedSitterId: null }]
  };
  const pickedUpDoc = {
    id: '444444444444444444444444', code: 'GR-2003', status: 'BOOKED', displayStatus: 'NOT_ARRIVED', version: 0,
    startAt: '2026-12-03T02:00:00.000Z', localDate: '2026-12-03', startLocalTime: '09:00',
    customerName: 'Khách Đã Đón',
    hasPickup: true, pickedUpAt: '2026-12-03T01:50:00.000Z', checkInAt: null,
    canShowNoShowAction: false, canMarkNoShow: false, petCount: 1,
    pets: [{ id: '555555555555555555555555', name: 'Mướp', status: 'BOOKED', assignedSitterId: null }]
  };
  const noShowDoc = {
    id: '666666666666666666666666', code: 'GR-2004', status: 'NO_SHOW', displayStatus: 'NO_SHOW', version: 1,
    startAt: '2026-12-03T01:00:00.000Z', localDate: '2026-12-03', startLocalTime: '08:00',
    customerName: 'Khách Vắng', hasPickup: false, noShowAt: '2026-12-03T01:35:00.000Z',
    canShowNoShowAction: false, canMarkNoShow: false, petCount: 1,
    pets: [{ id: '777777777777777777777777', name: 'Lu', status: 'CANCELLED_NO_CHARGE', assignedSitterId: null }]
  };
  const counts = { today: 4, in_progress: 0, ready: 0, unpaid: 0 };
  const updatedReady = { ...readyDoc, status: 'NO_SHOW', displayStatus: 'NO_SHOW', version: 1, canShowNoShowAction: false, canMarkNoShow: false };
  const api = {
    list: jest.fn()
      .mockResolvedValueOnce({ date: '2026-12-03', today: '2026-12-03', tab: 'today', counts, items: [readyDoc, earlyDoc, pickedUpDoc, noShowDoc] })
      .mockResolvedValue({ date: '2026-12-03', today: '2026-12-03', tab: 'today', counts, items: [updatedReady, earlyDoc, pickedUpDoc, noShowDoc] }),
    search: jest.fn().mockResolvedValue(readyDoc),
    read: jest.fn().mockResolvedValue(updatedReady),
    refunds: jest.fn().mockResolvedValue({ items: [] }),
    markNoShow: jest.fn().mockResolvedValue({ appointmentId, status: 'NO_SHOW', version: 1, refundRecordedVnd: 0, messageCode: 'MSG142' })
  };
  render(<MemoryRouter initialEntries={['/staff/grooming']}><StaffGroomingResolutionPage api={api} /></MemoryRouter>);

  const table = await screen.findByRole('table', { name: 'Danh sách lịch tại cửa hàng' });
  expect(within(table).getAllByRole('columnheader').map(th => th.textContent)).toEqual(['Giờ', 'Khách hàng', 'Số thú', 'Trạng thái']);
  expect(within(table).getByText('Không đến')).toBeVisible();

  // First row (readyDoc) is selected by default; detail shows pickup box, customer declaration, and enabled no-show button.
  const detail = screen.getByRole('region', { name: 'Chi tiết lịch tại cửa hàng' });
  expect(within(detail).getByRole('heading', { name: 'Hoàng Anh Tuấn' })).toBeVisible();
  expect(within(detail).getByText('25 Láng Hạ, Đống Đa')).toBeVisible();
  expect(within(detail).getByText(/không cắn hay cào/)).toBeVisible();
  await waitFor(() => expect(within(detail).getByRole('button', { name: 'Ghi khách không đến' })).toBeEnabled());

  // Click early row -> button is disabled and explanation shows "Ghi được từ 14:30".
  fireEvent.click(within(table).getByText('Đỗ Quang Huy').closest('tr'));
  expect(await within(detail).findByRole('heading', { name: 'Đỗ Quang Huy' })).toBeVisible();
  expect(within(detail).getByRole('button', { name: 'Ghi khách không đến' })).toBeDisabled();
  expect(within(detail).getByText(/Ghi được từ 14:30/)).toBeVisible();

  // Click picked-up row and NO_SHOW row -> no-show button hidden.
  fireEvent.click(within(table).getByText('Khách Đã Đón').closest('tr'));
  expect(await within(detail).findByRole('heading', { name: 'Khách Đã Đón' })).toBeVisible();
  expect(within(detail).queryByRole('button', { name: 'Ghi khách không đến' })).toBeNull();

  fireEvent.click(within(table).getByText('Khách Vắng').closest('tr'));
  expect(await within(detail).findByRole('heading', { name: 'Khách Vắng' })).toBeVisible();
  expect(within(detail).queryByRole('button', { name: 'Ghi khách không đến' })).toBeNull();

  // Switch back to readyDoc and mark no-show -> MSG142 toast.
  fireEvent.click(within(table).getByText('Hoàng Anh Tuấn').closest('tr'));
  await waitFor(() => expect(within(detail).getByRole('button', { name: 'Ghi khách không đến' })).toBeEnabled());
  fireEvent.click(within(detail).getByRole('button', { name: 'Ghi khách không đến' }));
  await waitFor(() => expect(api.markNoShow).toHaveBeenCalledWith(appointmentId, { expectedVersion: 0 }));
  expect(await screen.findByRole('status')).toHaveTextContent('Đã ghi nhận khách không đến.');
});

test('UC-59 shows the counter-paid no-show policy and maps GROOMING_NO_SHOW_TOO_EARLY', async () => {
  const doc = {
    id: appointmentId, code: 'GR-3001', status: 'BOOKED', displayStatus: 'NOT_ARRIVED', version: 1,
    startAt: '2026-12-03T02:00:00.000Z', hasPickup: true, pickedUpAt: null,
    paymentRecorded: true, counterPaid: true, canShowNoShowAction: true, canMarkNoShow: true,
    pets: [{ id: petId, name: 'Milo', status: 'BOOKED', assignedSitterId: null }]
  };
  const api = {
    search: jest.fn().mockResolvedValue(doc),
    read: jest.fn().mockResolvedValue({ ...doc, status: 'NO_SHOW', displayStatus: 'NO_SHOW', version: 2, canShowNoShowAction: false, canMarkNoShow: false }),
    refunds: jest.fn().mockResolvedValue({ items: [] }),
    markNoShow: jest.fn()
      .mockRejectedValueOnce(Object.assign(new Error('early'), { code: 'GROOMING_NO_SHOW_TOO_EARLY' }))
      .mockResolvedValueOnce({ appointmentId, status: 'NO_SHOW', version: 2, refundRecordedVnd: 0, refundIds: [], retainedVnd: 150000, messageCode: 'MSG142' })
  };
  render(<MemoryRouter initialEntries={['/staff/grooming?code=GR-3001']}><StaffGroomingResolutionPage api={api} /></MemoryRouter>);
  const button = await screen.findByRole('button', { name: 'Ghi khách không đến' });
  await waitFor(() => expect(button).toBeEnabled());
  expect(screen.getByText('Lịch đã trả trước tại quầy. Khách không đến sẽ không được hoàn tiền.')).toBeVisible();

  fireEvent.click(button);
  expect(await screen.findByRole('alert')).toHaveTextContent('Chỉ có thể ghi nhận khách không đến sau 30 phút kể từ đầu khung giờ.');

  fireEvent.click(button);
  expect(await screen.findByRole('status')).toHaveTextContent('Đã ghi nhận khách không đến.');
  expect(screen.getByRole('status')).toHaveTextContent(/^Đã ghi nhận khách không đến\.$/);
  expect(await screen.findByRole('heading', { name: 'GR-3001 — Không đến' })).toBeVisible();
  expect(screen.getByText(/lịch đã trả tại quầy không được hoàn tiền khi khách không đến/)).toBeVisible();
});

test('R3 22.2.1: renders 4 tabs with counts, date controls, check-in pet cards, and multi-day Chưa trả tab', async () => {
  const checkedInDoc = {
    id: appointmentId, code: 'GR-0231', status: 'CHECKED_IN', displayStatus: 'CHECKED_IN', version: 1,
    startAt: '2026-12-03T06:00:00.000Z', localDate: '2026-12-03', startLocalTime: '13:00',
    bookedAt: '2026-11-28T13:15:00.000Z', customerName: 'Trần Văn Minh', customerPhone: '0912345128',
    pricingTotalVnd: 520000, hasPickup: false, petCount: 2,
    pets: [
      { id: petId, name: 'Milo', species: 'DOG', breedName: 'Corgi', weightKg: 12,
        services: [{ name: 'Tắm' }, { name: 'Cắt tỉa toàn thân' }],
        answers: { biteOrScratch: 'NO', skinCondition: 'NO' }, status: 'CHECKED_IN', assignedSitterId: null },
      { id: '999999999999999999999999', name: 'Bơ', species: 'CAT', breedName: 'Anh lông ngắn', weightKg: 4,
        services: [{ name: 'Tắm' }], answers: { biteOrScratch: 'NO', skinCondition: 'NO' },
        status: 'CHECKED_IN', assignedSitterId: sitterId, assignedSitterName: 'Lê Quang Huy' }
    ]
  };
  const unpaidOlderDoc = {
    id: '888888888888888888888888', code: 'GR-0190', status: 'HANDED_BACK_PAID', displayStatus: 'NOT_PAID', version: 2,
    startAt: '2026-12-01T04:00:00.000Z', localDate: '2026-12-01', startLocalTime: '11:00',
    handedBackAt: '2026-12-01T05:15:00.000Z', customerName: 'Nguyễn Thị Mai', customerPhone: '0987654321',
    pricingTotalVnd: 320000, remainingDueVnd: 220000, hasPickup: false, petCount: 1,
    pets: [{ id: '777777777777777777777777', name: 'Mun', species: 'CAT', weightKg: 4, status: 'READY' }]
  };
  const api = {
    list: jest.fn(async ({ tab, date }) => {
      if (tab === 'unpaid') {
        return { date, today: '2026-12-03', tab: 'unpaid', counts: { today: 6, in_progress: 1, ready: 1, unpaid: 2 }, items: [unpaidOlderDoc] };
      }
      return { date, today: '2026-12-03', tab, counts: { today: 6, in_progress: 1, ready: 1, unpaid: 2 }, items: [checkedInDoc] };
    }),
    refunds: jest.fn().mockResolvedValue({ items: [] }),
    candidates: jest.fn().mockResolvedValue([{ sitterId, name: 'Vũ Thảo My' }])
  };
  render(<MemoryRouter initialEntries={['/staff/grooming']}><StaffGroomingResolutionPage api={api} /></MemoryRouter>);

  expect(await screen.findByRole('heading', { name: 'Lịch tại cửa hàng' })).toBeVisible();
  expect(screen.getByRole('tab', { name: /Hôm nay\s*6/ })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('tab', { name: /Đang làm\s*1/ })).toBeVisible();
  expect(screen.getByRole('tab', { name: /Sẵn sàng trả\s*1/ })).toBeVisible();
  expect(screen.getByRole('tab', { name: /Còn tiền chưa thu\s*2/ })).toBeVisible();

  // Checked-in detail displays 4-metric strip and per-pet check-in cards.
  const detail = screen.getByRole('region', { name: 'Chi tiết lịch tại cửa hàng' });
  expect(await within(detail).findByRole('heading', { name: 'Trần Văn Minh' })).toBeVisible();
  expect(within(detail).getByText('0912 345 128')).toBeVisible();
  expect(within(detail).getByText('520.000 đ')).toBeVisible();
  expect(within(detail).getByRole('heading', { name: 'Check-in từng thú' })).toBeVisible();
  expect(within(detail).getByRole('button', { name: 'Huỷ không tính phí' })).toBeVisible();
  expect(within(detail).getByRole('button', { name: 'Giao nhân viên' })).toBeVisible();
  expect(within(detail).getByText('Lê Quang Huy')).toBeVisible();

  // Change date to a later date -> re-queries api.list with selected date.
  fireEvent.change(screen.getByLabelText('Ngày'), { target: { value: '2026-12-05' } });
  await waitFor(() => expect(api.list).toHaveBeenCalledWith({ tab: 'today', date: '2026-12-05' }));

  // Switch to Còn tiền chưa thu tab -> shows unpaid appointment from another day (01/12/2026) with remaining amount.
  fireEvent.click(screen.getByRole('tab', { name: /Còn tiền chưa thu\s*2/ }));
  await waitFor(() => expect(api.list).toHaveBeenCalledWith({ tab: 'unpaid', date: '2026-12-05' }));
  const table = screen.getByRole('table', { name: 'Danh sách lịch tại cửa hàng' });
  expect(await within(table).findByText('Nguyễn Thị Mai')).toBeVisible();
  expect(within(table).getByText('01/12/2026')).toBeVisible();
  expect(within(table).getByText('Còn 220.000 đ')).toBeVisible();
  expect(within(table).getByText('Chờ thu tiền')).toBeVisible();
  expect(within(detail).getByText(/Đã trả thú — còn tiền chưa thu/)).toBeVisible();
  expect(document.body.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);
});

test('UC-59: Đã đón button respects 2-hour lead, shows MSG174, check-in validates MSG01, uploads photo, applies surcharge Có/Không, submits MSG143, and shows zero R3 rule codes in UI', async () => {
  const photoId = 'a'.repeat(64);
  const bookedDoc = {
    id: appointmentId, code: 'GR-4001', status: 'BOOKED', displayStatus: 'NOT_ARRIVED', version: 0,
    startAt: '2026-12-03T03:00:00.000Z', localDate: '2026-12-03', startLocalTime: '10:00',
    customerName: 'Lê Minh Khôi', customerPhone: '0912345128', pricingTotalVnd: 140000,
    hasPickup: true,
    pickup: { addressText: '25 Láng Hạ, Đống Đa', distanceMeters: 2500, feeVnd: 30000, pickedUpAt: null },
    pickedUpAt: null, pickupEligibleAt: '2026-12-03T01:00:00.000Z',
    canShowPickupAction: true, canMarkPickedUp: true, canCheckIn: true,
    canShowNoShowAction: true, canMarkNoShow: false, petCount: 1,
    pets: [{
      id: petId, name: 'Milo', species: 'DOG', breedName: 'Corgi', weightKg: 12,
      services: [{ name: 'Tắm và vệ sinh thú cưng' }],
      answers: { biteOrScratch: 'NO', skinCondition: 'NO' },
      status: 'BOOKED', assignedSitterId: null,
      groomingNotes: [{ text: 'Nhạy cảm quanh tai trái', kind: 'NOTE', createdAt: '2026-11-28T03:00:00.000Z' }],
      surchargeOptions: [{ code: 'tangled-coat', label: 'Lông rối', amountVnd: 15000 }]
    }]
  };
  const pickedDoc = {
    ...bookedDoc, version: 1, pickedUpAt: '2026-12-03T01:05:00.000Z',
    pickup: { ...bookedDoc.pickup, pickedUpAt: '2026-12-03T01:05:00.000Z' },
    canShowPickupAction: false, canMarkPickedUp: false, canShowNoShowAction: false
  };
  const checkedDoc = {
    ...pickedDoc, status: 'CHECKED_IN', displayStatus: 'CHECKED_IN', version: 2, canCheckIn: false,
    pets: [{
      ...pickedDoc.pets[0], status: 'CHECKED_IN', assignedSitterId: sitterId,
      assignedSitterName: 'Nguyễn Đức Anh', checkInCondition: 'Lông rối ở đuôi',
      surchargeLabel: 'Lông rối', surchargeVnd: 15000, surchargeConsent: true, checkInPhotos: [photoId]
    }]
  };
  const api = {
    search: jest.fn().mockResolvedValue(bookedDoc),
    read: jest.fn().mockResolvedValueOnce(pickedDoc).mockResolvedValue(checkedDoc),
    refunds: jest.fn().mockResolvedValue({ items: [] }),
    candidates: jest.fn().mockResolvedValue([{ sitterId, name: 'Nguyễn Đức Anh', isReserved: true }]),
    markPickedUp: jest.fn().mockResolvedValue({ appointmentId, petNames: ['Milo'], version: 1, messageCode: 'MSG174' }),
    uploadPhoto: jest.fn().mockResolvedValue({ id: photoId, state: 'READY', replayed: false }),
    checkIn: jest.fn().mockResolvedValue({ appointmentId, status: 'CHECKED_IN', version: 2, messageCode: 'MSG143' })
  };

  const { container } = render(
    <MemoryRouter initialEntries={['/staff/grooming?code=GR-4001']}>
      <StaffGroomingResolutionPage api={api} />
    </MemoryRouter>
  );

  // Prior pet profile note is visible and no R3 rule codes appear in UI copy.
  expect(await screen.findByText(/Nhạy cảm quanh tai trái/)).toBeVisible();
  expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);

  // Click Đã đón -> shows MSG174.
  await waitFor(() => expect(screen.getByRole('button', { name: 'Đã đón' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Đã đón' }));
  await waitFor(() => expect(api.markPickedUp).toHaveBeenCalledWith(appointmentId, { expectedVersion: 0 }));
  expect(await screen.findByRole('status')).toHaveTextContent('Milo đã được đón.');

  // Submitting check-in without photo/condition shows MSG01 inline (ST3-20 / ST-GRM-02).
  await waitFor(() => expect(screen.getByRole('button', { name: 'Check-in và giao việc' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Check-in và giao việc' }));
  expect((await screen.findAllByText('Trường này là bắt buộc.')).length).toBeGreaterThanOrEqual(2);
  const conditionField = screen.getByLabelText(/Tình trạng so với khách khai/).closest('label');
  expect(within(conditionField).getByRole('alert')).toHaveTextContent('Trường này là bắt buộc.');
  expect(api.checkIn).not.toHaveBeenCalled();

  // Upload a photo, fill condition, choose surcharge from pricing table and click "Có".
  const file = new globalThis.File(['png'], 'milo.png', { type: 'image/png' });
  const fileInput = container.querySelector('input[type="file"]');
  fireEvent.change(fileInput, { target: { files: [file] } });
  await waitFor(() => expect(api.uploadPhoto).toHaveBeenCalled());

  fireEvent.change(screen.getByLabelText(/Tình trạng so với khách khai/), {
    target: { value: 'Lông rối ở đuôi' }
  });
  fireEvent.click(screen.getByLabelText(/Bé khác khách khai/));
  fireEvent.change(screen.getByLabelText(/Phụ phí cho Milo/), { target: { value: 'tangled-coat' } });
  fireEvent.click(screen.getByRole('button', { name: 'Có' }));

  fireEvent.click(screen.getByRole('button', { name: 'Check-in và giao việc' }));
  await waitFor(() => expect(api.checkIn).toHaveBeenCalledWith(appointmentId, {
    expectedVersion: 1,
    pets: [{
      petId, photoIds: [photoId], condition: 'Lông rối ở đuôi',
      sitterId, surchargeRuleCode: 'tangled-coat', surchargeConsent: true, surchargeConsentMethod: 'COUNTER_IN_PERSON'
    }]
  }));
  expect(await screen.findByRole('status')).toHaveTextContent('Đã check-in và giao các bé cho người chăm sóc.');
  expect(await screen.findByRole('button', { name: 'Đổi người' })).toBeVisible();
  expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);
});

test('PR690 [P2]: Staff detail shows latest 5 pet grooming notes and loads older history via Xem thêm ghi chú with zero R3 codes', async () => {
  const recentFive = Array.from({ length: 5 }, (_, idx) => ({
    text: `Ghi chú lịch sử #${25 - idx}`,
    kind: 'NOTE',
    createdAt: `2026-12-03T0${5 - idx}:00:00.000Z`
  }));
  const doc = {
    id: appointmentId, code: 'GR-4501', status: 'CHECKED_IN', displayStatus: 'CHECKED_IN', version: 1,
    startAt: '2026-12-03T02:00:00.000Z', localDate: '2026-12-03', startLocalTime: '09:00',
    customerName: 'Nguyễn Minh Khoa', pricingTotalVnd: 220000, hasPickup: false, petCount: 1,
    pets: [{
      id: petId, name: 'Milo', species: 'DOG', breedName: 'Corgi', weightKg: 12,
      status: 'CHECKED_IN', assignedSitterId: sitterId, assignedSitterName: 'Nguyễn Đức Anh',
      groomingNotes: recentFive, groomingNotesTotal: 25
    }]
  };
  const api = {
    search: jest.fn().mockResolvedValue(doc),
    refunds: jest.fn().mockResolvedValue({ items: [] }),
    listPetNotes: jest.fn()
      .mockResolvedValueOnce({
        items: Array.from({ length: 20 }, (_, idx) => ({
          text: `Ghi chú lịch sử #${25 - idx}`, kind: 'NOTE', createdAt: `2026-12-02T${String(23 - idx).padStart(2, '0')}:00:00.000Z`
        })),
        page: 1, limit: 20, total: 25, hasMore: true
      })
      .mockResolvedValueOnce({
        items: Array.from({ length: 5 }, (_, idx) => ({
          text: `Ghi chú lịch sử #${5 - idx}`, kind: 'NOTE', createdAt: `2026-12-01T0${5 - idx}:00:00.000Z`
        })),
        page: 2, limit: 20, total: 25, hasMore: false
      })
  };

  const { container } = render(
    <MemoryRouter initialEntries={['/staff/grooming?code=GR-4501']}>
      <StaffGroomingResolutionPage api={api} />
    </MemoryRouter>
  );

  expect(await screen.findByText('Ghi chú lịch sử #25')).toBeVisible();
  expect(screen.queryByText('Ghi chú lịch sử #20')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Xem thêm ghi chú' }));
  await waitFor(() => expect(api.listPetNotes).toHaveBeenCalledWith(appointmentId, petId, { page: 1, limit: 20 }));
  expect(await screen.findByText('Ghi chú lịch sử #6')).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: 'Xem thêm ghi chú' }));
  await waitFor(() => expect(api.listPetNotes).toHaveBeenCalledWith(appointmentId, petId, { page: 2, limit: 20 }));
  expect(await screen.findByText('Ghi chú lịch sử #1')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Xem thêm ghi chú' })).toBeNull();
  expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);
});

test('PR696 [P1]: Staff detail renders late VietQR refund row and clear Vietnamese notice with zero R3 codes', async () => {
  const doc = {
    id: appointmentId, code: 'GR-4601', status: 'HANDED_BACK_PAID', displayStatus: 'HANDED_BACK_PAID', version: 4,
    startAt: '2026-12-03T02:00:00.000Z', localDate: '2026-12-03', startLocalTime: '09:00',
    customerName: 'Trần Minh Quân', pricingTotalVnd: 164000, hasPickup: false, petCount: 1,
    pets: [{ id: petId, name: 'Milo', status: 'READY', assignedSitterId: sitterId }]
  };
  const api = {
    search: jest.fn().mockResolvedValue(doc),
    refunds: jest.fn().mockResolvedValue({
      items: [{
        id: 'grooming-vietqr-refund:demo',
        kind: 'VIETQR_OVERPAYMENT',
        sourceType: 'PAYOS_LATE_PAYMENT',
        amountVnd: 164000,
        state: 'RECORDED',
        providerTransactionReference: 'TX-OLD-4601'
      }]
    })
  };
  const { container } = render(
    <MemoryRouter initialEntries={['/staff/grooming?code=GR-4601']}>
      <StaffGroomingResolutionPage api={api} />
    </MemoryRouter>
  );

  const table = await screen.findByRole('table', { name: 'Các khoản hoàn của lịch grooming này' });
  expect(table).toHaveTextContent('Hoàn tiền VietQR mã cũ');
  expect(await screen.findByText(/Có tiền VietQR về cho mã cũ/)).toHaveTextContent(
    'Có tiền VietQR về cho mã cũ: đã ghi hoàn 164.000 đ (mã giao dịch TX-OLD-4601).'
  );
  expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);
});

test('ST-GRM-17: Staff can read each customer care note on the right pet before check-in', () => {
  const pets = [
    { id: petId, name: 'Milo', status: 'BOOKED', careNote: 'Sợ tiếng máy sấy' },
    { id: 'eeeeeeeeeeeeeeeeeeeeeeee', name: 'Mimi', status: 'BOOKED', careNote: 'Dùng khăn riêng' },
    { id: 'ffffffffffffffffffffffff', name: 'Bông', status: 'BOOKED' }
  ];
  render(<StaffGroomingCheckInForm record={{ id: appointmentId, pets }} api={{}} refundsReady />);

  for (const pet of pets) {
    const card = within(screen.getByText(pet.name).closest('article'));
    if (pet.careNote) {
      expect(card.getByText('Dặn dò của khách')).toBeVisible();
      expect(card.getByText(pet.careNote)).toBeVisible();
      expect(card.queryByDisplayValue(pet.careNote)).toBeNull();
    } else {
      expect(card.queryByText('Dặn dò của khách')).toBeNull();
    }
  }
});

test('check-in uploads only the remaining photos and reports the selection limit', async () => {
  const uploadPhoto = jest.fn(async file => ({ id: file.name }));
  const { container } = render(<StaffGroomingCheckInForm
    record={{ id: appointmentId, pets: [{ id: petId, name: 'Milo', status: 'BOOKED' }] }}
    api={{ uploadPhoto }} refundsReady />);
  const input = container.querySelector('input[type="file"]');
  const photos = Array.from({ length: 11 }, (_, index) => new globalThis.File(['img'], `photo-${index}.png`, { type: 'image/png' }));
  fireEvent.change(input, { target: { files: photos.slice(0, 9) } });
  await screen.findByRole('button', { name: 'Xoá ảnh photo-8.png' });
  fireEvent.change(input, { target: { files: photos.slice(9) } });
  expect(await screen.findByText(/Các ảnh còn lại chưa được tải lên/)).toBeVisible();
  expect(uploadPhoto).toHaveBeenCalledTimes(10);
  expect(screen.getByRole('button', { name: 'Xoá ảnh photo-9.png' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Xoá ảnh photo-10.png' })).not.toBeInTheDocument();
});

test('ST-GRM-12: Cửa hàng huỷ lịch cancels an entire two-pet appointment with MSG163, MSG01 on empty reason, no pet selector or called checkbox, and MSG164', async () => {
  const secondPetId = 'eeeeeeeeeeeeeeeeeeeeeeee';
  const doc = {
    id: appointmentId, code: 'GR-5101', status: 'BOOKED', displayStatus: 'NOT_ARRIVED', version: 1,
    startAt: '2026-12-08T03:00:00.000Z', localDate: '2026-12-08', startLocalTime: '10:00',
    customerName: 'Trần Văn Minh', customerPhone: '0912345128', pricingTotalVnd: 360000,
    hasPickup: false, paymentRecorded: false, canShopCancel: true, petCount: 2,
    pets: [
      { id: petId, name: 'Bông', status: 'BOOKED', assignedSitterId: null },
      { id: secondPetId, name: 'Milo', status: 'BOOKED', assignedSitterId: null }
    ]
  };
  const cancelledDoc = {
    ...doc, status: 'CANCELLED', displayStatus: 'CANCELLED', version: 2, canShopCancel: false,
    pets: doc.pets.map(pet => ({ ...pet, status: 'CANCELLED_NO_CHARGE' }))
  };
  const api = {
    search: jest.fn().mockResolvedValue(doc),
    read: jest.fn().mockResolvedValue(cancelledDoc),
    refunds: jest.fn().mockResolvedValue({ items: [] }),
    cancelAppointment: jest.fn().mockResolvedValue({
      appointmentId, appointmentCancelled: true, cancelledPetIds: [petId, secondPetId], refundRecordedVnd: 0
    })
  };
  const { container } = render(
    <MemoryRouter initialEntries={['/staff/grooming?code=GR-5101']}>
      <StaffGroomingResolutionPage api={api} />
    </MemoryRouter>
  );

  await waitFor(() => expect(screen.getByRole('button', { name: 'Cửa hàng huỷ lịch' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Cửa hàng huỷ lịch' }));
  expect(screen.getByText(
    'Huỷ lịch hẹn của Trần Văn Minh lúc 10:00? Không mất phí và không tính là không đến. Vui lòng gọi khách trước.'
  )).toBeVisible();
  expect(screen.getByText(/Huỷ toàn bộ lịch hẹn \(2 thú: Bông, Milo\)/)).toBeVisible();
  expect(screen.queryByLabelText(/Chọn thú cần hủy/)).toBeNull();
  expect(screen.queryByLabelText(/Tôi xác nhận đã gọi/)).toBeNull();
  expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);

  // Submitting empty reason shows red MSG01 under textarea and does not call API.
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ lịch' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Trường này là bắt buộc.');
  expect(api.cancelAppointment).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText(/Lý do hủy/), { target: { value: 'Thiếu nhân viên grooming trong ca sáng' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ lịch' }));

  await waitFor(() => expect(api.cancelAppointment).toHaveBeenCalledWith(appointmentId, {
    reason: 'Thiếu nhân viên grooming trong ca sáng',
    expectedVersion: 1
  }));
  expect(await screen.findByRole('status')).toHaveTextContent('Lịch hẹn đã được huỷ và đã báo cho khách.');
  expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);
});

test('ST3-42 (ST-GRM-16): Đã đón button is hidden more than 2 hours before start and shown from 2 hours before start', async () => {
  const earlyPickupDoc = {
    id: appointmentId, code: 'GR-5201', status: 'BOOKED', displayStatus: 'NOT_ARRIVED', version: 0,
    startAt: '2026-12-06T08:00:00.000Z', localDate: '2026-12-06', startLocalTime: '15:00',
    customerName: 'Nguyễn Bảo An', pricingTotalVnd: 200000, hasPickup: true,
    pickup: { addressText: '12 Kim Mã, Ba Đình', distanceMeters: 3000, feeVnd: 35000, pickedUpAt: null },
    pickedUpAt: null, pickupEligibleAt: '2026-12-06T06:00:00.000Z',
    canShowPickupAction: true, canMarkPickedUp: false, canCheckIn: false,
    canShowNoShowAction: true, canMarkNoShow: false, petCount: 1,
    pets: [{ id: petId, name: 'Milo', status: 'BOOKED', assignedSitterId: null }]
  };
  const readyPickupDoc = {
    ...earlyPickupDoc, id: '222222222222222222222222', code: 'GR-5202',
    customerName: 'Phạm Gia Huy', startLocalTime: '11:00', canMarkPickedUp: true
  };
  const api = {
    list: jest.fn().mockResolvedValue({
      date: '2026-12-06', today: '2026-12-06', tab: 'today',
      counts: { today: 2, in_progress: 0, ready: 0, unpaid: 0 },
      items: [earlyPickupDoc, readyPickupDoc]
    }),
    refunds: jest.fn().mockResolvedValue({ items: [] }),
    markPickedUp: jest.fn().mockResolvedValue({ appointmentId: readyPickupDoc.id, petNames: ['Milo'], version: 1 })
  };

  render(
    <MemoryRouter initialEntries={['/staff/grooming']}>
      <StaffGroomingResolutionPage api={api} />
    </MemoryRouter>
  );

  const detail = await screen.findByRole('region', { name: 'Chi tiết lịch tại cửa hàng' });
  expect(within(detail).getByRole('heading', { name: 'Nguyễn Bảo An' })).toBeVisible();
  expect(within(detail).queryByRole('button', { name: 'Đã đón' })).toBeNull();
  expect(within(detail).getByText(/13:00.*2 giờ trước giờ hẹn/)).toBeVisible();

  const table = screen.getByRole('table', { name: 'Danh sách lịch tại cửa hàng' });
  fireEvent.click(within(table).getByText('Phạm Gia Huy').closest('tr'));
  expect(await within(detail).findByRole('heading', { name: 'Phạm Gia Huy' })).toBeVisible();
  await waitFor(() => expect(within(detail).getByRole('button', { name: 'Đã đón' })).toBeEnabled());
});

test('IT-N21 (IT-FE22-UC60-05): returning from cancelled payOS redirect opens VietQR tab with MSG32 and allows switching to cash', async () => {
  const readyDoc = {
    id: appointmentId, code: 'GR-5301', status: 'CHECKED_IN', displayStatus: 'READY_FOR_HANDBACK', version: 3,
    startAt: '2026-12-06T02:00:00.000Z', localDate: '2026-12-06', startLocalTime: '09:00',
    customerName: 'Lê Hồng Phúc', pricingTotalVnd: 150000, hasPickup: false, canOpenHandBack: true, petCount: 1,
    pets: [{ id: petId, name: 'Milo', status: 'READY', assignedSitterId: sitterId }]
  };
  const handBackSummary = {
    appointmentId, code: 'GR-5301', status: 'CHECKED_IN', version: 3, createdChannel: 'ONLINE',
    handedBackAt: null, closedAt: null, unpaidReason: null, outstandingAmountVnd: 150000,
    allPetsFinished: true, allPetsHandedBack: false, canTakePayment: true,
    canCompleteHandBack: false, canHandBackUnpaid: false, canMarkDelivered: false,
    payable: {
      valid: true, readyPetCount: 1, serviceSubtotalVnd: 150000, surchargeVnd: 0,
      tierDiscountVnd: 0, pickupFeeVnd: 0, tipVnd: 0, grossTotalVnd: 150000,
      prepaidAppliedVnd: 0, paidVnd: 0, remainingDueVnd: 150000
    },
    tier: { code: null, discountBps: 0, discountBlockedReason: null },
    pickup: null,
    pets: [{
      id: petId, name: 'Milo', status: 'READY', services: ['Tắm'], finalPriceVnd: 150000,
      surchargeLabel: null, surchargeVnd: 0, surchargeConsent: null,
      assignedSitterId: sitterId, assignedSitterName: 'Nguyễn Đức Anh', handedBack: false, handedBackAt: null, stopReason: null
    }],
    canTakeTipOnly: false,
    hasPendingVietQr: false,
    shopPayments: [], tips: [], refunds: [], reconciliationPayments: [],
    activeVietQr: {
      intentId: 'intent-cancel-1', orderCode: '6910209999', state: 'PENDING',
      amountVnd: 150000, billAmountVnd: 150000, tipVnd: 0,
      qrCode: '000201010212', checkoutUrl: 'https://pay.payos.vn/web/demo9999',
      expiresAt: new Date(Date.now() + 10 * 60000).toISOString(), failureCode: null
    }
  };
  const api = {
    search: jest.fn().mockResolvedValue(readyDoc),
    refunds: jest.fn().mockResolvedValue({ items: [] }),
    handBackSummary: jest.fn().mockResolvedValue(handBackSummary)
  };

  render(
    <MemoryRouter initialEntries={['/staff/grooming?code=GR-5301&cancel=true&status=CANCELLED']}>
      <StaffGroomingResolutionPage api={api} />
    </MemoryRouter>
  );

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Thanh toán VietQR không thành công. Vui lòng thử lại hoặc đổi sang tiền mặt.'
  );
  expect(screen.getByRole('tab', { name: 'VietQR' })).toHaveAttribute('aria-selected', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Đổi sang tiền mặt' }));
  expect(screen.getByRole('tab', { name: 'Tiền mặt' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('button', { name: 'Xác nhận thu tiền mặt' })).toBeVisible();
});
