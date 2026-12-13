import { CursorPagination } from '../../components/ui/Pagination.jsx';
import './admin-users.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Button,
  BrandLogo,
  Dialog,
  Input,
  Notice,
  Select,
  Toast
} from '../../components/ui/index.js';
import { useSession } from '../../contexts/SessionContext.jsx';
import { useApiResource } from '../../hooks/useApiResource.js';
import { createApiClient } from '../../services/api-client.js';
import { WorkspaceAnalytics } from '../../components/common/WorkspaceAnalytics.jsx';
import { RowActionMenu } from '../../components/common/RowActionMenu.jsx';
import { ProfileAvatar } from '../../components/common/ProfileAvatar.jsx';
import { adminAccountAvatarContentPath } from '../../services/avatar-api.js';
import { Eye, LockKeyhole, UnlockKeyhole, UserCog, UserPlus } from 'lucide-react';
import { AdminAccountNameForm } from './AdminAccountNameForm.jsx';
import { CreateStaffAccountDialog } from './CreateStaffAccountDialog.jsx';
import { UserRolesDialog } from './UserRolesDialog.jsx';

const ROLE_LABELS = {
  CUSTOMER: 'Khách hàng',
  PET_SITTER: 'Pet sitter',
  STAFF: 'Nhân viên',
  SALE_STAFF: 'Nhân viên bán hàng',
  ADMIN: 'Quản trị viên'
};
const STATE_LABELS = {
  ACTIVE: 'Đang hoạt động',
  LOCKED: 'Đã khóa',
  SUSPENDED: 'Tạm ngưng'
};
const GENDER_LABELS = { MALE: 'Nam', FEMALE: 'Nữ', OTHER: 'Khác', UNDISCLOSED: 'Không tiết lộ' };
const LOCK_FORBIDDEN_ROLES = new Set(['PET_SITTER', 'ADMIN']);
const canManageLock = (user) => !Array.isArray(user?.roles) || !user.roles.some((role) => LOCK_FORBIDDEN_ROLES.has(role));

function initials(name = '') {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toLocaleUpperCase('vi-VN') ?? '')
      .join('') || 'AD'
  );
}

function accountDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Chưa có thông tin'
    : new Intl.DateTimeFormat('vi-VN', {
        dateStyle: 'medium',
        timeStyle: 'short'
      }).format(date);
}

function apiErrorMessage(error, action) {
  if (error?.status === 401)
    return 'Phiên quản trị đã hết hạn. Vui lòng đăng nhập lại.';
  if (error?.status === 403)
    return 'Tài khoản hiện tại không có quyền thực hiện thao tác này.';
  if (error?.status === 404)
    return 'Không tìm thấy tài khoản hoặc thông tin không còn khả dụng.';
  if (error?.code === 'ROLE_LOCK_FORBIDDEN')
    return 'Không thể khóa tài khoản Người chăm sóc hoặc Quản trị viên.';
  if (error?.status === 409)
    return 'Tài khoản vừa được cập nhật ở nơi khác. Hãy tải lại danh sách trước khi thử lại.';
  if (error?.code === 'TIMEOUT' || error?.code === 'NETWORK_ERROR') {
    return action
      ? 'Chưa nhận được phản hồi xác nhận. Hãy tải lại trạng thái tài khoản trước khi thử lại.'
      : 'Không thể kết nối máy chủ. Kiểm tra kết nối rồi thử tải lại.';
  }
  if (error?.code === 'INVALID_RESPONSE')
    return 'Máy chủ chưa trả đủ thông tin để xác nhận kết quả. Hãy tải lại trạng thái trước khi thử lại.';
  if (error?.code === 'CSRF_NOT_READY')
    return 'Phiên bảo mật chưa sẵn sàng cho thao tác quản trị. Vui lòng đăng nhập lại.';
  return 'Đã xảy ra lỗi khi xử lý yêu cầu. Vui lòng thử lại sau.';
}

function StatePill({ state }) {
  return (
    <span
      className={`admin-state-pill admin-state-pill--${state.toLowerCase()}`}
    >
      <span className="admin-state-dot" aria-hidden="true" />
      {STATE_LABELS[state] ?? 'Không xác định'}
    </span>
  );
}

function RoleList({ roles = [] }) {
  return (
    <div className="admin-role-list">
      <span className="admin-role-tag">
        {roles.length === 1 && ROLE_LABELS[roles[0]] ? ROLE_LABELS[roles[0]] : 'Cần kiểm tra vai trò'}
      </span>
    </div>
  );
}

