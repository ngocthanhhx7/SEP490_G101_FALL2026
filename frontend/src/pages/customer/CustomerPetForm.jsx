import { useEffect, useRef, useState } from 'react';
import { AvatarEditor } from '../../components/common/ProfileAvatar.jsx';
import { Input, Select } from '../../components/ui/index.js';
import { MSG01 } from '../../constants/common-messages.js';
import { PET_CARE_GROUPS, PET_CONFIRM_REQUIRED_MESSAGE, validateVaccinationDate, vietnamTodayDate } from '../../utils/customer-pet-profile.js';
import { PetCareFields } from './PetCareFields.jsx';

export function CustomerPetForm({ draft, change, catalog, disabled, minAgeMonths, initialGroup = 'basic', errors = {}, requestedGroup = null, petId = null, onVaccinationPhotoSaved, onVaccinationPhotoBusyChange }) {
  const [group, setGroup] = useState(initialGroup), [invalidMessage, setInvalidMessage] = useState('');
  const invalidPending = useRef(false);
  useEffect(() => {
    if (requestedGroup?.group) setGroup(requestedGroup.group);
  }, [requestedGroup]);
  const field = (name, value) => { setInvalidMessage(''); change({ ...draft, [name]: value, careNeedsConfirmed: false }, name); };
  const traits = catalog.traits?.filter(row => row.species.includes(draft.species)) ?? [];
  const confirmError = errors.careNeedsConfirmed || (invalidMessage === PET_CONFIRM_REQUIRED_MESSAGE ? invalidMessage : '');
  return <div className="pet-form-groups" onInvalidCapture={event => {
    const panel = event.target.closest('[data-pet-group]'); if (!panel) return;
    event.preventDefault(); if (invalidPending.current) return;
    invalidPending.current = true; const target = event.target;
    setGroup(panel.dataset.petGroup); setInvalidMessage(target.validity?.valueMissing ? MSG01 : target.validationMessage || 'Kiểm tra thông tin bắt buộc trong nhóm này.');
    globalThis.requestAnimationFrame(() => { target.focus(); target.scrollIntoView?.({ block: 'center' }); invalidPending.current = false; });
  }}>
    <nav className="pet-group-nav" aria-label="Nhóm thông tin thú cưng">{[['basic','Cơ bản'],['daily','Thói quen'],['health','Sức khỏe'],['contacts','Liên hệ']].map(([key,title]) => <button key={key} type="button" aria-pressed={group === key} disabled={disabled} onClick={() => setGroup(key)}>{title}</button>)}</nav>
    {invalidMessage && invalidMessage !== PET_CONFIRM_REQUIRED_MESSAGE && <p role="alert" className="pet-form-error">{invalidMessage}</p>}
    <div data-pet-group="basic" hidden={group !== 'basic'}>
    <section className="pet-editor-section"><h3>Thông tin cơ bản</h3><p>Những thông tin cần để nhận diện thú cưng và chọn dịch vụ phù hợp.</p>
      <div className="pet-editor-grid"><Input label="Tên thú cưng" value={draft.name} required maxLength={100} error={errors.name} disabled={disabled} onChange={e => field('name', e.target.value)} />
      <Select label="Loài" value={draft.species} disabled={disabled} onChange={e => { setInvalidMessage(''); change({ ...draft, species: e.target.value, breedCode: '', traits: [], careNeedsConfirmed: false }, 'species'); }}>
        <option value="DOG">Chó</option><option value="CAT">Mèo</option></Select>
      <Select label="Giống" value={draft.breedCode} required error={errors.breedCode} disabled={disabled} onChange={e => field('breedCode', e.target.value)}>
        <option value="">Chọn giống</option>{catalog.breeds.filter(row => row.species === draft.species).map(row => <option key={row.code} value={row.code}>{row.name}</option>)}</Select>
      <Input label="Cân nặng gần nhất (kg)" type="number" min="0.1" max="150" step="0.1" required error={errors.weightKg} value={draft.weightKg} disabled={disabled} onChange={e => field('weightKg', e.target.value)} />
      <Input label="Tuổi ước tính (tháng)" type="number" min={minAgeMonths} max="600" step="1" error={errors.ageMonths} value={draft.ageMonths} disabled={disabled} onChange={e => field('ageMonths', e.target.value)} />
      <Select label="Giới tính" value={draft.sex} disabled={disabled} onChange={e => field('sex', e.target.value)}><option value="UNKNOWN">Chưa biết</option><option value="MALE">Đực</option><option value="FEMALE">Cái</option></Select></div>
    </section>
    </div><div data-pet-group="daily" hidden={group !== 'daily'}>{traits.length > 0 && <section className="pet-editor-section"><h3>Đặc điểm cần lưu ý</h3>
      <p>Chọn đặc điểm thực tế của thú cưng. Bạn có thể xem giải thích bên dưới mỗi lựa chọn.</p><div className="pet-trait-grid">
        {traits.map(row => <label className="pet-trait-option" key={row.code}><input type="checkbox" disabled={disabled} checked={draft.traits.includes(row.code)} onChange={e => field('traits', e.target.checked ? [...draft.traits, row.code] : draft.traits.filter(code => code !== row.code))} />
          <span>{row.label}{row.explanation && <small>{row.explanation}</small>}</span></label>)}
      </div></section>}
    </div>{PET_CARE_GROUPS.map((section,index) => {
      const groupKey = ['daily', 'health', 'contacts'][index];
      return <section className="pet-editor-section" key={section.title} data-pet-group={groupKey} hidden={group !== groupKey}><h3>{section.title}</h3><p>{section.hint}</p>
        {groupKey === 'health' && <>
          <div className="pet-editor-grid pet-vaccination-summary">
            <Select label="Tình trạng tiêm chủng" value={draft.vaccinationStatus ?? 'UNKNOWN'} disabled={disabled}
              onChange={e => field('vaccinationStatus', e.target.value)}>
              <option value="UNKNOWN">Không rõ</option>
              <option value="COMPLETE">Đủ mũi</option>
              <option value="NOT_COMPLETE">Chưa đủ mũi</option>
            </Select>
            <Input label="Ngày tiêm gần nhất" type="date" max={vietnamTodayDate()} value={draft.lastVaccinationDate ?? ''} disabled={disabled}
              error={errors.lastVaccinationDate || validateVaccinationDate(draft.lastVaccinationDate)} onChange={e => field('lastVaccinationDate', e.target.value)} />
          </div>
          {petId && <div className="pet-vaccination-book-editor">
            <AvatarEditor petId={petId} kind="vaccination-book" label="Ảnh sổ tiêm" fallback="Sổ tiêm"
              onSaved={onVaccinationPhotoSaved} onBusyChange={onVaccinationPhotoBusyChange} />
          </div>}
        </>}
        <PetCareFields fields={section.fields} draft={draft} change={next => { setInvalidMessage(''); change(next); }} disabled={disabled} errors={errors} />
      </section>;
    })}
    <label className="pet-profile-confirm"><input type="checkbox" required aria-invalid={confirmError ? 'true' : undefined} checked={draft.careNeedsConfirmed} disabled={disabled}
      onInvalid={event => { event.preventDefault(); setInvalidMessage(PET_CONFIRM_REQUIRED_MESSAGE); }}
      onChange={e => { setInvalidMessage(''); change({ ...draft, careNeedsConfirmed: e.target.checked }, 'careNeedsConfirmed'); }} /><span>Tôi đã kiểm tra thông tin và nhu cầu chăm sóc.<small>Bạn cần xác nhận trước khi lưu hồ sơ; thông tin chưa biết vẫn có thể bổ sung sau.</small></span></label>
    {confirmError && <p role="alert" className="pet-form-error">{confirmError}</p>}
  </div>;
}
