import { describe, expect, it } from '@jest/globals';
import { declineInput } from '../../../src/validators/employee-scheduling.validator.js';
import { groomingCheckInInput, groomingPetNotesQueryInput } from '../../../src/validators/grooming-staff.validator.js';
import { payrollPageInput } from '../../../src/validators/payroll.validator.js';

// R51 · UC-35 Accept or Decline Visit Offer, UC-59 Check In Pet at Shop, UC-75/76 advances and pay statements.
// Expected results come from Report 3 (III.11.1.1, III.22.2.1, GBR-12, GBR-40, GBR-43, MSG01).
const PET = 'a'.repeat(24), SECOND_PET = 'b'.repeat(24), SITTER = 'c'.repeat(24), OTHER_SITTER = 'd'.repeat(24);
const photo = number => String(number).padStart(64, '0');

describe('SHIFT-IN-07 declineInput', () => {
  it('SHIFT-IN-07-UTCID01 declines offer with listed reason code and optional note', () => {
    expect(declineInput({ expectedVersion: 2, reasonCode: 'ILLNESS', note: '  Tôi bị sốt  ' })).toEqual({ expectedVersion: 2, reasonCode: 'ILLNESS', note: 'Tôi bị sốt' });
  });
  it('SHIFT-IN-07-UTCID02 empty reason code returns required error per MSG01', () => {
    expect(() => declineInput({ expectedVersion: 2, reasonCode: '' })).toThrow(expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED', details: expect.objectContaining({ messageCode: 'MSG01' }) }));
  });
  it('SHIFT-IN-07-UTCID03 unlisted reason code is rejected', () => {
    expect(() => declineInput({ expectedVersion: 2, reasonCode: 'KHONG_THICH' })).toThrow(expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' }));
  });
  it('SHIFT-IN-07-UTCID04 optional note can be blank or omitted', () => {
    expect(declineInput({ expectedVersion: 0, reasonCode: 'OTHER', note: '   ' })).toEqual({ expectedVersion: 0, reasonCode: 'OTHER' });
  });
});

describe('GRM-IN-10 groomingCheckInInput', () => {
  const pet = (over = {}) => ({ petId: PET, photoIds: [photo(1)], condition: 'Lông rối nhẹ, độ khó vừa', sitterId: SITTER, ...over });
  const checkIn = (...pets) => groomingCheckInInput({ expectedVersion: 1, pets });
  it('GRM-IN-10-UTCID01 accepts two pets with photos, condition, and assigned sitters', () => {
    expect(checkIn(pet(), pet({ petId: SECOND_PET, sitterId: OTHER_SITTER })).pets).toEqual([
      expect.objectContaining({ petId: PET, sitterId: SITTER, condition: 'Lông rối nhẹ, độ khó vừa', photoIds: [photo(1)], refusedSurcharge: false }),
      expect.objectContaining({ petId: SECOND_PET, sitterId: OTHER_SITTER, refusedSurcharge: false })
    ]);
  });
  it('GRM-IN-10-UTCID02 missing pet photos returns required error per MSG01', () => {
    expect(() => checkIn(pet({ photoIds: [] }))).toThrow(expect.objectContaining({ status: 422, details: expect.objectContaining({ messageCode: 'MSG01', field: 'photoIds' }) }));
  });
  it('GRM-IN-10-UTCID03 whitespace-only condition returns required error per MSG01', () => {
    expect(() => checkIn(pet({ condition: '   ' }))).toThrow(expect.objectContaining({ status: 422, details: expect.objectContaining({ messageCode: 'MSG01', field: 'condition' }) }));
  });
  it('GRM-IN-10-UTCID04 missing sitterId returns required error per MSG01', () => {
    expect(() => checkIn(pet({ sitterId: undefined }))).toThrow(expect.objectContaining({ status: 422, details: expect.objectContaining({ messageCode: 'MSG01', field: 'sitterId' }) }));
  });
  it('GRM-IN-10-UTCID05 proceeds with surcharge when customer consents', () => {
    expect(checkIn(pet({ surchargeRuleCodes: ['MATTED_FUR'], surchargeConsent: true })).pets[0]).toMatchObject({ refusedSurcharge: false, surchargeRuleCodes: ['MATTED_FUR'], surchargeConsent: true });
  });
  it('GRM-IN-10-UTCID06 cancels pet whose surcharge is refused while keeping remaining pet', () => {
    expect(checkIn({ petId: PET, surchargeRuleCodes: ['MATTED_FUR'], surchargeConsent: false }, pet({ petId: SECOND_PET })).pets).toEqual([
      expect.objectContaining({ petId: PET, refusedSurcharge: true, surchargeConsent: false }), expect.objectContaining({ petId: SECOND_PET, refusedSurcharge: false })]);
  });
  it('GRM-IN-10-UTCID07 rejects surcharge rules without recorded customer consent decision', () => {
    expect(() => checkIn(pet({ surchargeRuleCodes: ['MATTED_FUR'] }))).toThrow(expect.objectContaining({ status: 422, details: expect.objectContaining({ field: 'surchargeConsent' }) }));
  });
  it('GRM-IN-10-UTCID08 accepts a single photo and rejects empty pets list', () => {
    expect(checkIn(pet({ photoIds: [photo(7)] })).pets[0].photoIds).toEqual([photo(7)]);
    expect(() => checkIn()).toThrow(expect.objectContaining({ status: 422 }));
  });
});

describe('GRM-IN-11 groomingPetNotesQueryInput', () => {
  it('GRM-IN-11-UTCID01 defaults pet notes pagination to page 1', () => {
    expect(groomingPetNotesQueryInput({})).toMatchObject({ page: 1 });
  });
  it('GRM-IN-11-UTCID02 rejects non-integer or negative page values', () => {
    for (const page of ['abc', '-1', '1.5']) expect(() => groomingPetNotesQueryInput({ page })).toThrow(expect.objectContaining({ status: 422 }));
  });
  it('GRM-IN-11-UTCID03 accepts minimum page 1 and rejects page 0', () => {
    expect(groomingPetNotesQueryInput({ page: '1', limit: '1' })).toEqual({ page: 1, limit: 1 });
    expect(() => groomingPetNotesQueryInput({ page: '0' })).toThrow(expect.objectContaining({ status: 422 }));
  });
});

describe('SAL-IN-07 payrollPageInput', () => {
  it('SAL-IN-07-UTCID01 filters pay statements by month, status, and view', () => {
    expect(payrollPageInput({ month: '2026-12', status: 'APPROVED', view: 'HISTORY' }, false, 'statements')).toMatchObject({ month: '2026-12', status: 'APPROVED', view: 'HISTORY' });
  });
  it('SAL-IN-07-UTCID02 rejects advance-only status on pay statements but accepts it on advances', () => {
    expect(() => payrollPageInput({ status: 'WITHDRAWN' }, false, 'statements')).toThrow(expect.objectContaining({ status: 422 }));
    expect(payrollPageInput({ status: 'WITHDRAWN' }, false, 'advances')).toMatchObject({ status: 'WITHDRAWN' });
  });
  it('SAL-IN-07-UTCID03 accepts months 01 and 12 and rejects months 00 and 13', () => {
    for (const month of ['2026-01', '2026-12']) expect(payrollPageInput({ month }, false, 'statements').month).toBe(month);
    for (const month of ['2026-00', '2026-13']) expect(() => payrollPageInput({ month }, false, 'statements')).toThrow(expect.objectContaining({ status: 422 }));
  });
  it('SAL-IN-07-UTCID04 sitter viewing own payroll cannot pass another employeeId', () => {
    expect(() => payrollPageInput({ employeeId: SITTER }, true)).toThrow(expect.objectContaining({ status: 422 }));
  });
});
