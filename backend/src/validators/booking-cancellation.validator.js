import { AppError } from '../utils/app-error.js';
import { exact, fail, id, number } from './pet-care.validator.js';

export const CANCELLATION_REASON_OPTIONS = Object.freeze([
  'Thay đổi kế hoạch',
  'Thú cưng có vấn đề sức khỏe',
  'Đặt nhầm ngày hoặc giờ',
  'Lý do khác'
]);

export const STAFF_CANCELLATION_REASONS = Object.freeze([
  'NO_SITTER_12H',
  'NO_SITTER_URGENT',
  'SITTER_NO_SHOW_30M',
  'CANNOT_ENTER_CUSTOMER_FAULT',
  'CANNOT_ENTER_NOT_CUSTOMER_FAULT'
]);

export const STAFF_CANCELLATION_REASON_LABELS = Object.freeze({
  NO_SITTER_12H: 'Chưa có người chăm sóc, còn dưới 12 giờ đến giờ bắt đầu',
  NO_SITTER_URGENT: 'Chưa có người chăm sóc cho buổi đặt gấp',
  SITTER_NO_SHOW_30M: 'Người chăm sóc chưa đến sau giờ bắt đầu 30 phút',
  CANNOT_ENTER_CUSTOMER_FAULT: 'Không vào được nhà – lỗi của khách',
  CANNOT_ENTER_NOT_CUSTOMER_FAULT: 'Không vào được nhà – không phải lỗi của khách'
});

const STAFF_CANCELLABLE_STATES = new Set(['SCHEDULED', 'OFFERED', 'ASSIGNED']);
const NO_SITTER_12H_WINDOW_MS = 12 * 60 * 60 * 1000;
const URGENT_LEAD_MS = 24 * 60 * 60 * 1000;
const NO_SHOW_GRACE_MS = 30 * 60 * 1000;
const CONTROL_CHARS = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u;

function toTimeMs(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return Date.parse(value);
  return NaN;
}

export function eligibleStaffCancelReasons({ visit, booking = null, incident = null, now = Date.now() }) {
  if (!visit || !STAFF_CANCELLABLE_STATES.has(visit.state) || visit.checkInAt) return [];
  if (incident) {
    const visitId = String(visit._id ?? visit.id ?? '');
    const incidentVisitId = String(incident.visitId ?? '');
    const category = incident.category ?? incident.type;
    if (
      incident.kind !== 'INCIDENT' ||
      category !== 'ACCESS' ||
      !visitId ||
      incidentVisitId !== visitId ||
      ['RESOLVED', 'CLOSED'].includes(incident.state)
    ) {
      return [];
    }
    return ['CANNOT_ENTER_CUSTOMER_FAULT', 'CANNOT_ENTER_NOT_CUSTOMER_FAULT'];
  }

  const nowMs = toTimeMs(now);
  const startMs = toTimeMs(visit.startAt);
  if (!Number.isFinite(nowMs) || !Number.isFinite(startMs)) return [];

  const reasons = [];
  if (['SCHEDULED', 'OFFERED'].includes(visit.state) && !visit.sitterId) {
    if (startMs - nowMs < NO_SITTER_12H_WINDOW_MS) {
      reasons.push('NO_SITTER_12H');
    }
    const bookedMs = toTimeMs(booking?.checkoutSnapshot?.consentAt ?? booking?.createdAt ?? visit.createdAt);
    if (Number.isFinite(bookedMs) && startMs - bookedMs < URGENT_LEAD_MS) {
      reasons.push('NO_SITTER_URGENT');
    }
  }
  if (visit.state === 'ASSIGNED' && visit.sitterId && nowMs >= startMs + NO_SHOW_GRACE_MS) {
    reasons.push('SITTER_NO_SHOW_30M');
  }
  return reasons;
}

export function staffVisitCancellationInput(body) {
  exact(body, ['expectedVersion', 'reasonCode', 'customerMessage', 'incidentId'], ['expectedVersion', 'reasonCode', 'customerMessage']);
  const expectedVersion = number(body.expectedVersion, 0, Number.MAX_SAFE_INTEGER, true);
  if (!STAFF_CANCELLATION_REASONS.includes(body.reasonCode)) {
    fail('VALIDATION_FAILED', 'Invalid staff cancellation reason');
  }
  if (typeof body.customerMessage !== 'string' || body.customerMessage.length > 2000 || CONTROL_CHARS.test(body.customerMessage)) {
    fail('VALIDATION_FAILED', 'Customer message must be a valid string up to 2000 characters');
  }
  const customerMessage = body.customerMessage.trim();
  if (!customerMessage) {
    throw new AppError(422, 'VALIDATION_FAILED', 'This field is required.', {
      messageCode: 'MSG01',
      fieldErrors: { customerMessage: 'This field is required.' }
    });
  }
  let incidentId = null;
  if (body.incidentId !== undefined && body.incidentId !== null && body.incidentId !== '') {
    incidentId = id(body.incidentId);
  }
  return { expectedVersion, reasonCode: body.reasonCode, customerMessage, incidentId };
}

const SCOPES = new Set(['BOOKING', 'VISIT']);

function validateScopeAndVisit(body) {
  if (!SCOPES.has(body.scope)) fail('VALIDATION_FAILED', 'Cancellation scope must be BOOKING or VISIT');
  if (body.scope === 'VISIT') {
    id(body.visitId);
    return { scope: 'VISIT', visitId: body.visitId };
  }
  if (body.visitId !== undefined && body.visitId !== null) {
    fail('VALIDATION_FAILED', 'visitId is only allowed when scope is VISIT');
  }
  return { scope: 'BOOKING', visitId: null };
}

export function bookingCancellationPreviewInput(body) {
  exact(body, ['scope', 'visitId'], ['scope']);
  return validateScopeAndVisit(body);
}

export function bookingCancellationInput(body) {
  exact(body, ['scope', 'visitId', 'reason'], ['scope']);
  const base = validateScopeAndVisit(body);
  let reason = null;
  if (body.reason !== undefined && body.reason !== null) {
    if (typeof body.reason !== 'string' || body.reason.length > 500) {
      fail('VALIDATION_FAILED', 'Cancellation reason must be a string up to 500 characters');
    }
    const trimmed = body.reason.trim();
    reason = trimmed || null;
  }
  return { ...base, reason };
}

export function adminBookingRefundsQuery(query = {}) {
  const input = query && typeof query === 'object' ? query : {};
  let limit = 50;
  if (input.limit !== undefined && input.limit !== '') {
    const parsed = Number(input.limit);
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 100) {
      fail('VALIDATION_FAILED', 'limit must be an integer between 1 and 100');
    }
    limit = parsed;
  }
  let bookingId = null;
  if (input.bookingId !== undefined && input.bookingId !== '') {
    id(input.bookingId);
    bookingId = input.bookingId;
  }
  return { limit, bookingId };
}
