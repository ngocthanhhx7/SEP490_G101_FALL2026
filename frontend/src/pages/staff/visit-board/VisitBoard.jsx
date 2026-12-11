import { VisitWorkflowReview } from '../../../components/common/VisitWorkflowReview.jsx';
import { useEffect, useId, useMemo, useState } from 'react';
import { Button } from '../../../components/ui/index.js';
import { useSession } from '../../../contexts/SessionContext.jsx';
import { useVisitBoardCursorPages } from '../../../hooks/useVisitBoardPages.js';
import { createStaffBookingChangeApi } from '../../../services/staff-booking-change-api.js';
import { staffBookingChangeMessages } from '../../../utils/staff-booking-change-format.js';
import { CloseVisitDialog } from '../CloseVisitDialog.jsx';
import { StaffBookingChangeDialog } from '../booking-change/StaffBookingChangeDialog.jsx';
import { closureSuccessMessage } from '../../../utils/visit-closure-format.js';
import { REASON_LABELS } from '../../../utils/visit-board-format.js';
import { StaffCancelVisitDialog } from '../../../components/common/StaffCancelVisitDialog.jsx';
import { staffCancelReasonsForRow, staffCancellationResultMessage } from '../../../utils/staff-visit-cancellation.js';
import { AllVisitsTable } from './AllVisitsTable.jsx';
import { NeedsActionTable } from './NeedsActionTable.jsx';
import { WithdrawalReviewDialog } from '../WithdrawalReviewDialog.jsx';
import './visit-board.css';

const SEARCH_DELAY_MS = 300;
const SEARCH_MIN_LENGTH = 2;
const PAGE_SIZES = [10, 20, 50];
const DEFAULT_LIMIT = 20;
const COUNT_ONLY_FILTERS = Object.freeze({ limit: DEFAULT_LIMIT });
const count = value => (Number.isInteger(value) ? ` (${value})` : '');

function normalizePageSize(raw) {
  const num = Number(raw);
  return PAGE_SIZES.includes(num) ? num : DEFAULT_LIMIT;
}

export function VisitPaginationBar({ page, hasPrev, hasNext, onPrev, onNext, loading, limit, onLimitChange, totalPages }) {
  const limitId = useId();
  return (
    <div className="visit-board__pagination" role="navigation" aria-label="Phân trang danh sách buổi">
      <div className="visit-board__page-size">
        <label htmlFor={limitId}>Hiển thị</label>
        <select id={limitId} aria-label="Số buổi mỗi trang" value={limit} disabled={loading} onChange={event => onLimitChange(Number(event.target.value))}>
          {PAGE_SIZES.map(size => <option key={size} value={size}>{size} / trang</option>)}
        </select>
      </div>
      <div className="visit-board__page-nav">
        <Button type="button" variant="secondary" disabled={!hasPrev || loading} onClick={onPrev}>
          Trang trước
        </Button>
        <span className="visit-board__page-num" aria-current="page">
          Trang {page}{totalPages ? ` / ${totalPages}` : ''}
        </span>
        <Button type="button" variant="secondary" disabled={!hasNext || loading} onClick={onNext}>
          Trang sau
        </Button>
      </div>
    </div>
  );
}

function useDebounced(value, delay) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

function Tab({ id, tab, onTab, children }) {
  const active = tab === id;
  return <button type="button" role="tab" aria-selected={active} className={active ? 'is-active' : undefined} onClick={() => onTab(id)}>{children}</button>;
}

