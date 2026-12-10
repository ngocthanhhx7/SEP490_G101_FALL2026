import { useEffect, useRef, useState } from 'react';
import { Star } from 'lucide-react';
import { Button, Dialog } from '../ui/index.js';
import { ProductPhoto } from './ProductPhoto.jsx';
import { formatOrderDate, productErrorText, productMessage } from '../../utils/product-format.js';

const STAR_OPTIONS = [
  [1, '1 sao'],
  [2, '2 sao'],
  [3, '3 sao'],
  [4, '4 sao'],
  [5, '5 sao']
];
const MAX_COMMENT = 500;

export function RateProductDialog({ open, order, line, api, onClose, onRated, onUnavailable }) {
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');
  const [ratingError, setRatingError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const radioRefs = useRef([]);

  useEffect(() => {
    if (!open) return;
    setStars(0);
    setComment('');
    setRatingError('');
    setSubmitError('');
    setSubmitting(false);
  }, [open, order?.id, line?.productId]);

  if (!open || !order || !line) return null;

  const formId = `rate-product-form-${order.id}-${line.productId}`;
  const radioName = `rate-product-stars-${order.id}-${line.productId}`;
  const receivedLabel = formatOrderDate(order.deliveredAt);
  const deadlineLabel = formatOrderDate(line.ratingDeadlineAt);

  function selectStars(value) {
    setStars(value);
    setRatingError('');
  }

  function handleStarKeyDown(event, index) {
    if (submitting) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      const nextIndex = (index + 1) % STAR_OPTIONS.length;
      selectStars(STAR_OPTIONS[nextIndex][0]);
      radioRefs.current[nextIndex]?.focus();
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      const nextIndex = (index - 1 + STAR_OPTIONS.length) % STAR_OPTIONS.length;
      selectStars(STAR_OPTIONS[nextIndex][0]);
      radioRefs.current[nextIndex]?.focus();
    } else if (event.key === ' ' || event.key === 'Spacebar') {
      event.preventDefault();
      selectStars(STAR_OPTIONS[index][0]);
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (submitting) return;
    if (!stars) {
      setRatingError(productMessage('MSG01'));
      return;
    }
    setSubmitting(true);
    setRatingError('');
    setSubmitError('');
    try {
      const created = await api.submitProductRating(order.id, {
        productId: line.productId,
        rating: stars,
        comment: comment.trim()
      });
      onRated?.(line, created);
    } catch (failure) {
      if (failure?.code === 'PRODUCT_RATING_ALREADY_SUBMITTED'
        || failure?.code === 'PRODUCT_RATING_WINDOW_EXPIRED') {
        onUnavailable?.(productMessage('MSG185'));
      } else if (failure?.fields?.rating === 'REQUIRED') {
        setRatingError(productMessage('MSG01'));
      } else {
        setSubmitError(productErrorText(failure));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={() => { if (!submitting) onClose?.(); }}
      title="Đánh giá sản phẩm"
      dismissible={!submitting}
      className="pwc-rate-dialog"
      footer={<>
        <Button type="button" variant="secondary" disabled={submitting} onClick={() => onClose?.()}>
          Để sau
        </Button>
        <Button type="submit" form={formId} loading={submitting}>
          Gửi đánh giá
        </Button>
      </>}
    >
      <form id={formId} onSubmit={handleSubmit} noValidate>
        <div className="pwc-rate-product-summary">
          <ProductPhoto product={{ name: line.productName, photos: line.productPhoto ? [line.productPhoto] : [] }} size="thumb" />
          <div className="pwc-rate-product-meta">
            <strong>{line.productName}</strong>
            <p className="pwc-shop-hint">Mã đơn: {order.code}</p>
            {receivedLabel && <p className="pwc-shop-hint">Ngày nhận đơn: {receivedLabel}</p>}
          </div>
        </div>

        <fieldset className="pwc-rate-fieldset">
          <legend className="pwc-shop-label">Mức hài lòng <span aria-hidden="true">*</span></legend>
          <div className="pwc-rate-star-picker" role="radiogroup" aria-label="Mức hài lòng" aria-required="true">
            {STAR_OPTIONS.map(([value, label], index) => {
              const active = value <= stars;
              return (
                <label
                  key={value}
                  className={`pwc-rate-star-option${active ? ' is-selected' : ''}${submitting ? ' is-disabled' : ''}`}
                >
                  <input
                    ref={(node) => { radioRefs.current[index] = node; }}
                    type="radio"
                    name={radioName}
                    value={String(value)}
                    checked={stars === value}
                    required
                    disabled={submitting}
                    className="pwc-rate-star-input"
                    onChange={() => selectStars(value)}
                    onKeyDown={(event) => handleStarKeyDown(event, index)}
                  />
                  <Star size={26} aria-hidden="true" className={`pwc-rating-star ${active ? 'is-filled' : 'is-empty'}`} />
                  <span className="pwc-visually-hidden">{label}</span>
                </label>
              );
            })}
            {stars > 0 && <span className="pwc-rate-star-text">{stars}/5 sao</span>}
          </div>
          {ratingError && <p className="pwc-rate-field-error" role="alert">{ratingError}</p>}
        </fieldset>

        <div className="pwc-rate-comment-block">
          <label htmlFor="rate-product-comment" className="pwc-shop-label">Nhận xét (không bắt buộc)</label>
          <textarea
            id="rate-product-comment"
            className="pwc-shop-field pwc-rate-textarea"
            rows={4}
            maxLength={MAX_COMMENT}
            value={comment}
            disabled={submitting}
            placeholder="Chia sẻ trải nghiệm của bạn về sản phẩm…"
            onChange={(event) => setComment(event.target.value.slice(0, MAX_COMMENT))}
          />
          <p className="pwc-shop-hint pwc-rate-counter">{comment.length}/{MAX_COMMENT} ký tự</p>
        </div>

        <div className="pwc-shop-note pwc-rate-notes">
          <ul>
            <li>Mỗi sản phẩm trong đơn chỉ được đánh giá một lần và không thể chỉnh sửa sau khi gửi.</li>
            {deadlineLabel && <li>Ngày cuối được đánh giá: <strong>{deadlineLabel}</strong>.</li>}
            <li>Đánh giá của bạn sẽ hiển thị trên trang sản phẩm kèm tên rút gọn.</li>
          </ul>
        </div>

        {submitError && <p className="pwc-shop-alert pwc-shop-alert--error" role="alert" style={{ marginTop: '.75rem', marginBottom: 0 }}>{submitError}</p>}
      </form>
    </Dialog>
  );
}
