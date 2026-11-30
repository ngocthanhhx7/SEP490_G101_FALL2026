import { useCallback, useEffect, useRef, useState } from 'react';
import { useApiResource } from '../../hooks/useApiResource.js';
import { Button, Input } from '../../components/ui/index.js';
import { VietmapView } from '../../components/common/VietmapView.jsx';
import { AddressSearch } from '../../components/common/AddressSearch.jsx';

const localTime = value => new Date(value).toLocaleTimeString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' });

export function SitterDayOriginForm({ api }) {
  const load = useCallback(({ signal }) => api.getOrigins({ signal }), [api]), resource = useApiResource(load);
  const [date, setDate] = useState(''), [from, setFrom] = useState('08:00'), [until, setUntil] = useState('18:00');
  const [coordinates, setCoordinates] = useState(null), [addressNames, setAddressNames] = useState({}), [resolving, setResolving] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const operation = useRef(null), pendingNames = useRef(new Set()), frozen = busy || Boolean(operation.current);
  const lookupAddress = useCallback(async item => {
    const key = item.coordinates?.join(',');
    if (!key || !api.reverseAddress || pendingNames.current.has(key)) return;
    pendingNames.current.add(key);
    try {
      const result = await api.reverseAddress(item.coordinates);
      setAddressNames(previous => ({ ...previous, [key]: result.data?.label || null }));
    } catch { setAddressNames(previous => ({ ...previous, [key]: null })); }
    finally { pendingNames.current.delete(key); }
  }, [api]);
  useEffect(() => {
    resource.data?.items.slice(0, 9).forEach(item => {
      if (!(item.coordinates?.join(',') in addressNames)) void lookupAddress(item);
    });
  }, [resource.data, addressNames, lookupAddress]);
  function selectSavedOrigin(item) {
    setDate(item.localDate); setCoordinates(item.coordinates);
    setFrom(localTime(item.availableFrom)); setUntil(localTime(item.availableUntil));
    if (!addressNames[item.coordinates?.join(',')]) void lookupAddress(item);
  }
  async function save(event) {
    event.preventDefault();
    if (resolving || !coordinates) return;
    setBusy(true); setMessage('');
    operation.current ??= { key: globalThis.crypto.randomUUID(), body: { expectedVersion: resource.data.version, localDate: date, coordinates,
      availableFrom: `${date}T${from}:00+07:00`, availableUntil: `${date}T${until}:00+07:00` } };
    try { const result = await api.saveOrigin(operation.current.body, operation.current.key);
      if (result.pending || result.data?.version !== operation.current.body.expectedVersion + 1) throw new Error('Unknown outcome');
      operation.current = null; setMessage('Đã lưu điểm xuất phát. Hệ thống dùng để kiểm tra thời gian đi và về trước khi mời ca.'); resource.retry();
    } catch (error) { setMessage(error.code === 'VERSION_CONFLICT' ? 'Hồ sơ đã đổi. Tải lại trước khi lưu.' : 'Chưa xác nhận được kết quả. Kiểm tra ngày, giờ, hợp đồng rồi thử lại.');
      if (error.status && error.status < 500) operation.current = null;
    } finally { setBusy(false); }
  }
  return <section className="sitter-availability__panel sitter-origin"><h2 id="sitter-origin-heading" tabIndex={-1}>Điểm xuất phát theo ngày</h2><p>Khai báo nơi bắt đầu và kết thúc ngày làm việc để hệ thống kiểm tra đường đi khi đề xuất ca. Không thay thế lịch rảnh đã đăng ký.</p>
    {resource.status === 'loading' && <p>Đang tải…</p>}{resource.status === 'error' && <Button variant="secondary" onClick={resource.retry}>Tải lại điểm xuất phát</Button>}
    {resource.data && !resource.data.capabilityReady && <p>Nhờ Staff xác minh năng lực nhận việc trước khi khai báo điểm xuất phát.</p>}
    {resource.data?.capabilityReady && <><ul>{resource.data.items.map((item, index) => <li key={item.localDate}>{item.localDate} · {localTime(item.availableFrom)} – {localTime(item.availableUntil)} · Điểm xuất phát: {addressNames[item.coordinates?.join(',')] || (index >= 9 && addressNames[item.coordinates?.join(',')] === undefined ? 'Xem trên bản đồ để tải tên địa điểm' : addressNames[item.coordinates?.join(',')] === undefined && api.reverseAddress ? 'Đang tìm tên địa điểm…' : 'Chưa xác định được tên địa điểm')}{' '}
      <Button type="button" variant="secondary" disabled={frozen} onClick={() => selectSavedOrigin(item)}>Xem trên bản đồ</Button>
      </li>)}</ul>
    <form onSubmit={save}><fieldset className="sitter-origin__fields" disabled={frozen}><legend>Khai báo hoặc thay thế một ngày</legend>
      <Input label="Ngày làm việc" type="date" required value={date} onChange={e => {
        const selectedDate = e.target.value; setDate(selectedDate);
        const saved = resource.data.items.find(item => item.localDate === selectedDate);
        if (saved) selectSavedOrigin(saved);
        else { setCoordinates(date ? null : coordinates); setFrom('08:00'); setUntil('18:00'); }
      }} />
      <Input label="Có thể xuất phát từ" type="time" required value={from} onChange={e => setFrom(e.target.value)} />
      <Input label="Cần về điểm xuất phát trước" type="time" required value={until} onChange={e => setUntil(e.target.value)} />
      <div className="sitter-origin__map"><AddressSearch search={api.searchAddress} resolve={api.resolveAddress} disabled={frozen}
        onSelectionPending={state => setResolving(state === 'pending')} onSelect={item => setCoordinates(item.coordinates)} />
      <VietmapView coordinates={coordinates} onSelect={setCoordinates} disabled={frozen} label="Chọn điểm xuất phát trên bản đồ" />
      <p>{coordinates ? 'Đã chọn điểm trên bản đồ.' : 'Bấm bản đồ để chọn đúng điểm xuất phát của bạn.'}</p></div>
    </fieldset><div className="sitter-workspace__controls"><Button type="submit" disabled={busy || resolving || !coordinates}>{operation.current ? 'Kiểm tra lại thao tác' : 'Lưu điểm xuất phát'}</Button>
    <Button variant="secondary" disabled={busy} onClick={() => { operation.current = null; resource.retry(); }}>Tải lại dữ liệu</Button></div></form></>}
    {message && <p role="status">{message}</p>}
  </section>;
}
