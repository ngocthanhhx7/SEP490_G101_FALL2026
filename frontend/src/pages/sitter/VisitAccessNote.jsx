import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/ui/index.js';
import { formatVietnamTimeDate } from '../../utils/calendar-date.js';

export function VisitAccessNote({ api, visitId, careData, nowMs, startAt, handoverPending, checkOutAt }) {
  const [result, setResult] = useState(null);
  const [, setTick] = useState(0);
  const clockRef = useRef(null);
  const grantRef = useRef(null);
  const requestRef = useRef(null);
  const serverMs = Date.parse(careData?.serverNow ?? '');
  const clockKey = Number.isFinite(serverMs) ? careData.serverNow : nowMs;
  if (!clockRef.current || clockRef.current.key !== clockKey) {
    clockRef.current = { key: clockKey, nowMs: Number.isFinite(serverMs) ? serverMs : nowMs, capturedAt: Date.now() };
  }
  const currentTime = clockRef.current.nowMs + Math.max(0, Date.now() - clockRef.current.capturedAt);
  const startMs = Date.parse(startAt ?? '');
  const opensAt = careData?.accessOpensAt ?? (Number.isFinite(startMs) ? new Date(startMs - 3600000).toISOString() : null);
  const opensMs = Date.parse(opensAt ?? '');
  const expiresMs = Date.parse(careData?.accessExpiresAt ?? '');
  const pendingHandover = handoverPending === true || careData?.code === 'HANDOVER_REQUIRED';
  const closed = Boolean(checkOutAt) || (Number.isFinite(expiresMs) && currentTime >= expiresMs);
  const future = Number.isFinite(opensMs) && currentTime < opensMs;
  const permitted = !pendingHandover && !closed && !future && careData?.status === 'success';
  const grantKey = JSON.stringify([visitId, careData?.version, careData?.instructionVersion, opensAt,
    careData?.accessExpiresAt, pendingHandover, closed, future, permitted]);
  grantRef.current = { key: grantKey, permitted };
  const activeResult = result?.key === grantKey ? result : null;
  const noteExpiresMs = Date.parse(activeResult?.data?.expiresAt ?? '');
  const noteExpired = Number.isFinite(noteExpiresMs) && currentTime >= noteExpiresMs;

  useEffect(() => {
    const boundaries = [opensMs, expiresMs, noteExpiresMs].filter(value => Number.isFinite(value) && value > currentTime);
    if (!boundaries.length) return undefined;
    const timer = globalThis.setTimeout(() => setTick(value => value + 1), Math.min(2147483647, Math.min(...boundaries) - currentTime));
    return () => globalThis.clearTimeout(timer);
  }, [currentTime, opensMs, expiresMs, noteExpiresMs]);

  useEffect(() => {
    setResult(null);
    return () => {
      requestRef.current?.abort();
      requestRef.current = null;
    };
  }, [grantKey]);

  async function openNotes() {
    if (!permitted || requestRef.current || typeof api.accessNotes !== 'function') return;
    const controller = new AbortController();
    requestRef.current = controller;
    setResult({ key: grantKey, loading: true });
    const stillPermitted = () => !controller.signal.aborted && grantRef.current?.permitted && grantRef.current?.key === grantKey;
    try {
      const response = await api.accessNotes(visitId, { signal: controller.signal });
      if (stillPermitted()) setResult({ key: grantKey, data: response.data });
    } catch (error) {
      if (stillPermitted()) setResult({ key: grantKey, code: error.code ?? 'UNAVAILABLE' });
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
    }
  }

  let content;
  if (pendingHandover || activeResult?.code === 'HANDOVER_REQUIRED') {
    content = (
      <>
        <p>Cần xác nhận bàn giao trước khi xem ghi chú vào nhà.</p>
        {handoverPending !== true && (
          <Link className="pwc-button pwc-button--secondary" to={'/sitter/visits/' + visitId + '/handover'}>
            Xác nhận bàn giao
          </Link>
        )}
      </>
    );
  } else if (closed || noteExpired || (activeResult?.code === 'ACCESS_WINDOW_CLOSED' && currentTime >= startMs)) {
    content = <p>Ghi chú vào nhà đã đóng sau khi check-out.</p>;
  } else if (future || activeResult?.code === 'ACCESS_WINDOW_CLOSED') {
    content = <p>Ghi chú vào nhà mở lúc {formatVietnamTimeDate(opensAt)} (giờ Việt Nam).</p>;
  } else if (activeResult?.data) {
    content = <p className="sitter-visit-access__note">{activeResult.data.privateAccessNotes?.trim() ? activeResult.data.privateAccessNotes : 'Khách chưa để lại ghi chú vào nhà.'}</p>;
  } else if (activeResult?.code || (careData && careData.status !== 'success')) {
    content = <><p role="alert">Chưa mở được ghi chú vào nhà.</p><Button variant="secondary" onClick={permitted ? openNotes : careData?.retry}>Thử lại</Button></>;
  } else if (permitted) {
    content = <Button variant="secondary" onClick={openNotes} disabled={activeResult?.loading === true}>{activeResult?.loading ? 'Đang mở ghi chú vào nhà…' : 'Xem ghi chú vào nhà'}</Button>;
  } else {
    content = <p role="status">Đang tải thông tin ghi chú vào nhà…</p>;
  }

  return <section className="sitter-visit-access" aria-label="Ghi chú vào nhà"><h2>Ghi chú vào nhà</h2>{content}</section>;
}
