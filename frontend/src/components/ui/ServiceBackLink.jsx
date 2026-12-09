import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';

const LIST_PATTERN = /^\/(?:services|products)(?:\?[^#]*)?$/;

function restoreStateFor(source, fallbackState) {
  if (typeof source !== 'string') return fallbackState;
  if (/^\/products(?:\?[^#]*)?$/.test(source)) return { restoreProductScroll: true };
  if (/^\/services(?:\?[^#]*)?$/.test(source)) return { restoreServiceScroll: true };
  return fallbackState;
}

// Use the router's own history, never the browser's total history length:
// a fresh/direct entry may have an unrelated external page behind it.
export function ServiceBackLink({
  fallback,
  className,
  header = false,
  state,
  label = 'Quay lại',
  listPattern = LIST_PATTERN
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const source = location.state?.mobileBack;
  const fromList = typeof source === 'string' && listPattern.test(source);
  const to = fromList ? source : fallback;
  return <Link to={to} replace state={fromList ? restoreStateFor(source, state) : state}
    className={className} data-page-back={header ? undefined : true} aria-label={header ? 'Quay lại' : undefined}
    onClick={event => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
      const index = window.history.state?.idx;
      if (Number.isInteger(index) && index > 0) {
        event.preventDefault();
        navigate(-1);
      }
    }}>
    <ArrowLeft size={18} aria-hidden="true" />{!header && label}
  </Link>;
}

export const CatalogBackLink = ServiceBackLink;
