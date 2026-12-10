import { AppError } from '../utils/app-error.js';
import {
  GROOMING_CHECKIN_MAX_PHOTOS, GROOMING_IDEMPOTENCY_KEY, GROOMING_MAX_PETS, GROOMING_PET_NOTE_PAGE_LIMIT
} from '../constants/grooming.js';

const OBJECT_ID = /^[0-9a-f]{24}$/i;
const PHOTO_ID = /^[0-9a-f]{64}$/i;
const RULE_CODE = /^[a-z0-9][a-z0-9_-]{0,79}$/i;
const BAD_CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;

function invalid(message, details) {
  throw new AppError(422, 'VALIDATION_FAILED', message, details);
}

function assertObject(value, message = 'Request body must be an object') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(message);
}

function assertAllowedKeys(obj, allowed, message = 'Unexpected request field') {
  if (Object.keys(obj).some(key => !allowed.includes(key))) invalid(message);
}

function parseOptionalVersion(value) {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || value < 0) invalid('Invalid expectedVersion');
  return value;
}

function parseRequiredVersion(value) {
  if (!Number.isSafeInteger(value) || value < 0) invalid('Invalid expectedVersion');
  return value;
}

function parseRequiredText(value, field, maxLen, message) {
  if (typeof value !== 'string' || !value.trim()) {
    invalid(message, { messageCode: 'MSG01', field });
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLen || BAD_CONTROL.test(trimmed)) {
    invalid(`Invalid ${field}`, { field });
  }
  return trimmed;
}

export function groomingPickedUpInput(body) {
  const value = body === undefined || body === null ? {} : body;
  assertObject(value, 'Invalid pickup request body');
  assertAllowedKeys(value, ['expectedVersion'], 'Invalid pickup request body');
  return { expectedVersion: parseOptionalVersion(value.expectedVersion) };
}

