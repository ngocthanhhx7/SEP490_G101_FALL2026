import { jest } from '@jest/globals';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { CareInstructionsEditor } from '../../src/components/care/CareInstructionsEditor.jsx';
import { BookingFlow } from '../../src/pages/public/ServiceBookingPage.jsx';
import { UC25BookingDateTime } from '../../src/pages/public/UC25BookingDateTime.jsx';
import { RecurringSchedule } from '../../src/components/calendar/RecurringSchedule.jsx';
import { formatBookingAddress } from '../../src/utils/address-display.js';
import { comboDiscountLabel } from '../../src/utils/pricing-labels.js';

test('BOOK-02 & BOOK-03 address and promo label formatters keep saved area suffix and 1-visit labels', () => {
  expect(formatBookingAddress({
    label: 'Nhà riêng',
    location: '12 phố Huế, Hai Bà Trưng',
    areaName: 'Hà Nội'
  })).toBe('Nhà riêng — 12 phố Huế, Hai Bà Trưng (Hà Nội)');

  expect(formatBookingAddress({
    location: '12 phố Hải Phòng',
    areaName: 'Hà Nội'
  })).toBe('12 phố Hải Phòng (Hà Nội)');

  expect(formatBookingAddress({
    location: '28 Thái Hà, Đống Đa, Hà Nội',
    areaName: 'Đống Đa'
  })).toBe('28 Thái Hà, Đống Đa, Hà Nội (Đống Đa)');

  expect(comboDiscountLabel({ visitCount: 1 })).toBe('Ưu đãi đặt lịch');
  expect(comboDiscountLabel({ visitCount: 3 })).toBe('Giảm nhiều buổi');
  expect(comboDiscountLabel({ visitCount: 3, comboPerVisitBps: 1000, comboMaxBps: 1000 })).toBe('Ưu đãi đặt lịch');
});

test('CAL-01/CAL-02 desktop calendar supports 15-min slots, collapsible mini-month, availability legend, and mobile compact slot picker', () => {
  function DemoCalendar({ compact }) {
    const [val, setVal] = useState('2026-12-13T08:30');
    return (
      <UC25BookingDateTime
        label="Buổi 1 (giờ Việt Nam)"
        value={val}
        onChange={setVal}
        today="2026-12-12"
        minimum="2026-12-12T06:00"
        durationMinutes={15}
        compact={compact}
      />
    );
  }

  // Desktop mode: 15-min slots, collapsible mini-month navigator, explicit availability legend
  const { container, unmount } = render(<DemoCalendar compact={false} />);
  expect(screen.getByText(/Có thể chọn \(chưa xác minh người chăm sóc\)/)).toBeVisible();
  expect(container.querySelectorAll('.pwc-calendar-timeline__column button[data-slot]').length).toBe(7 * 96);
  const toggleMonth = screen.getByRole('button', { name: 'Ẩn lịch tháng' });
  expect(toggleMonth).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(toggleMonth);
  expect(screen.getByRole('button', { name: 'Lịch tháng' })).toHaveAttribute('aria-expanded', 'false');
  unmount();

  // Mobile compact mode: touch-first Day Strip + 15-min slot grid + toggle for week view
  render(<DemoCalendar compact />);
  const dayGroup = screen.getByRole('group', { name: 'Chọn ngày trong tuần' });
  expect(within(dayGroup).getAllByRole('button')).toHaveLength(7);
  const slotBtn = screen.getByRole('button', { name: '09:15' });
  expect(slotBtn).toBeEnabled();
  fireEvent.click(slotBtn);
  const expandWeek = screen.getByRole('button', { name: 'Mở lịch tuần' });
  expect(expandWeek).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(expandWeek);
  expect(screen.getByRole('button', { name: 'Ẩn lịch tuần' })).toHaveAttribute('aria-expanded', 'true');
});

test('RecurringSchedule supports SINGLE, FOLLOWING and ALL scopes when editing existing draft visits', () => {
  const onApply = jest.fn();
  render(
    <RecurringSchedule
      replacing
      initial="2098-11-03T09:00"
      minimum="2098-11-02T00:00"
      maxSpanDays={30}
      onApply={onApply}
      onCancel={jest.fn()}
    />
  );
  const scopeSelect = screen.getByLabelText('Phạm vi áp dụng trên bản nháp');
  fireEvent.change(scopeSelect, { target: { value: 'FOLLOWING' } });
  fireEvent.click(screen.getByRole('button', { name: 'Dùng lịch này' }));
  expect(onApply).toHaveBeenCalledWith(expect.any(Array), 'FOLLOWING');
});

