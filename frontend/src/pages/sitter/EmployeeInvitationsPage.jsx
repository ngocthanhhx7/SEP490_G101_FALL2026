import { usePhoneApp } from '../../hooks/usePhoneApp.js';
import { Link } from 'react-router-dom';
import { CursorPagination } from '../../components/ui/Pagination.jsx';
import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Check, ChevronRight, ClipboardList, RefreshCw } from 'lucide-react';
import { useApiResource } from '../../hooks/useApiResource.js';
import { useSchedulingCommand } from '../../hooks/useSchedulingCommand.js';
import { Button, Dialog, Toast } from '../../components/ui/index.js';
import { VISIT_OFFER_MESSAGES } from '../../constants/visit-offer-messages.js';
import { OperationsTable, OperationsBadge } from '../../components/common/OperationsWorkspace.jsx';
import { googleMapsDirections } from '../../utils/maps.js';
import { sitterAreaLabel } from '../../utils/sitter-area-label.js';
import {
  formatOfferRemaining,
  hasPreviouslyCaredPet,
  isOfferUrgent,
  PREVIOUSLY_CARED_PET_LABEL
} from '../../utils/sitter-offer-format.js';
import { VisitTravel } from '../../components/common/VisitTravel.jsx';
import { AssignedCare } from './AssignedCare.jsx';
import { VisitWithdrawalDialog } from './VisitWithdrawalDialog.jsx';
import {
  OFFER_DECLINE_MESSAGES,
  VISIT_WITHDRAWAL_MESSAGES,
  VISIT_WITHDRAWAL_REASON_CODES,
  VISIT_WITHDRAWAL_REASON_LABELS
} from '../../constants/visit-withdrawal-messages.js';
import { VisitExecution } from './VisitExecution.jsx';
import { CompactEmpty, CompactRow } from '../../components/common/CompactSurface.jsx';
import '../../styles/employee-scheduling.css';
import './sitter-workspace.css';
const time = value => new Date(value).toLocaleString('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit'
});
const ACCEPT_OFFER_UNAVAILABLE_CODES = new Set([
  'VISIT_ALREADY_ASSIGNED',
  'OFFER_EXPIRED',
  'OFFER_NOT_PENDING',
  'OFFER_REVOKED',
  'SLOT_UNAVAILABLE',
  'CONFIRMED_VISIT_CONFLICT',
  'TRAVEL_TIME_CONFLICT'
]);