function AccountMenu({ user, onLogout, logoutPending, logoutError }) {
  const [open, setOpen] = useState(false);
  return (
    <div
      className={`admin-account-menu${open ? ' is-open' : ''}`}
      onPointerEnter={() => setOpen(true)}
      onPointerLeave={() => setOpen(false)}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocusCapture={() => setOpen(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') setOpen(false);
      }}
    >
      <button
        className="admin-avatar-trigger"
        type="button"
        aria-label="Mở tùy chọn tài khoản"
        aria-controls="admin-account-dropdown"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <ProfileAvatar className="admin-avatar" fallback={initials(user?.displayName)} />
        <span className="admin-avatar-copy">
          <strong>{user?.displayName ?? 'Quản trị viên'}</strong>
          <small>Quản trị viên</small>
        </span>
        <span className="admin-avatar-chevron" aria-hidden="true">
          ⌄
        </span>
      </button>
      <div
        className="admin-account-dropdown"
        id="admin-account-dropdown"
        aria-label="Tùy chọn tài khoản"
      >
        <div className="admin-dropdown-identity">
          <span className="admin-avatar admin-avatar--small" aria-hidden="true">
            {initials(user?.displayName)}
          </span>
          <span>
            <strong>{user?.displayName ?? 'Quản trị viên'}</strong>
            <small>Tài khoản quản trị</small>
          </span>
        </div>
        <Link
          className="admin-dropdown-link"
          to="/account"
          onClick={() => setOpen(false)}
        >
          <span className="admin-dropdown-icon" aria-hidden="true">
            ◎
          </span>
          Quản lý tài khoản
        </Link>
        <Button
          variant="ghost"
          className="admin-dropdown-logout"
          disabled={logoutPending}
          loading={logoutPending}
          loadingLabel="Đang đăng xuất…"
          onClick={onLogout}
        >
          <span className="admin-dropdown-icon" aria-hidden="true">
            ↪
          </span>
          Đăng xuất
        </Button>
        {logoutError && (
          <p className="admin-logout-error" role="alert">
            {logoutError}
          </p>
        )}
      </div>
    </div>
  );
}

function AccountAvatar({ user, size, loadPhoto, lazy }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className={`admin-avatar admin-avatar--${size}`} aria-hidden="true">
      {loadPhoto && !failed ? (
        <img src={adminAccountAvatarContentPath(user.id)} alt=""
          loading={lazy ? 'lazy' : undefined} onError={() => setFailed(true)} />
      ) : initials(user.displayName)}
    </span>
  );
}

function ContactList({ contacts, revealed = false }) {
  if (!contacts.length) {
    return <p className="admin-muted">{revealed ? 'Chưa có liên hệ.' : 'Chưa có liên hệ đã xác minh.'}</p>;
  }
  return (
    <ul className="admin-contact-list">
      {contacts.map((contact, index) => {
        const email = contact.channel === 'EMAIL';
        return (
          <li key={`${contact.channel}-${index}`}>
            <span>
              {email ? 'Email' : 'Số điện thoại'}
              {revealed && !contact.verified && <small>Chưa xác minh</small>}
            </span>
            <strong>{revealed
              ? <a href={`${email ? 'mailto' : 'tel'}:${contact.value}`}>{contact.value}</a>
              : contact.maskedValue}</strong>
          </li>
        );
      })}
    </ul>
  );
}

function RevealedContacts({ userId, request }) {
  const load = useCallback(
    ({ signal }) => request(`/users/${encodeURIComponent(userId)}/contacts`, { signal }),
    [request, userId]
  );
  const resource = useApiResource(load);
  if (resource.status === 'loading') return <p role="status">Đang tải liên hệ…</p>;
  if (resource.status === 'success' && Array.isArray(resource.data?.contacts)) {
    return <ContactList contacts={resource.data.contacts} revealed />;
  }
  return (
    <Notice state="error" title="Không tải được liên hệ"
      action={<Button variant="secondary" onClick={resource.retry}>Thử lại</Button>}>
      {apiErrorMessage({ status: resource.httpStatus, code: resource.code })}
    </Notice>
  );
}

function AccountContactDetails({ user, request }) {
  const [revealed, setRevealed] = useState(false);
  return (
    <div className="admin-detail-block">
      <div className="admin-detail-section-heading">
        <h3>Liên hệ</h3>
        <Button variant="secondary" onClick={() => setRevealed(value => !value)}>
          {revealed ? 'Ẩn liên hệ' : 'Hiện liên hệ'}
        </Button>
      </div>
      {revealed
        ? <RevealedContacts userId={user.id} request={request} />
        : <ContactList contacts={user.contacts ?? []} />}
    </div>
  );
}

