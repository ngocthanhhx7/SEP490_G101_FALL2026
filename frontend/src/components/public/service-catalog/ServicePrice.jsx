import { formatCatalogPriceParts } from '../../../utils/catalog-format.js';

export function ServicePrice({ price, variant = 'desktop', showLabel = variant !== 'compact' }) {
  const parts = formatCatalogPriceParts(price);
  if (!parts) {
    return (
      <div className={`pwc-svc-price pwc-svc-price--${variant} is-unpublished`}>
        {showLabel && <span className="pwc-svc-price__label">Giá tham khảo</span>}
        <strong className="pwc-svc-price__unpublished">Chưa công bố giá</strong>
      </div>
    );
  }
  return (
    <div className={`pwc-svc-price pwc-svc-price--${variant}`}>
      {showLabel && <span className="pwc-svc-price__label">Giá tham khảo</span>}
      <div className="pwc-svc-price__row pwc-numeric">
        <strong className="pwc-svc-price__amount">{parts.amount}</strong>
        <span className="pwc-svc-price__unit">/ {parts.unitLabel}</span>
      </div>
    </div>
  );
}
