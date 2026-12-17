import { useEffect, useRef, useState } from 'react';
import { LocateFixed, Pause, PawPrint } from 'lucide-react';
import { Button } from '../ui/index.js';
import { MSG146 } from '../../constants/common-messages.js';
import { locateDevice } from '../../utils/device-location.js';
import { VietmapView } from './VietmapView.jsx';
import './dog-walk.css';

const terminal = ['LOCATION_SHARING_STOPPED', 'TRAVEL_WINDOW_CLOSED', 'FORBIDDEN',
  'UNAUTHENTICATED', 'SITTER_NOT_ELIGIBLE', 'RESOURCE_NOT_FOUND'];
const stop = (api, id, version) => api.travelCommand(id, { action: 'STOP', expectedVersion: version });

export function DogWalkPanel({ api, visitId, employee }) {
  const [data, setData] = useState(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const session = useRef(null);
  const generation = useRef(0);
  const pending = useRef(false);

  useEffect(() => {
    let running = false;
    let lastAttempt = 0;
    async function sync() {
      if (running || pending.current || document.hidden) return;
      const ticket = generation.current;
      const current = session.current;
      if (current && Date.now() - lastAttempt < 4500) return;
      if (current) lastAttempt = Date.now();
      running = true;
      try {
        let result;
        if (current) {
          const point = await locateDevice();
          if (ticket !== generation.current || document.hidden) return;
          if (point.accuracyMeters > 100) {
            setMessage('GPS yếu. Đang chờ vị trí chính xác hơn.');
            return;
          }
          if (Date.parse(point.observedAt) <= Date.parse(current.lastObservedAt)) return;
          result = await api.travelLocation(visitId, { ...point, sessionId: current.sessionId });
          current.lastObservedAt = point.observedAt;
        } else {
          result = await api.travel(visitId);
        }
        if (ticket !== generation.current) return;
        setData(result.data);
        setMessage('');
      } catch (error) {
        if (ticket !== generation.current) return;
        if (terminal.includes(error.code) || [401, 403, 404].includes(error.status)) {
          session.current = null;
          setData(null);
          setMessage('Không thể xem vị trí của buổi này.');
        } else {
          setMessage(error.code === 1 ? 'Hãy cấp quyền vị trí trên thiết bị.' : 'Chưa cập nhật được GPS. Đang tự thử lại…');
        }
      } finally { running = false; }
    }
    sync();
    const timer = globalThis.setInterval(sync, employee ? 5000 : 3000);
    const clock = globalThis.setInterval(() => setNow(Date.now()), 1000);
    document.addEventListener('visibilitychange', sync);
    globalThis.addEventListener('online', sync);
    return () => {
      generation.current++;
      globalThis.clearInterval(timer);
      globalThis.clearInterval(clock);
      document.removeEventListener('visibilitychange', sync);
      globalThis.removeEventListener('online', sync);
      if (session.current) stop(api, visitId, session.current.version).catch(() => {});
      session.current = null;
    };
  }, [api, visitId, employee]);

  async function toggle() {
    if (pending.current || !data) return;
    const ticket = ++generation.current;
    pending.current = true;
    setBusy(true);
    setMessage('');
    try {
      if (data.sharing) {
        session.current = null;
        const result = await stop(api, visitId, data.version);
        if (ticket === generation.current) setData(result.data);
      } else {
        const point = await locateDevice();
        if (ticket !== generation.current || document.hidden) return;
        if (point.accuracyMeters > 100) {
          setMessage('GPS yếu. Hãy thử lại ở nơi thoáng hơn.');
          return;
        }
        const { data: started } = await api.travelCommand(visitId, { action: 'START', expectedVersion: data.version });
        if (ticket !== generation.current || document.hidden) {
          await stop(api, visitId, started.version);
          return;
        }
        session.current = { ...started };
        setData(started);
        const result = await api.travelLocation(visitId, { ...point, sessionId: started.sessionId });
        if (ticket === generation.current) {
          session.current.lastObservedAt = point.observedAt;
          setData(result.data);
        }
      }
    } catch (error) {
      if ((terminal.includes(error.code) || [401, 403, 404].includes(error.status)) && ticket === generation.current) {
        session.current = null;
        setData(null);
      }
      if (ticket === generation.current) setMessage(error.code === 1 ? 'Hãy cấp quyền vị trí trên thiết bị.'
        : data.sharing ? 'Chưa xác nhận dừng chia sẻ. Vui lòng thử lại.' : 'Chưa gửi được vị trí. Hãy kiểm tra GPS và kết nối.');
    } finally {
      pending.current = false;
      if (ticket === generation.current) setBusy(false);
    }
  }

  if (data?.available === false) return null;
  if (!data) return <p role="status">{message || 'Đang tải vị trí…'}</p>;
  const age = Math.max(0, Math.floor((now - Date.parse(data.location?.observedAt)) / 1000));
  const fresh = data.sharing && data.fresh && age < 90;
  const live = fresh && !message && age < 20 && (!employee || Boolean(session.current));
  const title = !data.sharing ? 'Chưa chia sẻ vị trí' : employee && !session.current ? 'Phiên chia sẻ khác' : !live ? 'Đang chờ GPS'
    : employee ? 'Đang chia sẻ GPS' : 'Đang đi dạo';
  return <div className="walk-gps">
    <div className="walk-gps__status" data-live={live}>
      <strong><PawPrint size={18} />{title}</strong>
      {fresh && <span>{age} giây trước · ±{Math.round(data.location.accuracyMeters)} m</span>}
    </div>
    <VietmapView walk key={data.version + '-' + Boolean(fresh)} coordinates={fresh ? data.location.coordinates : null}
      homeCoordinates={data.homeCoordinates ?? null}
      overlayMessage={!fresh && !employee ? MSG146 : ''}
      overlayMessageCode={!fresh && !employee ? 'MSG146' : undefined}
      label="Vị trí hiện tại của người chăm sóc khi đi dạo" />
    {message && <p role="alert">{message}</p>}
    {employee && <>
      <p>{data.sharing && !session.current ? 'Thiết bị này không gửi GPS. Dừng phiên cũ để chia sẻ lại.' : data.sharing ? 'Giữ màn hình này mở để khách nhận được vị trí mới.' : 'Chỉ khách của buổi này xem được vị trí bạn chia sẻ.'}</p>
      <Button disabled={busy} variant={data.sharing ? 'secondary' : 'primary'} onClick={toggle}>
        {data.sharing ? <><Pause size={18} />Dừng chia sẻ</> : <><LocateFixed size={18} />Chia sẻ vị trí</>}
      </Button>
    </>}
  </div>;
}
