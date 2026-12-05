import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, RotateCcw, Search, X } from 'lucide-react';
import { useApiResource } from '../../../hooks/useApiResource.js';
import {
  STOCK_FAILURE_TEXT,
  STOCK_HISTORY_FILTER_OPTIONS,
  STOCK_HISTORY_KINDS,
  STOCK_PAGE_SIZE,
  STOCK_SEARCH_MAX_LENGTH
} from '../../../constants/stock-list.js';
import { STOCK_ADJUSTMENT_REASON_LABELS } from '../../../constants/stock-adjustment.js';
import { formatDay, formatOrderDateTime } from '../../../utils/product-format.js';
import { formatStockDelta, formatStockQuantity } from '../../../utils/stock-format.js';
import { formatAdjustmentDelta } from '../../../utils/stock-adjustment-format.js';
import { isLegacyReasonMismatch } from '../../../utils/stock-adjustment-validation.js';
import { InventoryPagination } from './InventoryPagination.jsx';

const SEARCH_DELAY_MS = 250;

function transactionSummaryText(item) {
  if (item.kind === 'GOODS_RECEIPT') {
    const extraLines = item.lineCount > 1 ? ` (+${item.lineCount - 1} SP)` : '';
    return `${item.productName}${extraLines}`;
  }
  return item.productName;
}

function transactionReasonLabel(item) {
  if (item.kind === 'GOODS_RECEIPT') return `${STOCK_HISTORY_KINDS.GOODS_RECEIPT} · ${item.supplierName} (${formatDay(item.receivedOn)})`;
  if (item.kind === 'FAULTY_EXCHANGE') return `${STOCK_HISTORY_KINDS.FAULTY_EXCHANGE} · Đơn ${item.orderCode}`;
  return `Điều chỉnh · ${STOCK_ADJUSTMENT_REASON_LABELS[item.reason] ?? item.reason}`;
}