function AccountDetail({
  resource,
  user,
  request,
  onClose,
  onDecision,
  onRoles,
  onNameSaved,
  actionsDisabled = false
}) {
  const [nameSaved, setNameSaved] = useState(false);
  const dismissNameSaved = useCallback(() => setNameSaved(false), []);
  function reloadAccount() {
    resource.retry();
    onNameSaved();
  }
  return (
    <Dialog open onClose={onClose} title="Chi tiết tài khoản" className="admin-account-detail-dialog">
      {resource.status === 'loading' || (resource.status === 'success' && !user) ? (
        <div className="admin-detail-skeleton" role="status">
          Đang tải chi tiết…
        </div>
      ) : null}
      {resource.status === 'forbidden' && (
        <Notice state="forbidden" title="Không có quyền xem">
          Yêu cầu này không được phép.
        </Notice>
      )}
      {['error', 'empty', 'pending'].includes(resource.status) && (
        <Notice
          state="error"
          title="Không tải được chi tiết"
          action={
            <Button variant="secondary" onClick={resource.retry}>
              Thử lại
            </Button>
          }
        >
          {apiErrorMessage({ status: resource.httpStatus, code: resource.code })}
        </Notice>
      )}
      {resource.status === 'success' && user && (
        <>
          <div className="admin-detail-person">
            <AccountAvatar user={user} size="detail" loadPhoto />
            <div>
              <h3>{user.displayName}</h3>
              <p>
                Mã tài khoản{' '}
                <span className="admin-numeric">
                  {user.id.slice(-8).toUpperCase()}
                </span>
              </p>
            </div>
          </div>
          <div className="admin-detail-block">
            <h3>Thông tin cá nhân</h3>
            <AdminAccountNameForm user={user} request={request} disabled={actionsDisabled}
              onEdit={dismissNameSaved} onReload={reloadAccount}
              onSaved={() => { setNameSaved(true); reloadAccount(); }} />
            <dl className="admin-dates">
              <div><dt>Ngày sinh</dt><dd>{user.birthDate?.split('-').reverse().join('/') || 'Chưa cập nhật'}</dd></div>
              <div><dt>Giới tính</dt><dd>{GENDER_LABELS[user.gender] ?? 'Chưa cập nhật'}</dd></div>
              <div><dt>Vai trò</dt><dd><RoleList roles={user.roles} /></dd></div>
              <div><dt>Trạng thái</dt><dd><StatePill state={user.state} /></dd></div>
            </dl>
          </div>
          <AccountContactDetails user={user} request={request} />
          <div className="admin-detail-block">
            <span className="admin-eyebrow">THỜI GIAN</span>
            <dl className="admin-dates">
              <div>
                <dt>Tham gia</dt>
                <dd>{accountDate(user.createdAt)}</dd>
              </div>
              <div>
                <dt>Cập nhật</dt>
                <dd>{accountDate(user.updatedAt)}</dd>
              </div>
            </dl>
          </div>
          {onRoles && <Button variant="secondary" className="admin-detail-action" disabled={actionsDisabled} onClick={() => onRoles(user)}>Đổi vai trò</Button>}
          {canManageLock(user) && user.state === 'ACTIVE' && (
            <Button
              variant="danger"
              className="admin-detail-action"
              disabled={actionsDisabled}
              onClick={() => onDecision('LOCK', user)}
            >
              Khóa tài khoản
            </Button>
          )}
          {canManageLock(user) && user.state === 'LOCKED' && (
            <Button
              variant="secondary"
              className="admin-detail-action"
              disabled={actionsDisabled}
              onClick={() => onDecision('UNLOCK', user)}
            >
              Mở khóa tài khoản
            </Button>
          )}
          {user.state === 'SUSPENDED' && (
            <p className="admin-muted">
              Tài khoản tạm ngưng cần được xử lý theo quy trình riêng.
            </p>
          )}
        </>
      )}
      <Toast message={nameSaved ? 'Đã lưu thay đổi.' : ''} onClose={dismissNameSaved} />
    </Dialog>
  );
}

