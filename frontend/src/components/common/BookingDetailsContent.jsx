import { BookingVisitReport } from './BookingVisitReport.jsx';
import { CareProgressSteps } from './CareProgressSteps.jsx';
import { VISIT_AWAITING_PAYMENT } from '../../constants/booking-messages.js';
import { bookingMoney, bookingStatus } from '../../utils/booking-presentation.js';
import { bookingDisplayCode } from '../../utils/visit-schedule-format.js';
import { googleMapsDirections } from '../../utils/maps.js';
import './booking-details.css';

const zone = { timeZone: 'Asia/Ho_Chi_Minh' };
const dateFormat = new Intl.DateTimeFormat('vi-VN', { ...zone, day: '2-digit', month: '2-digit', year: 'numeric' });
const visitDateFormat = new Intl.DateTimeFormat('vi-VN', { ...zone, day: '2-digit', month: '2-digit' });
const timeFormat = new Intl.DateTimeFormat('vi-VN', { ...zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const format = (formatter, value) => value && Number.isFinite(Date.parse(value)) ? formatter.format(new Date(value)) : '—';
const date = value => format(dateFormat, value);
const time = value => format(timeFormat, value);

function visitDay(value) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return '—';
  const parts = visitDateFormat.formatToParts(timestamp);
  const day = parts.find(part => part.type === 'day').value;
  const month = parts.find(part => part.type === 'month').value;
  return `${day}/${month}`;
}
const unique = values => [...new Set(values.filter(Boolean))];
const summary = values => unique(values).join(' · ') || '—';
const amount = value => Number.isSafeInteger(value) ? bookingMoney(value) : '—';
const visitStatus = {
  SCHEDULED: 'Đang tìm người', OFFERED: 'Đang mời', ASSIGNED: 'Đã nhận',
  ARRIVED: 'Đã đến', IN_PROGRESS: 'Đang làm', COMPLETED: 'Đã xong', STAFF_CLOSED: 'Đã đóng', CANCELLED: 'Đã huỷ', SUPERSEDED: 'Đã thay thế'
};
const visitLocations = { HOME: 'Tại nhà', FACILITY: 'Tại cửa hàng', OUTDOOR: 'Ngoài trời' };
const paymentStatus = { PAID: 'Đã thanh toán', UNPAID: 'Chưa thanh toán' };
const progressSteps = ['Đã đặt', 'Đã nhận ca', 'Check-in', 'Đang chăm sóc', 'Hoàn tất'];
const finishedVisitStates = new Set(['COMPLETED', 'STAFF_CLOSED', 'CLOSED', 'CANCELLED']);
const refundSourceLabels = {
  BOOKING_CANCELLATION: 'Huỷ lịch đặt',
  PAYOS_LATE_PAYMENT: 'Thanh toán đến sau hạn',
  COMPLAINT: 'Khiếu nại',
  INCIDENT: 'Sự cố'
};
const refundStateLabels = {
  RECORDED: 'Đã ghi nhận (kế toán chi trả ngoài hệ thống)',
  APPROVED: 'Đã duyệt hoàn tiền',
  TRANSFER_PENDING: 'Đang chờ chuyển khoản',
  PAID: 'Đã hoàn tiền'
};

function hasVisitReport(visit) {
  if (typeof visit?.reportReady === 'boolean') return visit.reportReady;
  return visit?.state === 'COMPLETED' && Boolean(visit?.checkOutAt && Number.isFinite(Date.parse(visit.checkOutAt)));
}

function Row({ label, children }) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>;
}

function Placeholder({ children }) {
  return <span className="booking-details__placeholder">{children}</span>;
}

