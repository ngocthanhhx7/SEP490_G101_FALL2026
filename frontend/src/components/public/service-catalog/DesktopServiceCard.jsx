import { useId } from 'react';
import { Link } from 'react-router-dom';
import { Clock3, MapPin, PawPrint } from 'lucide-react';
import { MISSING_HOME_DURATION_MESSAGE, bookingActions, isMissingHomeDuration, isShopGrooming } from '../../../utils/shop-grooming.js';
import { BookingCTA } from './BookingCTA.jsx';
import { ServicePrice } from './ServicePrice.jsx';
import { ServiceThumbnail } from './ServiceThumbnail.jsx';
import {
  formatLocationsSummary,
  formatSpeciesSummary,
  serviceDetailPath
} from './service-catalog-helpers.js';

export function DesktopServiceCard({
  service,
  linkState,
  onNavigate,
  activeMethodServiceId,
  onOpenMethods
}) {
  const titleId = useId();
  const detailPath = serviceDetailPath(service.id);
  const species = formatSpeciesSummary(service.species);
  const category = service.details?.category;
  const locationText = formatLocationsSummary(service.details?.locations);
  const durationMinutes = service.details?.durationMinutes;
  const durationText = durationMinutes > 0 ? `${durationMinutes} phút` : '';
  const actions = bookingActions(service, 'Đặt lịch');
  const isClosedShop = service.groomingBookingEnabled === false && isShopGrooming(service);
  const missingHomeDuration = isMissingHomeDuration(service);
  const statusNote =
    actions.length === 0
      ? isClosedShop
        ? 'Đặt lịch tại cửa hàng chưa mở'
        : missingHomeDuration
          ? MISSING_HOME_DURATION_MESSAGE
          : 'Chưa mở đặt lịch trực tuyến'
      : isClosedShop
        ? 'Đặt lịch tại cửa hàng chưa mở · hỗ trợ tại nhà'
        : '';

  return (
    <article className="pwc-svc-card pwc-svc-card--desktop" aria-labelledby={titleId}>
      <div className="pwc-svc-card__media">
        <Link to={detailPath} state={linkState} tabIndex={-1} onClick={onNavigate}>
          <ServiceThumbnail service={service} width={720} height={450} eager />
        </Link>
        {category && <span className="pwc-svc-card__category">{category}</span>}
      </div>

      <div className="pwc-svc-card__body">
        <h3 id={titleId} className="pwc-svc-card__title">
          <Link to={detailPath} state={linkState} onClick={onNavigate}>
            {service.name}
          </Link>
        </h3>

        {species && (
          <p className="pwc-svc-card__species">
            <PawPrint size={14} aria-hidden="true" />
            <span>{species}</span>
          </p>
        )}

        {service.description && (
          <p className="pwc-svc-card__desc">{service.description}</p>
        )}

        {(locationText || durationText || statusNote) && (
          <div className="pwc-svc-card__meta">
            {(locationText || durationText) && (
              <div className="pwc-svc-card__facts">
                {locationText && (
                  <span>
                    <MapPin size={14} aria-hidden="true" />
                    <span>{locationText}</span>
                  </span>
                )}
                {durationText && (
                  <span>
                    <Clock3 size={14} aria-hidden="true" />
                    <span>{durationText}</span>
                  </span>
                )}
              </div>
            )}
            {statusNote && <p className="pwc-svc-card__status">{statusNote}</p>}
          </div>
        )}
      </div>

      <div className="pwc-svc-card__footer">
        <ServicePrice price={service.price} variant="desktop" />
        <BookingCTA
          service={service}
          titleId={titleId}
          linkState={linkState}
          onNavigate={onNavigate}
          isMethodOpen={activeMethodServiceId === service.id}
          onOpenMethods={onOpenMethods}
        />
      </div>
    </article>
  );
}
