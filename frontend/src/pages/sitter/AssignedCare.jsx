import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApiResource } from '../../hooks/useApiResource.js';
import { useSchedulingCommand } from '../../hooks/useSchedulingCommand.js';
import { Button, Notice } from '../../components/ui/index.js';
import { formatVietnamTimeDate } from '../../utils/calendar-date.js';
import { petTraitLabel } from '../../utils/pet-trait-format.js';
import './assigned-care.css';

const MSG80 = 'Khách đã đổi hướng dẫn chăm sóc. Vui lòng đọc và xác nhận trước khi check-in.';
const labels = {
  feeding: 'Cho ăn',
  handling: 'Tiếp cận và thói quen',
  careRequirements: 'Yêu cầu chăm sóc',
  health: 'Sức khỏe',
  allergies: 'Dị ứng',
  medication: 'Thuốc (chỉ tham khảo)',
  vaccination: 'Vaccine',
  emergencyContact: 'Liên hệ khẩn cấp',
  veterinaryContact: 'Phòng khám thú y'
};

function formatDateTime(value) {
  return formatVietnamTimeDate(value) ?? 'Chưa có';
}

function renderFullPetProfile(pet, traitCatalog) {
  const speciesLabel = ({ DOG: 'Chó', CAT: 'Mèo' })[pet.species] ?? null;
  const profileMeta = [
    speciesLabel,
    pet.breedName || null,
    typeof pet.weightKg === 'number' && Number.isFinite(pet.weightKg) && pet.weightKg > 0 ? `${pet.weightKg} kg` : null,
    pet.ageMonths === null || pet.ageMonths === undefined ? 'Chưa biết tuổi' : `${pet.ageMonths} tháng`
  ].filter(Boolean).join(' · ');
  return (
    <div key={pet.id} className="assigned-care__pet-block">
      <h4>{pet.name}</h4>
      <p>{profileMeta}</p>
      <p>
        Giới tính: {({ MALE: 'Đực', FEMALE: 'Cái' })[pet.sex] ?? 'Chưa biết'}
        {pet.traits?.length
          ? ` · ${pet.traits.map((code) => petTraitLabel(code, traitCatalog)).join(', ')}`
          : ''}
      </p>
      <dl>
        {Object.entries(labels).map(([key, label]) => (
          <div key={key}>
            <dt>{label}</dt>
            <dd>
              {pet.careProfile?.[key]?.status === 'KNOWN'
                ? pet.careProfile?.[key]?.value
                : pet.careProfile?.[key]?.status === 'UNKNOWN'
                  ? 'Chưa biết'
                  : 'Chưa cung cấp'}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function CareDetails({ api, visitId, onAcknowledged, onCareData, visible = true, addressSection = null }) {
  const load = useCallback(({ signal }) => api.care(visitId, { signal }), [api, visitId]);
  const care = useApiResource(load);
  const [notesState, setNotesState] = useState(null);
  const [error, setError] = useState('');
  const [showFullProfile, setShowFullProfile] = useState(false);
  const [clockSync, setClockSync] = useState(null);
  const [windowTick, setWindowTick] = useState(0);
  const lastCareRef = useRef(null);
  const accessAutoLoadedRef = useRef(null);
  const accessRequestSeqRef = useRef(0);
  const accessGrantRef = useRef({ permitted: false, key: null });

  useEffect(() => {
    lastCareRef.current = null;
    accessAutoLoadedRef.current = null;
    accessRequestSeqRef.current += 1;
    setNotesState(null);
    setError('');
  }, [visitId]);

  const serverNowRaw = care.data?.serverNow ?? care.meta?.serverNow ?? null;
  useEffect(() => {
    const parsed = Date.parse(serverNowRaw ?? '');
    if (!Number.isFinite(parsed)) {
      setClockSync(null);
      return;
    }
    setClockSync({ raw: serverNowRaw, capturedAt: Date.now() });
  }, [serverNowRaw]);

  const command = useSchedulingCommand(() => {
    care.retry();
    onAcknowledged?.();
  });

  useEffect(() => {
    if (care.status !== 'success' || !care.data) return;
    const ci = care.data.careInstructions;
    onCareData?.({
      pendingAck: ci?.requiresAcknowledgement === true || care.data.acknowledged === false,
      requiresNewAck: ci?.requiresAcknowledgement === true,
      pets: Array.isArray(care.data.pets) ? care.data.pets : []
    });
  }, [care.status, care.data, onCareData]);

  useEffect(() => {
    const timer = globalThis.setInterval(() => {
      care.retry();
    }, 30000);
    return () => globalThis.clearInterval(timer);
  }, [care.retry]);

  const loadAccessNotes = useCallback(async (grantKey) => {
    if (typeof api.accessNotes !== 'function' || !grantKey) return;
    if (!accessGrantRef.current.permitted || accessGrantRef.current.key !== grantKey) return;
    const requestId = ++accessRequestSeqRef.current;
    setError('');
    try {
      const result = await api.accessNotes(visitId);
      if (
        requestId !== accessRequestSeqRef.current ||
        !accessGrantRef.current.permitted ||
        accessGrantRef.current.key !== grantKey
      ) {
        return;
      }
      setNotesState({ grantKey, data: result.data });
    } catch (failure) {
      if (
        requestId !== accessRequestSeqRef.current ||
        !accessGrantRef.current.permitted ||
        accessGrantRef.current.key !== grantKey
      ) {
        return;
      }
      setNotesState(null);
      setError(
        failure.code === 'ACCESS_WINDOW_CLOSED'
          ? 'Chưa trong thời gian xem ghi chú. Chỉ mở từ 1 giờ trước ca đến khi check-out.'
          : failure.code === 'CARE_INSTRUCTIONS_NOT_ACKNOWLEDGED'
            ? 'Cần xác nhận đã đọc hồ sơ chăm sóc hiện tại trước khi mở ghi chú.'
            : failure.code === 'HANDOVER_REQUIRED'
              ? 'HANDOVER_REQUIRED'
              : 'Chưa mở được ghi chú ra vào. Hãy tải lại hồ sơ hoặc liên hệ điều phối.'
      );
    }
  }, [api, visitId]);

  if (care.status === 'success' && care.data) {
    lastCareRef.current = care.data;
  } else if (care.status === 'error' || care.status === 'forbidden') {
    lastCareRef.current = null;
  }
  const careData = care.status === 'success' ? care.data : care.status === 'loading' ? lastCareRef.current : null;
  const ci = careData?.careInstructions;
  const needsNewVersionAck = ci?.requiresAcknowledgement === true;
  const opensAtMs = Date.parse(careData?.accessOpensAt ?? '');
  const expiresAtMs = Date.parse(careData?.accessExpiresAt ?? '');
  const parsedServerNow = Date.parse(serverNowRaw ?? '');
  const nowMs = windowTick >= 0 && Number.isFinite(parsedServerNow)
    ? (clockSync?.raw === serverNowRaw ? parsedServerNow + Math.max(0, Date.now() - clockSync.capturedAt) : parsedServerNow)
    : Date.now();
  const hasAccessWindow = Number.isFinite(opensAtMs);
  const inAccessWindow = hasAccessWindow && nowMs >= opensAtMs;
  const accessWindowExpired = Number.isFinite(expiresAtMs) && nowMs >= expiresAtMs;
  const accessGrantKey = careData
    ? `${visitId}:${careData.version ?? ''}:${ci?.version ?? ''}:${careData.accessOpensAt ?? ''}:${careData.accessExpiresAt ?? ''}`
    : null;
  const accessPermitted = Boolean(
    visible &&
    careData &&
    careData.acknowledged === true &&
    !needsNewVersionAck &&
    (!hasAccessWindow || inAccessWindow) &&
    !accessWindowExpired
  );
  accessGrantRef.current = { permitted: accessPermitted, key: accessGrantKey };
  const notes = accessPermitted && notesState?.grantKey === accessGrantKey ? notesState.data : null;

  async function access() {
    if (!accessPermitted || !accessGrantKey) return;
    setNotesState(null);
    await loadAccessNotes(accessGrantKey);
  }

  useEffect(() => {
    if (!accessPermitted) {
      accessRequestSeqRef.current += 1;
      accessAutoLoadedRef.current = null;
      setNotesState(null);
      setError('');
      return;
    }
    setNotesState(current => (current && current.grantKey !== accessGrantKey ? null : current));
  }, [accessPermitted, accessGrantKey]);

  useEffect(() => {
    if (!notes?.expiresAt) return undefined;
    const expiry = Date.parse(notes.expiresAt);
    if (!Number.isFinite(expiry)) return undefined;
    const timer = setTimeout(() => setNotesState(null), Math.max(0, expiry - Date.now()));
    return () => clearTimeout(timer);
  }, [notes]);

  useEffect(() => {
    if (!visible || !careData?.acknowledged || needsNewVersionAck || !hasAccessWindow || accessWindowExpired) return undefined;
    if (!inAccessWindow) {
      const waitMs = opensAtMs - nowMs;
      if (waitMs > 0 && waitMs <= 2147483647) {
        const timer = globalThis.setTimeout(() => setWindowTick(value => value + 1), waitMs);
        return () => globalThis.clearTimeout(timer);
      }
      return undefined;
    }
    if (!accessGrantKey || accessAutoLoadedRef.current === accessGrantKey) return undefined;
    accessAutoLoadedRef.current = accessGrantKey;
    void loadAccessNotes(accessGrantKey);
    return undefined;
  }, [visible, careData?.acknowledged, needsNewVersionAck, hasAccessWindow, inAccessWindow, accessWindowExpired, opensAtMs, nowMs, accessGrantKey, loadAccessNotes]);

  if (!visible) return null;
  if (!careData && care.status === 'loading') return <p role="status">Đang tải hướng dẫn chăm sóc…</p>;
  const handoverLink = (
    <Link className="pwc-button pwc-button--secondary" to={'/sitter/visits/' + visitId + '/handover'}>
      Xác nhận bàn giao
    </Link>
  );
  if (care.code === 'HANDOVER_REQUIRED') {
    return (
      <Notice
        state="warning"
        title="Bạn cần xác nhận bàn giao trước khi xem ghi chú."
        action={handoverLink}
      />
    );
  }
  if (!careData) {
    return (
      <Notice
        state="error"
        title="Hồ sơ chưa khả dụng cho ca này."
        action={
          <Button variant="secondary" onClick={care.retry}>
            Tải lại hồ sơ
          </Button>
        }
      />
    );
  }

  const instructionPets = ci?.pets?.length ? ci.pets : null;
  const instructionTasks = ci?.tasks?.length ? ci.tasks : null;

  return (
    <section id="assigned-care-section" className="assigned-care" aria-label="Hướng dẫn chăm sóc">
      <div className="assigned-care__header">
        <h2>Hướng dẫn chăm sóc</h2>
        <p className="assigned-care__meta">
          <strong>Phiên bản {ci?.version ?? 1}</strong>
          {' · '}Khách xác nhận: {formatDateTime(ci?.confirmedAt ?? careData.capturedAt)}
          {needsNewVersionAck && (
            <>
              {' · '}
              <strong className="assigned-care__unread" data-instruction-unread>
                chưa đọc
              </strong>
            </>
          )}
          {!needsNewVersionAck && ci?.acknowledgedAt && <> · Đã đọc lúc {formatDateTime(ci.acknowledgedAt)}</>}
        </p>
      </div>

      {needsNewVersionAck && (
        <Notice state="warning" title="Hướng dẫn chăm sóc đã thay đổi">
          {MSG80}
        </Notice>
      )}

      {addressSection}

      {ci?.customerInstructions && (
        <div className="assigned-care__customer-instructions">
          <h3>Ghi chú khách xác nhận khi đặt lịch</h3>
          <p className="assigned-care__pre">{ci.customerInstructions}</p>
        </div>
      )}

      {instructionPets && (
        <div className="assigned-care__pets">
          {instructionPets.map((pet) => (
            <div key={pet.petId} className="assigned-care__pet-block">
              <h4>{pet.name}</h4>
              <dl>
                <div>
                  <dt>Cho ăn</dt>
                  <dd>{pet.feeding || 'Chưa có ghi chú'}</dd>
                </div>
                {pet.medicine && (
                  <div>
                    <dt>Thuốc (chỉ tham khảo)</dt>
                    <dd>{pet.medicine}<small className="assigned-care__medicine-note">Không thực hiện cho thú cưng dùng thuốc.</small></dd>
                  </div>
                )}
                <div>
                  <dt>Hành vi</dt>
                  <dd>{pet.behavior || 'Chưa có ghi chú'}</dd>
                </div>
                {pet.careRequirements && (
                  <div>
                    <dt>Yêu cầu chăm sóc</dt>
                    <dd>{pet.careRequirements}</dd>
                  </div>
                )}
              </dl>
            </div>
          ))}
        </div>
      )}

      {instructionTasks && (
        <div className="assigned-care__tasks">
          <h4>Việc cần làm trong buổi</h4>
          <ul>
            {instructionTasks.map((task) => (
              <li key={task.itemId}>
                <span>{task.label}</span><strong>{task.required ? 'Bắt buộc' : 'Không bắt buộc'}</strong>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="assigned-care__ack-row">
        {needsNewVersionAck ? (
          <Button
            disabled={command.busy || command.pending}
            onClick={() => command.execute((key) => api.acknowledgeCare(visitId, careData.version, key))}
          >
            Tôi đã đọc bản mới
          </Button>
        ) : (
          !careData.acknowledged && (
            <Button
              disabled={command.busy || command.pending}
              onClick={() => command.execute((key) => api.acknowledgeCare(visitId, careData.version, key))}
            >
              Xác nhận đã đọc hồ sơ
            </Button>
          )
        )}
        {command.message && (
          <Notice
            state={
              command.messageTone === 'error'
                ? 'error'
                : command.messageTone === 'success'
                  ? 'success'
                  : command.pending || command.messageTone === 'pending'
                    ? 'warning'
                    : 'info'
            }
            title={command.message}
            action={
              command.pending ? (
                <Button disabled={command.busy} onClick={command.retry}>
                  Kiểm tra lại xác nhận
                </Button>
              ) : undefined
            }
          />
        )}
      </div>

      {instructionPets ? (
        <div className="assigned-care__full-profile">
          <Button variant="secondary" onClick={() => setShowFullProfile((value) => !value)} aria-expanded={showFullProfile}>
            {showFullProfile ? 'Ẩn hồ sơ thú cưng đầy đủ' : 'Xem hồ sơ thú cưng đầy đủ'}
          </Button>
          {showFullProfile && careData.pets.map((pet) => renderFullPetProfile(pet, careData.traitCatalog))}
        </div>
      ) : (
        careData.pets.map((pet) => renderFullPetProfile(pet, careData.traitCatalog))
      )}

      <div className="assigned-care__access">
        <h3>Ghi chú vào nhà</h3>
        <p id="care-access-help">
          Ghi chú ra vào là hướng dẫn riêng của khách về cách vào nhà hoặc điểm chăm sóc.
          {!careData.acknowledged &&
            (needsNewVersionAck
              ? ' Bấm “Tôi đã đọc bản mới” để mở khóa ghi chú.'
              : ' Bấm “Xác nhận đã đọc hồ sơ” để mở khóa ghi chú.')}
          {careData.accessOpensAt &&
            ' Chỉ xem từ ' + formatDateTime(careData.accessOpensAt) + ' đến khi check-out (giờ Việt Nam).'}
        </p>
        {notes && <p className="assigned-care__access-note">{notes.privateAccessNotes || 'Không có ghi chú ra vào.'}</p>}
        {!notes && (!hasAccessWindow || Boolean(error)) && (
          <Button
            variant="secondary"
            aria-describedby="care-access-help"
            disabled={!careData.acknowledged || needsNewVersionAck || accessWindowExpired}
            onClick={access}
          >
            Mở ghi chú ra vào
          </Button>
        )}
        {error === 'HANDOVER_REQUIRED' ? (
          <Notice
            state="warning"
            title="Bạn cần xác nhận bàn giao trước khi xem ghi chú."
            action={handoverLink}
          />
        ) : (
          error && <Notice state="error" title={error} />
        )}
      </div>
    </section>
  );
}

export function AssignedCare({
  api,
  visitId,
  onAcknowledged,
  onCareData,
  defaultOpen = false,
  controlledOpen,
  addressSection = null
}) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : internalOpen;

  return (
    <div className="assigned-care-wrap">
      {!defaultOpen && !isControlled && (
        <Button variant="secondary" aria-expanded={open} onClick={() => setInternalOpen((value) => !value)}>
          {open ? 'Đóng hồ sơ' : 'Hồ sơ chăm sóc'}
        </Button>
      )}
      <CareDetails
        api={api}
        visitId={visitId}
        onAcknowledged={onAcknowledged}
        onCareData={onCareData}
        visible={open}
        addressSection={addressSection}
      />
    </div>
  );
}
