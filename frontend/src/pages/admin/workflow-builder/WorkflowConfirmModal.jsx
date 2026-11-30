import { useEffect, useId, useRef } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '../../../components/ui/index.js';

export function WorkflowConfirmModal({
  open,
  title,
  description,
  details = [],
  confirmLabel = 'Xác nhận',
  cancelLabel = 'Hủy',
  intent = 'primary',
  busy = false,
  onConfirm,
  onCancel
}) {
  const titleId = useId();
  const descId = useId();
  const cancelRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    cancelRef.current?.focus();
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div className="swb-confirm-backdrop" role="presentation">
      <div
        className="swb-confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
      >
        <div className="swb-confirm-head">
          {intent === 'danger' && (
            <span className="swb-confirm-icon swb-confirm-icon--danger" aria-hidden="true">
              <AlertTriangle size={20} />
            </span>
          )}
          <h3 id={titleId}>{title}</h3>
        </div>
        {description && (
          <p id={descId} className="swb-confirm-desc">
            {description}
          </p>
        )}
        {details.length > 0 && (
          <ul className="swb-confirm-list">
            {details.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
        )}
        <div className="swb-confirm-actions">
          <Button ref={cancelRef} variant="ghost" disabled={busy} onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button variant={intent === 'danger' ? 'danger' : 'primary'} loading={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
