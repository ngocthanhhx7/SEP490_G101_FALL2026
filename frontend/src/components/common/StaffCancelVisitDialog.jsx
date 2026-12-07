import { useEffect, useId, useRef, useState } from 'react';
import { Button, Dialog } from '../ui/index.js';
import {
  STAFF_CANCEL_REASON_LABELS,
  STAFF_CANCEL_REQUIRED_MESSAGE,
  staffCancellationErrorMessage
} from '../../utils/staff-visit-cancellation.js';
import './staff-cancel-visit-dialog.css';

function formatVisitTime(startAt, endAt) {
  const start = new Date(startAt);
  if (!Number.isFinite(start.getTime())) return '';
  const dateFmt = new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Asia/Ho_Chi_Minh'
  });
  const timeFmt = new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'Asia/Ho_Chi_Minh'
  });
  const end = new Date(endAt);
  const endText = Number.isFinite(end.getTime()) ? `–${timeFmt.format(end)}` : '';
  return `${timeFmt.format(start)}${endText}, ${dateFmt.format(start)}`;
}

export function StaffCancelVisitDialog({
  open,
  visit,
  reasons = [],
  incidentId = null,
  onSubmit,
  onClose,
  onCancelled
}) {
  const reasonId = useId();
  const messageId = useId();
  const opRef = useRef(null);
  const [reasonCode, setReasonCode] = useState(reasons[0] ?? '');
  const [customerMessage, setCustomerMessage] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [busy, setBusy] = useState(false);

  const reasonsKey = reasons.join(',');
  useEffect(() => {
    if (!open) return;
    setReasonCode(prev => (reasons.includes(prev) ? prev : (reasons[0] ?? '')));
    setCustomerMessage('');
    setFieldError('');
    setSubmitError('');
    opRef.current = null;
  }, [open, visit?.id, reasonsKey]);

  const timeText = visit ? formatVisitTime(visit.startAt, visit.endAt) : '';
  const summaryParts = [
    visit?.bookingCode || null,
    visit?.serviceName || null,
    visit?.customerName ? `Khách: ${visit.customerName}` : null,
    timeText || null
  ].filter(Boolean);

  async function handleSubmit(event) {
    event?.preventDefault();
    if (!visit || busy) return;
    if (!reasonCode || !reasons.includes(reasonCode)) {
      setSubmitError('Lý do huỷ không phù hợp với tình trạng hiện tại của buổi.');
      return;
    }
    const trimmed = customerMessage.trim();
    if (!trimmed) {
      setFieldError(STAFF_CANCEL_REQUIRED_MESSAGE);
      return;
    }
    setFieldError('');
    setSubmitError('');
    setBusy(true);
    try {
      opRef.current ??= {
        key: globalThis.crypto.randomUUID(),
        body: {
          expectedVersion: Number.isSafeInteger(visit.version) ? visit.version : 0,
          reasonCode,
          customerMessage: trimmed,
          ...(incidentId ? { incidentId } : {})
        }
      };
      const response = await onSubmit(visit.id, opRef.current.body, opRef.current.key);
      if (response?.pending) {
        setSubmitError('Yêu cầu đang chờ máy chủ xác nhận. Hãy thử lại.');
        return;
      }
      opRef.current = null;
      onCancelled?.(response?.data ?? response);
    } catch (error) {
      const uncertain = !error?.status || error.status >= 500;
      if (!uncertain) opRef.current = null;
      if (error?.messageCode === 'MSG01' || error?.fieldErrors?.customerMessage) {
        setFieldError(STAFF_CANCEL_REQUIRED_MESSAGE);
      } else {
        setSubmitError(staffCancellationErrorMessage(error));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      className="staff-cancel-dialog-modal"
      title="Huỷ buổi chăm sóc"
      onClose={() => !busy && onClose?.()}
      dismissible={!busy}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={() => onClose?.()}>
            Quay lại
          </Button>
          <Button variant="danger" loading={busy} onClick={handleSubmit}>
            Huỷ buổi
          </Button>
        </>
      }
    >
      <form className="staff-cancel-dialog" onSubmit={handleSubmit} noValidate>
        {summaryParts.length > 0 && (
          <p className="staff-cancel-dialog__summary">{summaryParts.join(' · ')}</p>
        )}

        <label className="staff-cancel-dialog__field" htmlFor={reasonId}>
          <span>Lý do huỷ <span aria-hidden="true">*</span></span>
          <select
            id={reasonId}
            className="staff-cancel-dialog__select"
            value={reasonCode}
            disabled={busy || reasons.length === 0}
            onChange={event => {
              setReasonCode(event.target.value);
              setSubmitError('');
              opRef.current = null;
            }}
          >
            {reasons.map(code => (
              <option key={code} value={code}>
                {STAFF_CANCEL_REASON_LABELS[code] || code}
              </option>
            ))}
          </select>
        </label>

        {reasonCode === 'CANNOT_ENTER_CUSTOMER_FAULT' ? (
          <p className="staff-cancel-dialog__hint">
            Hệ thống sẽ giữ lại 30% giá buổi trước giảm giá, phần còn lại được hoàn cho khách.
          </p>
        ) : (
          <p className="staff-cancel-dialog__hint">
            Buổi chăm sóc được huỷ không tính phí và hoàn phần tiền tương ứng cho khách.
          </p>
        )}

        <label className="staff-cancel-dialog__field" htmlFor={messageId}>
          <span>Lời nhắn cho khách <span aria-hidden="true">*</span></span>
          <textarea
            id={messageId}
            className="staff-cancel-dialog__textarea"
            rows={3}
            maxLength={2000}
            value={customerMessage}
            disabled={busy}
            aria-invalid={Boolean(fieldError)}
            placeholder="Nhập lý do và thông tin gửi tới khách hàng"
            onChange={event => {
              setCustomerMessage(event.target.value);
              if (fieldError) setFieldError('');
              if (submitError) setSubmitError('');
              opRef.current = null;
            }}
          />
        </label>
        {fieldError && (
          <p className="staff-cancel-dialog__error" role="alert">
            {fieldError}
          </p>
        )}
        {submitError && (
          <p className="staff-cancel-dialog__error" role="alert">
            {submitError}
          </p>
        )}
      </form>
    </Dialog>
  );
}
