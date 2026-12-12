import { comboDiscountLabel } from '../../utils/pricing-labels.js';

const money = value => new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(value);
const tiers = { MEMBER: 'Member', SILVER: 'Silver', GOLD: 'Gold' };
const percent = bps => `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(bps / 100)}%`;
const validRate = bps => Number.isFinite(bps) && bps >= 0;
const surchargeLines = item => (item.lines ?? []).filter(line =>
  !['BASE', 'COMBO_DISCOUNT', 'ORDER_VALUE_TIER'].includes(line.code) && Number.isSafeInteger(line.amountVnd) && line.amountVnd > 0);

// Price lines of a booking quote. Every amount comes from the quote; a range is
// shown when the visits of one service cannot share its subtotal equally.
export function QuotePriceSummary({ quote, services, className, pickupFeeVnd = 0, showBreakdown = false }) {
  const applied = showBreakdown ? quote.items.flatMap((item, index) => surchargeLines(item).map(line => ({ item, index, line }))) : [];
  const detailedTotal = applied.reduce((sum, { line }) => sum + line.amountVnd, 0);
  const detailComplete = detailedTotal === quote.surchargeVnd;
  const blockedTier = ['OVERDUE', 'PREPAID_ONLY'].includes(quote.tier?.blockedReason) && quote.tierDiscountVnd === 0;
  return <dl className={[className, showBreakdown && 'booking-price-breakdown'].filter(Boolean).join(' ')}>
    {showBreakdown && <>
      <div><dt>Giá cơ bản</dt><dd>{money(quote.baseVnd)}</dd></div>
      {(quote.surchargeVnd > 0 || applied.length > 0) ? <div className="booking-price-breakdown__disclosure">
        <dt className="pwc-visually-hidden">Phụ phí</dt><dd>
          <details className="booking-price-breakdown__details">
            <summary><span className="booking-price-breakdown__summary-label"><span>Tổng phụ phí thú cưng</span>
              <span className="booking-disclosure-action booking-disclosure-action--closed">Xem chi tiết</span>
              <span className="booking-disclosure-action booking-disclosure-action--open">Thu gọn</span>
            </span><strong>{quote.surchargeVnd > 0 ? '+ ' : ''}{money(quote.surchargeVnd)}</strong></summary>
            <div className="booking-price-breakdown__body">
              <dl className="booking-price-breakdown__lines">
                {applied.map(({ item, index, line }, lineIndex) => <div className="booking-price-breakdown__detail" key={`${index}:${line.code}:${line.petId ?? ''}:${lineIndex}`}>
                    <dt>{quote.items.length > 1 && `${services.find(service => service.id === item.serviceId)?.name ?? `Dịch vụ ${index + 1}`} · `}{line.label === 'Hạn chế vận động / pet già' ? 'Hạn chế vận động / thú cưng cao tuổi' : line.label || 'Phụ phí theo bảng giá'}
                      {validRate(line.bps) && <span className="booking-price-breakdown__rate">{percent(line.bps)}</span>}
                    </dt><dd>+ {money(line.amountVnd)}</dd>
                  </div>)}
              </dl>
              {!detailComplete && <p>Báo giá chưa có đủ chi tiết phụ phí.</p>}
            </div>
          </details>
        </dd>
      </div> : <div><dt>Tổng phụ phí thú cưng</dt><dd>{money(quote.surchargeVnd)}</dd></div>}
    </>}
    {quote.items.map((item, index) => <div key={index}>
      <dt>{services.find(service => service.id === item.serviceId)?.name ?? `Dịch vụ ${index + 1}`} · {item.visitCount} buổi · Giá một buổi</dt>
      <dd>{item.subtotalVnd % item.visitCount === 0 ? money(item.subtotalVnd / item.visitCount)
        : `${money(Math.floor(item.subtotalVnd / item.visitCount))} – ${money(Math.ceil(item.subtotalVnd / item.visitCount))}`}</dd>
    </div>)}
    <div><dt>Tạm tính</dt><dd>{money(quote.baseVnd + quote.surchargeVnd)}</dd></div>
    <div><dt>{comboDiscountLabel({ visitCount: quote.items.reduce((sum, item) => sum + (item.visitCount ?? 0), 0), comboPerVisitBps: quote.comboPerVisitBps, comboMaxBps: quote.comboMaxBps })}{showBreakdown && validRate(quote.comboBps) && ` (${percent(quote.comboBps)})`}</dt><dd>− {money(quote.discountVnd)}</dd></div>
    <div><dt>Giảm giá hạng {tiers[quote.tier?.code] ?? ''}{showBreakdown && (blockedTier ? <small>Ưu đãi tạm ngừng do điều kiện thanh toán.</small> : validRate(quote.tier?.discountBps) && ` (${percent(quote.tier.discountBps)})`)}</dt><dd>− {money(quote.tierDiscountVnd ?? 0)}</dd></div>
    {pickupFeeVnd > 0 && <div><dt>Phí đón và trả tận nhà (theo khoảng cách)</dt><dd>{money(pickupFeeVnd)}</dd></div>}
    {showBreakdown && <div><dt>Tổng số tiền được giảm</dt><dd>{money(quote.discountVnd + (quote.tierDiscountVnd ?? 0))}</dd></div>}
    <div className={showBreakdown ? 'booking-price-breakdown__total' : undefined}><dt>Tổng thanh toán</dt><dd><strong>{money(quote.totalVnd)}</strong></dd></div>
  </dl>;
}
