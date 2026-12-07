import { AlertTriangle, CheckCircle2, Package, PackageX } from 'lucide-react';
import { formatStockQuantity } from '../../../utils/stock-format.js';

const CARDS = [
  { key: 'ALL', label: 'Sản phẩm', countKey: 'ALL', tone: 'brand', Icon: Package },
  { key: 'IN_STOCK', label: 'Còn hàng', countKey: 'IN_STOCK', tone: 'success', Icon: CheckCircle2 },
  { key: 'LOW_ONLY', label: 'Sắp hết', countKey: 'LOW_ONLY', tone: 'warning', Icon: AlertTriangle },
  { key: 'OUT_OF_STOCK', label: 'Hết hàng', countKey: 'OUT_OF_STOCK', tone: 'danger', Icon: PackageX }
];

export function InventorySummaryCards({ counts, activeTab, onSelectTab, loading = false }) {
  const safeCounts = counts ? {
    ALL: counts.ALL ?? 0,
    IN_STOCK: counts.IN_STOCK ?? Math.max(0, (counts.ALL ?? 0) - (counts.LOW_STOCK ?? 0)),
    LOW_ONLY: counts.LOW_ONLY ?? counts.LOW_STOCK ?? 0,
    OUT_OF_STOCK: counts.OUT_OF_STOCK ?? 0
  } : null;

  return (
    <div className="pwc-inv-kpis" role="group" aria-label="Tổng quan trạng thái tồn kho">
      {CARDS.map(({ key, label, countKey, tone, Icon }) => {
        const pressed = activeTab === key;
        const countValue = safeCounts ? formatStockQuantity(safeCounts[countKey]) : '—';
        return (
          <button
            key={key}
            type="button"
            className={`pwc-inv-kpi pwc-inv-kpi--${tone}${pressed ? ' is-active' : ''}`}
            aria-pressed={pressed}
            onClick={() => onSelectTab(pressed && key !== 'ALL' ? 'ALL' : key)}
          >
            <span className="pwc-inv-kpi__icon" aria-hidden="true">
              <Icon size={18} strokeWidth={2} />
            </span>
            <span className="pwc-inv-kpi__body">
              <strong className="pwc-numeric">{loading && !safeCounts ? '…' : countValue}</strong>
              <span>{label}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
