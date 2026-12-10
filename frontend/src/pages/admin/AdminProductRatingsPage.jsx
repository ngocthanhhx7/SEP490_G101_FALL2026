import { useCallback, useEffect, useState } from 'react';
import { Button, Dialog, Notice, Pagination, Toast } from '../../components/ui/index.js';
import { StarRatingDisplay } from '../../components/product/ProductRatingStars.jsx';
import { useApiResource } from '../../hooks/useApiResource.js';
import { formatOrderDateTime, productErrorText, productMessage } from '../../utils/product-format.js';
import '../../components/product/product-shop.css';
import './admin-product-ratings.css';

const STAR_OPTIONS = [
  ['', 'Tất cả'],
  ['5', '5 sao'],
  ['4', '4 sao'],
  ['3', '3 sao'],
  ['2', '2 sao'],
  ['1', '1 sao']
];

const STATUS_OPTIONS = [
  ['ALL', 'Tất cả'],
  ['SHOWN', 'Đang hiện'],
  ['HIDDEN', 'Đã ẩn']
];

const SEARCH_DELAY_MS = 300;
const HIDE_REASON_MAX = 500;
const PAGE_LIMIT = 20;

export function AdminProductRatingsPage({ api }) {
  const [productInput, setProductInput] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [ratingFilter, setRatingFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [page, setPage] = useState(1);

  const [hidingItem, setHidingItem] = useState(null);
  const [hideReason, setHideReason] = useState('');
  const [hideReasonError, setHideReasonError] = useState('');
  const [hideSubmitError, setHideSubmitError] = useState('');
  const [hideBusy, setHideBusy] = useState(false);

  const [showingId, setShowingId] = useState(null);
  const [actionError, setActionError] = useState('');
  const [toastMessage, setToastMessage] = useState('');
  const dismissToast = useCallback(() => setToastMessage(''), []);

  useEffect(() => {
    const trimmed = productInput.trim();
    if (trimmed === productFilter) return undefined;
    const timer = setTimeout(() => {
      setProductFilter(trimmed);
      setPage(1);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [productInput, productFilter]);

  const load = useCallback(
    ({ signal }) => api.listRatings({
      product: productFilter,
      rating: ratingFilter,
      status: statusFilter,
      page,
      limit: PAGE_LIMIT
    }, { signal }),
    [api, productFilter, ratingFilter, statusFilter, page]
  );
  const resource = useApiResource(load);

  const items = resource.data?.items ?? [];
  const total = resource.data?.total ?? 0;
  const hasFilters = Boolean(productInput.trim() || ratingFilter || statusFilter !== 'ALL');

  function openHideDialog(item) {
    setHidingItem(item);
    setHideReason('');
    setHideReasonError('');
    setHideSubmitError('');
    setActionError('');
  }

  function closeHideDialog() {
    if (hideBusy) return;
    setHidingItem(null);
    setHideReason('');
    setHideReasonError('');
    setHideSubmitError('');
  }

  async function handleConfirmHide(event) {
    event.preventDefault();
    if (!hidingItem || hideBusy) return;
    const reason = hideReason.trim();
    if (!reason) {
      setHideReasonError(productMessage('MSG01'));
      return;
    }
    setHideBusy(true);
    setHideReasonError('');
    setHideSubmitError('');
    try {
      await api.hideRating(hidingItem.id, { reason });
      setHidingItem(null);
      setHideReason('');
      setToastMessage(productMessage('MSG187', { action: 'ẩn' }));
      resource.retry();
    } catch (failure) {
      if (failure?.fields?.reason === 'REQUIRED') {
        setHideReasonError(productMessage('MSG01'));
      } else {
        setHideSubmitError(productErrorText(failure));
        if (failure?.code === 'PRODUCT_RATING_STATE_CONFLICT') resource.retry();
      }
    } finally {
      setHideBusy(false);
    }
  }

  async function handleShow(item) {
    if (showingId) return;
    setShowingId(item.id);
    setActionError('');
    try {
      await api.showRating(item.id);
      setToastMessage(productMessage('MSG187', { action: 'hiện lại' }));
      resource.retry();
    } catch (failure) {
      setActionError(productErrorText(failure));
      if (failure?.code === 'PRODUCT_RATING_STATE_CONFLICT') resource.retry();
    } finally {
      setShowingId(null);
    }
  }

  function resetFilters() {
    setProductInput('');
    setProductFilter('');
    setRatingFilter('');
    setStatusFilter('ALL');
    setPage(1);
  }

  const hideFormId = hidingItem ? `hide-rating-form-${hidingItem.id}` : 'hide-rating-form';

  return (
    <section className="pwc-shop" aria-labelledby="admin-product-ratings-title">
      <h1 id="admin-product-ratings-title">Đánh giá sản phẩm</h1>
      <p className="pwc-shop-lead">
        Xem đánh giá của khách hàng cho các đơn sản phẩm online. Chỉ ẩn đánh giá có lời lẽ thô tục, thông tin cá nhân hoặc quảng cáo; không ẩn chỉ vì ít sao.
      </p>
      <Toast message={toastMessage} onClose={dismissToast} />
      {actionError && <p className="pwc-shop-alert pwc-shop-alert--error" role="alert">{actionError}</p>}

      <form className="pwc-ar-filters" role="search" onSubmit={(event) => event.preventDefault()}>
        <label className="pwc-ar-filter-field">
          <span>Sản phẩm</span>
          <input
            type="search"
            className="pwc-shop-field"
            maxLength={100}
            value={productInput}
            placeholder="Tên hoặc mã sản phẩm (VD: SP-0001)"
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
        <label className="pwc-ar-filter-field">
          <span>Trạng thái</span>
          <select
            className="pwc-shop-field"
            value={statusFilter}
            onChange={(event) => { setStatusFilter(event.target.value); setPage(1); }}
          >
            {STATUS_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {hasFilters && (
          <Button type="button" variant="secondary" onClick={resetFilters}>
            Xóa bộ lọc
          </Button>
        )}
      </form>

      {resource.status === 'loading' && <Notice state="loading" title="Đang tải đánh giá sản phẩm…" />}
      {resource.status === 'error' && (
        <Notice
          state="error"
          title="Chưa tải được danh sách đánh giá"
          action={<Button variant="secondary" onClick={resource.retry}>Thử lại</Button>}
        >
          Vui lòng thử lại sau ít phút.
        </Notice>
      )}

      {(resource.status === 'success' || resource.status === 'empty') && (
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
                    <td data-label="Khách hàng">{item.customerName}{item.simulatedDemo ? <span className="pwc-ar-product-code">Dữ liệu mô phỏng đồ án</span> : null}</td>
                    <td data-label="Số sao">
                      <span className="pwc-ar-stars-cell">
                        <StarRatingDisplay rating={item.rating} size={15} />
                        <strong>{item.rating}/5</strong>
                      </span>
                    </td>
                    <td data-label="Nhận xét">
                      <p className="pwc-ar-comment">{item.comment || '—'}</p>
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
                      {item.status === 'SHOWN' ? (
                        <Button type="button" variant="secondary" className="pwc-ar-action-btn" onClick={() => openHideDialog(item)}>
                          Ẩn
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="secondary"
                          className="pwc-ar-action-btn"
                          loading={showingId === item.id}
                          disabled={Boolean(showingId)}
                          onClick={() => handleShow(item)}
                        >
                          Hiện lại
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pwc-ar-footer">
            {total > 0 && resource.meta?.page ? (
              <Pagination
                {...resource.meta.page}
                itemLabel="đánh giá"
                onPageChange={setPage}
              />
            ) : (
              <p className="pwc-shop-hint" role="status">Tổng: 0 đánh giá</p>
            )}
          </div>
        </div>
      )}

      {hidingItem && (
        <Dialog
          open
          onClose={closeHideDialog}
          title="Ẩn đánh giá sản phẩm"
          dismissible={!hideBusy}
          className="pwc-ar-hide-dialog"
          footer={<>
            <Button type="button" variant="secondary" disabled={hideBusy} onClick={closeHideDialog}>
              Huỷ
            </Button>
            <Button type="submit" form={hideFormId} variant="danger" loading={hideBusy}>
              Ẩn đánh giá
            </Button>
          </>}
        >
          <form id={hideFormId} onSubmit={handleConfirmHide} noValidate>
            <div className="pwc-ar-hide-context">
              <p><strong>{hidingItem.productName}</strong> ({hidingItem.productCode}) · Đơn {hidingItem.orderCode}</p>
              <p>Khách hàng: {hidingItem.customerName} · {hidingItem.rating}/5 sao</p>
              {hidingItem.comment && <p>Nhận xét: {hidingItem.comment}</p>}
            </div>
            <label htmlFor="hide-rating-reason" className="pwc-shop-label">
              Lý do ẩn <span aria-hidden="true">*</span>
            </label>
            <textarea
              id="hide-rating-reason"
              className="pwc-shop-field pwc-rate-textarea"
              rows={4}
              maxLength={HIDE_REASON_MAX}
              value={hideReason}
              disabled={hideBusy}
              placeholder="Ghi rõ lý do ẩn đánh giá (lời lẽ thô tục, thông tin cá nhân, quảng cáo…)"
              onChange={(event) => {
                setHideReason(event.target.value.slice(0, HIDE_REASON_MAX));
                if (hideReasonError) setHideReasonError('');
              }}
            />
            <p className="pwc-shop-hint pwc-rate-counter">{hideReason.length}/{HIDE_REASON_MAX} ký tự</p>
            {hideReasonError && <p className="pwc-rate-field-error" role="alert">{hideReasonError}</p>}
            <p className="pwc-shop-note">
              Đánh giá bị ẩn sẽ không hiện trên trang sản phẩm và không tính vào số sao trung bình. Khách hàng sẽ không nhận thông báo.
            </p>
            {hideSubmitError && <p className="pwc-shop-alert pwc-shop-alert--error" role="alert" style={{ marginTop: '.75rem', marginBottom: 0 }}>{hideSubmitError}</p>}
          </form>
        </Dialog>
      )}
    </section>
  );
}
