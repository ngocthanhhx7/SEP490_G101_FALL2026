import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, RefreshCw, RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react';
import { useApiResource } from '../../hooks/useApiResource.js';
import {
  STOCK_DEFAULT_LOW_THRESHOLD,
  STOCK_FAILURE_TEXT,
  STOCK_PAGE_SIZE,
  STOCK_SEARCH_MAX_LENGTH,
  STOCK_SORT_OPTIONS,
  STOCK_STATUSES,
  STOCK_TABS,
  STOCK_VISIBILITY_OPTIONS
} from '../../constants/stock-list.js';
import { PRODUCT_CATEGORY_LABELS } from '../../constants/product-labels.js';
import { formatOrderDateTime, productMessage } from '../../utils/product-format.js';
import { formatStockQuantity } from '../../utils/stock-format.js';
import { InventorySummaryCards } from '../../components/product/inventory/InventorySummaryCards.jsx';
import { InventoryPagination } from '../../components/product/inventory/InventoryPagination.jsx';
import { InventoryDetailDrawer } from '../../components/product/inventory/InventoryDetailDrawer.jsx';
import { InventoryHistoryTable } from '../../components/product/inventory/InventoryHistoryTable.jsx';
import '../../components/product/product-shop.css';
import './inventory-management.css';

const SEARCH_DELAY_MS = 250;

