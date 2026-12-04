import { useRef, useState } from 'react';
import { Star } from 'lucide-react';
import { Button } from '../../components/ui/index.js';
import { RATING_SAVED } from '../../constants/booking-messages.js';
import './visit-rating.css';

const dayLabel = value => new Date(value).toLocaleDateString('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric'
});
const labels = ['Chọn mức độ hài lòng', 'Rất không hài lòng', 'Không hài lòng', 'Bình thường', 'Hài lòng', 'Rất hài lòng'];

export function VerifiedVisitRating({ api, visit, bookingVisits, deadline, onSaved, onAlreadyRated, onBusyChange }) {
  const [rating, setRating] = useState(0), [comment, setComment] = useState(''), [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''), [saved, setSaved] = useState(false), [uncertain, setUncertain] = useState(false);
  const attempt = useRef(null), locked = useRef(false);
  const rows = bookingVisits?.length ? bookingVisits : [visit];
  const services = [...new Set(rows.map(row => row.serviceName).filter(Boolean))];
  const starts = rows.map(row => Date.parse(row.startAt)).filter(Number.isFinite);
  const ends = rows.map(row => Date.parse(row.endAt ?? row.startAt)).filter(Number.isFinite);
  const first = starts.length ? dayLabel(Math.min(...starts)) : null;
  const last = ends.length ? dayLabel(Math.max(...ends)) : null;
  async function submit(event) {
    event.preventDefault(); if (locked.current) return;
    if (!rating) { setMessage('Vui lòng chọn mức độ hài lòng.'); return; }
    if (!uncertain) attempt.current = { rating, comment, expectedVersion: visit.version, key: globalThis.crypto.randomUUID() };
    locked.current = true; setBusy(true); onBusyChange?.(true); setMessage('');
    try {
      const { key, ...body } = attempt.current;
      await api.rateVisit(visit.id, body, key); setSaved(true); setUncertain(false); setMessage(RATING_SAVED); onSaved?.();
    } catch (error) {
      setUncertain(['NETWORK_ERROR', 'TIMEOUT', 'HTTP_ERROR', 'COMMAND_PENDING', 'INVALID_RESPONSE', 'ABORTED'].includes(error.code) || error.status >= 500);
      if (error.code === 'REVIEW_ALREADY_EXISTS') { setSaved(true); setMessage('Bạn đã đánh giá người chăm sóc này trong lịch đặt.'); onAlreadyRated?.(); }
      else if (['RATING_WINDOW_EXPIRED', 'REVIEW_WINDOW_EXPIRED'].includes(error.code)) setMessage('Đã quá 7 ngày kể từ khi lịch đặt kết thúc.');
      else setMessage('Chưa ghi nhận được đánh giá. Đơn cần hoàn tất và có nguồn xác minh buổi chăm sóc.');
    } finally { locked.current = false; setBusy(false); onBusyChange?.(false); }
  }
  return <form className="pwc-visit-rating pwc-uc87-rating" onSubmit={submit} aria-label={`Đánh giá người chăm sóc ${visit.sitterName ?? visit.id}`}>
    <div className="pwc-uc87-summary">
      <h4>Đánh giá {visit.sitterName ?? 'người chăm sóc'}</h4>
      {Number.isSafeInteger(visit.finishedCount) && <p>Đã hoàn thành {visit.finishedCount} buổi chăm sóc</p>}
      {services.length > 0 && <p><strong>Dịch vụ:</strong> {services.join(', ')}</p>}
      {first && last && <p><strong>Thời gian:</strong> {first === last ? first : `${first} – ${last}`}</p>}
      {deadline && <p><strong>Hạn đánh giá:</strong> {new Date(deadline).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' })}</p>}
    </div>
    {!saved && <><fieldset className="pwc-uc87-stars" disabled={busy || uncertain}><legend>Mức hài lòng *</legend>
      <div className="pwc-uc87-star-row">
        {[1, 2, 3, 4, 5].map(value => <label key={value}>
          <input type="radio" name="rating" aria-label={`${value} sao`} checked={rating === value}
            onChange={() => { setRating(value); setMessage(''); }} />
          <Star size={30} aria-hidden="true" className={value <= rating ? 'is-selected' : ''} />
        </label>)}
      </div><p className="pwc-uc87-rating-label">{labels[rating]}</p>
    </fieldset>
      <label>Nhận xét (không bắt buộc)<textarea value={comment} disabled={busy || uncertain} maxLength={2000}
        placeholder="Chia sẻ trải nghiệm chăm sóc thú cưng của bạn..." rows={3} onChange={event => setComment(event.target.value)} /></label>
      <p className="pwc-uc87-note">Bạn chỉ có thể đánh giá mỗi người chăm sóc một lần cho mỗi lịch đặt. Điểm đánh giá hiển thị trên hồ sơ và danh sách người chăm sóc.</p>
      <Button type="submit" disabled={busy}><Star size={16} />{uncertain ? 'Kiểm tra lại đánh giá' : 'Gửi đánh giá'}</Button></>}
    {message && <p role="status">{message}</p>}
  </form>;
}