test('BR-09/BR-10: changing selected pet or care text invalidates B1 confirmation; B3 edit link returns to B1 keeping state', async () => {
  const pets = [
    { id: 'milo', name: 'Milo', species: 'DOG', weightKg: 8, version: 2, careProfile: { feeding: { status: 'KNOWN', value: 'Ăn hạt' } } },
    { id: 'miu', name: 'Miu', species: 'DOG', weightKg: 4, version: 3 }
  ];
  const service = {
    id: 'nail', name: 'Cắt móng', code: 'nail-trim', species: ['DOG'],
    price: { unitLabel: 'lượt' }, details: { locations: ['HOME'], durationMinutes: 15 }
  };
  const api = {
    pets: jest.fn(async () => ({ data: pets })),
    addresses: jest.fn(async () => ({ data: [{ id: 'address', label: 'Nhà Hà Nội', served: true, areaLabel: 'Cầu Giấy' }] })),
    checkoutOptions: jest.fn(async () => ({
      data: {
        responsibilityPolicyVersionId: 'policy-v1',
        bookingLimits: { noticeHours: 2, maxSpanDays: 30 },
        paymentWindowMinutes: 15,
        serverNow: '2098-11-01T00:00:00.000Z'
      }
    })),
    quote: jest.fn(async ([selection]) => ({
      quoteId: 'q-' + selection.petIds[0], baseVnd: 55000, surchargeVnd: 5000, discountVnd: 500,
      comboBps: 100, totalVnd: 59500, tierDiscountVnd: 0, tier: { code: 'SILVER', discountBps: 0 },
      items: [{ serviceId: 'nail', visitCount: selection.visitCount, subtotalVnd: 60000 }]
    })),
    availability: jest.fn(async () => ({ sitters: [], complete: true })),
    confirm: jest.fn(async () => ({ id: 'b1', state: 'AWAITING_PAYMENT' }))
  };

  render(
    <MemoryRouter>
      <BookingFlow
        service={service}
        api={api}
        onBooked={jest.fn()}
        requireResponsibilityPolicy
        fixedVisitDuration
        requireCareConfirmation
        mobile
        singlePetLayout
      />
    </MemoryRouter>
  );

  fireEvent.click(await screen.findByRole('button', { name: /^Thú cưng/ }));
  fireEvent.click(screen.getByRole('option', { name: 'Milo · Chó · 8 kg' }));
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });

  const direct = screen.getByText('Nhập ngày giờ trực tiếp').closest('details');
  fireEvent.click(direct.querySelector('summary'));
  fireEvent.change(screen.getByLabelText('Ngày', { exact: true }), { target: { value: '03/11/2098' } });
  fireEvent.change(screen.getByLabelText('Giờ bắt đầu'), { target: { value: '08:30' } });
  fireEvent.click(screen.getByRole('button', { name: 'Thêm buổi' }));

  fireEvent.click(screen.getByRole('button', { name: /Thêm dặn dò riêng|Chỉnh sửa dặn dò/i }));
  const careField = await screen.findByLabelText(/Thói quen khi cắt móng/i);
  fireEvent.change(careField, { target: { value: 'Bé nhạy cảm chân sau' } });

  expect(careField).toHaveAttribute('maxlength', '2000');
  expect(screen.getByText('Ghi nhận tình trạng thú cưng sau chăm sóc')).toBeVisible();
  const b1Confirm = screen.getByRole('checkbox', { name: /xác nhận hướng dẫn chăm sóc cho lịch này/i });
  fireEvent.click(b1Confirm);
  expect(b1Confirm).toBeChecked();

  // Changing care text invalidates confirmation
  fireEvent.change(careField, { target: { value: 'Bé nhạy cảm chân sau, giữ nhẹ' } });
  expect(b1Confirm).not.toBeChecked();

  // Confirm again, advance to B3 and click Chỉnh sửa to return to B1 preserving entered text
  fireEvent.click(b1Confirm);
  fireEvent.click(screen.getByRole('button', { name: 'Xem báo giá' }));
  await screen.findByText('Sắp xếp người chăm sóc');
  await screen.findByRole('button', { name: 'Xem lại đơn' });
  fireEvent.click(screen.getByRole('button', { name: 'Xem lại đơn' }));

  const careSection = await screen.findByText('Bé nhạy cảm chân sau, giữ nhẹ');
  expect(careSection).toBeVisible();
  const editCareBtn = screen.getByRole('button', { name: 'Chỉnh sửa hướng dẫn chăm sóc' });
  fireEvent.click(editCareBtn);

  expect(await screen.findByRole('button', { name: 'Xem báo giá' })).toBeVisible();
  expect(screen.getByDisplayValue('Bé nhạy cảm chân sau, giữ nhẹ')).toBeVisible();
});

