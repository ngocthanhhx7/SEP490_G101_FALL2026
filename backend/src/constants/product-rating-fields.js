// Shared vocabulary for Product Rating (R3 GBR-54, UC-97, UC-98, MSG184-MSG187).
export const PRODUCT_RATING_STATUSES = Object.freeze(['SHOWN', 'HIDDEN']);
export const PRODUCT_RATING_FILTER_STATUSES = Object.freeze(['ALL', 'SHOWN', 'HIDDEN']);
export const PRODUCT_RATING_ELIGIBLE_ORDER_STATUSES = Object.freeze(['DELIVERED', 'PICKED_UP']);
export const PRODUCT_RATING_WINDOW_DAYS = 30;
export const PRODUCT_RATING_WINDOW_MS = PRODUCT_RATING_WINDOW_DAYS * 86_400_000;

export const PRODUCT_RATING_LIMITS = Object.freeze({
  minStars: 1,
  maxStars: 5,
  commentMax: 500,
  hideReasonMax: 500,
  productSearchMax: 100,
  publicPageSize: 10,
  adminPageSize: 20,
  maxPageSize: 50
});
