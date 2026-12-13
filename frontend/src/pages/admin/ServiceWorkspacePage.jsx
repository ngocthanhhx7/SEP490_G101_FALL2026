import { ServiceLocationsEditor } from './ServiceLocationsEditor.jsx';
import { ServiceSurchargeEditor } from './ServiceSurchargeEditor.jsx';
import { SERVICE_LOCATIONS } from '../../constants/service-locations.js';
import { ServiceWorkflowBuilder } from './ServiceWorkflowBuilder.jsx';
import { Pagination } from '../../components/ui/Pagination.jsx';
import { useCallback, useId, useMemo, useState } from 'react';
import { Plus, RefreshCw, Pencil, Eye, Archive, CircleDollarSign, Percent, FileText, MapPin, SlidersHorizontal, Trash2, Image as ImageIcon } from 'lucide-react';
import { MAX_SERVICE_TASKS, MAX_SERVICE_TASK_LABEL_LENGTH } from '../../constants/service-tasks.js';
import { RowActionMenu } from '../../components/common/RowActionMenu.jsx';
import { useSession } from '../../contexts/SessionContext.jsx';
import { useApiResource } from '../../hooks/useApiResource.js';
import { createApiClient } from '../../services/api-client.js';
import { Button, Dialog, Input, Notice, Select } from '../../components/ui/index.js';
import { WorkspaceAnalytics } from '../../components/common/WorkspaceAnalytics.jsx';
import '../../styles/workspaces.css';
import './service-visit-tasks.css';

