import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Notice } from '../../components/ui/index.js';
import { useSession } from '../../contexts/SessionContext.jsx';
import { createApiClient } from '../../services/api-client.js';
import { createReviewApi } from '../../services/review-api.js';
import { formatOrderDateTime } from '../../utils/product-format.js';
import {
  QualityDistributionBars,
  QualityKpiCard,
  QualityTrendChart,
  formatScoreValue
} from '../../components/quality/QualityShared.jsx';
import { SitterReviewsTablePanel } from '../../components/quality/QualityTables.jsx';
import '../../components/product/product-shop.css';
import '../admin/admin-product-ratings.css';

const PERIOD_OPTIONS = [
  ['7', '7 ngày qua'],
  ['30', '30 ngày qua'],
  ['90', '90 ngày qua'],
  ['all', 'Toàn bộ']
];

export function StaffQualityReviewsPage({ api: suppliedApi }) {
  const { getCsrfToken } = useSession({ optional: true });
  const api = useMemo(
    () => suppliedApi ?? createReviewApi({ request: createApiClient({ getCsrfToken }) }),
    [suppliedApi, getCsrfToken]
  );

  const [activeTab, setActiveTab] = useState('sitters');
  const [days, setDays] = useState('30');
  const [overview, setOverview] = useState({ status: 'idle', data: null });

  const loadOverview = useCallback((signal) => {
    setOverview((prev) => ({ ...prev, status: prev.data ? 'success' : 'loading' }));
    api.qualityOverview({ days, signal })
      .then((res) => {
        if (!signal?.aborted) setOverview({ status: 'success', data: res.data });
      })
      .catch(() => {
        if (!signal?.aborted) setOverview({ status: 'error', data: null });
      });
  }, [api, days]);

  useEffect(() => {
    if (activeTab !== 'overview') return undefined;
    const controller = new AbortController();
    loadOverview(controller.signal);
    return () => controller.abort();
  }, [activeTab, loadOverview]);

  const sitterStats = overview.data?.sitter ?? null;

  return (
    <section className="pwc-shop pwc-q-workspace" aria-labelledby="staff-reviews-title">
      <header className="pwc-q-header">
        <div>
          <h1 id="staff-reviews-title">Đánh giá dịch vụ & Pet Sitter</h1>
          <p className="pwc-shop-lead">
            Theo dõi phản hồi sau các buổi chăm sóc để cải thiện chất lượng phục vụ. Chế độ chỉ đọc theo phạm vi vận hành.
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

      <div role="tablist" aria-label="Phân hệ đánh giá vận hành" className="pwc-q-tabs">
        <button type="button" role="tab" aria-selected={activeTab === 'sitters'}
          className={`pwc-q-tab${activeTab === 'sitters' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('sitters')}>
          Danh sách đánh giá
        </button>
        <button type="button" role="tab" aria-selected={activeTab === 'overview'}
          className={`pwc-q-tab${activeTab === 'overview' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('overview')}>
          Tổng quan chất lượng
        </button>
      </div>

      {activeTab === 'sitters' && (
        <SitterReviewsTablePanel fetchSitterReviews={api.listOperationsReviews} />
      )}

      {activeTab === 'overview' && (
        <div className="pwc-q-workspace">
          {overview.status === 'loading' && <Notice state="loading" title="Đang tải tổng quan chất lượng…" />}
          {overview.status === 'error' && (
            <Notice state="error" title="Chưa tải được tổng quan chất lượng"
              action={<Button variant="secondary" onClick={() => loadOverview()}>Thử lại</Button>}>
              Vui lòng thử lại sau ít phút.
            </Notice>
          )}
          {overview.data && (
            <>
              <div className="pwc-q-kpis">
                <QualityKpiCard
                  label="Điểm Pet Sitter trung bình"
                  value={formatScoreValue(sitterStats?.average)}
                  detail={`${sitterStats?.count ?? 0} đánh giá hợp lệ`}
                />
                <QualityKpiCard
                  label="Tỷ lệ phản hồi booking"
                  value={sitterStats?.responseRate !== null && sitterStats?.responseRate !== undefined
                    ? `${sitterStats.responseRate}%` : 'N/A'}
                  detail={`${sitterStats?.totalCount ?? 0}/${sitterStats?.eligibleCount ?? 0} booking đã kết thúc`}
                />
                <QualityKpiCard
                  label="Đánh giá 1–2 sao cần lưu ý"
                  value={sitterStats?.negativeCount ?? 0}
                  detail="Cần đối chiếu buổi chăm sóc và khiếu nại liên quan nếu có"
                  tone={(sitterStats?.negativeCount ?? 0) > 0 ? 'warning' : 'success'}
                />
              </div>
              <div className="pwc-q-grid-2">
                <QualityDistributionBars title="Phân bố số sao" distribution={sitterStats?.distribution} total={sitterStats?.count ?? 0} />
                <QualityTrendChart title="Xu hướng đánh giá theo ngày" trend={sitterStats?.trend ?? []} />
              </div>
              <p className="pwc-q-muted">Cập nhật đến {formatOrderDateTime(overview.data.asOf)}.</p>
            </>
          )}
        </div>
      )}
    </section>
  );
}
