// The same rule as the backend (`backend/src/utils/shop-grooming.js`): a shop grooming service offers FACILITY
// and sits in a grooming category, or offers FACILITY only without a category (Admin create form has no category).
// It is booked on the grooming page; only its home-visit part uses the general booking flow.
const SHOP_CATEGORIES = ['Vệ sinh', 'Làm đẹp'];
const SHOP_LABEL = 'Đặt lịch tại cửa hàng';
export const MISSING_HOME_DURATION_MESSAGE = 'Dịch vụ chưa cấu hình thời lượng mỗi buổi nên chưa thể đặt lịch.';

export const isShopGrooming = service => {
  const locations = Array.isArray(service?.details?.locations) ? service.details.locations : [];
  const category = typeof service?.details?.category === 'string' ? service.details.category.trim() : '';
  return (locations.includes('FACILITY') && SHOP_CATEGORIES.includes(category))
    || (locations.length === 1 && locations[0] === 'FACILITY' && !category);
};

export const isMissingHomeDuration = service =>
  service?.details?.durationMinutes === null
  && (service?.details?.locations ?? []).some(value => value === 'HOME' || value === 'OUTDOOR')
  && !['ngày', 'km'].includes(String(service?.price?.unitLabel ?? '').trim().toLowerCase());

// Places the general booking flow still offers: the shop is left to the grooming page for shop grooming services.
export const homeLocations = service => (service?.details?.locations ?? []).filter(value =>
  (value !== 'FACILITY' || !isShopGrooming(service))
  && (!isMissingHomeDuration(service) || value === 'FACILITY')
);
export const onlineLocations = service => homeLocations(service).filter(value => ['HOME', 'OUTDOOR', 'FACILITY'].includes(value));

export const canBookOnline = service => onlineLocations(service).length > 0;
export const isShopOnly = service => isShopGrooming(service) && homeLocations(service).length === 0;

export const groomingPath = service => '/grooming-booking?serviceId=' + encodeURIComponent(service.id);

export function bookingActions(service, homeLabel = 'Đặt dịch vụ này') {
  const actions = [];
  const shop = isShopGrooming(service);
  if (shop && service.groomingBookingEnabled !== false) actions.push({ kind: 'SHOP', to: groomingPath(service), label: SHOP_LABEL });
  if (canBookOnline(service)) actions.push({ kind: 'HOME', to: '/booking/' + encodeURIComponent(service.id), label: shop ? 'Đặt tại nhà' : homeLabel });
  return actions;
}
