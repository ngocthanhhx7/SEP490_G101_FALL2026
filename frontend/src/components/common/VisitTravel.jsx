import { useEffect, useRef, useState } from 'react';
import { LocateFixed, MapPin, Navigation, Pause, RefreshCw } from 'lucide-react';
import { Button } from '../ui/index.js';
import { MSG146 } from '../../constants/common-messages.js';
import { VietmapView } from './VietmapView.jsx';
import { locateDevice as locate } from '../../utils/device-location.js';
import './visit-travel.css';

const states = { EN_ROUTE: 'Đang di chuyển', ARRIVED: 'Đã đến', STOPPED: 'Đã dừng chia sẻ', NOT_SHARING: 'Chưa chia sẻ vị trí' };
const routeNames = { GOOGLE_DRIVE_STATIC_ROAD_ETA: 'Google Maps · Ô tô',
  VIETMAP_V4_CAR_STATIC_ROAD_ETA: 'Vietmap · Ô tô', OSRM_STATIC_ROAD_ETA: 'OSRM · Ô tô' };
const errorText = (error, customerWalk = false) => {
  if (error?.code === 'TRAVEL_WINDOW_CLOSED') return customerWalk ? 'Buổi đi dạo không còn hoạt động.' : 'Ngoài thời gian di chuyển của ca.';
  if (error?.code === 'VERSION_CONFLICT') return 'Trạng thái đã đổi. Vui lòng tải lại.';
  if (error?.code === 'LOCATION_STALE') return customerWalk ? 'Vị trí chưa được cập nhật.' : 'Chưa có vị trí mới để tính ETA.';
  return customerWalk ? 'Chưa tải được vị trí đi dạo.' : 'Chưa cập nhật được vị trí hoặc tuyến đường.';
};
function TravelPanel({ api, visitId, employee, dogWalk }) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [eta, setEta] = useState(null), [active, setActive] = useState(null);
  const sequence = useRef(0), live = useRef(null), mounted = useRef(true);
  const [now, setNow] = useState(Date.now);
  const customerWalk = dogWalk && !employee;
  useEffect(() => { const timer = globalThis.setInterval(() => setNow(Date.now()), 1000); return () => globalThis.clearInterval(timer); }, []);
  const refresh = async () => {
    try { const result = await api.travel(visitId); if (mounted.current) { setData(result.data); setError(''); } }
    catch (failure) { if (mounted.current) { setData(null); setEta(null); setError(errorText(failure, customerWalk)); } }
  };
  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    const poll = async () => {
      try { const result = await api.travel(visitId); if (!cancelled) { setData(result.data); setError(''); } }
      catch (failure) { if (!cancelled) { setData(null); setEta(null); setError(errorText(failure, customerWalk)); } }
    };
    poll(); const timer = globalThis.setInterval(poll, 30000);
    return () => {
      cancelled = true; mounted.current = false; sequence.current++; globalThis.clearInterval(timer);
      const sharing = live.current; live.current = null;
      if (sharing) api.travelCommand(visitId, { action: 'STOP', expectedVersion: sharing.version }).catch(() => {});
    };
  }, [api, customerWalk, visitId]);
  useEffect(() => {
    if (!active) return;
    let inflight = false;
    const timer = globalThis.setInterval(async () => {
      if (inflight || (dogWalk && document.hidden) || live.current?.sessionId !== active.sessionId) return;
      inflight = true;
      try {
        const position = await locate();
        if (live.current?.sessionId !== active.sessionId) return;
        const response = await api.travelLocation(visitId, { ...position, sessionId: active.sessionId });
        if (mounted.current && live.current?.sessionId === active.sessionId) { setData(response.data); setError(''); setEta(null); }
      } catch (failure) {
        if (mounted.current && live.current?.sessionId === active.sessionId) {
          setError(errorText(failure));
          if (['LOCATION_SHARING_STOPPED', 'TRAVEL_WINDOW_CLOSED', 'FORBIDDEN', 'UNAUTHENTICATED',
            'SITTER_NOT_ELIGIBLE', 'RESOURCE_NOT_FOUND'].includes(failure.code)) { live.current = null; setActive(null); }
        }
      } finally { inflight = false; }
    }, 15000);
    return () => globalThis.clearInterval(timer);
  }, [active, api, dogWalk, visitId]);
  const command = async action => {
    if (busy || !data) return;
    const ticket = ++sequence.current; setBusy(true); setError(''); setEta(null);
    if (action !== 'START') { live.current = null; setActive(null); }
    try {
      const position = action === 'START' ? await locate() : null;
      if (ticket !== sequence.current) return;
      if (position && position.accuracyMeters > 100) throw new Error('GPS accuracy');
      const response = await api.travelCommand(visitId, { action, expectedVersion: data.version });
      if (ticket !== sequence.current) {
        if (action === 'START') api.travelCommand(visitId, { action: 'STOP', expectedVersion: response.data.version }).catch(() => {});
        return;
      }
      setData(response.data);
      if (position) {
        live.current = response.data; setActive(response.data);
        const updated = await api.travelLocation(visitId, { ...position, sessionId: response.data.sessionId });
        if (ticket === sequence.current) setData(updated.data);
      }
    } catch (failure) { if (mounted.current) { await refresh(); setError(errorText(failure)); } }
    finally { if (mounted.current) setBusy(false); }
  };
  const estimate = async () => {
    if (busy) return; setBusy(true); setError('');
    try { const result = await api.travelEta(visitId); if (mounted.current) setEta(result.data); }
    catch (failure) { if (mounted.current) setError(errorText(failure)); }
    finally { if (mounted.current) setBusy(false); }
  };
  const fresh = data?.sharing && data?.fresh && data.location && now - Date.parse(data.location.observedAt) <= 90000;
  if (dogWalk && data?.available === false) return null;
  if (customerWalk) {
    const state = fresh ? 'live' : data?.sharing ? 'waiting' : data?.state === 'STOPPED' ? 'stopped' : data ? 'inactive' : error ? 'error' : 'loading';
    const status = { live: 'Đang chia sẻ vị trí', waiting: 'Đang chờ vị trí mới', stopped: 'Sitter đã dừng chia sẻ',
      inactive: 'Chưa chia sẻ vị trí', error: 'Chưa tải được vị trí', loading: 'Đang tải vị trí' }[state];
    return <section className="pwc-dog-walk-location" data-state={state} aria-label="Vị trí khi đi dạo">
      <header className="pwc-dog-walk-location__header">
        <span className="pwc-dog-walk-location__status"><span aria-hidden="true" />{status}</span>
        <Button variant="ghost" title="Tải lại vị trí" aria-label="Tải lại vị trí đi dạo" disabled={busy} onClick={refresh}>
          <RefreshCw size={16} aria-hidden="true" />
        </Button>
      </header>
      {fresh ? <>
        <p className="pwc-dog-walk-location__meta">Cập nhật lúc {new Date(data.location.observedAt).toLocaleTimeString('vi-VN')} · Sai số khoảng {Math.round(data.location.accuracyMeters)} m</p>
        <VietmapView coordinates={data.location.coordinates} label="Vị trí hiện tại của người chăm sóc khi đi dạo" />
      </> : <p className="pwc-dog-walk-location__message" role="status">
        {state === 'waiting' ? 'Vị trí gần nhất đã cũ nên bản đồ được ẩn cho đến khi có cập nhật mới.' :
          state === 'stopped' ? 'Sitter đã tắt chia sẻ vị trí cho buổi đi dạo này.' :
            state === 'error' ? 'Có lỗi khi tải vị trí. Bạn có thể thử tải lại.' :
              state === 'loading' ? 'Đang kết nối để kiểm tra vị trí buổi đi dạo.' :
                'Bản đồ sẽ hiển thị khi Sitter bật chia sẻ vị trí.'}
      </p>}
      {error && <p className="pwc-dog-walk-location__error" role="alert">{error}</p>}
    </section>;
  }
  return <div className="pwc-visit-travel">
    {!data && !error && <p role="status">Đang tải hành trình…</p>}
    {data && <><p>{states[data.state] || data.state}</p>
      {dogWalk && employee && <p>Khách của buổi này có thể xem vị trí hiện tại khi bạn bật chia sẻ.</p>}
      {data.sharing && fresh && <p>Cập nhật {new Date(data.location.observedAt).toLocaleTimeString('vi-VN')} · Sai số {Math.round(data.location.accuracyMeters)} m</p>}
      {!dogWalk && !fresh && data.sharing && <p role="status">Chưa có vị trí mới.</p>}
      {dogWalk && !employee ? (
        <VietmapView
          coordinates={fresh ? data.location.coordinates : null}
          homeCoordinates={data.homeCoordinates ?? null}
          overlayMessage={!fresh ? MSG146 : ''}
          overlayMessageCode={!fresh ? 'MSG146' : undefined}
          label="Vị trí hiện tại của người chăm sóc khi đi dạo"
        />
      ) : (
        fresh && !dogWalk && <VietmapView coordinates={data.location.coordinates} label="Vị trí nhân viên trên Vietmap" />
      )}
      {employee && data.available && <div className="employee-scheduling__actions">
        <Button disabled={busy || Boolean(active)} onClick={() => command('START')}><LocateFixed size={16} />Chia sẻ vị trí</Button>
        <Button variant="secondary" disabled={busy || !data.sharing} onClick={() => command('STOP')}><Pause size={16} />Dừng chia sẻ</Button>
        {!dogWalk && <Button variant="secondary" disabled={busy || data.state !== 'EN_ROUTE'} onClick={() => command('ARRIVED')}><MapPin size={16} />Đã đến</Button>}
      </div>}
      {!dogWalk && <Button variant="secondary" disabled={busy || !fresh} onClick={estimate}><Navigation size={16} />Ước tính giờ đến</Button>}
    </>}
    {eta && fresh && Date.parse(eta.observedAt) === Date.parse(data.location.observedAt) && <p role="status">Khoảng {Math.ceil(eta.minutes)} phút · {routeNames[eta.source] || 'Tuyến đường đã kiểm tra'}</p>}
    {error && <p role="alert">{error}</p>}
    <Button variant="ghost" title="Tải lại hành trình" aria-label="Tải lại hành trình" disabled={busy} onClick={refresh}><RefreshCw size={16} /></Button>
  </div>;
}
function TravelDisclosure({ api, visitId, employee, dogWalk }) {
  const [open, setOpen] = useState(Boolean(dogWalk && !employee));
  return <details open={open} onToggle={event => setOpen(event.currentTarget.open)}><summary>{dogWalk ? 'Xem vị trí đi dạo' : 'Hành trình đến điểm chăm sóc'}</summary>
    {open && <TravelPanel api={api} visitId={visitId} employee={employee} dogWalk={dogWalk} />}
  </details>;
}

export function VisitTravel({ api, visitId, employee = false, startAt, endAt, available, dogWalk = false }) {
  const [, setWindowTime] = useState(Date.now);
  const opensAt = Date.parse(startAt) - 30 * 60000;
  const closesAt = Date.parse(endAt);
  const hasTravel = Boolean(api?.travel);
  const hasAvailability = typeof available === 'boolean';
  useEffect(() => {
    if (!hasTravel || hasAvailability || !(opensAt < closesAt)) return;
    let timer;
    function scheduleBoundary() {
      const now = Date.now();
      const next = now < opensAt ? opensAt : closesAt;
      if (now >= next) return;
      timer = globalThis.setTimeout(() => {
        setWindowTime(Date.now());
        scheduleBoundary();
      }, Math.min(next - now, 2147483647));
    }
    scheduleBoundary();
    return () => globalThis.clearTimeout(timer);
  }, [closesAt, hasAvailability, hasTravel, opensAt]);
  const now = Date.now();
  const inWindow = available ?? (now >= opensAt && now < closesAt);
  return hasTravel && inWindow ? <TravelDisclosure key={visitId} api={api} visitId={visitId} employee={employee} dogWalk={dogWalk} /> : null;
}