const REQUIRED_MESSAGE = 'Trường này là bắt buộc.';
const states = { ACTIVE: 'Đang cung cấp', INACTIVE: 'Tạm ngừng', DRAFT: 'Bản nháp', ARCHIVED: 'Đã lưu trữ' };
const LOCATION_GROUPS = [
  { key: 'HOME', title: 'Dịch vụ tại nhà', test: row => row.locations?.includes('HOME') },
  { key: 'FACILITY', title: 'Dịch vụ tại cửa hàng', test: row => row.locations?.includes('FACILITY') },
  { key: 'OUTDOOR', title: 'Dịch vụ ngoài trời', test: row => row.locations?.includes('OUTDOOR') },
  { key: 'NONE', title: 'Chưa cấu hình nơi thực hiện', test: row => !row.locations?.length }
];
const localTime = () => { const now = new Date(); return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const money = value => Number.isSafeInteger(value) ? value.toLocaleString('vi-VN') + ' ₫' : 'Chưa có giá';
const date = value => new Date(value).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
const blank = () => ({
  code: '', name: '', description: '', scope: '', tasks: [], species: ['DOG', 'CAT'],
  locations: [], durationMinutes: '', state: 'ACTIVE', effectiveAt: localTime(), reason: ''
});
function feedbackText(error) {
  if (error.status === 409) return 'Dữ liệu đã thay đổi hoặc chưa có chính sách được duyệt. Tải lại để kiểm tra.';
  if (error.status === 422) return 'Kiểm tra các trường bắt buộc, số nguyên và thời điểm hiệu lực.';
  if (error.status === 403) return 'Bạn không có quyền thực hiện thao tác này.';
  return 'Chưa nhận được xác nhận. Tải lại để kiểm tra trước khi thử tiếp.';
}

function ServiceEditor({ service, mode, request, onSaved, onClose }) {
  const taskLimitHintId = useId();
  const [form, setForm] = useState(() => service ? {
    name: service.name, description: service.description, scope: service.scope,
    tasks: (service.tasks ?? []).map(({ label, required }) => ({ label, required })),
    species: [...service.species],
    locations: [...(service.locations ?? [])],
    durationMinutes: Number.isSafeInteger(service.durationMinutes) ? String(service.durationMinutes) : '',
    state: mode === 'archive' ? 'ARCHIVED' : service.state,
    effectiveAt: localTime(), reason: ''
  } : blank());
  const [fieldErrors, setFieldErrors] = useState({});
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const needsDuration = mode !== 'archive' && form.locations.some(value => value === 'HOME' || value === 'OUTDOOR');
  const field = (key, value) => {
    setForm(previous => ({ ...previous, [key]: value }));
    setFieldErrors(previous => (previous[key] ? { ...previous, [key]: undefined } : previous));
  };
  const updateTasks = tasks => {
    field('tasks', tasks);
    setFieldErrors(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => !key.startsWith('tasks.'))));
  };
  async function save(event) {
    event.preventDefault();
    if (busy) return;
    const nextErrors = {};
    if (mode !== 'archive') {
      if (!service) {
        const code = form.code.trim();
        if (!code) nextErrors.code = REQUIRED_MESSAGE;
        else if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(code) || code.length < 2 || code.length > 48) {
          nextErrors.code = 'Mã dịch vụ chỉ gồm chữ thường, số và dấu gạch nối (2–48 ký tự).';
        }
      }
      const name = form.name.trim();
      if (!name) nextErrors.name = REQUIRED_MESSAGE;
      else if (name.length < 2 || name.length > 120) nextErrors.name = 'Tên dịch vụ từ 2 đến 120 ký tự.';
      const scope = form.scope.trim();
      if (!scope) nextErrors.scope = REQUIRED_MESSAGE;
      else if (scope.length < 3 || scope.length > 2000) nextErrors.scope = 'Phạm vi chăm sóc từ 3 đến 2000 ký tự.';
      if (form.tasks.length > MAX_SERVICE_TASKS) nextErrors.tasks = `Tối đa ${MAX_SERVICE_TASKS} việc trong mỗi buổi.`;
      form.tasks.forEach((task, index) => {
        if (!task.label.trim()) nextErrors[`tasks.${index}.label`] = REQUIRED_MESSAGE;
        else if (task.label.trim().length > MAX_SERVICE_TASK_LABEL_LENGTH) nextErrors[`tasks.${index}.label`] = `Tên việc tối đa ${MAX_SERVICE_TASK_LABEL_LENGTH} ký tự.`;
      });
      if (!form.species.length) nextErrors.species = REQUIRED_MESSAGE;
      if (!form.locations.length) nextErrors.locations = REQUIRED_MESSAGE;
      if (needsDuration) {
        const rawDuration = String(form.durationMinutes ?? '').trim();
        if (!rawDuration) nextErrors.durationMinutes = REQUIRED_MESSAGE;
        else if (!/^[1-9]\d*$/.test(rawDuration) || Number(rawDuration) > 1440) {
          nextErrors.durationMinutes = 'Nhập thời lượng nguyên từ 1 đến 1440 phút.';
        }
      }
    }
    if (!form.effectiveAt) nextErrors.effectiveAt = REQUIRED_MESSAGE;
    const reason = form.reason.trim();
    if (!reason) nextErrors.reason = REQUIRED_MESSAGE;
    else if (reason.length < 3 || reason.length > 500) nextErrors.reason = 'Nhập lý do từ 3 đến 500 ký tự.';
    if (Object.keys(nextErrors).length) {
      setFieldErrors(nextErrors);
      return;
    }
    setFieldErrors({});
    setBusy(true); setError('');
    try {
      const body = mode === 'archive'
        ? {
            name: form.name, description: form.description, scope: form.scope, tasks: form.tasks,
            species: form.species, state: 'ARCHIVED',
            effectiveAt: new Date(form.effectiveAt).toISOString(),
            reason, expectedVersion: service.version
          }
        : {
            ...(service ? { expectedVersion: service.version } : { code: form.code.trim() }),
            name: form.name.trim(), description: form.description.trim(), scope: form.scope.trim(),
            tasks: form.tasks.map(task => ({ label: task.label.trim(), required: task.required })),
            species: form.species, locations: form.locations,
            ...(needsDuration ? { durationMinutes: Number(form.durationMinutes) } : {}),
            state: form.state, effectiveAt: new Date(form.effectiveAt).toISOString(), reason
          };
      const result = await request('/services/admin' + (service ? '/' + service.id : ''), { method: service ? 'PUT' : 'POST', body });
      if (result.pending) setError('Yêu cầu đang xử lý. Tải lại để xác nhận.'); else onSaved();
    } catch (failure) {
      const errors = failure.fieldErrors ?? failure.details?.fieldErrors ?? {};
      setFieldErrors(errors);
      if (failure.status === 422 && failure.code === 'MEDICATION_TASK_NOT_ALLOWED') {
        setError('Có việc trong mỗi buổi liên quan đến dùng thuốc. Sửa việc được đánh dấu đỏ rồi lưu lại.');
      } else if (failure.status === 422 && Object.keys(errors).some(key => key.startsWith('tasks.'))) {
        setError('Kiểm tra lại việc trong mỗi buổi được đánh dấu đỏ.');
      } else {
        setError(feedbackText(failure));
      }
    } finally { setBusy(false); }
  }
  return <form className="workspace-form" noValidate onSubmit={save}>
    {mode === 'archive' ? <p>Dịch vụ <strong>{service.name}</strong> sẽ ngừng nhận booking mới. Lịch sử và các booking hiện có được giữ lại.</p> : <>
      {!service && <Input label="Mã dịch vụ" required pattern="[a-z0-9]+(-[a-z0-9]+)*" minLength={2} maxLength={48}
        value={form.code} error={fieldErrors.code} onChange={e => field('code', e.target.value)} />}
      <Input label="Tên dịch vụ" required minLength={2} maxLength={120}
        value={form.name} error={fieldErrors.name} onChange={e => field('name', e.target.value)} />
      <label className="pwc-field"><span>Mô tả</span><textarea rows={3} maxLength={2000} value={form.description} onChange={e => field('description', e.target.value)} /></label>
      <div className="pwc-field">
        <label><span>Phạm vi chăm sóc <span aria-hidden="true">*</span></span>
          <textarea required minLength={3} rows={3} maxLength={2000} aria-invalid={fieldErrors.scope ? true : undefined}
            value={form.scope} onChange={e => field('scope', e.target.value)} />
        </label>
        {fieldErrors.scope && <p className="pwc-field-error" role="alert">{fieldErrors.scope}</p>}
        <p className="service-visit-tasks__hint">Khi dịch vụ chưa có việc trong mỗi buổi, phạm vi chăm sóc là việc đầu tiên của checklist.</p>
      </div>
      <fieldset className="service-visit-tasks" disabled={busy}>
        <legend>Việc trong mỗi buổi</legend>
        {form.tasks.map((task, index) => <div className="service-visit-tasks__row" key={index}>
          <Input label={`Tên việc ${index + 1}`} required maxLength={MAX_SERVICE_TASK_LABEL_LENGTH}
            value={task.label} error={fieldErrors[`tasks.${index}.label`]}
            onChange={event => updateTasks(form.tasks.map((item, position) => position === index ? { ...item, label: event.target.value } : item))} />
          <label className="service-visit-tasks__required"><input type="checkbox" checked={task.required}
            onChange={event => updateTasks(form.tasks.map((item, position) => position === index ? { ...item, required: event.target.checked } : item))} />Bắt buộc</label>
          <Button variant="ghost" aria-label={`Xoá việc ${index + 1}`}
            onClick={() => updateTasks(form.tasks.filter((_, position) => position !== index))}><Trash2 size={18} aria-hidden="true" /></Button>
        </div>)}
        {fieldErrors.tasks && <p className="pwc-field-error" role="alert">{fieldErrors.tasks}</p>}
        <Button variant="secondary" disabled={form.tasks.length >= MAX_SERVICE_TASKS}
          aria-describedby={form.tasks.length >= MAX_SERVICE_TASKS ? taskLimitHintId : undefined}
          onClick={() => updateTasks([...form.tasks, { label: '', required: false }])}>+ Thêm việc</Button>
        {form.tasks.length >= MAX_SERVICE_TASKS && <p id={taskLimitHintId} className="service-visit-tasks__hint">
          Đã đủ {MAX_SERVICE_TASKS} việc, tối đa cho mỗi dịch vụ.
        </p>}
      </fieldset>
      <div className="pwc-field">
        <fieldset aria-invalid={fieldErrors.species ? true : undefined}><legend>Loài áp dụng <span aria-hidden="true">*</span></legend>
          {[['DOG', 'Chó'], ['CAT', 'Mèo']].map(([value, label]) => <label key={value}><input type="checkbox" checked={form.species.includes(value)}
            onChange={e => field('species', e.target.checked ? [...form.species, value] : form.species.filter(item => item !== value))} />{label}</label>)}
        </fieldset>
        {fieldErrors.species && <p className="pwc-field-error" role="alert">{fieldErrors.species}</p>}
      </div>
      <div className="pwc-field">
        <fieldset className="service-location-options" aria-invalid={fieldErrors.locations ? true : undefined}><legend>Nơi thực hiện <span aria-hidden="true">*</span></legend>
          {SERVICE_LOCATIONS.map(item => <label key={item.value}><input type="checkbox" checked={form.locations.includes(item.value)}
            onChange={e => {
              const next = e.target.checked ? [...form.locations, item.value] : form.locations.filter(value => value !== item.value);
              field('locations', next);
              if (!next.some(value => value === 'HOME' || value === 'OUTDOOR')) {
                setFieldErrors(previous => ({ ...previous, durationMinutes: undefined }));
              }
            }} />{item.label}</label>)}
        </fieldset>
        {fieldErrors.locations && <p className="pwc-field-error" role="alert">{fieldErrors.locations}</p>}
      </div>
      {needsDuration && <Input label="Thời lượng mỗi buổi (phút)" required inputMode="numeric" placeholder="Ví dụ: 60"
        value={form.durationMinutes} error={fieldErrors.durationMinutes}
        onChange={e => field('durationMinutes', e.target.value)} />}
      <Select label="Trạng thái" value={form.state} onChange={e => field('state', e.target.value)}>{Object.entries(states).map(([key, value]) => <option value={key} key={key}>{value}</option>)}</Select>
    </>}
    <Input label="Thời điểm hiệu lực" type="datetime-local" required value={form.effectiveAt}
      error={fieldErrors.effectiveAt} onChange={e => field('effectiveAt', e.target.value)} />
    <Input label="Lý do thay đổi" required minLength={3} maxLength={500} value={form.reason}
      error={fieldErrors.reason} onChange={e => field('reason', e.target.value)} />
    {error && <Notice state="error" title="Chưa lưu thay đổi">{error}</Notice>}
    <div className="workspace-heading-actions"><Button type="submit" loading={busy} variant={mode === 'archive' ? 'danger' : 'primary'} disabled={busy}>{mode === 'archive' ? 'Xác nhận lưu trữ' : service ? 'Lưu thay đổi' : 'Tạo dịch vụ'}</Button><Button variant="ghost" disabled={busy} onClick={onClose}>Hủy</Button></div>
  </form>;
}