test('A full service checklist reserves 15 tasks and pet condition before adding customer notes', () => {
  const lockedTasks = Array.from({ length: 16 }, (_, i) => ({ label: `Quy trình ${i}`, locked: true }));
  const tasks = Array.from({ length: 14 }, (_, i) => ({ label: `Dặn dò ${i}` }));
  const { rerender } = render(<CareInstructionsEditor lockedTasks={lockedTasks} value={{ tasks }} />);
  expect(screen.getByRole('button', { name: 'Thêm việc' })).toBeDisabled();
  rerender(<CareInstructionsEditor lockedTasks={lockedTasks} value={{ tasks: tasks.slice(1) }} />);
  expect(screen.getByRole('button', { name: 'Thêm việc' })).toBeEnabled();
});

test('UC-25/UC-40 prefills saved home access note from selected address and preserves manual edits', async () => {
  const pets = [
    {
      id: 'milo',
      name: 'Milo',
      species: 'DOG',
      weightKg: 12,
      version: 2,
      careProfile: {
        feeding: { status: 'KNOWN', value: 'Hạt khô 80 g lúc 9 giờ' },
        handling: { status: 'KNOWN', value: 'Làm quen chậm, gọi tên trước' },
        medication: { status: 'KNOWN', value: 'Không dùng thuốc' }
      }
    }
  ];
  const addresses = [
    { id: 'addr-1', label: 'Nhà thứ 1', location: '12 Kim Mã', served: true, areaLabel: 'Phường Ba Đình', privateAccessNotes: 'Gọi chuông bên trái' },
    { id: 'addr-2', label: 'Nhà thứ 2', location: '28 Thái Hà', served: true, areaLabel: 'Phường Đống Đa', privateAccessNotes: 'Gửi chìa ở lễ tân' }
  ];
  const service = {
    id: 'home-care',
    name: 'Chăm sóc tại gia',
    code: 'home-care',
    species: ['DOG'],
    price: { unitLabel: 'lượt' },
    details: { locations: ['HOME'], durationMinutes: 60 }
  };
  const api = {
    pets: jest.fn(async () => ({ data: pets })),
    addresses: jest.fn(async () => ({ data: addresses })),
    checkoutOptions: jest.fn(async () => ({
      data: {
        responsibilityPolicyVersionId: 'policy-v1',
        bookingLimits: { noticeHours: 2, maxSpanDays: 30 },
        paymentWindowMinutes: 15,
        serverNow: '2098-11-01T00:00:00.000Z'
      }
    })),
    quote: jest.fn(async () => ({
      quoteId: 'q-1', baseVnd: 120000, surchargeVnd: 12000, discountVnd: 0,
      comboBps: 0, totalVnd: 132000, tierDiscountVnd: 0, tier: { code: 'MEMBER', discountBps: 0 },
      items: [{ serviceId: 'home-care', visitCount: 1, subtotalVnd: 132000 }]
    })),
    availability: jest.fn(async () => ({ sitters: [], complete: true })),
    confirm: jest.fn(async () => ({ id: 'b1', state: 'AWAITING_PAYMENT' }))
  };

  render(
    <MemoryRouter>
      <BookingFlow
        service={service}
        api={api}
        onBooked={jest.fn()}
        requireResponsibilityPolicy
        fixedVisitDuration
        requireCareConfirmation
        singlePetLayout
      />
    </MemoryRouter>
  );

  fireEvent.click(await screen.findByRole('button', { name: /^Thú cưng/ }));
  fireEvent.click(screen.getByRole('option', { name: 'Milo · Chó · 12 kg' }));
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'addr-1' } });

  fireEvent.click(screen.getByRole('button', { name: /Chỉnh sửa dặn dò|Thêm dặn dò riêng/i }));
  const accessField = await screen.findByLabelText(/Ghi chú vào nhà/i);
  expect(accessField).toHaveValue('Gọi chuông bên trái');

  // Switching address before editing updates the prefilled access note.
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'addr-2' } });
  expect(accessField).toHaveValue('Gửi chìa ở lễ tân');

  // Manual edit on addr-2 is preserved when other fields change.
  fireEvent.change(accessField, { target: { value: 'Gọi điện trước 5 phút' } });
  const feedingField = screen.getByLabelText(/Cho ăn \(Milo\)/i);
  fireEvent.change(feedingField, { target: { value: 'Hạt khô 90 g' } });
  expect(accessField).toHaveValue('Gọi điện trước 5 phút');

  // Switching back to addr-1 loads addr-1's saved note.
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'addr-1' } });
  expect(accessField).toHaveValue('Gọi chuông bên trái');
});
