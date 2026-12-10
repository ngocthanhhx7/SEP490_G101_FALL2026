export const SERVICE_PHOTO_LIMITS = Object.freeze({
  maxBytes: 5 * 1024 * 1024,
  maxPixels: 4_000_000,
  maxPhotos: 6,
  maxStoredBytes: 1024 * 1024
});

export const SERVICE_PHOTO_TYPES = Object.freeze([
  'image/jpeg',
  'image/png',
  'image/webp'
]);

export const SERVICE_PHOTO_ROLES = Object.freeze([
  'HERO',
  'GALLERY',
  'STEP_CHECK_IN',
  'STEP_EXECUTION',
  'STEP_CHECK_OUT'
]);