function BookingCareProgress({ booking, visits }) {
  if (booking.paymentState !== 'PAID' || ['AWAITING_PAYMENT', 'PAYMENT_EXPIRED', 'CANCELLED'].includes(booking.state)) return null;
  const currentVisits = visits.filter(visit => visit.state !== 'SUPERSEDED');
  const active = currentVisits.find(visit => !finishedVisitStates.has(visit.state) && !visit.checkOutAt
    && (visit.checkInAt || visit.state === 'IN_PROGRESS'));
  const next = currentVisits.find(visit => !finishedVisitStates.has(visit.state));
  const selected = active ?? next ?? currentVisits.at(-1);
  if (!selected) return null;

  const complete = !next;
  const checkedIn = Boolean(selected.checkInAt) || ['IN_PROGRESS', 'CHECKED_IN'].includes(selected.state);
  const hasSitter = checkedIn || ['ASSIGNED', 'ARRIVED'].includes(selected.state) || Boolean(selected.sitterName);
  const completedCount = complete ? progressSteps.length : checkedIn ? 3 : hasSitter ? 2 : 1;
  const current = complete ? progressSteps.length : completedCount;
  return <section className="booking-details__progress" aria-label="Buổi đang theo dõi">
    <h3>Buổi {currentVisits.indexOf(selected) + 1}/{currentVisits.length} · {date(selected.startAt)}</h3>
    <CareProgressSteps steps={progressSteps} current={current} completedCount={completedCount} complete={complete} />
  </section>;
}