export function groomingCheckInInput(body) {
  assertObject(body, 'Invalid check-in request body');
  assertAllowedKeys(body, ['expectedVersion', 'pets', 'pickupTransportState'], 'Invalid check-in request body');
  const expectedVersion = parseRequiredVersion(body.expectedVersion);
  if (body.pickupTransportState !== undefined && !['NOT_DEPARTED', 'DEPARTED'].includes(body.pickupTransportState)) {
    invalid('Invalid pickupTransportState');
  }
  if (!Array.isArray(body.pets) || body.pets.length < 1 || body.pets.length > GROOMING_MAX_PETS) {
    invalid('Check-in must include at least one pet');
  }
  const seenPets = new Set();
  const pets = body.pets.map((entry, index) => {
    assertObject(entry, `Invalid check-in pet entry at index ${index}`);
    assertAllowedKeys(
      entry,
      [
        'petId', 'photoIds', 'condition', 'sitterId', 'surchargeRuleCode', 'surchargeRuleCodes',
        'surchargeConsent', 'surchargeRefusalReason', 'surchargeReason', 'surchargeConsentMethod'
      ],
      'Unexpected check-in pet field'
    );
    if (typeof entry.petId !== 'string' || !OBJECT_ID.test(entry.petId)) {
      invalid('Invalid petId');
    }
    if (seenPets.has(entry.petId)) invalid('Duplicate petId in check-in request');
    seenPets.add(entry.petId);

    let surchargeRuleCodes = [];
    if (entry.surchargeRuleCodes !== undefined) {
      if (!Array.isArray(entry.surchargeRuleCodes) || entry.surchargeRuleCodes.length > 10) {
        invalid('Invalid surchargeRuleCodes');
      }
      surchargeRuleCodes = entry.surchargeRuleCodes.map(code => {
        if (typeof code !== 'string' || !RULE_CODE.test(code.trim())) {
          invalid('Invalid surcharge rule code');
        }
        return code.trim();
      });
    }
    if (entry.surchargeRuleCode !== undefined && entry.surchargeRuleCode !== null && entry.surchargeRuleCode !== '') {
      if (typeof entry.surchargeRuleCode !== 'string' || !RULE_CODE.test(entry.surchargeRuleCode.trim())) {
        invalid('Invalid surcharge rule code');
      }
      surchargeRuleCodes.push(entry.surchargeRuleCode.trim());
    }
    surchargeRuleCodes = [...new Set(surchargeRuleCodes)];

    if (surchargeRuleCodes.length > 0 && typeof entry.surchargeConsent !== 'boolean') {
      invalid('Customer surcharge consent is required', { messageCode: 'MSG01', field: 'surchargeConsent', petId: entry.petId });
    }
    if (surchargeRuleCodes.length === 0 && entry.surchargeConsent !== undefined && entry.surchargeConsent !== null) {
      invalid('surchargeConsent requires a configured surcharge rule');
    }

    const refusedSurcharge = surchargeRuleCodes.length > 0 && entry.surchargeConsent === false;
    let surchargeRefusalReason = null;
    if (entry.surchargeRefusalReason !== undefined && entry.surchargeRefusalReason !== null && entry.surchargeRefusalReason !== '') {
      if (typeof entry.surchargeRefusalReason !== 'string' || entry.surchargeRefusalReason.trim().length > 1000
        || BAD_CONTROL.test(entry.surchargeRefusalReason)) {
        invalid('Invalid surchargeRefusalReason');
      }
      surchargeRefusalReason = entry.surchargeRefusalReason.trim();
    }
    let surchargeReason = null;
    if (entry.surchargeReason !== undefined && entry.surchargeReason !== null && entry.surchargeReason !== '') {
      if (typeof entry.surchargeReason !== 'string' || entry.surchargeReason.trim().length > 1000
        || BAD_CONTROL.test(entry.surchargeReason)) {
        invalid('Invalid surchargeReason', { field: 'surchargeReason', petId: entry.petId });
      }
      surchargeReason = entry.surchargeReason.trim();
    }
    const ALLOWED_CONSENT_METHODS = ['COUNTER_IN_PERSON', 'COUNTER_PAPER', 'PHONE_VERIFIED', 'CUSTOMER_ONLINE'];
    let surchargeConsentMethod = null;
    if (entry.surchargeConsentMethod !== undefined && entry.surchargeConsentMethod !== null && entry.surchargeConsentMethod !== '') {
      if (!ALLOWED_CONSENT_METHODS.includes(entry.surchargeConsentMethod)) {
        invalid('Invalid surchargeConsentMethod', { field: 'surchargeConsentMethod', petId: entry.petId });
      }
      surchargeConsentMethod = entry.surchargeConsentMethod;
    }

    if (refusedSurcharge) {
      return {
        petId: entry.petId,
        refusedSurcharge: true,
        surchargeRuleCodes,
        surchargeConsent: false,
        surchargeRefusalReason: surchargeRefusalReason || 'Khách không đồng ý phụ phí lúc check-in.',
        surchargeReason,
        surchargeConsentMethod: surchargeConsentMethod ?? 'COUNTER_IN_PERSON'
      };
    }

    if (!Array.isArray(entry.photoIds) || entry.photoIds.length < 1) {
      invalid('At least one check-in photo is required for each pet', { messageCode: 'MSG01', field: 'photoIds', petId: entry.petId });
    }
    if (entry.photoIds.length > GROOMING_CHECKIN_MAX_PHOTOS) {
      invalid('Too many check-in photos for one pet', { field: 'photoIds', petId: entry.petId });
    }
    const photoIds = [];
    const seenPhotos = new Set();
    for (const rawId of entry.photoIds) {
      if (typeof rawId !== 'string' || !PHOTO_ID.test(rawId)) {
        invalid('Invalid check-in photo ID', { field: 'photoIds', petId: entry.petId });
      }
      const normalized = rawId.toLowerCase();
      if (seenPhotos.has(normalized)) invalid('Duplicate check-in photo ID', { field: 'photoIds', petId: entry.petId });
      seenPhotos.add(normalized);
      photoIds.push(normalized);
    }

    const condition = parseRequiredText(entry.condition, 'condition', 2000, 'Check-in condition is required');
    if (typeof entry.sitterId !== 'string' || !OBJECT_ID.test(entry.sitterId)) {
      invalid('Assigned pet sitter is required', { messageCode: 'MSG01', field: 'sitterId', petId: entry.petId });
    }

    return {
      petId: entry.petId,
      refusedSurcharge: false,
      photoIds,
      condition,
      sitterId: entry.sitterId,
      surchargeRuleCodes,
      surchargeConsent: surchargeRuleCodes.length > 0 ? true : null,
      surchargeReason: surchargeRuleCodes.length > 0 ? surchargeReason : null,
      surchargeConsentMethod: surchargeRuleCodes.length > 0 ? (surchargeConsentMethod ?? 'COUNTER_IN_PERSON') : null
    };
  });
  return { expectedVersion, pets, pickupTransportState: body.pickupTransportState };
}

