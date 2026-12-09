
import { useCallback, useId, useRef, useState } from 'react';
import { CircleAlert, Timer } from 'lucide-react';
import { Button, Dialog } from '../../components/ui/index.js';
import { MSG01 } from '../../constants/common-messages.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import { useSchedulingCommand } from '../../hooks/useSchedulingCommand.js';
import { formatWithdrawalDate, formatWithdrawalTime, VISIT_WITHDRAWAL_REASON_LABELS } from '../../constants/visit-withdrawal-messages.js';

function startsIn(startAt, serverNow) {
  const remaining = Date.parse(startAt) - Date.parse(serverNow);
  if (remaining <= 0) return 'Buổi đã tới giờ bắt đầu.';
  const minutes = Math.max(1, Math.floor(remaining / 60000));
  const hours = Math.floor(minutes / 60);
  const duration = hours ? `${hours} giờ` : `${minutes} phút`;
  return `Buổi bắt đầu sau ${duration} nữa (${formatWithdrawalDate(startAt).slice(0, 5)} lúc ${formatWithdrawalTime(startAt)}).`;
}

export function VisitWithdrawalDialog({ visitId, api, onClose, onSuccess }) {
  const formId = useId();
  const reasonSelectId = useId();
  const reasonErrorId = `${reasonSelectId}-error`;
  const reasonRef = useRef(null);
  const [reasonCode, setReasonCode] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [note, setNote] = useState('');
  const load = useCallback(({ signal }) => api.withdrawalOptions(visitId, { signal }), [api, visitId]);
  const options = useApiResource(load);
  const command = useSchedulingCommand(result => onSuccess(result.data));
  const data = options.status === 'success' ? options.data : null;
  const late = data?.mode === 'LATE';
  const locked = command.busy || command.pending;

  function submit(event) {
    event.preventDefault();
    if (!data || locked) return;
    if (!reasonCode) {
      setReasonError(MSG01);
      reasonRef.current?.focus();
      return;
    }
    setReasonError('');
    const trimmed = note.trim();
    command.execute(async key => {
      try {
        return await api.withdraw(visitId, { expectedVersion: data.version, expectedMode: data.mode,
          reasonCode, ...(trimmed ? { note: trimmed } : {}) }, key);
      } catch (error) {
        if (['WITHDRAWAL_MODE_CHANGED', 'VERSION_CONFLICT'].includes(error.code)) options.retry();
        throw error;
      }
    });
  }

  return <Dialog open title="Gửi yêu cầu rút buổi" onClose={onClose} dismissible={false} className="visit-withdrawal-dialog"
    footer={<>
      <Button variant="secondary" disabled={locked} onClick={onClose}>Quay lại</Button>
      {command.pending ? <Button loading={command.busy} onClick={command.retry}>Kiểm tra lại yêu cầu</Button>
        : <Button type="submit" form={formId} loading={command.busy} disabled={!data}>Gửi cho nhân viên</Button>}
    </>}>
    {options.status === 'loading' && <p role="status">Đang kiểm tra giờ bắt đầu…</p>}
    {!data && options.status !== 'loading' && <p role="alert">{options.code === 'WITHDRAWAL_ALREADY_REQUESTED'
      ? 'Buổi này đã có yêu cầu rút đang chờ nhân viên.' : 'Chưa tải được thông tin rút buổi. Hãy tải lại buổi chăm sóc hoặc quay về Ca làm.'}</p>}
    {data && <form id={formId} onSubmit={submit} noValidate>
      {late ? <p className="visit-withdrawal-dialog__notice visit-withdrawal-dialog__notice--late">
        <CircleAlert size={17} aria-hidden="true" />
        <span>{startsIn(data.startAt, data.serverNow)} Buổi còn dưới 12 giờ. Nếu cần xử lý gấp, hãy liên hệ điều phối.</span>
      </p> : <p className="visit-withdrawal-dialog__time"><Timer size={17} aria-hidden="true" />{startsIn(data.startAt, data.serverNow)}</p>}
      <div className="visit-withdrawal-dialog__field">
        <label htmlFor={reasonSelectId}>Lý do <span aria-hidden="true">*</span></label>
        <select
          id={reasonSelectId}
          ref={reasonRef}
          aria-required="true"
          aria-invalid={reasonError ? 'true' : undefined}
          aria-describedby={reasonError ? reasonErrorId : undefined}
          value={reasonCode}
          onChange={event => {
            setReasonCode(event.target.value);
            if (event.target.value) setReasonError('');
          }}
          disabled={locked}
        >
          <option value="">Chọn lý do</option>
          {data.reasonCodes.map(code => <option key={code} value={code}>{VISIT_WITHDRAWAL_REASON_LABELS[code]}</option>)}
        </select>
        {reasonError && <p id={reasonErrorId} role="alert" className="visit-withdrawal-dialog__field-error">{reasonError}</p>}
      </div>
      <label>Ghi chú thêm
        <textarea value={note} onChange={event => setNote(event.target.value)} disabled={locked} maxLength={1000} rows={3} />
      </label>
      <p className="visit-withdrawal-dialog__notice">Buổi vẫn thuộc lịch của bạn trong khi chờ nhân viên hoặc quản trị duyệt.</p>
    </form>}
    {command.message && <p role="alert">{command.message}</p>}
  </Dialog>;
}
