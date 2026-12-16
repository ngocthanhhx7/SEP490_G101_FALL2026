import { bookingDisplayCode } from '../../utils/visit-schedule-format.js';
import { Star } from 'lucide-react';
import { Button, Dialog } from '../ui/index.js';
import { StarRatingDisplay } from '../product/ProductRatingStars.jsx';
import { formatOrderDateTime } from '../../utils/product-format.js';
import './quality-workspace.css';

const STARS = [5, 4, 3, 2, 1];
const scoreFormat = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function formatScoreValue(value) {
  return Number.isFinite(value) ? `${scoreFormat.format(value)}/5` : 'N/A';
}

export function QualityKpiCard({ label, value, detail, tone = 'neutral' }) {
  return (
    <article className={`pwc-q-kpi pwc-q-kpi--${tone}`}>
      <span className="pwc-q-kpi__label">{label}</span>
      <strong className="pwc-q-kpi__value">{value}</strong>
      {detail && <span className="pwc-q-kpi__detail">{detail}</span>}
    </article>
  );
}

export function QualityDistributionBars({ title = 'Phân bố số sao', distribution = {}, total = 0 }) {
  return (
    <section className="pwc-q-panel" aria-label={title}>
      <h3>{title}</h3>
      {total === 0 ? (
        <p className="pwc-q-muted">Chưa có đánh giá nào trong phạm vi lọc.</p>
      ) : (
        <ul className="pwc-q-dist">
          {STARS.map((star) => {
            const count = Number(distribution?.[star] ?? 0);
            const pct = total > 0 ? Math.round((count / total) * 100) : 0;
            return (
              <li key={star} className="pwc-q-dist__row">
                <span className="pwc-q-dist__star">
                  {star} <Star size={13} aria-hidden="true" />
                </span>
                <div className="pwc-q-dist__track" aria-hidden="true">
                  <div className="pwc-q-dist__fill" style={{ width: `${pct}%` }} />
                </div>
                <span className="pwc-q-dist__meta">{count} ({pct}%)</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function QualityTrendChart({ title = 'Xu hướng theo ngày', trend = [] }) {
  const maxCount = Math.max(1, ...trend.map((d) => d.count ?? 0));
  return (
    <section className="pwc-q-panel" aria-label={title}>
      <h3>{title}</h3>
      {trend.length === 0 ? (
        <p className="pwc-q-muted">Chưa đủ dữ liệu theo ngày trong khoảng thời gian đã chọn.</p>
      ) : (
        <>
          <div className="pwc-q-trend" role="img" aria-label={`${title}: ${trend.length} mốc ngày gần nhất`}>
            {trend.map((point) => {
              const positive = Math.max(0, (point.count ?? 0) - (point.negativeCount ?? 0));
              const negative = Math.max(0, point.negativeCount ?? 0);
              const totalPct = Math.max(8, Math.round(((point.count ?? 0) / maxCount) * 100));
              const negPct = point.count > 0 ? Math.round((negative / point.count) * 100) : 0;
              return (
                <div key={point.date} className="pwc-q-trend__col" title={`${point.date}: ${point.count} đánh giá (${point.average ?? '—'}/5)`}>
                  <div className="pwc-q-trend__bar-wrap">
                    <div className="pwc-q-trend__bar" style={{ height: `${totalPct}%` }}>
                      {negPct > 0 && <span className="pwc-q-trend__bar-neg" style={{ height: `${negPct}%` }} />}
                    </div>
                  </div>
                  <span className="pwc-q-trend__count">{positive + negative}</span>
                  <span className="pwc-q-trend__date">{point.date.slice(5)}</span>
                </div>
              );
            })}
          </div>
          <p className="pwc-q-legend">
            <span><i className="pwc-q-dot pwc-q-dot--pos" /> Tích cực (3–5★)</span>
            <span><i className="pwc-q-dot pwc-q-dot--neg" /> Cần lưu ý (1–2★)</span>
          </p>
        </>
      )}
    </section>
  );
}

export function ReviewDetailDrawer({ item, type = 'PRODUCT', open, onClose, canModerate = false, onHide, onShow, busyShowId }) {
  if (!open || !item) return null;
  const isProduct = type === 'PRODUCT';
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={isProduct ? 'Chi tiết đánh giá sản phẩm' : 'Chi tiết đánh giá người chăm sóc'}
      className="pwc-q-detail-dialog"
      footer={
        <>
          {isProduct && canModerate && item.status === 'SHOWN' && (
            <Button type="button" variant="danger" onClick={() => { onClose(); onHide?.(item); }}>
              Ẩn đánh giá
            </Button>
          )}
          {isProduct && canModerate && item.status === 'HIDDEN' && (
            <Button type="button" variant="secondary" loading={busyShowId === item.id} onClick={() => onShow?.(item)}>
              Hiện lại
            </Button>
          )}
          <Button type="button" variant="secondary" onClick={onClose}>
            Đóng
          </Button>
        </>
      }
    >
      <div className="pwc-q-detail">
        <div className="pwc-q-detail__head">
          <div>
            <strong>{isProduct ? item.productName : item.sitterName}</strong>
            <p className="pwc-q-muted">
              {isProduct
                ? `${item.productCode} · Đơn ${item.orderCode}`
                : `${item.serviceName} · ${bookingDisplayCode({ bookingCode: item.bookingCode }, item.bookingId)}`}
            </p>
          </div>
          <div className="pwc-q-detail__stars">
            <StarRatingDisplay rating={item.rating} size={18} />
            <strong>{item.rating}/5</strong>
          </div>
        </div>

        <dl className="pwc-q-detail__meta">
          <div>
            <dt>Khách hàng</dt>
            <dd>{item.customerName || item.reviewerLabel || 'Khách hàng'}</dd>
          </div>
          <div>
            <dt>Thời điểm gửi</dt>
            <dd>{formatOrderDateTime(isProduct ? item.submittedAt : item.createdAt)}</dd>
          </div>
          <div>
            <dt>Trạng thái</dt>
            <dd>
              {isProduct
                ? (item.status === 'SHOWN' ? 'Đang hiển thị' : 'Đã ẩn')
                : (item.state === 'PUBLISHED' ? 'Đã công bố' : item.state === 'WITHHELD' ? 'Tạm giữ' : 'Đã gửi')}
            </dd>
          </div>
          <div>
            <dt>Xác minh giao dịch</dt>
            <dd>{isProduct ? 'Đơn online đã nhận hàng' : (item.verifiedSource?.labelVersion || 'Hoàn thành toàn bộ lịch đặt')}</dd>
          </div>
        </dl>

        <div className="pwc-q-detail__comment">
          <h4>Nhận xét của khách hàng</h4>
          <p>{item.comment ? item.comment : 'Khách hàng chỉ chấm sao, không để lại nhận xét.'}</p>
          {!isProduct && Array.isArray(item.tags) && item.tags.length > 0 && (
            <div className="pwc-q-tags">
              {item.tags.map((tag) => <span key={tag} className="pwc-q-tag">{tag}</span>)}
            </div>
          )}
        </div>

        {isProduct && item.status === 'HIDDEN' && (
          <div className="pwc-q-detail__moderation">
            <h4>Lịch sử kiểm duyệt</h4>
            <p><strong>Lý do ẩn:</strong> {item.hiddenReason}</p>
            <p><strong>Người thực hiện:</strong> {item.hiddenByName || 'Admin'} · {formatOrderDateTime(item.hiddenAt)}</p>
          </div>
        )}
      </div>
    </Dialog>
  );
}
