import { useCallback, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { MSG195 } from '../../constants/storefront-directory-messages.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import './storefront-directory-settings.css';

const fields = [
  ['phone', 'Điện thoại hỗ trợ', 'tel', 18], ['email', 'Email công khai', 'email', 120],
  ['zalo', 'Zalo', 'url', 300], ['facebook', 'Facebook', 'url', 300],
  ['tiktok', 'TikTok', 'url', 300], ['instagram', 'Instagram', 'url', 300]
];
const branchFields = [
  ['name', 'Tên cửa hàng', 'text', 100], ['address', 'Địa chỉ', 'text', 240],
  ['hours', 'Giờ hoạt động', 'text', 120], ['mapUrl', 'Liên kết Google Maps', 'url', 300]
];

export function StorefrontDirectorySettings({ request }) {
  const load = useCallback(options => request('/support/admin/directory', options), [request]);
  const resource = useApiResource(load);

  return <section id="panel-storefront" role="tabpanel" aria-labelledby="tab-storefront"
    className="admin-settings-card pwc-directory-settings">
    <h2>Liên hệ và cửa hàng</h2>
    <p>Thông tin đã lưu xuất hiện trên trang Liên hệ và trong trợ lý PawWorld.</p>
    {resource.status === 'loading' && <p role="status">Đang tải cấu hình…</p>}
    {resource.status === 'success' && resource.data && <DirectoryForm initial={resource.data} request={request} reload={resource.retry} />}
    {['error', 'forbidden', 'pending'].includes(resource.status) && <div role="alert">
      <p>Chưa tải được cấu hình liên hệ.</p><Button onClick={resource.retry}>Thử lại</Button>
    </div>}
  </section>;
}

function DirectoryForm({ initial, request, reload }) {
  const [data, setData] = useState(initial);
  const [keys, setKeys] = useState(() => initial.branches.map((_, index) => index));
  const [nextKey, setNextKey] = useState(() => initial.branches.length);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState(null);

  async function save(event) {
    event.preventDefault();
    if (pending) return;
    const fieldErrors = {};
    data.branches.forEach((branch, index) => {
      if (!String(branch.name ?? '').trim()) fieldErrors['branches.' + index + '.name'] = MSG195;
      if (!String(branch.address ?? '').trim()) fieldErrors['branches.' + index + '.address'] = MSG195;
    });
    if (Object.keys(fieldErrors).length > 0) {
      setStatus({ error: true, conflict: false, fields: fieldErrors, message: MSG195 });
      return;
    }
    setPending(true);
    setStatus(null);
    try {
      const { data: saved } = await request('/support/admin/directory', {
        method: 'PUT', body: { expectedVersion: data.version, contacts: data.contacts, branches: data.branches }
      });
      setData(saved);
      setStatus({ message: 'Đã lưu và công bố thông tin.' });
    } catch (error) {
      const conflict = error.status === 409;
      setStatus({ error: true, conflict, fields: error.fieldErrors,
        message: conflict ? 'Có phiên bản mới. Tải lại để xem bản đã công bố. Thao tác này sẽ bỏ bản nháp.'
          : Object.values(error.fieldErrors ?? {})[0] || 'Chưa lưu được thông tin. Vui lòng thử lại.' });
    } finally {
      setPending(false);
    }
  }

  function changeContact(key, value) {
    setData(previous => ({ ...previous, contacts: { ...previous.contacts, [key]: value } }));
  }

  function changeBranch(index, key, value) {
    setData(previous => ({ ...previous, branches: previous.branches.map((branch, position) =>
      position === index ? { ...branch, [key]: value } : branch) }));
  }

  function addBranch() {
    setKeys(previous => [...previous, nextKey]);
    setNextKey(nextKey + 1);
    setData(previous => ({ ...previous, branches: [...previous.branches, { name: '', address: '', hours: '', mapUrl: '' }] }));
  }

  function removeBranch(index) {
    setKeys(previous => previous.filter((_, position) => position !== index));
    setData(previous => ({ ...previous, branches: previous.branches.filter((_, position) => position !== index) }));
  }

  function renderField([key, label, type, limit], name, value, onChange, required = false) {
    const message = status?.fields?.[name];
    return <label key={key}>{label}{required && ' *'}
      <input className="pwc-control" type={type} maxLength={limit} aria-required={required || undefined} value={value ?? ''}
        aria-invalid={message ? true : undefined} onChange={event => onChange(key, event.target.value)} />
      {message && <small>{message}</small>}
    </label>;
  }

  return <form noValidate onSubmit={save}>
    <fieldset disabled={pending}>
      <legend>Kênh liên hệ công khai</legend>
      <div className="pwc-directory-fields">
        {fields.map(field => renderField(field, 'contacts.' + field[0], data.contacts[field[0]], changeContact))}
      </div>
    </fieldset>
    <fieldset disabled={pending}>
      <legend>Địa điểm</legend>
      {data.branches.length === 0 && <p>Chưa có cửa hàng hoặc chi nhánh.</p>}
      {data.branches.map((branch, index) => <fieldset key={keys[index]} className="pwc-directory-branch">
        <legend>{branch.name || 'Điểm cửa hàng mới'}</legend>
        <div className="pwc-directory-fields">
          {branchFields.map(field => renderField(field, 'branches.' + index + '.' + field[0], branch[field[0]],
            (key, value) => changeBranch(index, key, value), ['name', 'address'].includes(field[0])))}
        </div>
        <Button variant="secondary" onClick={() => removeBranch(index)}
          aria-label={'Xóa địa điểm ' + (branch.name || (index + 1))}>Xóa địa điểm</Button>
      </fieldset>)}
      <Button variant="secondary" disabled={data.branches.length >= 12} onClick={addBranch}>Thêm địa điểm</Button>
    </fieldset>
    <div className="pwc-directory-actions">
      <Button type="submit" disabled={pending}>{pending ? 'Đang lưu…' : 'Lưu và công bố'}</Button>
      {status?.conflict && <Button variant="secondary" onClick={reload}>Tải bản đã công bố</Button>}
      {status && <p role={status.error ? 'alert' : 'status'}>{status.message}</p>}
    </div>
  </form>;
}