// Staff visit board (R3 10.1.1): the tabs, the shared search and filters, and the two lists that are new in this slice.
// The "Buổi hôm nay" tab is the existing section of the page; the page decides what to show for it.
// openableIds: ids of the visits whose dispatch dialog the page can open; without it every visit counts as openable.
export function VisitBoard({ initialFilters, onReassign, api, tab, onTab, todayTotal, workAreas = [], openableIds, onOpenDispatch, onChanged, onState, onFilterStateChange,
  initialHandoverVisitId, initialWorkflowId, initialWithdrawalId, requestedWithdrawalId, onWithdrawalDismiss, refreshKey, initialClosureId, canVerifyClosure = false }) {
  const { getCsrfToken } = useSession({ optional: true });
  const [workflowId,setWorkflowId]=useState(initialWorkflowId??null);
  const [bookingChangeId, setBookingChangeId] = useState(null);
  const bookingChangeApi = useMemo(() => (bookingChangeId
    ? (api.bookingChange ?? createStaffBookingChangeApi({ getCsrfToken }))
    : null), [api.bookingChange, bookingChangeId, getCsrfToken]);
  const hasBoard = typeof api.visitBoard === 'function';
  const [handoverVisitId, setHandoverVisitId] = useState(initialHandoverVisitId);
  const [text, setText] = useState(initialFilters?.text ?? '');
  const [areaCode, setAreaCode] = useState(initialFilters?.areaCode ?? '');
  const [reason, setReason] = useState(initialFilters?.reason ?? '');
  const [fromDate, setFromDate] = useState(initialFilters?.fromDate ?? '');
  const [toDate, setToDate] = useState(initialFilters?.toDate ?? '');
  const [limit, setLimit] = useState(() => normalizePageSize(initialFilters?.limit));

  useEffect(() => {
    onFilterStateChange?.({ text, areaCode, reason, fromDate, toDate, limit });
  }, [text, areaCode, reason, fromDate, toDate, limit, onFilterStateChange]);

  const invalidDateRange = Boolean(fromDate && toDate && fromDate > toDate);
  // "Giao lại" opens its own page; going back returns to this tab with the same search and filters.
  const returnTo = `/staff/dispatch?${new globalThis.URLSearchParams({
    tab,
    ...(text.trim() ? { q: text.trim() } : {}),
    ...(areaCode ? { area: areaCode } : {}),
    ...(reason ? { reason } : {}),
    ...(fromDate ? { from: fromDate } : {}),
    ...(toDate ? { to: toDate } : {}),
    ...(limit !== DEFAULT_LIMIT ? { limit: String(limit) } : {})
  })}`;
  const query = useDebounced(text.trim().replace(/\s+/gu, ' '), SEARCH_DELAY_MS);
  const filters = useMemo(() => ({
    limit,
    ...(query.length >= SEARCH_MIN_LENGTH ? { search: query } : {}),
    ...(areaCode ? { areaCode } : {}),
    ...(reason ? { reason } : {}),
    ...(fromDate && !invalidDateRange ? { fromDate } : {}),
    ...(toDate && !invalidDateRange ? { toDate } : {})
  }), [limit, query, areaCode, reason, fromDate, toDate, invalidDateRange]);
  const hasAnyFilterInput = Boolean(text.trim() || areaCode || reason || fromDate || toDate);
  const filtering = Boolean(filters.search || filters.areaCode || filters.reason || filters.fromDate || filters.toDate);
  const allFilters = useMemo(() => handoverVisitId ? { visitId: handoverVisitId } : filters, [handoverVisitId, filters]);
  const [notice, setNotice] = useState(null);
  const [closing, setClosing] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  useEffect(() => { if (/^[a-f0-9]{24}$/i.test(initialClosureId ?? '')) setClosing(initialClosureId); }, [initialClosureId]);
  const [withdrawal, setWithdrawal] = useState(null);
  useEffect(() => {
    if (/^[a-f0-9]{24}$/i.test(initialWithdrawalId ?? '')) setWithdrawal(initialWithdrawalId);
  }, [initialWithdrawalId]);
  useEffect(() => { if (requestedWithdrawalId) setWithdrawal(requestedWithdrawalId); }, [requestedWithdrawalId]);

  // The tab count comes from this list and ignores search and filters (the API computes it that way).
  // The list is also loaded on the other tabs for that count, without the filters that belong to them.
  const needsFilters = tab === 'needs' ? filters : COUNT_ONLY_FILTERS;
  const pages = useVisitBoardCursorPages(api, 'needs-action', needsFilters, hasBoard);
  const needs = pages.resource;
  useEffect(() => { if (refreshKey) needs.retry(); }, [refreshKey, needs.retry]);
  const needsRows = useMemo(() => (hasBoard && needs.status === 'success' ? pages.items : []), [hasBoard, needs.status, pages.items]);

  function clearFilters() {
    setText('');
    setAreaCode('');
    setReason('');
    setFromDate('');
    setToDate('');
  }

  // Tell the page which visits this list already shows and whether it is filtering, so it can hide the legacy table.
  useEffect(() => {
    onState?.({ ids: new Set(needsRows.map(row => row.id)), filtering: hasBoard && tab === 'needs' && filtering });
  }, [needsRows, hasBoard, tab, filtering, onState]);

  function afterClosed(result) {
    setClosing(null); setNotice(closureSuccessMessage(result));
    needs.retry(); onChanged?.();
  }
  function onAction(row, action) {
    setNotice(null);
    if (action.kind === 'dispatch') onOpenDispatch?.(row.id);
    else if (action.kind === 'workflow') setWorkflowId(row.id);
    else if (action.kind === 'close') setClosing(row.id);
    else if (action.kind === 'cancel') setCancelling(row);
    else if (action.kind === 'booking-change') setBookingChangeId(row.bookingChangeRequestId ?? row.id);
    else if (action.kind === 'withdrawal' && api.withdrawalReview) setWithdrawal(row.id);
  }

  return <section className="visit-board" aria-label="Danh sách buổi chăm sóc">
    <div role="tablist" aria-label="Danh sách buổi" className="visit-board__tabs">
      <Tab id="needs" tab={tab} onTab={onTab}>Cần xử lý{count(needs.data?.counts?.needsAction)}</Tab>
      <Tab id="today" tab={tab} onTab={onTab}>Buổi hôm nay{count(todayTotal)}</Tab>
      {hasBoard && <Tab id="all" tab={tab} onTab={onTab}>Tất cả buổi</Tab>}
    </div>
    {hasBoard && tab === 'all' && handoverVisitId && <Button variant="secondary" onClick={() => setHandoverVisitId(null)}>Xem tất cả buổi</Button>}
    {hasBoard && tab !== 'today' && !(tab === 'all' && handoverVisitId) && <div className="ops-toolbar visit-board__filters">
      <input type="search" aria-label="Tìm buổi" placeholder="Tìm khách, người chăm sóc, mã lịch" value={text} maxLength={50}
        onChange={event => setText(event.target.value)} />
      <select aria-label="Khu vực phục vụ" value={areaCode} onChange={event => setAreaCode(event.target.value)}>
        <option value="">Tất cả khu vực phục vụ</option>
        {workAreas.map(area => <option key={area.code} value={area.code}>{area.label}</option>)}
      </select>
      <select aria-label="Lý do" value={reason} onChange={event => setReason(event.target.value)}>
        <option value="">Tất cả lý do</option>
        {Object.entries(REASON_LABELS).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
      </select>
      <label className="visit-board__date-field">
        <span>Từ ngày</span>
        <input type="date" aria-label="Từ ngày" value={fromDate} onChange={event => setFromDate(event.target.value)} />
      </label>
      <label className="visit-board__date-field">
        <span>Đến ngày</span>
        <input type="date" aria-label="Đến ngày" value={toDate} onChange={event => setToDate(event.target.value)} />
      </label>
      {hasAnyFilterInput && (
        <Button type="button" variant="secondary" onClick={clearFilters}>
          Xóa bộ lọc
        </Button>
      )}
      {text.trim().length === 1 && <small className="ops-muted">Nhập ít nhất 2 ký tự để tìm.</small>}
      {invalidDateRange && <small role="alert" className="visit-board__date-error">Ngày bắt đầu phải nhỏ hơn hoặc bằng ngày kết thúc.</small>}
    </div>}
    {notice && <p role="status" className="visit-board__notice">{notice}</p>}
    {hasBoard && tab === 'needs' && <NeedsActionTable list={needs} rows={needsRows} filtering={filtering} api={api} workAreas={workAreas} openableIds={openableIds} onAction={onAction} returnTo={returnTo} />}
    {hasBoard && tab === 'needs' && (needsRows.length > 0 || pages.hasPrev || pages.hasNext) && (
      <VisitPaginationBar
        page={pages.page}
        hasPrev={pages.hasPrev}
        hasNext={pages.hasNext}
        onPrev={pages.goPrev}
        onNext={pages.goNext}
        loading={needs.status === 'loading'}
        limit={limit}
        onLimitChange={setLimit}
      />
    )}
    {hasBoard && tab === 'all' && (
      <AllVisitsTable
        api={api}
        filters={allFilters}
        workAreas={workAreas}
        onWorkflow={setWorkflowId}
        onOpenDispatch={onOpenDispatch}
        openableIds={openableIds}
        returnTo={returnTo}
        limit={limit}
        onLimitChange={setLimit}
        paginationSlot={(p) => !handoverVisitId && (
          <VisitPaginationBar
            page={p.page}
            hasPrev={p.hasPrev}
            hasNext={p.hasNext}
            onPrev={p.onPrev}
            onNext={p.onNext}
            loading={p.loading}
            limit={p.limit}
            onLimitChange={p.onLimitChange}
          />
        )}
      />
    )}
    {workflowId && api.visitWorkflow && <VisitWorkflowReview visitId={workflowId} api={api} onClose={()=>setWorkflowId(null)} onChanged={()=>{needs.retry();onChanged?.();}} />}
    {closing && <CloseVisitDialog key={closing} visitId={closing} api={api} canVerify={canVerifyClosure} onClose={() => setClosing(null)} onClosed={afterClosed} />}
    {bookingChangeId && <StaffBookingChangeDialog key={bookingChangeId} api={bookingChangeApi} requestId={bookingChangeId}
      onClose={refresh => {
        setBookingChangeId(null);
        if (refresh) { needs.retry(); onChanged?.(); }
      }}
      onDecision={result => {
        setBookingChangeId(null);
        setNotice(staffBookingChangeMessages[result.messageCode]);
        needs.retry(); onChanged?.();
      }} />}
    {withdrawal && api.withdrawalReview && <WithdrawalReviewDialog visitId={withdrawal} api={api} onReassign={onReassign && (() => onReassign(withdrawal, returnTo))} onClose={() => {
      setWithdrawal(null); onWithdrawalDismiss?.();
    }} onDone={() => {
      setWithdrawal(null); onWithdrawalDismiss?.(); needs.retry(); onChanged?.(); setNotice('Đã ghi nhận kết quả yêu cầu rút ca.');
    }} />}
    {cancelling && api.cancelVisit && <StaffCancelVisitDialog
      open={Boolean(cancelling)}
      visit={cancelling}
      reasons={staffCancelReasonsForRow(cancelling)}
      onSubmit={api.cancelVisit}
      onClose={() => setCancelling(null)}
      onCancelled={result => {
        setCancelling(null);
        setNotice(staffCancellationResultMessage(result));
        needs.retry();
        onChanged?.();
      }}
    />}
  </section>;
}
