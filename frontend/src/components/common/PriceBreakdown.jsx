import './price-breakdown.css';
import { comboDiscountLabel } from '../../utils/pricing-labels.js';

const vndFormatter = new Intl.NumberFormat('vi-VN');

export function formatMoneyVnd(value) {
  const amount = Number.isSafeInteger(value) ? value : 0;
  return `${vndFormatter.format(amount)} đ`;
}

function formatDeltaVnd(value) {
  const amount = Number.isSafeInteger(value) ? value : 0;
  if (amount <= 0) return '0 đ';
  return `−${vndFormatter.format(amount)} đ`;
}

export function PriceBreakdown({
  breakdown = {},
  collectedVnd = null,
  refundedVnd = null,
  remainingDueVnd = null,
  tipVnd = 0,
  totalLabel = 'Tổng giá trị dịch vụ',
  footnote = null,
  compact = false,
  className = ''
}) {
  const baseVnd = breakdown.baseVnd ?? 0;
  const surchargeVnd = breakdown.surchargeVnd ?? 0;
  const grossVnd = breakdown.grossVnd ?? (baseVnd + surchargeVnd);
  const comboDiscountVnd = breakdown.comboDiscountVnd ?? 0;
  const tierDiscountVnd = breakdown.tierDiscountVnd ?? 0;
  const pickupFeeVnd = breakdown.pickupFeeVnd ?? 0;
  const orderFeeVnd = breakdown.orderFeeVnd ?? 0;
  const postCheckInSurchargeVnd = breakdown.postCheckInSurchargeVnd ?? 0;
  const agreedSurcharges = Array.isArray(breakdown.agreedSurcharges) ? breakdown.agreedSurcharges : [];
  const totalVnd = breakdown.totalVnd ?? Math.max(0, grossVnd - comboDiscountVnd - tierDiscountVnd + pickupFeeVnd + orderFeeVnd + postCheckInSurchargeVnd);

  const showSurchargeInBase = surchargeVnd > 0 || postCheckInSurchargeVnd === 0;

  return (
    <div className={`pwc-price-breakdown ${compact ? 'pwc-price-breakdown--compact' : ''} ${className}`.trim()}>
      <dl className="pwc-price-breakdown__list">
        <div className="pwc-price-breakdown__row">
          <dt>Giá dịch vụ cơ bản</dt>
          <dd>{formatMoneyVnd(baseVnd)}</dd>
        </div>

        {showSurchargeInBase && (
          <div className="pwc-price-breakdown__row">
            <dt>Phụ phí theo thú cưng (trong báo giá)</dt>
            <dd>{formatMoneyVnd(surchargeVnd)}</dd>
          </div>
        )}

        {(surchargeVnd > 0 || comboDiscountVnd > 0) && (
          <div className="pwc-price-breakdown__row pwc-price-breakdown__row--subtle">
            <dt>Tạm tính trước ưu đãi</dt>
            <dd>{formatMoneyVnd(grossVnd)}</dd>
          </div>
        )}

        {comboDiscountVnd > 0 && (
          <div className="pwc-price-breakdown__row pwc-price-breakdown__row--discount">
            <dt>{comboDiscountLabel({ visitCount: breakdown.visitCount, comboPerVisitBps: breakdown.comboPerVisitBps, comboMaxBps: breakdown.comboMaxBps, multiLabel: 'Giảm giá nhiều buổi' })}</dt>
            <dd>{formatDeltaVnd(comboDiscountVnd)}</dd>
          </div>
        )}

        <div className={`pwc-price-breakdown__row ${tierDiscountVnd > 0 ? 'pwc-price-breakdown__row--discount' : ''}`}>
          <dt>
            Ưu đãi hạng thành viên
            {breakdown.tierCode ? ` (${breakdown.tierCode})` : ''}
          </dt>
          <dd>{tierDiscountVnd > 0 ? formatDeltaVnd(tierDiscountVnd) : '0 đ'}</dd>
        </div>

        <div className="pwc-price-breakdown__row">
          <dt>Phí đón và trả thú tận nhà</dt>
          <dd>{formatMoneyVnd(pickupFeeVnd)}</dd>
        </div>

        {orderFeeVnd > 0 && (
          <div className="pwc-price-breakdown__row">
            <dt>Phí dịch vụ đơn</dt>
            <dd>{formatMoneyVnd(orderFeeVnd)}</dd>
          </div>
        )}

        {postCheckInSurchargeVnd > 0 && (
          <div className="pwc-price-breakdown__row pwc-price-breakdown__row--surcharge">
            <dt>Phụ phí phát sinh đã xác nhận</dt>
            <dd>+{formatMoneyVnd(postCheckInSurchargeVnd)}</dd>
          </div>
        )}

        {agreedSurcharges.length > 0 && (
          <div className="pwc-price-breakdown__surcharges">
            {agreedSurcharges.map((item, idx) => (
              <div key={`${item.petName ?? 'pet'}-${idx}`} className="pwc-price-breakdown__surcharge-note">
                <span>
                  {item.petName ? `${item.petName}: ` : ''}
                  {item.label}
                  {item.reason ? ` — ${item.reason}` : ''}
                </span>
                <strong>+{formatMoneyVnd(item.amountVnd)}</strong>
              </div>
            ))}
          </div>
        )}

        <div className="pwc-price-breakdown__row pwc-price-breakdown__row--total">
          <dt>{totalLabel}</dt>
          <dd>{formatMoneyVnd(totalVnd)}</dd>
        </div>

        {Number.isSafeInteger(collectedVnd) && (
          <div className="pwc-price-breakdown__row">
            <dt>Đã thu</dt>
            <dd>{formatMoneyVnd(collectedVnd)}</dd>
          </div>
        )}

        {Number.isSafeInteger(refundedVnd) && refundedVnd > 0 && (
          <div className="pwc-price-breakdown__row pwc-price-breakdown__row--discount">
            <dt>Đã ghi nhận hoàn tiền</dt>
            <dd>{formatMoneyVnd(refundedVnd)}</dd>
          </div>
        )}

        {Number.isSafeInteger(remainingDueVnd) && (
          <div className={`pwc-price-breakdown__row ${remainingDueVnd > 0 ? 'pwc-price-breakdown__row--due' : 'pwc-price-breakdown__row--settled'}`}>
            <dt>Còn phải thanh toán</dt>
            <dd>{formatMoneyVnd(remainingDueVnd)}</dd>
          </div>
        )}

        {Number.isSafeInteger(tipVnd) && tipVnd > 0 && (
          <div className="pwc-price-breakdown__row pwc-price-breakdown__row--tip">
            <dt>Tiền tip cho nhân viên chăm sóc (tách riêng công nợ)</dt>
            <dd>{formatMoneyVnd(tipVnd)}</dd>
          </div>
        )}
      </dl>

      {footnote && <p className="pwc-price-breakdown__footnote">{footnote}</p>}
    </div>
  );
}
