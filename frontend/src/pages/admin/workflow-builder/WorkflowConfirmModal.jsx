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
  const dialogRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (open && !dialog.open) {
      dialog.showModal();
      cancelRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
    return () => { if (dialog.open) dialog.close(); };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const cancelOnEscape = (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (!busy) onCancel();
    };
    window.addEventListener('keydown', cancelOnEscape, true);
    return () => window.removeEventListener('keydown', cancelOnEscape, true);
  }, [open, busy, onCancel]);

  return (
      <dialog
        ref={dialogRef}
        className="swb-confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        onCancel={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (!busy) onCancel();
        }}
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
      </dialog>
  );
}