export function InventoryHistoryTable({ api, refreshVersion = 0, onSelectTransaction }) {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('ALL');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(STOCK_PAGE_SIZE);

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === search) return undefined;
    const timer = setTimeout(() => {
      setSearch(trimmed);
      setPage(1);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searchInput, search]);

  const invalidDateRange = Boolean(from && to && from > to);

  const load = useCallback(
    ({ signal }) => {
      if (invalidDateRange || typeof api.listHistory !== 'function') {
        return Promise.resolve({ data: [], meta: { page: { page: 1, limit, total: 0 } } });
      }
      return api.listHistory({ search, kind, from, to, page, limit }, { signal });
    },
    [api, search, kind, from, to, page, limit, invalidDateRange, refreshVersion]
  );

  const resource = useApiResource(load);
  const items = resource.data ?? [];
  const hasFilters = Boolean(searchInput.trim() || kind !== 'ALL' || from || to);

  function clearFilters() {
    setSearchInput('');
    setSearch('');
    setKind('ALL');
    setFrom('');
    setTo('');
    setPage(1);
  }

  return (
    <section className="pwc-inv-history" aria-label="Lịch sử giao dịch tồn kho">
      <div className="pwc-inv-toolbar pwc-inv-toolbar--history">
        <div className="pwc-inv-search">
          <Search size={16} className="pwc-inv-search__icon" aria-hidden="true" />
          <label className="pwc-visually-hidden" htmlFor="inv-history-search">Tìm mã phiếu, mã SP, tên SP hoặc người thực hiện</label>
          <input
            id="inv-history-search"
            type="search"
            className="pwc-inv-input"
            placeholder="Tìm mã phiếu, SKU, tên SP, người thực hiện..."
            maxLength={STOCK_SEARCH_MAX_LENGTH}
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
          {searchInput && (
            <button
              type="button"
              className="pwc-inv-search__clear"
              aria-label="Xóa tìm kiếm lịch sử"
              onClick={() => {
                setSearchInput('');
                setSearch('');
                setPage(1);
              }}
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="pwc-inv-filter-group">
          <label className="pwc-inv-filter-control">
            <span>Loại giao dịch</span>
            <select
              className="pwc-inv-select"
              aria-label="Loại giao dịch"
              value={kind}
              onChange={(event) => {
                setKind(event.target.value);
                setPage(1);
              }}
            >
              {STOCK_HISTORY_FILTER_OPTIONS.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>

          <label className="pwc-inv-filter-control">
            <span>Từ ngày</span>
            <input
              type="date"
              className="pwc-inv-input"
              aria-label="Từ ngày"
              value={from}
              onChange={(event) => {
                setFrom(event.target.value);
                setPage(1);
              }}
            />
          </label>

          <label className="pwc-inv-filter-control">
            <span>Đến ngày</span>
            <input
              type="date"
              className="pwc-inv-input"
              aria-label="Đến ngày"
              value={to}
              onChange={(event) => {
                setTo(event.target.value);
                setPage(1);
              }}
            />
          </label>

          {hasFilters && (
            <button type="button" className="pwc-inv-btn pwc-inv-btn--secondary" onClick={clearFilters}>
              <RotateCcw size={15} aria-hidden="true" />
              Xóa bộ lọc
            </button>
          )}
        </div>
      </div>

      {invalidDateRange && (
        <div className="pwc-inv-inline-notice pwc-inv-inline-notice--warning" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>Ngày bắt đầu không được lớn hơn ngày kết thúc.</span>
        </div>
      )}

      {resource.status === 'loading' && (
        <div className="pwc-inv-panel pwc-inv-skeleton" role="status" aria-label="Đang tải lịch sử giao dịch">
          <span className="pwc-visually-hidden">Đang tải lịch sử giao dịch…</span>
          {Array.from({ length: 5 }, (_, idx) => (
            <div key={idx} className="pwc-inv-skeleton__row" />
          ))}
        </div>
      )}

      {['error', 'forbidden'].includes(resource.status) && (
        <div className="pwc-inv-state pwc-inv-state--error" role="alert">
          <p>{STOCK_FAILURE_TEXT}</p>
          <button type="button" className="pwc-inv-btn pwc-inv-btn--secondary" onClick={resource.retry}>Thử lại</button>
        </div>
      )}

      {resource.status === 'empty' && !invalidDateRange && (
        <div className="pwc-inv-state" role="status">
          <p>{hasFilters ? 'Không có giao dịch nào khớp với bộ lọc hiện tại.' : 'Chưa có giao dịch nhập hoặc điều chỉnh tồn kho.'}</p>
          {hasFilters && (
            <button type="button" className="pwc-inv-btn pwc-inv-btn--secondary" onClick={clearFilters}>
              Xóa bộ lọc
            </button>
          )}
        </div>
      )}

      {resource.status === 'success' && (
        <>
          <div className="pwc-inv-panel pwc-inv-table-wrap">
            <table className="pwc-inv-table pwc-inv-table--history">
              <thead>
                <tr>
                  <th scope="col">Mã phiếu</th>
                  <th scope="col">Sản phẩm</th>
                  <th scope="col">Loại &amp; lý do</th>
                  <th scope="col" className="is-num">Trước → Sau</th>
                  <th scope="col" className="is-num">Biến động</th>
                  <th scope="col">Người thực hiện</th>
                  <th scope="col"><span className="pwc-visually-hidden">Thao tác</span></th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const mismatch = item.kind === 'STOCK_ADJUSTMENT'
                    && isLegacyReasonMismatch(item.adjustmentType, item.reason);
                  const deltaText = item.kind === 'GOODS_RECEIPT'
                    ? formatStockDelta(item.quantityChange)
                    : formatAdjustmentDelta(item.quantityChange);
                  const hasSnapshot = item.kind === 'STOCK_ADJUSTMENT'
                    && Number.isSafeInteger(item.stockOnHandBefore)
                    && Number.isSafeInteger(item.stockOnHandAfter);
                  return (
                    <tr key={`${item.kind}:${item.id}`}>
                      <td>
                        <strong>{item.referenceCode}</strong>
                        <small>{formatOrderDateTime(item.occurredAt)}</small>
                      </td>
                      <td>
                        <strong>{transactionSummaryText(item)}</strong>
                        <small>{item.productCode}</small>
                      </td>
                      <td>
                        <span>{transactionReasonLabel(item)}</span>
                        {mismatch && (
                          <span className="pwc-inv-tag pwc-inv-tag--danger">Cần đối soát</span>
                        )}
                      </td>
                      <td className="is-num pwc-numeric">
                        {hasSnapshot
                          ? `${formatStockQuantity(item.stockOnHandBefore)} → ${formatStockQuantity(item.stockOnHandAfter)}`
                          : '—'}
                      </td>
                      <td className="is-num pwc-numeric">
                        <strong className={`pwc-inv-delta${item.quantityChange < 0 ? ' is-negative' : ''}${mismatch ? ' is-mismatch' : ''}`}>
                          {deltaText}
                        </strong>
                      </td>
                      <td>{item.recorderName}</td>
                      <td className="is-actions">
                        <button
                          type="button"
                          className="pwc-inv-btn pwc-inv-btn--secondary pwc-inv-btn--xs"
                          onClick={(event) => onSelectTransaction?.(item, event.currentTarget)}
                        >
                          Chi tiết
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            <ul className="pwc-inv-mobile-list" aria-label="Danh sách lịch sử giao dịch">
              {items.map((item) => {
                const mismatch = item.kind === 'STOCK_ADJUSTMENT'
                  && isLegacyReasonMismatch(item.adjustmentType, item.reason);
                const deltaText = item.kind === 'GOODS_RECEIPT'
                  ? formatStockDelta(item.quantityChange)
                  : formatAdjustmentDelta(item.quantityChange);
                return (
                  <li key={`m-${item.kind}:${item.id}`} className="pwc-inv-mobile-card">
                    <div className="pwc-inv-mobile-card__head">
                      <div>
                        <strong>{item.referenceCode}</strong>
                        <small>{formatOrderDateTime(item.occurredAt)}</small>
                      </div>
                      <strong className={`pwc-inv-delta pwc-numeric${item.quantityChange < 0 ? ' is-negative' : ''}`}>
                        {deltaText}
                      </strong>
                    </div>
                    <p className="pwc-inv-mobile-card__title">{item.productCode} · {transactionSummaryText(item)}</p>
                    <p className="pwc-inv-mobile-card__meta">
                      {transactionReasonLabel(item)} · {item.recorderName}
                      {mismatch && <span className="pwc-inv-tag pwc-inv-tag--danger">Cần đối soát</span>}
                    </p>
                    <div className="pwc-inv-mobile-card__actions">
                      <button
                        type="button"
                        className="pwc-inv-btn pwc-inv-btn--secondary pwc-inv-btn--sm"
                        onClick={(event) => onSelectTransaction?.(item, event.currentTarget)}
                      >
                        Chi tiết
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          {resource.meta?.page && (
            <InventoryPagination
              {...resource.meta.page}
              itemLabel="giao dịch"
              onPageChange={setPage}
              onLimitChange={(nextLimit) => {
                setLimit(nextLimit);
                setPage(1);
              }}
            />
          )}
        </>
      )}
    </section>
  );
}
