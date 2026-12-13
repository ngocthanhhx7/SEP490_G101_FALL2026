import { useCallback, useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { COMMON_MESSAGES } from '../../constants/common-messages.js';
import {
  GROOMING_STAFF_STATUS_LABELS, GROOMING_STAFF_TABS, MSG142, MSG143, MSG164, msg174
} from '../../constants/grooming-messages.js';
import { useSession } from '../../contexts/SessionContext.jsx';
import { hasRole } from '../../utils/role-access.js';
import {
  formatStaffVnd, formatVietnamDateLong, formatVietnamDateShort, formatVietnamTime,
  shiftVietnamDate, vietnamTodayDate
} from '../../utils/grooming-staff-format.js';
import {
  StaffGroomingDetailPanel, canMarkNoShowNow, canMarkPickedUpNow, resolveDisplayStatus
} from './StaffGroomingDetailPanel.jsx';
import './day-off-review.css';
import './staff-grooming-resolution.css';

const EMPTY_COUNTS = Object.freeze({ today: 0, in_progress: 0, ready: 0, unpaid: 0 });

function formatListSubline(item, activeTab, statusKey) {
  if (activeTab === 'unpaid' || statusKey === 'NOT_PAID') {
    return Number.isSafeInteger(item.remainingDueVnd) && item.remainingDueVnd > 0
      ? `Còn ${formatStaffVnd(item.remainingDueVnd)}`
      : 'Còn tiền chưa thu';
  }
  if (item.hasPickup) {
    return item.pickedUpAt ? 'Đón tận nhà · Đã đón' : 'Đón tận nhà · Chưa đón';
  }
  return 'Tự mang bé đến';
}

const EMPTY_FACILITY_COUNTS = Object.freeze({ waiting: 0, inProgress: 0, ready: 0, completed: 0, total: 0 });
const FACILITY_STAGE_LABELS = Object.freeze({
  WAITING: 'Chờ tiếp nhận',
  IN_PROGRESS: 'Đang thực hiện',
  READY: 'Sẵn sàng bàn giao',
  COMPLETED: 'Đã hoàn thành',
  CANCELLED: 'Đã huỷ'
});
const FACILITY_WORKFLOW_LABELS = Object.freeze({
  GROOMING: 'Grooming tại cửa hàng',
  VISIT_BASED: 'Theo buổi tại cửa hàng'
});
const FACILITY_PAYMENT_LABELS = Object.freeze({
  PAID: 'Đã thu đủ',
  PARTIAL: 'Thu một phần',
  UNPAID: 'Chờ thu tiền',
  AWAITING_PAYMENT: 'Chờ VietQR',
  NO_CHARGE: 'Không phát sinh'
});

function formatCounterCancelRequiredError(canCounterBooking) {
  return canCounterBooking
    ? 'Lịch này còn giao dịch VietQR tại quầy đang chờ thanh toán. Vui lòng huỷ hoặc đối soát giao dịch tại màn Đặt dịch vụ tại quầy trước khi xử lý lịch.'
    : 'Lịch này còn giao dịch VietQR tại quầy đang chờ thanh toán. Vui lòng chuyển thu ngân hoặc nhân viên quầy huỷ hoặc đối soát giao dịch trước khi tiếp tục.';
}

function mapCheckInError(failure, canCounterBooking) {
  if (failure?.code === 'VERSION_CONFLICT') return 'Lịch đã thay đổi. Tải lại lịch trước khi check-in.';
  if (failure?.code === 'GROOMING_ALREADY_CHECKED_IN') return 'Lịch hẹn này đã được check-in.';
  if (failure?.code === 'GROOMING_CHECKIN_WRONG_DATE') return 'Chỉ có thể check-in cho lịch tại cửa hàng của hôm nay.';
  if (failure?.code === 'GROOMING_SITTER_CONFLICT') return 'Mỗi thú cưng phải được giao cho một người chăm sóc khác nhau.';
  if (failure?.code === 'GROOMING_SITTER_NOT_ELIGIBLE') return 'Người chăm sóc được chọn không đủ kỹ năng hoặc không còn trống ca.';
  if (failure?.code === 'COUNTER_CHECKOUT_CANCEL_REQUIRED') {
    return formatCounterCancelRequiredError(canCounterBooking);
  }
  if (failure?.status === 422) return 'Vui lòng kiểm tra ảnh, tình trạng thực tế, phụ phí và người chăm sóc cho từng thú.';
  return 'Không check-in được lịch tại cửa hàng. Vui lòng kiểm tra lại và thử lại.';
}

export function StaffGroomingResolutionPage({ api }) {
  const session = useSession({ optional: true });
  const currentUser = session?.user ?? null;
  const canCounterBooking = hasRole(currentUser, 'ADMIN') || hasRole(currentUser, 'SALE_STAFF');
  const counterBookingPath = '/sale-staff/counter-booking';
  const [params, setParams] = useSearchParams();
  const [code, setCode] = useState(params.get('code') ?? '');
  const [record, setRecord] = useState(null);
  const [pickedItem, setPickedItem] = useState(null);
  const [detailSnapshot, setDetailSnapshot] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [action, setAction] = useState(null);
  const [choices, setChoices] = useState([]);
  const [sitterId, setSitterId] = useState('');
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [called, setCalled] = useState(false);
  const [pickupState, setPickupState] = useState('');
  const [refunds, setRefunds] = useState({ key: null, status: 'idle', items: [] });
  const [searchStatus, setSearchStatus] = useState('idle');
  const [searchRevision, setSearchRevision] = useState(0);
  const [refundRevision, setRefundRevision] = useState(0);
  const [selectedDate, setSelectedDate] = useState(vietnamTodayDate);
  const [todayDate, setTodayDate] = useState(vietnamTodayDate);
  const [dateCustomized, setDateCustomized] = useState(false);
  const [activeTab, setActiveTab] = useState('today');
  const [listState, setListState] = useState({ status: 'idle', items: [], counts: EMPTY_COUNTS, serverNow: null });
  const [listRevision, setListRevision] = useState(0);
  const [viewMode, setViewMode] = useState('list');
  const [facilityWorkflow, setFacilityWorkflow] = useState('');
  const [facilityStage, setFacilityStage] = useState('');
  const [facilitySearch, setFacilitySearch] = useState('');
  const [scheduleState, setScheduleState] = useState({
    status: 'idle',
    counts: EMPTY_FACILITY_COUNTS,
    lanes: [],
    items: []
  });
  const generation = useRef(0);
  const activeCode = params.get('code') ?? '';
  const paymentCancelled = params.get('cancel') === 'true'
    || ['CANCELLED', 'FAILED'].includes((params.get('status') ?? '').toUpperCase());
  const clearCancelParams = useCallback(() => {
    if (!params.get('cancel') && !params.get('status')) return;
    const next = new globalThis.URLSearchParams(params);
    next.delete('cancel');
    next.delete('status');
    setParams(next, { replace: true });
  }, [params, setParams]);
  const supportsList = typeof api?.list === 'function';
  const supportsFacilitySchedule = typeof api?.facilitySchedule === 'function';
  const basePicked = activeCode
    ? (record?.code === activeCode ? record : null)
    : (supportsList ? pickedItem : null);
  const selectedRecord = basePicked && detailSnapshot?.id === basePicked.id && detailSnapshot?.version === basePicked.version
    ? detailSnapshot
    : basePicked;
  const detailReady = activeCode ? searchStatus === 'success' : Boolean(selectedRecord);
  const refundKey = selectedRecord ? `${selectedRecord.id}:${selectedRecord.version}` : null;
  const activeRefunds = refundKey && refunds.key === refundKey ? refunds : { status: 'loading', items: [] };

  useEffect(() => {
    if (!supportsList) return undefined;
    let alive = true;
    setListState(current => ({ ...current, status: 'loading' }));
    api.list({ tab: activeTab, date: selectedDate }).then(result => {
      if (!alive) return;
      if (result?.today) setTodayDate(result.today);
      const items = result?.items ?? [];
      setListState({
        status: 'success',
        items,
        counts: result?.counts ?? EMPTY_COUNTS,
        serverNow: result?.serverNow ?? null
      });
      setPickedItem(current => {
        if (!items.length) return null;
        if (current) {
          const refreshed = items.find(item => item.id === current.id);
          if (refreshed) return refreshed;
        }
        return items[0];
      });
    }).catch(() => {
      if (!alive) return;
      setListState(current => ({ status: 'error', items: [], counts: current.counts, serverNow: current.serverNow }));
    });
    return () => { alive = false; };
  }, [api, supportsList, activeTab, selectedDate, listRevision]);

  useEffect(() => {
    if (!supportsFacilitySchedule) return undefined;
    let alive = true;
    setScheduleState(current => ({ ...current, status: 'loading' }));
    api.facilitySchedule({
      date: selectedDate,
      workflow: facilityWorkflow || undefined,
      stage: facilityStage || undefined,
      search: facilitySearch.trim() || undefined,
      limit: 100
    }).then(result => {
      if (!alive) return;
      setScheduleState({
        status: 'success',
        counts: result?.counts ?? EMPTY_FACILITY_COUNTS,
        lanes: result?.lanes ?? [],
        items: result?.items ?? []
      });
    }).catch(() => {
      if (!alive) return;
      setScheduleState(current => ({
        status: 'error',
        counts: current.counts,
        lanes: current.lanes,
        items: []
      }));
    });
    return () => { alive = false; };
  }, [api, supportsFacilitySchedule, selectedDate, facilityWorkflow, facilityStage, facilitySearch, listRevision]);

  useEffect(() => {
    if (activeCode || !pickedItem?.id || typeof api?.read !== 'function') return undefined;
    if (pickedItem.status !== 'BOOKED' && !pickedItem.canCheckIn) return undefined;
    let alive = true;
    api.read(pickedItem.id).then(full => {
      if (alive && full?.id === pickedItem.id) setDetailSnapshot(full);
    }).catch(() => { /* fallback to list item snapshot */ });
    return () => { alive = false; };
  }, [api, activeCode, pickedItem?.id, pickedItem?.version, pickedItem?.status, pickedItem?.canCheckIn]);

  useEffect(() => {
    const current = activeCode;
    const token = ++generation.current;
    setRecord(null);
    setDetailSnapshot(null);
    setRefunds({ key: null, status: 'idle', items: [] });
    if (!current) { setSearchStatus('idle'); return; }
    let alive = true;
    setSearchStatus('loading');
    api.search(current).then(row => {
      if (!alive || token !== generation.current) return;
      setRecord(row);
      setSearchStatus(row ? 'success' : 'empty');
    }).catch(() => {
      if (!alive || token !== generation.current) return;
      setSearchStatus('error');
      setError('Không tải được lịch tại cửa hàng.');
    });
    return () => { alive = false; };
  }, [api, activeCode, searchRevision]);

  useEffect(() => {
    if (!refundKey) return;
    let active = true;
    setRefunds({ key: refundKey, status: 'loading', items: [] });
    if (typeof api.refunds !== 'function') {
      setRefunds({ key: refundKey, status: 'error', items: [] });
      return () => { active = false; };
    }
    api.refunds(selectedRecord.id).then(result => {
      if (active) setRefunds({ key: refundKey, status: 'success', items: result.items ?? [] });
    }).catch(() => {
      if (active) setRefunds({ key: refundKey, status: 'error', items: [] });
    });
    return () => { active = false; };
  }, [api, refundKey, selectedRecord?.id, refundRevision]);

  function openAppointmentCode(targetCode) {
    if (busy || !targetCode) return;
    generation.current++;
    setCode(targetCode);
    setRecord(null);
    setDetailSnapshot(null);
    setRefunds({ key: null, status: 'idle', items: [] });
    setSearchStatus('loading');
    setChoices([]);
    setSitterId('');
    setError(''); setSuccess(''); setAction(null);
    setSearchRevision(value => value + 1);
    setParams({ code: targetCode });
  }

  function selectListItem(item) {
    if (busy || !item) return;
    generation.current++;
    const sameRow = pickedItem?.id === item.id;
    setPickedItem(item);
    if (!sameRow) setDetailSnapshot(null);
    setCode(item.code ?? '');
    setChoices([]);
    setSitterId('');
    setError(''); setSuccess(''); setAction(null);
    if (activeCode) setParams({});
  }

  function search(event) {
    event.preventDefault();
    openAppointmentCode(code.trim());
  }

  async function choose(actionName, pet, extra = {}) {
    if (!selectedRecord || !detailReady || busy) return;
    const token = ++generation.current;
    const currentId = selectedRecord.id;
    setAction({ type: actionName, pet, ...extra });
    setChoices([]); setSitterId(''); setCalled(false); setReason(''); setReasonError(''); setPickupState(''); setError(''); setSuccess('');
    if (actionName === 'assign') {
      try {
        const people = await api.candidates(currentId, pet.id);
        if (token === generation.current) setChoices(people);
      } catch (failure) {
        if (token === generation.current) {
          setError(failure?.code === 'GROOMING_PET_ALREADY_STARTED'
            ? 'Không thể đổi người chăm sóc khi bé đã bắt đầu làm.'
            : 'Không tải được danh sách nhân viên grooming phù hợp.');
          setChoices([]);
        }
      }
    }
  }

  async function refreshAfterMutation(targetId, token) {
    if (supportsList) setListRevision(value => value + 1);
    if (typeof api.read === 'function') {
      const updated = await api.read(targetId);
      if (token === generation.current) {
        if (activeCode) setRecord(updated);
        else {
          setPickedItem(updated);
          setDetailSnapshot(updated);
        }
        setRefundRevision(value => value + 1);
      }
    }
  }

  async function handleMarkPickedUp(target) {
    if (!target || busy || typeof api.markPickedUp !== 'function' || !canMarkPickedUpNow(target)) return;
    if (activeRefunds.status !== 'success') return;
    const token = generation.current;
    setBusy(true); setError(''); setSuccess(''); setAction(null);
    try {
      const result = await api.markPickedUp(target.id, { expectedVersion: target.version });
      if (token !== generation.current) return;
      const names = (result?.petNames?.length ? result.petNames : (target.pets ?? []).map(p => p.name)).join(', ');
      setSuccess(msg174(names));
      await refreshAfterMutation(target.id, token);
    } catch (failure) {
      if (token !== generation.current) return;
      setError(failure?.code === 'GROOMING_PICKUP_TOO_EARLY'
        ? 'Chỉ có thể ghi nhận Đã đón từ 2 giờ trước giờ hẹn.'
        : failure?.code === 'GROOMING_ALREADY_PICKED_UP'
          ? 'Lịch hẹn này đã được ghi nhận Đã đón.'
          : failure?.code === 'VERSION_CONFLICT'
            ? 'Lịch đã thay đổi. Tải lại lịch trước khi thao tác.'
            : 'Không ghi nhận được Đã đón. Kiểm tra điều kiện và thử lại.');
    } finally { setBusy(false); }
  }

  async function handleCheckInSuccess(result) {
    const token = generation.current;
    setError('');
    setAction(null);
    setSuccess(result?.status === 'CANCELLED'
      ? 'Đã huỷ các thú không áp dụng phụ phí.'
      : MSG143);
    await refreshAfterMutation(selectedRecord.id, token);
  }

  function handleCheckInError(failure) {
    setSuccess('');
    setError(mapCheckInError(failure, canCounterBooking));
  }

  async function handleMarkNoShow(target) {
    if (!target || busy || typeof api.markNoShow !== 'function' || !canMarkNoShowNow(target)) return;
    if (activeRefunds.status !== 'success') return;
    const token = generation.current;
    setBusy(true); setError(''); setSuccess(''); setAction(null);
    try {
      await api.markNoShow(target.id, { expectedVersion: target.version });
      if (token !== generation.current) return;
      setSuccess(MSG142);
      await refreshAfterMutation(target.id, token);
    } catch (failure) {
      if (token !== generation.current) return;
      setError(failure?.code === 'GROOMING_NO_SHOW_TOO_EARLY'
        ? 'Chỉ có thể ghi nhận khách không đến sau 30 phút kể từ đầu khung giờ.'
        : failure?.code === 'GROOMING_ALREADY_NO_SHOW'
          ? 'Lịch hẹn này đã được ghi nhận khách không đến.'
          : failure?.code === 'GROOMING_NO_SHOW_NOT_ELIGIBLE'
            ? 'Chỉ có thể ghi nhận khách không đến khi lịch chưa check-in và chưa đón thú.'
            : failure?.code === 'VERSION_CONFLICT'
              ? 'Lịch đã thay đổi. Tìm lại lịch trước khi thao tác.'
              : failure?.code === 'COUNTER_CHECKOUT_CANCEL_REQUIRED'
                ? formatCounterCancelRequiredError(canCounterBooking)
                : 'Không ghi nhận được khách không đến. Kiểm tra điều kiện và thử lại.');
    } finally { setBusy(false); }
  }

  async function save() {
    if (!action || busy || !selectedRecord || !detailReady || activeRefunds.status !== 'success') return;
    const id = selectedRecord.id, version = selectedRecord.version, token = generation.current, selectedAction = action;
    if (selectedAction.type === 'shop-cancel' && !reason.trim()) {
      setReasonError(COMMON_MESSAGES.MSG01);
      return;
    }
    setBusy(true); setError(''); setSuccess(''); setReasonError('');
    try {
      let result;
      if (selectedAction.type === 'assign') {
        result = await api.assign(id, selectedAction.pet.id, sitterId, version);
      } else if (selectedAction.type === 'shop-cancel') {
        result = await api.cancelAppointment(id, {
          reason: reason.trim(),
          expectedVersion: version,
          ...(selectedRecord.hasPickup ? { pickupTransportState: pickupState } : {})
        });
      } else {
        result = await api.cancel(id, selectedAction.pet.id, {
          customerContacted: called, reason: reason.trim(),
          expectedVersion: version,
          ...(selectedRecord.hasPickup ? { pickupTransportState: pickupState } : {})
        });
      }
      if (token !== generation.current) return;
      if (selectedAction.type === 'assign') {
        setSuccess('Đã phân công Pet Sitter đủ kỹ năng grooming cho thú được check-in.');
      } else if (selectedAction.type === 'shop-cancel') {
        const refundNote = result?.refundRecordedVnd > 0
          ? ` Khoản hoàn ghi nhận: ${result.refundRecordedVnd.toLocaleString('vi-VN')} VNĐ; kế toán Paw World chuyển khoản ngoài hệ thống.`
          : '';
        setSuccess(`${MSG164}${refundNote}`);
      } else {
        setSuccess(`Đã hủy miễn phí cho thú. Khoản hoàn ghi nhận: ${result.refundRecordedVnd.toLocaleString('vi-VN')} VNĐ; kế toán Paw World chuyển khoản ngoài hệ thống.`);
      }
      setAction(null);
      await refreshAfterMutation(id, token);
    } catch (failure) {
      if (token !== generation.current) return;
      setError(failure?.code === 'VERSION_CONFLICT' ? 'Lịch đã thay đổi. Tìm lại lịch trước khi thao tác.'
        : failure?.code === 'GROOMING_PET_ALREADY_STARTED' ? 'Không thể đổi người chăm sóc khi bé đã bắt đầu làm.'
          : failure?.code === 'GROOMING_CANCEL_PAST_DATE' ? 'Chỉ có thể huỷ lịch hẹn trong hôm nay hoặc ngày sau.'
            : failure?.code === 'GROOMING_NOT_CANCELLABLE' ? 'Chỉ có thể huỷ cả lịch khi khách chưa đến.'
              : failure?.code === 'PICKUP_STATUS_REQUIRED' ? 'Cần xác nhận xe đón đã xuất phát hay chưa.'
                : failure?.code === 'COUNTER_CHECKOUT_CANCEL_REQUIRED'
                  ? formatCounterCancelRequiredError(canCounterBooking)
                  : failure?.code === 'GROOMING_SITTER_NOT_ELIGIBLE' ? 'Pet Sitter không đủ kỹ năng hoặc không còn rảnh ca.'
                    : failure?.code === 'GROOMING_PRICE_REVIEW_REQUIRED' || failure?.code === 'GROOMING_PAYMENT_REVIEW_REQUIRED'
                      ? 'Số tiền trong lịch cần kiểm tra trước khi ghi nhận hoàn.'
                      : 'Không xử lý được lịch tại cửa hàng. Kiểm tra điều kiện và thử lại.');
    } finally { setBusy(false); }
  }

  const nowClock = formatVietnamTime(listState.serverNow ?? new Date().toISOString());
  const visitBasedFacilityItems = scheduleState.items.filter(item => item.executionWorkflow === 'VISIT_BASED');
  const filteredScheduleGroomingCodes = supportsFacilitySchedule && (facilityWorkflow === 'GROOMING' || facilityStage || facilitySearch.trim())
    ? new Set(scheduleState.items.filter(item => item.executionWorkflow === 'GROOMING').map(item => item.code))
    : null;
  const visibleGroomingItems = filteredScheduleGroomingCodes && activeTab !== 'unpaid'
    ? listState.items.filter(item => filteredScheduleGroomingCodes.has(item.code))
    : listState.items;

  return <main className="workspace-page staff-grooming-resolution">
    <header className="workspace-page-heading staff-grooming__topbar">
      <div className="staff-grooming__heading">
        <h1>Lịch tại cửa hàng</h1>
        <p className="staff-grooming__subtitle">
          Tiếp nhận, điều phối và bàn giao thú cưng cho tất cả dịch vụ thực hiện tại cửa hàng.
        </p>
      </div>
      {canCounterBooking && (
        <div className="workspace-heading-actions">
          <Link to={counterBookingPath} className="pwc-button pwc-button--primary staff-grooming__cta-link">
            <Plus size={16} aria-hidden="true" />
            Tạo lịch
          </Link>
        </div>
      )}
    </header>
    {(supportsFacilitySchedule || supportsList) && (
      <div className="staff-grooming__calendar-toolbar">
        {supportsFacilitySchedule && (
          <div className="pwc-segmented staff-grooming__view-toggle" role="group" aria-label="Chế độ xem lịch tại cửa hàng">
            <button
              type="button"
              aria-pressed={viewMode === 'list'}
              className={viewMode === 'list' ? 'staff-grooming__view-btn staff-grooming__view-btn--active' : 'staff-grooming__view-btn'}
              onClick={() => setViewMode('list')}>
              Danh sách
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'day'}
              className={viewMode === 'day' ? 'staff-grooming__view-btn staff-grooming__view-btn--active' : 'staff-grooming__view-btn'}
              onClick={() => setViewMode('day')}>
              Lịch ngày
            </button>
          </div>
        )}
        {(supportsList || supportsFacilitySchedule) && <div className="staff-grooming__date-toolbar" aria-label="Chọn ngày xem lịch tại cửa hàng">
          <div className="staff-grooming__date-controls">
            <button
              type="button"
              className="staff-grooming__nav-btn"
              aria-label="Ngày trước"
              disabled={busy}
              onClick={() => { setDateCustomized(true); setSelectedDate(current => shiftVietnamDate(current, -1)); }}>
              ‹
            </button>
            <div className="staff-grooming__date-field">
              <span className="staff-grooming__date-pretty" aria-hidden="true">
                {formatVietnamDateLong(selectedDate)}
              </span>
              <input
                type="date"
                aria-label="Ngày"
                value={selectedDate}
                disabled={busy}
                onClick={event => { try { event.currentTarget.showPicker?.(); } catch { /* ignore */ } }}
                onChange={event => { if (event.target.value) { setDateCustomized(true); setSelectedDate(event.target.value); } }}
              />
            </div>
            <button
              type="button"
              className="staff-grooming__nav-btn"
              aria-label="Ngày sau"
              disabled={busy}
              onClick={() => { setDateCustomized(true); setSelectedDate(current => shiftVietnamDate(current, 1)); }}>
              ›
            </button>
            <button
              type="button"
              className="staff-grooming__today-btn"
              disabled={busy || (!dateCustomized && selectedDate === todayDate) || selectedDate === todayDate}
              onClick={() => { setDateCustomized(false); setSelectedDate(todayDate); }}>
              Hôm nay
            </button>
          </div>
        </div>}
      </div>
    )}

    {supportsFacilitySchedule && (
      <section className="staff-grooming__kpi-grid" aria-label="Tổng quan lịch tại cửa hàng">
        {[
          ['WAITING', scheduleState.counts.waiting, 'Chờ tiếp nhận'],
          ['IN_PROGRESS', scheduleState.counts.inProgress, 'Đang thực hiện'],
          ['READY', scheduleState.counts.ready, 'Sẵn sàng bàn giao'],
          ['COMPLETED', scheduleState.counts.completed, 'Đã hoàn thành']
        ].map(([stageKey, countValue, labelText]) => {
          const active = facilityStage === stageKey;
          return (
            <button
              key={stageKey}
              type="button"
              aria-pressed={active}
              className={`staff-grooming__kpi-card ${active ? 'staff-grooming__kpi-card--active' : ''}`}
              onClick={() => setFacilityStage(current => (current === stageKey ? '' : stageKey))}>
              <strong>{countValue ?? 0}</strong>
              <span>{labelText}</span>
            </button>
          );
        })}
      </section>
    )}

    {supportsFacilitySchedule && (
      <section className="staff-grooming__filter-bar" aria-label="Bộ lọc lịch tại cửa hàng">
        <label className="staff-grooming__filter-search">
          <span className="staff-grooming__sr-label">Tìm khách, thú cưng hoặc mã lịch</span>
          <input
            type="search"
            value={facilitySearch}
            placeholder="Tìm khách, thú cưng, mã lịch..."
            onChange={event => setFacilitySearch(event.target.value)}
          />
        </label>
        <label className="staff-grooming__filter-select">
          <span className="staff-grooming__sr-label">Quy trình</span>
          <select aria-label="Quy trình tại cửa hàng" value={facilityWorkflow} onChange={event => setFacilityWorkflow(event.target.value)}>
            <option value="">Tất cả quy trình</option>
            <option value="GROOMING">Grooming tại cửa hàng</option>
            <option value="VISIT_BASED">Theo buổi tại cửa hàng</option>
          </select>
        </label>
        <label className="staff-grooming__filter-select">
          <span className="staff-grooming__sr-label">Giai đoạn</span>
          <select aria-label="Giai đoạn xử lý" value={facilityStage} onChange={event => setFacilityStage(event.target.value)}>
            <option value="">Tất cả giai đoạn</option>
            <option value="WAITING">Chờ tiếp nhận</option>
            <option value="IN_PROGRESS">Đang thực hiện</option>
            <option value="READY">Sẵn sàng bàn giao</option>
            <option value="COMPLETED">Đã hoàn thành</option>
          </select>
        </label>
      </section>
    )}

    {supportsList && viewMode === 'list' && <div className="staff-grooming__tabbar">
      <div className="staff-grooming__tabs" role="tablist" aria-label="Phân loại lịch tại cửa hàng">
        {GROOMING_STAFF_TABS.map(([tabKey, baseLabel]) => {
          const tabLabel = tabKey === 'today' && dateCustomized && selectedDate !== todayDate
            ? `Trong ngày (${formatVietnamDateShort(selectedDate)})`
            : baseLabel;
          return (
            <button
              key={tabKey}
              type="button"
              role="tab"
              aria-selected={activeTab === tabKey}
              className={activeTab === tabKey ? 'staff-grooming-resolution__tab--active' : undefined}
              disabled={busy}
              onClick={() => setActiveTab(tabKey)}>
              <span>{tabLabel}</span>
              <span className="staff-grooming-resolution__tab-count">{listState.counts[tabKey] ?? 0}</span>
            </button>
          );
        })}
      </div>
      <p className="staff-grooming__clock-note">
        {nowClock ? `Bây giờ ${nowClock} · ` : ''}Còn tiền chưa thu gồm lịch của mọi ngày còn công nợ cần thanh toán
      </p>
    </div>}

    {error && <p role="alert" className="staff-grooming-resolution__banner staff-grooming-resolution__banner--error">{error}</p>}
    {success && <p role="status" className="staff-grooming-resolution__banner staff-grooming-resolution__banner--success">{success}</p>}

    {supportsFacilitySchedule && viewMode === 'day' && (
      <section className="staff-grooming__day-board" aria-label="Lịch ngày theo nhân sự tại cửa hàng">
        {scheduleState.status === 'loading' && !scheduleState.items.length && (
          <p role="status" className="staff-grooming__list-state">Đang tải lịch ngày tại cửa hàng…</p>
        )}
        {scheduleState.status === 'error' && (
          <p role="alert" className="staff-grooming__list-state">
            Không tải được lịch ngày tại cửa hàng.{' '}
            <button type="button" onClick={() => setListRevision(value => value + 1)}>Thử lại</button>
          </p>
        )}
        {scheduleState.status === 'success' && !scheduleState.items.length && (
          <p className="staff-grooming__list-state">Chưa có dịch vụ tại cửa hàng phù hợp bộ lọc trong ngày {formatVietnamDateShort(selectedDate)}.</p>
        )}
        {scheduleState.lanes.length > 0 && (
          <div className="staff-grooming__lanes">
            {scheduleState.lanes.map((lane, idx) => (
              <div key={lane.laneId || lane.sitterId || `lane-${idx}`} className="staff-grooming__lane">
                <header className="staff-grooming__lane-head">
                  <strong>{lane.label || lane.sitterName || 'Chưa phân công'}</strong>
                  <span>{lane.items.length} lịch</span>
                </header>
                <ul className="staff-grooming__lane-items">
                  {lane.items.map(item => (
                    <li key={`${item.executionWorkflow || item.sourceType || 'FACILITY'}-${item.id}`} className={`staff-grooming__lane-card staff-grooming__lane-card--${item.stage}`}>
                      <div className="staff-grooming__lane-card-top">
                        <time dateTime={item.startAt}>{item.startLocalTime || item.localTime || formatVietnamTime(item.startAt)}</time>
                        <span className="staff-grooming__workflow-pill">
                          {FACILITY_WORKFLOW_LABELS[item.executionWorkflow] ?? item.executionWorkflow}
                        </span>
                      </div>
                      <p className="staff-grooming__lane-title">
                        <strong>{item.petNames?.join(', ') || `${item.petCount ?? 1} thú`}</strong>
                        {' · '}
                        <span>{item.customerName || item.code}</span>
                      </p>
                      <p className="staff-grooming-resolution__meta">
                        {item.serviceNames?.join(', ') || item.statusLabel || FACILITY_STAGE_LABELS[item.stage]}
                        {(item.paymentStatus || item.paymentState) ? ` · ${FACILITY_PAYMENT_LABELS[item.paymentStatus || item.paymentState] ?? (item.paymentStatus || item.paymentState)}` : ''}
                      </p>
                      <div className="staff-grooming__lane-actions">
                        {(item.executionWorkflow === 'GROOMING' || item.sourceType === 'GROOMING') ? (
                          <button
                            type="button"
                            className="staff-grooming__secondary-btn"
                            onClick={() => {
                              setViewMode('list');
                              openAppointmentCode(item.code);
                            }}>
                            Mở lịch {item.code}
                          </button>
                        ) : (
                          <Link
                            to={`/staff/bookings/${item.bookingId || item.id}`}
                            state={{ from: '/staff/grooming', fromLabel: 'Lịch tại cửa hàng' }}
                            className="staff-grooming__link-btn">
                            Mở chi tiết {item.code}
                          </Link>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>
    )}

    {viewMode === 'list' && <div className={`staff-grooming__workspace ${supportsList ? '' : 'staff-grooming__workspace--single'}`}>
      {supportsList && <section className="staff-grooming__list-card" aria-label="Danh sách lịch tại cửa hàng">
        <form onSubmit={search} className="staff-grooming__code-search">
          <label className="staff-grooming__code-label">
            <span>Mã lịch tại cửa hàng (GR-xxxx)</span>
            <input
              value={code}
              placeholder="Tìm nhanh theo mã GR-xxxx"
              onChange={event => setCode(event.target.value)}
              required
              pattern="GR-[0-9]{4,}"
              disabled={busy}
            />
          </label>
          <button type="submit" className="staff-grooming__search-btn" disabled={busy}>Tìm lịch</button>
        </form>

        {listState.status === 'loading' && !listState.items.length && (
          <p role="status" className="staff-grooming__list-state">Đang tải danh sách lịch tại cửa hàng…</p>
        )}
        {listState.status === 'error' && (
          <p role="alert" className="staff-grooming__list-state">Không tải được danh sách lịch tại cửa hàng.
            {' '}<button type="button" onClick={() => setListRevision(value => value + 1)}>Thử lại</button>
          </p>
        )}
        {listState.status === 'success' && !visibleGroomingItems.length && !visitBasedFacilityItems.length && (
          <p className="staff-grooming__list-state">Chưa có lịch tại cửa hàng nào trong mục này.</p>
        )}

        {visibleGroomingItems.length > 0 && <div className="staff-grooming__table-wrap">
          <table className="staff-grooming__table" aria-label="Danh sách lịch tại cửa hàng">
            <thead>
              <tr>
                <th scope="col">Giờ</th>
                <th scope="col">Khách hàng</th>
                <th scope="col">Số thú</th>
                <th scope="col">Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {visibleGroomingItems.map(item => {
                const isSelected = selectedRecord?.id === item.id;
                const statusKey = resolveDisplayStatus(item);
                const statusLabel = GROOMING_STAFF_STATUS_LABELS[statusKey] ?? 'Chưa xác định';
                const petCount = item.petCount ?? item.pets?.length ?? 0;
                const slotTime = item.startLocalTime || formatVietnamTime(item.startAt);
                const subline = formatListSubline(item, activeTab, statusKey);
                const showDateUnderTime = activeTab === 'unpaid' || (item.localDate && item.localDate !== selectedDate);
                return <tr
                  key={item.id}
                  className={`staff-grooming__row ${isSelected ? 'staff-grooming-resolution__row--selected' : ''}`}
                  aria-selected={isSelected}
                  onClick={() => selectListItem(item)}>
                  <td className="staff-grooming__col-time">
                    <button
                      type="button"
                      className="staff-grooming__row-trigger"
                      aria-label={`Mở chi tiết ${item.code} ${item.customerName ?? ''}`.trim()}
                      onClick={event => { event.stopPropagation(); selectListItem(item); }}>
                      <time dateTime={item.startAt}>{slotTime}</time>
                    </button>
                    {showDateUnderTime && item.localDate && (
                      <small className="staff-grooming-resolution__meta">{formatVietnamDateShort(item.localDate)}</small>
                    )}
                  </td>
                  <td className="staff-grooming__col-customer">
                    <span className="staff-grooming__customer-name">{item.customerName ?? item.code}</span>
                    <small className={`staff-grooming-resolution__meta ${activeTab === 'unpaid' || statusKey === 'NOT_PAID' ? 'staff-grooming__debt-meta' : ''}`}>
                      {subline}
                    </small>
                  </td>
                  <td className="staff-grooming__col-pets">{petCount}</td>
                  <td className="staff-grooming__col-status">
                    <span className={`staff-grooming-status staff-grooming-status--${statusKey}`}>
                      {statusLabel}
                    </span>
                  </td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>}

        {supportsFacilitySchedule && visitBasedFacilityItems.length > 0 && (
          <div className="staff-grooming__visit-facility-box" aria-label="Dịch vụ theo buổi thực hiện tại cửa hàng">
            <h3>Dịch vụ theo buổi tại cửa hàng ({visitBasedFacilityItems.length})</h3>
            <ul className="staff-grooming__visit-facility-list">
              {visitBasedFacilityItems.map(item => (
                <li key={`visit-${item.id}`} className="staff-grooming__visit-facility-item">
                  <div>
                    <strong>{item.code} · {item.customerName || 'Khách đặt lịch'}</strong>
                    <p className="staff-grooming-resolution__meta">
                      {item.localTime || formatVietnamTime(item.startAt)} · {item.petNames?.join(', ') || `${item.petCount ?? 1} thú`} · {item.serviceNames?.join(', ') || 'Chăm sóc tại cửa hàng'}
                    </p>
                  </div>
                  <Link
                    to={`/staff/bookings/${item.bookingId || item.id}`}
                    state={{ from: '/staff/grooming', fromLabel: 'Lịch tại cửa hàng' }}
                    className="staff-grooming__link-btn">
                    Chi tiết
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}

        {listState.status === 'success' && <p className="staff-grooming__list-footer">
          {activeTab === 'unpaid'
            ? `${visibleGroomingItems.length} lịch còn tiền chưa thu`
            : `${visibleGroomingItems.length} lịch tại cửa hàng ngày ${formatVietnamDateShort(selectedDate)}${visitBasedFacilityItems.length ? ` · ${visitBasedFacilityItems.length} buổi tại cửa hàng` : ''}`}
        </p>}
      </section>}

      <div className="staff-grooming__detail-col">
        {!supportsList && <form onSubmit={search} className="day-off-review__actions staff-grooming__fallback-search">
          <label>Mã lịch tại cửa hàng (GR-xxxx)
            <input value={code} onChange={event => setCode(event.target.value)} required pattern="GR-[0-9]{4,}" disabled={busy} />
          </label>
          <div><button type="submit" disabled={busy}>Tìm lịch</button></div>
        </form>}

        {searchStatus === 'loading' && <p role="status" className="staff-grooming__detail-empty">Đang tìm lịch tại cửa hàng…</p>}
        {searchStatus === 'empty' && <p role="status" className="staff-grooming__detail-empty">Không tìm thấy lịch tại cửa hàng theo mã này.</p>}
        {supportsList && !activeCode && !selectedRecord && listState.status === 'success' && (
          <section className="staff-grooming__detail-card staff-grooming__detail-empty">
            <p>Chọn một lịch ở danh sách bên trái hoặc tìm theo mã GR-xxxx để xem chi tiết.</p>
          </section>
        )}

        {selectedRecord && detailReady && <StaffGroomingDetailPanel
          record={selectedRecord}
          api={api}
          activeRefunds={activeRefunds}
          busy={busy}
          action={action}
          choices={choices}
          sitterId={sitterId}
          called={called}
          reason={reason}
          reasonError={reasonError}
          pickupState={pickupState}
          canMarkNoShowApi={typeof api?.markNoShow === 'function'}
          canMarkPickedUpApi={typeof api?.markPickedUp === 'function'}
          canCheckInApi={typeof api?.checkIn === 'function'}
          paymentCancelled={Boolean(paymentCancelled && (!activeCode || selectedRecord?.code === activeCode))}
          onClearCancel={clearCancelParams}
          onChoose={choose}
          onSitterChange={setSitterId}
          onCalledChange={setCalled}
          onReasonChange={value => { setReason(value); if (reasonError && value.trim()) setReasonError(''); }}
          onPickupStateChange={setPickupState}
          onSaveAction={save}
          onCloseAction={() => { setAction(null); setReasonError(''); }}
          onMarkNoShow={handleMarkNoShow}
          onMarkPickedUp={handleMarkPickedUp}
          onCheckInSuccess={handleCheckInSuccess}
          onCheckInError={handleCheckInError}
          onHandBackUpdated={async message => {
            if (message) { setError(''); setSuccess(message); }
            await refreshAfterMutation(selectedRecord.id, generation.current);
          }}
          onHandBackError={message => { setSuccess(''); setError(message); }}
          onRetryRefunds={() => setRefundRevision(value => value + 1)}
          onCounterCorrected={() => {
            if (activeCode) setSearchRevision(value => value + 1);
            if (supportsList) setListRevision(value => value + 1);
            setRefundRevision(value => value + 1);
          }}
        />}
      </div>
    </div>}
  </main>;
}
