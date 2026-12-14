import { AccessNoteButton } from './visit-board/AccessNoteButton.jsx';
import {
  OperationsMetrics,
  OperationsTable,
  OperationsBadge,
} from '../../components/common/OperationsWorkspace.jsx';
import { useCallback, useEffect, useState } from 'react';
import { Link, useInRouterContext, useLocation, useSearchParams } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { useApiResource } from '../../hooks/useApiResource.js';
import { useSchedulingCommand } from '../../hooks/useSchedulingCommand.js';
import { Button, Notice, Toast } from '../../components/ui/index.js';
import { DispatchDetailWorkspace } from './dispatch-detail/DispatchDetailWorkspace.jsx';
import { StaffTravelMonitor } from './StaffTravelMonitor.jsx';
import { VisitBoard, VisitPaginationBar } from './visit-board/VisitBoard.jsx';
import { VisitBoardCustomer, VisitBoardStatus, VisitBoardSummary } from './visit-board/VisitBoardCells.jsx';
import { VISIT_OFFER_MESSAGES } from '../../constants/visit-offer-messages.js';
import { formatStaffDispatchError } from '../../utils/dispatch-format.js';
import { formatClosureDateTime, formatClosureLocalDate } from '../../utils/visit-closure-format.js';
import '../../styles/employee-scheduling.css';

const reviewLabel = (code) =>
  ({
    NO_ELIGIBLE_SITTER: 'Chưa có người chăm sóc đủ điều kiện nhận ca.',
    INSUFFICIENT_DISPATCH_CANDIDATES: 'Chưa đủ 5 người phù hợp để mời tự động.',
    STAFF_REVIEW_REQUIRED: 'Ca chưa có người nhận (hết lời mời hoặc vừa được trả ra). Cần nhân viên chọn người.',
    DIRECTED_SCHEDULE_REVIEW_REQUIRED: 'Người được khách chỉ định chưa thể nhận ca.',
    TRAVEL_REVIEW_REQUIRED: 'Cần xác minh khả năng di chuyển.',
    DAY_ORIGIN_MISSING: 'Chưa có điểm xuất phát cho ngày làm việc.',
    DISPATCH_SEARCH_LIMIT: 'Số lượng hồ sơ vượt giới hạn tìm tự động. Cần điều phối kiểm tra.',
    SHIFT_START_REACHED: 'Đã đến giờ nhưng chưa có người nhận ca. Cần liên hệ khách để sắp xếp lại.',
    PAYMENT_REQUIRED: 'Chưa xác nhận được khoản thanh toán của lịch đặt nên chưa gửi được lời mời.',
    VISIT_UNAVAILABLE: 'Lịch đặt chưa ở trạng thái gửi được lời mời.',
  })[code] ?? 'Cần kiểm tra và sắp xếp người nhận ca.';

function DispatchUrlSync({ tab, filterState }) {
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    if (!filterState) return;
    const next = new globalThis.URLSearchParams(params);
    if (tab && tab !== 'needs') next.set('tab', tab);
    else next.delete('tab');
    if (filterState.text?.trim()) next.set('q', filterState.text.trim());
    else next.delete('q');
    if (filterState.areaCode) next.set('area', filterState.areaCode);
    else next.delete('area');
    if (filterState.reason) next.set('reason', filterState.reason);
    else next.delete('reason');
    if (filterState.fromDate) next.set('from', filterState.fromDate);
    else next.delete('from');
    if (filterState.toDate) next.set('to', filterState.toDate);
    else next.delete('to');
    if (filterState.limit && Number(filterState.limit) !== 20) next.set('limit', String(filterState.limit));
    else next.delete('limit');
    if (next.toString() !== params.toString()) {
      setParams(next, { replace: true, state: location.state });
    }
  }, [tab, filterState, location.state, params, setParams]);
  return null;
}

