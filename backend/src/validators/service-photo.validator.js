import { AppError } from '../utils/app-error.js';
import {
  SERVICE_PHOTO_LIMITS,
  SERVICE_PHOTO_ROLES,
  SERVICE_PHOTO_TYPES
} from '../constants/service-photos.js';

export const invalidServicePhoto = () =>
  new AppError(
    422,
    'INVALID_SERVICE_PHOTO',
    'Use a valid JPEG, PNG or WebP image within the size and pixel limits'
  );

export function parseServicePhotoVersion(value) {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,9})$/.test(value)) {
    throw new AppError(422, 'VALIDATION_FAILED', 'A service photos version is required');
  }
  return Number(value);
}

export function parseServicePhotoIndex(value) {
  if (typeof value !== 'string' || !/^[0-5]$/.test(value)) {
    throw new AppError(422, 'VALIDATION_FAILED', 'Invalid photo index');
  }
  return Number(value);
}

export function parseServicePhotoDigest(value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Image not found');
  }
  return value;
}

export function parseServicePhotoRole(value) {
  if (value === undefined || value === '') return 'GALLERY';
  if (typeof value !== 'string' || !SERVICE_PHOTO_ROLES.includes(value)) {
    throw new AppError(422, 'VALIDATION_FAILED', 'Invalid service photo role');
  }
  return value;
}

export function parseServicePhotoAlt(value) {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string') {
    throw new AppError(422, 'VALIDATION_FAILED', 'Invalid photo alt text');
  }
  let decoded = value;
  if (value.includes('%')) {
    try {
      decoded = decodeURIComponent(value);
    } catch {
      throw new AppError(422, 'VALIDATION_FAILED', 'Invalid encoded photo alt text');
    }
  }
  const trimmed = decoded.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > 200) {
    throw new AppError(422, 'VALIDATION_FAILED', 'Photo alt text must be at most 200 characters');
  }
  return trimmed;
}

export function parseServicePhotoPosition(value) {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string') {
    throw new AppError(422, 'VALIDATION_FAILED', 'Invalid photo position');
  }
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (
    trimmed.length > 32 ||
    !/^(\d{1,3}%|left|right|center|top|bottom)(\s+(\d{1,3}%|left|right|center|top|bottom))?$/.test(trimmed)
  ) {
    throw new AppError(422, 'VALIDATION_FAILED', 'Invalid photo object-position value');
  }
  return trimmed;
}

export function validateServicePhotoBody(body, contentType) {
  if (
    !Buffer.isBuffer(body) ||
    !body.length ||
    body.length > SERVICE_PHOTO_LIMITS.maxBytes ||
    !SERVICE_PHOTO_TYPES.includes(contentType)
  ) {
    throw invalidServicePhoto();
  }
}
