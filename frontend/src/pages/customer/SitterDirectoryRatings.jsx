import { useId, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import './sitter-directory-ratings.css';

const dateFormat = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh'
});

function Stars({ rating }) {
  return <span className="pwc-directory-stars" aria-hidden="true">
    <span>★★★★★</span><span style={{ width: `${rating / 5 * 100}%` }}>★★★★★</span>
  </span>;
}

export function SitterDirectoryRatings({ item }) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  if (item.reviewsAvailable === false) return <p>Chưa có dữ liệu đánh giá đã xác minh</p>;
  if (!item.reviewCount) return <p>Chưa có đánh giá</p>;
  const reviews = item.recentRatings;
  return <div className="pwc-directory-ratings">
    <div className="pwc-directory-rating-summary">
      <p><Stars rating={item.rating} /> <strong>{item.rating.toFixed(1)} / 5</strong> ({item.reviewCount} đánh giá)</p>
      {Array.isArray(reviews) && <Button type="button" variant="secondary" className="pwc-directory-review-toggle"
        aria-expanded={expanded} aria-controls={expanded ? panelId : undefined}
        onClick={() => setExpanded(value => !value)}>
        {expanded ? 'Thu gọn đánh giá' : `Xem đánh giá (${item.reviewCount})`}
      </Button>}
    </div>
    {expanded && Array.isArray(reviews) && <section id={panelId} className="pwc-directory-review-panel" aria-label={`Đánh giá gần đây của ${item.displayName}`}>
      <h3>Đánh giá gần đây</h3>
      {reviews.length === 0 ? <p>Chưa có nhận xét gần đây được phép hiển thị.</p> : <>
        {reviews.length < item.reviewCount && <p className="pwc-directory-review-meta">Hiển thị {reviews.length} nhận xét gần đây được phép xem.</p>}
        <ul>{reviews.map((review, index) => <li key={`${review.createdAt}-${index}`}>
          <div className="pwc-directory-review-heading">
            <strong>Khách hàng ẩn danh</strong>
            <time dateTime={review.createdAt}>{dateFormat.format(new Date(review.createdAt))}</time>
          </div>
          <p><Stars rating={review.rating} /> <span>{review.rating} sao</span></p>
          {review.comment && <p className="pwc-directory-review-comment">{review.comment}</p>}
        </li>)}</ul>
      </>}
    </section>}
  </div>;
}
