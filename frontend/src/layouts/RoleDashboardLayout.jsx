import { ProfileAvatar } from '../components/common/ProfileAvatar.jsx';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, Navigate, NavLink, useLocation, useNavigate, useOutlet } from 'react-router-dom';
import { AvatarMenu } from '../components/common/AvatarMenu.jsx';
import { Button } from '../components/ui/Button.jsx';
import { SiteBrandMark } from '../components/ui/SiteBrandMark.jsx';
import { Notice } from '../components/ui/Notice.jsx';
import { useSession } from '../contexts/SessionContext.jsx';
import { hasRole } from '../utils/role-access.js';
import {
  filterNavigationItems,
  findActiveGroupId,
  groupNavigationItems,
  isNavigationItemActive,
  isValidNavigationItem,
} from '../utils/navigation-search.js';
import {
  LayoutDashboard,
  Users,
  CalendarDays,
  Bell,
  Settings,
  UserRound,
  BriefcaseBusiness,
  MapPin,
  Wallet,
  ClipboardList,
  PawPrint,
  Menu,
  Building2,
  FileCheck,
  ShoppingBag,
  ShoppingCart,
  Package,
  Search,
  Star,
  X,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import { NotificationBell } from '../components/common/NotificationBell.jsx';
import { PublicHeader } from '../components/public/PublicHeader.jsx';
import { PublicFooter } from '../components/public/PublicFooter.jsx';
import '../styles/public-site.css';
import '../styles/workspaces.css';
import './role-dashboard-layout.css';
import './customer-account-layout.css';

function sidebarCollapseKey(role) {
  return `pwc.${String(role || 'admin').toLowerCase()}.sidebar.collapsed`;
}

const GROUP_ICONS = Object.freeze({
  dashboard: LayoutDashboard,
  services: PawPrint,
  operations: ClipboardList,
  quality: Star,
  people: Users,
  sales: ShoppingCart,
  inventory: Package,
  finance: Wallet,
  system: Settings,
});

function GroupIcon({ iconKey, size = 20 }) {
  const Icon = GROUP_ICONS[iconKey] ?? LayoutDashboard;
  return <Icon size={size} strokeWidth={1.85} aria-hidden="true" />;
}

function NavigationIcon({ to }) {
  const Icon = /notification/.test(to) ? Bell : /settings/.test(to) ? Settings : /users|sitters/.test(to) ? Users
    : /review|rating/.test(to) ? Star : /payroll|settlement/.test(to) ? Wallet : /services/.test(to) ? BriefcaseBusiness : /applications|profiles/.test(to) ? FileCheck
    : /product-orders/.test(to) ? ShoppingBag : /dispatch|invitations/.test(to) ? ClipboardList : /availability|bookings/.test(to) ? CalendarDays
    : /areas|addresses/.test(to) ? MapPin : /pets/.test(to) ? PawPrint : /account|profile/.test(to) ? UserRound : LayoutDashboard;
  return <Icon size={18} aria-hidden="true" />;
}

function readPersistedCollapse(role) {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(sidebarCollapseKey(role)) === 'true';
  } catch {
    return false;
  }
}

function writePersistedCollapse(role, collapsed) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(sidebarCollapseKey(role), collapsed ? 'true' : 'false');
  } catch {
    // Ignore storage unavailability in constrained browser modes.
  }
}

const ROLE_CONFIG = Object.freeze({
  CUSTOMER: {
    label: 'Khách hàng',
    workspace: 'Khu vực khách hàng',
    navigation: 'Điều hướng khách hàng',
    allows: ['CUSTOMER'],
  },
  PET_SITTER: {
    label: 'Người chăm sóc',
    workspace: 'Khu vực người chăm sóc',
    navigation: 'Điều hướng người chăm sóc',
    allows: ['PET_SITTER'],
  },
  STAFF: {
    label: 'Nhân viên',
    workspace: 'Khu vực nhân viên',
    navigation: 'Điều hướng nhân viên',
    allows: ['STAFF', 'ADMIN'],
  },
  SALE_STAFF: {
    label: 'Nhân viên bán hàng',
    workspace: 'Khu vực bán hàng',
    navigation: 'Điều hướng bán hàng',
    allows: ['SALE_STAFF'],
  },
  ADMIN: {
    label: 'Quản trị viên',
    workspace: 'Khu vực quản trị',
    navigation: 'Điều hướng quản trị',
    allows: ['ADMIN'],
  },
});

