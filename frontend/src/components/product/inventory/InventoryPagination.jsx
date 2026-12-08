import { ArrowLeft, ArrowRight } from 'lucide-react';
import { STOCK_PAGE_SIZE_OPTIONS } from '../../../constants/stock-list.js';
import { paginationPages } from '../../../utils/pagination.js';

export function InventoryPagination({
  page,
  limit,
  total,
  itemLabel = 'sản phẩm',
  onPageChange,
  onLimitChange,
  disabled = false
}) {
  if (!Number.isSafeInteger(total) || total < 1 || !Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1) {
    return null;
  }
  const pages = Math.max(1, Math.ceil(total / limit));
  const outside = page > pages;
  const start = outside ? 0 : (page - 1) * limit + 1;
  const end = outside ? 0 : Math.min(page * limit, total);
  const pageList = paginationPages(page, pages);

  return (
    <nav className="pwc-inv-pagination" aria-label="Phân trang danh sách">
      <p className="pwc-inv-pagination__summary" role="status">
        Hiển thị <span className="pwc-numeric">{start}–{end}</span> trên <span className="pwc-numeric">{total}</span> {itemLabel}
      </p>
      <div className="pwc-inv-pagination__controls">
        {typeof onLimitChange === 'function' && (
          <label className="pwc-inv-limit">
            <span className="pwc-visually-hidden">Số dòng mỗi trang</span>
            <select
              className="pwc-inv-select pwc-inv-select--compact"
              aria-label="Số dòng mỗi trang"
              value={String(limit)}
              disabled={disabled}
              onChange={(event) => onLimitChange(Number(event.target.value))}
            >
              {STOCK_PAGE_SIZE_OPTIONS.map((size) => (
                <option key={size} value={size}>{size} / trang</option>
              ))}
            </select>
          </label>
        )}
        <div className="pwc-inv-pagination__pages">
          {pages > 2 && (
            <button
              type="button"
              className="pwc-inv-page-btn"
              aria-label="Trang đầu"
              title="Trang đầu"
              disabled={disabled || page <= 1}
              onClick={() => onPageChange(1)}
            >
              Đầu
            </button>
          )}
          <button
            type="button"
            className="pwc-inv-page-btn"
            aria-label="Trước"
            title="Trang trước"
            disabled={disabled || page <= 1}
            onClick={() => onPageChange(Math.min(page - 1, pages))}
          >
            <ArrowLeft size={16} aria-hidden="true" />
          </button>
          {pageList.map((value, index) => (
            typeof value === 'number' ? (
              <button
                key={value}
                type="button"
                className="pwc-inv-page-btn"
                data-page={value}
                aria-label={`Trang ${value}`}
                aria-current={page === value ? 'page' : undefined}
                disabled={disabled}
                onClick={() => onPageChange(value)}
              >
                {value}
              </button>
            ) : (
              <span className="pwc-inv-page-gap" aria-hidden="true" key={`gap-${index}`}>…</span>
            )
          ))}
          <button
            type="button"
            className="pwc-inv-page-btn"
            aria-label="Sau"
            title="Trang sau"
            disabled={disabled || page >= pages}
            onClick={() => onPageChange(page + 1)}
          >
            <ArrowRight size={16} aria-hidden="true" />
          </button>
          {pages > 2 && (
            <button
              type="button"
              className="pwc-inv-page-btn"
              aria-label="Trang cuối"
              title="Trang cuối"
              disabled={disabled || page >= pages}
              onClick={() => onPageChange(pages)}
            >
              Cuối
            </button>
          )}
        </div>
      </div>
    </nav>
  );
}
