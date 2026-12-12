import { useState } from 'react';
import { BookingVisitReport } from './BookingVisitReport.jsx';
import { CareProgressSteps } from './CareProgressSteps.jsx';
import { PaymentReceiptModal } from './PaymentReceiptModal.jsx';
import { PriceBreakdown } from './PriceBreakdown.jsx';
import { VISIT_AWAITING_PAYMENT } from '../../constants/booking-messages.js';
import { bookingMoney, bookingStatus } from '../../utils/booking-presentation.js';
import { bookingDisplayCode } from '../../utils/visit-schedule-format.js';
import { googleMapsDirections } from '../../utils/maps.js';
import { formatBookingAddress } from '../../utils/address-display.js';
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
  SCHEDULED: 'Đang tìm người', OFFERED: 'Đang mời', ASSIGNED: 'Người chăm sóc đã nhận ca',
  ARRIVED: 'Đã đến', IN_PROGRESS: 'Đang làm', COMPLETED: 'Đã xong', STAFF_CLOSED: 'Đã đóng', CANCELLED: 'Đã huỷ', SUPERSEDED: 'Đã thay thế'
};
const paymentMethodLabels = {
  CASH: 'Tiền mặt',
  COUNTER_CASH: 'Tiền mặt tại quầy',
  VIETQR: 'VietQR',
  PAYOS: 'payOS / VietQR',
  BANK_TRANSFER: 'Chuyển khoản'
};
const channelLabels = {
  COUNTER: 'Đặt tại quầy',
  ONLINE: 'Khách đặt Online'
};
const visitLocations = { HOME: 'Tại nhà', FACILITY: 'Tại cửa hàng', OUTDOOR: 'Ngoài trời' };
const paymentStatus = { PAID: 'Đã thanh toán', UNPAID: 'Chưa thanh toán' };
const progressStepsAssigned = ['Đã đặt', 'Đã nhận ca', 'Check-in', 'Đang chăm sóc', 'Hoàn tất'];
const progressStepsUnassigned = ['Đã đặt', 'Tìm người chăm sóc', 'Check-in', 'Đang chăm sóc', 'Hoàn tất'];
const completedVisitStates = new Set(['COMPLETED', 'STAFF_CLOSED', 'CLOSED']);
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
  const [pickedVisitId, setPickedVisitId] = useState(null);
  if (booking.paymentState !== 'PAID' || ['AWAITING_PAYMENT', 'PAYMENT_EXPIRED', 'CANCELLED'].includes(booking.state)) return null;
  const currentVisits = visits.filter(visit => visit.state !== 'SUPERSEDED');
  const active = currentVisits.find(visit => !completedVisitStates.has(visit.state) && visit.state !== 'CANCELLED' && !visit.checkOutAt
    && (visit.checkInAt || visit.state === 'IN_PROGRESS'));
  const next = currentVisits.find(visit => !completedVisitStates.has(visit.state) && visit.state !== 'CANCELLED');
  const lastCompleted = [...currentVisits].reverse().find(visit => visit.state !== 'CANCELLED');
  const defaultVisit = active ?? next ?? lastCompleted ?? currentVisits.at(-1);
  const selected = currentVisits.find(visit => visit.id === pickedVisitId) ?? defaultVisit;
  if (!selected) return null;

  const cancelled = selected.state === 'CANCELLED';
  const complete = !cancelled && (completedVisitStates.has(selected.state) || Boolean(selected.checkOutAt));
  const checkedIn = !cancelled && (Boolean(selected.checkInAt) || ['IN_PROGRESS', 'CHECKED_IN'].includes(selected.state));
  const hasSitter = !cancelled && (checkedIn || complete || ['ASSIGNED', 'ARRIVED'].includes(selected.state) || Boolean(selected.sitterName));
  const progressSteps = hasSitter ? progressStepsAssigned : progressStepsUnassigned;
  const completedCount = cancelled ? 0 : complete ? progressSteps.length : checkedIn ? 3 : hasSitter ? 2 : 1;
  const current = cancelled ? -1 : complete ? progressSteps.length : completedCount;
  const waitingAssignmentNotice = !cancelled && !complete && !hasSitter;
  const stepTimestamps = [
    booking.details?.consentAt ? `Đặt: ${time(booking.details.consentAt)} ${date(booking.details.consentAt)}` : null,
    selected.acceptedAt || selected.assignedAt
      ? `Nhận ca: ${time(selected.acceptedAt || selected.assignedAt)} ${date(selected.acceptedAt || selected.assignedAt)}`
      : null,
    selected.checkInAt ? `Check-in: ${time(selected.checkInAt)} ${date(selected.checkInAt)}` : null,
    selected.checkOutAt ? `Hoàn tất: ${time(selected.checkOutAt)} ${date(selected.checkOutAt)}` : null
  ].filter(Boolean);

  return <section className="booking-details__progress" aria-label="Buổi đang theo dõi">
    <div className="booking-details__progress-head">
      <h3>Buổi {currentVisits.indexOf(selected) + 1}/{currentVisits.length} · {date(selected.startAt)}</h3>
      {currentVisits.length > 1 && (
        <div className="booking-details__visit-pills" role="group" aria-label="Chọn buổi để xem tiến độ">
          {currentVisits.map((visit, idx) => (
            <button
              key={visit.id}
              type="button"
              aria-pressed={selected.id === visit.id}
              className={`booking-details__visit-pill ${selected.id === visit.id ? 'booking-details__visit-pill--active' : ''}`}
              onClick={() => setPickedVisitId(visit.id)}>
              Buổi {idx + 1} ({visitDay(visit.startAt)})
            </button>
          ))}
        </div>
      )}
    </div>
    {cancelled ? (
      <div className="booking-details__cancelled-progress" role="status">
        <strong>Buổi chăm sóc đã huỷ</strong>
        <p>Buổi này đã được huỷ và không ghi nhận hoàn thành dịch vụ.</p>
      </div>
    ) : (
      <>
        <CareProgressSteps steps={progressSteps} current={current} completedCount={completedCount} complete={complete} />
        {waitingAssignmentNotice && (
          <p className="booking-details__waiting-notice" role="status">
            Đơn đã được xác nhận thanh toán, hệ thống đang sắp xếp người chăm sóc phù hợp.
          </p>
        )}
      </>
    )}
    {stepTimestamps.length > 0 && (
      <p className="booking-details__step-timestamps">{stepTimestamps.join(' · ')}</p>
    )}
  </section>;
}