function StateScreen({ state, title, children, action }) {
  return <main className="pwc-role-shell-state">
    <Notice state={state} title={title} action={action}>{children}</Notice>
  </main>;
}

export function RoleDashboardLayout({
  role,
  navigationItems = [],
  notificationTo,
  collapsibleNavigation = false,
  searchableNavigation = false,
  children,
}) {
  const session = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const outlet = useOutlet();
  const mainRef = useRef(null);
  const sidebarRef = useRef(null);
  const mobileNavToggleRef = useRef(null);
  const navSearchInputRef = useRef(null);
  const requestFocusSearchRef = useRef(false);
  const navBaseId = useId();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() =>
    (collapsibleNavigation ? readPersistedCollapse(role) : false));
  const [navSearchQuery, setNavSearchQuery] = useState('');
  const [highlightedSearchIndex, setHighlightedSearchIndex] = useState(0);
  const [isMobile, setIsMobile] = useState(() => (
    typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(max-width: 48rem)').matches
  ));

  const config = ROLE_CONFIG[role];
  const canEnter = config && hasRole(session.user, role);
  const safeNavigationItems = useMemo(() => (
    Array.isArray(navigationItems) ? navigationItems.filter(isValidNavigationItem) : []
  ), [navigationItems]);
  const { standaloneItems, groups } = useMemo(
    () => groupNavigationItems(safeNavigationItems),
    [safeNavigationItems]
  );
  const activeGroupId = useMemo(
    () => findActiveGroupId(groups, location.pathname),
    [groups, location.pathname]
  );
  const [openGroupId, setOpenGroupId] = useState(() => (collapsibleNavigation ? activeGroupId : null));
  const previousPathnameRef = useRef(location.pathname);
  const previousActiveGroupRef = useRef(activeGroupId);

  const isCollapsedRail = collapsibleNavigation && !isMobile && sidebarCollapsed;
  const trimmedSearchQuery = searchableNavigation ? navSearchQuery.trim() : '';
  const searchResults = useMemo(() => (
    searchableNavigation && trimmedSearchQuery
      ? filterNavigationItems(safeNavigationItems, trimmedSearchQuery)
      : []
  ), [searchableNavigation, trimmedSearchQuery, safeNavigationItems]);

  useEffect(() => {
    if (!collapsibleNavigation) return;
    if (previousActiveGroupRef.current !== activeGroupId || previousPathnameRef.current !== location.pathname) {
      previousPathnameRef.current = location.pathname;
      previousActiveGroupRef.current = activeGroupId;
      setOpenGroupId(activeGroupId);
    }
  }, [collapsibleNavigation, activeGroupId, location.pathname]);

  useEffect(() => {
    setHighlightedSearchIndex(0);
  }, [trimmedSearchQuery]);

  useEffect(() => {
    if (requestFocusSearchRef.current && !isCollapsedRail) {
      requestFocusSearchRef.current = false;
      navSearchInputRef.current?.focus();
    }
  }, [isCollapsedRail]);

  useEffect(() => {
    mainRef.current?.focus({ preventScroll: true });
  }, [location.pathname, session.status]);

  useEffect(() => {
    setMobileNavOpen(false);
  }, [location.pathname, location.search, location.hash]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mediaQuery = window.matchMedia('(max-width: 48rem)');
    const handleChange = (event) => {
      setIsMobile(event.matches);
      if (!event.matches) setMobileNavOpen(false);
    };
    setIsMobile(mediaQuery.matches);
    if (mediaQuery.addEventListener) mediaQuery.addEventListener('change', handleChange);
    else mediaQuery.addListener?.(handleChange);
    return () => {
      if (mediaQuery.removeEventListener) mediaQuery.removeEventListener('change', handleChange);
      else mediaQuery.removeListener?.(handleChange);
    };
  }, []);

  useEffect(() => {
    if (!mobileNavOpen) return undefined;
    sidebarRef.current?.focus();

    function handlePointerDown(event) {
      if (!sidebarRef.current?.contains(event.target)
        && !mobileNavToggleRef.current?.contains(event.target)) {
        setMobileNavOpen(false);
      }
    }

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMobileNavOpen(false);
        mobileNavToggleRef.current?.focus();
      }
    }

    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [mobileNavOpen]);

  function toggleDesktopSidebar() {
    setSidebarCollapsed((previous) => {
      const next = !previous;
      writePersistedCollapse(role, next);
      return next;
    });
  }

  function handleExpandForSearch() {
    requestFocusSearchRef.current = true;
    setSidebarCollapsed(false);
    writePersistedCollapse(role, false);
  }

  function handleRailGroupClick(groupId) {
    setSidebarCollapsed(false);
    writePersistedCollapse(role, false);
    setOpenGroupId(groupId);
  }

  function handleAccordionToggle(groupId) {
    setOpenGroupId((current) => (current === groupId ? null : groupId));
  }

  function selectNavigationTarget() {
    setNavSearchQuery('');
    setMobileNavOpen(false);
  }

  function handleSearchKeyDown(event) {
    if (event.key === 'Escape' && navSearchQuery) {
      event.preventDefault();
      event.stopPropagation();
      setNavSearchQuery('');
      return;
    }
    if (!trimmedSearchQuery || searchResults.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlightedSearchIndex((index) => (index + 1) % searchResults.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlightedSearchIndex((index) => (index - 1 + searchResults.length) % searchResults.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = searchResults[highlightedSearchIndex] ?? searchResults[0];
      if (target) {
        selectNavigationTarget();
        navigate(target.to);
      }
    }
  }

  if (!config) {
    return <StateScreen state="forbidden" title="Khu vực không khả dụng">
      Vai trò này hiện không được hỗ trợ.
    </StateScreen>;
  }
  if (session.status === 'loading') {
    return <StateScreen state="loading" title="Đang kiểm tra phiên">Vui lòng chờ trong giây lát.</StateScreen>;
  }
  if (session.status === 'pending') {
    return <StateScreen state="pending" title="Đang chờ kết nối phiên">
      Khu vực tài khoản sẽ khả dụng sau khi đăng nhập được kết nối.
    </StateScreen>;
  }
  if (session.status === 'error') {
    return <StateScreen state="error" title="Không thể kiểm tra phiên"
      action={<Button onClick={session.refresh}>Thử lại</Button>}>
      Hãy thử lại sau khi kết nối phiên hoạt động trở lại.
    </StateScreen>;
  }
  if (session.status === 'guest') {
    if (session.reason === 'LOGGED_OUT') return <Navigate to="/" replace />;
    return <Navigate to="/sign-in" replace
      state={{ from: location.pathname + location.search }} />;
  }
  if (session.status !== 'authenticated' || !session.user) {
    return <StateScreen state="error" title="Phiên không hợp lệ">
      Không thể mở khu vực tài khoản với dữ liệu phiên hiện tại.
    </StateScreen>;
  }
  if (!canEnter) {
    return <StateScreen state="forbidden" title="Bạn không có quyền truy cập">
      Tài khoản hiện tại không có vai trò phù hợp với khu vực này.
    </StateScreen>;
  }

  const page = children ?? outlet;

  if (role === 'CUSTOMER') return <div className="pwc-public-root pwc-customer-account pwc-customer-typography">
    <a className="pwc-role-shell__skip" href="#pwc-role-main">Đến nội dung chính</a>
    <PublicHeader notificationTo={notificationTo} />
    <div className="pwc-customer-account__body">
      <aside ref={sidebarRef} tabIndex={-1} className="pwc-customer-account__sidebar" aria-label="Tài khoản khách hàng">
        <div className="pwc-customer-account__identity">
          <ProfileAvatar fallback={session.user.displayName?.[0] ?? 'PW'} />
          <div><strong>{session.user.displayName}</strong><Link to="/account/profile">Hồ sơ của tôi</Link></div>
        </div>
        <button ref={mobileNavToggleRef} className="pwc-customer-account__toggle" type="button" aria-expanded={mobileNavOpen}
          aria-controls="pwc-customer-navigation" onClick={() => setMobileNavOpen(open => !open)}>
          <Menu size={18} aria-hidden="true" />Menu tài khoản<span aria-hidden="true">{mobileNavOpen ? '−' : '+'}</span>
        </button>
        <nav id="pwc-customer-navigation" className="pwc-customer-account__navigation" data-open={mobileNavOpen}
          inert={isMobile && !mobileNavOpen ? true : undefined} aria-hidden={isMobile && !mobileNavOpen ? 'true' : undefined}
          aria-label={config.navigation}>
          {[...new Set(safeNavigationItems.map(item => item.group || 'Tài khoản của tôi'))].map(group => <div className="pwc-customer-account__group" key={group}>
            <h2>{group}</h2>{safeNavigationItems.filter(item => (item.group || 'Tài khoản của tôi') === group).map(item =>
              <NavLink key={item.to} to={item.to} end={item.end} onClick={() => setMobileNavOpen(false)}><NavigationIcon to={item.to} />{item.label}</NavLink>)}
          </div>)}
        </nav>
      </aside>
      <main id="pwc-role-main" className="pwc-customer-account__main" ref={mainRef} tabIndex={-1}>{page || <Notice state="empty" title="Chưa có trang trong khu vực này" />}</main>
    </div>
    <PublicFooter />
  </div>;

  function renderCollapsibleNavigation() {
    if (isCollapsedRail) {
      return (
        <nav className="pwc-role-shell__navigation pwc-role-shell__navigation--rail" aria-label={config.navigation}>
          {searchableNavigation && (
            <button
              type="button"
              className="pwc-role-shell__rail-btn"
              aria-label="Tìm tính năng quản lý"
              title="Tìm tính năng quản lý"
              data-tooltip="Tìm tính năng quản lý"
              onClick={handleExpandForSearch}
            >
              <Search size={20} strokeWidth={1.85} aria-hidden="true" />
            </button>
          )}
          {standaloneItems.map((item) => {
            const active = isNavigationItemActive(item, location.pathname);
            return (
              <NavLink
                key={item.key ?? item.to}
                to={item.to}
                end={item.end}
                title={item.label}
                aria-label={item.label}
                data-tooltip={item.label}
                className={'pwc-role-shell__rail-btn' + (active ? ' is-active' : '')}
                onClick={selectNavigationTarget}
              >
                <GroupIcon iconKey={item.icon || 'dashboard'} size={20} />
              </NavLink>
            );
          })}
          {groups.map((group) => {
            const isParentActive = activeGroupId === group.id;
            const isExpanded = openGroupId === group.id;
            return (
              <button
                key={group.id}
                type="button"
                className={'pwc-role-shell__rail-btn' + (isParentActive ? ' is-active-parent' : '')}
                aria-label={group.label}
                aria-expanded={isExpanded}
                title={group.label}
                data-tooltip={group.label}
                onClick={() => handleRailGroupClick(group.id)}
              >
                <GroupIcon iconKey={group.icon} size={20} />
              </button>
            );
          })}
        </nav>
      );
    }

    if (searchableNavigation && trimmedSearchQuery) {
      return (
        <nav className="pwc-role-shell__navigation pwc-role-shell__navigation--search" aria-label={config.navigation}>
          {searchResults.length > 0 ? (
            <div className="pwc-role-shell__search-results" role="region" aria-label="Kết quả tìm tính năng">
              <p className="pwc-role-shell__search-count">{searchResults.length} tính năng phù hợp</p>
              {searchResults.map((item, index) => {
                const active = isNavigationItemActive(item, location.pathname);
                const highlighted = index === highlightedSearchIndex;
                return (
                  <NavLink
                    key={item.key ?? item.to}
                    to={item.to}
                    end={item.end}
                    className={
                      'pwc-role-shell__search-link'
                      + (active ? ' is-active' : '')
                      + (highlighted ? ' is-highlighted' : '')
                    }
                    onClick={selectNavigationTarget}
                  >
                    <span className="pwc-role-shell__search-link-icon">
                      <GroupIcon iconKey={item.groupIcon || item.icon || 'dashboard'} size={17} />
                    </span>
                    <span className="pwc-role-shell__search-link-text">
                      <strong>{item.label}</strong>
                      <small>{item.standalone ? 'Trang chính' : item.group}</small>
                    </span>
                  </NavLink>
                );
              })}
            </div>
          ) : (
            <div className="pwc-role-shell__search-empty" role="status">
              <p>Không tìm thấy tính năng phù hợp.</p>
              <button
                type="button"
                className="pwc-role-shell__search-empty-reset"
                onClick={() => {
                  setNavSearchQuery('');
                  navSearchInputRef.current?.focus();
                }}
              >
                Xóa tìm kiếm
              </button>
            </div>
          )}
        </nav>
      );
    }

    return (
      <nav className="pwc-role-shell__navigation pwc-role-shell__navigation--collapsible" aria-label={config.navigation}>
        {standaloneItems.map((item) => (
          <NavLink
            key={item.key ?? item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              'pwc-role-shell__standalone-link' + (isActive ? ' is-active' : '')}
            onClick={selectNavigationTarget}
          >
            <GroupIcon iconKey={item.icon || 'dashboard'} size={20} />
            <span>{item.label}</span>
          </NavLink>
        ))}

        {groups.map((group) => {
          const isExpanded = openGroupId === group.id;
          const isParentActive = activeGroupId === group.id;
          const panelId = `${navBaseId}-group-${group.id}`;
          return (
            <section
              className={'pwc-role-shell__accordion-group' + (isExpanded ? ' is-expanded' : '')}
              key={group.id}
            >
              <h3 className="pwc-role-shell__group-heading">
                <button
                  type="button"
                  className={'pwc-role-shell__group-trigger' + (isParentActive ? ' is-active-parent' : '')}
                  aria-expanded={isExpanded}
                  aria-controls={panelId}
                  onClick={() => handleAccordionToggle(group.id)}
                >
                  <span className="pwc-role-shell__group-trigger-label">
                    <GroupIcon iconKey={group.icon} size={20} />
                    <span>{group.label}</span>
                  </span>
                  <ChevronRight size={16} className="pwc-role-shell__group-chevron" aria-hidden="true" />
                </button>
              </h3>
              <div id={panelId} className="pwc-role-shell__group-panel" hidden={!isExpanded}>
                {group.items.map((item) => (
                  <NavLink
                    key={item.key ?? item.to}
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) =>
                      'pwc-role-shell__child-link' + (isActive ? ' is-active' : '')}
                    onClick={selectNavigationTarget}
                  >
                    <span>{item.label}</span>
                  </NavLink>
                ))}
              </div>
            </section>
          );
        })}
      </nav>
    );
  }

  return <div
    className="pwc-role-shell pwc-workspace-shell"
    data-role={role}
    data-sidebar-collapsed={isCollapsedRail ? 'true' : undefined}
  >
    <a className="pwc-role-shell__skip" href="#pwc-role-main">Đến nội dung chính</a>
    <header className="pwc-role-shell__header">
      <div className="pwc-role-shell__header-start">
        <button ref={mobileNavToggleRef} className="pwc-role-shell__mobile-nav-toggle"
          type="button" aria-expanded={mobileNavOpen} aria-controls="pwc-role-sidebar"
          onClick={() => setMobileNavOpen((open) => !open)}>
          <Menu size={20} aria-hidden="true" />
          <span className="workspace-sr-only">{mobileNavOpen ? 'Đóng điều hướng' : 'Mở điều hướng'}</span>
        </button>
        <Link to="/" className="pwc-role-shell__brand" aria-label="Paw World Care — Trang chủ">
          <SiteBrandMark />
        </Link>
      </div>
      <div className="pwc-role-shell__header-actions">
        <NotificationBell to={notificationTo} />
        <AvatarMenu user={session.user} role={role}
          onLogout={async () => { await session.logout(); navigate('/', { replace: true }); }}
          notificationTo={notificationTo} />
      </div>
    </header>

    <div className="pwc-role-shell__body">
      {mobileNavOpen && <button className="pwc-role-shell__drawer-backdrop" type="button"
        tabIndex={-1} aria-label="Đóng lớp phủ điều hướng"
        onClick={() => {
          setMobileNavOpen(false);
          mobileNavToggleRef.current?.focus();
        }} />}
      <aside id="pwc-role-sidebar" ref={sidebarRef} tabIndex={-1}
        className="pwc-role-shell__sidebar" data-open={mobileNavOpen}
        inert={isMobile && !mobileNavOpen ? true : undefined}
        aria-hidden={isMobile && !mobileNavOpen ? 'true' : undefined}
        aria-label={config.navigation + ' — thanh bên'}>
        <div className="pwc-role-shell__sidebar-top">
          {!isCollapsedRail ? (
            <h2 className="pwc-role-shell__sidebar-title"><Building2 size={15} aria-hidden="true" />{config.label}</h2>
          ) : (
            <h2 className="workspace-sr-only">{config.label}</h2>
          )}
          {collapsibleNavigation && !isMobile && (
            <button
              type="button"
              className="pwc-role-shell__sidebar-top-toggle"
              aria-label={isCollapsedRail ? 'Mở rộng menu' : 'Thu gọn thanh điều hướng'}
              title={isCollapsedRail ? 'Mở rộng menu' : 'Thu gọn thanh điều hướng'}
              data-tooltip={isCollapsedRail ? 'Mở rộng menu' : undefined}
              onClick={toggleDesktopSidebar}
            >
              {isCollapsedRail ? <PanelLeftOpen size={18} aria-hidden="true" /> : <PanelLeftClose size={18} aria-hidden="true" />}
            </button>
          )}
        </div>

        {searchableNavigation && !isCollapsedRail && safeNavigationItems.length > 0 && (
          <div className="pwc-role-shell__nav-search">
            <Search size={16} className="pwc-role-shell__nav-search-icon" aria-hidden="true" />
            <input
              ref={navSearchInputRef}
              type="search"
              className="pwc-role-shell__nav-search-input"
              aria-label="Tìm tính năng quản lý"
              placeholder="Tìm tính năng quản lý..."
              value={navSearchQuery}
              onChange={(event) => setNavSearchQuery(event.target.value)}
              onKeyDown={handleSearchKeyDown}
            />
            {navSearchQuery && (
              <button
                type="button"
                className="pwc-role-shell__nav-search-clear"
                aria-label="Xóa từ khóa tìm kiếm"
                onClick={() => {
                  setNavSearchQuery('');
                  navSearchInputRef.current?.focus();
                }}
              >
                <X size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        {safeNavigationItems.length > 0
          ? (collapsibleNavigation
            ? renderCollapsibleNavigation()
            : <nav className="pwc-role-shell__navigation" aria-label={config.navigation}>
              {[...new Set(safeNavigationItems.map(item => item.group || 'Điều hướng'))].map(group => <section className="pwc-role-shell__nav-group" key={group}>
                <h3>{group}</h3>
                {safeNavigationItems.filter(item => (item.group || 'Điều hướng') === group).map((item) => <NavLink key={item.key ?? item.to}
                  to={item.to} end={item.end} className={({ isActive }) =>
                    'pwc-role-shell__nav-link' + (isActive ? ' is-active' : '')}
                  onClick={() => setMobileNavOpen(false)}>
                  <NavigationIcon to={item.to} />{item.label}
                </NavLink>)}
              </section>)}
            </nav>)
          : <p className="pwc-role-shell__navigation-empty" role="status">
            Chưa có trang điều hướng trong khu vực này.
          </p>}

        {collapsibleNavigation && !isMobile && !isCollapsedRail && (
          <div className="pwc-role-shell__sidebar-footer">
            <button
              type="button"
              className="pwc-role-shell__collapse-footer-btn"
              onClick={toggleDesktopSidebar}
            >
              <PanelLeftClose size={17} aria-hidden="true" />
              <span>Thu gọn menu</span>
            </button>
          </div>
        )}
      </aside>

      <main id="pwc-role-main" className="pwc-role-shell__main" tabIndex={-1} ref={mainRef}>
        {page || <Notice state="empty" title="Chưa có trang trong khu vực này">
          Trang phù hợp sẽ xuất hiện tại đây khi khả dụng.
        </Notice>}
      </main>
    </div>
    <footer className="pwc-role-shell__footer">
      Paw World Care <span aria-hidden="true">·</span> {config.label}
    </footer>
  </div>;
}

export function CustomerDashboardLayout(props) {
  return <RoleDashboardLayout {...props} role="CUSTOMER" />;
}

export function SitterDashboardLayout(props) {
  return <RoleDashboardLayout {...props} role="PET_SITTER" />;
}

export function StaffDashboardLayout(props) {
  return <RoleDashboardLayout {...props} role="STAFF" />;
}

export function AdminDashboardLayout(props) {
  return <RoleDashboardLayout {...props} role="ADMIN" />;
}
