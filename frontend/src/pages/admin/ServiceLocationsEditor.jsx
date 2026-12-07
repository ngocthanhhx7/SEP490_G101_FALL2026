import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input, Notice } from '../../components/ui/index.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import { createServiceLocationApi } from '../../services/service-location-api.js';
import './service-locations-editor.css';
import { SERVICE_LOCATIONS } from '../../constants/service-locations.js';

const REQUIRED_MESSAGE = 'Trường này là bắt buộc.';
const requiresDuration = list => Array.isArray(list) && list.some(value => value === 'HOME' || value === 'OUTDOOR');

function LocationsForm({ service, api, onSaved, onReload, onBusyChange }) {
  const [locations, setLocations] = useState(service.locations);
  const [durationMinutes, setDurationMinutes] = useState(() => Number.isSafeInteger(service.durationMinutes) ? String(service.durationMinutes) : '');
  const [reason, setReason] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const inFlight = useRef(false);
  const future = new Date(service.effectiveAt).getTime() > Date.now();
  const blocked = busy || Boolean(feedback?.reload) || future;
  const previouslyRequiredDuration = requiresDuration(service.locations);
  const needsDuration = !previouslyRequiredDuration && requiresDuration(locations);
  useEffect(() => () => onBusyChange(false), [onBusyChange]);
  async function save(event) {
    event.preventDefault();
    if (inFlight.current || blocked) return;
    const nextErrors = {};
    const trimmedReason = reason.trim();
    if (!locations.length) nextErrors.locations = REQUIRED_MESSAGE;
    let confirmedDuration;
    if (needsDuration) {
      const rawDuration = String(durationMinutes ?? '').trim();
      if (!rawDuration || !/^[1-9]\d*$/.test(rawDuration)) {
        nextErrors.durationMinutes = REQUIRED_MESSAGE;
      } else if (Number(rawDuration) > 1440) {
        nextErrors.durationMinutes = 'Nhập thời lượng nguyên từ 1 đến 1440 phút.';
      } else {
        confirmedDuration = Number(rawDuration);
      }
    }
    if (!trimmedReason) nextErrors.reason = REQUIRED_MESSAGE;
    else if (trimmedReason.length < 3 || trimmedReason.length > 500) nextErrors.reason = 'Nhập lý do từ 3 đến 500 ký tự.';
    if (Object.keys(nextErrors).length) {
      setFieldErrors(nextErrors);
      return;
    }
    setFieldErrors({});
    inFlight.current = true; setBusy(true); onBusyChange(true); setFeedback(null);
    try {
      const result = await api.update(service.id, {
        locations,
        expectedVersion: service.version,
        reason: trimmedReason,
        ...(confirmedDuration !== undefined ? { durationMinutes: confirmedDuration } : {})
      });
      if (result.pending) setFeedback({ reload: true, text: 'Máy chủ chưa xác nhận kết quả lưu. Tải lại nơi thực hiện để kiểm tra trước khi gửi tiếp.' });
      else onSaved();
    } catch (error) {
      if (error.status === 422) setFeedback({
        text: needsDuration
          ? 'Chọn ít nhất một nơi thực hiện, nhập thời lượng nguyên từ 1 đến 1440 phút và lý do từ 3 đến 500 ký tự.'
          : 'Chọn ít nhất một nơi thực hiện và nhập lý do từ 3 đến 500 ký tự.'
      });
      else if (error.code === 'SERVICE_CHANGE_SCHEDULED') setFeedback({ reload: true, text: 'Dịch vụ có thay đổi chưa đến thời điểm hiệu lực. Tải lại và chỉ lưu nơi thực hiện sau thời điểm đó.' });
      else if (error.status === 409) setFeedback({ reload: true, text: 'Dịch vụ đã được cập nhật ở nơi khác. Tải lại nơi thực hiện trước khi chỉnh sửa tiếp.' });
      else if (error.status === 403 || error.status === 401) setFeedback({ reload: true, text: 'Phiên làm việc hoặc quyền quản trị không còn hợp lệ. Đăng nhập lại bằng tài khoản quản trị viên.' });
      else if (error.status === 404) setFeedback({ reload: true, text: 'Dịch vụ không còn khả dụng. Tải lại danh mục để kiểm tra.' });
      else setFeedback({ reload: true, text: 'Chưa xác nhận được kết quả lưu. Không gửi lại ngay; tải lại nơi thực hiện để kiểm tra.' });
    } finally { inFlight.current = false; setBusy(false); onBusyChange(false); }
  }
  return <form className="workspace-form" noValidate onSubmit={save}>
    <p>Chọn nơi khách có thể đặt <strong>{service.name}</strong>. Có thể chọn nhiều nơi.</p>
    <p>Thay đổi có hiệu lực ngay cho lượt đặt mới. Lịch đã tạo giữ nơi thực hiện đã xác nhận. Nhân sự và khung giờ khả dụng được quản lý riêng.</p>
    {future && <Notice state="pending" title="Có thay đổi đang chờ hiệu lực">Chưa thể lưu nơi thực hiện trước thời điểm hiệu lực của phiên bản dịch vụ. Tải lại sau thời điểm đó để tiếp tục.</Notice>}
    <div className="pwc-field">
      <fieldset disabled={blocked} className="service-location-options" aria-invalid={fieldErrors.locations ? true : undefined}><legend>Nơi thực hiện <span aria-hidden="true">*</span></legend>
        {SERVICE_LOCATIONS.map(item => <label key={item.value}><input type="checkbox" checked={locations.includes(item.value)}
          onChange={event => {
            const next = event.target.checked ? [...locations, item.value] : locations.filter(value => value !== item.value);
            setLocations(next);
            setFieldErrors(previous => ({
              ...previous,
              locations: undefined,
              ...(!(!previouslyRequiredDuration && requiresDuration(next)) ? { durationMinutes: undefined } : {})
            }));
          }} />{item.label}</label>)}
      </fieldset>
      {fieldErrors.locations && <p className="pwc-field-error" role="alert">{fieldErrors.locations}</p>}
    </div>
    {needsDuration && <Input label="Thời lượng mỗi buổi (phút)" required inputMode="numeric" placeholder="Ví dụ: 60" disabled={blocked}
      value={durationMinutes} error={fieldErrors.durationMinutes}
      onChange={event => {
        setDurationMinutes(event.target.value);
        if (fieldErrors.durationMinutes) setFieldErrors(previous => ({ ...previous, durationMinutes: undefined }));
      }} />}
    <Input label="Lý do thay đổi nơi thực hiện" required minLength={3} maxLength={500} disabled={blocked} value={reason}
      error={fieldErrors.reason}
      onChange={event => {
        setReason(event.target.value);
        if (fieldErrors.reason) setFieldErrors(previous => ({ ...previous, reason: undefined }));
      }} />
    {feedback && <Notice state="error" title="Chưa hoàn tất">{feedback.text}</Notice>}
    <div className="workspace-heading-actions">
      <Button type="submit" loading={busy} disabled={blocked}>Lưu nơi thực hiện</Button>
      <Button variant="secondary" disabled={busy} onClick={onReload}>Tải lại nơi thực hiện</Button>
    </div>
    <p className="workspace-muted">Tải lại sẽ lấy cấu hình mới nhất và bỏ các lựa chọn, lý do chưa lưu trong hộp này.</p>
  </form>;
}
export function ServiceLocationsEditor({ service, request, onSaved, onBusyChange }) {
  const api = useMemo(() => createServiceLocationApi(request), [request]);
  const load = useCallback(options => api.read(service.id, options), [api, service.id]);
  const resource = useApiResource(load);
  if (resource.status !== 'success') return <Notice state={resource.status === 'loading' ? 'loading' : 'error'}
    title={resource.status === 'loading' ? 'Đang tải nơi thực hiện' : resource.status === 'forbidden' ? 'Bạn không có quyền quản lý nơi thực hiện' : 'Chưa tải được nơi thực hiện'}
    action={resource.status !== 'loading' ? <Button onClick={resource.retry}>Thử lại</Button> : undefined} />;
  return <LocationsForm service={resource.data} api={api} onSaved={onSaved} onBusyChange={onBusyChange} onReload={resource.retry} />;
}
