import { useEffect, useRef } from 'react';
import { Button } from '../../../components/ui/index.js';
import {
  RANKING_STATUS_LABELS,
  employmentLabel,
  formatSafeTime,
  formatScore,
  unavailableReasonLabel
} from '../../../utils/dispatch-format.js';

const timeFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  hour: '2-digit',
  minute: '2-digit',
  day: '2-digit',
  month: '2-digit'
});

const FOCUSABLE_SELECTOR = [
  'button:not(:disabled)',
  '[href]',
  'input:not(:disabled)',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  '[tabindex]:not([tabindex="-1"])'
].join(', ');

function DirectAssignConfirmDialog({ candidate, row, busy, onCancel, onConfirm }) {
  const dialogRef = useRef(null);
  const busyRef = useRef(busy);
  const onCancelRef = useRef(onCancel);
  busyRef.current = busy;
  onCancelRef.current = onCancel;

  useEffect(() => {
    const previousFocus = typeof document.activeElement?.focus === 'function' ? document.activeElement : null;
    const dialog = dialogRef.current;
    if (dialog) {
      if (typeof dialog.showModal === 'function') {
        try {
          if (!dialog.open) dialog.showModal();
        } catch {
          dialog.setAttribute('open', '');
        }
      } else {
        dialog.setAttribute('open', '');
      }
      const firstFocusable = dialog.querySelector(FOCUSABLE_SELECTOR);
      if (typeof firstFocusable?.focus === 'function') firstFocusable.focus();
      else dialog.focus();
    }
    return () => {
      if (dialog) {
        if (typeof dialog.close === 'function' && dialog.open) {
          try {
            dialog.close();
          } catch {
            dialog.removeAttribute('open');
          }
        } else {
          dialog.removeAttribute('open');
        }
      }
      if (previousFocus && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, []);

  function handleCancel(event) {
    event.preventDefault();
    event.stopPropagation();
    if (!busyRef.current) onCancelRef.current?.();
  }

  function handleKeyDown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (!busyRef.current) onCancelRef.current?.();
      return;
    }
    if (event.key !== 'Tab' || !dialogRef.current) return;
    const focusables = [...dialogRef.current.querySelectorAll(FOCUSABLE_SELECTOR)]
      .filter(el => typeof el?.focus === 'function');
    event.preventDefault();
    event.stopPropagation();
    if (focusables.length === 0) {
      dialogRef.current.focus();
      return;
    }
    const currentIndex = focusables.indexOf(document.activeElement);
    const nextIndex = event.shiftKey
      ? (currentIndex <= 0 ? focusables.length - 1 : currentIndex - 1)
      : (currentIndex === -1 || currentIndex >= focusables.length - 1 ? 0 : currentIndex + 1);
    focusables[nextIndex].focus();
  }

  const ranking = candidate.ranking;
  const isScored = ranking?.status === 'SCORED';
  const startLabel = formatSafeTime(timeFormatter, row?.startAt);
  const endLabel = formatSafeTime(timeFormatter, row?.endAt);
  const timeRange = startLabel && endLabel ? `${startLabel} – ${endLabel}` : (startLabel || endLabel);

  return <dialog
    ref={dialogRef}
    tabIndex={-1}
    className="pwc-dialog ddw-confirm-dialog"
    role="alertdialog"
    aria-modal="true"
    aria-labelledby="ddw-direct-confirm-title"
    onCancel={handleCancel}
    onKeyDown={handleKeyDown}
  >
    <div className="ddw-confirm-card">
      <h3 id="ddw-direct-confirm-title">Xác nhận giao buổi trực tiếp</h3>
      <p>
        Hệ thống sẽ giao thẳng buổi chăm sóc này cho nhân viên đã chọn mà không gửi lời mời chờ phản hồi.
        Nếu đang có lời mời mở ở buổi này, các lời mời đó sẽ tự động đóng.
      </p>
      <dl>
        <div>
          <dt>Người chăm sóc</dt>
          <dd>{candidate.displayName ?? 'Người chăm sóc'}</dd>
        </div>
        <div>
          <dt>Hợp đồng & khung giờ</dt>
          <dd>{employmentLabel(candidate)} · Trong giờ đăng ký</dd>
        </div>
        {row?.serviceName && <div>
          <dt>Dịch vụ</dt>
          <dd>{row.serviceDisplayName || row.serviceName}</dd>
        </div>}
        {timeRange && <div>
          <dt>Thời gian</dt>
          <dd>{timeRange}</dd>
        </div>}
        <div>
          <dt>Điểm đánh giá</dt>
          <dd>
            {isScored
              ? `${formatScore(ranking.score)} / 100 (Hạng #${ranking.rank ?? '—'})`
              : `${RANKING_STATUS_LABELS[ranking?.status] ?? 'Chưa tính được'} · ${unavailableReasonLabel(ranking?.unavailableReason)}`}
          </dd>
        </div>
      </dl>
      <div className="ddw-confirm-actions">
        <Button variant="secondary" disabled={busy} onClick={onCancel}>Hủy</Button>
        <Button variant="primary" loading={busy} loadingLabel="Đang giao buổi…" onClick={onConfirm}>Xác nhận giao buổi</Button>
      </div>
    </div>
  </dialog>;
}

export function DispatchDirectAssignConfirm({ open, candidate, row, busy, onCancel, onConfirm }) {
  if (!open || !candidate) return null;
  return <DirectAssignConfirmDialog
    candidate={candidate}
    row={row}
    busy={busy}
    onCancel={onCancel}
    onConfirm={onConfirm}
  />;
}