export function BookingDetailsContent({ booking, visitActions, initialReportVisitId = null }) {
  const [copiedCode, setCopiedCode] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const { terms, visits, price, consentAt, servicePolicies, refunds = [], payments = [] } = booking.details;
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
    const display = formatBookingAddress({ location: raw, areaName: row.areaName, locationType: row.location });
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
  const assignedSitters = unique(visits.filter(row => row.state !== 'SUPERSEDED').map(row => row.sitterName));
  const careRequirements = unique(terms.flatMap(row => row.careRequirements ?? []));
  const bookingEnded = ['CANCELLED', 'PAYMENT_EXPIRED'].includes(booking.state);
  const displayCode = bookingDisplayCode(booking);
  const rawVisitPricesSum = (price.visitPricesVnd?.length === 1 && price.visitCount > 1)
    ? (Number.isSafeInteger(price.visitPricesVnd[0]) ? price.visitPricesVnd[0] * price.visitCount : 0)
    : (price.visitPricesVnd ?? []).reduce((acc, value) => acc + (Number.isSafeInteger(value) ? value : 0), 0);
  const grossVnd = Number.isSafeInteger(price.grossVnd)
    ? price.grossVnd
    : ((Number.isSafeInteger(price.baseVnd) || Number.isSafeInteger(price.surchargeVnd))
      ? (price.baseVnd ?? 0) + (price.surchargeVnd ?? 0)
      : rawVisitPricesSum);
  const baseVnd = Number.isSafeInteger(price.baseVnd)
    ? price.baseVnd
    : Math.max(0, grossVnd - (Number.isSafeInteger(price.surchargeVnd) ? price.surchargeVnd : 0));
  const surchargeVnd = Number.isSafeInteger(price.surchargeVnd) ? price.surchargeVnd : 0;
  const comboDiscountVnd = Number.isSafeInteger(price.discountVnd) ? price.discountVnd : 0;
  const tierDiscountVnd = Number.isSafeInteger(price.tierDiscountVnd) ? price.tierDiscountVnd : 0;
  const pickupFeeVnd = Number.isSafeInteger(price.pickupFeeVnd) ? price.pickupFeeVnd : 0;
  const orderFeeVnd = Number.isSafeInteger(price.orderFeeVnd) ? price.orderFeeVnd : 0;
  const collectedVnd = payments.length
    ? payments.reduce((sum, item) => sum + (Number.isSafeInteger(item.amountVnd) ? item.amountVnd : 0), 0)
    : (booking.paymentState === 'PAID' && Number.isSafeInteger(price.totalVnd) ? price.totalVnd : null);
  const refundedVnd = refunds.length
    ? refunds.reduce((sum, item) => sum + (Number.isSafeInteger(item.amountVnd) ? item.amountVnd : 0), 0)
    : null;

  async function copyReference() {
    try {
      await globalThis.navigator?.clipboard?.writeText?.(displayCode);
      setCopiedCode(true);
    } catch {
      setCopiedCode(false);
    }
  }

  return <div className="booking-details">
    <header className="booking-details__header">
      <div>
        <h2>{title}</h2>
        <div className="booking-details__reference">
          <span>Mã tra cứu:</span>{' '}
          <code title={booking.id}>{displayCode}</code>
          <button type="button" className="booking-details__copy-btn" onClick={copyReference}>
            {copiedCode ? 'Đã sao chép' : 'Sao chép mã'}
          </button>
        </div>
        {booking.customerName && <p>Khách hàng · <strong>{booking.customerName}</strong></p>}
      </div>
      <span className="booking-details__status" data-state={booking.state}>{bookingStatus(booking.state)[0]}</span>
    </header>
    <BookingCareProgress booking={booking} visits={visits} />
    <div className="booking-details__grid">
      <div className="booking-details__left-col">
        <section className="booking-details__card booking-details__terms">
          <h3>Thông tin lịch đặt</h3>
          <dl>
            {booking.createdChannel && (
              <Row label="Kênh đặt">{channelLabels[booking.createdChannel] ?? booking.createdChannel}</Row>
            )}
            <Row label="Dịch vụ">{summary(terms.map(row => row.serviceName &&
              [row.serviceName, row.durationMinutes && `${row.durationMinutes} phút`].filter(Boolean).join(', ')))}</Row>
            <Row label="Thú cưng">{summary(terms.flatMap(row => row.petNames))}</Row>
            <Row label="Địa chỉ">{addressEntries.length ? (
              <div className="booking-details__addresses">
                {addressEntries.map(entry => (
                  <div key={entry.address} className="booking-details__address-item">
                    <span>{entry.display}</span>
                    {entry.mapsUrl && (
                      <a className="pwc-action-link booking-details__action-link booking-details__maps-button"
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
            <Row label="Người chăm sóc được phân công">{assignedSitters.length ? assignedSitters.join(' · ') : <Placeholder>{bookingEnded ? 'Không áp dụng' : 'Chưa phân công'}</Placeholder>}</Row>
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
        {visitActions?.booking && (
          <section className="booking-details__card booking-details__management">
            {visitActions.booking}
          </section>
        )}
      </div>
      <section className="booking-details__card booking-details__payment">
        <h3>Giá và thanh toán</h3>
        <dl>
          <Row label="Số buổi">{price.visitCount ?? '—'}</Row>
          <Row label="Giá một buổi">{summary(price.visitPricesVnd.map(amount))}</Row>
          <Row label="Tổng"><strong className="booking-details__total">{amount(price.totalVnd)}</strong></Row>
          <Row label="Thanh toán">
            <span className="booking-details__payment-status" data-payment-state={paymentBadgeState}>{payment}</span>
          </Row>
          {postpay && <Row label="Hoá đơn">Chưa có dữ liệu</Row>}
        </dl>
        <PriceBreakdown
          compact
          breakdown={{
            visitCount: price.visitCount,
            comboPerVisitBps: price.comboPerVisitBps,
            comboMaxBps: price.comboMaxBps,
            baseVnd,
            surchargeVnd,
            grossVnd,
            comboDiscountVnd,
            tierDiscountVnd,
            pickupFeeVnd,
            orderFeeVnd,
            totalVnd: price.totalVnd
          }}
          collectedVnd={collectedVnd}
          refundedVnd={refundedVnd}
          footnote="Giá một buổi có thể đã bao gồm phụ phí theo thú cưng được chi tiết ở bảng trên."
        />
        {booking.id && (
          <div className="booking-details__receipt-actions">
            <button
              type="button"
              className="booking-details__receipt-btn"
              onClick={() => setReceiptOpen(true)}>
              Xem &amp; In phiếu thu
            </button>
          </div>
        )}
        {payments.length > 0 && <div className="booking-details__payments">
          <h4>Các lần thu tiền được phân bổ</h4>
          <ul>
            {payments.map((entry, idx) => (
              <li key={entry.id ?? entry.transactionRef ?? idx}>
                <strong>{amount(entry.amountVnd)}</strong> · {paymentMethodLabels[entry.method] ?? entry.method ?? 'Thanh toán'}
                {entry.transactionRef ? ` · ${entry.transactionRef}` : ''}
                {entry.paidAt ? ` · ${time(entry.paidAt)} ${date(entry.paidAt)}` : ''}
              </li>
            ))}
          </ul>
        </div>}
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
      </section>
      <section className="booking-details__card booking-details__visits">
        <div className="booking-details__visits-header">
          <h3>Các buổi chăm sóc ({visits.length})</h3>
          {visitActions?.headerAction}
        </div>
        {visitActions?.beforeList}
        {visits.length > 0 ? <div className="booking-details__table" tabIndex={0} role="region" aria-label="Bảng các buổi chăm sóc">
          <table aria-label="Các buổi chăm sóc">
            <thead><tr>{['Ngày', 'Giờ', 'Người chăm sóc', 'Trạng thái', 'Báo cáo', 'Địa điểm', ...(visitActions?.forVisit && visitActions.showColumn !== false ? [visitActions.columnLabel ?? 'Khiếu nại'] : [])].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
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
              <td>
                <span>{visit.sitterName || <Placeholder>{visitInactive ? 'Không áp dụng' : 'Chưa phân công'}</Placeholder>}</span>
                {(visit.acceptedAt || visit.assignedAt) && (
                  <small className="booking-details__visit-time">
                    Nhận ca: {time(visit.acceptedAt || visit.assignedAt)} {date(visit.acceptedAt || visit.assignedAt)}
                  </small>
                )}
              </td>
              <td><span className="booking-details__status" data-state={visitState}>{visitStatusLabel ?? 'Đang cập nhật'}</span>
                {(visit.checkInAt || visit.checkOutAt) && (
                  <small className="booking-details__visit-time">
                    {visit.checkInAt ? `Check-in ${time(visit.checkInAt)}` : ''}
                    {visit.checkInAt && visit.checkOutAt ? ' · ' : ''}
                    {visit.checkOutAt ? `Xong ${time(visit.checkOutAt)}` : ''}
                  </small>
                )}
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
              <td>{visitLocationLabel ? <span className="booking-details__visit-location">{visitLocationLabel}</span> : null}</td>
              {visitActions?.forVisit && visitActions.showColumn !== false && <td>{visitActions.forVisit(visit)}</td>}
            </tr>;
            })}</tbody>
          </table>
        </div> : <p>Chưa có dữ liệu buổi chăm sóc.</p>}
      </section>
    </div>
    {booking.id && <PaymentReceiptModal
      open={receiptOpen}
      onClose={() => setReceiptOpen(false)}
      sourceType="BOOKING"
      sourceId={booking.id}
      title={`Phiếu xác nhận thanh toán ${displayCode}`}
    />}
  </div>;
}
