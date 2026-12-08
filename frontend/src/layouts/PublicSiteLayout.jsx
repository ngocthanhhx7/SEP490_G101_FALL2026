import '../styles/public-site.css';
import { useEffect, useRef } from 'react';
import { Navigate, Outlet, useLocation, useNavigationType } from 'react-router-dom';
import { useSession } from '../contexts/SessionContext.jsx';
import { primaryRole, roleLanding } from '../utils/role-access.js';
import { PublicFooter } from '../components/public/PublicFooter.jsx';
import { PublicHeader } from '../components/public/PublicHeader.jsx';

export function PublicSiteLayout({ policyReading = false, customerTypography = true }) {
  const session = useSession();
  const location = useLocation();
  const navigationType = useNavigationType();
  const main = useRef(null);

  useEffect(() => {
    if (navigationType === 'POP' || location.hash || !location.state?.scrollToTop) return;
    main.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [location.key, location.hash, location.state?.scrollToTop, navigationType]);

  useEffect(() => {
    if (location.hash) {
      let id = location.hash.slice(1);
      try {
        id = decodeURIComponent(id);
      } catch {
        /* Ignore malformed URL escapes. */
      }
      const target = document.getElementById(id);
      if (target) {
        target.scrollIntoView?.({ block: 'start' });
        return;
      }
    }
    main.current?.focus({ preventScroll: true });
  }, [location.pathname, location.hash]);

  useEffect(() => {
    if (location.pathname === '/' && session.status === 'guest' && session.reason === 'LOGGED_OUT') {
      session.clearReason?.();
    }
  }, [location.pathname, session]);

  const role = primaryRole(session.user);
  const sitterHelp = role === 'PET_SITTER' && /^\/(?:contact|policies(?:\/[^/]+){0,2})\/?$/.test(location.pathname);
  if (!policyReading && location.pathname !== '/sign-in' && !sitterHelp && session.status === 'authenticated' && primaryRole(session.user) && primaryRole(session.user) !== 'CUSTOMER') {
    return <Navigate to={roleLanding(session.user)} replace />;
  }
  const classes = ['pwc-public-root'];
  if (policyReading) classes.push('pwc-public-root--policy');
  if (customerTypography && (!role || role === 'CUSTOMER')) classes.push('pwc-customer-typography');
  return (
    <div className={classes.join(' ')}>
      <a className="pwc-skip-link" href="#pwc-public-main">
        Bỏ qua đến nội dung chính
      </a>
      <PublicHeader />
      <main
        className="pwc-public-main"
        id="pwc-public-main"
        tabIndex={-1}
        ref={main}
      >
        <Outlet />
      </main>
      <PublicFooter policyReading={policyReading} />
    </div>
  );
}
