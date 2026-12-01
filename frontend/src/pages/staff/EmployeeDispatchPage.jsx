import {
  OperationsMetrics,
  OperationsTable,
  OperationsBadge,
} from '../../components/common/OperationsWorkspace.jsx';
import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { useApiResource } from '../../hooks/useApiResource.js';
import { useSchedulingCommand } from '../../hooks/useSchedulingCommand.js';
import { Button, Notice, Toast } from '../../components/ui/index.js';
import { DispatchDetailWorkspace } from './dispatch-detail/DispatchDetailWorkspace.jsx';
import { StaffTravelMonitor } from './StaffTravelMonitor.jsx';
import { VisitBoard } from './visit-board/VisitBoard.jsx';
import { VisitBoardCustomer, VisitBoardStatus, VisitBoardSummary } from './visit-board/VisitBoardCells.jsx';
import { StaffBookingChangeRequests } from './booking-change/StaffBookingChangeRequests.jsx';
import { VISIT_WITHDRAWAL_REASON_LABELS } from '../../constants/visit-withdrawal-messages.js';
import { VISIT_OFFER_MESSAGES } from '../../constants/visit-offer-messages.js';
import '../../styles/employee-scheduling.css';

const time = (value) =>
  new Date(value).toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
const short = (id) => (id ? '…' + id.slice(-6) : '—');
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
export function EmployeeDispatchPage({ api, selectedSitter, initialVisitId, onCloseVisit, initialWorkflowId, initialWithdrawalId, initialClosureId, initialHandoverVisitId, initialTab, initialFilters, reassignedNotice, onReassign, canVerifyClosure = false }) {
  const validSelection = !selectedSitter || /^[a-f0-9]{24}$/i.test(selectedSitter);
  const [visitTravelEnabled, setVisitTravelEnabled] = useState(false);
  const [bookingChangesRevision, setBookingChangesRevision] = useState(0);
  const load = useCallback(async ({ signal }) => {
    const result = await api.queue({ signal });
    if (!signal.aborted && !result.pending) {
      setVisitTravelEnabled(result.data?.visitTravelEnabled === true);
    }
    return result;
  }, [api]);
  const queue = useApiResource(load);
  const [tab, setTab] = useState(initialHandoverVisitId ? 'all' : initialTab ?? 'needs');
  const [board, setBoard] = useState({ ids: new Set(), filtering: false });
  const [selected, setSelected] = useState(initialVisitId ?? null);
  const [addingInvitation, setAddingInvitation] = useState(false);
  function closeVisit() {
    setSelected(null);
    setAddingInvitation(false);
    onCloseVisit?.();
  }
  const [withdrawalToReview, setWithdrawalToReview] = useState(null);
  const loadSelected = useCallback(({ signal }) => selected && api.dispatchDetails
    ? api.dispatchDetails(selected, { signal }) : Promise.resolve({ data: null }), [api, selected]);
  const selectedDetails = useApiResource(loadSelected);
  const [proposal, setProposal] = useState(null);
  const [toastMessage, setToastMessage] = useState(null);
  const dismissToast = useCallback(() => setToastMessage(''), []);
  const command = useSchedulingCommand(result => {
    const offer = result?.data;
    const invitation = offer?.invitations?.[0];
    setToastMessage(offer?.state === 'PENDING' && offer?.sitterName && invitation?.deadline
      ? VISIT_OFFER_MESSAGES.MSG91(offer.sitterName, invitation.deadline) : null);
    setAddingInvitation(false);
    queue.retry();
    if (selected) selectedDetails.retry();
  });
  const commandMessage = toastMessage !== null && command.message === 'Đã xác nhận.' ? null : command.message;
  const rows = queue.data?.items ?? [],
    active = selectedDetails.data?.id === selected ? selectedDetails.data : rows.find((row) => row.id === selected),
    legacyRows = rows.filter((row) => !board.ids.has(row.id)),
    today = queue.data?.today;
  const area = (code) => queue.data?.workAreas?.find((a) => a.code === code)?.label ?? 'Chưa rõ khu vực';
  const action = (row) =>
    row.pendingInvitation
      ? 'Đang chờ phản hồi'
      : row.reviewCode === 'SHIFT_START_REACHED'
        ? 'Đổi lịch với khách'
        : row.dispatchState === 'NEEDS_STAFF'
          ? 'Xem / xử lý'
          : 'Xem tình trạng';
  return (
    <section className="ops-workspace employee-scheduling">
      <header>
        <div>
          <h1>Điều phối ca chăm sóc</h1>
          <p className="ops-muted">Theo dõi buổi chăm sóc và xử lý các ca cần hỗ trợ.</p>
        </div>
        <Button variant="secondary" aria-label="Tải lại lịch điều phối" onClick={() => {
          queue.retry();
          setBookingChangesRevision(revision => revision + 1);
        }}>
          <RefreshCw size={18} />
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
            ? `Ngày ${today.date} · Giờ Việt Nam · Cập nhật ${time(today.asOf)}`
            : 'Đang chờ số liệu từ hệ thống.'
        }
      />
      {!active && <Toast message={toastMessage} onClose={dismissToast} />}
      {!active && commandMessage && (commandMessage.startsWith('Đã giao buổi cho')
        ? <Notice state="success" title="Giao buổi thành công">{commandMessage}</Notice>
        : <p role="status">{commandMessage}</p>)}
      {selected && !active && selectedDetails.status === 'loading' && <p role="status">Đang tải chi tiết ca…</p>}
      {selected && !active && ['error', 'forbidden', 'pending'].includes(selectedDetails.status) && <p role="alert">
        Chưa tải được ca này. <button onClick={selectedDetails.retry}>Thử lại</button>{' '}
        <button onClick={closeVisit}>Đóng</button>
      </p>}
      {!active && command.pending && (
        <Button disabled={command.busy} onClick={command.retry}>
          Kiểm tra lại yêu cầu
        </Button>
      )}
      {reassignedNotice && <Notice state="success" title="Đã đổi người chăm sóc">{reassignedNotice}</Notice>}
      {proposal && <p role="status">Đã gửi đề xuất lịch mới, đang chờ khách xác nhận.</p>}
      {queue.status === 'loading' && <p role="status">Đang tải ca…</p>}
      <VisitBoard initialFilters={initialFilters} onReassign={onReassign} initialHandoverVisitId={initialHandoverVisitId} initialWorkflowId={initialWorkflowId} api={api} tab={tab} onTab={setTab} todayTotal={today?.summary?.total} workAreas={queue.data?.workAreas}
        openableIds={queue.data && new Set(rows.map((row) => row.id))} onOpenDispatch={setSelected} onChanged={queue.retry} onState={setBoard}
        initialWithdrawalId={initialWithdrawalId} initialClosureId={initialClosureId} canVerifyClosure={canVerifyClosure} requestedWithdrawalId={withdrawalToReview} onWithdrawalDismiss={() => setWithdrawalToReview(null)} refreshKey={queue.data} />
      {['error', 'forbidden', 'pending'].includes(queue.status) && (
        <p role="alert">
          Chưa tải được các ca cần điều phối. <button onClick={queue.retry}>Thử lại</button>
        </p>
      )}
      {tab === 'needs' && <section className="ops-section">
        <header>
          <div>
            <h2>{typeof api.visitBoard === 'function' ? 'Hàng đợi tìm người của hệ thống' : 'Cần xử lý'}</h2>
            <p className="ops-muted">
              Ca chờ điều phối, xếp theo giờ bắt đầu. Chỉ tìm lại sau khi hệ thống chuyển ca cần hỗ trợ.
            </p>
          </div>
        </header>
        <StaffBookingChangeRequests refreshRevision={bookingChangesRevision} onDecision={queue.retry} />
        {!!queue.data?.withdrawalRequests?.length && <div id="withdrawal-requests" className="withdrawal-requests">
          <h3>Yêu cầu rút buổi</h3>
          <OperationsTable label="Yêu cầu rút buổi" rows={queue.data.withdrawalRequests} columns={[
            { key: 'visit', label: 'Buổi', render: row => <><strong>{row.serviceName ?? short(row.id)}</strong><small>{time(row.startAt)}</small></> },
            { key: 'sitter', label: 'Người chăm sóc', render: row => row.sitterName ?? short(row.sitterId) },
            { key: 'reason', label: 'Lý do', render: row => <>{VISIT_WITHDRAWAL_REASON_LABELS[row.reasonCode] ?? '—'}
              {row.note && <small>{row.note}</small>}</> },
            { key: 'action', label: 'Thao tác', render: row => api.withdrawalReview
              ? <button onClick={() => setWithdrawalToReview(row.id)}>Xử lý yêu cầu rút</button> : 'Liên hệ điều phối để xử lý' }
          ]} />
          <p className="ops-muted">Người chăm sóc vẫn được phân công cho đến khi nhân viên thay người hoặc huỷ buổi.</p>
          {queue.data.withdrawalRequestsHaveMore && <p className="ops-muted">Đang hiển thị 50 yêu cầu theo giờ buổi sớm nhất.</p>}
        </div>}
        {board.filtering && <p role="status" className="ops-muted">Đang tìm hoặc lọc, hàng đợi tìm người của hệ thống tạm ẩn.</p>}
        {!board.filtering && <OperationsTable
          label="Ca cần điều phối"
          rows={legacyRows}
          empty="Chưa có ca chờ điều phối."
          columns={[
            {
              key: 'visit',
              label: 'Buổi chăm sóc',
              render: (r) => <VisitBoardSummary row={r} />,
            },
            { key: 'customerName', label: 'Khách hàng', render: (r) => <VisitBoardCustomer row={r} /> },
            { key: 'area', label: 'Khu vực', render: (r) => area(r.areaCode) },
            {
              key: 'reason',
              label: 'Tình trạng',
              render: (r) => (
                <OperationsBadge
                  tone={
                    r.reviewCode === 'SHIFT_START_REACHED'
                      ? 'danger'
                      : r.dispatchState === 'NEEDS_STAFF'
                        ? 'warning'
                        : 'info'
                  }
                >
                  {r.reviewCode
                    ? reviewLabel(r.reviewCode)
                    : r.pendingInvitation
                      ? `${r.pendingInvitationCount ?? 1} lời mời chờ phản hồi`
                      : 'Hệ thống đang tìm người'}
                </OperationsBadge>
              ),
            },
            {
              key: 'sitter',
              label: 'Người chăm sóc',
              render: (r) =>
                r.requestedSitterName ??
                (r.requestedSitterId ? short(r.requestedSitterId) : 'Chưa phân công'),
            },
            {
              key: 'action',
              label: 'Thao tác',
              render: (r) => <button onClick={() => setSelected(r.id)}>{action(r)}</button>,
            },
          ]}
        />}
        {queue.data?.queueHasMore && (
          <p className="ops-muted">
            Đang hiển thị 50 ca sớm nhất. Tải lại sau khi xử lý để xem các ca tiếp theo.
          </p>
        )}
      </section>}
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
          rows={today?.items ?? []}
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
          ]}
        /></div>
        {today?.hasMore && (
          <p className="ops-muted">
            Đang hiển thị 50 buổi đầu tiên trên tổng {today.summary.total} buổi. Báo cáo phía trên tính toàn
            bộ ngày.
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
      {visitTravelEnabled && api.travelVisits && <StaffTravelMonitor api={api} />}
    </section>
  );
}