export function EmployeeDispatchPage({ api, selectedSitter, initialVisitId, onCloseVisit, initialWorkflowId, initialWithdrawalId, initialClosureId, initialHandoverVisitId, initialTab, initialFilters, reassignedNotice, onReassign, canVerifyClosure = false }) {
  const inRouter = useInRouterContext();
  const validSelection = !selectedSitter || /^[a-f0-9]{24}$/i.test(selectedSitter);
  const [visitTravelEnabled, setVisitTravelEnabled] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [syncedFilters, setSyncedFilters] = useState(initialFilters ?? null);
  const [todayPage, setTodayPage] = useState(1);
  const [todayLimit, setTodayLimit] = useState(20);
  const load = useCallback(async ({ signal }) => {
    const result = await api.queue({ signal });
    if (!signal.aborted && !result.pending) {
      setVisitTravelEnabled(result.data?.visitTravelEnabled === true);
    }
    return result;
  }, [api]);
  const queue = useApiResource(load);
  const [tab, setTab] = useState(initialHandoverVisitId ? 'all' : initialTab ?? 'needs');
  const [selected, setSelected] = useState(initialVisitId ?? null);
  const [addingInvitation, setAddingInvitation] = useState(false);
  function closeVisit() {
    setSelected(null);
    setAddingInvitation(false);
    onCloseVisit?.();
  }
  const loadSelected = useCallback(({ signal }) => selected && api.dispatchDetails
    ? api.dispatchDetails(selected, { signal }) : Promise.resolve({ data: null }), [api, selected]);
  const selectedDetails = useApiResource(loadSelected);
  const [proposal, setProposal] = useState(null);
  const [blockedVisitOpening, setBlockedVisitOpening] = useState(false);
  const [toastMessage, setToastMessage] = useState(null);
  const dismissToast = useCallback(() => setToastMessage(''), []);
  const command = useSchedulingCommand(result => {
    setBlockedVisitOpening(false);
    const offer = result?.data;
    const invitation = offer?.invitations?.[0];
    setToastMessage(offer?.state === 'PENDING' && offer?.sitterName && invitation?.deadline
      ? VISIT_OFFER_MESSAGES.MSG91(offer.sitterName, invitation.deadline) : null);
    setAddingInvitation(false);
    queue.retry();
    setRefreshTick(tick => tick + 1);
    if (offer?.state === 'ASSIGNED') closeVisit();
    else if (selected) selectedDetails.retry();
  }, {
    formatError: (error, context) => formatStaffDispatchError(error?.code, error?.sitterName ?? context?.sitterName)
  });
  function openVisit(visitId) {
    if (command.busy || command.pending) {
      setBlockedVisitOpening(true);
      return;
    }
    setBlockedVisitOpening(false);
    command.clearMessage();
    setToastMessage(null);
    setProposal(null);
    setAddingInvitation(false);
    setSelected(visitId);
  }
  const commandMessage = toastMessage !== null && command.message === 'Đã xác nhận.' ? null : command.message;
  const rows = queue.data?.items ?? [],
    active = selectedDetails.data?.id === selected ? selectedDetails.data : rows.find((row) => row.id === selected),
    today = queue.data?.today;
  const todayItems = today?.items ?? [];
  const todayTotalPages = Math.max(1, Math.ceil(todayItems.length / todayLimit));
  const safeTodayPage = Math.min(todayPage, todayTotalPages);
  const pagedTodayItems = todayItems.slice((safeTodayPage - 1) * todayLimit, safeTodayPage * todayLimit);
  const area = (code) => queue.data?.workAreas?.find((a) => a.code === code)?.label ?? 'Chưa rõ khu vực';
  return (
    <section className="ops-workspace employee-scheduling">
      {inRouter && <DispatchUrlSync tab={tab} filterState={syncedFilters} />}
      <header className="workspace-page-heading">
        <div>
          <h1>Điều phối ca chăm sóc</h1>
          <p className="ops-muted">Theo dõi buổi chăm sóc và xử lý các ca cần hỗ trợ.</p>
        </div>
        <Button variant="secondary" aria-label="Tải lại lịch điều phối" onClick={() => {
          queue.retry();
          setRefreshTick(tick => tick + 1);
        }}>
          <RefreshCw size={16} aria-hidden="true" />
          Tải lại
        </Button>
      </header>
      {selectedSitter && (
        <p>
          {validSelection ? 'Đã chọn người chăm sóc để mời.' : 'Mã người chăm sóc không hợp lệ.'}{' '}
          <Link to="/staff/dispatch">Bỏ chọn</Link>
        </p>
      )}
      <OperationsMetrics
        items={[
          { label: 'Buổi hôm nay', value: today?.summary.total },
          { label: 'Đang chăm sóc', value: today?.summary.inProgress },
          { label: 'Đã hoàn thành hôm nay', value: today?.summary.completed },
          { label: 'Chưa check-in sau 15 phút', value: today?.summary.late },
        ]}
        caption={
          today
            ? `Ngày ${formatClosureLocalDate(today.date)} · Giờ Việt Nam · Cập nhật ${formatClosureDateTime(today.asOf)}`
            : 'Đang chờ số liệu từ hệ thống.'
        }
      />
      {!active && <Toast message={toastMessage} onClose={dismissToast} />}
      {!active && commandMessage && (commandMessage.startsWith('Đã giao buổi cho')
        ? <Notice state="success" title="Giao buổi thành công">{commandMessage}</Notice>
        : <p role="status">{commandMessage}</p>)}
      {selected && !active && selectedDetails.status === 'loading' && <p role="status">Đang tải chi tiết ca…</p>}
      {selected && !active && ['error', 'forbidden', 'pending'].includes(selectedDetails.status) && <p role="alert">
        Chưa tải được ca này. <Button variant="secondary" onClick={selectedDetails.retry}>Thử lại</Button>{' '}
        <Button variant="secondary" onClick={closeVisit}>Đóng</Button>
      </p>}
      {!active && blockedVisitOpening && (command.busy || command.pending) && <p role="alert">
        Yêu cầu trước chưa có xác nhận. Kiểm tra lại yêu cầu đó trước khi mở ca khác.
      </p>}
      {!active && command.pending && (
        <Button disabled={command.busy} onClick={command.retry}>
          Kiểm tra lại cùng yêu cầu
        </Button>
      )}
      {reassignedNotice && <Notice state="success" title="Đã đổi người chăm sóc">{reassignedNotice}</Notice>}
      {proposal && <p role="status">Đã gửi đề xuất lịch mới, đang chờ khách xác nhận.</p>}
      {queue.status === 'loading' && <p role="status">Đang tải ca…</p>}
      <VisitBoard initialFilters={initialFilters} onReassign={onReassign} initialHandoverVisitId={initialHandoverVisitId} initialWorkflowId={initialWorkflowId} api={api} tab={tab} onTab={setTab} todayTotal={today?.summary?.total} workAreas={queue.data?.workAreas}
        openableIds={queue.data && new Set(rows.map((row) => row.id))} onOpenDispatch={openVisit} onChanged={queue.retry}
        onFilterStateChange={setSyncedFilters}
        initialWithdrawalId={initialWithdrawalId} initialClosureId={initialClosureId} canVerifyClosure={canVerifyClosure} refreshKey={refreshTick} />
      {['error', 'forbidden', 'pending'].includes(queue.status) && (
        <p role="alert">
          Chưa tải được các ca cần điều phối. <button onClick={queue.retry}>Thử lại</button>
        </p>
      )}
      {tab === 'today' && <section className="ops-section">
        <header>
          <div>
            <h2>Buổi hôm nay</h2>
            <p className="ops-muted">
              Ca đã nhận nhưng chưa check-in sau 15 phút được đánh dấu cần kiểm tra. Không tự kết luận bỏ ca.
            </p>
          </div>
        </header>
        <div className="visit-board"><OperationsTable
          label="Buổi chăm sóc hôm nay"
          rows={pagedTodayItems}
          rowClassName={(r) => (r.late ? 'visit-board__row--late' : undefined)}
          empty={today ? 'Chưa có buổi chăm sóc hôm nay.' : 'Chưa có số liệu hôm nay.'}
          columns={[
            { key: 'visit', label: 'Buổi chăm sóc', render: (r) => <VisitBoardSummary row={r} /> },
            { key: 'customer', label: 'Khách hàng', render: (r) => <VisitBoardCustomer row={r} /> },
            { key: 'area', label: 'Khu vực', render: (r) => area(r.areaCode) },
            { key: 'sitterName', label: 'Người chăm sóc', render: (r) => r.sitterName ?? 'Chưa phân công' },
            {
              key: 'state',
              label: 'Trạng thái',
              render: (r) => r.late ? <OperationsBadge tone="danger">Chưa check-in, cần kiểm tra</OperationsBadge> : <VisitBoardStatus row={r} />,
            },
            ...(pagedTodayItems.some(row => row.accessNoteToken) ? [{
              key: 'notes', label: 'Thao tác', render: row => <AccessNoteButton row={row} api={api} />
            }] : []),
          ]}
        />
        {todayItems.length > 0 && (
          <VisitPaginationBar
            page={safeTodayPage}
            totalPages={todayTotalPages}
            hasPrev={safeTodayPage > 1}
            hasNext={safeTodayPage < todayTotalPages}
            onPrev={() => setTodayPage(p => Math.max(1, p - 1))}
            onNext={() => setTodayPage(p => Math.min(todayTotalPages, p + 1))}
            loading={false}
            limit={todayLimit}
            onLimitChange={(nextLimit) => { setTodayLimit(nextLimit); setTodayPage(1); }}
          />
        )}
        </div>
        {today?.hasMore && (
          <p className="ops-muted">
            Đang hiển thị 50 buổi đầu tiên trên tổng {today.summary.total} buổi. Dùng tab Tất cả buổi để xem toàn bộ theo trang.
          </p>
        )}
      </section>}
      {active && (
        <DispatchDetailWorkspace
          key={active.id}
          active={active}
          api={api}
          command={command}
          commandMessage={commandMessage}
          selectedSitter={selectedSitter}
          validSelection={validSelection}
          workAreas={queue.data?.workAreas}
          selectedDetails={selectedDetails}
          addingInvitation={addingInvitation}
          proposal={proposal}
          toastMessage={toastMessage}
          reviewLabel={reviewLabel}
          onToggleAddingInvitation={() => setAddingInvitation(value => !value)}
          onProposed={setProposal}
          onDismissToast={dismissToast}
          onClose={closeVisit}
        />
      )}
      {visitTravelEnabled && api.travelVisits && <StaffTravelMonitor api={api} workAreas={queue.data?.workAreas} />}
    </section>
  );
}
