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
  const [showFullProfile, setShowFullProfile] = useState(false);
  const lastCareRef = useRef(null);

  useEffect(() => {
    lastCareRef.current = null;
  }, [visitId]);

  const command = useSchedulingCommand(() => {
    care.retry();
    onAcknowledged?.();
  });

  useEffect(() => {
    if (care.status === 'loading') return;
    const ci = care.data?.careInstructions;
    onCareData?.({
      visitId,
      retry: care.retry,
      status: care.status,
      code: care.code,
      pendingAck: ci?.requiresAcknowledgement === true || care.data?.acknowledged === false,
      requiresNewAck: ci?.requiresAcknowledgement === true,
      pets: Array.isArray(care.data?.pets) ? care.data.pets : [],
      version: care.data?.version,
      instructionVersion: ci?.version,
      accessOpensAt: care.data?.accessOpensAt,
      accessExpiresAt: care.data?.accessExpiresAt,
      serverNow: care.data?.serverNow ?? care.meta?.serverNow
    });
  }, [care.status, care.data, care.meta, care.code, care.retry, visitId, onCareData]);

  useEffect(() => {
    const timer = globalThis.setInterval(() => {
      care.retry();
    }, 30000);
    return () => globalThis.clearInterval(timer);
  }, [care.retry]);

  if (care.status === 'success' && care.data) {
    lastCareRef.current = care.data;
  } else if (care.status === 'error' || care.status === 'forbidden') {
    lastCareRef.current = null;
  }
  const careData = care.status === 'success' ? care.data : care.status === 'loading' ? lastCareRef.current : null;
  const ci = careData?.careInstructions;
  const needsNewVersionAck = ci?.requiresAcknowledgement === true;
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
        title="Bạn cần xác nhận bàn giao trước khi xem hồ sơ chăm sóc."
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