export function groomingSitterActionInput(body) {
  const value = body === undefined || body === null ? {} : body;
  assertObject(value, 'Invalid grooming work request body');
  assertAllowedKeys(value, ['expectedVersion'], 'Invalid grooming work request body');
  return { expectedVersion: parseOptionalVersion(value.expectedVersion) };
}

export function groomingStopPetInput(body) {
  assertObject(body, 'Invalid stop request body');
  assertAllowedKeys(body, ['reason', 'expectedVersion'], 'Invalid stop request body');
  return {
    reason: parseRequiredText(body.reason, 'reason', 1000, 'Stop reason is required'),
    expectedVersion: parseOptionalVersion(body.expectedVersion)
  };
}

function parseNoteKey(raw, field) {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') invalid(`Invalid ${field}`, { field });
  const trimmed = raw.trim();
  if (!GROOMING_IDEMPOTENCY_KEY.test(trimmed)) {
    invalid(`Invalid ${field}`, { field });
  }
  return trimmed;
}

export function groomingPetNoteInput(body, idempotencyHeader) {
  assertObject(body, 'Invalid pet note request body');
  assertAllowedKeys(body, ['note', 'clientNoteId'], 'Invalid pet note request body');
  const note = parseRequiredText(body.note, 'note', 1000, 'Pet profile note is required');
  const headerKey = parseNoteKey(idempotencyHeader, 'Idempotency-Key');
  const bodyKey = parseNoteKey(body.clientNoteId, 'clientNoteId');
  if (headerKey && bodyKey && headerKey !== bodyKey) {
    invalid('Idempotency-Key and clientNoteId must match', { field: 'clientNoteId' });
  }
  const clientNoteId = headerKey ?? bodyKey;
  if (!clientNoteId) {
    invalid('Idempotency-Key or clientNoteId of 8 to 200 characters is required', { field: 'clientNoteId' });
  }
  return { note, clientNoteId };
}

export function groomingPetNotesQueryInput(query = {}) {
  const value = query === undefined || query === null ? {} : query;
  assertObject(value, 'Invalid pet notes query');
  assertAllowedKeys(value, ['page', 'limit'], 'Unknown pet notes query parameter');
  let page = 1;
  if (value.page !== undefined && value.page !== '') {
    if (!/^\d+$/.test(String(value.page))) invalid('Invalid page', { field: 'page' });
    page = Number(value.page);
    if (!Number.isSafeInteger(page) || page < 1 || page > 10000) invalid('Invalid page', { field: 'page' });
  }
  let limit = GROOMING_PET_NOTE_PAGE_LIMIT;
  if (value.limit !== undefined && value.limit !== '') {
    if (!/^\d+$/.test(String(value.limit))) invalid('Invalid limit', { field: 'limit' });
    limit = Number(value.limit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > GROOMING_PET_NOTE_PAGE_LIMIT) {
      invalid('Invalid limit', { field: 'limit' });
    }
  }
  return { page, limit };
}

function parseOptionalMoney(value, field) {
  if (value === undefined || value === null) return undefined;
  if (!Number.isSafeInteger(value) || value < 0) {
    invalid(`Invalid ${field}`, { field });
  }
  return value;
}

function parseTipFields(body) {
  const tipVnd = parseOptionalMoney(body.tipVnd, 'tipVnd') ?? 0;
  let tipSitterId = null;
  if (body.tipSitterId !== undefined && body.tipSitterId !== null && body.tipSitterId !== '') {
    if (typeof body.tipSitterId !== 'string' || !OBJECT_ID.test(body.tipSitterId)) {
      invalid('Invalid tip sitter ID', { field: 'tipSitterId' });
    }
    tipSitterId = body.tipSitterId;
  }
  if (tipVnd > 0 && !tipSitterId) {
    invalid('Pet sitter is required when recording a tip', { messageCode: 'MSG01', field: 'tipSitterId' });
  }
  return { tipVnd, tipSitterId };
}