export function BookingDetailsContent({ booking, visitActions, initialReportVisitId = null }) {
  const { terms, visits, price, consentAt, servicePolicies, refunds = [] } = booking.details;
  const savedDiscounts = [price.discountVnd, price.tierDiscountVnd].filter(Number.isSafeInteger);
  const discount = savedDiscounts.length ? savedDiscounts.reduce((total, value) => total + value, 0) : null;
  const prepay = booking.paymentMode === 'PREPAY';
  const postpay = booking.paymentMode === 'POSTPAY';
  const payment = prepay
    ? booking.state === 'PAYMENT_EXPIRED' ? 'Hết hạn trả trước'
      : ({ PAID: 'Đã thanh toán trước', UNPAID: 'Chờ thanh toán trước' })[booking.paymentState] ?? 'Đang cập nhật trạng thái trả trước'
    : paymentStatus[booking.paymentState] ?? 'Đang cập nhật';
  const paymentBadgeState = prepay && booking.state === 'PAYMENT_EXPIRED'
    ? 'EXPIRED'
    : booking.paymentState === 'PAID'
      ? 'PAID'
      : booking.paymentState === 'UNPAID'
        ? 'UNPAID'
        : 'PENDING';
  const addressEntries = [];
  const seenAddresses = new Set();
  for (const row of terms) {
    const raw = typeof row?.serviceAddress === 'string' ? row.serviceAddress.trim() : '';
    if (!raw || seenAddresses.has(raw)) continue;
    seenAddresses.add(raw);
    const display = [raw, row.areaName && `(${row.areaName})`].filter(Boolean).join(' ');
    addressEntries.push({ address: raw, display, mapsUrl: googleMapsDirections(raw) });
  }
  if (addressEntries.length === 0) {
    for (const row of booking.visits ?? []) {
      const raw = typeof row?.serviceAddress === 'string' ? row.serviceAddress.trim() : '';
      if (!raw || seenAddresses.has(raw)) continue;
      seenAddresses.add(raw);
      addressEntries.push({ address: raw, display: raw, mapsUrl: googleMapsDirections(raw) });
    }
  }
  const serviceNames = summary(terms.map(row => row.serviceName));
  const pets = unique(terms.flatMap(row => row.petNames ?? []));
  const title = serviceNames === '—' ? 'Lịch chăm sóc thú cưng' : serviceNames + (pets.length && !pets.every(pet => serviceNames.toLocaleLowerCase('vi').includes(pet.toLocaleLowerCase('vi'))) ? ' cho ' + pets.join(', ') : '');
  const days = unique(terms.map(row => row.startAt).filter(value => value && Number.isFinite(Date.parse(value))).sort().map(date));
  const requestedSitters = unique(terms.map(row => row.requestedSitterName));
  const careRequirements = unique(terms.flatMap(row => row.careRequirements ?? []));
  const bookingEnded = ['CANCELLED', 'PAYMENT_EXPIRED'].includes(booking.state);
  return <div className="booking-details">
    <header className="booking-details__header">
      <div>
        <h2>{title}</h2>
        <details className="booking-details__reference"><summary>Mã tra cứu</summary><code title={booking.id}>{bookingDisplayCode(booking)}</code></details>
        {booking.customerName && <p>Khách hàng · <strong>{booking.customerName}</strong></p>}
      </div>
      <span className="booking-details__status" data-state={booking.state}>{bookingStatus(booking.state)[0]}</span>
    </header>
    <BookingCareProgress booking={booking} visits={visits} />
    <div className="booking-details__grid">
      <section className="booking-details__card booking-details__terms">
        <h3>Thông tin lịch đặt</h3>
        <dl>
          <Row label="Dịch vụ">{summary(terms.map(row => row.serviceName &&
            [row.serviceName, row.durationMinutes && `${row.durationMinutes} phút`].filter(Boolean).join(', ')))}</Row>
          <Row label="Thú cưng">{summary(terms.flatMap(row => row.petNames))}</Row>
          <Row label="Địa chỉ">{addressEntries.length ? (
            <div className="booking-details__addresses">
              {addressEntries.map(entry => (
                <div key={entry.address} className="booking-details__address-item">
                  <span>{entry.display}</span>
                  {entry.mapsUrl && (
                    <a className="booking-details__action-link booking-details__maps-link pwc-action-link"
                      href={entry.mapsUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
                      Chỉ đường bằng Google Maps
                    </a>
                  )}
                </div>
              ))}
            </div>
          ) : '—'}</Row>
          <Row label="Ngày">{days.length > 1 ? `${days[0]} – ${days.at(-1)}` : days[0] ?? '—'}</Row>
          <Row label="Giờ chăm sóc">{summary(terms.map(row => row.startAt && time(row.startAt)))}</Row>
          <Row label="Người chăm sóc mong muốn">{requestedSitters.length ? requestedSitters.join(' · ') : <Placeholder>Không chọn trước</Placeholder>}</Row>
          <Row label="Yêu cầu chăm sóc">{careRequirements.length ? careRequirements.join(' · ') : <Placeholder>Không có yêu cầu</Placeholder>}</Row>
          <Row label="Xác nhận điều kiện">{consentAt
            ? `Xác nhận đặt lịch lúc ${time(consentAt)} ngày ${date(consentAt)}`
            : '—'}</Row>
        </dl>
        <details className="booking-details__saved-policies">
          <summary>Điều kiện áp dụng cho lịch này</summary>
          {servicePolicies?.length ? servicePolicies.map(policy => <section key={policy.item}>
            <h4>{policy.title}</h4>
            <p>Phiên bản {policy.version}{policy.visitCount && <> · {policy.visitCount} buổi trong báo giá đã xác nhận</>}</p>
            <p className="booking-details__policy-body">{policy.body}</p>
          </section>) : <p>Lịch này chưa có bản nội dung điều kiện được lưu để đọc lại.</p>}
        </details>
      </section>
      <section className="booking-details__card booking-details__payment">
        <h3>Giá và thanh toán</h3>
        <dl>
          <Row label="Số buổi">{price.visitCount ?? '—'}</Row>
          <Row label="Giá một buổi">{summary(price.visitPricesVnd.map(amount))}</Row>
          <Row label="Giảm giá">{discount > 0 ? `− ${amount(discount)}` : amount(discount)}</Row>
          <Row label="Tổng"><strong className="booking-details__total">{amount(price.totalVnd)}</strong></Row>
          <Row label="Thanh toán">
            <span className="booking-details__payment-status" data-payment-state={paymentBadgeState}>{payment}</span>
          </Row>
          {postpay && <Row label="Hoá đơn">Chưa có dữ liệu</Row>}
        </dl>
        {visitActions?.paymentAction}
        {postpay && <p className="booking-details__note">Bạn trả tiền sau khi chăm sóc xong. Hoá đơn được gửi khi buổi cuối kết thúc, hạn trả là 48 giờ sau khi hoá đơn được chốt.</p>}
        {refunds.length > 0 && <div className="booking-details__refunds">
          <h4>Hoàn tiền đã ghi nhận</h4>
          <ul>
            {refunds.map(row => <li key={row.id}>
              <strong>{amount(row.amountVnd)}</strong> · {refundSourceLabels[row.sourceType] ?? 'Hoàn tiền'} · {refundStateLabels[row.state] ?? 'Đã ghi nhận'}
              {row.lateFeeVnd > 0 ? ` (phí huỷ muộn: ${amount(row.lateFeeVnd)})` : ''}
              {row.recordedAt ? ` · ${time(row.recordedAt)} ${date(row.recordedAt)}` : ''}
            </li>)}
          </ul>
        </div>}
        {visitActions?.booking}
      </section>
      <section className="booking-details__card booking-details__visits">
        <div className="booking-details__visits-header">
          <h3>Các buổi chăm sóc ({visits.length})</h3>
          {visitActions?.headerAction}
        </div>
        {visitActions?.beforeList}
        {visits.length > 0 ? <div className="booking-details__table" tabIndex={0} role="region" aria-label="Bảng các buổi chăm sóc">
          <table aria-label="Các buổi chăm sóc">
            <thead><tr>{['Ngày', 'Giờ', 'Người chăm sóc', 'Trạng thái', 'Báo cáo', ...(visitActions?.forVisit && visitActions.showColumn !== false ? [visitActions.columnLabel ?? 'Khiếu nại'] : [])].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
            <tbody>{visits.map(visit => {
              const reportReady = hasVisitReport(visit);
              const visitState = visit.state === 'SCHEDULED' && booking.state === 'AWAITING_PAYMENT' ? 'AWAITING_PAYMENT' : visit.state;
              const visitStatusLabel = visitState === 'AWAITING_PAYMENT' ? VISIT_AWAITING_PAYMENT : visitStatus[visitState];
              const visitLocationLabel = visitLocations[visit.location] ?? null;
              const visitInactive = bookingEnded || visit.state === 'CANCELLED';
              return <tr key={visit.id}>
              <td><time dateTime={visit.startAt ?? undefined} title={date(visit.startAt)}>
                {visitDay(visit.startAt)}
              </time></td>
              <td>{time(visit.startAt)} – {time(visit.endAt)}{visit.endAt && date(visit.startAt) !== date(visit.endAt) && ` (${date(visit.endAt)})`}</td>
              <td>{visit.sitterName || <Placeholder>{visitInactive ? 'Không áp dụng' : 'Chưa phân công'}</Placeholder>}</td>
              <td><span className="booking-details__status" data-state={reportReady ? 'REPORT_READY' : visitState}>{reportReady ? 'Có báo cáo' : visitStatusLabel ?? 'Đang cập nhật'}</span>
                {visitLocationLabel && <p className="booking-details__visit-location">{visitLocationLabel}</p>}
                {visit.pickup && <div>
                  <p>Đón và trả tận nhà · {visit.pickup.addressText} · {(visit.pickup.distanceMeters / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} km · {amount(visit.pickup.feeVnd)}</p>
                  {visit.pickup.pickedUpAt && <p>Đã đón</p>}
                  {visit.pickup.returnedAt && <p>Đã trả về nhà</p>}
                </div>}
              </td>
              <td>{reportReady || (initialReportVisitId && visit.id === initialReportVisitId)
                ? <BookingVisitReport visit={visit} buttonLabel="Xem" readEvidence={visitActions?.readEvidence}
                  complaintAction={visitActions?.complaintForVisit?.(visit) ?? null}
                  defaultOpen={Boolean(initialReportVisitId && visit.id === initialReportVisitId)}
                  sitterProfileTo={visitActions?.complaintForVisit && visit.sitterName && booking?.id
                    ? `/account/bookings/${encodeURIComponent(booking.id)}/visits/${encodeURIComponent(visit.id)}`
                    : null}
                  sitterProfileState={visitActions?.complaintForVisit && visit.sitterName && booking?.id
                    ? { openSitterProfile: true }
                    : undefined} />
                : <Placeholder>{visitInactive ? 'Không áp dụng' : 'Chưa có báo cáo'}</Placeholder>}</td>
              {visitActions?.forVisit && visitActions.showColumn !== false && <td>{visitActions.forVisit(visit)}</td>}
            </tr>;
            })}</tbody>
          </table>
        </div> : <p>Chưa có dữ liệu buổi chăm sóc.</p>}
      </section>
    </div>
  </div>;
}
