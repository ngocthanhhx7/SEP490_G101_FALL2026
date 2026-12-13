import { describe, expect, it } from '@jest/globals';
import { advanceDecisionInput, advanceInput } from '../../../src/validators/payroll.validator.js';

// R51 · Report 5.1 Round 2 of UC-75 input cases. The employee agrees in the form and the system makes the
// agreement reference, and an approval also needs a reason (Report 3 UC-75, GBR-46).
describe('SAL-IN-02 advanceInput', () => {
  const request = { amountVnd: 1000000, reason: ' Chi phí gia đình ', settlementPeriod: '2026-12', consentAccepted: true };
  it('SAL-IN-02-UTCID01 accepts salary advance request with valid amount, reason, settlement period, and consent', () => {
    expect(advanceInput(request)).toEqual({ ...request, reason: 'Chi phí gia đình' });
  });
  it('SAL-IN-02-UTCID06 rejects amount exceeding Number.MAX_SAFE_INTEGER', () => {
    expect(() => advanceInput({ ...request, amountVnd: Number.MAX_SAFE_INTEGER + 1 })).toThrow(expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' }));
  });
});
describe('SAL-IN-03 advanceDecisionInput', () => {
  it('SAL-IN-03-UTCID08 accepts approval decision with reason at max expectedVersion 1000000', () => {
    expect(advanceDecisionInput({ action: 'APPROVE', expectedVersion: 1000000, reason: ' Đủ điều kiện ' })).toEqual({ action: 'APPROVE', expectedVersion: 1000000, reason: 'Đủ điều kiện' });
  });
});