export function InventoryManagementPage({ api, adjustmentApi = null, canAdjust = false }) {
  const [params, setParams] = useSearchParams();
  const requestedTab = params.get('tab');
  const tab = STOCK_TABS.some(([key]) => key === requestedTab) ? requestedTab : 'ALL';
  const view = params.get('view') === 'history' ? 'history' : 'stock';

  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [visible, setVisible] = useState('');
  const [sort, setSort] = useState('code_asc');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(STOCK_PAGE_SIZE);
  const [listVersion, setListVersion] = useState(0);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);
  const [successNotice, setSuccessNotice] = useState('');

  const [drawer, setDrawer] = useState({
    open: false,
    mode: 'detail',
    product: null,
    transaction: null,
    initialReferenceCode: '',
    initialNote: ''
  });
  const returnFocusRef = useRef(null);
  const headerAdjustBtnRef = useRef(null);
  const deepLinkHandledRef = useRef(false);

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === search) return undefined;
    const timer = setTimeout(() => {
      setSearch(trimmed);
      setPage(1);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searchInput, search]);

  useEffect(() => {
    setPage(1);
  }, [tab]);

  useEffect(() => {
    if (params.get('action') !== 'adjust') {
      deepLinkHandledRef.current = false;
      return;
    }
    if (deepLinkHandledRef.current) return;
    deepLinkHandledRef.current = true;
    if (!canAdjust || !adjustmentApi) return;

    const requestedProductId = params.get('productId');
    const cleanParams = new globalThis.URLSearchParams(params);
    cleanParams.delete('action');
    cleanParams.delete('productId');
    setParams(cleanParams, { replace: true });

    if (requestedProductId && /^[a-f\d]{24}$/iu.test(requestedProductId)) {
      adjustmentApi.readProduct(requestedProductId)
        .then((loaded) => {
          setDrawer({
            open: true,
            mode: 'adjust',
            product: loaded,
            transaction: null,
            initialReferenceCode: '',
            initialNote: ''
          });
        })
        .catch(() => {
          setDrawer({
            open: true,
            mode: 'adjust',
            product: null,
            transaction: null,
            initialReferenceCode: '',
            initialNote: ''
          });
        });
    } else {
      setDrawer({
        open: true,
        mode: 'adjust',
        product: null,
        transaction: null,
        initialReferenceCode: '',
        initialNote: ''
      });
    }
  }, [params, setParams, canAdjust, adjustmentApi]);

  const load = useCallback(
    ({ signal }) => api.listStock(
      { tab, search, category, visible, sort, page, limit },
      { signal }
    ),
    [api, tab, search, category, visible, sort, page, limit, listVersion]
  );
  const resource = useApiResource(load);

  useEffect(() => {
    if (resource.status === 'success' || resource.status === 'empty') {
      setLastUpdatedAt(new Date().toISOString());
    }
  }, [resource.status, resource.data, resource.meta]);

  const products = resource.data ?? [];
  const counts = resource.meta?.counts ?? null;
  const lowStockThreshold = resource.meta?.lowStockThreshold ?? STOCK_DEFAULT_LOW_THRESHOLD;
  const ready = resource.status === 'success' || resource.status === 'empty';
  const hasFilters = Boolean(tab !== 'ALL' || searchInput.trim() || category || visible || sort !== 'code_asc');

  function selectTab(nextTab) {
    const next = new globalThis.URLSearchParams(params);
    next.set('tab', nextTab);
    setParams(next, { replace: true });
    setPage(1);
  }

  function selectView(nextView) {
    const next = new globalThis.URLSearchParams(params);
    if (nextView === 'history') next.set('view', 'history');
    else next.delete('view');
    setParams(next, { replace: true });
  }

  function clearAllFilters() {
    setSearchInput('');
    setSearch('');
    setCategory('');
    setVisible('');
    setSort('code_asc');
    selectTab('ALL');
  }

  function openProductDetail(product, triggerEl) {
    returnFocusRef.current = triggerEl ?? null;
    setDrawer({
      open: true,
      mode: 'detail',
      product,
      transaction: null,
      initialReferenceCode: '',
      initialNote: ''
    });
  }

  function openAdjustment(product, triggerEl, extra = {}) {
    if (!canAdjust || !adjustmentApi) return;
    returnFocusRef.current = triggerEl ?? headerAdjustBtnRef.current;
    setDrawer({
      open: true,
      mode: 'adjust',
      product: product ?? null,
      transaction: null,
      initialReferenceCode: extra.referenceCode ?? '',
      initialNote: extra.note ?? ''
    });
  }

  function openTransactionDetail(transaction, triggerEl) {
    returnFocusRef.current = triggerEl ?? null;
    setDrawer({
      open: true,
      mode: 'transaction',
      product: null,
      transaction,
      initialReferenceCode: '',
      initialNote: ''
    });
  }

  function handleDrawerModeChange(nextMode, payload = null, extra = {}) {
    if (nextMode === 'transaction') {
      setDrawer((current) => ({
        ...current,
        mode: 'transaction',
        transaction: payload,
        initialReferenceCode: '',
        initialNote: ''
      }));
      return;
    }
    if (nextMode === 'adjust') {
      setDrawer((current) => ({
        ...current,
        mode: 'adjust',
        product: payload ?? current.product,
        initialReferenceCode: extra.referenceCode ?? '',
        initialNote: extra.note ?? ''
      }));
      return;
    }
    setDrawer((current) => ({
      ...current,
      mode: 'detail',
      product: payload ?? current.product,
      transaction: null,
      initialReferenceCode: '',
      initialNote: ''
    }));
  }

  function handleAdjustmentSuccess(saved) {
    setSuccessNotice(productMessage('MSG124', { code: saved.code }));
    setListVersion((v) => v + 1);
    setHistoryVersion((v) => v + 1);
    setDrawer((current) => ({
      ...current,
      open: true,
      mode: 'detail',
      product: {
        id: saved.productId,
        code: saved.productCode,
        name: saved.productName,
        stockOnHand: saved.stockOnHandAfter ?? current.product?.stockOnHand ?? 0,
        quantityHeld: saved.quantityHeldSnapshot ?? current.product?.quantityHeld ?? 0,
        available: Number.isSafeInteger(saved.stockOnHandAfter) && Number.isSafeInteger(saved.quantityHeldSnapshot)
          ? saved.stockOnHandAfter - saved.quantityHeldSnapshot
          : (current.product?.available ?? 0),
        status: current.product?.status ?? 'IN_STOCK'
      },
      transaction: null,
      initialReferenceCode: '',
      initialNote: ''
    }));
  }

  function chipCount(key) {
    if (!counts) return '';
    if (Object.hasOwn(counts, key)) return ` (${formatStockQuantity(counts[key])})`;
    return '';
  }

  return (
    <section className="pwc-shop pwc-inventory" aria-labelledby="inventory-title">
      <header className="pwc-inv-header">
        <div>
          <p className="pwc-inv-breadcrumb">Sản phẩm &amp; kho / Quản lý tồn kho</p>
          <h1 id="inventory-title">Quản lý tồn kho</h1>
          <p className="pwc-inv-subtitle">
            Theo dõi tồn thực tế, đang giữ, có thể bán và kiểm soát biến động hàng hóa trong một màn hình.
          </p>
        </div>
        <div className="pwc-inv-header__actions">
          <button
            type="button"
            className="pwc-inv-btn pwc-inv-btn--secondary"
            aria-label="Làm mới số liệu tồn kho"
            onClick={() => {
              setListVersion((v) => v + 1);
              setHistoryVersion((v) => v + 1);
            }}
          >
            <RefreshCw size={16} aria-hidden="true" />
            Làm mới
          </button>
          {canAdjust && adjustmentApi && (
            <button
              ref={headerAdjustBtnRef}
              type="button"
              className="pwc-inv-btn pwc-inv-btn--primary"
              onClick={(event) => openAdjustment(null, event.currentTarget)}
            >
              <Plus size={16} aria-hidden="true" />
              Điều chỉnh tồn
            </button>
          )}
        </div>
      </header>

      {successNotice && (
        <div className="pwc-inv-toast-banner" role="status">
          <span>{successNotice}</span>
          <button
            type="button"
            className="pwc-inv-toast-banner__close"
            aria-label="Đóng thông báo thành công"
            onClick={() => setSuccessNotice('')}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      )}

      <InventorySummaryCards
        counts={counts}
        activeTab={tab}
        loading={resource.status === 'loading'}
        onSelectTab={(nextTab) => {
          if (view !== 'stock') selectView('stock');
          selectTab(nextTab);
        }}
      />

      <div className="pwc-inv-tabs" role="tablist" aria-label="Phân hệ tồn kho">
        <button
          type="button"
          role="tab"
          aria-selected={view === 'stock'}
          className={`pwc-inv-tab${view === 'stock' ? ' is-active' : ''}`}
          onClick={() => selectView('stock')}
        >
          Danh sách tồn kho
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === 'history'}
          className={`pwc-inv-tab${view === 'history' ? ' is-active' : ''}`}
          onClick={() => selectView('history')}
        >
          Lịch sử giao dịch
        </button>
      </div>

      {view === 'stock' ? (
        <div role="tabpanel" aria-label="Danh sách tồn kho" className="pwc-inv-tabpanel">
          <div className="pwc-inv-toolbar">
            <div className="pwc-inv-search">
              <Search size={16} className="pwc-inv-search__icon" aria-hidden="true" />
              <label className="pwc-visually-hidden" htmlFor="stock-search">Tìm theo tên hoặc mã sản phẩm</label>
              <input
                id="stock-search"
                type="search"
                className="pwc-inv-input"
                placeholder="Tìm tên hoặc mã sản phẩm (VD: SP-0012)..."
                maxLength={STOCK_SEARCH_MAX_LENGTH}
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
              />
              {searchInput && (
                <button
                  type="button"
                  className="pwc-inv-search__clear"
                  aria-label="Xóa từ khóa tìm kiếm"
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
                <span>Danh mục</span>
                <select
                  className="pwc-inv-select"
                  aria-label="Danh mục"
                  value={category}
                  onChange={(event) => {
                    setCategory(event.target.value);
                    setPage(1);
                  }}
                >
                  <option value="">Tất cả danh mục</option>
                  {Object.entries(PRODUCT_CATEGORY_LABELS).map(([key, label]) => (
                    <option key={key} value={key}>{label}</option>
                  ))}
                </select>
              </label>

              <label className="pwc-inv-filter-control">
                <span>Hiển thị</span>
                <select
                  className="pwc-inv-select"
                  aria-label="Trạng thái hiển thị"
                  value={visible}
                  onChange={(event) => {
                    setVisible(event.target.value);
                    setPage(1);
                  }}
                >
                  {STOCK_VISIBILITY_OPTIONS.map(([key, label]) => (
                    <option key={key || 'all'} value={key}>{label}</option>
                  ))}
                </select>
              </label>

              <label className="pwc-inv-filter-control">
                <span>Sắp xếp</span>
                <select
                  className="pwc-inv-select"
                  aria-label="Sắp xếp"
                  value={sort}
                  onChange={(event) => {
                    setSort(event.target.value);
                    setPage(1);
                  }}
                >
                  {STOCK_SORT_OPTIONS.map(([key, label]) => (
                    <option key={key} value={key}>{label}</option>
                  ))}
                </select>
              </label>

              {hasFilters && (
                <button type="button" className="pwc-inv-btn pwc-inv-btn--secondary" onClick={clearAllFilters}>
                  <RotateCcw size={15} aria-hidden="true" />
                  Xóa bộ lọc
                </button>
              )}
            </div>
          </div>

          <div className="pwc-inv-subbar">
            <div className="pwc-inv-chips" role="group" aria-label="Lọc tồn kho">
              {STOCK_TABS.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`pwc-inv-chip${tab === key ? ' is-active' : ''}`}
                  aria-pressed={tab === key}
                  onClick={() => selectTab(key)}
                >
                  {label}{chipCount(key)}
                </button>
              ))}
            </div>
            <p className="pwc-inv-meta-note">
              Ngưỡng sắp hết: <strong className="pwc-numeric">≤ {lowStockThreshold}</strong> đơn vị có thể bán
              {lastUpdatedAt && ` · Cập nhật ${formatOrderDateTime(lastUpdatedAt)}`}
            </p>
          </div>

          {resource.status === 'loading' && (
            <div className="pwc-inv-panel pwc-inv-skeleton" role="status" aria-label="Đang tải tồn kho">
              <span className="pwc-visually-hidden">Đang tải tồn kho…</span>
              {Array.from({ length: 6 }, (_, idx) => (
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

          {resource.status === 'empty' && (
            <div className="pwc-inv-state" role="status">
              <p>{hasFilters ? productMessage('MSG97') : 'Chưa có sản phẩm nào trong kho.'}</p>
              {hasFilters && (
                <button type="button" className="pwc-inv-btn pwc-inv-btn--secondary" onClick={clearAllFilters}>
                  Xóa bộ lọc
                </button>
              )}
            </div>
          )}

          {resource.status === 'success' && (
            <div className="pwc-inv-panel pwc-inv-table-wrap">
              <table className="pwc-inv-table">
                <thead>
                  <tr>
                    <th scope="col">Sản phẩm</th>
                    <th scope="col" className="is-num">Tồn thực tế</th>
                    <th scope="col" className="is-num">Đang giữ</th>
                    <th scope="col" className="is-num">Có thể bán</th>
                    <th scope="col">Trạng thái</th>
                    <th scope="col"><span className="pwc-visually-hidden">Thao tác</span></th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((product) => {
                    const statusInfo = STOCK_STATUSES[product.status];
                    const isSelected = drawer.open && drawer.product?.id === product.id;
                    return (
                      <tr key={product.id} className={isSelected ? 'is-selected' : undefined}>
                        <td>
                          <button
                            type="button"
                            className="pwc-inv-product-btn"
                            aria-label={`Xem lịch sử ${product.name}`}
                            aria-pressed={isSelected}
                            onClick={(event) => openProductDetail(product, event.currentTarget)}
                          >
                            <strong>{product.name}</strong>
                            <small>
                              <span>{product.code}</span>
                              {product.category && <span> · {PRODUCT_CATEGORY_LABELS[product.category] ?? product.category}</span>}
                              {product.visible === false && <span className="pwc-inv-tag pwc-inv-tag--muted">Đang ẩn</span>}
                            </small>
                          </button>
                        </td>
                        <td className="is-num pwc-numeric">
                          {formatStockQuantity(product.stockOnHand)} <span className="pwc-inv-unit">đv</span>
                        </td>
                        <td className="is-num pwc-numeric">
                          {formatStockQuantity(product.quantityHeld)} <span className="pwc-inv-unit">đv</span>
                        </td>
                        <td className="is-num pwc-numeric">
                          <strong>{formatStockQuantity(product.available)}</strong> <span className="pwc-inv-unit">đv</span>
                        </td>
                        <td>
                          <span className={`pwc-inv-status ${statusInfo.className}`}>
                            <span className="pwc-inv-status__dot" aria-hidden="true" />
                            {statusInfo.label}
                          </span>
                        </td>
                        <td className="is-actions">
                          <div className="pwc-inv-row-actions">
                            <button
                              type="button"
                              className="pwc-inv-btn pwc-inv-btn--secondary pwc-inv-btn--xs"
                              aria-label={`Chi tiết ${product.name}`}
                              onClick={(event) => openProductDetail(product, event.currentTarget)}
                            >
                              Chi tiết
                            </button>
                            {canAdjust && adjustmentApi && (
                              <button
                                type="button"
                                className="pwc-inv-btn pwc-inv-btn--outline-brand pwc-inv-btn--xs"
                                aria-label={`Điều chỉnh ${product.name}`}
                                onClick={(event) => openAdjustment(product, event.currentTarget)}
                              >
                                <SlidersHorizontal size={13} aria-hidden="true" />
                                Điều chỉnh
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              <ul className="pwc-inv-mobile-list" aria-label="Danh sách tồn kho">
                {products.map((product) => {
                  const statusInfo = STOCK_STATUSES[product.status];
                  return (
                    <li key={`m-${product.id}`} className="pwc-inv-mobile-card">
                      <div className="pwc-inv-mobile-card__head">
                        <div>
                          <strong>{product.name}</strong>
                          <small>
                            {product.code}
                            {product.visible === false && ' · Đang ẩn'}
                          </small>
                        </div>
                        <span className={`pwc-inv-status ${statusInfo.className}`}>
                          <span className="pwc-inv-status__dot" aria-hidden="true" />
                          {statusInfo.label}
                        </span>
                      </div>

                      <dl className="pwc-inv-mobile-card__metrics">
                        <div>
                          <dt>Tồn thực tế</dt>
                          <dd className="pwc-numeric">{formatStockQuantity(product.stockOnHand)} <span className="pwc-inv-unit">đv</span></dd>
                        </div>
                        <div>
                          <dt>Đang giữ</dt>
                          <dd className="pwc-numeric">{formatStockQuantity(product.quantityHeld)} <span className="pwc-inv-unit">đv</span></dd>
                        </div>
                        <div>
                          <dt>Có thể bán</dt>
                          <dd className="pwc-numeric pwc-inv-mobile-card__avail">{formatStockQuantity(product.available)} <span className="pwc-inv-unit">đv</span></dd>
                        </div>
                      </dl>

                      <div className="pwc-inv-mobile-card__actions">
                        <button
                          type="button"
                          className="pwc-inv-btn pwc-inv-btn--secondary pwc-inv-btn--sm"
                          onClick={(event) => openProductDetail(product, event.currentTarget)}
                        >
                          Chi tiết
                        </button>
                        {canAdjust && adjustmentApi && (
                          <button
                            type="button"
                            className="pwc-inv-btn pwc-inv-btn--outline-brand pwc-inv-btn--sm"
                            onClick={(event) => openAdjustment(product, event.currentTarget)}
                          >
                            Điều chỉnh
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {ready && resource.meta?.page && (
            <InventoryPagination
              {...resource.meta.page}
              itemLabel="sản phẩm"
              onPageChange={setPage}
              onLimitChange={(nextLimit) => {
                setLimit(nextLimit);
                setPage(1);
              }}
            />
          )}
        </div>
      ) : (
        <div role="tabpanel" aria-label="Lịch sử giao dịch" className="pwc-inv-tabpanel">
          <InventoryHistoryTable
            api={api}
            refreshVersion={historyVersion}
            onSelectTransaction={openTransactionDetail}
          />
        </div>
      )}

      <InventoryDetailDrawer
        open={drawer.open}
        mode={drawer.mode}
        product={drawer.product}
        transaction={drawer.transaction}
        lowStockThreshold={lowStockThreshold}
        stockApi={api}
        adjustmentApi={adjustmentApi}
        canAdjust={canAdjust}
        initialReferenceCode={drawer.initialReferenceCode}
        initialNote={drawer.initialNote}
        returnFocusRef={returnFocusRef}
        onModeChange={handleDrawerModeChange}
        onClose={() => setDrawer((current) => ({ ...current, open: false }))}
        onAdjusted={handleAdjustmentSuccess}
      />
    </section>
  );
}
