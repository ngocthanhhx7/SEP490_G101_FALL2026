import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, BookOpen, MapPin, PawPrint, Phone } from 'lucide-react';
import { useApiResource } from '../../hooks/useApiResource.js';
import { formatVietnamTime, formatVietnamTimeRange, vietnamDate } from '../../utils/calendar-date.js';
import { googleMapsDirections } from '../../utils/maps.js';
import { VisitTravel } from '../../components/common/VisitTravel.jsx';
import { VisitAccessNote } from './VisitAccessNote.jsx';
import { AssignedCare } from './AssignedCare.jsx';
import { VisitExecution } from './VisitExecution.jsx';
import { VisitWithdrawalDialog } from './VisitWithdrawalDialog.jsx';
import { Button, Notice } from '../../components/ui/index.js';
import { VISIT_WITHDRAWAL_MESSAGES } from '../../constants/visit-withdrawal-messages.js';
import { MSG15 } from '../../constants/common-messages.js';
import './sitter-workspace.css';

const STATE_LABELS = {
  ASSIGNED: 'Đã nhận',
  IN_PROGRESS: 'Đang làm',
  COMPLETED: 'Đã xong',
  STAFF_CLOSED: 'Đã đóng',
  CANCELLED: 'Đã hủy'
};

export function SitterVisitPage({ api, visitId }) {
  const navigate = useNavigate();
  const load = useCallback(({ signal }) => api.assignedVisitSummary(visitId, { signal }), [api, visitId]);
  const visit = useApiResource(load);
  const { retry } = visit;
  useEffect(() => {
    const data = visit.data;
    if (!data?.serverNow || data.visitId !== visitId) return undefined;
    const at = Date.parse(data.serverNow);
    const opensIn = Date.parse(data.checkInOpensAt) - at;
    const delay = opensIn > 0 ? opensIn : data.addressContact ? Date.parse(data.endAt) - at + 1 : 0;
    if (!(delay > 0)) return undefined;
    const timer = globalThis.setTimeout(retry, Math.min(delay, 2147483647));
    return () => globalThis.clearTimeout(timer);
  }, [visit.data, retry, visitId]);
  const [withdrawal, setWithdrawal] = useState(false);
  const [executionReloadKey, setExecutionReloadKey] = useState(0);
  const [careData, setCareData] = useState({ pendingAck: false, requiresNewAck: false, pets: [] });
  const [executionSummary, setExecutionSummary] = useState({ state: null, pets: [], nextStep: undefined });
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
    setCareData((prev) => {
      const updated = next.status !== 'success' && prev.visitId === next.visitId
        ? { ...prev, status: next.status, code: next.code, retry: next.retry }
        : next;
      return JSON.stringify(prev) === JSON.stringify(updated) ? prev : updated;
    });
  }, []);

  const handleExecutionSummary = useCallback((next) => {
    setExecutionSummary((prev) =>
      prev.state === next.state &&
      prev.pets.length === next.pets.length &&
      prev.nextStep?.text === next.nextStep?.text &&
      prev.nextStep?.stage === next.nextStep?.stage &&
      prev.nextStep?.taskKey === next.nextStep?.taskKey
        ? prev
        : next
    );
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
  if (!row && (visit.httpStatus === 404 || visit.httpStatus === 403 || visit.status === 'forbidden')) {
    return (
      <section
        className="pwc-mobile-screen sitter-workspace-denied"
        role="alert"
        aria-live="assertive"
        data-message-code="MSG15"
      >
        <Notice state="forbidden" title={MSG15}>
          <Link className="pwc-button pwc-button--secondary sitter-workspace-btn" data-page-back to="/sitter/schedule">
            Về ca làm
          </Link>
        </Notice>
      </section>
    );
  }
  if (!row) {
    return (
      <section className="pwc-mobile-screen">
        <h1>Chưa mở được buổi chăm sóc</h1>
        <p role="status">Máy chủ chưa trả dữ liệu buổi.</p>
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
  const showAddressInHeader = ['ASSIGNED', 'IN_PROGRESS'].includes(row.state);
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
  const withdrawalClosedByStart = Number.isFinite(parsedStartAt) && nowMs >= parsedStartAt;

  let checkInDisabledReason = '';
  if (isPreCheckIn && !canOpenCheckIn) {
    if (row.handoverPending === true) {
      checkInDisabledReason = 'Hãy xác nhận bàn giao ở thông báo bên dưới trước khi check-in.';
    } else if (careData.pendingAck) {
      checkInDisabledReason = careData.requiresNewAck
        ? 'Hãy đọc và xác nhận hướng dẫn chăm sóc mới trước khi check-in.'
        : 'Hãy đọc và bấm Xác nhận đã đọc hồ sơ trước khi check-in.';
    } else if (checkInExpired) {
      checkInDisabledReason = 'Đã quá thời gian check-in. Liên hệ hỗ trợ công việc.';
    } else if (checkInTooEarly) {
      const opensAtLabel = formatVietnamTime(checkInOpensAtMs);
      checkInDisabledReason = opensAtLabel ? `Có thể check-in từ ${opensAtLabel}.` : 'Chưa đến giờ check-in.';
    }
  }

  const visitTimeText = formatVietnamTimeRange(row.startAt, row.endAt);
  const contextParts = [
    row.customerDisplayName?.trim() ? `Khách: ${row.customerDisplayName.trim()}` : null,
    row.serviceAreaLabel?.trim() ? `Khu vực: ${row.serviceAreaLabel.trim()}` : null
  ].filter(Boolean);
  const detailedPets = careData.pets;
  const inProgressNextStep =
    row.state === 'IN_PROGRESS' && executionSummary.state === 'IN_PROGRESS'
      ? executionSummary.nextStep?.text || 'Chưa đủ thông tin để xác định bước tiếp theo.'
      : '';

  function openCheckInStep() {
    const step = globalThis.document?.getElementById('visit-check-in-step');
    step?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    const submit = globalThis.document?.getElementById('visit-check-in-submit');
    submit?.focus?.();
    // Same tap: the browser only opens the camera from a user gesture.
    submit?.click();
  }

  const contact = visit.status === 'success' && row.visitId === visitId && !row.handoverPending
    && !checkInTooEarly && !checkInExpired ? row.addressContact : null;
  const addressBlock =
    row.serviceAddress || directions ? (
      <div className="sitter-visit-address">
        {row.serviceAddress && (
          <p className="sitter-visit-address__text">
            <MapPin size={16} aria-hidden="true" />
            <span>{row.serviceAddress}</span>
          </p>
        )}
        {contact && (
          <div className="sitter-visit-address__contact">
            <span>Liên hệ tại địa chỉ{contact.name && <strong> · {contact.name}</strong>}</span>
            <a className="pwc-button pwc-button--secondary sitter-workspace-btn" href={`tel:${contact.phone}`}>
              <Phone size={16} aria-hidden="true" /> Gọi {contact.phone}
            </a>
          </div>
        )}
        {directions && (
          <a
            href={directions}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
            className="pwc-button pwc-button--secondary sitter-workspace-btn sitter-visit-address__directions"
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
              {!detailedPets.length && petNames.length > 0 && (
                <span className="sitter-visit-card__pet">
                  <PawPrint size={14} aria-hidden="true" />
                  {petNames.join(', ')}
                </span>
              )}
            </div>
            {visitTimeText && (
              <p className="sitter-workspace__visit-time">{visitTimeText} · Giờ Việt Nam</p>
            )}
            {contextParts.length > 0 && (
              <p className="sitter-workspace__visit-context">{contextParts.join(' · ')}</p>
            )}
            {detailedPets.length > 0 && (
              <div className="sitter-workspace__pets-summary" aria-label="Thông tin thú cưng">
                {detailedPets.map((pet, index) => {
                  const speciesLabel = ({ DOG: 'Chó', CAT: 'Mèo' })[pet.species] ?? null;
                  const weightLabel =
                    typeof pet.weightKg === 'number' && Number.isFinite(pet.weightKg) && pet.weightKg > 0
                      ? `${pet.weightKg} kg`
                      : null;
                  const summaryLabel = [pet.name, speciesLabel, pet.breedName || null, weightLabel]
                    .filter(Boolean)
                    .join(' · ');
                  const alerts = [
                    { key: 'allergies', title: 'Dị ứng', allergy: true },
                    { key: 'health', title: 'Sức khỏe', allergy: false },
                    { key: 'handling', title: 'Hành vi', allergy: false }
                  ]
                    .filter(({ key }) => pet.careProfile?.[key]?.status === 'KNOWN' && pet.careProfile[key].value?.trim())
                    .map(({ key, title, allergy }) => ({
                      key,
                      allergy,
                      text: `${title}: ${pet.careProfile[key].value.trim()}`
                    }));
                  return (
                    <div key={pet.id ?? pet.name ?? index} className="sitter-workspace__pet-summary">
                      <span className="sitter-visit-card__pet">
                        <PawPrint size={14} aria-hidden="true" />
                        {summaryLabel}
                      </span>
                      {alerts.map((alertItem) => (
                        <span
                          key={alertItem.key}
                          className={`sitter-workspace__pet-alert${alertItem.allergy ? ' sitter-workspace__pet-alert--allergy' : ''}`}
                        >
                          <AlertTriangle size={14} aria-hidden="true" />
                          {alertItem.text}
                        </span>
                      ))}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          <div className="sitter-workspace__controls-wrap">
            <div className="sitter-workspace__controls">
              {isPreCheckIn && (
                <Button
                  variant="primary"
                  disabled={!canOpenCheckIn}
                  aria-describedby={!canOpenCheckIn && checkInDisabledReason ? 'sitter-check-in-reason' : undefined}
                  onClick={openCheckInStep}
                >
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
                  {careData.requiresNewAck ? 'Xem hướng dẫn mới' : 'Hướng dẫn chăm sóc'}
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
            {checkInDisabledReason && (
              <p id="sitter-check-in-reason" className="sitter-workspace__action-hint" role="status">
                {checkInDisabledReason}
              </p>
            )}
            {inProgressNextStep && (
              <p className="sitter-workspace__action-hint" role="status">
                Bước tiếp theo: {inProgressNextStep}
              </p>
            )}
          </div>
        </div>
        {showAddressInHeader && addressBlock}
        {showAddressInHeader && (
          <VisitAccessNote
            key={'access-' + visitId}
            api={api}
            visitId={visitId}
            careData={careData.visitId === visitId ? careData : null}
            nowMs={nowMs}
            startAt={row.startAt}
            handoverPending={row.handoverPending}
            checkOutAt={row.checkOutAt}
          />
        )}
      </header>

      {row.withdrawalPending && <Notice state="success" title={VISIT_WITHDRAWAL_MESSAGES.MSG56(row.startAt)} />}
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
          key={'care-' + visitId}
          api={api}
          visitId={visitId}
          controlledOpen={careIsOpen}
          onCareData={handleCareData}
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

      {row.state === 'ASSIGNED' && (
        <div className="sitter-workspace__secondary-footer">
          {row.withdrawalPending ? (
            <Button variant="ghost" disabled>
              Đã gửi yêu cầu
            </Button>
          ) : (
            <>
              <Button
                variant="ghost"
                disabled={withdrawalClosedByStart}
                aria-describedby={withdrawalClosedByStart ? 'sitter-withdrawal-closed-reason' : undefined}
                onClick={() => setWithdrawal(true)}
              >
                Rút khỏi buổi
              </Button>
              {withdrawalClosedByStart && (
                <p id="sitter-withdrawal-closed-reason" className="sitter-workspace__action-hint" role="status">
                  Đã đến giờ bắt đầu buổi, không thể rút. Cần hỗ trợ, hãy dùng Báo sự cố hoặc Hỗ trợ công việc.
                </p>
              )}
            </>
          )}
        </div>
      )}
      {withdrawal && (
        <VisitWithdrawalDialog visitId={visitId} api={api} onClose={() => setWithdrawal(false)} onSuccess={handleWithdrawal} />
      )}
    </section>
  );
}
