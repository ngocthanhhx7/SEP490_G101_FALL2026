import { bookingMoney } from '../../utils/booking-presentation.js';
import { comboDiscountLabel } from '../../utils/pricing-labels.js';

const rate = bps => Number.isFinite(bps) && bps >= 0
  ? ` (${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(bps / 100)}%)` : '';

// The preview shows the server's price lines and totals, not a second pricing engine.
export function BookingSinglePriceSummary({ quote, pickupFee = 0, visitCount }) {
  const lines = quote.items.flatMap(item => (item.lines ?? []).filter(line =>
    !['BASE', 'COMBO_DISCOUNT', 'ORDER_VALUE_TIER'].includes(line.code) && Number.isSafeInteger(line.amountVnd) && line.amountVnd > 0));
  const detailed = lines.reduce((total, line) => total + line.amountVnd, 0) === quote.surchargeVnd;
  const gross = quote.baseVnd + quote.surchargeVnd;
  const perVisit = Number.isInteger(visitCount) && visitCount > 0
    ? gross % visitCount === 0 ? bookingMoney(gross / visitCount)
      : `${bookingMoney(Math.floor(gross / visitCount))} – ${bookingMoney(Math.ceil(gross / visitCount))}`
    : 'Xem trong chi tiết';
  const tierName = { MEMBER: 'Member', SILVER: 'Silver', GOLD: 'Gold' }[quote.tier?.code];
  const blocked = ['OVERDUE', 'PREPAID_ONLY'].includes(quote.tier?.blockedReason);
  return <>
    <dl className="booking-single-price__lines">
      <div><dt>Giá cơ bản{visitCount > 1 && ` · ${visitCount} buổi`}</dt><dd>{bookingMoney(quote.baseVnd)}</dd></div>
      {detailed && lines.length ? lines.map((line, index) => <div key={index}>
        <dt>{line.label || 'Phụ phí theo bảng giá'}<small>{rate(line.bps).trim()}{visitCount > 1 && ` · ${visitCount} buổi`}</small></dt>
        <dd>+ {bookingMoney(line.amountVnd)}</dd>
      </div>) : <div><dt>Phụ phí thú cưng</dt><dd>+ {bookingMoney(quote.surchargeVnd)}</dd></div>}
      <div className="booking-single-price__subtotal"><dt>{visitCount === 1 ? 'Giá một buổi × 1 buổi' : 'Giá một buổi'}</dt><dd>{perVisit}</dd></div>
      {visitCount > 1 && <div><dt>Tạm tính · {visitCount} buổi</dt><dd>{bookingMoney(gross)}</dd></div>}
      <div className="booking-single-price__discount"><dt>{comboDiscountLabel({ visitCount, comboPerVisitBps: quote.comboPerVisitBps ?? quote.comboBps, comboMaxBps: quote.comboMaxBps })}{rate(quote.comboBps)}</dt><dd>− {bookingMoney(quote.discountVnd)}</dd></div>
      <div className="booking-single-price__discount"><dt>Ưu đãi hạng{tierName && ` ${tierName}`}{!blocked && rate(quote.tier?.discountBps)}{blocked && <small>Ưu đãi tạm ngừng do điều kiện thanh toán.</small>}</dt><dd>− {bookingMoney(quote.tierDiscountVnd ?? 0)}</dd></div>
      {pickupFee > 0 && <div><dt>Phí đón và trả tận nhà</dt><dd>{bookingMoney(pickupFee)}</dd></div>}
      <div className="booking-single-price__total"><dt>Tổng thanh toán</dt><dd>{bookingMoney(quote.totalVnd + pickupFee)}</dd></div>
    </dl>
    <p className="booking-single-price__note">Đã giảm {bookingMoney(quote.discountVnd + (quote.tierDiscountVnd ?? 0))}. Giá được xác nhận khi đặt lịch.</p>
  </>;
}