const states = {
  PENDING: 'Chờ phản hồi',
  ACCEPTED: 'Đã nhận',
  DECLINED: 'Đã từ chối',
  EXPIRED: 'Hết hạn',
  REVOKED: 'Đã thu hồi',
  ASSIGNED: 'Đã nhận ca',
  IN_PROGRESS: 'Đang chăm sóc',
  COMPLETED: 'Đã xong',
  CANCELLED: 'Đã hủy'
};
const title = row => `${row.serviceName || 'Ca chăm sóc'}${row.pets?.length ? ' cho ' + row.pets.map(pet => pet.name).filter(Boolean).join(', ') : ''}`;
export function EmployeeInvitationsPage({
  api, initialVisitId, initialOfferId, onCloseOffer
}) {
  const [offerPages, setOfferPages] = useState([]),
    [assignmentPages, setAssignmentPages] = useState([]),
    [historyPages, setHistoryPages] = useState([]);
  const [historyOpen, setHistoryOpen] = useState(false),
    [selected, setSelected] = useState(initialOfferId ? { kind: 'linkedOffer' }
      : /^[a-f0-9]{24}$/i.test(initialVisitId ?? '') ? { kind: 'linked' } : null),
    [withdrawalVisit, setWithdrawalVisit] = useState(null),
    [withdrawalResult, setWithdrawalResult] = useState(null),
    [decliningOffer, setDecliningOffer] = useState(null),
    [declineReason, setDeclineReason] = useState(''),
    [declineNote, setDeclineNote] = useState(''),
    [declineError, setDeclineError] = useState(''),
    [toastMessage, setToastMessage] = useState(null);
  const [assignmentFilters, setAssignmentFilters] = useState({ fromDate: '', toDate: '', areaCode: '', state: '' });
  const dismissToast = useCallback(() => setToastMessage(''), []);
  const offerCursor = offerPages.at(-1),
    assignmentCursor = assignmentPages.at(-1),
    historyCursor = historyPages.at(-1);
  const load = useCallback(({
    signal
  }) => api.offers({
    signal,
    cursor: offerCursor,
    state: 'PENDING'
  }), [api, offerCursor]);
  const assignmentsLoad = useCallback(({
    signal
  }) => api.assignments({
    signal,
    cursor: assignmentCursor,
    ...assignmentFilters
  }), [api, assignmentCursor, assignmentFilters]);
  const assignmentAreasLoad = useCallback(({ signal }) => api.load
    ? api.load({ signal }) : Promise.resolve({ data: { options: [] } }), [api]);
  const historyLoad = useCallback(({
    signal
  }) => historyOpen ? api.offers({
    signal,
    cursor: historyCursor,
    state: 'HISTORY'
  }) : Promise.resolve({
    data: {
      items: []
    }
  }), [api, historyOpen, historyCursor]);
  const resource = useApiResource(load, { keepPreviousData: true }),
    assignments = useApiResource(assignmentsLoad),
    assignmentAreas = useApiResource(assignmentAreasLoad),
    history = useApiResource(historyLoad);
  const assignmentAreaOptions = (assignmentAreas.data?.options ?? []).filter(area =>
    typeof area?.code === 'string' && typeof area?.label === 'string');
  const [clockSync, setClockSync] = useState(null);
  const [tick, setTick] = useState(0);
  const serverNowRaw = resource.data?.serverNow ?? resource.meta?.serverNow ?? null;
  useEffect(() => {
    const parsed = Date.parse(serverNowRaw ?? '');
    if (!Number.isFinite(parsed)) {
      setClockSync(null);
      return;
    }
    setClockSync({ raw: serverNowRaw, capturedAt: Date.now() });
  }, [serverNowRaw]);
  useEffect(() => {
    const timer = globalThis.setInterval(() => setTick(value => value + 1), 15000);
    return () => globalThis.clearInterval(timer);
  }, []);
  const parsedServerNow = Date.parse(serverNowRaw ?? '');
  const nowMs = tick >= 0 && Number.isFinite(parsedServerNow)
    ? (clockSync?.raw === serverNowRaw ? parsedServerNow + Math.max(0, Date.now() - clockSync.capturedAt) : parsedServerNow)
    : Date.now();
  const linkedLoad = useCallback(({ signal }) => /^[a-f0-9]{24}$/i.test(initialVisitId ?? '')
    ? api.execution(initialVisitId, { signal }) : Promise.resolve({ data: null }), [api, initialVisitId]);
  const linked = useApiResource(linkedLoad);
  const offerLoad = useCallback(({ signal }) => /^[a-f0-9]{24}$/i.test(initialOfferId ?? '') && api.offer
    ? api.offer(initialOfferId, { signal }) : Promise.resolve({ data: null }), [api, initialOfferId]);
  const linkedOffer = useApiResource(offerLoad);
  const command = useSchedulingCommand(result => {
    if (result?.data?.state === 'DECLINED') {
      const startAt = result.data.startAt ?? decliningOffer?.startAt;
      if (startAt) setToastMessage(OFFER_DECLINE_MESSAGES.MSG79(startAt));
      setDecliningOffer(null);
      setDeclineReason('');
      setDeclineNote('');
      setDeclineError('');
      if (selected?.kind === 'offer' || selected?.kind === 'linkedOffer') {
        if (selected.kind === 'linkedOffer') onCloseOffer?.();
        setSelected(null);
      }
    }
    resource.retry();
    assignments.retry();
    if (historyOpen) history.retry();
    if (initialOfferId) linkedOffer.retry();
  }, {
    errorMessages: { VISIT_ALREADY_ASSIGNED: VISIT_OFFER_MESSAGES.MSG24 },
    formatError: (error, context) => (context?.action === 'accept' && ACCEPT_OFFER_UNAVAILABLE_CODES.has(error?.code)
      ? VISIT_OFFER_MESSAGES.MSG24
      : null)
  });
  const locked = command.busy || command.pending;
  const commandMessage = toastMessage !== null && command.message === 'Đã xác nhận.' ? null : command.message;
  async function acceptOffer(row, key) {
    setToastMessage(null);
    try {
      const result = await api.respond(row.id, 'acceptances', row.version, key);
      if (!result.pending && result.status !== 202 && result.data?.state === 'ASSIGNED' && row.startAt) {
        setToastMessage(VISIT_OFFER_MESSAGES.MSG26(row.startAt));
      }
      return result;
    } catch (error) {
      if (ACCEPT_OFFER_UNAVAILABLE_CODES.has(error.code)) resource.retry();
      throw error;
    }
  }
  function openDeclineForm(row) {
    setDecliningOffer(row);
    setDeclineReason('');
    setDeclineNote('');
    setDeclineError('');
  }
  function closeDeclineForm() {
    setDecliningOffer(null);
    setDeclineReason('');
    setDeclineNote('');
    setDeclineError('');
  }
  function submitDecline(event, row) {
    event.preventDefault();
    if (locked) return;
    if (!declineReason) {
      setDeclineError(OFFER_DECLINE_MESSAGES.MSG01);
      return;
    }
    setDeclineError('');
    setToastMessage(null);
    const trimmed = declineNote.trim();
    const payload = { reasonCode: declineReason, ...(trimmed ? { note: trimmed } : {}) };
    command.execute(key => api.respond(row.id, 'declines', row.version, key, payload));
  }
  function withdrawalSaved(result) {
    const startAt = result.startAt ?? assignments.data?.items?.find(item => item.id === withdrawalVisit)?.startAt;
    setWithdrawalResult(result.mode === 'EARLY' && !result.reviewRequired
      ? VISIT_WITHDRAWAL_MESSAGES.MSG57(startAt)
      : VISIT_WITHDRAWAL_MESSAGES.MSG56(startAt));
    setWithdrawalVisit(null);
    resource.retry();
    assignments.retry();
    setSelected(null);
  }
  function updateAssignmentFilter(name, value) {
    setAssignmentPages([]);
    setAssignmentFilters(current => ({ ...current, [name]: value,
      ...(name === 'fromDate' && current.toDate && value > current.toDate ? { toDate: '' } : {}) }));
  }
  function pager(data, pages, setPages, label) {
    if (!pages.length && !data.data?.nextCursor) return null;
    return <CursorPagination page={pages.length + 1} label={label} hasNext={Boolean(data.data?.nextCursor)} onFirst={() => setPages([])} onPrevious={() => setPages(rows => rows.slice(0, -1))} onNext={() => setPages(rows => [...rows, data.data.nextCursor])} previousDisabled={!pages.length || data.status === 'loading'} nextDisabled={!data.data?.nextCursor || data.status !== 'success'} previousLabel={'Trang ' + label + ' trước'} nextLabel={'Trang ' + label + ' sau'} />;
  }
  function offerActions(row, scope = 'card') {
    if (row.state !== 'PENDING' || !row.canRespond) return null;
    if (decliningOffer?.id === row.id) {
      const reasonId = `decline-reason-${scope}-${row.id}`;
      const noteId = `decline-note-${scope}-${row.id}`;
      const errorId = `decline-error-${scope}-${row.id}`;
      return <form className="sitter-offer-decline" onSubmit={event => submitDecline(event, row)} noValidate>
        <label htmlFor={reasonId}>
          <span>Lý do <span aria-hidden="true">*</span></span>
          <select id={reasonId} value={declineReason} disabled={locked}
            aria-invalid={Boolean(declineError)} aria-describedby={declineError ? errorId : undefined}
            onChange={event => { setDeclineReason(event.target.value); setDeclineError(''); }}>
            <option value="">Chọn lý do</option>
            {VISIT_WITHDRAWAL_REASON_CODES.map(code => <option key={code} value={code}>
              {VISIT_WITHDRAWAL_REASON_LABELS[code]}
            </option>)}
          </select>
        </label>
        {declineError && <p id={errorId} className="sitter-offer-decline__error" role="alert">{declineError}</p>}
        <label htmlFor={noteId}>
          <span>Ghi chú thêm</span>
          <textarea id={noteId} rows={2} maxLength={1000} value={declineNote} disabled={locked}
            onChange={event => setDeclineNote(event.target.value)} />
        </label>
        <div className="sitter-offer-decline__actions">
          <Button type="submit" disabled={locked}>Gửi từ chối</Button>
          <Button type="button" variant="secondary" disabled={locked} onClick={closeDeclineForm}>Quay lại</Button>
        </div>
      </form>;
    }
    return <div className="sitter-offer-actions">
      <Button className="sitter-offer-actions__accept" disabled={locked} onClick={() => command.execute(key => acceptOffer(row, key), { action: 'accept' })}>
        <Check size={18} aria-hidden="true" />Nhận việc
      </Button>
      <Button variant="secondary" className="sitter-offer-actions__decline" disabled={locked}
        onClick={() => openDeclineForm(row)}>Từ chối</Button>
    </div>;
  }
  const baseColumns = [{
    key: 'service',
    label: 'Ca chăm sóc',
    render: row => <div className="sitter-offer-card__service">
      <strong>{title(row)}</strong>
      {hasPreviouslyCaredPet(row.pets) && (
        <span className="sitter-offer-card__cared-badge">{PREVIOUSLY_CARED_PET_LABEL}</span>
      )}
    </div>
  }, {
    key: 'time',
    label: 'Ngày giờ',
    render: row => <>{time(row.startAt)}<small>Đến {time(row.endAt)}</small></>
  }, {
    key: 'area',
    label: 'Khu vực',
    render: sitterAreaLabel
  }, {
    key: 'state',
    label: 'Trạng thái',
    render: row => <OperationsBadge>{row.state === 'PENDING' && !row.canRespond ? 'Hết hạn' : states[row.state] ?? 'Đang cập nhật'}</OperationsBadge>
  }];
  const phone = usePhoneApp();
  const [accepted, setAccepted] = useState(false);
  const refreshOffers = resource.retry;
  useEffect(() => {
    if (!phone || accepted || selected || decliningOffer || locked) return;
    const refresh = () => {
      if (!document.hidden && !document.querySelector('.employee-invitations :focus')) refreshOffers();
    };
    const timer = globalThis.setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      globalThis.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [phone, accepted, selected, decliningOffer, locked, refreshOffers]);
  const offerRows = (resource.data?.items ?? []).filter(row => row.state === 'PENDING');
  const active = selected?.kind === 'linkedOffer' ? linkedOffer.data ?? null : selected?.kind === 'linked' ? linked.data ? { ...linked.data, id: linked.data.visitId } : null
    : (selected && (selected.kind === 'assignment' ? assignments.data?.items : selected.kind === 'history' ? history.data?.items : resource.data?.items)?.find(row => row.id === selected.row.id)) ?? selected?.row;
  return <section className="employee-scheduling employee-invitations sitter-workspace">
    {selected?.kind === 'linked' && linked.status === 'loading' && <p role="status">Đang mở buổi từ thông báo…</p>}
    {selected?.kind === 'linked' && ['error', 'forbidden'].includes(linked.status) && <p role="alert">Không thể mở buổi từ thông báo. <Button onClick={linked.retry}>Thử lại</Button></p>}
    {selected?.kind === 'linkedOffer' && linkedOffer.status === 'loading' && <p role="status">Đang tải lời mời…</p>}
    {selected?.kind === 'linkedOffer' && ['error','forbidden','empty'].includes(linkedOffer.status) &&
      <p role="alert">Không tìm được lời mời này. <Button onClick={linkedOffer.retry}>Thử lại</Button> <Button onClick={onCloseOffer}>Xem danh sách</Button></p>}
    {!phone && <header><div><h1 data-duplicate-title>Lời mời nhận việc</h1><p>Xem ca và hạn phản hồi trước khi nhận việc.</p></div><Button variant="ghost" aria-label="Tải lại lời mời" className="sitter-workspace__refresh" onClick={() => {
        resource.retry();
        assignments.retry();
        if (historyOpen) history.retry();
      }}><RefreshCw size={18} aria-hidden="true" /><span>Tải lại</span></Button></header>}
    {phone && <div className="offer-switch" role="group" aria-label="Danh sách ca">
      <button type="button" aria-pressed={!accepted} onClick={() => setAccepted(false)}>Chờ phản hồi</button>
      <button type="button" aria-pressed={accepted} onClick={() => setAccepted(true)}>Ca đã nhận</button>
    </div>}
    {!active && <Toast message={toastMessage} onClose={dismissToast} />}
    {commandMessage && <p role="status">{commandMessage}</p>}{command.pending && <Button disabled={command.busy} onClick={command.retry}>Kiểm tra lại yêu cầu</Button>}
    {(!phone || !accepted) && <>
    {!phone && <h2>Lời mời đang chờ</h2>}<ListStatus resource={resource} name="lời mời" />
    {['success', 'empty'].includes(resource.status) && !offerRows.length && <CompactEmpty icon={ClipboardList} title="Chưa có lời mời đang chờ">
      Lời mời mới sẽ xuất hiện ở đây khi bạn được mời nhận ca.
    </CompactEmpty>}
    {resource.status === 'success' && offerRows.length > 0 && <OperationsTable label="Lời mời đang chờ" rows={offerRows} empty="Chưa có lời mời đang chờ phản hồi."
      rowClassName={row => isOfferUrgent(row, nowMs) ? 'sitter-offer-row--urgent' : ''}
      rowProps={row => isOfferUrgent(row, nowMs) ? { 'data-urgent': 'true' } : undefined}
      columns={[...baseColumns, {
      key: 'deadline',
      label: 'Hạn phản hồi',
      render: row => {
        const remainingText = formatOfferRemaining(row.deadline, nowMs);
        const urgent = isOfferUrgent(row, nowMs);
        return <div className="sitter-offer-card__deadline">
          <span>{time(row.deadline)}</span>
          {remainingText && <small className={urgent ? 'sitter-offer-card__remaining sitter-offer-card__remaining--urgent' : 'sitter-offer-card__remaining'}>{remainingText}</small>}
        </div>;
      }
    }, {
      key: 'actions',
      label: 'Thao tác',
      render: row => <div className="sitter-offer-card__controls">
        <Button variant="ghost" className="sitter-offer-card__details" onClick={() => setSelected({ kind: 'offer', row })}>
          Xem chi tiết <ChevronRight size={17} aria-hidden="true" />
        </Button>
        {offerActions(row)}
      </div>
    }]} />}
    {pager(resource, offerPages, setOfferPages, 'lời mời')}
    </>}
    {(!phone || accepted) && <>
    {!phone && <h2>Ca đã nhận</h2>}<CompactRow icon={CalendarDays} to="/sitter/schedule">Xem lịch ca làm</CompactRow>
    <details className="accepted-filter" open={!phone}><summary>Bộ lọc ca đã nhận</summary>
    <form className="employee-invitations__filters" aria-label="Lọc ca đã nhận" onSubmit={event => event.preventDefault()}>
      <label>Từ ngày<input type="date" value={assignmentFilters.fromDate} max={assignmentFilters.toDate || undefined}
        onChange={event => updateAssignmentFilter('fromDate', event.target.value)} /></label>
      <label>Đến ngày<input type="date" value={assignmentFilters.toDate} min={assignmentFilters.fromDate || undefined}
        onChange={event => updateAssignmentFilter('toDate', event.target.value)} /></label>
      <label>Khu vực<select value={assignmentFilters.areaCode} disabled={assignmentAreas.status === 'loading' || assignmentAreas.status === 'error'}
        onChange={event => updateAssignmentFilter('areaCode', event.target.value)}>
        <option value="">Tất cả khu vực</option>
        {assignmentAreaOptions.map(area => <option key={area.code} value={area.code}>{area.label}</option>)}
      </select></label>
      <label>Trạng thái<select value={assignmentFilters.state} onChange={event => updateAssignmentFilter('state', event.target.value)}>
        <option value="">Tất cả trạng thái</option>
        {['ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'].map(state => <option key={state} value={state}>{states[state]}</option>)}
      </select></label>
      <Button type="button" variant="secondary" disabled={!Object.values(assignmentFilters).some(Boolean)} onClick={() => {
        setAssignmentPages([]);
        setAssignmentFilters({ fromDate: '', toDate: '', areaCode: '', state: '' });
      }}>Xóa lọc</Button>
    </form></details>
    {withdrawalResult && <p role="status">{withdrawalResult}</p>}<ListStatus resource={assignments} name="ca đã nhận" />
    {['success', 'empty'].includes(assignments.status) && !assignments.data?.items?.length && <p className="sitter-workspace__empty-note">Chưa có ca đã nhận.</p>}
    {assignments.status === 'success' && assignments.data?.items?.length > 0 && <OperationsTable label="Ca đã nhận" rows={assignments.data?.items ?? []} empty="Chưa có ca đã nhận." columns={[...baseColumns, {
      key: 'actions',
      label: 'Thao tác',
      render: row => <div className="employee-scheduling__actions"><Link className="sitter-workspace-link" to={'/sitter/visits/' + row.id} state={{ mobileBack: '/sitter/invitations' }}>Xem chi tiết</Link>
        {row.state === 'ASSIGNED' && row.handoverRequired === true && row.handoverAccepted !== true &&
          <Link className="sitter-workspace-link" to={'/sitter/visits/' + row.id + '/handover'}>Cần xác nhận bàn giao</Link>}
        {row.canWithdraw && <Button variant="ghost" disabled={locked} onClick={() => {
          setWithdrawalResult(null);
          setWithdrawalVisit(row.id);
        }}>Rút khỏi buổi</Button>}</div>
    }]} />}
    {pager(assignments, assignmentPages, setAssignmentPages, 'ca')}
    </>}
    <details onToggle={event => setHistoryOpen(event.currentTarget.open)}><summary>Lịch sử lời mời</summary>
      {historyOpen && <><ListStatus resource={history} name="lịch sử lời mời" />
        {['success', 'empty'].includes(history.status) && <OperationsTable label="Lịch sử lời mời" rows={(history.data?.items ?? []).filter(row => row.state !== 'PENDING')} empty="Chưa có lịch sử lời mời ở trang này." columns={[...baseColumns, {
          key: 'actions',
          label: 'Thao tác',
          render: row => <Button variant="secondary" onClick={() => setSelected({
            kind: 'history',
            row
          })}>Xem chi tiết</Button>
        }]} />}{pager(history, historyPages, setHistoryPages, 'lịch sử')}</>}
    </details>
    <Dialog open={Boolean(active)} title={active ? title(active) : 'Chi tiết ca chăm sóc'} onClose={() => { if (selected?.kind === 'linkedOffer') onCloseOffer?.(); setSelected(null); }} className="employee-assignment-dialog" dismissible={!locked}>
      {active && <Toast message={toastMessage} onClose={dismissToast} />}
      {active && <><p>{time(active.startAt)} – {time(active.endAt)}</p><p>{states[active.state] ?? 'Đang cập nhật'} · {sitterAreaLabel(active)}</p>
        {['assignment', 'linked'].includes(selected.kind) ? <>{active.serviceAddress && <p>{active.serviceAddress}</p>}{googleMapsDirections(active.serviceAddress) && <a href={googleMapsDirections(active.serviceAddress)} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Chỉ đường bằng Google Maps</a>}
          {active.state === 'ASSIGNED' && <VisitTravel api={api} visitId={active.id} employee startAt={active.startAt} endAt={active.endAt} />}
          {['ASSIGNED', 'IN_PROGRESS'].includes(active.state) && <AssignedCare api={api} visitId={active.id} />}
          {api.execution && <VisitExecution key={active.id} api={api} visitId={active.id} onChanged={assignments.retry} />}
        </> : <>{active.state === 'PENDING' && <p>Hạn phản hồi: {time(active.deadline)}{formatOfferRemaining(active.deadline, nowMs) ? ` · ${formatOfferRemaining(active.deadline, nowMs)}` : ''}</p>}
          {hasPreviouslyCaredPet(active.pets) && <p><span className="sitter-offer-card__cared-badge">{PREVIOUSLY_CARED_PET_LABEL}</span></p>}
          {active.state === 'DECLINED' && active.declineReasonCode && <p>Lý do từ chối: {VISIT_WITHDRAWAL_REASON_LABELS[active.declineReasonCode] ?? active.declineReasonCode}{active.declineNote ? ` — ${active.declineNote}` : ''}</p>}
          {offerActions(active, 'dialog')}</>}
      </>}
    </Dialog>
    {withdrawalVisit && <VisitWithdrawalDialog visitId={withdrawalVisit} api={api} onClose={() => setWithdrawalVisit(null)} onSuccess={withdrawalSaved} />}
  </section>;
}

function ListStatus({ resource, name }) {
  if (resource.status === 'loading') return <p role="status">Đang tải {name}…</p>;
  if (['error', 'forbidden', 'pending'].includes(resource.status)) return <p role="alert">
    Chưa tải được {name}. <Button onClick={resource.retry}>Thử lại</Button>
  </p>;
  return null;
}
