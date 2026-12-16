import { bookingDisplayCode } from '../../utils/visit-schedule-format.js';
import { useCallback, useEffect, useState } from 'react';
import { Button, Notice, Pagination } from '../ui/index.js';
import { StarRatingDisplay } from '../product/ProductRatingStars.jsx';
import { formatOrderDateTime, productMessage } from '../../utils/product-format.js';
import { ReviewDetailDrawer } from './QualityShared.jsx';
import '../product/product-shop.css';

const STAR_OPTIONS = [
  ['', 'Tất cả'],
  ['5', '5 sao'],
  ['4', '4 sao'],
  ['3', '3 sao'],
  ['2', '2 sao'],
  ['1', '1 sao']
];

const PRODUCT_STATUS_OPTIONS = [
  ['ALL', 'Tất cả'],
  ['SHOWN', 'Đang hiện'],
  ['HIDDEN', 'Đã ẩn']
];

const SITTER_STATE_OPTIONS = [
  ['ALL', 'Tất cả'],
  ['PUBLISHED', 'Đã công bố'],
  ['SUBMITTED', 'Đã gửi'],
  ['WITHHELD', 'Tạm giữ']
];

const SEARCH_DELAY_MS = 300;
const PAGE_LIMIT = 20;

export function ProductRatingsTablePanel({
  fetchRatings,
  canModerate = false,
  onOpenHide,
  onShowRating,
  showingId = null,
  refreshSignal = 0
}) {
  const [productInput, setProductInput] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [ratingFilter, setRatingFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);

  const [state, setState] = useState({ status: 'loading', data: null, meta: null });
  const [detailItem, setDetailItem] = useState(null);

  useEffect(() => {
    const trimmed = productInput.trim();
    if (trimmed === productFilter) return undefined;
    const timer = setTimeout(() => {
      setProductFilter(trimmed);
      setPage(1);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [productInput, productFilter]);

  const reload = useCallback((signal) => {
    setState((prev) => ({ ...prev, status: prev.data ? 'success' : 'loading' }));
    fetchRatings(
      {
        product: productFilter,
        rating: ratingFilter,
        status: statusFilter,
        from: fromDate,
        to: toDate,
        page,
        limit: PAGE_LIMIT
      },
      { signal }
    )
      .then((res) => {
        if (signal?.aborted) return;
        const items = res?.data?.items ?? [];
        setState({
          status: items.length > 0 ? 'success' : 'empty',
          data: res.data,
          meta: res.meta ?? null
        });
      })
      .catch(() => {
        if (signal?.aborted) return;
        setState({ status: 'error', data: null, meta: null });
      });
  }, [fetchRatings, productFilter, ratingFilter, statusFilter, fromDate, toDate, page]);

  useEffect(() => {
    const controller = new AbortController();
    reload(controller.signal);
    return () => controller.abort();
  }, [reload, refreshSignal]);

  const items = (state.data?.items ?? []).filter(item => canModerate || item.status === 'SHOWN');
  const total = state.data?.total ?? 0;
  const hasFilters = Boolean(productInput.trim() || ratingFilter || statusFilter !== 'ALL' || fromDate || toDate);

  function resetFilters() {
    setProductInput('');
    setProductFilter('');
    setRatingFilter('');
    setStatusFilter('ALL');
    setFromDate('');
    setToDate('');
    setPage(1);
  }

  return (
    <div className="pwc-q-workspace">
      <form className="pwc-ar-filters pwc-ar-filters--extended" role="search" onSubmit={(event) => event.preventDefault()}>
        <label className="pwc-ar-filter-field">
          <span>Sản phẩm / Mã đơn</span>
          <input
            type="search"
            className="pwc-shop-field"
            maxLength={100}
            value={productInput}
            placeholder="Tên, mã SP hoặc mã đơn (VD: SP-0001, DH-0041)"
            onChange={(event) => setProductInput(event.target.value)}
          />
        </label>
        <label className="pwc-ar-filter-field">
          <span>Số sao</span>
          <select
            className="pwc-shop-field"
            value={ratingFilter}
            onChange={(event) => { setRatingFilter(event.target.value); setPage(1); }}
          >
            {STAR_OPTIONS.map(([value, label]) => <option key={value || 'all'} value={value}>{label}</option>)}
          </select>
        </label>
        {canModerate && (
          <label className="pwc-ar-filter-field">
            <span>Trạng thái</span>
            <select
              className="pwc-shop-field"
              value={statusFilter}
              onChange={(event) => { setStatusFilter(event.target.value); setPage(1); }}
            >
              {PRODUCT_STATUS_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        )}
        <label className="pwc-ar-filter-field">
          <span>Từ ngày</span>
          <input
            type="date"
            className="pwc-shop-field"
            value={fromDate}
            onChange={(event) => { setFromDate(event.target.value); setPage(1); }}
          />
        </label>
        <label className="pwc-ar-filter-field">
          <span>Đến ngày</span>
          <input
            type="date"
            className="pwc-shop-field"
            value={toDate}
            onChange={(event) => { setToDate(event.target.value); setPage(1); }}
          />
        </label>
        {hasFilters && (
          <Button type="button" variant="secondary" onClick={resetFilters}>
            Xóa bộ lọc
          </Button>
        )}
      </form>

      {state.status === 'loading' && <Notice state="loading" title="Đang tải đánh giá sản phẩm…" />}
      {state.status === 'error' && (
        <Notice
          state="error"
          title="Chưa tải được danh sách đánh giá"
          action={<Button variant="secondary" onClick={() => reload()}>Thử lại</Button>}
        >
          Vui lòng thử lại sau ít phút.
        </Notice>
      )}

      {(state.status === 'success' || state.status === 'empty') && (
        <div className="pwc-shop-panel pwc-ar-table-panel">
          <div className="pwc-shop-table-wrap">
            <table className="pwc-shop-table pwc-ar-table">
              <thead>
                <tr>
                  <th>Ngày giờ</th>
                  <th>Sản phẩm</th>
                  <th>Mã đơn</th>
                  <th>Khách hàng</th>
                  <th>Số sao</th>
                  <th>Nhận xét</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="pwc-ar-empty" role="status">
                      {productMessage('MSG186')}
                    </td>
                  </tr>
                ) : items.map((item) => (
                  <tr key={item.id}>
                    <td data-label="Ngày giờ">{formatOrderDateTime(item.submittedAt)}</td>
                    <td data-label="Sản phẩm">
                      <div>
                        <strong>{item.productName}</strong>
                        <span className="pwc-ar-product-code">{item.productCode}</span>
                      </div>
                    </td>
                    <td data-label="Mã đơn"><strong>{item.orderCode}</strong></td>
                    <td data-label="Khách hàng">
                      {item.customerName}
                      {item.simulatedDemo ? <span className="pwc-ar-product-code">Dữ liệu mô phỏng đồ án</span> : null}
                    </td>
                    <td data-label="Số sao">
                      <span className="pwc-ar-stars-cell">
                        <StarRatingDisplay rating={item.rating} size={15} />
                        <strong>{item.rating}/5</strong>
                      </span>
                    </td>
                    <td data-label="Nhận xét">
                      <p className="pwc-ar-comment pwc-q-clamp-2">{item.comment || '—'}</p>
                    </td>
                    <td data-label="Trạng thái">
                      {item.status === 'SHOWN' ? (
                        <span className="pwc-shop-status pwc-shop-status--done">Đang hiện</span>
                      ) : (
                        <div>
                          <span className="pwc-shop-status pwc-shop-status--muted">Đã ẩn</span>
                          <div className="pwc-ar-hidden-meta">
                            <p><strong>Lý do:</strong> {item.hiddenReason}</p>
                            <p><strong>Admin đã ẩn:</strong> {item.hiddenByName || 'Admin'}</p>
                            <p><strong>Lúc ẩn:</strong> {formatOrderDateTime(item.hiddenAt)}</p>
                          </div>
                        </div>
                      )}
                    </td>
                    <td data-label="Thao tác" className="pwc-ar-actions-cell">
                      <div className="pwc-ar-actions-row">
                        <Button type="button" variant="ghost" className="pwc-ar-action-btn" onClick={() => setDetailItem(item)}>
                          Chi tiết
                        </Button>
                        {canModerate && (item.status === 'SHOWN' ? (
                          <Button type="button" variant="secondary" className="pwc-ar-action-btn" onClick={() => onOpenHide?.(item)}>
                            Ẩn
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="secondary"
                            className="pwc-ar-action-btn"
                            loading={showingId === item.id}
                            disabled={Boolean(showingId)}
                            onClick={() => onShowRating?.(item)}
                          >
                            Hiện lại
                          </Button>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pwc-ar-footer">
            {total > 0 && state.meta?.page ? (
              <Pagination
                {...state.meta.page}
                itemLabel="đánh giá"
                onPageChange={setPage}
              />
            ) : (
              <p className="pwc-shop-hint" role="status">Tổng: 0 đánh giá</p>
            )}
          </div>
        </div>
      )}

      <ReviewDetailDrawer
        item={detailItem}
        type="PRODUCT"
        open={Boolean(detailItem)}
        onClose={() => setDetailItem(null)}
        canModerate={canModerate}
        onHide={onOpenHide}
        onShow={(item) => {
          setDetailItem(null);
          onShowRating?.(item);
        }}
        busyShowId={showingId}
      />
    </div>
  );
}

export function SitterReviewsTablePanel({ fetchSitterReviews, canViewWithheld = false }) {
  const [searchInput, setSearchInput] = useState('');
  const [searchFilter, setSearchFilter] = useState('');
  const [ratingFilter, setRatingFilter] = useState('');
  const [stateFilter, setStateFilter] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);

  const [state, setState] = useState({ status: 'loading', data: null });
  const [detailItem, setDetailItem] = useState(null);

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === searchFilter) return undefined;
    const timer = setTimeout(() => {
      setSearchFilter(trimmed);
      setPage(1);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searchInput, searchFilter]);

  const reload = useCallback((signal) => {
    setState((prev) => ({ ...prev, status: prev.data ? 'success' : 'loading' }));
    fetchSitterReviews({
      search: searchFilter,
      rating: ratingFilter,
      state: stateFilter,
      from: fromDate,
      to: toDate,
      page,
      limit: PAGE_LIMIT,
      signal
    })
      .then((res) => {
        if (signal?.aborted) return;
        const items = res?.data?.items ?? [];
        setState({
          status: items.length > 0 ? 'success' : 'empty',
          data: res.data
        });
      })
      .catch(() => {
        if (signal?.aborted) return;
        setState({ status: 'error', data: null });
      });
  }, [fetchSitterReviews, searchFilter, ratingFilter, stateFilter, fromDate, toDate, page]);

  useEffect(() => {
    const controller = new AbortController();
    reload(controller.signal);
    return () => controller.abort();
  }, [reload]);

  const items = (state.data?.items ?? []).filter(item => canViewWithheld || item.state !== 'WITHHELD');
  const total = state.data?.total ?? 0;
  const hasFilters = Boolean(searchInput.trim() || ratingFilter || stateFilter !== 'ALL' || fromDate || toDate);

  function resetFilters() {
    setSearchInput('');
    setSearchFilter('');
    setRatingFilter('');
    setStateFilter('ALL');
    setFromDate('');
    setToDate('');
    setPage(1);
  }

  return (
    <div className="pwc-q-workspace">
      <form className="pwc-ar-filters pwc-ar-filters--extended" role="search" onSubmit={(event) => event.preventDefault()}>
        <label className="pwc-ar-filter-field">
          <span>Tìm người chăm sóc / mã lịch / dịch vụ</span>
          <input
            type="search"
            className="pwc-shop-field"
            maxLength={100}
            value={searchInput}
            placeholder="Tên người chăm sóc, dịch vụ hoặc mã booking…"
            onChange={(event) => setSearchInput(event.target.value)}
          />
        </label>
        <label className="pwc-ar-filter-field">
          <span>Số sao</span>
          <select
            className="pwc-shop-field"
            value={ratingFilter}
            onChange={(event) => { setRatingFilter(event.target.value); setPage(1); }}
          >
            {STAR_OPTIONS.map(([value, label]) => <option key={value || 'all'} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="pwc-ar-filter-field">
          <span>Trạng thái</span>
          <select
            className="pwc-shop-field"
            value={stateFilter}
            onChange={(event) => { setStateFilter(event.target.value); setPage(1); }}
          >
            {SITTER_STATE_OPTIONS.filter(([value]) => canViewWithheld || value !== 'WITHHELD').map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="pwc-ar-filter-field">
          <span>Từ ngày</span>
          <input
            type="date"
            className="pwc-shop-field"
            value={fromDate}
            onChange={(event) => { setFromDate(event.target.value); setPage(1); }}
          />
        </label>
        <label className="pwc-ar-filter-field">
          <span>Đến ngày</span>
          <input
            type="date"
            className="pwc-shop-field"
            value={toDate}
            onChange={(event) => { setToDate(event.target.value); setPage(1); }}
          />
        </label>
        {hasFilters && (
          <Button type="button" variant="secondary" onClick={resetFilters}>
            Xóa bộ lọc
          </Button>
        )}
      </form>

      {state.status === 'loading' && <Notice state="loading" title="Đang tải đánh giá người chăm sóc…" />}
      {state.status === 'error' && (
        <Notice
          state="error"
          title="Chưa tải được đánh giá người chăm sóc"
          action={<Button variant="secondary" onClick={() => reload()}>Thử lại</Button>}
        >
          Vui lòng thử lại sau ít phút.
        </Notice>
      )}

      {(state.status === 'success' || state.status === 'empty') && (
        <div className="pwc-shop-panel pwc-ar-table-panel">
          <div className="pwc-shop-table-wrap">
            <table className="pwc-shop-table pwc-ar-table">
              <thead>
                <tr>
                  <th>Thời điểm gửi</th>
                  <th>Người chăm sóc</th>
                  <th>Dịch vụ / Mã lịch</th>
                  <th>Khách hàng</th>
                  <th>Số sao</th>
                  <th>Nhận xét</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="pwc-ar-empty" role="status">
                      Không có đánh giá người chăm sóc nào khớp bộ lọc.
                    </td>
                  </tr>
                ) : items.map((item) => (
                  <tr key={item.id}>
                    <td data-label="Thời điểm gửi">{formatOrderDateTime(item.createdAt)}</td>
                    <td data-label="Người chăm sóc"><strong>{item.sitterName}</strong></td>
                    <td data-label="Dịch vụ / Mã lịch">
                      <div>
                        <strong>{item.serviceName}</strong>
                        <span className="pwc-ar-product-code">{bookingDisplayCode({ bookingCode: item.bookingCode }, item.bookingId)}</span>
                      </div>
                    </td>
                    <td data-label="Khách hàng">{item.customerName || item.reviewerLabel}</td>
                    <td data-label="Số sao">
                      <span className="pwc-ar-stars-cell">
                        <StarRatingDisplay rating={item.rating} size={15} />
                        <strong>{item.rating}/5</strong>
                      </span>
                    </td>
                    <td data-label="Nhận xét">
                      <p className="pwc-ar-comment pwc-q-clamp-2">{item.comment || '—'}</p>
                    </td>
                    <td data-label="Trạng thái">
                      <span className="pwc-shop-status pwc-shop-status--done">
                        {item.state === 'PUBLISHED' ? 'Đã công bố' : item.state === 'WITHHELD' ? 'Tạm giữ' : 'Đã gửi'}
                      </span>
                    </td>
                    <td data-label="Thao tác" className="pwc-ar-actions-cell">
                      <Button type="button" variant="ghost" className="pwc-ar-action-btn" onClick={() => setDetailItem(item)}>
                        Chi tiết
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pwc-ar-footer">
            {total > 0 ? (
              <Pagination
                page={state.data?.page ?? page}
                limit={state.data?.limit ?? PAGE_LIMIT}
                total={total}
                itemLabel="đánh giá"
                onPageChange={setPage}
              />
            ) : (
              <p className="pwc-shop-hint" role="status">Tổng: 0 đánh giá</p>
            )}
          </div>
        </div>
      )}

      <ReviewDetailDrawer
        item={detailItem}
        type="SITTER"
        open={Boolean(detailItem)}
        onClose={() => setDetailItem(null)}
      />
    </div>
  );
}
