import { Link } from 'react-router-dom';
import { bookingActions } from '../../../utils/shop-grooming.js';
import { serviceDetailPath } from './service-catalog-helpers.js';

export function BookingCTA({
  service,
  titleId,
  linkState,
  onNavigate,
  isMethodOpen = false,
  onOpenMethods
}) {
  const actions = bookingActions(service, 'Đặt lịch');

  if (actions.length === 0) {
    return (
      <Link
        className="pwc-svc-cta pwc-svc-cta--secondary"
        to={serviceDetailPath(service.id)}
        state={linkState}
        onClick={onNavigate}
        aria-describedby={titleId}
      >
        Xem chi tiết
      </Link>
    );
  }

  if (actions.length === 1) {
    return (
      <Link
        className="pwc-svc-cta pwc-svc-cta--primary"
        to={actions[0].to}
        aria-describedby={titleId}
      >
        Đặt lịch
      </Link>
    );
  }

  return (
    <button
      type="button"
      className="pwc-svc-cta pwc-svc-cta--primary"
      aria-haspopup="dialog"
      aria-expanded={isMethodOpen}
      aria-describedby={titleId}
      onClick={(event) => onOpenMethods?.(service, actions, event.currentTarget)}
    >
      Đặt lịch
    </button>
  );
}
