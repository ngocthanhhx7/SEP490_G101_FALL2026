import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CircleAlert } from 'lucide-react';
import { Button, Dialog } from '../../components/ui/index.js';
import { VisitEvidencePreview } from '../../components/common/VisitEvidencePreview.jsx';
import { useApiResource } from '../../hooks/useApiResource.js';
import { useSchedulingCommand } from '../../hooks/useSchedulingCommand.js';
import {
  CLOSURE_ERROR_MESSAGES,
  CLOSURE_REASON_MAX_LENGTH,
  formatBookingRef,
  formatClosureDateTime,
  formatClosureSlot,
  parseVietnamDateTimeInput
} from '../../utils/visit-closure-format.js';
import './visit-closure.css';

function checklistStatusLabel(status) {
  if (status === 'DONE' || status === 'COMPLETED') return { text: 'Đã làm', tone: 'done' };
  if (status === 'SKIPPED') return { text: 'Bỏ qua', tone: 'skipped' };
  return { text: 'Chưa hoàn thành', tone: 'pending' };
}

export function CloseVisitDialog({ visitId, api, onClose, onClosed, canVerify = false }) {
  const formId = useId();
  const actualEndRef = useRef(null);
  const [reason, setReason] = useState(''), [touched, setTouched] = useState(false);
  const [adminMode, setAdminMode] = useState(null);
  const [actualEnd, setActualEnd] = useState(''), [adminError, setAdminError] = useState(null);
  const load = useCallback(({ signal }) => api.closureDetails(visitId, { signal }), [api, visitId]);
  const details = useApiResource(load), command = useSchedulingCommand(result => onClosed(result.data));
  const data = details.status === 'success' ? details.data : null;
  const review = data?.state === 'STAFF_CLOSED', verify = review && canVerify && !data.verification;
  const locked = command.busy || command.pending;
  const checklist = Array.isArray(data?.checklist) ? data.checklist : [];

  useEffect(() => {
    if (adminMode === 'SERVICE_PERFORMED') actualEndRef.current?.focus();
  }, [adminMode]);

  function submitStaffClose(event) {
    event.preventDefault();
    setTouched(true);
    if (!data || locked || review || !reason.trim()) return;
    const body = { expectedVersion: data.version, reason: reason.trim() };
    command.execute(key => api.closeVisit(visitId, body, key));
  }

  function submitWorkDone(event) {
    event.preventDefault();
    if (!data || locked || !verify) return;
    const parsedIso = parseVietnamDateTimeInput(actualEnd);
    if (!parsedIso) {
      setAdminError('Nhập giờ kết thúc thực tế theo định dạng dd/MM/yyyy HH:mm.');
      return;
    }
    const checkInMs = data.checkInAt ? Date.parse(data.checkInAt) : Number.NaN;
    if (Number.isFinite(checkInMs) && Date.parse(parsedIso) < checkInMs) {
      setAdminError('Giờ kết thúc thực tế không được trước giờ check-in.');
      return;
    }
    if (Number.isFinite(checkInMs) && Date.parse(parsedIso) - checkInMs > 86400000) {
      setAdminError('Giờ kết thúc thực tế không được quá 24 giờ sau giờ check-in.');
      return;
    }
    setAdminError(null);
    const body = { expectedVersion: data.version, outcome: 'SERVICE_PERFORMED', actualEndedAt: parsedIso };
    command.execute(key => api.verifyClosure(visitId, body, key));
  }

  function submitNotDone() {
    if (!data || locked || !verify) return;
    setAdminMode(null);
    setAdminError(null);
    const body = { expectedVersion: data.version, outcome: 'NO_SERVICE' };
    command.execute(key => api.verifyClosure(visitId, body, key));
  }

  function handleWorkDoneClick() {
    if (!data || locked || !verify) return;
    if (adminMode !== 'SERVICE_PERFORMED') {
      setAdminMode('SERVICE_PERFORMED');
      setAdminError(null);
    }
  }

  return <Dialog open title={review ? 'Đối chiếu buổi đã đóng' : 'Đóng buổi chưa check-out'} onClose={onClose} dismissible={false} className="visit-closure-dialog"
    footer={<>
      <Button variant="secondary" disabled={command.busy} onClick={onClose}>Quay lại</Button>
      {command.pending ? <Button loading={command.busy} onClick={command.retry}>Kiểm tra lại yêu cầu</Button>
        : verify ? <>
          <Button type="button" variant="secondary" className="visit-closure-dialog__not-done" disabled={!data || locked} onClick={submitNotDone}>Không làm</Button>
          {adminMode === 'SERVICE_PERFORMED'
            ? <Button type="submit" form={formId} loading={command.busy} disabled={!data || locked} aria-pressed="true">Đã làm</Button>
            : <Button type="button" loading={command.busy} disabled={!data || locked} aria-pressed="false" onClick={handleWorkDoneClick}>Đã làm</Button>}
        </>
          : !review && <Button type="submit" form={formId} loading={command.busy} disabled={!data}>Đóng buổi</Button>}
    </>}>
    {details.status === 'loading' && <p role="status">Đang tải thông tin buổi…</p>}
    {!data && details.status !== 'loading' && <p role="alert">{CLOSURE_ERROR_MESSAGES[details.code] ?? 'Chưa tải được thông tin buổi.'}</p>}
    {data && <form id={formId} onSubmit={verify ? submitWorkDone : submitStaffClose} noValidate>
      <dl className="visit-closure-dialog__facts">
        <div><dt>Buổi</dt><dd>{`${formatBookingRef(data)} · ${formatClosureSlot(data.startAt, data.endAt)}`}</dd></div>
        <div><dt>Người chăm sóc</dt><dd>{data.sitterName ?? 'Chưa rõ'}</dd></div>
        <div><dt>Check-in</dt><dd>{data.checkInAt ? formatClosureDateTime(data.checkInAt) : 'Chưa ghi nhận'}</dd></div>
        {data.closure?.reason && <div><dt>Lý do đóng buổi</dt><dd>{data.closure.reason}</dd></div>}
      </dl>

      <section className="visit-closure-dialog__evidence" aria-label="Bằng chứng buổi chăm sóc">
        <div className="visit-closure-dialog__evidence-block">
          <h3>Ảnh check-in</h3>
          {data.checkInPhotoMediaId && typeof api.readEvidence === 'function'
            ? <VisitEvidencePreview mediaId={data.checkInPhotoMediaId} read={api.readEvidence} label="Ảnh check-in" />
            : !data.hasCheckInPhoto
              ? <p className="visit-closure-dialog__empty-evidence">Không có ảnh check-in</p>
              : <p className="visit-closure-dialog__empty-evidence">Có ảnh check-in</p>}
        </div>
        <div className="visit-closure-dialog__evidence-block">
          <h3>Checklist đã lưu</h3>
          {checklist.length > 0
            ? <ul className="visit-closure-dialog__checklist">
              {checklist.map(item => {
                const status = checklistStatusLabel(item.status);
                return <li key={item.itemId}>
                  <div className="visit-closure-dialog__checklist-head">
                    <span>{item.label}</span>
                    <span className={`visit-closure-dialog__checklist-status is-${status.tone}`}>{status.text}</span>
                  </div>
                  {item.reason && <p className="visit-closure-dialog__checklist-reason">Lý do: {item.reason}</p>}
                </li>;
              })}
            </ul>
            : <p className="visit-closure-dialog__empty-evidence">Chưa lưu checklist</p>}
        </div>
      </section>

      <p className="visit-closure-dialog__notice"><CircleAlert size={17} aria-hidden="true" />
        <span>{data.verification ? 'Buổi đã được quản trị đối chiếu.' : verify
          ? 'Buổi đang chờ quản trị xác minh. Chọn Đã làm để nhập giờ kết thúc thực tế và tính công người chăm sóc, hoặc Không làm để ghi khoản hoàn đủ cho buổi đã trả và không tính công.'
          : review
            ? 'Buổi đang chờ quản trị xác minh. Khi xác nhận Không làm, hệ thống ghi khoản hoàn cho buổi đã trả để kế toán xử lý.'
            : 'Đóng buổi để chuyển sang chờ quản trị đối chiếu. Ảnh check-in không thay thế bằng chứng kết thúc; chưa tự ghi nhận công, miễn phí hoặc hoàn tiền.'}</span>
      </p>

      {verify && adminMode === 'SERVICE_PERFORMED' && <div className="visit-closure-dialog__actual-end">
        <label htmlFor={`${formId}-actual-end`}>Giờ kết thúc thực tế (giờ Việt Nam) <span aria-hidden="true">*</span></label>
        <input
          id={`${formId}-actual-end`}
          ref={actualEndRef}
          type="text"
          inputMode="numeric"
          placeholder="dd/MM/yyyy HH:mm"
          value={actualEnd}
          disabled={locked}
          aria-required="true"
          aria-invalid={adminError ? 'true' : undefined}
          onChange={event => { setActualEnd(event.target.value); if (adminError) setAdminError(null); }}
        />
        <p className="visit-closure-dialog__hint">Nhập theo định dạng dd/MM/yyyy HH:mm, không trước giờ check-in.</p>
      </div>}
      {verify && adminError && <p role="alert" className="visit-closure-dialog__error">{adminError}</p>}

      {!review && <label>Lý do <span aria-hidden="true">*</span>
        <textarea value={reason} rows={3} maxLength={CLOSURE_REASON_MAX_LENGTH} disabled={locked}
          aria-required="true" aria-invalid={touched && !reason.trim() ? 'true' : undefined} onChange={event => setReason(event.target.value)} />
      </label>}
      {!review && touched && !reason.trim() && <p role="alert" className="visit-closure-dialog__error">Nhập lý do đóng buổi.</p>}
    </form>}
    {command.message && <p role="status" className="visit-closure-dialog__error">{command.message}</p>}
  </Dialog>;
}
