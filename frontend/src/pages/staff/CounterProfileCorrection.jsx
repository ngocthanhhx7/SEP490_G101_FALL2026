import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useSession } from '../../contexts/SessionContext.jsx';
import { createApiClient } from '../../services/api-client.js';
import { createCounterProfileCorrectionApi } from '../../services/counter-profile-correction-api.js';
import { apiErrorFeedback } from '../../utils/api-error-feedback.js';
import { counterBookingCurrency } from '../../utils/counter-booking.js';
import { Button } from '../../components/ui/index.js';
import './counter-profile-correction.css';

const triggerLabel = 'Huỷ do lưu nhầm hồ sơ';
const decisionLabels = { PROPOSED: 'Chờ Admin duyệt', APPROVED: 'Đã duyệt', REJECTED: 'Đã từ chối' };

export function CounterProfileCorrection({ receiptId, onCorrected, refundScope }) {
  const { user, getCsrfToken } = useSession();
  const heading = useId();
  const api = useMemo(() => createCounterProfileCorrectionApi(createApiClient({ getCsrfToken }), receiptId),
    [getCsrfToken, receiptId]);
  const [record, setRecord] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const dialog = useRef(null);

  useEffect(() => {
    const controller = new globalThis.AbortController();
    api.read({ signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) { setRecord(data); setLoaded(true); }
    }).catch(error => {
      if (!controller.signal.aborted) setError(apiErrorFeedback(error));
    });
    return () => controller.abort();
  }, [api]);

  useEffect(() => {
    if (open && !dialog.current.open) dialog.current.showModal();
  }, [open]);

  async function run(action) {
    if (lock.current) return;
    lock.current = true;
    setError(''); setBusy(true);
    try { await action(); }
    catch (failure) {
      setError(failure.code === 'REFUND_CAP_EXCEEDED' && Number.isSafeInteger(failure.available)
        ? 'Số tiền không được vượt quá ' + counterBookingCurrency(failure.available) + ', phần còn lại của khoản thanh toán cho phần này.'
        : apiErrorFeedback(failure));
    }
    finally { setBusy(false); lock.current = false; }
  }

  const correct = event => {
    event.preventDefault();
    if (!reason.trim()) return;
    run(async () => {
      setRecord(await api.correct(reason.trim()));
      dialog.current.close();
      onCorrected?.();
    });
  };

  function refundCommand(part, action) {
    run(async () => {
      const proposal = await action();
      setRecord(previous => ({ ...previous, started: previous.started.map(row => row === part ? { ...row, proposal } : row) }));
      onCorrected?.();
    });
  }

  const roles = user?.roles ?? [];
  return <section className="counter-profile-correction" aria-label="Xử lý giỏ lưu nhầm hồ sơ">
    {loaded && !record && <Button type="button" onClick={() => { setReason(''); setError(''); setOpen(true); }}>
      {triggerLabel}
    </Button>}
    {record && <>
      <p role="status">Đã ẩn giỏ khỏi hồ sơ nhầm. Hoàn đã ghi nhận {counterBookingCurrency(record.refundVnd)}{refundScope ? ' cho ' + refundScope : ''}.</p>
      {record.started.length > 0 && <h3>Phần đã bắt đầu</h3>}
      {record.started.map(part => <section key={part.kind + part.id} className="counter-profile-correction__part">
        <strong>{part.label}</strong>
        {part.proposal && <p>{decisionLabels[part.proposal.status]} · {counterBookingCurrency(part.proposal.amountVnd)}</p>}
        {roles.includes('ADMIN') && part.proposal?.status === 'PROPOSED' && <div className="counter-profile-correction__actions">
          <Button disabled={busy} onClick={() => refundCommand(part, () => api.decide({ kind: part.kind, id: part.id, expectedVersion: part.proposal.version, approve: true }))}>Duyệt hoàn</Button>
          <Button disabled={busy} onClick={() => refundCommand(part, () => api.decide({ kind: part.kind, id: part.id, expectedVersion: part.proposal.version, approve: false }))}>Từ chối hoàn</Button>
        </div>}
        {roles.includes('STAFF') && part.limitVnd > 0 && (!part.proposal || part.proposal.status === 'REJECTED') &&
          <form onSubmit={event => {
            event.preventDefault();
            const amountVnd = Number(event.currentTarget.elements.amountVnd.value);
            const reason = event.currentTarget.elements.reason.value.trim();
            refundCommand(part, () => api.propose({ kind: part.kind, id: part.id, amountVnd, reason }));
          }}>
            <label>Số tiền đề xuất (₫)
              <input name="amountVnd" type="number" min="1" max={part.limitVnd} step="1" inputMode="numeric" required />
            </label>
            <label>Lý do đề xuất <textarea name="reason" required maxLength="1000" /></label>
            <Button type="submit" disabled={busy}>Gửi đề xuất cho Admin</Button>
          </form>}
      </section>)}
    </>}
    {!open && error && <p role="alert">{error}</p>}
    <dialog ref={dialog} className="counter-profile-correction__dialog" aria-labelledby={heading}
      onClose={() => setOpen(false)} onCancel={event => { if (busy) event.preventDefault(); }}>
      <form onSubmit={correct}>
        <h2 id={heading}>{triggerLabel}</h2>
        <p>Mã giỏ <code>{receiptId}</code></p>
        <p>Phần chưa bắt đầu sẽ được huỷ miễn phí và ghi hoàn. Phần đã bắt đầu tiếp tục thực hiện.</p>
        <label>Lý do <textarea value={reason} onChange={event => setReason(event.target.value)} required maxLength="1000" /></label>
        {open && error && <p role="alert">{error}</p>}
        <div className="counter-profile-correction__actions">
          <Button type="button" disabled={busy} onClick={() => dialog.current.close()}>Quay lại</Button>
          <Button type="submit" disabled={busy || !reason.trim()}>Xác nhận lưu nhầm</Button>
        </div>
      </form>
    </dialog>
  </section>;
}
