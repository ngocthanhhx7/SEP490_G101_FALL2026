import { MobileAppShell } from '../layouts/MobileAppShell.jsx';
import { mobileRoute } from '../routes/mobile-route-metadata.js';
import { primaryRole } from '../utils/role-access.js';
import { useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { SessionProvider, useSession } from '../contexts/SessionContext.jsx';
import { usePhoneApp } from '../hooks/usePhoneApp.js';
import { NotificationProvider } from '../contexts/NotificationContext.jsx';
import { NotificationToast } from '../components/common/NotificationToast.jsx';
import { AppRoutes } from '../routes/AppRoutes.jsx';
import { AppErrorBoundary } from './AppErrorBoundary.jsx';
import { ProductCartProvider } from '../contexts/ProductCartContext.jsx';
import { PublicPolicyProvider } from '../contexts/PublicPolicyContext.jsx';
import { publicPolicyRouteElements as defaultPublicPolicyRouteElements } from '../routes/PublicPolicyRoutes.jsx';
import { StorefrontDirectoryProvider } from '../contexts/StorefrontDirectoryContext.jsx';
import { StorefrontSupport } from '../components/support/StorefrontSupport.jsx';
import '../styles/storefront.css';

export function App({
  sessionAdapter,
  publicPolicyRouteElements = defaultPublicPolicyRouteElements,
  registrationPolicies,
  loadPublicPolicies
}) {
  return (
    <AppErrorBoundary>
      <SessionProvider adapter={sessionAdapter} foreground>
        <NotificationProvider>
          <ProductCartProvider>
            <PublicPolicyProvider policies={registrationPolicies} loadPolicies={loadPublicPolicies}>
              <AppNavigation publicPolicyRouteElements={publicPolicyRouteElements} />
            </PublicPolicyProvider>
          </ProductCartProvider>
          <NotificationToast />
        </NotificationProvider>
      </SessionProvider>
    </AppErrorBoundary>
  );
}

function AppNavigation({ publicPolicyRouteElements }) {
  const compact = usePhoneApp();
  const { pathname, hash, state } = useLocation();
  const navigationType = useNavigationType();
  const previousPath = useRef(pathname);
  useLayoutEffect(() => {
    const changed = previousPath.current !== pathname;
    previousPath.current = pathname;
    // Leave history, anchors and explicit public focus/list restoration to their owners.
    if (!changed || navigationType === 'POP' || hash || state?.scrollToTop
      || state?.restoreServiceScroll || state?.restoreProductScroll) return;
    window.scrollTo(0, 0);
  }, [pathname, navigationType, hash, state]);
  const { user, status } = useSession();
  const role = primaryRole(user);
  const route = compact ? mobileRoute(pathname, role) : null;
  const identity = user ? user.id + ":" + role : "guest";
  const publicPath = pathname === '/' || /^\/(?:about|contact|services|products|service-areas|service-policies|policies|install)(?:\/|$)/.test(pathname);
  const customerPath = publicPath || /^\/(?:customer|account|booking|grooming-booking|cases|visits|sitters)(?:\/|$)/.test(pathname);
  const supportVisible = (status === 'guest' && publicPath)
    || (status === 'authenticated' && role === 'CUSTOMER' && customerPath);
  return <MobileAppShell key={identity} route={route} lookupRoute={mobileRoute}>
    <StorefrontDirectoryProvider enabled={supportVisible}>
      <AppRoutes publicPolicyRouteElements={publicPolicyRouteElements} phoneApp={Boolean(route)} />
      {supportVisible && <StorefrontSupport />}
    </StorefrontDirectoryProvider>
  </MobileAppShell>;
}
