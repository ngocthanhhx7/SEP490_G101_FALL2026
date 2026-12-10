import { useEffect, useState } from 'react';
import { formatVietnamShortDateTime } from '../../utils/grooming-staff-format.js';

export function PetGroomingNotesHistory({
  appointmentId,
  petId,
  initialNotes = [],
  totalCount,
  loadNotesPage,
  heading = null,
  wrapperClassName = '',
  listClassName = '',
  badgeClassName = '',
  buttonClassName = ''
}) {
  const safeInitial = Array.isArray(initialNotes) ? initialNotes : [];
  const effectiveInitialTotal = Number.isSafeInteger(totalCount) ? totalCount : safeInitial.length;
  const [expanded, setExpanded] = useState(false);
  const [pagesNotes, setPagesNotes] = useState([]);
  const [loadedPage, setLoadedPage] = useState(0);
  const [total, setTotal] = useState(effectiveInitialTotal);
  const [hasMore, setHasMore] = useState(effectiveInitialTotal > safeInitial.length);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const initialSignature = `${appointmentId ?? ''}:${petId ?? ''}:${effectiveInitialTotal}:${safeInitial[0]?.createdAt ?? ''}:${safeInitial[0]?.text ?? ''}`;

  useEffect(() => {
    setExpanded(false);
    setPagesNotes([]);
    setLoadedPage(0);
    setTotal(effectiveInitialTotal);
    setHasMore(effectiveInitialTotal > safeInitial.length);
    setLoading(false);
    setError('');
  }, [initialSignature, effectiveInitialTotal, safeInitial.length]);

  const displayed = expanded ? pagesNotes : safeInitial;
  const canLoadMore = typeof loadNotesPage === 'function'
    && (expanded ? hasMore : effectiveInitialTotal > safeInitial.length);

  if (!displayed.length && !canLoadMore) return null;

  async function handleLoadMore() {
    if (loading || typeof loadNotesPage !== 'function') return;
    const nextPage = expanded ? loadedPage + 1 : 1;
    setLoading(true);
    setError('');
    try {
      const data = await loadNotesPage(appointmentId, petId, { page: nextPage, limit: 20 });
      const fetched = Array.isArray(data?.items) ? data.items : [];
      const nextTotal = Number.isSafeInteger(data?.total) ? data.total : total;
      setPagesNotes(current => (nextPage === 1 ? fetched : [...current, ...fetched]));
      setExpanded(true);
      setLoadedPage(nextPage);
      setTotal(nextTotal);
      setHasMore(Boolean(data?.hasMore));
    } catch {
      setError('Chưa tải thêm được ghi chú. Vui lòng thử lại.');
    } finally {
      setLoading(false);
    }
  }

  return <div className={wrapperClassName || undefined}>
    {heading && <strong>{heading}</strong>}
    {displayed.length > 0 && <ul className={listClassName || undefined}>
      {displayed.map((note, idx) => (
        <li key={`${note.createdAt ?? idx}-${idx}`}>
          {note.kind === 'SAFETY_STOP' && (
            <span className={badgeClassName || undefined}>Dừng an toàn</span>
          )}
          <span>{note.text}</span>
          {note.createdAt && <small> · {formatVietnamShortDateTime(note.createdAt)}</small>}
        </li>
      ))}
    </ul>}
    {error && <p role="alert" className="staff-grooming__field-error">{error}</p>}
    {canLoadMore && <div>
      <button
        type="button"
        className={buttonClassName || undefined}
        disabled={loading}
        onClick={handleLoadMore}>
        {loading ? 'Đang tải ghi chú…' : 'Xem thêm ghi chú'}
      </button>
    </div>}
  </div>;
}
