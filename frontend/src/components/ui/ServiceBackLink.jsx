import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';

// Use the router's own history, never the browser's total history length:
// a fresh/direct entry may have an unrelated external page behind it.
export function ServiceBackLink({ fallback, className, header = false, state }) {
  const navigate = useNavigate();
  const location = useLocation();
  const source = location.state?.mobileBack;
  const fromList = typeof source === 'string' && /^\/services(?:\?[^#]*)?$/.test(source);
  const to = fromList ? source : fallback;
  return <Link to={to} replace state={fromList ? { restoreServiceScroll: true } : state}
    className={className} data-page-back={header ? undefined : true} aria-label="Quay lại"
    onClick={event => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
      const index = window.history.state?.idx;
      if (Number.isInteger(index) && index > 0) {
        event.preventDefault();
        navigate(-1);
      }
    }}>
    <ArrowLeft size={18} aria-hidden="true" />{!header && 'Quay lại'}
  </Link>;
}
