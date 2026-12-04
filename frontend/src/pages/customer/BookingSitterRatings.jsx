import { useState } from 'react';
import { Star, UserRound } from 'lucide-react';
import { Button, Dialog, Toast } from '../../components/ui/index.js';
import { RATING_SAVED } from '../../constants/booking-messages.js';
import { VerifiedVisitRating } from './VerifiedVisitRating.jsx';

// GBR-48: one rating for each pet sitter who finished a visit of the booking,
// until the rating deadline that the server returns for an ended booking.
export function BookingSitterRatings({ api, booking }) {
  const [open, setOpen] = useState(null), [rated, setRated] = useState([]), [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const deadline = booking.ratingDeadlineAt;
  if (!deadline || !Number.isFinite(Date.parse(deadline)) || new Date() > new Date(deadline)) return null;
  const finished = booking.ratingSitterVisits ?? (booking.careShifts ?? []).filter(row => row.sitterId && row.state === 'COMPLETED');
  const grouped = new Map();
  for (const row of finished) {
    if (!row.sitterId) continue;
    const visits = grouped.get(row.sitterId) ?? [];
    visits.push(row);
    grouped.set(row.sitterId, visits);
  }
  const waiting = [...grouped.values()].map(rows => ({
    ...rows.at(-1), finishedCount: new Set(rows.map(row => row.customerVisitId ?? row.id)).size
  }))
    .filter(row => !booking.ratedSitterIds?.includes(row.sitterId) && !rated.includes(row.sitterId));
  if (!waiting.length && !notice) return null;
  function finish(message) {
    setRated(current => [...current, open.sitterId]); setOpen(null); setNotice(message);
  }
  return <section className="pwc-uc87-panel" aria-label="Đánh giá sau lịch đặt">
    {waiting.length > 0 && <><header className="pwc-uc87-panel-header">
      <h3>Đánh giá người chăm sóc</h3>
      <p>Chia sẻ trải nghiệm của bạn sau khi lịch chăm sóc kết thúc.</p>
      <p className="pwc-uc87-deadline">Hạn đánh giá: {new Date(deadline).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</p>
    </header><ul className="pwc-uc87-sitters">
      {waiting.map(row => <li key={row.sitterId}>
        <span className="pwc-uc87-avatar"><UserRound size={22} aria-hidden="true" /></span>
        <div className="pwc-uc87-sitter-info"><strong>{row.sitterName ?? 'Người chăm sóc'}</strong><span>{row.finishedCount} buổi đã hoàn thành</span></div>
        <Button type="button" aria-label={`Đánh giá người chăm sóc${row.sitterName ? `: ${row.sitterName}` : ''}`} onClick={() => setOpen(row)}><Star size={16} aria-hidden="true" />Đánh giá</Button>
      </li>)}
    </ul></>}
    <Toast message={notice} onClose={() => setNotice('')} />
    <Dialog open={Boolean(open)} onClose={() => { if (!busy) setOpen(null); }} dismissible={!busy} title="Đánh giá người chăm sóc" closeLabel="Để sau" className="pwc-rating-dialog">
      {open && <VerifiedVisitRating key={open.sitterId} api={api} visit={open} bookingVisits={booking.visits} deadline={deadline}
        onBusyChange={setBusy} onSaved={() => finish(RATING_SAVED)} onAlreadyRated={() => finish('Bạn đã đánh giá người chăm sóc này trong lịch đặt.')} />}
    </Dialog>
  </section>;
}