function VersionEditor({ service, mode, request, onSaved }) {
  const path = mode === 'combo' ? '/pricing/services/' + service.id + '/combo' : '/service-prices/admin/' + service.id;
  const load = useCallback(options => request(path, options), [request, path]);
  const resource = useApiResource(load);
  const [amount, setAmount] = useState(''), [unit, setUnit] = useState(service.price?.unitLabel ?? '');
  const [perVisit, setPerVisit] = useState(''), [maximum, setMaximum] = useState('');
  const [effectiveAt, setEffectiveAt] = useState(localTime), [reason, setReason] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const clearFieldError = key => setFieldErrors(previous => (previous[key] ? { ...previous, [key]: undefined } : previous));
  const rows = mode === 'combo' ? resource.data?.policies ?? [] : resource.data?.prices ?? [];
  const latest = rows.find(row => row.version === resource.data?.latestVersion);
  const toBps = value => (/^\d+(\.\d{1,2})?$/.test(value) ? Math.round(Number(value) * 100) : NaN);
  const comboPerVisitBps = perVisit === '' ? (latest?.comboPerVisitBps ?? 0) : toBps(perVisit);
  const comboMaxBps = maximum === '' ? (latest?.comboMaxBps ?? 0) : toBps(maximum);
  const validComboInputs = Number.isSafeInteger(comboPerVisitBps) && comboPerVisitBps >= 0 && comboPerVisitBps <= 1000
    && Number.isSafeInteger(comboMaxBps) && comboMaxBps >= 0 && comboMaxBps <= 1000;
  const comboExceedsMax = mode === 'combo' && validComboInputs && comboPerVisitBps > comboMaxBps;
  const comboReachesCapInOneVisit = mode === 'combo' && validComboInputs && comboPerVisitBps > 0 && comboPerVisitBps >= comboMaxBps;
  const comboPreview = [1, 2, 5, 10].map(visits => ({
    visits,
    pct: validComboInputs ? (Math.min(visits * comboPerVisitBps, comboMaxBps) / 100).toLocaleString('vi-VN') + '%' : '—'
  }));
  async function save(event) {
    event.preventDefault(); if (busy || resource.status !== 'success') return;
    const nextErrors = {};
    let bannerError = '';
    const trimmedUnit = unit.trim();
    const trimmedReason = reason.trim();
    const date = effectiveAt ? new Date(effectiveAt) : null;
    if (mode === 'combo') {
      if (!validComboInputs) bannerError = 'Nhập tỷ lệ hợp lệ từ 0% đến 10%, tối đa 2 chữ số thập phân.';
      else if (comboExceedsMax) bannerError = 'Mức giảm mỗi lượt không được lớn hơn mức giảm tối đa.';
      else if (comboReachesCapInOneVisit) {
        bannerError = 'Mức giảm mỗi lượt phải nhỏ hơn mức giảm tối đa để ưu đãi tăng dần theo số buổi (nhập 0 và 0 để tắt ưu đãi).';
      }
    } else {
      const trimmedAmount = amount.trim();
      if (!trimmedAmount) {
        nextErrors.amount = REQUIRED_MESSAGE;
      } else if (!/^[1-9]\d*$/.test(trimmedAmount) || !Number.isSafeInteger(Number(trimmedAmount))) {
        nextErrors.amount = 'Nhập số hợp lệ. Giá dùng VND nguyên, tỷ lệ tối đa 2 chữ số thập phân.';
        bannerError = nextErrors.amount;
      }
      if (!trimmedUnit) nextErrors.unit = REQUIRED_MESSAGE;
      else if (trimmedUnit.length < 2 || trimmedUnit.length > 80) {
        nextErrors.unit = 'Nhập đơn vị áp dụng từ 2 đến 80 ký tự.';
      }
    }
    if (!effectiveAt) nextErrors.effectiveAt = REQUIRED_MESSAGE;
    else if (!Number.isFinite(date.getTime())) nextErrors.effectiveAt = 'Chọn thời điểm hiệu lực hợp lệ.';
    if (!trimmedReason) nextErrors.reason = REQUIRED_MESSAGE;
    else if (trimmedReason.length < 3 || trimmedReason.length > 500) {
      nextErrors.reason = 'Nhập lý do từ 3 đến 500 ký tự.';
    }
    if (bannerError || Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      setError(bannerError);
      return;
    }
    setFieldErrors({});
    setBusy(true); setError('');
    try {
      const body = { expectedVersion: resource.data.latestVersion, effectiveAt: date.toISOString(), reason: trimmedReason,
        ...(mode === 'combo' ? { comboPerVisitBps, comboMaxBps } : { amountVnd: Number(amount.trim()), unitLabel: trimmedUnit }) };
      const result = await request(path, { method: 'POST', body });
      if (result.pending) setError('Đang chờ xác nhận. Tải lại để kiểm tra.'); else onSaved();
    } catch (failure) { setError(feedbackText(failure)); } finally { setBusy(false); }
  }
  return <div className="workspace-form">
    {resource.status === 'loading' && <Notice state="loading" title="Đang tải lịch sử" />}
    {['error', 'forbidden', 'pending'].includes(resource.status) && <Notice state={resource.status} title="Chưa tải được cấu hình" action={<Button onClick={resource.retry}>Thử lại</Button>} />}
    {resource.status === 'success' && <>
      <div className="workspace-table-wrap"><table className="workspace-table"><thead><tr><th>Phiên bản</th><th>{mode === 'combo' ? 'Ưu đãi mỗi lượt / tối đa' : 'Giá / đơn vị'}</th><th>Hiệu lực</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.version}><td>{row.version}</td><td>{mode === 'combo' ? `${row.comboPerVisitBps / 100}% / ${row.comboMaxBps / 100}%` : money(row.amountVnd) + ' / ' + row.unitLabel}</td><td>{date(row.effectiveAt)}</td></tr>)}</tbody></table></div>
      <form className="workspace-form" noValidate onSubmit={save}><h3>{mode === 'combo' ? 'Điều chỉnh ưu đãi nhiều buổi' : 'Cập nhật giá'}</h3>
        {mode === 'combo' ? <><Input label="Giảm mỗi lượt (%)" type="number" min="0" max="10" step="0.01" value={perVisit || (perVisit === '0' ? '0' : '')} placeholder={String((latest?.comboPerVisitBps ?? 0) / 100)} onChange={e => setPerVisit(e.target.value)} />
          <Input label="Giảm tối đa (%)" type="number" min="0" max="10" step="0.01" value={maximum} placeholder={String((latest?.comboMaxBps ?? 0) / 100)} onChange={e => setMaximum(e.target.value)} />
          <div className="pwc-combo-preview" aria-label="Xem trước mức giảm theo số buổi">
            <p className="pwc-combo-preview__title">Xem trước mức giảm theo số buổi</p>
            <dl className="pwc-combo-preview__grid">
              {comboPreview.map(item => (
                <div key={item.visits}>
                  <dt>{item.visits} buổi</dt>
                  <dd>{item.pct}</dd>
                </div>
              ))}
            </dl>
            <p className="pwc-combo-preview__note">Công thức: min(số buổi × giảm mỗi lượt, giảm tối đa) trên tiền dịch vụ trước phụ phí (áp dụng từ buổi đầu tiên). Booking đã tạo giữ giá và ưu đãi đã xác nhận.</p>
          </div>
          {(comboExceedsMax || comboReachesCapInOneVisit) && (
            <Notice state="warning" title="Mức giảm mỗi lượt cần nhỏ hơn trần tối đa">
              {comboExceedsMax
                ? 'Mức giảm mỗi lượt đang vượt quá mức giảm tối đa.'
                : 'Nếu giữ mức này, khách đặt 1 buổi đã đạt mức giảm tối đa. Hãy đặt giảm mỗi lượt nhỏ hơn trần tối đa (hoặc nhập 0 và 0 để tắt).'}
            </Notice>
          )}</>
          : <><Input label="Giá (VND)" required inputMode="numeric" pattern="[1-9][0-9]*" value={amount}
              error={fieldErrors.amount}
              onChange={e => { setAmount(e.target.value); clearFieldError('amount'); }} />
            <Input label="Đơn vị áp dụng" required minLength={2} maxLength={80} value={unit}
              error={fieldErrors.unit}
              onChange={e => { setUnit(e.target.value); clearFieldError('unit'); }} /></>}
        <Input label="Thời điểm hiệu lực" type="datetime-local" required value={effectiveAt}
          error={fieldErrors.effectiveAt}
          onChange={e => { setEffectiveAt(e.target.value); clearFieldError('effectiveAt'); }} />
        <Input label="Lý do thay đổi" required minLength={3} maxLength={500} value={reason}
          error={fieldErrors.reason}
          onChange={e => { setReason(e.target.value); clearFieldError('reason'); }} />
        {error && <Notice state="error" title="Chưa lưu thay đổi">{error}</Notice>}
        <Button type="submit" loading={busy} disabled={mode === 'combo' && !latest}>Lưu phiên bản mới</Button>
      </form>
    </>}
  </div>;
}

