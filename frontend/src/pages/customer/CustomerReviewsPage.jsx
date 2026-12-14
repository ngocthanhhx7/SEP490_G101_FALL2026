import { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, Package, Star, UserRound } from 'lucide-react';
import { Button, Notice } from '../../components/ui/index.js';
import { StarRatingDisplay } from '../../components/product/ProductRatingStars.jsx';
import { useApiResource } from '../../hooks/useApiResource.js';
import { useSession } from '../../contexts/SessionContext.jsx';
import { createApiClient } from '../../services/api-client.js';
import { createReviewApi } from '../../services/review-api.js';
import { formatOrderDateTime } from '../../utils/product-format.js';
import './customer-reviews.css';

const TABS = [
  ['pending', 'Chờ đánh giá'],
  ['submitted', 'Đã đánh giá'],
  ['expired', 'Hết hạn']
];

const TARGET_FILTERS = [
  ['ALL', 'Tất cả'],
  ['PRODUCT', 'Sản phẩm'],
  ['SITTER', 'Pet Sitter']
];

export function CustomerReviewsPage({ api: suppliedApi }) {
  const { getCsrfToken } = useSession({ optional: true });
  const api = useMemo(
    () => suppliedApi ?? createReviewApi({ request: createApiClient({ getCsrfToken }) }),
    [suppliedApi, getCsrfToken]
  );

  const load = useCallback(({ signal }) => api.listMyReviews({ signal }), [api]);
  const resource = useApiResource(load);

  const [tab, setTab] = useState('pending');
  const [targetFilter, setTargetFilter] = useState('ALL');

  const counts = resource.data?.counts ?? { pending: 0, submitted: 0, expired: 0 };
  const rawList = resource.data?.[tab] ?? [];
  const items = targetFilter === 'ALL'
    ? rawList
    : rawList.filter((item) => item.targetType === targetFilter);

  return (
    <section className="pwc-cr-page" aria-labelledby="customer-reviews-title">
      <header className="pwc-cr-header">
        <div>
          <h1 id="customer-reviews-title">Đánh giá của tôi</h1>
          <p>Theo dõi sản phẩm và người chăm sóc chờ đánh giá, đã gửi hoặc đã hết hạn theo chính sách hiện hành.</p>
        </div>
        <Button type="button" variant="secondary" disabled={resource.status === 'loading'} onClick={resource.retry}>
          Tải lại
        </Button>
      </header>

      <div role="tablist" aria-label="Trạng thái đánh giá của tôi" className="pwc-cr-tabs">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`pwc-cr-tab${tab === id ? ' is-active' : ''}`}
            onClick={() => setTab(id)}
          >
            {label} ({counts[id] ?? 0})
          </button>
        ))}
      </div>

      <div className="pwc-cr-filters" role="group" aria-label="Lọc theo loại đối tượng">
        {TARGET_FILTERS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={targetFilter === id}
            className={`pwc-cr-pill${targetFilter === id ? ' is-active' : ''}`}
            onClick={() => setTargetFilter(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {resource.data?.truncated && (
        <p role="status">Số mục trên các tab chỉ tính phần lịch sử đang hiển thị. Bạn có thể xem các đơn và lịch đặt cũ trong Tài khoản.</p>
      )}
      {resource.status === 'loading' && <Notice state="loading" title="Đang tải danh sách đánh giá…" />}
      {resource.status === 'error' && (
        <Notice state="error" title="Chưa tải được đánh giá của bạn"
          action={<Button type="button" variant="secondary" onClick={resource.retry}>Thử lại</Button>}>
          Vui lòng thử lại sau ít phút.
        </Notice>
      )}

      {(resource.status === 'success' || resource.status === 'empty') && (
        items.length === 0 ? (
          <Notice state="empty" title="Chưa có mục nào trong danh sách này">
            {rawList.length > 0
              ? 'Không có mục nào khớp bộ lọc. Chọn “Tất cả” để xem lại danh sách.'
              : tab === 'pending'
              ? 'Bạn đã hoàn tất các đánh giá đủ điều kiện hiện có.'
              : tab === 'submitted'
                ? 'Bạn chưa gửi đánh giá nào cho sản phẩm hoặc Pet Sitter.'
                : 'Không có mục nào đã hết hạn đánh giá.'}
          </Notice>
        ) : (
          <ul className="pwc-cr-list">
            {items.map((item) => {
              const isProduct = item.targetType === 'PRODUCT';
              return (
                <li key={item.id} className="pwc-cr-card">
                  <div className="pwc-cr-card__top">
                    <span className="pwc-cr-type">
                      {isProduct ? <Package size={15} aria-hidden="true" /> : <UserRound size={15} aria-hidden="true" />}
                      {isProduct ? 'Sản phẩm' : 'Pet Sitter'}
                    </span>
                    <span className={`pwc-cr-status pwc-cr-status--${String(item.status || '').toLowerCase()}`}>
                      {item.status === 'ELIGIBLE'
                        ? 'Đủ điều kiện đánh giá'
                        : item.status === 'EXPIRED'
                          ? 'Đã hết hạn'
                          : item.status === 'HIDDEN'
                            ? 'Đã ẩn theo quy chuẩn'
                            : 'Đã đánh giá'}
                    </span>
                  </div>

                  <div className="pwc-cr-card__body">
                    <h2>{item.title}</h2>
                    <p className="pwc-cr-subtitle">{item.subtitle}</p>

                    {tab === 'submitted' && (
                      <div className="pwc-cr-submitted">
                        <div className="pwc-cr-stars">
                          <StarRatingDisplay rating={item.rating} size={16} />
                          <strong>{item.rating}/5</strong>
                          <span>· Gửi lúc {formatOrderDateTime(item.submittedAt)}</span>
                        </div>
                        <p className="pwc-cr-comment">{item.comment || 'Không có nhận xét kèm theo.'}</p>
                        {item.status === 'HIDDEN' && (
                          <p className="pwc-cr-hidden-note">
                            Đánh giá này hiện không hiển thị công khai do vi phạm quy chuẩn nội dung.
                          </p>
                        )}
                      </div>
                    )}

                    {tab !== 'submitted' && item.deadlineAt && (
                      <p className="pwc-cr-deadline">
                        <CalendarDays size={15} aria-hidden="true" />
                        {tab === 'pending' ? 'Hạn đánh giá: ' : 'Đã hết hạn lúc: '}
                        {formatOrderDateTime(item.deadlineAt)}
                      </p>
                    )}
                  </div>

                  <div className="pwc-cr-card__actions">
                    <Link
                      to={item.actionUrl}
                      className={`pwc-button ${tab === 'pending' ? 'pwc-button--primary' : 'pwc-button--secondary'}`}
                    >
                      {tab === 'pending' && <Star size={16} aria-hidden="true" />}
                      {tab === 'pending'
                        ? (isProduct ? 'Đến đơn hàng để đánh giá' : 'Đến lịch đặt để đánh giá')
                        : (isProduct ? 'Xem đơn hàng' : 'Xem lịch chăm sóc')}
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        )
      )}
    </section>
  );
}
