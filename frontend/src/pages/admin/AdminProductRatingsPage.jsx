import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Dialog, Notice, Toast } from '../../components/ui/index.js';
import { useSession } from '../../contexts/SessionContext.jsx';
import { createApiClient } from '../../services/api-client.js';
import { createReviewApi } from '../../services/review-api.js';
import { productErrorText, productMessage, formatOrderDateTime } from '../../utils/product-format.js';
import {
  QualityDistributionBars,
  QualityKpiCard,
  QualityTrendChart,
  formatScoreValue
} from '../../components/quality/QualityShared.jsx';
import { ProductRatingsTablePanel, SitterReviewsTablePanel } from '../../components/quality/QualityTables.jsx';
import '../../components/product/product-shop.css';
import './admin-product-ratings.css';

const HIDE_REASON_MAX = 500;
const PERIOD_OPTIONS = [
  ['7', '7 ngày qua'],
  ['30', '30 ngày qua'],
  ['90', '90 ngày qua'],
  ['all', 'Toàn bộ']
];

export function AdminProductRatingsPage({ api, qualityApi: suppliedQualityApi, defaultTab }) {
  const { getCsrfToken } = useSession({ optional: true });
  const qualityApi = useMemo(() => {
    if (suppliedQualityApi) return suppliedQualityApi;
    if (typeof getCsrfToken === 'function' || api?.listOperationsReviews) {
      return api?.listOperationsReviews ? api : createReviewApi({ request: createApiClient({ getCsrfToken }) });
    }
    return null;
  }, [suppliedQualityApi, api, getCsrfToken]);

  const showUnifiedWorkspace = Boolean(qualityApi);
  const [activeTab, setActiveTab] = useState(defaultTab ?? 'products');
  const [days, setDays] = useState('30');
  const [overviewState, setOverviewState] = useState({ status: 'idle', data: null });

  const [hidingItem, setHidingItem] = useState(null);
  const [hideReason, setHideReason] = useState('');
  const [hideReasonError, setHideReasonError] = useState('');
  const [hideSubmitError, setHideSubmitError] = useState('');
  const [hideBusy, setHideBusy] = useState(false);

  const [showingId, setShowingId] = useState(null);
  const [actionError, setActionError] = useState('');
  const [toastMessage, setToastMessage] = useState('');
  const [refreshSignal, setRefreshSignal] = useState(0);
  const dismissToast = useCallback(() => setToastMessage(''), []);

  const loadOverview = useCallback((signal) => {
    if (!qualityApi?.qualityOverview) return;
    setOverviewState((prev) => ({ ...prev, status: prev.data ? 'success' : 'loading' }));
    qualityApi.qualityOverview({ days, signal })
      .then((res) => {
        if (signal?.aborted) return;
        setOverviewState({ status: 'success', data: res.data });
      })
      .catch(() => {
        if (signal?.aborted) return;
        setOverviewState({ status: 'error', data: null });
      });
  }, [qualityApi, days]);

  useEffect(() => {
    if (!showUnifiedWorkspace || activeTab !== 'overview') return undefined;
    const controller = new AbortController();
    loadOverview(controller.signal);
    return () => controller.abort();
  }, [showUnifiedWorkspace, activeTab, loadOverview, refreshSignal]);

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
      setRefreshSignal((n) => n + 1);
    } catch (failure) {
      if (failure?.fields?.reason === 'REQUIRED') {
        setHideReasonError(productMessage('MSG01'));
      } else {
        setHideSubmitError(productErrorText(failure));
        if (failure?.code === 'PRODUCT_RATING_STATE_CONFLICT') setRefreshSignal((n) => n + 1);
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
      setRefreshSignal((n) => n + 1);
    } catch (failure) {
      setActionError(productErrorText(failure));
      if (failure?.code === 'PRODUCT_RATING_STATE_CONFLICT') setRefreshSignal((n) => n + 1);
    } finally {
      setShowingId(null);
    }
  }

  const hideFormId = hidingItem ? `hide-rating-form-${hidingItem.id}` : 'hide-rating-form';
  const productStats = overviewState.data?.product ?? null;
  const sitterStats = overviewState.data?.sitter ?? null;

  return (
    <section className="pwc-shop pwc-q-workspace" aria-labelledby="admin-product-ratings-title">
      <header className="pwc-q-header">
        <div>
          <h1 id="admin-product-ratings-title">
            {showUnifiedWorkspace ? 'Đánh giá & chất lượng' : 'Đánh giá sản phẩm'}
          </h1>
          <p className="pwc-shop-lead">
            Quản lý phản hồi thực tế của khách hàng tách biệt theo Sản phẩm và Pet Sitter. Không sửa số sao hay nhận xét của khách; chỉ ẩn đánh giá vi phạm quy chuẩn.
          </p>
        </div>
        {showUnifiedWorkspace && activeTab === 'overview' && (
          <label className="pwc-ar-filter-field">
            <span>Khoảng thời gian</span>
            <select
              className="pwc-q-select"
              value={days}
              onChange={(event) => setDays(event.target.value)}
            >
              {PERIOD_OPTIONS.map(([val, label]) => <option key={val} value={val}>{label}</option>)}
            </select>
          </label>
        )}
      </header>

      <Toast message={toastMessage} onClose={dismissToast} />
      {actionError && <p className="pwc-shop-alert pwc-shop-alert--error" role="alert">{actionError}</p>}

      {showUnifiedWorkspace && (
        <div role="tablist" aria-label="Phân hệ đánh giá" className="pwc-q-tabs">
          <button type="button" role="tab" aria-selected={activeTab === 'overview'}
            className={`pwc-q-tab${activeTab === 'overview' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('overview')}>
            Tổng quan
          </button>
          <button type="button" role="tab" aria-selected={activeTab === 'products'}
            className={`pwc-q-tab${activeTab === 'products' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('products')}>
            Sản phẩm
          </button>
          <button type="button" role="tab" aria-selected={activeTab === 'sitters'}
            className={`pwc-q-tab${activeTab === 'sitters' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('sitters')}>
            Pet Sitter
          </button>
        </div>
      )}

      {showUnifiedWorkspace && activeTab === 'overview' && (
        <div className="pwc-q-workspace">
          {overviewState.status === 'loading' && <Notice state="loading" title="Đang tổng hợp số liệu chất lượng…" />}
          {overviewState.status === 'error' && (
            <Notice state="error" title="Chưa tải được tổng quan chất lượng"
              action={<Button variant="secondary" onClick={() => loadOverview()}>Thử lại</Button>}>
              Vui lòng thử lại sau ít phút.
            </Notice>
          )}
          {overviewState.data && (
            <>
              <div className="pwc-q-kpis">
                <QualityKpiCard
                  label="Điểm sản phẩm (đang hiện)"
                  value={formatScoreValue(productStats?.average)}
                  detail={`${productStats?.shownCount ?? 0} đánh giá hiển thị · ${productStats?.hiddenCount ?? 0} đã ẩn`}
                />
                <QualityKpiCard
                  label="Điểm Pet Sitter"
                  value={formatScoreValue(sitterStats?.average)}
                  detail={`${sitterStats?.count ?? 0} đánh giá hợp lệ theo booking`}
                />
                <QualityKpiCard
                  label="Tỷ lệ gửi đánh giá"
                  value={productStats?.responseRate !== null && productStats?.responseRate !== undefined
                    ? `${productStats.responseRate}% (SP)` : 'N/A'}
                  detail={`SP: ${productStats?.totalCount ?? 0}/${productStats?.eligibleCount ?? 0} · Sitter: ${sitterStats?.totalCount ?? 0}/${sitterStats?.eligibleCount ?? 0}`}
                />
                <QualityKpiCard
                  label="Phản hồi 1–2 sao cần lưu ý"
                  value={(productStats?.negativeCount ?? 0) + (sitterStats?.negativeCount ?? 0)}
                  detail={`SP: ${productStats?.negativeCount ?? 0} · Sitter: ${sitterStats?.negativeCount ?? 0} (không tự động ẩn)`}
                  tone={(productStats?.negativeCount ?? 0) + (sitterStats?.negativeCount ?? 0) > 0 ? 'warning' : 'success'}
                />
              </div>

              <div className="pwc-q-grid-2">
                <QualityDistributionBars
                  title="Phân bố đánh giá Sản phẩm"
                  distribution={productStats?.distribution}
                  total={productStats?.count ?? 0}
                />
                <QualityDistributionBars
                  title="Phân bố đánh giá Pet Sitter"
                  distribution={sitterStats?.distribution}
                  total={sitterStats?.count ?? 0}
                />
              </div>

              <div className="pwc-q-grid-2">
                <QualityTrendChart title="Xu hướng Sản phẩm theo ngày" trend={productStats?.trend ?? []} />
                <QualityTrendChart title="Xu hướng Pet Sitter theo ngày" trend={sitterStats?.trend ?? []} />
              </div>

              <p className="pwc-q-muted">
                Cập nhật đến {formatOrderDateTime(overviewState.data.asOf)}. Sản phẩm và Pet Sitter được thống kê tách biệt để tránh gộp sai đối tượng đánh giá.
              </p>
            </>
          )}
        </div>
      )}

      {(!showUnifiedWorkspace || activeTab === 'products') && (
        <ProductRatingsTablePanel
          fetchRatings={api.listRatings}
          canModerate
          onOpenHide={openHideDialog}
          onShowRating={handleShow}
          showingId={showingId}
          refreshSignal={refreshSignal}
        />
      )}

      {showUnifiedWorkspace && activeTab === 'sitters' && (
        <SitterReviewsTablePanel fetchSitterReviews={qualityApi.listOperationsReviews} />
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
