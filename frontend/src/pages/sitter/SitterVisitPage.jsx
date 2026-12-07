import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BookOpen, MapPin, PawPrint } from 'lucide-react';
import { useApiResource } from '../../hooks/useApiResource.js';
import { vietnamDate } from '../../utils/calendar-date.js';
import { googleMapsDirections } from '../../utils/maps.js';
import { VisitTravel } from '../../components/common/VisitTravel.jsx';
import { AssignedCare } from './AssignedCare.jsx';
import { VisitExecution } from './VisitExecution.jsx';
import { VisitWithdrawalDialog } from './VisitWithdrawalDialog.jsx';
import { Button, Notice } from '../../components/ui/index.js';
import { VISIT_WITHDRAWAL_MESSAGES } from '../../constants/visit-withdrawal-messages.js';
import './sitter-workspace.css';

const STATE_LABELS = {
  ASSIGNED: 'Chưa check-in',
  IN_PROGRESS: 'Đang chăm sóc',
  COMPLETED: 'Đã hoàn thành',
  STAFF_CLOSED: 'Đã đóng',
  CANCELLED: 'Đã hủy'
};

export function SitterVisitPage({ api, visitId }) {
  const navigate = useNavigate();
  const load = useCallback(({ signal }) => api.assignedVisitSummary(visitId, { signal }), [api, visitId]);
  const visit = useApiResource(load);
  const [withdrawal, setWithdrawal] = useState(false);
  const [executionReloadKey, setExecutionReloadKey] = useState(0);
  const [careData, setCareData] = useState({ pendingAck: false, requiresNewAck: false, pets: [] });
  const [executionSummary, setExecutionSummary] = useState({ pets: [] });
  const [careManuallyOpen, setCareManuallyOpen] = useState(null);
  const [clockSync, setClockSync] = useState(null);
  const [clockTick, setClockTick] = useState(0);
  const lastRowRef = useRef(null);

  useEffect(() => {
    lastRowRef.current = null;
  }, [visitId]);

  const serverNowRaw = visit.data?.serverNow ?? visit.meta?.serverNow ?? null;
  useEffect(() => {
    const parsed = Date.parse(serverNowRaw ?? '');
    if (!Number.isFinite(parsed)) {
      setClockSync(null);
      return;
    }
    setClockSync({ raw: serverNowRaw, capturedAt: Date.now() });
  }, [serverNowRaw]);

  useEffect(() => {
    const timer = globalThis.setInterval(() => setClockTick(value => value + 1), 15000);
    return () => globalThis.clearInterval(timer);
  }, []);

  const handleCareData = useCallback((next) => {
    setCareData((prev) =>
      prev.pendingAck === next.pendingAck &&
      prev.requiresNewAck === next.requiresNewAck &&
      prev.pets.length === next.pets.length
        ? prev
        : next
    );
  }, []);

  const handleExecutionSummary = useCallback((next) => {
    setExecutionSummary((prev) => (prev.pets.length === next.pets.length ? prev : next));
  }, []);

  function handleWithdrawal({ mode, startAt, reviewRequired }) {
    if (mode === 'EARLY' && !reviewRequired) {
      navigate('/sitter/schedule?day=' + vietnamDate(new Date(startAt)), {
        replace: true,
        state: { withdrawalToast: VISIT_WITHDRAWAL_MESSAGES.MSG57(startAt) }
      });
      return;
    }
    setWithdrawal(false);
    visit.retry();
  }

  if (visit.status === 'success' && visit.data) {
    lastRowRef.current = visit.data;
  } else if (visit.status === 'error' || visit.status === 'forbidden') {
    lastRowRef.current = null;
  }
  const row = visit.status === 'success' ? visit.data : visit.status === 'loading' ? lastRowRef.current : null;
  if (!row && visit.status === 'loading') return <p role="status">Đang tải buổi chăm sóc…</p>;
  if (!row) {
    return (
      <section className="pwc-mobile-screen">
        <h1>Chưa mở được buổi chăm sóc</h1>
        <p role="status">
          {visit.httpStatus === 404 || visit.status === 'forbidden'
            ? 'Buổi không còn khả dụng với tài khoản này.'
            : 'Máy chủ chưa trả dữ liệu buổi.'}
        </p>
        <Button onClick={visit.retry}>Thử lại</Button>{' '}
        <Link className="pwc-button pwc-button--secondary sitter-workspace-btn" data-page-back to="/sitter/schedule">
          Về ca làm
        </Link>
      </section>
    );
  }

  const directions = googleMapsDirections(row.serviceAddress);
  const service = row.serviceDisplayName?.trim() || row.serviceName?.trim();
  const place = { HOME: 'Tại nhà', FACILITY: 'Tại trung tâm', OUTDOOR: 'Ngoài trời' }[row.location];
  const canReportIncident = !['CANCELLED', 'SUPERSEDED'].includes(row.state) && row.handoverPending !== true;
  const petNames = (careData.pets.length ? careData.pets : executionSummary.pets)
    .map((pet) => pet.name)
    .filter(Boolean);
  const headingTitle = service
    ? petNames.length
      ? `${service} · ${petNames.join(', ')}`
      : service
    : 'Chưa rõ dịch vụ';

  const isPreCheckIn = row.state === 'ASSIGNED';
  const showAssignedCare = ['ASSIGNED', 'IN_PROGRESS'].includes(row.state) && !row.handoverPending;
  const careIsOpen = isPreCheckIn || careData.requiresNewAck || (careManuallyOpen ?? false);
  const parsedServerNow = Date.parse(serverNowRaw ?? '');
  const nowMs = clockTick >= 0 && Number.isFinite(parsedServerNow)
    ? (clockSync?.raw === serverNowRaw ? parsedServerNow + Math.max(0, Date.now() - clockSync.capturedAt) : parsedServerNow)
    : Date.now();
  const parsedOpensAt = Date.parse(row.checkInOpensAt ?? '');
  const parsedStartAt = Date.parse(row.startAt ?? '');
  const checkInOpensAtMs = Number.isFinite(parsedOpensAt)
    ? parsedOpensAt
    : Number.isFinite(parsedStartAt)
      ? parsedStartAt - 1800000
      : NaN;
  const checkInClosesAtMs = Date.parse(row.checkInClosesAt ?? row.endAt ?? '');
  const checkInTooEarly = Number.isFinite(checkInOpensAtMs) && nowMs < checkInOpensAtMs;
  const checkInExpired = Number.isFinite(checkInClosesAtMs) && nowMs > checkInClosesAtMs;
  const canOpenCheckIn = isPreCheckIn && row.handoverPending !== true && !careData.pendingAck && !checkInTooEarly && !checkInExpired;

  function openCheckInStep() {
    const step = globalThis.document?.getElementById('visit-check-in-step');
    step?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    const photoInput = globalThis.document?.getElementById('visit-check-in-photo');
    photoInput?.focus?.();
  }

  const addressBlock =
    row.serviceAddress || directions ? (
      <div className="sitter-visit-address">
        {row.serviceAddress && (
          <p className="sitter-visit-address__text">
            <MapPin size={16} aria-hidden="true" />
            <span>{row.serviceAddress}</span>
          </p>
        )}
        {directions && (
          <a
            href={directions}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
            className="pwc-button pwc-button--secondary sitter-workspace-btn"
          >
            Chỉ đường bằng Google Maps
          </a>
        )}
      </div>
    ) : null;

  return (
    <section className="employee-scheduling pwc-mobile-screen sitter-workspace">
      <header className="sitter-workspace__visit-summary">
        <div className="sitter-workspace__visit-head">
          <div className="sitter-workspace__visit-title-group">
            <h1>{headingTitle}</h1>
            <div className="sitter-workspace__badges">
              <span className="sitter-visit-card__status" data-state={row.state}>
                {STATE_LABELS[row.state] ?? row.state}
              </span>
              {place && <span className="sitter-visit-card__place">{place}</span>}
              {petNames.length > 0 && (
                <span className="sitter-visit-card__pet">
                  <PawPrint size={14} aria-hidden="true" />
                  {petNames.join(', ')}
                </span>
              )}
            </div>
            <p className="sitter-workspace__visit-time">
              {new Date(row.startAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })} · Giờ Việt Nam
            </p>
          </div>
          <div className="sitter-workspace__controls">
            {isPreCheckIn && (
              <Button variant="primary" disabled={!canOpenCheckIn} onClick={openCheckInStep}>
                Check-in
              </Button>
            )}
            {showAssignedCare && !isPreCheckIn && (
              <Button
                variant={careData.requiresNewAck ? 'primary' : 'secondary'}
                aria-expanded={careIsOpen}
                onClick={() => setCareManuallyOpen((val) => !(val ?? careData.requiresNewAck))}
              >
                <BookOpen size={16} aria-hidden="true" />
                {careData.requiresNewAck ? 'Xem hướng dẫn mới' : 'Hướng dẫn & địa điểm'}
              </Button>
            )}
            {canReportIncident && (
              <Link
                className="pwc-button pwc-button--secondary sitter-workspace-btn"
                to={'/visits/' + encodeURIComponent(visitId) + '/incidents/new'}
              >
                Báo sự cố
              </Link>
            )}
            <Link
              className="pwc-button pwc-button--ghost sitter-workspace-btn"
              to="/contact"
              state={{ helpFrom: '/sitter/visits/' + visitId }}
            >
              Hỗ trợ công việc
            </Link>
          </div>
        </div>
        {isPreCheckIn && addressBlock}
      </header>

      {row.withdrawalPending && <Notice state="success" title={VISIT_WITHDRAWAL_MESSAGES.MSG56} />}
      {row.handoverPending === true && (
        <Notice
          state="warning"
          title="Bạn cần xác nhận bàn giao trước khi check-in."
          action={
            <Link className="pwc-button pwc-button--primary sitter-workspace-btn" to={'/sitter/visits/' + visitId + '/handover'}>
              Xác nhận bàn giao
            </Link>
          }
        />
      )}

      {showAssignedCare && (
        <AssignedCare
          api={api}
          visitId={visitId}
          controlledOpen={careIsOpen}
          onCareData={handleCareData}
          addressSection={!isPreCheckIn ? addressBlock : null}
          onAcknowledged={() => setExecutionReloadKey((value) => value + 1)}
        />
      )}

      {row.state === 'ASSIGNED' && <VisitTravel api={api} visitId={visitId} employee startAt={row.startAt} endAt={row.endAt} />}

      {row.handoverPending !== true && (
        <VisitExecution
          key={visitId}
          api={api}
          visitId={visitId}
          reloadSignal={executionReloadKey}
          onChanged={visit.retry}
          onSummary={handleExecutionSummary}
          onFocusCare={() => {
            setCareManuallyOpen(true);
            globalThis.document?.getElementById('assigned-care-section')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
          }}
        />
      )}

      {row.state === 'ASSIGNED' && !row.withdrawalPending && (
        <div className="sitter-workspace__secondary-footer">
          <Button variant="ghost" onClick={() => setWithdrawal(true)}>
            Kiểm tra điều kiện rút khỏi buổi
          </Button>
        </div>
      )}
      {withdrawal && (
        <VisitWithdrawalDialog visitId={visitId} api={api} onClose={() => setWithdrawal(false)} onSuccess={handleWithdrawal} />
      )}
    </section>
  );
}
