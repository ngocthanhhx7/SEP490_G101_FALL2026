import { useId } from 'react';
import { Link } from 'react-router-dom';
import { Clock3, MapPin } from 'lucide-react';
import { MISSING_HOME_DURATION_MESSAGE, bookingActions, isMissingHomeDuration, isShopGrooming } from '../../../utils/shop-grooming.js';
import { BookingCTA } from './BookingCTA.jsx';
import { ServicePrice } from './ServicePrice.jsx';
import { ServiceThumbnail } from './ServiceThumbnail.jsx';
import {
  formatLocationsSummary,
  formatSpeciesSummary,
  serviceDetailPath
} from './service-catalog-helpers.js';

export function MobileServiceCard({
  service,
  linkState,
  onNavigate,
  activeMethodServiceId,
  onOpenMethods
}) {
  const titleId = useId();
  const detailPath = serviceDetailPath(service.id);
  const category = service.details?.category;
  const species = formatSpeciesSummary(service.species);
  const durationMinutes = service.details?.durationMinutes;
  const durationText = durationMinutes > 0 ? `${durationMinutes} phút` : '';
  const speciesAndDuration = [species, durationText].filter(Boolean).join(' · ');
  const locationText = formatLocationsSummary(service.details?.locations);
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
        ? 'Tại cửa hàng chưa mở · đặt tại nhà'
        : '';

  return (
    <article className="pwc-svc-card pwc-svc-card--mobile" aria-labelledby={titleId}>
      <div className="pwc-svc-mcard__top">
        <Link
          className="pwc-svc-mcard__thumb"
          to={detailPath}
          state={linkState}
          tabIndex={-1}
          onClick={onNavigate}
        >
          <ServiceThumbnail service={service} width={192} height={192} eager />
        </Link>

        <div className="pwc-svc-mcard__info">
          {category && <span className="pwc-svc-mcard__category">{category}</span>}
          <h3 id={titleId} className="pwc-svc-mcard__title">
            <Link to={detailPath} state={linkState} onClick={onNavigate}>
              {service.name}
            </Link>
          </h3>
          {speciesAndDuration && (
            <p className="pwc-svc-mcard__line">
              {durationText && <Clock3 size={13} aria-hidden="true" />}
              <span>{speciesAndDuration}</span>
            </p>
          )}
          {locationText && (
            <p className="pwc-svc-mcard__line">
              <MapPin size={13} aria-hidden="true" />
              <span>{locationText}</span>
            </p>
          )}
          {statusNote && <p className="pwc-svc-card__status">{statusNote}</p>}
        </div>
      </div>

      {service.description && (
        <p className="pwc-svc-card__desc pwc-svc-mcard__desc">{service.description}</p>
      )}

      <div className="pwc-svc-mcard__bottom">
        <ServicePrice price={service.price} variant="mobile" />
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
