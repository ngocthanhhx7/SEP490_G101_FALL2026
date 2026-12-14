import { AccessNoteButton } from '../visit-board/AccessNoteButton.jsx';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import { Button, Dialog, Notice, Toast } from '../../../components/ui/index.js';
import { formatDispatchTimeRange, formatLocationLabel, formatPetSummary } from '../../../utils/dispatch-format.js';
import { DispatchSitterPicker } from '../DispatchSitterPicker.jsx';
import { DispatchAnalysisTab } from './DispatchAnalysisTab.jsx';
import { DispatchHistoryTab } from './DispatchHistoryTab.jsx';
import './dispatch-detail.css';

function useCompactMedia(query) {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(query).matches
      : false
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mql = window.matchMedia(query);
    const update = () => setMatches(mql.matches);
    update();
    mql.addEventListener?.('change', update);
    return () => mql.removeEventListener?.('change', update);
  }, [query]);
  return matches;
}

const STATE_BADGE_MAP = {
  NEEDS_STAFF: { label: 'Cần nhân viên xử lý', tone: 'ddw-badge ddw-badge--warning' },
  AWAITING_RESPONSE: { label: 'Đang chờ phản hồi', tone: 'ddw-badge' },
  SYSTEM_SEARCHING: { label: 'Hệ thống đang tìm người', tone: 'ddw-badge ddw-badge--muted' }
};

