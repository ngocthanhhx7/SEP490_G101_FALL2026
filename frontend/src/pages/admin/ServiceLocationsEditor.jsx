import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input, Notice } from '../../components/ui/index.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import { createServiceLocationApi } from '../../services/service-location-api.js';
import './service-locations-editor.css';
import { SERVICE_LOCATIONS } from '../../constants/service-locations.js';

function LocationsForm({ service, api, onSaved, onReload, onBusyChange }) {
  const [locations, setLocations] = useState(service.locations);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const inFlight = useRef(false);
  const future = new Date(service.effectiveAt).getTime() > Date.now();
  const blocked = busy || Boolean(feedback?.reload) || future;
  useEffect(() => () => onBusyChange(false), [onBusyChange]);
  async function save(event) {
    event.preventDefault();
    if (inFlight.current || blocked || !locations.length || reason.trim().length < 3) return;
    inFlight.current = true; setBusy(true); onBusyChange(true); setFeedback(null);
    try {
      const result = await api.update(service.id, { locations, expectedVersion: service.version, reason: reason.trim() });
      if (result.pending) setFeedback({ reload: true, text: 'Máy chủ chưa xác nhận kết quả lưu. Tải lại nơi thực hiện để kiểm tra trước khi gửi tiếp.' });
      else onSaved();
    } catch (error) {
      if (error.status === 422) setFeedback({ text: 'Chọn ít nhất một nơi thực hiện và nhập lý do từ 3 đến 500 ký tự.' });
      else if (error.code === 'SERVICE_CHANGE_SCHEDULED') setFeedback({ reload: true, text: 'Dịch vụ có thay đổi chưa đến thời điểm hiệu lực. Tải lại và chỉ lưu nơi thực hiện sau thời điểm đó.' });
      else if (error.status === 409) setFeedback({ reload: true, text: 'Dịch vụ đã được cập nhật ở nơi khác. Tải lại nơi thực hiện trước khi chỉnh sửa tiếp.' });
      else if (error.status === 403 || error.status === 401) setFeedback({ reload: true, text: 'Phiên làm việc hoặc quyền quản trị không còn hợp lệ. Đăng nhập lại bằng tài khoản quản trị viên.' });
      else if (error.status === 404) setFeedback({ reload: true, text: 'Dịch vụ không còn khả dụng. Tải lại danh mục để kiểm tra.' });
      else setFeedback({ reload: true, text: 'Chưa xác nhận được kết quả lưu. Không gửi lại ngay; tải lại nơi thực hiện để kiểm tra.' });
    } finally { inFlight.current = false; setBusy(false); onBusyChange(false); }
  }
  return <form className="workspace-form" onSubmit={save}>
    <p>Chọn nơi khách có thể đặt <strong>{service.name}</strong>. Có thể chọn nhiều nơi.</p>
    <p>Thay đổi có hiệu lực ngay cho lượt đặt mới. Lịch đã tạo giữ nơi thực hiện đã xác nhận. Nhân sự và khung giờ khả dụng được quản lý riêng.</p>
    {future && <Notice state="pending" title="Có thay đổi đang chờ hiệu lực">Chưa thể lưu nơi thực hiện trước thời điểm hiệu lực của phiên bản dịch vụ. Tải lại sau thời điểm đó để tiếp tục.</Notice>}
    <fieldset disabled={blocked} className="service-location-options"><legend>Nơi thực hiện</legend>
      {SERVICE_LOCATIONS.map(item => <label key={item.value}><input type="checkbox" checked={locations.includes(item.value)}
        onChange={event => setLocations(previous => event.target.checked ? [...previous, item.value] : previous.filter(value => value !== item.value))} />{item.label}</label>)}
    </fieldset>
    {!locations.length && <p role="status">Chọn ít nhất một nơi thực hiện.</p>}
    <Input label="Lý do thay đổi nơi thực hiện" required minLength={3} maxLength={500} disabled={blocked} value={reason} onChange={event => setReason(event.target.value)} />
    {feedback && <Notice state="error" title="Chưa hoàn tất">{feedback.text}</Notice>}
    <div className="workspace-heading-actions">
      <Button type="submit" loading={busy} disabled={blocked || !locations.length || reason.trim().length < 3}>Lưu nơi thực hiện</Button>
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
