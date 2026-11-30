import { SERVICE_LOCATION_LABELS } from '../../constants/service-locations.js';

export function ServiceFacts({ service }) {
  if (!service.details?.category) return null;
  return <p className="pwc-service-facts">
    <span>{service.details.category}</span>
    <span>{service.details.locations.map(x => SERVICE_LOCATION_LABELS[x]).join(' / ')}</span>
    {service.details.durationMinutes && <span>{service.details.durationMinutes} phút</span>}
  </p>;
}
