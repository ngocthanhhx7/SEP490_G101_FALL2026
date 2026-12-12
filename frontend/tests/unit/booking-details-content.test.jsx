import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { render, screen, within } from '@testing-library/react';
import { BookingDetailsContent } from '../../src/components/common/BookingDetailsContent.jsx';

const cssSource = fs.readFileSync(
  path.resolve(process.cwd(), 'src/components/common/booking-details.css'),
  'utf8'
);
const checkoutCssSource = fs.readFileSync(
  path.resolve(process.cwd(), 'src/pages/public/booking-checkout.css'),
  'utf8'
);

function makeBooking({
  state = 'DISPATCH_PENDING',
  paymentState = 'PAID',
  paymentMode = 'PREPAY',
  customerName,
  terms = [{
    serviceName: 'Dắt chó đi dạo',
    durationMinutes: 30,
    serviceAddress: '28 Thái Hà, Đống Đa, Hà Nội',
    areaName: 'Đống Đa',
    startAt: '2026-12-10T03:00:00.000Z',
    endAt: '2026-12-10T03:30:00.000Z',
    petNames: ['Bơ'],
    requestedSitterName: null,
    careRequirements: []
  }],
  visits = [
    {
      id: '6b047c55e0b45d5aa4513e01',
      startAt: '2026-12-10T03:00:00.000Z',
      endAt: '2026-12-10T03:30:00.000Z',
      state: 'SCHEDULED',
      sitterName: null,
      location: 'OUTDOOR',
      reportReady: false
    }
  ]
} = {}) {
  return {
    id: '6b047c55e0b45d5aa4513c99',
    state,
    paymentMode,
    paymentState,
    ...(customerName ? { customerName } : {}),
    details: {
      consentAt: '2026-12-05T04:00:00.000Z',
      servicePolicies: [],
      terms,
      visits,
      price: {
        visitCount: visits.length,
        visitPricesVnd: [90000],
        discountVnd: 3600,
        tierDiscountVnd: 8820,
        totalVnd: 167580
      },
      refunds: []
    }
  };
}

