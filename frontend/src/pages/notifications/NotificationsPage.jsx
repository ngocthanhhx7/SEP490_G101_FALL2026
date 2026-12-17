import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Notice } from '../../components/ui/index.js';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Bell, Check } from 'lucide-react';
import { useApiResource } from '../../hooks/useApiResource.js';
import { LockScreenNotifications } from './LockScreenNotifications.jsx';
import { isNotificationIntentPath, notificationTarget } from '../../utils/notifications.js';
import './notifications.css';

const DATE_FORMAT = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Ho_Chi_Minh'
});

function displayDate(value) {
  if (typeof value !== 'string') return 'Chưa có thời gian';
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? DATE_FORMAT.format(date)
    : 'Chưa có thời gian';
}

function PageNotice({ state, title, children, onRetry }) {
  return (
    <Notice
      state={state}
      title={title}
      action={
        onRetry ? (
          <Button variant="secondary" onClick={onRetry}>
            Thử tải lại
          </Button>
        ) : undefined
      }
    >
      {children}
    </Notice>
  );
}

function NotificationCard({ item, onRead, busy }) {
  const content = (
    <>
      <div className="notification-card__heading">
        <h2>{item.title}</h2>
        {!item.readAt && <span className="notification-card__unread">Mới</span>}
      </div>
      <p>{item.message}</p>
      <small>{displayDate(item.createdAt)}</small>
    </>
  );
  return (
    <li
      className={`notification-card${item.readAt ? '' : ' notification-card--unread'}`}
    >
      {item.deepLink ? (
        <Link className="notification-card__link" to={notificationTarget(item)} onClick={() => { if (!item.readAt) onRead(item.id); }}>
          {content}
        </Link>
      ) : (
        <div className="notification-card__link">{content}</div>
      )}
      {!item.readAt && (
        <Button variant="ghost" onClick={() => onRead(item.id)} disabled={busy}>
          <Check size={16} aria-hidden="true" /> Đánh dấu đã đọc
        </Button>
      )}
    </li>
  );
}