export function groomingCashPaymentInput(body) {
  assertObject(body, 'Invalid cash payment request body');
  assertAllowedKeys(body, ['expectedVersion', 'amountVnd', 'cashGivenVnd', 'tipVnd', 'tipSitterId'], 'Invalid cash payment request body');
  const expectedVersion = parseOptionalVersion(body.expectedVersion);
  const amountVnd = parseOptionalMoney(body.amountVnd, 'amountVnd');
  const cashGivenVnd = parseOptionalMoney(body.cashGivenVnd, 'cashGivenVnd');
  if (cashGivenVnd === undefined) {
    invalid('Cash received amount is required', { messageCode: 'MSG01', field: 'cashGivenVnd' });
  }
  const { tipVnd, tipSitterId } = parseTipFields(body);
  return { expectedVersion, amountVnd, cashGivenVnd, tipVnd, tipSitterId };
}

export function groomingVietQrPaymentInput(body) {
  const value = body === undefined || body === null ? {} : body;
  assertObject(value, 'Invalid VietQR payment request body');
  assertAllowedKeys(value, ['expectedVersion', 'amountVnd', 'tipVnd', 'tipSitterId'], 'Invalid VietQR payment request body');
  const expectedVersion = parseOptionalVersion(value.expectedVersion);
  const amountVnd = parseOptionalMoney(value.amountVnd, 'amountVnd');
  const { tipVnd, tipSitterId } = parseTipFields(value);
  return { expectedVersion, amountVnd, tipVnd, tipSitterId };
}

export function groomingPetHandBackInput(body) {
  const value = body === undefined || body === null ? {} : body;
  assertObject(value, 'Invalid pet hand-back request body');
  assertAllowedKeys(value, ['handedBack', 'expectedVersion'], 'Invalid pet hand-back request body');
  if (value.handedBack !== undefined && typeof value.handedBack !== 'boolean') {
    invalid('handedBack must be a boolean', { field: 'handedBack' });
  }
  return {
    handedBack: value.handedBack === undefined ? true : value.handedBack,
    expectedVersion: parseOptionalVersion(value.expectedVersion)
  };
}

export function groomingCompleteHandBackInput(body) {
  const value = body === undefined || body === null ? {} : body;
  assertObject(value, 'Invalid hand-back completion request body');
  assertAllowedKeys(value, ['expectedVersion', 'handedBackPetIds'], 'Invalid hand-back completion request body');
  let handedBackPetIds = null;
  if (value.handedBackPetIds !== undefined) {
    if (!Array.isArray(value.handedBackPetIds) || value.handedBackPetIds.length > 10) {
      invalid('Invalid handedBackPetIds list', { field: 'handedBackPetIds' });
    }
    handedBackPetIds = value.handedBackPetIds.map(id => {
      if (typeof id !== 'string' || !OBJECT_ID.test(id)) {
        invalid('Invalid pet ID in handedBackPetIds', { field: 'handedBackPetIds' });
      }
      return id;
    });
  }
  return {
    expectedVersion: parseOptionalVersion(value.expectedVersion),
    handedBackPetIds
  };
}

export function groomingHandBackUnpaidInput(body) {
  assertObject(body, 'Invalid unpaid hand-back request body');
  assertAllowedKeys(body, ['reason', 'expectedVersion', 'handedBackPetIds'], 'Invalid unpaid hand-back request body');
  const reason = parseRequiredText(body.reason, 'reason', 1000, 'Unpaid reason is required');
  let handedBackPetIds = null;
  if (body.handedBackPetIds !== undefined) {
    if (!Array.isArray(body.handedBackPetIds) || body.handedBackPetIds.length > 10) {
      invalid('Invalid handedBackPetIds list', { field: 'handedBackPetIds' });
    }
    handedBackPetIds = body.handedBackPetIds.map(id => {
      if (typeof id !== 'string' || !OBJECT_ID.test(id)) {
        invalid('Invalid pet ID in handedBackPetIds', { field: 'handedBackPetIds' });
      }
      return id;
    });
  }
  return {
    reason,
    expectedVersion: parseOptionalVersion(body.expectedVersion),
    handedBackPetIds
  };
}

export function groomingDeliveredInput(body) {
  const value = body === undefined || body === null ? {} : body;
  assertObject(value, 'Invalid delivery confirmation request body');
  assertAllowedKeys(value, ['expectedVersion'], 'Invalid delivery confirmation request body');
  return { expectedVersion: parseOptionalVersion(value.expectedVersion) };
}
