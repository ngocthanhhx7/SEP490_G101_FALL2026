import { exact, number, fail } from './pet-care.validator.js';

export const CLOSURE_REASON_MAX_LENGTH = 1000;

// Staff must explain why a visit was closed without a check-out (GBR-24). The reason is free text.
export function visitClosureInput(value) {
  exact(value, ['expectedVersion', 'reason'], ['expectedVersion', 'reason']);
  number(value.expectedVersion, 0, 1000000, true);
  const reason = typeof value.reason === 'string' ? value.reason.trim() : '';
  if (!reason) fail('VALIDATION_FAILED', 'A reason is required to close a visit');
  if (reason.length > CLOSURE_REASON_MAX_LENGTH)
    fail('VALIDATION_FAILED', `The reason must be at most ${CLOSURE_REASON_MAX_LENGTH} characters`);
  return { expectedVersion: value.expectedVersion, reason };
}

export function visitClosureVerificationInput(value) {
  exact(value, ['expectedVersion', 'reason', 'outcome', 'evidenceReference', 'actualEndedAt', 'reportsComplete'],
    ['expectedVersion', 'outcome']);
  number(value.expectedVersion, 0, 1000000, true);
  if (!['SERVICE_PERFORMED', 'NO_SERVICE'].includes(value.outcome)) {
    fail('VALIDATION_FAILED', 'Valid outcome is required');
  }
  const base = { expectedVersion: value.expectedVersion, outcome: value.outcome };
  if (value.reason !== undefined) {
    const reason = typeof value.reason === 'string' ? value.reason.trim() : '';
    if (!reason) fail('VALIDATION_FAILED', 'A reason must not be blank');
    if (reason.length > CLOSURE_REASON_MAX_LENGTH) {
      fail('VALIDATION_FAILED', `The reason must be at most ${CLOSURE_REASON_MAX_LENGTH} characters`);
    }
    base.reason = reason;
  }
  if (value.evidenceReference !== undefined) {
    const evidenceReference = typeof value.evidenceReference === 'string' ? value.evidenceReference.trim() : '';
    if (!evidenceReference || evidenceReference.length > 160) {
      fail('VALIDATION_FAILED', 'Evidence reference must be between 1 and 160 characters');
    }
    base.evidenceReference = evidenceReference;
  }
  if (value.outcome === 'NO_SERVICE') {
    if (value.actualEndedAt !== undefined || value.reportsComplete !== undefined) {
      fail('VALIDATION_FAILED', 'No-service outcome has no worked time');
    }
    return base;
  }
  if (typeof value.actualEndedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value.actualEndedAt)
    || !Number.isFinite(Date.parse(value.actualEndedAt))) {
    fail('VALIDATION_FAILED', 'Verified actual end is required');
  }
  if (value.reportsComplete !== undefined && typeof value.reportsComplete !== 'boolean') {
    fail('VALIDATION_FAILED', 'Verified report status must be boolean');
  }
  return {
    ...base,
    actualEndedAt: new Date(value.actualEndedAt),
    reportsComplete: value.reportsComplete ?? false
  };
}
