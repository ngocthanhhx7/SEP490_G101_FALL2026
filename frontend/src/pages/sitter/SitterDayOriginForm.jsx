import { useCallback, useEffect, useRef, useState } from 'react';
import { useApiResource } from '../../hooks/useApiResource.js';
import { Button, Input } from '../../components/ui/index.js';
import { VietmapView } from '../../components/common/VietmapView.jsx';
import { AddressSearch } from '../../components/common/AddressSearch.jsx';
import { LocateFixed } from 'lucide-react';
import { locateDevice } from '../../utils/device-location.js';

const previewCount = 2;
const errors = {
  VERSION_CONFLICT: 'Hồ sơ đã đổi. Tải lại trước khi lưu.',
  CONTRACT_REQUIRED: 'Khoảng giờ đã chọn cần nằm trong thời hạn hợp đồng. Hãy kiểm tra lại ngày và giờ.',
  SERVICE_CAPABILITY_REQUIRED: 'Nhờ Admin xác minh năng lực nhận việc rồi tải lại dữ liệu.',
  VALIDATION_FAILED: 'Chọn ngày trong 31 ngày tới, giờ về sau giờ đi và chưa qua giờ về.'
};
const localTime = value => new Date(value).toLocaleTimeString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' });

export function SitterDayOriginForm({ api }) {
  const load = useCallback(({ signal }) => api.getOrigins({ signal }), [api]), resource = useApiResource(load);
  const [date, setDate] = useState(''), [from, setFrom] = useState('08:00'), [until, setUntil] = useState('18:00');
  const [coordinates, setCoordinates] = useState(null), [addressNames, setAddressNames] = useState({}), [resolving, setResolving] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const operation = useRef(null), pendingNames = useRef(new Set()), frozen = busy || Boolean(operation.current);
  const [locating, setLocating] = useState(false), [locationMessage, setLocationMessage] = useState('');
  const locationRequest = useRef(0);
  useEffect(() => () => { locationRequest.current++; }, []);
  async function useCurrentPosition() {
    const request = ++locationRequest.current;
    setMessage(''); setLocating(true); setLocationMessage('');
    try {
      const { coordinates: point } = await locateDevice();
      if (locationRequest.current !== request) return;
      if (!point.every(Number.isFinite) || Math.abs(point[0]) > 180 || Math.abs(point[1]) > 90) throw new Error('Invalid GPS point');
      setCoordinates(point);
      setLocationMessage('Đã lấy vị trí hiện tại. Kiểm tra hoặc kéo ghim trước khi lưu.');
    } catch (error) {
      if (locationRequest.current === request) setLocationMessage(error?.code === 1
        ? 'Bạn chưa cấp quyền vị trí. Vẫn có thể tìm địa chỉ hoặc chọn ghim thủ công.'
        : 'Không lấy được vị trí hiện tại. Thử lại hoặc chọn địa chỉ trên bản đồ.');
    } finally { if (locationRequest.current === request) setLocating(false); }
  }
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
    resource.data?.items.slice(0, previewCount).forEach(item => {
      if (!(item.coordinates?.join(',') in addressNames)) void lookupAddress(item);
    });
  }, [resource.data, addressNames, lookupAddress]);
  function changePoint(point) {
    setCoordinates(point); setLocationMessage(''); setMessage('');
  }
  function selectSavedOrigin(item, keepPoint = false) {
    setDate(item.localDate);
    if (keepPoint) setLocationMessage('Giữ ghim vừa chọn. Khi lưu, ghim này sẽ thay điểm đã lưu của ngày đó.');
    else changePoint(item.coordinates);
    setFrom(localTime(item.availableFrom)); setUntil(localTime(item.availableUntil));
    if (!keepPoint && !addressNames[item.coordinates?.join(',')]) void lookupAddress(item);
  }
  async function save(event) {
    event.preventDefault();
    if (busy || locating || resolving || !date || !coordinates) return;
    setBusy(true); setMessage('');
    operation.current ??= { key: globalThis.crypto.randomUUID(), body: { expectedVersion: resource.data.version, localDate: date, coordinates,
      availableFrom: `${date}T${from}:00+07:00`, availableUntil: `${date}T${until}:00+07:00` } };
    try { const result = await api.saveOrigin(operation.current.body, operation.current.key);
      if (result.pending || result.data?.version !== operation.current.body.expectedVersion + 1) throw new Error('Unknown outcome');
      operation.current = null; setMessage('Đã lưu điểm xuất phát. Hệ thống dùng để kiểm tra thời gian đi và về trước khi mời ca.'); resource.retry();
    } catch (error) { setMessage(error.status === 429 ? 'Quá nhiều yêu cầu. Chờ một phút rồi thử lại.' : errors[error.code] || 'Chưa xác nhận được kết quả. Kiểm tra ngày, giờ, hợp đồng rồi thử lại.');
      if (error.status && error.status < 500) operation.current = null;
    } finally { setBusy(false); }
  }
  return <section className="sitter-availability__panel sitter-origin"><h2 id="sitter-origin-heading" tabIndex={-1}>Điểm xuất phát theo ngày</h2><p>Khai báo nơi bắt đầu và kết thúc ngày làm việc để hệ thống kiểm tra đường đi khi đề xuất ca. Không thay thế lịch rảnh đã đăng ký.</p>
    {resource.status === 'loading' && <p>Đang tải…</p>}{resource.status === 'error' && <Button variant="secondary" onClick={resource.retry}>Tải lại điểm xuất phát</Button>}
    {resource.data && !resource.data.capabilityReady && <p>Nhờ Admin xác minh năng lực nhận việc trước khi khai báo điểm xuất phát.</p>}
    {resource.data?.capabilityReady && <><ul className="sitter-origin__saved">{resource.data.items.map((item, index) => <li key={item.localDate}>{item.localDate} · {localTime(item.availableFrom)} – {localTime(item.availableUntil)} · Điểm xuất phát: {addressNames[item.coordinates?.join(',')] || (index >= previewCount && addressNames[item.coordinates?.join(',')] === undefined ? 'Xem trên bản đồ để tải tên địa điểm' : addressNames[item.coordinates?.join(',')] === undefined && api.reverseAddress ? 'Đang tìm tên địa điểm…' : 'Chưa xác định được tên địa điểm')}{' '}
      <Button type="button" variant="secondary" disabled={frozen || locating || resolving} onClick={() => selectSavedOrigin(item)}>Xem trên bản đồ</Button>
      </li>)}</ul>
    <form onSubmit={save}><fieldset className="sitter-origin__fields" disabled={frozen || locating}><legend>Khai báo hoặc thay thế một ngày trong 31 ngày kể từ hôm nay</legend>
      <Input label="Ngày làm việc" type="date" min={resource.data.minDate} max={resource.data.maxDate} disabled={resolving} required value={date} onChange={e => {
        const selectedDate = e.target.value; setDate(selectedDate);
        const saved = resource.data.items.find(item => item.localDate === selectedDate);
        setMessage('');
        if (saved) selectSavedOrigin(saved, !date && Boolean(coordinates));
        else { if (date) changePoint(null); setFrom('08:00'); setUntil('18:00'); }
      }} />
      <Input label="Có thể xuất phát từ" type="time" required value={from} onChange={e => setFrom(e.target.value)} />
      <Input label="Cần về điểm xuất phát trước" type="time" required value={until} onChange={e => setUntil(e.target.value)} />
      <div className="sitter-origin__map">
      <Button type="button" variant="secondary" className="sitter-origin__locate" disabled={frozen || resolving || locating} onClick={useCurrentPosition}>
        <LocateFixed size={18} aria-hidden="true" /> {locating ? 'Đang xác định vị trí…' : 'Sử dụng vị trí hiện tại'}
      </Button>
      {locationMessage && <p role="status">{locationMessage}</p>}
      <AddressSearch key={date} search={api.searchAddress} resolve={api.resolveAddress} disabled={frozen || locating}
        onSelectionPending={state => setResolving(state === 'pending')} onSelect={item => changePoint(item.coordinates)} />
      <VietmapView coordinates={coordinates} onSelect={changePoint} disabled={frozen || locating || resolving} label="Chọn điểm xuất phát trên bản đồ" />
      <p>{coordinates ? 'Đã chọn điểm trên bản đồ.' : 'Bấm bản đồ để chọn đúng điểm xuất phát của bạn.'}</p></div>
    </fieldset><div className="sitter-workspace__controls"><Button type="submit" disabled={busy || locating || resolving || !date || !coordinates}>{operation.current ? 'Kiểm tra lại thao tác' : 'Lưu điểm xuất phát'}</Button>
    <Button variant="secondary" type="button" disabled={busy || locating || resolving} onClick={() => { operation.current = null; setDate(''); changePoint(null); resource.retry(); }}>Tải lại dữ liệu</Button></div></form></>}
    {message && <p role="status">{message}</p>}
  </section>;
}