export function AdminUsersPage({ apiRequest, embedded = false }) {
  const session = useSession();
  const MainContent = embedded ? 'section' : 'main';
  const mainRef = useRef(null);
  const detailOpenerRef = useRef(null);
  const detailFocusFrameRef = useRef(null);
  const detailFocusCleanupRef = useRef(null);
  const decisionFeedbackRef = useRef(null);
  const cancelDetailFocusRestore = useCallback(() => {
    if (detailFocusFrameRef.current !== null) {
      window.cancelAnimationFrame(detailFocusFrameRef.current);
      detailFocusFrameRef.current = null;
    }
    detailFocusCleanupRef.current?.();
    detailFocusCleanupRef.current = null;
  }, []);
  useEffect(() => {
    mainRef.current?.focus({ preventScroll: true });
    return cancelDetailFocusRestore;
  }, [cancelDetailFocusRestore]);
  const request = useMemo(
    () =>
      apiRequest ??
      createApiClient({
        getCsrfToken: session.getCsrfToken,
        onUnauthorized: session.invalidate
      }),
    [apiRequest, session.getCsrfToken, session.invalidate]
  );
  const [searchInput, setSearchInput] = useState('');
  const [filters, setFilters] = useState({ search: '', role: '', state: '' });
  const [cursor, setCursor] = useState('');
  const [cursorHistory, setCursorHistory] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [decision, setDecision] = useState(null);
  const [roleUser, setRoleUser] = useState(null);
  const [roleResult, setRoleResult] = useState('');
  const [createStaffOpen, setCreateStaffOpen] = useState(false);
  const [createdStaffName, setCreatedStaffName] = useState('');
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [commandPending, setCommandPending] = useState(false);
  const [commandError, setCommandError] = useState('');
  const [decisionResult, setDecisionResult] = useState(null);
  const [analyticsRevision, setAnalyticsRevision] = useState(0);
  const [decisionPending, setDecisionPending] = useState(null);
  const [logoutPending, setLogoutPending] = useState(false);
  const [logoutError, setLogoutError] = useState('');

  const listLoader = useCallback(
    ({ signal }) => {
      const params = new window.URLSearchParams({ limit: '20' });
      if (filters.search) params.set('search', filters.search);
      if (filters.role) params.set('role', filters.role);
      if (filters.state) params.set('state', filters.state);
      if (cursor) params.set('cursor', cursor);
      return request(`/users?${params.toString()}`, { signal });
    },
    [request, filters, cursor]
  );
  const list = useApiResource(listLoader);

  const detailLoader = useCallback(
    ({ signal }) =>
      selectedId
        ? request(`/users/${encodeURIComponent(selectedId)}`, { signal })
        : Promise.resolve({ data: null }),
    [request, selectedId]
  );
  const detail = useApiResource(detailLoader);
  const users = list.data?.users ?? [];
  const counts = list.data?.counts ?? null;
  const formatStateOption = (label, count) => (Number.isSafeInteger(count) ? `${label} (${count})` : label);
  const selectedUser = detail.data?.id === selectedId ? detail.data : null;
  const currentAdmin = session.user;

  function applyFilters(event) {
    event.preventDefault();
    cancelDetailFocusRestore();
    setFilters({ ...filters, search: searchInput.trim() });
    setCursor('');
    setCursorHistory([]);
    setSelectedId('');
  }

  function changeFilter(key, value) {
    cancelDetailFocusRestore();
    const next = { ...filters, [key]: value };
    setFilters(next);
    setCursor('');
    setCursorHistory([]);
    setSelectedId('');
  }

  function openDecision(action, user) {
    cancelDetailFocusRestore();
    setDecision({ action, user });
    setReason('');
    setReasonError('');
    setCommandError('');
    setDecisionResult(null);
    setDecisionPending(null);
  }

  function openDetail(userId, opener = document.activeElement) {
    cancelDetailFocusRestore();
    detailOpenerRef.current = opener;
    setSelectedId(userId);
  }

  function closeDetail() {
    cancelDetailFocusRestore();
    setSelectedId('');
    const abortRestore = () => cancelDetailFocusRestore();
    document.addEventListener('pointerdown', abortRestore, true);
    document.addEventListener('keydown', abortRestore, true);
    document.addEventListener('focusin', abortRestore, true);
    detailFocusCleanupRef.current = () => {
      document.removeEventListener('pointerdown', abortRestore, true);
      document.removeEventListener('keydown', abortRestore, true);
      document.removeEventListener('focusin', abortRestore, true);
    };
    detailFocusFrameRef.current = window.requestAnimationFrame(() => {
      detailFocusFrameRef.current = null;
      detailFocusCleanupRef.current?.();
      detailFocusCleanupRef.current = null;
      const active = document.activeElement;
      if (active && active !== document.body && active.isConnected) return;
      const opener = detailOpenerRef.current;
      (opener?.isConnected ? opener : mainRef.current)?.focus({ preventScroll: true });
    });
  }

  useEffect(() => {
    if (!decisionPending && !decisionResult && !roleResult) return undefined;
    const frame = window.requestAnimationFrame(() => decisionFeedbackRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [decisionPending, decisionResult, roleResult]);

  async function confirmDecision(event) {
    event.preventDefault();
    if (!decision) return;
    if (reason.trim().length < 3) {
      setReasonError('Nhập lý do có ít nhất 3 ký tự.');
      return;
    }
    setCommandPending(true);
    setCommandError('');
    try {
      const response = await request(
        `/users/${encodeURIComponent(decision.user.id)}/lock-decisions`,
        {
          method: 'POST',
          body: {
            action: decision.action,
            expectedVersion: decision.user.version,
            reason: reason.trim()
          }
        }
      );
      if (response.pending || response.status === 202) {
        setDecisionPending(decision);
        setDecision(null);
        setSelectedId('');
        return;
      }
      const expectedState = decision.action === 'LOCK' ? 'LOCKED' : 'ACTIVE';
      if (response.data?.state !== expectedState) {
        const error = new Error(
          'Server response did not confirm the account state'
        );
        error.code = 'INVALID_RESPONSE';
        throw error;
      }
      setDecisionResult({
        displayName: decision.user.displayName,
        state: response.data?.state
      });
      setDecision(null);
      setSelectedId('');
      setAnalyticsRevision(value => value + 1);
      list.retry();
    } catch (error) {
      setCommandError(apiErrorMessage(error, true));
      if (error?.status === 401) session.invalidate();
    } finally {
      setCommandPending(false);
    }
  }

  async function logout() {
    setLogoutPending(true);
    setLogoutError('');
    try {
      await session.logout();
    } catch (error) {
      setLogoutError(
        error?.code === 'LOGOUT_NOT_AVAILABLE'
          ? 'Đăng xuất sẽ khả dụng khi luồng phiên và CSRF được tích hợp.'
          : apiErrorMessage(error, true)
      );
    } finally {
      setLogoutPending(false);
    }
  }

  const displayName = currentAdmin?.displayName ?? 'Quản trị viên';
  const actionsDisabled = Boolean(decisionPending) || commandPending;

  return (
    <div className={'admin-page' + (embedded ? ' admin-page--embedded' : '')}>
      <a className="admin-skip-link" href="#admin-main">
        Đến nội dung quản trị
      </a>
      {!embedded && <header className="admin-topbar">
        <Link
          to="/"
          className="admin-brand"
          aria-label="Paw World Care — Trang chủ"
        >
          <BrandLogo orientation="horizontal" alt="Paw World Care" />
          <span className="admin-brand-divider" aria-hidden="true" />
          <span className="admin-brand-label">TRUNG TÂM QUẢN TRỊ</span>
        </Link>
        <div className="admin-topbar-right">
          <span className="admin-secure-label">
            <span aria-hidden="true">●</span> Phiên quản trị
          </span>
          <AccountMenu
            user={currentAdmin}
            onLogout={logout}
            logoutPending={logoutPending}
            logoutError={logoutError}
          />
        </div>
      </header>}

      <div className="admin-frame">
        {!embedded && <aside className="admin-sidebar">
          <div className="admin-sidebar-heading">
            <span className="admin-eyebrow">KHÔNG GIAN LÀM VIỆC</span>
            <h2>Quản trị</h2>
          </div>
          <nav className="admin-navigation" aria-label="Điều hướng quản trị">
            <span className="admin-nav-section">TỔNG QUAN</span>
            <Link
              className="admin-nav-item"
              to="/admin/users"
              aria-current="page"
            >
              <span className="admin-nav-icon" aria-hidden="true">
                ⌂
              </span>
              <span>Quản lý tài khoản</span>
              <span className="admin-nav-arrow" aria-hidden="true">
                ›
              </span>
            </Link>
            <div className="admin-sidebar-note">
              <span className="admin-sidebar-note-mark" aria-hidden="true">
                ✦
              </span>
              <strong>Quyền quản trị</strong>
              <p>
                Các quyết định khóa tài khoản được ghi nhận cho mục đích kiểm
                tra.
              </p>
            </div>
          </nav>
          <div className="admin-sidebar-footer">
            <span className="admin-sidebar-paw" aria-hidden="true">
              ♡
            </span>
            <span>
              Chăm sóc tận tâm
              <br />
              <strong>Paw World Care</strong>
            </span>
          </div>
        </aside>}

        <MainContent
          className="admin-main"
          id="admin-main"
          aria-labelledby={embedded ? 'admin-users-title' : undefined}
          tabIndex={-1}
          ref={mainRef}
        >
          <div className="admin-content">
            <section className="admin-page-heading">
              <div>
                <span className="admin-eyebrow">QUẢN LÝ HỆ THỐNG</span>
                <h1 id="admin-users-title">Quản lý tài khoản</h1>
                <p>
                  Tìm kiếm, xem thông tin đã bảo vệ và quản lý trạng thái tài
                  khoản.
                </p>
              </div>
              <div className="admin-heading-art" aria-hidden="true">
                <span>♧</span>
                <i>✦</i>
              </div>
            </section>

            {embedded && <WorkspaceAnalytics key={analyticsRevision} kind="users" />}
            {(createdStaffName || roleResult || decisionResult?.state || decisionPending) && (
              <div ref={decisionFeedbackRef} tabIndex={-1}>
                {createdStaffName && (
                  <Notice state="success" title="Đã tạo tài khoản nhân viên">
                    Tài khoản cho {createdStaffName} đã được tạo với email và số điện thoại chờ xác nhận qua OTP.
                  </Notice>
                )}
                {roleResult && <Notice state="success" title="Đã cập nhật vai trò">Máy chủ đã xác nhận thay đổi vai trò cho {roleResult}. Các phiên cũ của tài khoản đã bị thu hồi.</Notice>}
                {decisionResult?.state && (
                  <Notice
                    state="success"
                    title={
                      decisionResult.state === 'LOCKED'
                        ? 'Đã khóa tài khoản'
                        : 'Đã mở khóa tài khoản'
                    }
                  >
                    Máy chủ đã xác nhận cập nhật trạng thái cho{' '}
                    {decisionResult.displayName}.
                  </Notice>
                )}
                {decisionPending && (
                  <Notice
                    state="pending"
                    title="Đang chờ kết quả quyết định"
                    action={
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setDecisionPending(null);
                          list.retry();
                          if (selectedId) detail.retry();
                        }}
                      >
                        Tải lại trạng thái
                      </Button>
                    }
                  >
                    Máy chủ chưa xác nhận thay đổi cho{' '}
                    {decisionPending.user.displayName}. Hãy tải lại trạng thái trước
                    khi gửi thao tác khác.
                  </Notice>
                )}
              </div>
            )}
            {commandError && !decision && (
              <Notice
                state="error"
                title="Thao tác chưa được xác nhận"
                action={
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setCommandError('');
                      list.retry();
                    }}
                  >
                    Tải lại danh sách
                  </Button>
                }
              >
                {commandError}
              </Notice>
            )}

            <div className="admin-management-grid">
              <section
                className="admin-panel admin-list-panel"
                aria-labelledby="accounts-title"
              >
                <div className="admin-panel-heading">
                  <div>
                    <span className="admin-eyebrow">DANH BẠ</span>
                    <h2 id="accounts-title">Tài khoản người dùng</h2>
                  </div>
                  <div className="workspace-heading-actions">
                    <span className="admin-page-count">
                      {list.status === 'success'
                        ? `${users.length} tài khoản trên trang`
                        : 'Danh sách tài khoản'}
                    </span>
                    <Button onClick={() => { setCreatedStaffName(''); setCreateStaffOpen(true); }}>
                      <UserPlus size={16} aria-hidden="true" />+ Tạo tài khoản nhân viên
                    </Button>
                  </div>
                </div>
                <form className="admin-filters" onSubmit={applyFilters}>
                  <div className="admin-search-field">
                    <Input
                      label="Tìm tài khoản"
                      type="search"
                      value={searchInput}
                      onChange={(event) => setSearchInput(event.target.value)}
                      placeholder="Tên người dùng"
                      autoComplete="off"
                    />
                    <span className="admin-search-glyph" aria-hidden="true">
                      ⌕
                    </span>
                  </div>
                  <Select
                    label="Vai trò"
                    value={filters.role}
                    onChange={(event) =>
                      changeFilter('role', event.target.value)
                    }
                  >
                    <option value="">Tất cả vai trò</option>
                    <option value="CUSTOMER">Khách hàng</option>
                    <option value="PET_SITTER">Pet sitter</option>
                    <option value="STAFF">Nhân viên</option>
                    <option value="SALE_STAFF">Nhân viên bán hàng</option>
                    <option value="ADMIN">Quản trị viên</option>
                  </Select>
                  <Select
                    label="Trạng thái"
                    value={filters.state}
                    onChange={(event) =>
                      changeFilter('state', event.target.value)
                    }
                  >
                    <option value="">{formatStateOption('Tất cả trạng thái', counts?.all)}</option>
                    <option value="ACTIVE">{formatStateOption('Đang hoạt động', counts?.active)}</option>
                    <option value="LOCKED">{formatStateOption('Đã khóa', counts?.locked)}</option>
                    <option value="SUSPENDED">{formatStateOption('Tạm ngưng', counts?.suspended)}</option>
                  </Select>
                  <Button type="submit" className="admin-filter-submit">
                    Tìm kiếm
                  </Button>
                </form>

                {list.status === 'loading' && (
                  <div
                    className="admin-list-loading"
                    role="status"
                    aria-label="Đang tải danh sách"
                  >
                    <span />
                    <span />
                    <span />
                    <span />
                  </div>
                )}
                {list.status === 'pending' && (
                  <Notice state="pending" title="Đang chờ máy chủ xác nhận">
                    Danh sách chưa có phản hồi hoàn tất.
                  </Notice>
                )}
                {list.status === 'forbidden' && (
                  <Notice state="forbidden" title="Không có quyền truy cập">
                    Chỉ quản trị viên được xem danh sách tài khoản.
                  </Notice>
                )}
                {list.status === 'error' && (
                  <Notice
                    state="error"
                    title="Không tải được danh sách"
                    action={
                      <Button variant="secondary" onClick={list.retry}>
                        Thử lại
                      </Button>
                    }
                  >
                    {apiErrorMessage({ code: list.code })}
                  </Notice>
                )}
                {(list.status === 'empty' ||
                  (list.status === 'success' && users.length === 0)) && (
                  <Notice
                    state="empty"
                    title="Chưa có tài khoản phù hợp"
                    action={
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setSearchInput('');
                          setFilters({ search: '', role: '', state: '' });
                          setCursor('');
                          setCursorHistory([]);
                        }}
                      >
                        Xóa bộ lọc
                      </Button>
                    }
                  >
                    Thử đổi từ khóa hoặc bộ lọc để tìm tài khoản.
                  </Notice>
                )}
                {list.status === 'success' && users.length > 0 && (
                  <>
                    <div className="admin-table-scroll" aria-busy="false">
                      <table className="admin-users-table">
                        <thead>
                          <tr>
                            <th scope="col">TÀI KHOẢN</th>
                            <th scope="col">VAI TRÒ</th>
                            <th scope="col">LIÊN HỆ</th>
                            <th scope="col">TRẠNG THÁI</th>
                            <th scope="col">
                              <span className="admin-visually-hidden">
                                Thao tác
                              </span>
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {users.map((user) => (
                            <tr
                              key={user.id}
                              className={
                                selectedId === user.id ? 'is-selected' : ''
                              }
                            >
                              <td data-label="Tài khoản">
                                <div className="admin-table-person">
                                  <button type="button" className="admin-table-avatar-button"
                                    aria-label={`Mở hồ sơ ${user.displayName}`} onClick={event => openDetail(user.id, event.currentTarget)}>
                                    <AccountAvatar user={user} size="table" loadPhoto={user.hasAvatar} lazy />
                                  </button>
                                  <span>
                                    <strong>{user.displayName}</strong>
                                    <small>
                                      Mã {user.id.slice(-8).toUpperCase()}
                                    </small>
                                  </span>
                                </div>
                              </td>
                              <td data-label="Vai trò">
                                <RoleList roles={user.roles} />
                              </td>
                              <td data-label="Liên hệ">
                                <div className="admin-table-contacts">
                                  {user.contacts.length ? (
                                    user.contacts.map((contact, index) => (
                                      <span key={`${contact.channel}-${index}`}>
                                        {contact.maskedValue}
                                      </span>
                                    ))
                                  ) : (
                                    <span className="admin-muted">Chưa có</span>
                                  )}
                                </div>
                              </td>
                              <td data-label="Trạng thái">
                                <StatePill state={user.state} />
                              </td>
                              <td data-label="Chi tiết">
                                {embedded ? <RowActionMenu label={`Thao tác ${user.displayName}`} actions={[
                                  { label: 'Xem chi tiết', icon: Eye, onClick: () => openDetail(user.id) },
                                  ...(user.id !== currentAdmin?.id ? [{ label: 'Đổi vai trò', icon: UserCog, disabled: actionsDisabled, onClick: () => { setRoleResult(''); setRoleUser(user); } }] : []),
                                  ...(canManageLock(user) && user.state === 'ACTIVE' ? [{ label: 'Khóa tài khoản', icon: LockKeyhole, disabled: actionsDisabled, onClick: () => openDecision('LOCK', user) }]
                                    : canManageLock(user) && user.state === 'LOCKED' ? [{ label: 'Mở khóa tài khoản', icon: UnlockKeyhole, disabled: actionsDisabled, onClick: () => openDecision('UNLOCK', user) }] : [])
                                ]} /> : <Button
                                  variant="ghost"
                                  className="admin-view-button"
                                  aria-label={`Xem chi tiết ${user.displayName}`}
                                  onClick={event => openDetail(user.id, event.currentTarget)}
                                >
                                  Chi tiết <span aria-hidden="true">›</span>
                                </Button>}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <CursorPagination page={cursorHistory.length + 1} label="người dùng" hasNext onFirst={() => { setCursor(''); setCursorHistory([]); }}
 onPrevious={() => {
                            const previous = [...cursorHistory];
                            setCursor(previous.pop() ?? '');
                            setCursorHistory(previous);
                          }} onNext={() => {
                            setCursorHistory((items) => [...items, cursor]);
                            setCursor(list.data.nextCursor);
                          }}
 previousDisabled={!cursorHistory.length || list.status === 'loading'} nextDisabled={!list.data?.nextCursor || list.status === 'loading'}
 previousLabel={"Trước"} nextLabel={"Tiếp theo"} />
                  </>
                )}
              </section>

            </div>
            {!embedded && <footer className="admin-page-footer">
              Paw World Care <span aria-hidden="true">·</span> Trung tâm quản
              trị
              <span className="admin-footer-version">
                Chỉ thông tin cần thiết được hiển thị
              </span>
            </footer>}
          </div>
        </MainContent>
      </div>

      {selectedId && <AccountDetail key={selectedId} resource={detail} user={selectedUser} request={request}
        onClose={closeDetail} onDecision={openDecision} onNameSaved={list.retry}
        onRoles={selectedUser?.id !== currentAdmin?.id ? user => { setRoleResult(''); setRoleUser(user); } : undefined}
        actionsDisabled={actionsDisabled} />}
      {createStaffOpen && <CreateStaffAccountDialog request={request}
        onClose={() => setCreateStaffOpen(false)}
        onCreated={account => {
          setCreateStaffOpen(false);
          setCreatedStaffName(account.displayName);
          setAnalyticsRevision(value => value + 1);
          list.retry();
        }} />}
      {roleUser && <UserRolesDialog key={roleUser.id + ':' + roleUser.version} user={roleUser} request={request}
        onClose={() => setRoleUser(null)} onReload={() => { setRoleUser(null); list.retry(); if (selectedId) detail.retry(); }}
        onChanged={user => {
          setRoleUser(null);
          setSelectedId('');
          setRoleResult(user.displayName);
          setAnalyticsRevision(value => value + 1);
          list.retry();
        }} />}
      <Dialog
        open={Boolean(decision)}
        onClose={() => {
          if (!commandPending) setDecision(null);
        }}
        intent={decision?.action === 'LOCK' ? 'destructive' : 'default'}
        dismissible={!commandPending}
        title={
          decision?.action === 'LOCK'
            ? 'Xác nhận khóa tài khoản'
            : 'Xác nhận mở khóa tài khoản'
        }
        description={
          decision?.action === 'LOCK'
            ? 'Người dùng sẽ bị đăng xuất khỏi tất cả phiên và không thể đăng nhập cho đến khi được mở khóa.'
            : 'Tài khoản sẽ có thể đăng nhập lại. Các phiên cũ vẫn bị thu hồi.'
        }
        footer={
          <>
            <Button
              variant="secondary"
              disabled={commandPending}
              onClick={() => setDecision(null)}
            >
              Hủy
            </Button>
            <Button
              form="admin-account-decision"
              type="submit"
              variant={decision?.action === 'LOCK' ? 'danger' : 'primary'}
              loading={commandPending}
              loadingLabel="Đang cập nhật…"
            >
              {decision?.action === 'LOCK'
                ? 'Khóa tài khoản'
                : 'Mở khóa tài khoản'}
            </Button>
          </>
        }
      >
        {decision && (
          <form
            id="admin-account-decision"
            className="admin-decision-form"
            onSubmit={confirmDecision}
          >
            <p className="admin-decision-user">
              <strong>{decision.user.displayName}</strong>
              <span>
                <StatePill state={decision.user.state} />
              </span>
            </p>
            <Input
              label="Lý do quyết định"
              value={reason}
              error={reasonError}
              onChange={(event) => {
                setReason(event.target.value);
                setReasonError('');
              }}
              minLength={3}
              maxLength={1000}
              required
              autoComplete="off"
              hint="Lý do sẽ được ghi cùng quyết định quản trị."
            />
            {commandError && (
              <Notice
                state="error"
                title="Chưa hoàn tất"
                action={
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setDecision(null);
                      list.retry();
                      if (selectedId) detail.retry();
                    }}
                  >
                    Tải lại trạng thái
                  </Button>
                }
              >
                {commandError}
              </Notice>
            )}
          </form>
        )}
      </Dialog>
    </div>
  );
}