export function DispatchDetailWorkspace({
  active,
  api,
  command,
  commandMessage,
  selectedSitter,
  validSelection,
  workAreas = [],
  selectedDetails,
  addingInvitation,
  proposal,
  toastMessage,
  reviewLabel,
  onToggleAddingInvitation,
  onProposed,
  onDismissToast,
  onClose
}) {
  const overdue = active?.reviewCode === 'SHIFT_START_REACHED';
  const defaultTab = active?.dispatchState === 'NEEDS_STAFF' && !overdue ? 'picker' : 'history';
  const [userTab, setUserTab] = useState(null);
  const tab = userTab ?? defaultTab;
  const setTab = setUserTab;
  const tabRefs = useRef([]);
  const [previewData, setPreviewData] = useState(null);
  const [reasonOpen, setReasonOpen] = useState(false);
  const compactHeader = useCompactMedia('(max-width: 899px)');
  const compactTabs = useCompactMedia('(max-width: 599px)');

  const areaLabel = useCallback(
    code => workAreas.find(item => item.code === code)?.label ?? code ?? 'Chưa rõ khu vực',
    [workAreas]
  );

  if (!active) return null;

  const stateBadge = overdue
    ? { label: 'Đã quá giờ bắt đầu', tone: 'ddw-badge ddw-badge--danger' }
    : (STATE_BADGE_MAP[active.dispatchState] ?? { label: 'Đang kiểm tra', tone: 'ddw-badge ddw-badge--muted' });

  const autoEligible = active.diagnostics?.eligible;
  const autoRegistered = active.diagnostics?.registered;
  const manualEligible = previewData?.diagnostics?.eligible;
  const manualRegistered = previewData?.diagnostics?.registered;
  const hasDivergence = Number.isInteger(autoEligible) && Number.isInteger(manualEligible) && autoEligible !== manualEligible;
  const timeRange = formatDispatchTimeRange(active.startAt, active.endAt);
  const petSummary = formatPetSummary(active);
  const locationLabel = formatLocationLabel(active.location);
  const placeSummary = [active.serviceAddress, locationLabel, areaLabel(active.areaCode)].filter(Boolean).join(' · ');
  const reasonText = active.reviewCode ? reviewLabel(active.reviewCode) : 'Hệ thống đang điều phối';

  const tabs = [
    { id: 'picker', label: compactTabs ? 'Chọn người' : 'Chọn người chăm sóc' },
    { id: 'analysis', label: compactTabs ? 'Phân tích' : 'Phân tích điều phối' },
    { id: 'history', label: compactTabs ? 'Lịch sử' : 'Lịch sử điều phối' }
  ];

  function handleTabKeyDown(event, index) {
    let nextIndex = null;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabs.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    setTab(tabs[nextIndex].id);
    tabRefs.current[nextIndex]?.focus();
  }

  return <Dialog
    open
    hideHeader
    title="Chi tiết điều phối"
    className="ops-dialog ddw-dialog"
    dismissible={!command.busy && !command.pending}
    onClose={onClose}
  >
    <div className="ddw-root">
      <Toast message={toastMessage} onClose={onDismissToast} />
      <header className="ddw-header">
        <div className="ddw-header__title">
          <h2>Chi tiết điều phối</h2>
          <span className={stateBadge.tone}>{stateBadge.label}</span>
        </div>
        <div className="ddw-header__actions">
          <AccessNoteButton row={active} api={api} />
          {!overdue && active.dispatchState === 'NEEDS_STAFF' && !proposal && api.candidates && (
            <Button
              variant="secondary"
              title="Gửi lời mời tự động đến nhóm người chăm sóc phù hợp"
              disabled={command.busy || command.pending}
              onClick={() => command.execute(key => api.invite(active.id, active.version, key, undefined))}
            >
              Gửi mời tự động
            </Button>
          )}
          <Button variant="secondary" disabled={command.busy || command.pending} onClick={() => onClose('button')}>
            Đóng
          </Button>
        </div>
      </header>

      <section className="ddw-summary-bar" aria-label="Thông tin tóm tắt ca chăm sóc">
        <div className="ddw-summary-bar__main">
          <div className="ddw-summary-bar__heading">
            <strong>{active.serviceDisplayName || active.serviceName || 'Chưa rõ dịch vụ'}</strong>
            {timeRange && <span>{timeRange}</span>}
          </div>
          <p className="ddw-summary-bar__details">
            {active.bookingCode && <span>Booking: <strong>{active.bookingCode}</strong> · </span>}
            <span>Khách: <strong>{active.customerName ?? 'Khách hàng'}</strong></span>
            {petSummary && <span> · Thú cưng: <strong>{petSummary}</strong></span>}
            {placeSummary && <span> · {placeSummary}</span>}
          </p>
          {active.handoverRequired && <p className="ddw-handover-note">Buổi này đã có người chăm sóc trước. Người nhận mới phải xác nhận bàn giao ít nhất 1 giờ trước buổi; nếu nhận khi còn chưa tới 1 giờ thì xác nhận ngay, trước khi check-in.</p>}
          {compactHeader ? (
            <div className="ddw-summary-reason">
              <button
                type="button"
                className="ddw-summary-reason__toggle"
                aria-expanded={reasonOpen}
                onClick={() => setReasonOpen(value => !value)}
              >
                {reasonOpen ? 'Ẩn lý do cần xử lý' : 'Xem lý do cần xử lý'}
              </button>
              {reasonOpen && <p className="ddw-summary-bar__meta">{reasonText}</p>}
            </div>
          ) : (
            <p className="ddw-summary-bar__meta">{reasonText}</p>
          )}
        </div>
        {hasDivergence && (
          <div className="ddw-divergence-callout">
            <span>
              Tự động: <strong>{autoEligible}/{autoRegistered}</strong> phù hợp · Thủ công: <strong>{manualEligible}/{manualRegistered}</strong> đủ điều kiện
            </span>
            <Button variant="secondary" onClick={() => setTab('analysis')}>Xem so sánh</Button>
          </div>
        )}
      </section>

      <div className="ddw-tabs" role="tablist" aria-label="Các mục chi tiết điều phối">
        {tabs.map((item, index) => (
          <button
            key={item.id}
            ref={node => { tabRefs.current[index] = node; }}
            type="button"
            role="tab"
            className="ddw-tab"
            aria-selected={tab === item.id}
            tabIndex={tab === item.id ? 0 : -1}
            onClick={() => setTab(item.id)}
            onKeyDown={event => handleTabKeyDown(event, index)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="ddw-body">
        {commandMessage && (commandMessage.startsWith('Đã giao buổi cho')
          ? <Notice state="success" title="Giao buổi thành công">{commandMessage}</Notice>
          : <p role="status">{commandMessage}</p>)}
        {command.pending && (
          <div>
            <Button disabled={command.busy} onClick={command.retry}>
              Kiểm tra lại yêu cầu
            </Button>
          </div>
        )}

        {!active.pendingInvitation && !overdue && active.dispatchState === 'NEEDS_STAFF' && api.candidates && (
          <DispatchSitterPicker
            key={`${active.id}:${active.startAt}:${active.requestedSitterId ? 'REPLACEMENT' : 'MANUAL'}`}
            active={tab === 'picker'}
            row={active}
            workAreas={workAreas}
            api={api}
            command={command}
            selectedSitter={selectedSitter}
            onProposed={onProposed}
            onPreviewChange={setPreviewData}
          />
        )}

        {tab === 'picker' && (
          active.pendingInvitation ? (
            <div className="ddw-panel">
              <p><strong>{active.pendingInvitationCount ?? 1} lời mời đang chờ phản hồi.</strong></p>
              <p className="ddw-candidate-sub">
                Chuyển sang tab Lịch sử điều phối để xem danh sách lời mời đang chờ hoặc gửi thêm lời mời.
              </p>
              <div>
                <Button variant="secondary" onClick={() => setTab('history')}>Xem lời mời & lịch sử</Button>
              </div>
            </div>
          ) : overdue ? (
            <div className="ddw-panel">
              <p>Cần khách xác nhận lịch mới trước khi tìm lại.</p>
              <div>
                <Button variant="secondary" onClick={() => setTab('history')}>Mở đề xuất đổi lịch</Button>
              </div>
            </div>
          ) : active.dispatchState === 'NEEDS_STAFF' && api.candidates ? (
            null
          ) : active.dispatchState === 'NEEDS_STAFF' ? (
            <div className="ddw-panel">
              <Button
                disabled={
                  command.busy ||
                  command.pending ||
                  !validSelection ||
                  Boolean(selectedSitter && active.requestedSitterId && active.requestedSitterId !== selectedSitter)
                }
                onClick={() => command.execute(key => api.invite(active.id, active.version, key, selectedSitter || undefined))}
              >
                <Send size={18} />
                {selectedSitter ? 'Mời người đã chọn' : 'Gửi mời tự động'}
              </Button>
            </div>
          ) : (
            <div className="ddw-panel">
              <p>Hệ thống đang tìm người nhận ca</p>
            </div>
          )
        )}

        {tab === 'analysis' && (
          <DispatchAnalysisTab active={active} previewData={previewData} />
        )}

        {tab === 'history' && (
          <DispatchHistoryTab
            active={active}
            api={api}
            command={command}
            selectedSitter={selectedSitter}
            workAreas={workAreas}
            selectedDetails={selectedDetails}
            addingInvitation={addingInvitation}
            onToggleAddingInvitation={onToggleAddingInvitation}
            onProposed={onProposed}
            onPreviewChange={setPreviewData}
          />
        )}
      </div>
    </div>
  </Dialog>;
}
