import { Link } from 'react-router-dom';
import { Home, Store } from 'lucide-react';
import { Dialog } from '../../ui/index.js';
import { ServicePrice } from './ServicePrice.jsx';
import { BOOKING_METHOD_COPY, serviceDetailPath } from './service-catalog-helpers.js';

function MethodIcon({ kind }) {
  if (kind === 'SHOP') return <Store size={20} aria-hidden="true" />;
  return <Home size={20} aria-hidden="true" />;
}

export function BookingMethodSelector({
  service,
  actions = [],
  open = false,
  compact = false,
  linkState,
  onNavigate,
  onClose
}) {
  const className = compact
    ? 'pwc-svc-sheet pwc-svc-method-dialog'
    : 'pwc-svc-method-dialog';

  return (
    <Dialog
      open={open && Boolean(service) && actions.length > 1}
      onClose={onClose}
      title="Chọn hình thức đặt lịch"
      closeLabel="Đóng"
      className={className}
    >
      {compact && <div className="pwc-svc-sheet__handle" aria-hidden="true" />}
      {service && (
        <div className="pwc-svc-method-body">
          <div className="pwc-svc-method-summary">
            <p className="pwc-svc-method-service-name">{service.name}</p>
            <ServicePrice price={service.price} variant="compact" showLabel={false} />
          </div>
          <ul className="pwc-svc-method-list">
            {actions.map((action) => {
              const copy = BOOKING_METHOD_COPY[action.kind] || {
                title: action.label,
                description: 'Tiếp tục chọn thú cưng và lịch hẹn phù hợp.'
              };
              return (
                <li key={action.kind}>
                  <Link
                    className="pwc-svc-method-option"
                    to={action.to}
                    onClick={onClose}
                  >
                    <span className="pwc-svc-method-option__icon">
                      <MethodIcon kind={action.kind} />
                    </span>
                    <span className="pwc-svc-method-option__copy">
                      <strong>{copy.title}</strong>
                      <small>{copy.description}</small>
                    </span>
                    <span className="pwc-svc-method-option__action">Chọn</span>
                  </Link>
                </li>
              );
            })}
          </ul>
          <div className="pwc-svc-method-footer">
            <Link
              className="pwc-svc-method-detail-link"
              to={serviceDetailPath(service.id)}
              state={linkState}
              onClick={() => {
                onNavigate?.();
                onClose();
              }}
            >
              Xem chi tiết dịch vụ
            </Link>
          </div>
        </div>
      )}
    </Dialog>
  );
}
