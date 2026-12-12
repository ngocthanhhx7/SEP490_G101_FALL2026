import { CreditCard, ShieldCheck } from 'lucide-react';
import { bookingMoney, bookingStatus } from '../../utils/booking-presentation.js';
import { bookingDisplayCode } from '../../utils/visit-schedule-format.js';
import { formatBookingAddress } from '../../utils/address-display.js';
import { comboDiscountLabel } from '../../utils/pricing-labels.js';
import './booking-payment-summary.css';

const knownMoney = value => Number.isSafeInteger(value) && value >= 0;
const amount = value => knownMoney(value) ? bookingMoney(value) : 'Chưa có dữ liệu';
const discount = value => knownMoney(value) && value > 0 ? '− ' + amount(value) : amount(value);
const unique = values => [...new Set(values.filter(Boolean))].join(' · ') || 'Chưa có thông tin';
const dateFormat = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' });
const timeFormat = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const fmt = (format, value) => Number.isFinite(Date.parse(value)) ? format.format(new Date(value)) : 'Chưa có lịch';
const percent = bps => Number.isSafeInteger(bps) && bps >= 0
  ? ` (${(bps / 100).toLocaleString('vi-VN')}%)` : '';
const tiers = { MEMBER: 'Member', SILVER: 'Silver', GOLD: 'Gold' };
const locations = { HOME: 'Tại nhà', FACILITY: 'Tại cửa hàng', OUTDOOR: 'Ngoài trời' };
function petLabel(pet) {
  return [pet.name, { DOG: 'Chó', CAT: 'Mèo' }[pet.species],
    typeof pet.weightKg === 'number' && pet.weightKg > 0 ? `${pet.weightKg.toLocaleString('vi-VN')} kg` : null].filter(Boolean).join(' · ');
}
function Row({ label, children, className }) {
  return <div className={className}><dt>{label}</dt><dd>{children}</dd></div>;
}

function PaymentVisits({ terms }) {
  if (!terms.length) return <p>Chưa có dữ liệu các buổi chăm sóc.</p>;
  const multipleAddresses = new Set(terms.map(row => row.serviceAddress)).size > 1;
  const list = <ol className="uc49-payment__visits">{terms.map((row, i) => <li key={i}>
    <div><strong>Buổi {i + 1}</strong><span>{amount(row.visitPriceVnd)}</span></div>
    <p>{fmt(dateFormat, row.startAt)} · {fmt(timeFormat, row.startAt)} – {fmt(timeFormat, row.endAt)}
      {row.endAt && fmt(dateFormat, row.startAt) !== fmt(dateFormat, row.endAt) ? ` (${fmt(dateFormat, row.endAt)})` : ''}</p>
    <p>{[row.serviceName, locations[row.location]].filter(Boolean).join(' · ')}</p>
    {multipleAddresses && <p>{row.serviceAddress}</p>}
  </li>)}</ol>;
  return terms.length > 3 ? <details className="uc49-payment__schedule-toggle">
    <summary>Xem tất cả {terms.length} buổi và giá từng buổi</summary>
    {list}
  </details> : list;
}

