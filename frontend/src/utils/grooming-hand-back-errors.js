import {
  GROOMING_HAND_BACK_ERROR_MESSAGES,
  GROOMING_HAND_BACK_FALLBACK_ERRORS,
  GROOMING_HAND_BACK_NOT_READY_ERRORS,
  GROOMING_HAND_BACK_PAYMENT_VALIDATION_ERROR,
  GROOMING_HAND_BACK_PETS_NOT_HANDED_BACK_ERRORS
} from '../constants/grooming-messages.js';

const DEFAULT_FALLBACK_ERROR = 'Không thể thực hiện thao tác lúc này. Vui lòng thử lại.';

export const GROOMING_HAND_BACK_ACTIONS = Object.freeze([
  'markPet',
  'cash',
  'createQr',
  'cancelQr',
  'close',
  'unpaid',
  'delivered'
]);

function fallbackFor(action) {
  return typeof action === 'string' && Object.hasOwn(GROOMING_HAND_BACK_FALLBACK_ERRORS, action)
    ? GROOMING_HAND_BACK_FALLBACK_ERRORS[action]
    : DEFAULT_FALLBACK_ERROR;
}

export function groomingHandBackErrorMessage(failure, action) {
  const fallback = fallbackFor(action);
  const code = typeof failure?.code === 'string' ? failure.code : '';
  const status = typeof failure?.status === 'number' ? failure.status : 0;

  if (code) {
    if (Object.hasOwn(GROOMING_HAND_BACK_ERROR_MESSAGES, code)) {
      return GROOMING_HAND_BACK_ERROR_MESSAGES[code];
    }
    if (code === 'GROOMING_PETS_NOT_HANDED_BACK') {
      return Object.hasOwn(GROOMING_HAND_BACK_PETS_NOT_HANDED_BACK_ERRORS, action)
        ? GROOMING_HAND_BACK_PETS_NOT_HANDED_BACK_ERRORS[action]
        : GROOMING_HAND_BACK_PETS_NOT_HANDED_BACK_ERRORS.close;
    }
    if (code === 'GROOMING_HAND_BACK_NOT_READY') {
      return Object.hasOwn(GROOMING_HAND_BACK_NOT_READY_ERRORS, action)
        ? GROOMING_HAND_BACK_NOT_READY_ERRORS[action]
        : fallback;
    }
    if (code === 'VALIDATION_FAILED') {
      return action === 'cash' || action === 'createQr'
        ? GROOMING_HAND_BACK_PAYMENT_VALIDATION_ERROR
        : fallback;
    }
  }

  if (!code || code === 'HTTP_ERROR') {
    if (status === 401) return GROOMING_HAND_BACK_ERROR_MESSAGES.UNAUTHENTICATED;
    if (status === 403) return GROOMING_HAND_BACK_ERROR_MESSAGES.FORBIDDEN;
    if (status === 404) return GROOMING_HAND_BACK_ERROR_MESSAGES.RESOURCE_NOT_FOUND;
    if (status === 422 && (action === 'cash' || action === 'createQr')) {
      return GROOMING_HAND_BACK_PAYMENT_VALIDATION_ERROR;
    }
  }

  return fallback;
}
