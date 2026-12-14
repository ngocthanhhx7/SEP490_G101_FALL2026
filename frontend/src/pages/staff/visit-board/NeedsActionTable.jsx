import { AccessNoteButton } from './AccessNoteButton.jsx';
import { AlertTriangle } from 'lucide-react';
import { Button } from '../../../components/ui/index.js';
import { OperationsBadge, OperationsTable } from '../../../components/common/OperationsWorkspace.jsx';
import { REASON_LABELS, actionFor, formatReasonTime } from '../../../utils/visit-board-format.js';
import { staffCancelReasonsForRow } from '../../../utils/staff-visit-cancellation.js';
import { ContactCell } from './ContactCell.jsx';
import { ReassignLink, VisitBoardCustomer, VisitBoardSummary, canReassign } from './VisitBoardCells.jsx';

// R3 10.1.1: "Reassign or Cancel" for the visits whose pet sitter did not show, withdrew late or has not confirmed the handover.
const REASSIGN_REASONS = ['WITHDRAWAL_UNDER_12H', 'NOT_CHECKED_IN_30M', 'HANDOVER_NOT_CONFIRMED_1H'];
const isUrgentRow = row => Boolean(row.unassignedOverdue || row.reasons?.some(reason => reason.late || reason.code === 'NO_SITTER_24H'));

function ReasonCell({ row }) {
  const [main, ...others] = row.reasons;
  const overdue = row.unassignedOverdue ?? (main.code === 'NO_SITTER_24H' && main.late);
  const details = overdue ? row.reasons.filter(reason => reason.code !== 'NO_SITTER_24H') : others;
  return <>
    <OperationsBadge tone={overdue || main.late ? 'danger' : 'warning'}>{overdue
      ? 'Đã qua giờ hẹn, chưa có người nhận' : REASON_LABELS[main.code]}</OperationsBadge>
    {details.length > 0 && <small className="visit-board__others">{details.map(item => REASON_LABELS[item.code]).join(' · ')}</small>}
  </>;
}

function TimeCell({ row }) {
  const main = row.reasons[0];
  const isUrgent = !main.late && (row.unassignedOverdue || row.reasons.some(reason => reason.code === 'NO_SITTER_24H'));
  if (main.late) {
    return <span className="visit-board__time-alert">
      <AlertTriangle size={14} aria-hidden="true" />
      <span className="visit-board__late">{formatReasonTime(main)}</span>
    </span>;
  }
  if (isUrgent) {
    return <div className="visit-board__time-urgent">
      <span className="visit-board__urgent-tag">
        <AlertTriangle size={13} aria-hidden="true" />
        Gấp
      </span>
      <span>{formatReasonTime(main)}</span>
    </div>;
  }
  return <span>{formatReasonTime(main)}</span>;
}

export const OUTSIDE_QUEUE_NOTE = 'Buổi nằm ngoài 50 ca đầu của hàng đợi. Xử lý các ca sớm hơn rồi tải lại.';

function ActionCell({ row, api, openableIds, onAction, returnTo }) {
  const action = actionFor(row), reassign = canReassign(row)
    && (row.canReassignAfterWithdrawal === true || row.reasons.some(reason => REASSIGN_REASONS.includes(reason.code)));
  const extraWithdrawal = action?.kind !== 'withdrawal' && row.reasons.some(reason => reason.code === 'WITHDRAWAL_UNDER_12H');
  const canCancel = typeof api?.cancelVisit === 'function' && staffCancelReasonsForRow(row).length > 0;
  const cancelButton = canCancel ? (
    <Button variant="ghost" className="visit-board__action-btn visit-board__cancel-btn" onClick={() => onAction(row, { kind: 'cancel', label: 'Huỷ buổi' })}>
      Huỷ buổi
    </Button>
  ) : null;
  if (!action) {
    if (!reassign && !cancelButton) return '—';
    return <div className="visit-board__actions">
      {reassign && <ReassignLink row={row} returnTo={returnTo} />}
      {cancelButton}
    </div>;
  }
  if (action.kind === 'call') return <div className="visit-board__actions">
    <ContactCell row={row} label={action.label} party={action.party} api={api} />
    {extraWithdrawal && <Button variant="secondary" className="visit-board__action-btn" onClick={() => onAction(row, { kind: 'withdrawal', label: 'Xử lý yêu cầu rút' })}>Xử lý yêu cầu rút</Button>}
    {reassign && <ReassignLink row={row} returnTo={returnTo} />}
    {cancelButton}
  </div>;
  // The dispatch dialog only opens for the rows the page loaded, so a visit beyond them is locked with the reason.
  const locked = action.kind === 'dispatch' && !api.dispatchDetails && openableIds && !openableIds.has(row.id);
  const noteId = `outside-queue-${row.id}`;
  return <div className="visit-board__actions">
    <Button variant="secondary" className="visit-board__action-btn" disabled={locked} aria-describedby={locked ? noteId : undefined} onClick={() => onAction(row, action)}>{action.label}</Button>
    {locked && <small id={noteId} className="visit-board__locked">{OUTSIDE_QUEUE_NOTE}</small>}
    {extraWithdrawal && <Button variant="secondary" className="visit-board__action-btn" onClick={() => onAction(row, { kind: 'withdrawal', label: 'Xử lý yêu cầu rút' })}>Xử lý yêu cầu rút</Button>}
    {reassign && <ReassignLink row={row} returnTo={returnTo} />}
    {cancelButton}
  </div>;
}

// One row per visit; every reason of the visit is kept, the most urgent one leads.
export function NeedsActionTable({ list, rows, filtering, api, workAreas, openableIds, onAction, returnTo }) {
  if (list.status === 'loading') return <p role="status">Đang tải các buổi cần xử lý…</p>;
  if (list.status !== 'success' && list.status !== 'empty') {
    return <p role="alert" className="visit-board__error">Chưa tải được danh sách cần xử lý. <Button variant="ghost" onClick={list.retry}>Thử lại</Button></p>;
  }
  return <>
    <OperationsTable label="Buổi cần xử lý" rows={rows}
      rowClassName={row => (isUrgentRow(row) ? 'visit-board__row--urgent' : undefined)}
      empty={filtering ? 'Không có buổi nào khớp.' : 'Không có buổi nào cần xử lý.'}
      columns={[
        { key: 'visit', label: 'Buổi chăm sóc', render: row => <VisitBoardSummary row={row} /> },
        { key: 'customer', label: 'Khách hàng', render: row => <VisitBoardCustomer row={row} /> },
        { key: 'reason', label: 'Lý do', render: row => <ReasonCell row={row} /> },
        { key: 'time', label: 'Thời gian', render: row => <TimeCell row={row} /> },
        { key: 'area', label: 'Khu vực', render: row => <span className="visit-board__area">{workAreas.find(area => area.code === row.areaCode)?.label ?? 'Chưa rõ khu vực'}</span> },
        { key: 'sitter', label: 'Người chăm sóc', render: row => row.sitterName ?? (row.state === 'SCHEDULED' || row.itemKind === 'BOOKING_CHANGE' ? <span className="visit-board__unassigned">Chưa phân công</span> : '—') },
        { key: 'action', label: 'Thao tác', render: row => <>
          <ActionCell row={row} api={api} openableIds={openableIds} onAction={onAction} returnTo={returnTo} />
          <AccessNoteButton row={row} api={api} />
        </> }
      ]} />
    {list.data?.counts?.needsActionLimited && <p className="ops-muted">Đang hiển thị các buổi gần giờ nhất ở mỗi lý do. Xử lý rồi tải lại để xem tiếp.</p>}
  </>;
}