// All money and visit terms come from the saved booking DTO, never a new quote.
export function BookingPaymentSummary({ booking, paymentAction, paymentDeadline, onRefresh, waiting }) {
  const { terms = [], price = {}, refunds = [] } = booking.details ?? {};
  const pets = terms.flatMap(row => row.petSummaries?.length ? row.petSummaries.map(petLabel) : row.petNames ?? []);
  const paid = booking.paymentState === 'PAID', expired = booking.state === 'PAYMENT_EXPIRED';
  const mismatch = knownMoney(price.totalVnd) && knownMoney(booking.totalVnd) && price.totalVnd !== booking.totalVnd;
  return <div className="uc49-payment">
    <div className="uc49-payment__reference">
      <p>Mã lịch đặt: <strong title={booking.id}>{bookingDisplayCode(booking)}</strong></p>
      <span className="uc49-payment__status" data-state={booking.state}>{bookingStatus(booking.state)[0]}</span>
    </div>
    <div className="uc49-payment__grid">
      <section className="uc49-payment__card uc49-payment__info" aria-labelledby="uc49-booking-heading">
        <h3 id="uc49-booking-heading">Thông tin lịch đặt</h3>
        <dl className="uc49-payment__facts">
          <Row label="Dịch vụ">{unique(terms.map(row => row.serviceName))}</Row>
          <Row label="Thú cưng">{unique(pets)}</Row>
          <Row label="Địa chỉ">{unique(terms.map(row => formatBookingAddress({ location: row.serviceAddress, areaName: row.areaName, locationType: row.location })))}</Row>
          <Row label="Số buổi">{price.visitCount ?? terms.length} buổi{terms.length > 0 && terms.every(row => row.durationMinutes === terms[0].durationMinutes) && terms[0].durationMinutes > 0 ? ` · ${terms[0].durationMinutes} phút mỗi buổi` : ''}</Row>
        </dl>
      </section>
      <section className="uc49-payment__card uc49-payment__bill" aria-labelledby="uc49-bill-heading">
        <h3 id="uc49-bill-heading">Chi tiết thanh toán</h3>
        <dl className="uc49-payment__money">
          <Row label="Giá cơ bản">{amount(price.baseVnd)}</Row>
          <Row label="Phụ phí thú cưng">{knownMoney(price.surchargeVnd) ? '+ ' + amount(price.surchargeVnd) : amount(price.surchargeVnd)}</Row>
          <Row label="Tạm tính trước ưu đãi" className="uc49-payment__subtotal">{amount(price.grossVnd)}</Row>
          <Row label={comboDiscountLabel({ visitCount: price.visitCount ?? terms.length, comboPerVisitBps: price.comboPerVisitBps, comboMaxBps: price.comboMaxBps }) + percent(price.comboBps)} className="uc49-payment__discount">{discount(price.discountVnd)}</Row>
          <Row label={'Ưu đãi hạng' + (tiers[price.tierCode] ? ' ' + tiers[price.tierCode] : '') + percent(price.tierDiscountBps)} className="uc49-payment__discount">{discount(price.tierDiscountVnd)}</Row>
          {price.pickupFeeVnd > 0 && <Row label="Phí đón và trả tận nhà">{amount(price.pickupFeeVnd)}</Row>}
          {price.orderFeeVnd > 0 && <Row label="Phí đã lưu">{amount(price.orderFeeVnd)}</Row>}
          <Row label="Tổng thanh toán" className="uc49-payment__total">{amount(booking.totalVnd)}</Row>
        </dl>
        {paymentDeadline && <p className="uc49-payment__due">Hạn thanh toán: {paymentDeadline}</p>}
        {mismatch ? <p role="alert">Chi tiết giá chưa khớp số tiền của lịch đặt. Vui lòng cập nhật trạng thái đơn.</p>
          : !expired && !paid && <>
            <p className="uc49-payment__method-label">Phương thức thanh toán</p>
            <div className="uc49-payment__method"><CreditCard size={24} aria-hidden="true" />
              <div><strong>payOS / VietQR</strong><span>Chuyển khoản qua ứng dụng ngân hàng</span></div>
            </div>
            {paymentAction}
            {waiting && <p className="uc49-payment__due">Kiểm tra trạng thái trước khi thử thanh toán lại.</p>}
            <p className="uc49-payment__secure"><ShieldCheck size={16} aria-hidden="true" />Thanh toán trên trang payOS</p>
          </>}
        {refunds.length > 0 && <div className="uc49-payment__refunds"><h4>Hoàn tiền đã ghi nhận</h4>
          {refunds.map(row => <p key={row.id}>{amount(row.amountVnd)} · {row.state === 'PAID' ? 'Đã hoàn tiền' : 'Chờ Paw World chuyển khoản hoàn tiền'}</p>)}
        </div>}
        <button type="button" className="uc49-payment__refresh" onClick={onRefresh}>Cập nhật trạng thái đơn</button>
      </section>
      <section className="uc49-payment__card uc49-payment__schedule" aria-labelledby="uc49-schedule-heading">
        <h3 id="uc49-schedule-heading">Lịch chăm sóc đã đặt</h3>
        <PaymentVisits terms={terms} />
      </section>
    </div>
  </div>;
}
