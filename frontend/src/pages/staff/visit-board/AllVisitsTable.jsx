import { AccessNoteButton } from './AccessNoteButton.jsx';
import { Button } from '../../../components/ui/index.js';
import { OperationsTable } from '../../../components/common/OperationsWorkspace.jsx';
import { useVisitBoardCursorPages } from '../../../hooks/useVisitBoardPages.js';
import { OUTSIDE_QUEUE_NOTE } from './NeedsActionTable.jsx';
import { ReassignLink, VisitBoardCustomer, VisitBoardStatus, VisitBoardSummary, canReassign } from './VisitBoardCells.jsx';

// "All visits": from 00:00 today in time order, or filtered by date range / newest first while searching.
export function AllVisitsTable({ api, filters, workAreas, onWorkflow, onOpenDispatch, openableIds, returnTo, limit = 20, onLimitChange, paginationSlot }) {
  const { resource, items, page, hasPrev, hasNext, goPrev, goNext, retry } = useVisitBoardCursorPages(api, 'all', filters);
  const areaOf = code => workAreas.find(area => area.code === code)?.label ?? 'Chưa rõ khu vực';
  const hasActions = Boolean(api.visitWorkflow || api.accessNotes || onOpenDispatch);

  if (resource.status === 'loading' && page === 1) return <p role="status">Đang tải các buổi…</p>;
  if (resource.status !== 'loading' && resource.status !== 'success' && resource.status !== 'empty') {
    return <>
      <p role="alert" className="visit-board__error">Chưa tải được danh sách buổi. <Button variant="ghost" onClick={retry}>Thử lại</Button></p>
      {hasPrev && paginationSlot?.({ page, hasPrev, hasNext: false, onPrev: goPrev, onNext: goNext, loading: false, limit, onLimitChange })}
    </>;
  }

  return <>
    <p className="ops-muted">{filters.visitId ? 'Buổi chăm sóc mở từ thông báo.'
      : (filters.fromDate || filters.toDate) ? 'Các buổi trong khoảng ngày đã chọn, theo giờ bắt đầu.'
        : filters.search ? 'Kết quả tìm kiếm gồm cả các buổi đã qua, buổi mới nhất trước.'
          : 'Các buổi từ 00:00 hôm nay trở đi, theo giờ bắt đầu.'}</p>
    {resource.status === 'loading' && <p role="status">Đang chuyển trang…</p>}
    <OperationsTable label="Tất cả buổi" rows={items} empty="Không có buổi nào khớp."
      rowClassName={row => (row.late ? 'visit-board__row--late' : undefined)}
      columns={[
        { key: 'visit', label: 'Buổi chăm sóc', render: row => <VisitBoardSummary row={row} /> },
        { key: 'customer', label: 'Khách hàng', render: row => <VisitBoardCustomer row={row} /> },
        { key: 'area', label: 'Khu vực', render: row => areaOf(row.areaCode) },
        { key: 'sitter', label: 'Người chăm sóc', render: row => row.sitterName ?? (row.state === 'SCHEDULED' ? 'Chưa phân công' : '—') },
        { key: 'state', label: 'Trạng thái', render: row => <>
          <VisitBoardStatus row={row} />
          {row.state === 'SCHEDULED' && row.pendingInvitationCount > 0 && (
            <small className="visit-board__others">Đang chờ phản hồi ({row.pendingInvitationCount} lời mời)</small>
          )}
        </> },
        ...(hasActions ? [{ key: 'workflow', label: 'Thao tác', render: row => {
          const canDispatch = Boolean(onOpenDispatch && row.state === 'SCHEDULED');
          const locked = canDispatch && !api.dispatchDetails && openableIds && !openableIds.has(row.id);
          const noteId = `all-outside-queue-${row.id}`;
          return <div className="visit-board__actions">
            {canDispatch && <Button variant="secondary" className="visit-board__action-btn" disabled={locked} aria-describedby={locked ? noteId : undefined}
              onClick={() => onOpenDispatch(row.id)}>Xem điều phối</Button>}
            {locked && <small id={noteId} className="visit-board__locked">{OUTSIDE_QUEUE_NOTE}</small>}
            {api.visitWorkflow && <Button variant="ghost" className="visit-board__action-btn" onClick={() => onWorkflow?.(row.id)}>Xem quy trình</Button>}
            <AccessNoteButton row={row} api={api} />
            {canReassign(row) && <ReassignLink row={row} returnTo={returnTo} />}
          </div>;
        } }] : [])
      ]} />
    {paginationSlot?.({ page, hasPrev, hasNext, onPrev: goPrev, onNext: goNext, loading: resource.status === 'loading', limit, onLimitChange })}
  </>;
}
