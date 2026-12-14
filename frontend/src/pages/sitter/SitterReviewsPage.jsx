import { useCallback, useMemo, useState } from 'react';
import { Button, Notice, Pagination } from '../../components/ui/index.js';
import { StarRatingDisplay } from '../../components/product/ProductRatingStars.jsx';
import { useApiResource } from '../../hooks/useApiResource.js';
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
import './sitter-reviews.css';

const STAR_OPTIONS = [
  ['', 'Tất cả số sao'],
  ['5', '5 sao'],
  ['4', '4 sao'],
  ['3', '3 sao'],
  ['2', '2 sao'],
  ['1', '1 sao']
];

const PAGE_LIMIT = 20;

export function SitterReviewsPage({ api: suppliedApi }) {
  const { getCsrfToken } = useSession({ optional: true });
  const api = useMemo(
    () => suppliedApi ?? createReviewApi({ request: createApiClient({ getCsrfToken }) }),
    [suppliedApi, getCsrfToken]
  );

  const [activeTab, setActiveTab] = useState('reviews');
  const [ratingFilter, setRatingFilter] = useState('');
  const [page, setPage] = useState(1);

  const load = useCallback(
    ({ signal }) => api.listSitterReviews({ page, limit: PAGE_LIMIT, rating: ratingFilter, signal }),
    [api, page, ratingFilter]
  );
  const resource = useApiResource(load);

  const summary = resource.data?.summary ?? { average: null, count: 0, distribution: {}, trend: [] };
  const perf = resource.data?.performance ?? {
    completedVisits: 0, faults: 0, excused: 0, onTimeCount: 0, lateCount: 0,
    punctualityDenominator: 0, onTimeRate: null, punctualityCoverage: null, confidence: 'LIMITED_HISTORY'
  };
  const items = resource.data?.items ?? [];
  const total = resource.data?.total ?? 0;

  return (
    <section className="pwc-sr-page pwc-q-workspace" aria-labelledby="sitter-reviews-title">
      <header className="pwc-q-header">
        <div>
          <h1 id="sitter-reviews-title">Đánh giá & hiệu suất của tôi</h1>
          <p className="pwc-q-muted">
            Xem phản hồi khách hàng đã xác minh và các chỉ số vận hành cá nhân. Điểm công khai tách biệt với hệ số làm mượt nội bộ khi điều phối.
          </p>
        </div>
        <Button type="button" variant="secondary" disabled={resource.status === 'loading'} onClick={resource.retry}>
          Tải lại
        </Button>
      </header>

      <div role="tablist" aria-label="Phân hệ đánh giá của người chăm sóc" className="pwc-q-tabs">
        <button type="button" role="tab" aria-selected={activeTab === 'reviews'}
          className={`pwc-q-tab${activeTab === 'reviews' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('reviews')}>
          Đánh giá nhận được
        </button>
        <button type="button" role="tab" aria-selected={activeTab === 'performance'}
          className={`pwc-q-tab${activeTab === 'performance' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('performance')}>
          Hiệu suất & phân bố
        </button>
      </div>

      {resource.status === 'loading' && <Notice state="loading" title="Đang tải đánh giá và hiệu suất…" />}
      {resource.status === 'error' && (
        <Notice state="error" title="Chưa tải được dữ liệu đánh giá"
          action={<Button type="button" variant="secondary" onClick={resource.retry}>Thử lại</Button>}>
          Vui lòng thử lại sau ít phút.
        </Notice>
      )}

      {resource.data && (
        <>
          <div className="pwc-q-kpis">
            <QualityKpiCard
              label="Điểm đánh giá thực tế"
              value={Number.isFinite(summary.average) ? formatScoreValue(summary.average) : 'Chưa có điểm'}
              detail={`${summary.count} đánh giá từ khách hàng`}
            />
            <QualityKpiCard
              label="Buổi đã hoàn thành"
              value={perf.completedVisits}
              detail={`Lỗi xác minh: ${perf.faults} · Miễn trách: ${perf.excused}`}
            />
            <QualityKpiCard
              label="Tỷ lệ đúng giờ"
              value={Number.isFinite(perf.onTimeRate) ? `${perf.onTimeRate}%` : 'Chưa có dữ liệu'}
              detail={perf.punctualityDenominator > 0
                ? `${perf.onTimeCount}/${perf.punctualityDenominator} buổi có dữ liệu (phủ ${perf.punctualityCoverage}%)`
                : 'Chưa có dữ liệu thời gian check-in'}
            />
            <QualityKpiCard
              label="Độ đầy đủ lịch sử"
              value={perf.confidence === 'ESTABLISHED' ? 'Đủ lịch sử' : 'Lịch sử hạn chế'}
              detail="Ngưỡng tham chiếu hệ thống: ≥ 20 buổi hoàn thành và ≥ 10 đánh giá"
            />
          </div>

          {activeTab === 'reviews' && (
            <div className="pwc-q-workspace">
              <div className="pwc-sr-toolbar">
                <label className="pwc-sr-filter">
                  <span>Lọc theo số sao</span>
                  <select
                    className="pwc-q-select"
                    value={ratingFilter}
                    onChange={(event) => { setRatingFilter(event.target.value); setPage(1); }}
                  >
                    {STAR_OPTIONS.map(([val, label]) => <option key={val || 'all'} value={val}>{label}</option>)}
                  </select>
                </label>
              </div>

              {items.length === 0 ? (
                <Notice state="empty" title="Chưa có đánh giá nào">
                  {ratingFilter ? 'Không có đánh giá khớp số sao đã chọn.' : 'Đánh giá từ khách hàng sau các booking hoàn thành sẽ hiển thị tại đây.'}
                </Notice>
              ) : (
                <ul className="pwc-sr-list">
                  {items.map((item) => (
                    <li key={item.id} className="pwc-sr-card">
                      <div className="pwc-sr-card__head">
                        <div>
                          <strong>{item.serviceName || 'Buổi chăm sóc'}</strong>
                          {item.bookingCode && <span className="pwc-q-muted"> · {item.bookingCode}</span>}
                        </div>
                        <div className="pwc-sr-stars">
                          <StarRatingDisplay rating={item.rating} size={16} />
                          <strong>{item.rating}/5</strong>
                        </div>
                      </div>
                      <p className="pwc-sr-comment">{item.comment || 'Khách hàng không để lại nhận xét.'}</p>
                      {Array.isArray(item.tags) && item.tags.length > 0 && (
                        <div className="pwc-q-tags">
                          {item.tags.map((tag) => <span key={tag} className="pwc-q-tag">{tag}</span>)}
                        </div>
                      )}
                      <p className="pwc-q-muted">
                        {[item.reviewerLabel || 'Khách hàng', item.createdAt && `Gửi lúc ${formatOrderDateTime(item.createdAt)}`].filter(Boolean).join(' · ')}
                      </p>
                    </li>
                  ))}
                </ul>
              )}

              {total > 0 && (
                <Pagination page={resource.data.page ?? page} limit={resource.data.limit ?? PAGE_LIMIT} total={total} itemLabel="đánh giá" onPageChange={setPage} />
              )}
            </div>
          )}

          {activeTab === 'performance' && (
            <div className="pwc-q-grid-2">
              <QualityDistributionBars title="Phân bố đánh giá nhận được" distribution={summary.distribution} total={summary.count} />
              <QualityTrendChart title="Xu hướng điểm theo ngày" trend={summary.trend ?? []} />
            </div>
          )}
        </>
      )}
    </section>
  );
}