export function NotificationsPage({ api }) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const intentId = params.get('open');
  const validIntent = intentId && /^[a-f0-9]{64}$/.test(intentId);
  const resolveIntent = useCallback(async ({ signal }) => {
    if (!validIntent || !api?.resolveIntent) return { data: null };
    const response = await api.resolveIntent(intentId, { signal });
    return { ...response, data: { ...response.data, id: intentId } };
  }, [api, validIntent, intentId]);
  const intent = useApiResource(resolveIntent);
  useEffect(() => {
    const to = intent.data?.to;
    if (intent.status === 'success' && intent.data?.id === intentId
      && isNotificationIntentPath(to)) {
      navigate(to, { replace: true });
    }
  }, [intent.status, intent.data, intentId, navigate]);
  const [cursor, setCursor] = useState(null);
  const [rows, setRows] = useState([]);
  const [busyId, setBusyId] = useState(null);
  const [markingAll, setMarkingAll] = useState(false);
  const readAllKey = useRef(null);
  const [readStatus, setReadStatus] = useState(null);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [unreadCount, setUnreadCount] = useState(null);
  const requestKey = useMemo(() => `${unreadOnly}:${cursor || 'first'}`, [cursor, unreadOnly]);
  const load = useCallback(
    ({ signal }) => {
      if (typeof api?.list !== 'function')
        return Promise.resolve({ data: null, pending: true });
      return Promise.resolve(api.list({ cursor, signal, unreadOnly })).then((result) => ({
        ...result,
        meta: { ...(result?.meta || {}), __requestKey: requestKey }
      }));
    },
    [api, cursor, requestKey, unreadOnly]
  );
  const resource = useApiResource(load, { keepPreviousData: true });
  const reload = resource.retry;
  useEffect(() => {
    const resume = () => { if (!document.hidden && !cursor && !busyId && !markingAll) reload(); };
    const timer = globalThis.setInterval(resume, 30000);
    document.addEventListener('visibilitychange', resume);
    return () => {
      globalThis.clearInterval(timer);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [reload, cursor, busyId, markingAll]);
  useEffect(() => { setUnreadCount(resource.data?.unreadCount ?? null); }, [resource.data]);
  useEffect(() => {
    if (
      resource.status === 'loading' ||
      resource.meta?.__requestKey !== requestKey
    )
      return;
    const incoming = Array.isArray(resource.data)
      ? resource.data
      : resource.data?.items;
    const next = Array.isArray(incoming) ? incoming : [];
    setRows((current) => cursor ? [...new Map([...current, ...next].map(item => [item.id, item])).values()] : next);
  }, [cursor, requestKey, resource.data, resource.meta, resource.status]);
  const retry = useCallback(() => {
    setCursor(null);
    setRows([]);
    resource.retry();
  }, [resource.retry]);
  const read = useCallback(
    async (notificationId) => {
      if (typeof api?.markRead !== 'function' || busyId) return;
      setBusyId(notificationId);
      setReadStatus(null);
      try {
        const result = await api.markRead(
          notificationId,
          `notification-read:${notificationId}`
        );
        if (result?.pending) {
          setReadStatus('pending');
          return;
        }
        setRows((current) =>
          current.map((item) =>
            item.id === notificationId
              ? { ...item, readAt: result.data?.readAt ?? new Date().toISOString() }
              : item
          )
        );
        window.dispatchEvent(new window.Event('pwc:notifications-changed'));
        setUnreadCount(count => count === null ? null : Math.max(0, count - 1));
      } catch {
        setReadStatus('error');
      } finally {
        setBusyId(null);
      }
    },
    [api, busyId]
  );
  const readAll = useCallback(async () => {
    if (typeof api?.markAllRead !== 'function' || busyId || markingAll) return;
    setMarkingAll(true);
    setReadStatus(null);
    try {
      readAllKey.current ??= globalThis.crypto.randomUUID();
      await api.markAllRead(readAllKey.current);
      readAllKey.current = null;
      // The server decides what is still unread (notifications created after its cutoff stay unread).
      retry();
      window.dispatchEvent(new window.Event('pwc:notifications-changed'));
    } catch {
      setReadStatus('error');
    } finally {
      setMarkingAll(false);
    }
  }, [api, busyId, markingAll, retry]);
  const hasUnread = unreadCount === null
    ? rows.some((item) => !item.readAt)
    : unreadCount > 0;
  const nextCursor =
    resource.meta?.nextCursor ?? resource.data?.nextCursor ?? null;
  return (
    <main className="notifications-page" aria-labelledby="notifications-title">
      <header className="notifications-page__header">
        <div>
          <h1 id="notifications-title" data-duplicate-title><Bell size={23} aria-hidden="true" /> Thông báo</h1>
        </div>
        <div className="notifications-page__actions">
          {hasUnread && typeof api?.markAllRead === 'function' && (
            <Button variant="ghost" onClick={readAll} disabled={Boolean(busyId) || markingAll} loading={markingAll}>
              <Check size={16} aria-hidden="true" /> Đánh dấu đã đọc tất cả
            </Button>
          )}

        </div>
      </header>
      {intentId && <div role="status">
        {!validIntent || intent.status === 'empty' || intent.status === 'success'
          ? 'Nếu thông báo không còn đích chi tiết, bạn vẫn có thể xem trong hộp thư.'
          : intent.status === 'loading' ? 'Đang mở thông báo…' : 'Chưa mở được thông báo.'}
        {(intent.status === 'error' || intent.status === 'pending') && <Button onClick={intent.retry}>Thử lại liên kết</Button>}
        <Button onClick={() => setParams(previous => {
          const updated = new globalThis.URLSearchParams(previous);
          updated.delete('open');
          return updated;
        }, { replace: true })}>Về hộp thư</Button>
      </div>}
      <LockScreenNotifications api={api} />
      <div className="workspace-tabs" role="group" aria-label="Lọc thông báo">{[[false, 'Tất cả'], [true, 'Chưa đọc']].map(([value, label]) =>
        <button key={label} type="button" aria-pressed={unreadOnly === value} onClick={() => { setCursor(null); setRows([]); setUnreadOnly(value); }}>{label}</button>)}
        <span className="notification-unread-count">{unreadCount ?? '—'} chưa đọc</span></div>
      {readStatus && (
        <PageNotice
          state={readStatus}
          title={
            readStatus === 'pending'
              ? 'Đang chờ xác nhận đã đọc'
              : 'Chưa đánh dấu được thông báo'
          }
        >
          Trạng thái chỉ thay đổi khi máy chủ xác nhận. Bạn có thể tải lại để
          đối soát.
        </PageNotice>
      )}
      <section
        aria-label="Danh sách thông báo"
        aria-busy={resource.status === 'loading'}
      >
        {resource.status === 'loading' && !rows.length && (
          <PageNotice state="loading" title="Đang tải thông báo">
            Đang đọc trạng thái từ máy chủ.
          </PageNotice>
        )}
        {resource.status === 'pending' && (
          <PageNotice state="pending" title="Đang chờ máy chủ xác nhận">
            Không suy ra thông báo khi yêu cầu chưa được xác nhận.
          </PageNotice>
        )}
        {resource.status === 'forbidden' && (
          <PageNotice state="forbidden" title="Không thể xem thông báo">
            Phiên hiện tại không có quyền đọc thông báo.
          </PageNotice>
        )}
        {resource.status === 'error' && (
          <PageNotice
            state="error"
            title="Chưa tải được thông báo"
            onRetry={retry}
          >
            Hãy kiểm tra kết nối rồi thử lại.
          </PageNotice>
        )}
        {['empty', 'success'].includes(resource.status) && !rows.filter(item => !unreadOnly || !item.readAt).length && (
          <PageNotice state="empty" title="Chưa có thông báo">
            Thông báo mới sẽ xuất hiện ở đây.
          </PageNotice>
        )}
        {rows.length > 0 && (
          <ul className="notifications-page__list">
            {rows.filter(item => !unreadOnly || !item.readAt).map((item) => (
              <NotificationCard
                key={item.id}
                item={item}
                onRead={read}
                busy={Boolean(busyId) || markingAll}
              />
            ))}
          </ul>
        )}
        {rows.length > 0 && nextCursor && (
          <div className="notifications-page__more">
            <Button
              variant="secondary"
              onClick={() => setCursor(nextCursor)}
              disabled={resource.status === 'loading'}
              loading={resource.status === 'loading'}
            >
              Tải thêm
            </Button>
          </div>
        )}
      </section>
    </main>
  );
}
