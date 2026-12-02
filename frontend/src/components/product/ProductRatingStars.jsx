import { Star } from 'lucide-react';
import { formatRatingAverage } from '../../utils/product-format.js';

const STAR_LEVELS = [1, 2, 3, 4, 5];

export function StarRatingDisplay({ rating, size = 16 }) {
  const filled = Number.isSafeInteger(rating) ? Math.max(0, Math.min(5, rating)) : 0;
  return <span className="pwc-rating-stars" role="img" aria-label={`${filled} trên 5 sao`}>
    {STAR_LEVELS.map((level) => (
      <Star
        key={level}
        size={size}
        aria-hidden="true"
        className={`pwc-rating-star ${level <= filled ? 'is-filled' : 'is-empty'}`}
      />
    ))}
  </span>;
}

export function ProductRatingSummary({ average, count, showEmpty = false, compact = false }) {
  const hasRatings = Number.isSafeInteger(count) && count > 0 && typeof average === 'number' && Number.isFinite(average);
  if (!hasRatings) {
    if (!showEmpty) return null;
    return <p className="pwc-rating-summary pwc-rating-summary--empty">Chưa có đánh giá</p>;
  }
  const formatted = formatRatingAverage(average);
  return <p className={`pwc-rating-summary${compact ? ' pwc-rating-summary--compact' : ''}`}>
    <Star size={compact ? 15 : 17} aria-hidden="true" className="pwc-rating-star is-filled" />
    <strong>{formatted}</strong>
    <span className="pwc-rating-summary__count">({count} đánh giá)</span>
  </p>;
}
