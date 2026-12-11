import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Notice } from '../../components/ui/index.js';
import { useSession } from '../../contexts/SessionContext.jsx';
import { createApiClient } from '../../services/api-client.js';
import { createProductRatingAdminApi } from '../../services/product-rating-admin-api.js';
import { createReviewApi } from '../../services/review-api.js';
import { formatOrderDateTime } from '../../utils/product-format.js';
import {
  QualityDistributionBars,
  QualityKpiCard,
  QualityTrendChart,
  formatScoreValue
} from '../../components/quality/QualityShared.jsx';
import { ProductRatingsTablePanel } from '../../components/quality/QualityTables.jsx';
import '../../components/product/product-shop.css';
import '../admin/admin-product-ratings.css';

const PERIOD_OPTIONS = [
  ['7', '7 ngày qua'],
  ['30', '30 ngày qua'],
  ['90', '90 ngày qua'],
  ['all', 'Toàn bộ']
];

export function SaleStaffProductRatingsPage({ api: suppliedApi, qualityApi: suppliedQualityApi }) {
  const { getCsrfToken } = useSession({ optional: true });
  const api = useMemo(
    () => suppliedApi ?? createProductRatingAdminApi({ getCsrfToken }),
    [suppliedApi, getCsrfToken]
  );
  const qualityApi = useMemo(
    () => suppliedQualityApi ?? createReviewApi({ request: createApiClient({ getCsrfToken }) }),
    [suppliedQualityApi, getCsrfToken]
  );

  const [activeTab, setActiveTab] = useState('products');
  const [days, setDays] = useState('30');
  const [overview, setOverview] = useState({ status: 'idle', data: null });

  const loadOverview = useCallback((signal) => {
    setOverview((prev) => ({ ...prev, status: prev.data ? 'success' : 'loading' }));
    qualityApi.qualityOverview({ days, signal })
      .then((res) => {
        if (!signal?.aborted) setOverview({ status: 'success', data: res.data });
      })
      .catch(() => {
        if (!signal?.aborted) setOverview({ status: 'error', data: null });
      });
  }, [qualityApi, days]);

  useEffect(() => {
    if (activeTab !== 'overview') return undefined;
    const controller = new AbortController();
    loadOverview(controller.signal);
    return () => controller.abort();
  }, [activeTab, loadOverview]);

  const productStats = overview.data?.product ?? null;

  return (
    <section className="pwc-shop pwc-q-workspace" aria-labelledby="sale-staff-ratings-title">
      <header className="pwc-q-header">
        <div>
          <h1 id="sale-staff-ratings-title">Đánh giá sản phẩm</h1>
          <p className="pwc-shop-lead">
            Theo dõi phản hồi của khách hàng về sản phẩm đã giao. Sale Staff xem chỉ đọc để hỗ trợ tư vấn và ghi nhận phản hồi chất lượng hàng hóa.
          </p>
        </div>
        {activeTab === 'overview' && (
          <label className="pwc-ar-filter-field">
            <span>Khoảng thời gian</span>
            <select className="pwc-q-select" value={days} onChange={(event) => setDays(event.target.value)}>
              {PERIOD_OPTIONS.map(([val, label]) => <option key={val} value={val}>{label}</option>)}
            </select>
          </label>
        )}
      </header>

      <div role="tablist" aria-label="Phân hệ đánh giá sản phẩm" className="pwc-q-tabs">
        <button type="button" role="tab" aria-selected={activeTab === 'products'}
          className={`pwc-q-tab${activeTab === 'products' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('products')}>
          Danh sách đánh giá
        </button>
        <button type="button" role="tab" aria-selected={activeTab === 'overview'}
          className={`pwc-q-tab${activeTab === 'overview' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('overview')}>
          Tổng quan chất lượng
        </button>
      </div>

      {activeTab === 'products' && (
        <ProductRatingsTablePanel
          fetchRatings={api.listSaleStaffRatings ?? api.listRatings}
          canModerate={false}
        />
      )}

      {activeTab === 'overview' && (
        <div className="pwc-q-workspace">
          {overview.status === 'loading' && <Notice state="loading" title="Đang tải tổng quan sản phẩm…" />}
          {overview.status === 'error' && (
            <Notice state="error" title="Chưa tải được tổng quan sản phẩm"
              action={<Button variant="secondary" onClick={() => loadOverview()}>Thử lại</Button>}>
              Vui lòng thử lại sau ít phút.
            </Notice>
          )}
          {overview.data && (
            <>
              <div className="pwc-q-kpis">
                <QualityKpiCard
                  label="Điểm sản phẩm trung bình"
                  value={formatScoreValue(productStats?.average)}
                  detail={`${productStats?.shownCount ?? 0} đang hiển thị`}
                />
                <QualityKpiCard
                  label="Tỷ lệ phản hồi đơn online"
                  value={productStats?.responseRate !== null && productStats?.responseRate !== undefined
                    ? `${productStats.responseRate}%` : 'N/A'}
                  detail={`${productStats?.cohortSubmittedCount ?? 0}/${productStats?.eligibleCount ?? 0} dòng hàng đã giao`}
                />
                <QualityKpiCard
                  label="Đánh giá 1–2 sao"
                  value={productStats?.negativeCount ?? 0}
                  detail="Ưu tiên kiểm tra chất lượng lô hàng / khiếu nại sản phẩm"
                  tone={(productStats?.negativeCount ?? 0) > 0 ? 'warning' : 'success'}
                />
              </div>
              <div className="pwc-q-grid-2">
                <QualityDistributionBars title="Phân bố số sao" distribution={productStats?.distribution} total={productStats?.count ?? 0} />
                <QualityTrendChart title="Xu hướng đánh giá theo ngày" trend={productStats?.trend ?? []} />
              </div>
              <p className="pwc-q-muted">Cập nhật đến {formatOrderDateTime(overview.data.asOf)}.</p>
            </>
          )}
        </div>
      )}
    </section>
  );
}