describe('BookingDetailsContent R3 alignment and UI feedback (UC-27)', () => {
  test('marks step 1 Đã đặt complete with check and step 2 Đã nhận ca current for paid unassigned booking (Lịch 4)', () => {
    render(<BookingDetailsContent booking={makeBooking({
      state: 'DISPATCH_PENDING',
      paymentState: 'PAID',
      visits: [
        { id: 'v1', startAt: '2026-12-10T03:00:00.000Z', endAt: '2026-12-10T03:30:00.000Z', state: 'SCHEDULED', sitterName: null, location: 'OUTDOOR' },
        { id: 'v2', startAt: '2026-12-11T03:00:00.000Z', endAt: '2026-12-11T03:30:00.000Z', state: 'SCHEDULED', sitterName: null, location: 'OUTDOOR' }
      ]
    })} />);

    const list = screen.getByRole('list', { name: 'Tiến độ chăm sóc' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(5);

    expect(items[0]).toHaveClass('is-complete');
    expect(items[0]).not.toHaveClass('is-current');
    expect(items[0]).not.toHaveAttribute('aria-current');
    expect(items[0].querySelector('.care-progress-steps__marker')).toHaveTextContent('✓');

    expect(items[1]).toHaveClass('is-current');
    expect(items[1]).not.toHaveClass('is-complete');
    expect(items[1]).toHaveAttribute('aria-current', 'step');
    expect(items[1].querySelector('.care-progress-steps__marker')).toHaveTextContent('2');

    for (const index of [2, 3, 4]) {
      expect(items[index]).not.toHaveClass('is-complete');
      expect(items[index]).not.toHaveClass('is-current');
      expect(items[index]).not.toHaveAttribute('aria-current');
    }
  });

  test('marks steps 1–2 complete and step 3 Check-in current when visit has pet sitter but has not checked in', () => {
    render(<BookingDetailsContent booking={makeBooking({
      state: 'ASSIGNED',
      paymentState: 'PAID',
      visits: [
        { id: 'v1', startAt: '2026-12-10T03:00:00.000Z', endAt: '2026-12-10T03:30:00.000Z', state: 'ASSIGNED', sitterName: 'Lê Hoàng An', location: 'HOME' }
      ]
    })} />);

    const items = within(screen.getByRole('list', { name: 'Tiến độ chăm sóc' })).getAllByRole('listitem');
    expect(items[0]).toHaveClass('is-complete');
    expect(items[0].querySelector('.care-progress-steps__marker')).toHaveTextContent('✓');
    expect(items[1]).toHaveClass('is-complete');
    expect(items[1].querySelector('.care-progress-steps__marker')).toHaveTextContent('✓');
    expect(items[2]).toHaveClass('is-current');
    expect(items[2]).toHaveAttribute('aria-current', 'step');
    expect(items[2].querySelector('.care-progress-steps__marker')).toHaveTextContent('3');
    expect(items[3]).not.toHaveClass('is-current');
    expect(items[4]).not.toHaveClass('is-complete');
  });

  test('preserves progress bar visibility and steps for unpaid, expired, cancelled, in-progress and closed bookings', () => {
    for (const [state, paymentState] of [
      ['AWAITING_PAYMENT', 'UNPAID'],
      ['PAYMENT_EXPIRED', 'UNPAID'],
      ['CANCELLED', 'PAID']
    ]) {
      const { unmount } = render(<BookingDetailsContent booking={makeBooking({ state, paymentState })} />);
      expect(screen.queryByRole('list', { name: 'Tiến độ chăm sóc' })).toBeNull();
      unmount();
    }

    const { unmount: unmountInProgress } = render(<BookingDetailsContent booking={makeBooking({
      state: 'IN_PROGRESS',
      paymentState: 'PAID',
      visits: [
        { id: 'v1', startAt: '2026-12-04T03:00:00.000Z', endAt: '2026-12-04T03:30:00.000Z', state: 'COMPLETED', sitterName: 'Lê Hoàng An', checkInAt: '2026-12-04T03:01:00.000Z', checkOutAt: '2026-12-04T03:30:00.000Z', reportReady: true },
        { id: 'v2', startAt: '2026-12-05T03:00:00.000Z', endAt: '2026-12-05T03:30:00.000Z', state: 'IN_PROGRESS', sitterName: 'Lê Hoàng An', checkInAt: '2026-12-05T03:01:00.000Z' }
      ]
    })} />);
    const activeItems = within(screen.getByRole('list', { name: 'Tiến độ chăm sóc' })).getAllByRole('listitem');
    expect(activeItems.slice(0, 3).every(item => item.classList.contains('is-complete'))).toBe(true);
    expect(activeItems[3]).toHaveClass('is-current');
    expect(activeItems[3]).toHaveAttribute('aria-current', 'step');
    expect(activeItems[4]).not.toHaveClass('is-complete');
    unmountInProgress();

    render(<BookingDetailsContent booking={makeBooking({
      state: 'CLOSED',
      paymentState: 'PAID',
      visits: [
        { id: 'v1', startAt: '2026-12-02T03:00:00.000Z', endAt: '2026-12-02T03:30:00.000Z', state: 'COMPLETED', sitterName: 'Lê Hoàng An', checkOutAt: '2026-12-02T03:30:00.000Z', reportReady: true },
        { id: 'v2', startAt: '2026-12-03T03:00:00.000Z', endAt: '2026-12-03T03:30:00.000Z', state: 'CANCELLED', sitterName: 'Lê Hoàng An' }
      ]
    })} />);
    const closedItems = within(screen.getByRole('list', { name: 'Tiến độ chăm sóc' })).getAllByRole('listitem');
    expect(closedItems.every(item => item.classList.contains('is-complete'))).toBe(true);
    expect(closedItems.every(item => !item.hasAttribute('aria-current'))).toBe(true);
  });

  test('renders visit location labels (Ngoài trời, Tại nhà, Tại cửa hàng) and omits location label for legacy visits without location', () => {
    render(<BookingDetailsContent booking={makeBooking({
      customerName: 'Nguyễn Minh Anh',
      visits: [
        { id: 'v-out', startAt: '2026-12-10T03:00:00.000Z', endAt: '2026-12-10T03:30:00.000Z', state: 'SCHEDULED', location: 'OUTDOOR' },
        { id: 'v-home', startAt: '2026-12-11T03:00:00.000Z', endAt: '2026-12-11T03:30:00.000Z', state: 'ASSIGNED', sitterName: 'Lê Hoàng An', location: 'HOME' },
        {
          id: 'v-shop',
          startAt: '2026-12-12T03:00:00.000Z',
          endAt: '2026-12-12T03:30:00.000Z',
          state: 'ASSIGNED',
          sitterName: 'Lê Hoàng An',
          location: 'FACILITY',
          pickup: { addressText: '28 Thái Hà', distanceMeters: 3200, feeVnd: 30000, pickedUpAt: null, returnedAt: null }
        },
        { id: 'v-legacy', startAt: '2026-12-13T03:00:00.000Z', endAt: '2026-12-13T03:30:00.000Z', state: 'ASSIGNED', sitterName: 'Lê Hoàng An', location: null }
      ]
    })} />);

    const table = screen.getByRole('table', { name: 'Các buổi chăm sóc' });
    const rows = within(table).getAllByRole('row');
    expect(within(rows[1]).getByText('Ngoài trời')).toBeVisible();
    expect(within(rows[2]).getByText('Tại nhà')).toBeVisible();
    expect(within(rows[3]).getByText('Tại cửa hàng')).toBeVisible();
    expect(within(rows[3]).getByText(/Đón và trả tận nhà · 28 Thái Hà/)).toBeVisible();

    const legacyStatusCell = within(rows[4]).getAllByRole('cell')[3];
    expect(legacyStatusCell.querySelector('.booking-details__visit-location')).toBeNull();
    expect(legacyStatusCell).not.toHaveTextContent(/Tại nhà|Tại cửa hàng|Ngoài trời|—|Không áp dụng/);
  });

  test('sets data-state on header badge and styles ended states with #714650 on #F5E9EC while keeping other states unchanged', () => {
    for (const [state, label] of [
      ['PAYMENT_EXPIRED', 'Hết hạn thanh toán'],
      ['CANCELLED', 'Đã hủy'],
      ['DISPATCH_PENDING', 'Đã xác nhận'],
      ['IN_PROGRESS', 'Đang chăm sóc'],
      ['CLOSED', 'Đã đóng']
    ]) {
      const { container, unmount } = render(<BookingDetailsContent booking={makeBooking({ state })} />);
      const badge = container.querySelector('.booking-details__header .booking-details__status');
      expect(badge).toHaveTextContent(label);
      expect(badge).toHaveAttribute('data-state', state);
      unmount();
    }

    expect(cssSource).toMatch(/#f5e9ec/i);
    expect(cssSource).toMatch(/#714650/i);
    expect(cssSource).toMatch(/\.booking-details__header\s+\.booking-details__status\[data-state="PAYMENT_EXPIRED"\][\s\S]*\.booking-details__header\s+\.booking-details__status\[data-state="CANCELLED"\]/i);
  });

  test('replaces em dashes with meaningful muted placeholders for both Customer and Staff', () => {
    const { container } = render(<BookingDetailsContent booking={makeBooking({
      state: 'DISPATCH_PENDING',
      paymentState: 'PAID',
      customerName: 'Nguyễn Minh Anh',
      visits: [
        { id: 'v-open', startAt: '2026-12-10T03:00:00.000Z', endAt: '2026-12-10T03:30:00.000Z', state: 'SCHEDULED', sitterName: null, location: 'OUTDOOR', reportReady: false },
        { id: 'v-cancel', startAt: '2026-12-11T03:00:00.000Z', endAt: '2026-12-11T03:30:00.000Z', state: 'CANCELLED', sitterName: null, location: 'OUTDOOR', reportReady: false }
      ]
    })} />);

    const prefRow = screen.getByText('Người chăm sóc mong muốn', { selector: 'dt' }).nextElementSibling;
    expect(prefRow).toHaveTextContent('Không chọn trước');
    expect(prefRow.querySelector('.booking-details__placeholder')).not.toBeNull();

    const careRow = screen.getByText('Yêu cầu chăm sóc', { selector: 'dt' }).nextElementSibling;
    expect(careRow).toHaveTextContent('Không có yêu cầu');
    expect(careRow.querySelector('.booking-details__placeholder')).not.toBeNull();

    const rows = within(screen.getByRole('table', { name: 'Các buổi chăm sóc' })).getAllByRole('row');
    const openCells = within(rows[1]).getAllByRole('cell');
    expect(openCells[2]).toHaveTextContent('Chưa phân công');
    expect(openCells[2].querySelector('.booking-details__placeholder')).not.toBeNull();
    expect(openCells[4]).toHaveTextContent('Chưa có báo cáo');
    expect(openCells[4].querySelector('.booking-details__placeholder')).not.toBeNull();

    const cancelledCells = within(rows[2]).getAllByRole('cell');
    expect(cancelledCells[2]).toHaveTextContent('Không áp dụng');
    expect(cancelledCells[2].querySelector('.booking-details__placeholder')).not.toBeNull();
    expect(cancelledCells[4]).toHaveTextContent('Không áp dụng');
    expect(cancelledCells[4].querySelector('.booking-details__placeholder')).not.toBeNull();

    expect(container.textContent).not.toContain('—');
    expect(cssSource).toMatch(/\.booking-details__placeholder\s*\{[^}]*font-weight:\s*400/i);
  });

  test('uses Không áp dụng for sitter and report on PAYMENT_EXPIRED booking even if visit state is SCHEDULED', () => {
    render(<BookingDetailsContent booking={makeBooking({
      state: 'PAYMENT_EXPIRED',
      paymentState: 'UNPAID',
      visits: [
        { id: 'v-exp', startAt: '2026-12-08T03:00:00.000Z', endAt: '2026-12-08T03:30:00.000Z', state: 'CANCELLED', sitterName: null, location: 'OUTDOOR', reportReady: false }
      ]
    })} />);

    const cells = within(within(screen.getByRole('table', { name: 'Các buổi chăm sóc' })).getAllByRole('row')[1]).getAllByRole('cell');
    expect(cells[2]).toHaveTextContent('Không áp dụng');
    expect(cells[4]).toHaveTextContent('Không áp dụng');
  });

  test('styles action links without resting underline, #583188 color, 44px target and visible hover/focus styles', () => {
    expect(cssSource).toMatch(/\.booking-details__action-link\s*\{[^}]*text-decoration:\s*none/i);
    expect(cssSource).toMatch(/\.booking-details__action-link\s*\{[^}]*min-height:\s*var\(--pwc-target,\s*44px\)/i);
    expect(cssSource).toMatch(/\.booking-details__action-link\s*\{[^}]*color:\s*var\(--bd-link,\s*#583188\)/i);
    expect(cssSource).toMatch(/\.booking-details__action-link:hover\s*\{[^}]*text-decoration:\s*underline/i);
    expect(cssSource).toMatch(/\.booking-details__action-link:focus-visible\s*\{[^}]*outline:/i);
    expect(checkoutCssSource).toMatch(/\.pwc-booking-confirmation\s+\.booking-details__action-link\s*\{[^}]*text-decoration:\s*none/i);
    expect(checkoutCssSource).toMatch(/\.pwc-booking-confirmation\s+\.pwc-booking-refresh:focus-visible\s*\{[^}]*outline:/i);
  });

  test('renders payment status in Giá và thanh toán as a semantic token badge for expired, paid and unpaid states', () => {
    const cases = [
      ['PAYMENT_EXPIRED', 'PREPAY', 'UNPAID', 'Hết hạn trả trước', 'EXPIRED'],
      ['DISPATCH_PENDING', 'PREPAY', 'PAID', 'Đã thanh toán trước', 'PAID'],
      ['AWAITING_PAYMENT', 'PREPAY', 'UNPAID', 'Chờ thanh toán trước', 'UNPAID'],
      ['ASSIGNED', 'POSTPAY', 'UNPAID', 'Chưa thanh toán', 'UNPAID'],
      ['CLOSED', 'POSTPAY', 'PAID', 'Đã thanh toán', 'PAID']
    ];

    for (const [state, paymentMode, paymentState, expectedLabel, expectedBadgeState] of cases) {
      const { unmount } = render(<BookingDetailsContent booking={makeBooking({ state, paymentMode, paymentState })} />);
      const paymentCard = screen.getByRole('heading', { name: 'Giá và thanh toán' }).closest('section');
      const paymentValue = within(paymentCard).getByText('Thanh toán', { selector: 'dt' }).nextElementSibling;
      const badge = paymentValue.querySelector('.booking-details__payment-status');
      expect(badge).not.toBeNull();
      expect(badge).toHaveTextContent(expectedLabel);
      expect(badge).toHaveAttribute('data-payment-state', expectedBadgeState);
      unmount();
    }

    expect(cssSource).toMatch(/\.booking-details__payment-status\[data-payment-state="EXPIRED"\][\s\S]*--pwc-status-ended-surface[\s\S]*--pwc-status-ended-ink/i);
    expect(cssSource).toMatch(/\.booking-details__payment-status\[data-payment-state="PAID"\][\s\S]*--pwc-success-surface[\s\S]*--pwc-success/i);
    expect(cssSource).toMatch(/\.booking-details__payment-status\[data-payment-state="UNPAID"\][\s\S]*--pwc-warning-surface[\s\S]*--pwc-warning/i);
  });

  test('places one Google Maps directions link per unique address inside Địa chỉ row in Thông tin lịch đặt', () => {
    const { unmount } = render(<BookingDetailsContent booking={makeBooking({
      terms: [
        { serviceName: 'Dắt chó đi dạo', serviceAddress: '28 Thái Hà, Đống Đa, Hà Nội', areaName: 'Đống Đa', petNames: ['Bơ'], careRequirements: [] },
        { serviceName: 'Dắt chó đi dạo', serviceAddress: '28 Thái Hà, Đống Đa, Hà Nội', areaName: 'Đống Đa', petNames: ['Bơ'], careRequirements: [] }
      ]
    })} />);

    const termsCard = screen.getByRole('heading', { name: 'Thông tin lịch đặt' }).closest('section');
    const addressCell = within(termsCard).getByText('Địa chỉ', { selector: 'dt' }).nextElementSibling;
    expect(addressCell).toHaveTextContent('28 Thái Hà, Đống Đa, Hà Nội (Đống Đa)');
    const links = within(addressCell).getAllByRole('link', { name: 'Chỉ đường bằng Google Maps' });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveClass('pwc-button', 'pwc-button--secondary');
    expect(links[0]).toHaveAttribute('href', 'https://www.google.com/maps/dir/?api=1&destination=28+Th%C3%A1i+H%C3%A0%2C+%C4%90%E1%BB%91ng+%C4%90a%2C+H%C3%A0+N%E1%BB%99i');
    expect(links[0]).toHaveAttribute('target', '_blank');
    expect(links[0]).toHaveAttribute('rel', 'noopener noreferrer');
    unmount();

    const { unmount: unmountMulti } = render(<BookingDetailsContent booking={makeBooking({
      terms: [
        { serviceName: 'Dắt chó đi dạo', serviceAddress: '12 Cầu Giấy, Hà Nội', areaName: 'Cầu Giấy', petNames: ['Bơ'], careRequirements: [] },
        { serviceName: 'Chăm sóc tại gia', serviceAddress: '28 Thái Hà, Đống Đa, Hà Nội', areaName: 'Đống Đa', petNames: ['Bơ'], careRequirements: [] }
      ]
    })} />);
    const multiAddressCell = within(screen.getByRole('heading', { name: 'Thông tin lịch đặt' }).closest('section'))
      .getByText('Địa chỉ', { selector: 'dt' }).nextElementSibling;
    const multiLinks = within(multiAddressCell).getAllByRole('link', { name: 'Chỉ đường bằng Google Maps' });
    expect(multiLinks).toHaveLength(2);
    expect(multiLinks[0].getAttribute('href')).toContain('12+C%E1%BA%A7u+Gi%E1%BA%A5y');
    expect(multiLinks[1].getAttribute('href')).toContain('28+Th%C3%A1i+H%C3%A0');
    unmountMulti();

    render(<BookingDetailsContent booking={makeBooking({
      terms: [{ serviceName: 'Dắt chó đi dạo', serviceAddress: null, petNames: ['Bơ'], careRequirements: [] }]
    })} />);
    const emptyAddressCell = within(screen.getByRole('heading', { name: 'Thông tin lịch đặt' }).closest('section'))
      .getByText('Địa chỉ', { selector: 'dt' }).nextElementSibling;
    expect(emptyAddressCell).toHaveTextContent('—');
    expect(within(emptyAddressCell).queryByRole('link', { name: 'Chỉ đường bằng Google Maps' })).toBeNull();
  });

  test('renders unified display booking code in Mã tra cứu (derived #XXXXXXXX and explicit bookingCode)', () => {
    const derivedBooking = makeBooking();
    const { container, unmount } = render(<BookingDetailsContent booking={derivedBooking} />);
    const derivedCode = container.querySelector('.booking-details__reference code');
    expect(derivedCode).toHaveTextContent('#A4513C99');
    expect(derivedCode).toHaveAttribute('title', derivedBooking.id);
    unmount();

    const explicitBooking = { ...makeBooking(), bookingCode: 'PWC-DET-01' };
    const { container: explicitContainer } = render(<BookingDetailsContent booking={explicitBooking} />);
    const explicitCode = explicitContainer.querySelector('.booking-details__reference code');
    expect(explicitCode).toHaveTextContent('PWC-DET-01');
    expect(explicitCode).toHaveAttribute('title', explicitBooking.id);
  });

  test('BOOK-01/BOOK-02/BOOK-03: unassigned visit avoids Đã nhận ca, strips contradictory Hà Nội area, and single visit uses Ưu đãi đặt lịch', () => {
    const booking = makeBooking({
      state: 'DISPATCH_PENDING',
      paymentState: 'PAID',
      terms: [
        {
          serviceName: 'Cắt móng',
          serviceAddress: 'Quầy Thuốc Dũng Thúy Thôn 7, Phường Buôn Ma Thuột, Tỉnh Đắk Lắk',
          areaName: 'Hà Nội',
          petNames: ['Milo'],
          careRequirements: []
        }
      ],
      visits: [
        { id: 'v1', startAt: '2026-12-13T01:30:00.000Z', endAt: '2026-12-13T01:45:00.000Z', state: 'SCHEDULED', sitterName: null, location: 'HOME' }
      ]
    });
    booking.details.price = {
      visitCount: 1,
      visitPricesVnd: [71500],
      discountVnd: 5500,
      tierDiscountVnd: 1980,
      tierCode: 'SILVER',
      totalVnd: 64020
    };
    const { unmount } = render(<BookingDetailsContent booking={booking} />);
    const list = screen.getByRole('list', { name: 'Tiến độ chăm sóc' });
    expect(within(list).getByText('Tìm người chăm sóc')).toBeVisible();
    expect(within(list).queryByText('Đã nhận ca')).not.toBeInTheDocument();
    expect(screen.getByText(/hệ thống đang sắp xếp người chăm sóc phù hợp/i)).toBeVisible();

    const termsCard = screen.getByRole('heading', { name: 'Thông tin lịch đặt' }).closest('section');
    const addressCell = within(termsCard).getByText('Địa chỉ', { selector: 'dt' }).nextElementSibling;
    expect(addressCell).toHaveTextContent('Quầy Thuốc Dũng Thúy Thôn 7, Phường Buôn Ma Thuột, Tỉnh Đắk Lắk');
    expect(addressCell).not.toHaveTextContent('(Hà Nội)');

    const paymentCard = screen.getByRole('heading', { name: 'Giá và thanh toán' }).closest('section');
    expect(within(paymentCard).getByText('Ưu đãi đặt lịch', { selector: 'dt' })).toBeVisible();
    expect(within(paymentCard).queryByText(/Giảm nhiều buổi|Giảm giá nhiều buổi/)).not.toBeInTheDocument();
    unmount();

    // Cancelled individual visit when selected should never claim completion
    const mixedBooking = makeBooking({
      state: 'DISPATCH_PENDING',
      paymentState: 'PAID',
      visits: [
        { id: 'v-cancel', startAt: '2026-12-13T01:30:00.000Z', endAt: '2026-12-13T01:45:00.000Z', state: 'CANCELLED', sitterName: null, location: 'HOME' }
      ]
    });
    const { container } = render(<BookingDetailsContent booking={mixedBooking} />);
    expect(container.querySelector('.booking-details__cancelled-progress')).toHaveTextContent('đã huỷ');
  });
});
