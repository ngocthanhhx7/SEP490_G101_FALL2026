import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Camera, Cat, Check, CheckCircle2, Clock3, Dog, FileHeart, Heart, ImagePlus, Mars, Minus, PawPrint, Plus, ShieldCheck, Sparkles, Upload, Venus } from 'lucide-react';
import { Button, Dialog, Input, Notice, Select } from '../../components/ui/index.js';
import { useSession } from '../../contexts/SessionContext.jsx';
import { usePetCreation } from '../../hooks/usePetCreation.js';
import { createAvatarApi } from '../../services/avatar-api.js';
import { prepareAvatarImage, prepareVaccinationBookImage } from '../../services/avatar-image.js';
import {
  PET_CARE_LABELS, PET_CONFIRM_REQUIRED_MESSAGE, formatVaccinationDate,
  petCareStatus, petVaccinationStatusLabel, validateCustomerPetFields,
  validateVaccinationDate, vietnamTodayDate
} from '../../utils/customer-pet-profile.js';
import { PetCareFields } from './PetCareFields.jsx';
import { PetRecordImport } from './PetRecordImport.jsx';
import './pet-onboarding.css';

const STEPS = ['Làm quen', 'Ảnh của bé', 'Giống & tuổi', 'Cân nặng', 'Thói quen', 'Liên hệ', 'Sức khỏe', 'Xác nhận'];
const HEALTH = ['health', 'allergies', 'medication', 'vaccination'];
function Choice({ selected, icon: Icon, children, onClick, disabled }) {
  return <button type="button" className={`pet-wizard-choice ${selected ? 'is-selected' : ''}`} aria-pressed={selected} onClick={onClick} disabled={disabled}>
    <span className="pet-wizard-choice-icon"><Icon size={27} aria-hidden="true" /></span><span>{children}</span><span className="pet-wizard-choice-check">{selected && <Check size={16} aria-hidden="true" />}</span>
  </button>;
}
export function PetOnboardingWizard({ draft, change, catalog, api, onClose, onSaved, photoApi: suppliedPhotoApi, prepareImage = prepareAvatarImage, prepareVaccinationImage = prepareVaccinationBookImage }) {
  const session = useSession(), photoApi = useMemo(() => suppliedPhotoApi ?? createAvatarApi({ getCsrfToken: session.getCsrfToken }), [suppliedPhotoApi, session.getCsrfToken]);
  const [step, setStep] = useState(0), [file, setFile] = useState(null), [preview, setPreview] = useState(''), [photoError, setPhotoError] = useState(''), [preparing, setPreparing] = useState(false);
  const [vaccinationFile, setVaccinationFile] = useState(null), [vaccinationPreview, setVaccinationPreview] = useState(''), [vaccinationError, setVaccinationError] = useState(''), [vaccinationPreparing, setVaccinationPreparing] = useState(false);
  const [healthMode, setHealthMode] = useState(''), [importBusy, setImportBusy] = useState(false), [discard, setDiscard] = useState(false), [validation, setValidation] = useState(''), [fieldErrors, setFieldErrors] = useState({});
  const initial = useRef(JSON.stringify(draft)), generation = useRef(0), vaccinationGeneration = useRef(0), form = useRef(null), heading = useRef(null);
  const submission = usePetCreation({ api, photoApi, onSaved });
  const locked = ['saving', 'pending', 'done'].includes(submission.state) || Boolean(submission.created), disabled = locked || preparing || vaccinationPreparing || importBusy;
  const name = draft.name.trim() || 'bé', species = draft.species === 'CAT' ? 'mèo' : 'cún';
  const field = (key, value) => {
    setValidation('');
    setFieldErrors(current => current[key] ? { ...current, [key]: '' } : current);
    change({ ...draft, [key]: value, careNeedsConfirmed: false });
  };
  const changeCareDraft = nextDraft => {
    setValidation('');
    setFieldErrors({});
    change(nextDraft);
  };
  const traits = catalog.traits.filter(row => row.species.includes(draft.species));
  useEffect(() => { heading.current?.focus(); form.current?.closest('dialog')?.scrollTo?.(0, 0); }, [step]);
  useEffect(() => { if (!file) { setPreview(''); return; } const url = URL.createObjectURL(file); setPreview(url); return () => URL.revokeObjectURL(url); }, [file]);
  useEffect(() => { if (!vaccinationFile) { setVaccinationPreview(''); return; } const url = URL.createObjectURL(vaccinationFile); setVaccinationPreview(url); return () => URL.revokeObjectURL(url); }, [vaccinationFile]);
  useEffect(() => () => { generation.current++; vaccinationGeneration.current++; }, []);
  async function choosePhoto(source) {
    if (!source || disabled) return;
    const current = ++generation.current; setPreparing(true); setPhotoError('');
    try { const image = await prepareImage(source); if (generation.current === current) setFile(image); }
    catch { if (generation.current === current) setPhotoError('Chọn ảnh JPG/PNG tối đa 10 MB. Ảnh bị lỗi hoặc quá lớn cần xuất lại từ thư viện ảnh.'); }
    finally { if (generation.current === current) setPreparing(false); }
  }
  async function chooseVaccinationPhoto(source) {
    if (!source || disabled) return;
    const current = ++vaccinationGeneration.current; setVaccinationPreparing(true); setVaccinationError('');
    try { const image = await prepareVaccinationImage(source); if (vaccinationGeneration.current === current) setVaccinationFile(image); }
    catch { if (vaccinationGeneration.current === current) setVaccinationError('Chọn ảnh JPG hoặc PNG, tối đa 5 MB.'); }
    finally { if (vaccinationGeneration.current === current) setVaccinationPreparing(false); }
  }
  function requestClose() { if (disabled) return; if (JSON.stringify(draft) !== initial.current || file || vaccinationFile) setDiscard(true); else onClose(); }
  function focusInvalid() {
    globalThis.requestAnimationFrame(() => {
      form.current?.querySelector('[aria-invalid="true"]')?.focus();
    });
  }
  function next(event) {
    event.preventDefault(); if (disabled) return;
    const stepValidation = {
      0: { fields: ['name'], careFields: [] },
      2: { fields: ['breedCode', 'ageMonths'], careFields: [] },
      3: { fields: ['weightKg'], careFields: [] },
      4: { fields: [], careFields: ['feeding', 'handling', 'careRequirements'] },
      5: { fields: [], careFields: ['emergencyContact', 'veterinaryContact'] },
      6: { fields: ['lastVaccinationDate'], careFields: ['manual', 'upload'].includes(healthMode) ? HEALTH : [] }
    }[step];
    if (step === 6 && !healthMode) { setValidation('Chọn cách bổ sung thông tin sức khỏe cho bé nhé.'); return; }
    if (stepValidation) {
      const nextErrors = validateCustomerPetFields(draft, stepValidation);
      if (step === 2 && draft.ageMonths !== '' && Number(draft.ageMonths) < 1) {
        nextErrors.ageMonths = 'Tuổi ước tính phải ít nhất 1 tháng và không vượt quá 600 tháng.';
      }
      if (Object.keys(nextErrors).length) {
        setFieldErrors(nextErrors);
        setValidation('');
        focusInvalid();
        return;
      }
    }
    setFieldErrors({}); setValidation(''); setStep(value => Math.min(7, value + 1));
  }
  function submitReview(event) {
    event.preventDefault();
    if (disabled) return;
    if (!draft.careNeedsConfirmed) {
      setValidation(PET_CONFIRM_REQUIRED_MESSAGE);
      focusInvalid();
      return;
    }
    setValidation('');
    submission.save(draft, file, vaccinationFile);
  }
  const titles = [`Chào bạn nhỏ! Bé tên là gì?`, `Cho chúng mình ngắm ${name} nhé!`, `${name} thuộc giống nào, bao nhiêu tuổi?`, `${name} nặng bao nhiêu nhỉ?`, `Điều gì khiến ${name} thật đặc biệt?`, `Khi cần, chúng mình liên hệ với ai?`, `Chăm chút sức khỏe cho ${name}`, `Hồ sơ xinh của ${name} đã sẵn sàng!`];
  const hints = ['Bắt đầu bằng vài điều nhỏ để chúng mình hiểu bé hơn.', 'Một tấm ảnh đáng yêu sẽ giúp người chăm sóc nhận ra bé dễ dàng hơn.', 'Chọn giống và tuổi gần đúng mà bạn biết về bé.', 'Cân nặng gần nhất giúp chuẩn bị dịch vụ phù hợp với bé.', 'Chia sẻ những thói quen và cách bé thích được chăm sóc.', 'Bạn có thể bổ sung người thân hoặc phòng khám quen của bé.', 'Có sổ sức khỏe thì tải lên, hoặc tự điền những điều bạn biết.', 'Cùng xem lại một lượt trước khi đón bé vào gia đình Paw World Care.'];
  return <>
    <Dialog open title="Thêm thú cưng" className="pet-onboarding-dialog" onClose={requestClose} dismissible={!disabled}>
      <div className="pet-wizard-shell"><PawPrint className="pet-wizard-decoration" size={150} aria-hidden="true" />
      <nav className="pet-wizard-progress" aria-label="Tiến trình thêm thú cưng"><span><PawPrint size={16} aria-hidden="true" />Bước {step + 1} trên {STEPS.length}</span><span>{STEPS[step]}</span><div role="progressbar" aria-label="Tiến trình" aria-valuemin={1} aria-valuemax={8} aria-valuenow={step + 1}><i style={{ width: `${(step + 1) / 8 * 100}%` }} /></div></nav>
      <header className="pet-wizard-heading"><span className="pet-wizard-kicker"><Sparkles size={15} aria-hidden="true" />MỘT NGƯỜI BẠN NHỎ, THẬT NHIỀU YÊU THƯƠNG</span><h2 tabIndex={-1} ref={heading}>{titles[step]}</h2><p>{hints[step]}</p></header>
      <form ref={form} className="pet-wizard-form" aria-label="Hồ sơ thú cưng từng bước" noValidate onSubmit={event => { if (step < 7) next(event); else submitReview(event); }}>
        <fieldset disabled={disabled} className="pet-wizard-fields">
        {step === 0 && <><div className="pet-wizard-options pet-wizard-options--two" aria-label="Loài thú cưng">{[['DOG','Chó',Dog],['CAT','Mèo',Cat]].map(([value,label,Icon]) => <Choice key={value} icon={Icon} selected={draft.species === value} onClick={() => { setFieldErrors(current => ({ ...current, breedCode: '' })); change({ ...draft, species: value, breedCode: '', traits: [], careNeedsConfirmed: false }); }}>{label}</Choice>)}</div>
          <Input label="Tên thú cưng" value={draft.name} required maxLength={100} error={fieldErrors.name} placeholder={`Tên bé ${species} của bạn là…`} onChange={e => field('name', e.target.value)} />
          <fieldset className="pet-wizard-sex"><legend>Giới tính của bé</legend><div className="pet-wizard-options">{[['MALE','Bé trai',Mars],['FEMALE','Bé gái',Venus],['UNKNOWN','Chưa rõ',PawPrint]].map(([value,label,Icon]) => <Choice key={value} icon={Icon} selected={draft.sex === value} onClick={() => field('sex', value)}>{label}</Choice>)}</div></fieldset></>}
        {step === 1 && <><label className={`pet-wizard-photo ${preview ? 'has-photo' : ''}`} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); choosePhoto(event.dataTransfer.files?.[0]); }}>
          {preview ? <img src={preview} alt={`Xem trước ảnh ${name}`} /> : <span className="pet-wizard-photo-symbol"><Camera size={42} aria-hidden="true" /></span>}
          <strong><ImagePlus size={19} aria-hidden="true" />{preview ? 'Chọn ảnh khác cho bé' : 'Chọn ảnh hoặc kéo thả vào đây'}</strong><span>JPG hoặc PNG · tối đa 10 MB</span><input type="file" aria-label="Ảnh thú cưng" accept="image/jpeg,image/png" onChange={e => { choosePhoto(e.target.files?.[0]); e.target.value = ''; }} />
          </label>{preparing && <p role="status">Đang chuẩn bị ảnh của bé…</p>}{photoError && <p role="alert">{photoError}</p>}{file && <Button variant="ghost" onClick={() => { setFile(null); setPhotoError(''); }}>Bỏ ảnh đã chọn</Button>}<p className="pet-wizard-soft-note">Chưa có ảnh ưng ý? Cứ tiếp tục, bạn có thể thêm ảnh sau nhé.</p></>}
        {step === 2 && <><Select label="Giống" value={draft.breedCode} required error={fieldErrors.breedCode} onChange={e => field('breedCode', e.target.value)}><option value="">Chọn giống của bé</option>{catalog.breeds.filter(row => row.species === draft.species).map(row => <option key={row.code} value={row.code}>{row.name}</option>)}</Select>
          <div className="pet-wizard-age"><Select label="Số năm tuổi" value={draft.ageMonths === '' ? '' : Math.floor(Number(draft.ageMonths) / 12)} onChange={e => field('ageMonths', e.target.value === '' ? '' : Math.min(600, Number(e.target.value) * 12 + (Number(draft.ageMonths || 0) % 12)))}><option value="">Chưa rõ tuổi</option>{Array.from({length:51},(_,i) => <option key={i} value={i}>{i} tuổi</option>)}</Select>
            <Select label="Số tháng lẻ" error={fieldErrors.ageMonths} disabled={draft.ageMonths === '' || Number(draft.ageMonths) >= 600} value={draft.ageMonths === '' ? '0' : Number(draft.ageMonths) % 12} onChange={e => field('ageMonths', Math.floor(Number(draft.ageMonths) / 12) * 12 + Number(e.target.value))}>{Array.from({length:12},(_,i) => <option key={i} value={i}>{i} tháng</option>)}</Select></div></>}
        {step === 3 && <div className="pet-wizard-weight"><Button variant="secondary" aria-label="Giảm cân nặng" disabled={Number(draft.weightKg) <= 0.1} onClick={() => field('weightKg', Math.max(0.1, Math.round((Number(draft.weightKg || 0.2) - 0.1) * 10) / 10))}><Minus size={23} /></Button><Input label="Cân nặng gần nhất (kg)" type="number" min="0.1" max="150" step="0.1" required error={fieldErrors.weightKg} value={draft.weightKg} placeholder="0.0" onChange={e => field('weightKg', e.target.value)} /><Button variant="secondary" aria-label="Tăng cân nặng" disabled={Number(draft.weightKg) >= 150} onClick={() => field('weightKg', Math.min(150, Math.round((Number(draft.weightKg || 0) + 0.1) * 10) / 10))}><Plus size={23} /></Button></div>}
        {step === 4 && <><div className="pet-wizard-traits">{traits.map((row,index) => <Choice key={row.code} icon={[Heart,ShieldCheck,PawPrint,Sparkles][index % 4]} selected={draft.traits.includes(row.code)} onClick={() => field('traits', draft.traits.includes(row.code) ? draft.traits.filter(code => code !== row.code) : [...draft.traits, row.code])}><strong>{row.label}</strong>{row.explanation && <small>{row.explanation}</small>}</Choice>)}</div><PetCareFields fields={['feeding','handling','careRequirements']} draft={draft} change={changeCareDraft} errors={fieldErrors} /></>}
        {step === 5 && <PetCareFields fields={['emergencyContact','veterinaryContact']} draft={draft} change={changeCareDraft} errors={fieldErrors} />}
        {step === 6 && <><div className="pet-editor-grid pet-vaccination-summary">
            <Select label="Tình trạng tiêm chủng" value={draft.vaccinationStatus ?? 'UNKNOWN'} disabled={disabled}
              onChange={e => field('vaccinationStatus', e.target.value)}>
              <option value="UNKNOWN">Không rõ</option>
              <option value="COMPLETE">Đủ mũi</option>
              <option value="NOT_COMPLETE">Chưa đủ mũi</option>
            </Select>
            <Input label="Ngày tiêm gần nhất" type="date" max={vietnamTodayDate()} value={draft.lastVaccinationDate ?? ''} disabled={disabled}
              error={fieldErrors.lastVaccinationDate || validateVaccinationDate(draft.lastVaccinationDate)} onChange={e => field('lastVaccinationDate', e.target.value)} />
          </div>
          <div className="pet-wizard-vacc-book">
            <label className="pet-wizard-vacc-book__picker">
              <strong><ImagePlus size={18} aria-hidden="true" />Ảnh sổ tiêm (tùy chọn, 1 ảnh)</strong>
              <span>Chọn ảnh JPG hoặc PNG, tối đa 5 MB.</span>
              <input type="file" aria-label="Ảnh sổ tiêm" accept="image/jpeg,image/png" disabled={disabled}
                onChange={e => { chooseVaccinationPhoto(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
            {vaccinationPreparing && <p role="status">Đang chuẩn bị ảnh sổ tiêm…</p>}
            {vaccinationError && <p role="alert" className="pet-form-error">{vaccinationError}</p>}
            {vaccinationPreview && <div className="pet-wizard-vacc-book__preview">
              <img src={vaccinationPreview} alt={`Xem trước ảnh sổ tiêm của ${name}`} />
              <Button variant="ghost" disabled={disabled} onClick={() => { setVaccinationFile(null); setVaccinationError(''); }}>Bỏ ảnh sổ tiêm</Button>
            </div>}
          </div>
          <div className="pet-wizard-health-options"><Choice icon={Upload} selected={healthMode === 'upload'} onClick={() => { setValidation(''); setFieldErrors({}); setHealthMode('upload'); }}><strong>Tải sổ sức khỏe</strong><small>Ảnh hoặc PDF, xem lại thông tin trước khi dùng</small></Choice><Choice icon={FileHeart} selected={healthMode === 'manual'} onClick={() => { setValidation(''); setFieldErrors({}); setHealthMode('manual'); }}><strong>Mình sẽ tự điền</strong><small>Ghi điều bạn biết, thêm từng mũi vaccine</small></Choice><Choice icon={Clock3} selected={healthMode === 'later'} onClick={() => { setValidation(''); setFieldErrors({}); setHealthMode('later'); }}><strong>Bổ sung sau nhé</strong><small>Vẫn tạo được hồ sơ cho bé hôm nay</small></Choice></div>
          {healthMode === 'upload' && <PetRecordImport initiallyOpen disabled={locked || preparing} onBusyChange={setImportBusy} onApply={entries => changeCareDraft({ ...draft, careNeedsConfirmed: false, careProfile: { ...draft.careProfile, ...entries } })} />}
          {['manual','upload'].includes(healthMode) && <PetCareFields fields={HEALTH} draft={draft} change={changeCareDraft} disabled={importBusy} errors={fieldErrors} />}
          {healthMode === 'later' && <p className="pet-wizard-soft-note">Bạn có thể cập nhật sức khỏe trong hồ sơ bất cứ lúc nào. Các thông tin đã nhập vẫn được giữ; chưa cung cấp không có nghĩa là bé không có rủi ro.</p>}</>}
        {step === 7 && <><div className="pet-wizard-review"><div className="pet-wizard-review-avatar">{preview ? <img src={preview} alt={`Ảnh ${name}`} /> : <PawPrint size={43} />}</div><h3>{name}</h3><p>{catalog.breeds.find(row => row.code === draft.breedCode)?.name} · {draft.weightKg} kg · {draft.ageMonths === '' ? 'Chưa rõ tuổi' : `${Math.floor(draft.ageMonths / 12)} tuổi ${draft.ageMonths % 12} tháng`}</p><p>{({MALE:'Bé trai',FEMALE:'Bé gái',UNKNOWN:'Chưa rõ giới tính'})[draft.sex]}</p></div>
          <dl className="pet-wizard-review-notes"><div><dt>Tình trạng tiêm chủng</dt><dd>{petVaccinationStatusLabel(draft.vaccinationStatus)}</dd></div><div><dt>Ngày tiêm gần nhất</dt><dd>{formatVaccinationDate(draft.lastVaccinationDate)}</dd></div><div><dt>Ảnh sổ tiêm</dt><dd>{vaccinationFile ? 'Đã chọn 1 ảnh' : 'Chưa cung cấp'}</dd></div>{Object.keys(PET_CARE_LABELS).map(key => <div key={key}><dt>{PET_CARE_LABELS[key]}</dt><dd>{petCareStatus(draft.careProfile[key])}</dd></div>)}</dl>
          {Object.values(draft.careProfile).some(v => v.status === 'KNOWN' && (!v.value?.trim() || v.value.length > 2000)) && <p role="alert">Có mục sức khỏe hoặc chăm sóc chưa đủ thông tin. Quay lại để kiểm tra các mục đã chọn “Tôi có thông tin”.</p>}
          <label className="pet-profile-confirm"><input type="checkbox" required aria-invalid={validation === PET_CONFIRM_REQUIRED_MESSAGE ? 'true' : undefined} checked={draft.careNeedsConfirmed}
            onInvalid={event => { event.preventDefault(); setValidation(PET_CONFIRM_REQUIRED_MESSAGE); }}
            onChange={e => { setValidation(''); change({ ...draft, careNeedsConfirmed: e.target.checked }); }} /><span>Mình đã xem lại thông tin của bé.<small>Bạn cần xác nhận trước khi lưu; thông tin chưa biết vẫn có thể bổ sung sau.</small></span></label>
          {validation === PET_CONFIRM_REQUIRED_MESSAGE && <p className="pet-form-error" role="alert">{validation}</p>}</>}
        </fieldset>
        {validation && validation !== PET_CONFIRM_REQUIRED_MESSAGE && <p className="pet-form-error" role="alert">{validation}</p>}
        {submission.message && <Notice state={submission.state === 'pending' ? 'pending' : 'error'} title={submission.message} />}
        <footer className="pet-wizard-footer">{step > 0 && <Button variant="ghost" disabled={disabled} onClick={() => { setValidation(''); setFieldErrors({}); setStep(value => value - 1); }}><ArrowLeft size={17} />Quay lại</Button>}
          {!locked && <Button type="submit" disabled={disabled || (step === 7 && Object.values(draft.careProfile).some(v => v.status === 'KNOWN' && (!v.value?.trim() || v.value.length > 2000)))}>{step === 7 ? <><CheckCircle2 size={19} />Lưu hồ sơ của bé</> : <>{step === 1 && !file ? 'Để ảnh sau, tiếp tục' : 'Tiếp theo'}<ArrowRight size={18} /></>}</Button>}
          {(submission.state === 'pending' || submission.created) && <Button disabled={submission.state === 'saving'} onClick={() => submission.save(draft, file, vaccinationFile)}>Thử lại cùng yêu cầu</Button>}
          {submission.created && submission.state === 'error' && <Button variant="secondary" onClick={submission.finishWithoutPhoto}>Cập nhật ảnh sau</Button>}
          {submission.state === 'saving' && <p role="status">Đang lưu hồ sơ và ảnh của bé…</p>}
        </footer>
      </form></div>
    </Dialog>
    <Dialog open={discard} title="Để bé chờ một chút nhé?" onClose={() => setDiscard(false)}><p>Thông tin và ảnh đang chọn sẽ chưa được lưu nếu bạn rời lúc này.</p><Button onClick={() => setDiscard(false)}>Tiếp tục cùng bé</Button><Button variant="ghost" onClick={onClose}>Bỏ thay đổi</Button></Dialog>
  </>;
}