const PHOTO_ROLE_LABELS = {
  HERO: 'Ảnh chính (Hero)',
  GALLERY: 'Ảnh thư viện (Gallery)',
  STEP_CHECK_IN: 'Quy trình Bước 1: Tiếp nhận',
  STEP_EXECUTION: 'Quy trình Bước 2: Chăm sóc',
  STEP_CHECK_OUT: 'Quy trình Bước 3: Bàn giao'
};

function ServicePhotosEditor({ service, request, onChanged }) {
  const [photos, setPhotos] = useState(() => service.photos ?? []);
  const [photosVersion, setPhotosVersion] = useState(() => service.photosVersion ?? 0);
  const [role, setRole] = useState('GALLERY');
  const [alt, setAlt] = useState('');
  const [position, setPosition] = useState('50% 35%');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function uploadPhoto(event) {
    event.preventDefault();
    if (busy) return;
    if (!file) { setError('Vui lòng chọn tệp ảnh JPEG, PNG hoặc WebP.'); return; }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Chỉ hỗ trợ ảnh JPEG, PNG hoặc WebP.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Dung lượng ảnh tối đa 5 MB.');
      return;
    }
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await request(`/services/admin/${service.id}/photos`, {
        method: 'POST',
        binaryBody: file,
        servicePhotosVersion: photosVersion,
        servicePhotoMeta: { role, alt: alt.trim(), position: position.trim() }
      });
      if (result.pending) { setError('Yêu cầu đang xử lý. Tải lại để kiểm tra.'); return; }
      setPhotos(result.data?.photos ?? []);
      setPhotosVersion(result.data?.photosVersion ?? photosVersion + 1);
      setFile(null);
      setAlt('');
      setNotice('Đã tải ảnh dịch vụ lên cơ sở dữ liệu.');
      onChanged();
    } catch (failure) {
      setError(feedbackText(failure));
    } finally {
      setBusy(false);
    }
  }

  async function removePhoto(index) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await request(`/services/admin/${service.id}/photos/${index}`, {
        method: 'DELETE',
        servicePhotosVersion: photosVersion
      });
      if (result.pending) { setError('Yêu cầu đang xử lý. Tải lại để kiểm tra.'); return; }
      setPhotos(result.data?.photos ?? []);
      setPhotosVersion(result.data?.photosVersion ?? photosVersion + 1);
      setNotice('Đã xóa ảnh khỏi dịch vụ.');
      onChanged();
    } catch (failure) {
      setError(feedbackText(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="workspace-form">
      <p>Quản lý thư viện ảnh lưu trực tiếp trong cơ sở dữ liệu cho <strong>{service.name}</strong> (tối đa 6 ảnh).</p>
      {photos.length > 0 ? (
        <ul className="pwc-admin-service-photos">
          {photos.map((photo, index) => {
            const adminSrc = typeof photo.url === 'string'
              ? (photo.url.startsWith('/api/v1/services/admin/')
                ? photo.url
                : photo.url.replace('/api/v1/services/', '/api/v1/services/admin/'))
              : '';
            return (
              <li key={photo.url + ':' + index} className="pwc-admin-service-photo-card">
                <img src={adminSrc} alt={photo.alt || service.name} />
                <div className="pwc-admin-service-photo-meta">
                  <strong>{PHOTO_ROLE_LABELS[photo.role] ?? photo.role}</strong>
                  <span>{photo.alt || 'Chưa có mô tả alt'}</span>
                </div>
                <Button variant="ghost" disabled={busy} aria-label={`Xóa ảnh ${index + 1}`} onClick={() => removePhoto(index)}>
                  <Trash2 size={16} aria-hidden="true" />
                  Xóa
                </Button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="pwc-combo-preview__note">Dịch vụ chưa có ảnh trong cơ sở dữ liệu.</p>
      )}
      <form className="workspace-form" onSubmit={uploadPhoto}>
        <h3>Thêm ảnh mới ({photos.length}/6)</h3>
        <Select label="Vai trò ảnh" value={role} onChange={e => setRole(e.target.value)} disabled={busy}>
          {Object.entries(PHOTO_ROLE_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </Select>
        <Input label="Mô tả ảnh (alt)" maxLength={200} value={alt} onChange={e => setAlt(e.target.value)} disabled={busy} placeholder="Ví dụ: Nhân viên PawWorldCare chăm sóc thú cưng" />
        <Input label="Vị trí căn khung" maxLength={32} value={position} onChange={e => setPosition(e.target.value)} disabled={busy} placeholder="50% 35%" />
        <label className="pwc-field">
          <span>Chọn tệp ảnh (JPEG, PNG, WebP)</span>
          <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy || photos.length >= 6} onChange={e => setFile(e.target.files?.[0] ?? null)} />
        </label>
        {error && <Notice state="error" title="Chưa lưu ảnh">{error}</Notice>}
        {notice && <Notice state="success" title="Thành công">{notice}</Notice>}
        <Button type="submit" loading={busy} disabled={busy || photos.length >= 6}>Tải ảnh lên</Button>
      </form>
    </div>
  );
}

function PolicyEditor({ service, request, onSaved }) {
  const [title, setTitle] = useState(service.policy?.title ?? ''), [body, setBody] = useState(service.policy?.body ?? '');
  const [effectiveAt, setEffectiveAt] = useState(localTime), [reason, setReason] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const clearFieldError = key => setFieldErrors(previous => (previous[key] ? { ...previous, [key]: undefined } : previous));
  return <form className="workspace-form" onSubmit={async event => {
    event.preventDefault(); if (busy) return; setBusy(true); setError('');
    try {
      const result = await request('/services/admin/' + service.id + '/policies', { method: 'POST', body: { expectedVersion: service.latestPolicyVersion ?? 0,
        state: 'PUBLISHED', title, body, effectiveAt: new Date(effectiveAt).toISOString(), reason } });
      if (result.pending) setError('Đang chờ xác nhận.'); else onSaved();
    } catch (failure) { setError(feedbackText(failure)); } finally { setBusy(false); }
  }}>
    <Input label="Tiêu đề chính sách" required minLength={2} maxLength={120} value={title} onChange={e => setTitle(e.target.value)} />
    <label>Nội dung chính sách<textarea required minLength={3} maxLength={10000} rows={6} value={body} onChange={e => setBody(e.target.value)} /></label>
    <Input label="Thời điểm hiệu lực" type="datetime-local" required value={effectiveAt} onChange={e => setEffectiveAt(e.target.value)} />
    <Input label="Lý do thay đổi" required minLength={3} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} />
    {error && <Notice state="error" title="Chưa lưu thay đổi">{error}</Notice>}
    <Button type="submit" loading={busy}>Xuất bản chính sách</Button>
  </form>;
}

export function ServiceWorkspacePage({ apiRequest }) {
  const session = useSession();
  const isAdmin = session.user?.roles?.includes('ADMIN');
  const request = useMemo(() => apiRequest ?? createApiClient({ getCsrfToken: session.getCsrfToken, onUnauthorized: session.invalidate }), [apiRequest, session.getCsrfToken, session.invalidate]);
  const load = useCallback(options => request('/services/admin', options), [request]);
  const resource = useApiResource(load);
  const [search, setSearch] = useState(''), [state, setState] = useState(''), [species, setSpecies] = useState('');
  const [page, setPage] = useState(1), [groupPages, setGroupPages] = useState({}), [size, setSize] = useState(10), [sort, setSort] = useState('name');
  const [dialog, setDialog] = useState(null), [success, setSuccess] = useState(false);
  const [locationsBusy, setLocationsBusy] = useState(false);
  const [workflowDirty, setWorkflowDirty] = useState(false);
  const [workflowCloseSignal, setWorkflowCloseSignal] = useState(0);
  const [analyticsRevision, setAnalyticsRevision] = useState(0);
  const services = Array.isArray(resource.data) ? resource.data : [];
  const filtered = services.filter(row => (!state || row.state === state) && (!species || row.species.includes(species))
    && `${row.name} ${row.code}`.toLocaleLowerCase('vi-VN').includes(search.trim().toLocaleLowerCase('vi-VN')))
    .sort((a, b) => sort === 'price' ? (a.price?.amountVnd ?? Infinity) - (b.price?.amountVnd ?? Infinity) : a.name.localeCompare(b.name, 'vi'));
  const groups = LOCATION_GROUPS
    .map(group => ({ ...group, items: filtered.filter(group.test) }))
    .filter(group => group.items.length > 0);
  const resetPages = () => { setPage(1); setGroupPages({}); };
  const pages = Math.max(1, Math.ceil(filtered.length / size)), current = Math.min(page, pages);
  const open = (mode, service = null) => {
    setWorkflowDirty(false);
    setWorkflowCloseSignal(0);
    setDialog({ mode, service });
    setSuccess(false);
  };
  const close = () => {
    setWorkflowDirty(false);
    setWorkflowCloseSignal(0);
    setDialog(null);
  };
  const requestCloseWorkflow = () => {
    if (workflowDirty) {
      setWorkflowCloseSignal(value => value + 1);
      return;
    }
    close();
  };
  const saved = () => { close(); setSuccess(true); setAnalyticsRevision(value => value + 1); resource.retry(); };
  const titles = {
    photos: 'Hình ảnh dịch vụ',
    locations: 'Nơi thực hiện dịch vụ', surcharges: 'Phụ phí bảng giá', workflow: 'Quy trình thực hiện',
    create: 'Tạo dịch vụ', edit: 'Chỉnh sửa dịch vụ', archive: 'Lưu trữ dịch vụ',
    detail: 'Chi tiết dịch vụ', price: 'Giá dịch vụ', combo: 'Ưu đãi nhiều buổi', policy: 'Chính sách dịch vụ'
  };
  const renderRows = rows => rows.map(row => <tr key={row.id}>
    <td><strong>{row.name}</strong><small>{row.code}</small></td>
    <td>{row.species.map(value => value === 'DOG' ? 'Chó' : 'Mèo').join(', ')}</td>
    <td><strong>{money(row.price?.amountVnd)}</strong><small>{row.price?.unitLabel}</small></td>
    <td><span className={'workspace-status workspace-status--' + row.state}>{states[row.state]}</span></td>
    <td><RowActionMenu label={'Thao tác ' + row.name}
      actions={[
        ['detail', Eye, 'Xem chi tiết'],
        ['edit', Pencil, 'Chỉnh sửa'],
        ...(isAdmin ? [['photos', ImageIcon, 'Hình ảnh'], ['locations', MapPin, 'Nơi thực hiện']] : []),
        ['price', CircleDollarSign, 'Cập nhật giá'],
        ...(isAdmin ? [['surcharges', SlidersHorizontal, 'Phụ phí bảng giá']] : []),
        ['combo', Percent, 'Ưu đãi nhiều buổi'],
        ['policy', FileText, 'Chính sách'],
        ['workflow', FileText, 'Quy trình thực hiện'],
        ['archive', Archive, 'Lưu trữ']
      ].map(([mode, icon, label]) =>
        ({ label, icon, disabled: mode === 'archive' && row.state === 'ARCHIVED', onClick: () => open(mode, row) }))} /></td>
  </tr>);
  return <div className="workspace-page">
    <header className="workspace-page-heading"><div><h1>Dịch vụ và giá</h1><p>Danh mục chăm sóc, giá áp dụng và ưu đãi nhiều buổi.</p></div>
      <div className="workspace-heading-actions"><Button variant="secondary" onClick={resource.retry}><RefreshCw size={17} />Tải lại</Button><Button onClick={() => open('create')}><Plus size={18} />Tạo dịch vụ</Button></div></header>
    <WorkspaceAnalytics key={analyticsRevision} kind="services" />
    {success && <Notice state="success" title="Đã lưu thay đổi">Thay đổi của bạn đã được lưu.</Notice>}
    <section aria-label="Danh mục dịch vụ"><div className="workspace-table-toolbar">
      <Input type="search" label="Tìm dịch vụ" placeholder="Tên hoặc mã dịch vụ" value={search} onChange={e => { setSearch(e.target.value); resetPages(); }} />
      <Select label="Trạng thái" value={state} onChange={e => { setState(e.target.value); resetPages(); }}><option value="">Tất cả trạng thái</option>{Object.entries(states).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select>
      <Select label="Loài áp dụng" value={species} onChange={e => { setSpecies(e.target.value); resetPages(); }}><option value="">Tất cả loài</option><option value="DOG">Chó</option><option value="CAT">Mèo</option></Select>
      <Select label="Sắp xếp" value={sort} onChange={e => { setSort(e.target.value); resetPages(); }}><option value="name">Tên A–Z</option><option value="price">Giá tăng dần</option></Select>
    </div>
      {['loading', 'error', 'forbidden', 'pending'].includes(resource.status) && <Notice state={resource.status} title={resource.status === 'loading' ? 'Đang tải dịch vụ' : 'Chưa tải được danh mục'} action={resource.status === 'error' ? <Button onClick={resource.retry}>Thử lại</Button> : undefined} />}
      {['success', 'empty'].includes(resource.status) && <>
        {groups.length <= 1 ? <>
          <section aria-label={groups[0]?.title ?? 'Danh sách dịch vụ'} className="service-location-group">
            {groups[0] && <div className="service-location-group__heading"><h2>{groups[0].title}</h2><span>{groups[0].items.length} dịch vụ</span></div>}
            <div className="workspace-table-wrap"><table className="workspace-table workspace-table--services"><thead><tr><th>Dịch vụ</th><th>Loài áp dụng</th><th>Giá hiệu lực</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
              <tbody>{renderRows((groups[0]?.items ?? []).slice((current - 1) * size, current * size))}
                {!filtered.length && <tr><td colSpan={5} className="workspace-empty">Không có dịch vụ phù hợp</td></tr>}
              </tbody></table></div>
          </section>
          <label className="workspace-page-size">Số dòng <select aria-label="Số dòng" value={size} onChange={e => { setSize(Number(e.target.value)); resetPages(); }}>{[10,20,50].map(value => <option key={value}>{value}</option>)}</select></label>
          <Pagination page={current} limit={size} total={filtered.length} itemLabel="dịch vụ" onPageChange={setPage} />
        </> : <div className="service-location-groups">
          {groups.map(group => {
            const groupTotalPages = Math.max(1, Math.ceil(group.items.length / size));
            const groupCurrent = Math.min(groupPages[group.key] ?? 1, groupTotalPages);
            return <section key={group.key} aria-label={group.title} className="service-location-group">
              <div className="service-location-group__heading"><h2>{group.title}</h2><span>{group.items.length} dịch vụ</span></div>
              <div className="workspace-table-wrap"><table className="workspace-table workspace-table--services"><thead><tr><th>Dịch vụ</th><th>Loài áp dụng</th><th>Giá hiệu lực</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
                <tbody>{renderRows(group.items.slice((groupCurrent - 1) * size, groupCurrent * size))}</tbody></table></div>
              {group.items.length > size && <Pagination page={groupCurrent} limit={size} total={group.items.length} itemLabel="dịch vụ"
                onPageChange={nextPage => setGroupPages(previous => ({ ...previous, [group.key]: nextPage }))} />}
            </section>;
          })}
          <label className="workspace-page-size">Số dòng mỗi nhóm <select aria-label="Số dòng" value={size} onChange={e => { setSize(Number(e.target.value)); resetPages(); }}>{[10,20,50].map(value => <option key={value}>{value}</option>)}</select></label>
        </div>}
      </>}
    </section>
    <Dialog open={Boolean(dialog && dialog.mode !== 'workflow')} onClose={close} dismissible={!locationsBusy} title={titles[dialog?.mode] ?? 'Dịch vụ'} className="workspace-dialog" intent={dialog?.mode === 'archive' ? 'destructive' : 'default'}>
      {dialog && dialog.mode !== 'workflow' && <div key={dialog.mode + (dialog.service?.id ?? 'new')}>
        {['create', 'edit', 'archive'].includes(dialog.mode) && <ServiceEditor service={dialog.service} mode={dialog.mode} request={request} onSaved={saved} onClose={close} />}
        {['price', 'combo'].includes(dialog.mode) && <VersionEditor service={dialog.service} mode={dialog.mode} request={request} onSaved={saved} />}
        {dialog.mode === 'locations' && <ServiceLocationsEditor service={dialog.service} request={request} onSaved={saved} onBusyChange={setLocationsBusy} />}
        {dialog.mode === 'photos' && <ServicePhotosEditor service={dialog.service} request={request} onChanged={resource.retry} />}
        {dialog.mode === 'surcharges' && <ServiceSurchargeEditor service={dialog.service} request={request} onSaved={saved} />}
        {dialog.mode === 'policy' && <PolicyEditor service={dialog.service} request={request} onSaved={saved} />}
        {dialog.mode === 'detail' && <div className="workspace-form"><h3>{dialog.service.name}</h3><p>{dialog.service.description}</p><h4>Nơi thực hiện</h4><p>{SERVICE_LOCATIONS.filter(item => dialog.service.locations?.includes(item.value)).map(item => item.label).join(', ') || 'Chưa cấu hình'}</p>
          {Number.isSafeInteger(dialog.service.durationMinutes) && <><h4>Thời lượng mỗi buổi</h4><p>{dialog.service.durationMinutes} phút</p></>}
          <h4>Phạm vi chăm sóc</h4><p>{dialog.service.scope}</p>
          <h4>Việc trong mỗi buổi</h4>
          {dialog.service.tasks?.length ? <ul>{dialog.service.tasks.map((task, index) => <li key={index}>{task.label}{task.required && <strong> · Bắt buộc</strong>}</li>)}</ul>
            : <p>Chưa có việc trong mỗi buổi.</p>}
          <h4>{dialog.service.policy?.title ?? 'Chưa xuất bản chính sách'}</h4><p>{dialog.service.policy?.body}</p><p>Giá hiệu lực: {money(dialog.service.price?.amountVnd)}</p>
          <Button variant="secondary" onClick={() => open('workflow', dialog.service)}>Xem quy trình chăm sóc</Button></div>}
      </div>}
    </Dialog>
    <Dialog open={dialog?.mode === 'workflow'} onClose={requestCloseWorkflow} title={titles.workflow} hideHeader className="workflow-editor-dialog">
      {dialog?.mode === 'workflow' && <ServiceWorkflowBuilder key={dialog.service?.id} service={dialog.service} request={request}
        closeSignal={workflowCloseSignal} onDirtyChange={setWorkflowDirty} onClose={close} />}
    </Dialog>
  </div>;
}
