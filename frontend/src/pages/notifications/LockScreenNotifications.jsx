import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BellRing } from 'lucide-react';
import { Button } from '../../components/ui/index.js';
import { activePushRegistration, createWebPushAdapter } from '../../services/notifications-api.js';

const push = createWebPushAdapter();

export function LockScreenNotifications({ api }) {
  const [device, setDevice] = useState(null);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const supported = push.supported();

  useEffect(() => {
    if (!api?.pushStatus || !supported || busy) return;
    const abort = new AbortController();
    const workers = window.navigator.serviceWorker;
    let sequence = 0;
    async function load() {
      if (document.hidden) return;
      const ticket = ++sequence;
      try {
        const response = await api.pushStatus({ signal: abort.signal });
        const registration = response.data?.enabled ? await activePushRegistration(workers) : null;
        const subscription = await registration?.pushManager.getSubscription();
        if (abort.signal.aborted || ticket !== sequence) return;
        setError(previous => previous === 'Chưa kiểm tra được đăng ký thiết bị.' ? '' : previous);
        setStatus(response.data);
        setDevice({ registration, subscribed: Boolean(subscription) });
      } catch {
        if (!abort.signal.aborted && ticket === sequence) {
          setStatus(null);
          setError('Chưa kiểm tra được đăng ký thiết bị.');
        }
      }
    }
    load();
    workers.addEventListener('controllerchange', load);
    document.addEventListener('visibilitychange', load);
    return () => { document.removeEventListener('visibilitychange', load); abort.abort(); workers.removeEventListener('controllerchange', load); };
  }, [api, supported, busy, revision]);

  if (!api?.pushStatus || (supported && !status && !error)) return null;
  const blocked = supported && window.Notification.permission === 'denied';
  const subscribed = status?.subscribed && device?.subscribed && !blocked && window.Notification.permission === 'granted';

  async function toggle() {
    setBusy(true);
    setError('');
    try {
      const manager = device?.registration?.pushManager;
      if (subscribed) {
        await api.unsubscribe();
        setStatus(value => ({ ...value, subscribed: false }));
        const subscription = await manager?.getSubscription();
        await subscription?.unsubscribe();
        setDevice(value => ({ ...value, subscribed: false }));
      } else {
        // Keep subscribe() inside the user's tap, as required by iOS.
        const subscription = await manager.subscribe({ userVisibleOnly: true, applicationServerKey: status.publicKey });
        await api.subscribe(subscription.toJSON());
        setDevice(value => ({ ...value, subscribed: true }));
        setStatus(value => ({ ...value, subscribed: true }));
      }
    } catch {
      setError(window.Notification.permission === 'denied'
        ? 'Quyền thông báo đang bị chặn. Bạn có thể bật lại trong cài đặt thiết bị.'
        : 'Chưa đổi được trạng thái. Kiểm tra kết nối và thử lại.');
    } finally {
      setBusy(false);
    }
  }

  if (status?.enabled && subscribed) {
    return <details className="notification-device-settings">
      <summary>Cài đặt thông báo thiết bị</summary>
      <p>Đã đăng ký trên thiết bị này. Nếu không nhận được thông báo, kiểm tra mục Màn hình khóa trong cài đặt thông báo của điện thoại.</p>
      <Button variant="secondary" loading={busy} disabled={busy} onClick={toggle}>Tắt trên thiết bị này</Button>
      {error && <p role="alert">{error}</p>}
    </details>;
  }

  return <section className="notification-device" aria-labelledby="notification-device-title">
    <div>
      <h2 id="notification-device-title"><BellRing size={18} aria-hidden="true" /> Thông báo trên thiết bị</h2>
      <p>{!supported ? 'Trên iPhone/iPad, hãy cài ứng dụng rồi mở từ biểu tượng trên màn hình chính.'
        : status?.enabled === false ? 'Thông báo thiết bị đang tạm thời chưa khả dụng.'
        : blocked ? 'Mở cài đặt thiết bị để cấp quyền cho Paw World Care.'
        : !status ? 'Chưa xác nhận được trạng thái thiết bị.'
        : status?.enabled && !device?.registration ? 'Hãy mở lại ứng dụng sau khi cập nhật để bật thông báo.'
        : device?.subscribed || status?.subscribed ? 'Đăng ký chưa đồng bộ. Kết nối lại để nhận thông báo khi khóa màn hình.'
        : 'Cho phép Paw World Care báo khi có thông báo mới, kể cả khi đã đóng ứng dụng.'}</p>
      {error && <p role="alert">{error}</p>}
    </div>
    {supported && !status && error && <Button onClick={() => setRevision(value => value + 1)}>Thử lại</Button>}
    {!supported && <Link to="/install">Hướng dẫn cài ứng dụng</Link>}
    {status?.enabled && device?.registration && !blocked &&
      <Button variant="primary" loading={busy} disabled={busy} onClick={toggle}>
        {device?.subscribed || status?.subscribed ? 'Kết nối lại' : 'Bật thông báo'}
      </Button>}
  </section>;
}
