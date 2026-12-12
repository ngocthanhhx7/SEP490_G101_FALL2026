import { it, expect } from '@jest/globals';
import { availabilityInput, workAreasInput, invitationInput, schedulingKey } from '../../src/validators/employee-scheduling.validator.js';
import { windowsCover } from '../../src/services/employee-scheduling/schedule-policy.service.js';

const invalid = expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' });
const validAvail = () => ({ zone: 'Asia/Ho_Chi_Minh', workingWindows: [{ weekday: 1, startLocalTime: '09:00', endLocalTime: '17:00' }], effectiveFrom: '2026-12-14', expectedVersion: 0 });
const validAreas = () => ({ areas: ['DISTRICT_Q1'], expectedVersion: 0 });
const sitterId = '507f1f77bcf86cd799439011';
const key = (id, fn, values) => it(id, () => { for (const value of values) expect(() => fn(value)).toThrow(invalid); });
const omit = (obj, name) => Object.fromEntries(Object.entries(obj).filter(([k]) => k !== name));
it('SHIFT-IN-01-UTCID01 accepts the complete availability DTO', () => {
  const dto = validAvail();
  expect(availabilityInput(dto)).toBe(dto);
});
for (const [n, name] of [[2,'zone'],[3,'workingWindows'],[4,'effectiveFrom'],[5,'expectedVersion']]) {
  key('SHIFT-IN-01-UTCID0' + n + ' rejects undefined ' + name, availabilityInput, [{ ...validAvail(), [name]: undefined }]);
}
for (const [n, name] of [[6,'zone'],[7,'workingWindows'],[8,'effectiveFrom'],[9,'expectedVersion']]) {
  it('SHIFT-IN-01-UTCID0' + n + ' rejects omitted ' + name, () => {
    expect(() => availabilityInput(omit(validAvail(), name))).toThrow(expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED', message: 'Invalid fields' }));
  });
}
key('SHIFT-IN-01-UTCID10 rejects null', availabilityInput, [null]);
key('SHIFT-IN-01-UTCID11 rejects string', availabilityInput, ['text']);
key('SHIFT-IN-01-UTCID12 rejects array', availabilityInput, [[]]);
key('SHIFT-IN-01-UTCID13 rejects unexpected key', availabilityInput, [{ ...validAvail(), extra: true }]);
key('SHIFT-IN-01-UTCID14 rejects impossible date and non-array windows', availabilityInput, [{ ...validAvail(), effectiveFrom: '2026-02-30' }, { ...validAvail(), workingWindows: 'weekday' }]);
it('SHIFT-IN-02-UTCID01 accepts the complete work areas DTO', () => {
  const dto = validAreas();
  expect(workAreasInput(dto)).toBe(dto);
});
key('SHIFT-IN-02-UTCID02 rejects omitted areas', workAreasInput, [omit(validAreas(), 'areas')]);
key('SHIFT-IN-02-UTCID03 rejects omitted version', workAreasInput, [omit(validAreas(), 'expectedVersion')]);
it('SHIFT-IN-02-UTCID04 rejects undefined areas but accepts an empty array', () => {
  expect(() => workAreasInput({ ...validAreas(), areas: undefined })).toThrow(invalid);
  expect(workAreasInput({ ...validAreas(), areas: [] })).toEqual({ areas: [], expectedVersion: 0 });
});
key('SHIFT-IN-02-UTCID05 rejects undefined version', workAreasInput, [{ ...validAreas(), expectedVersion: undefined }]);
key('SHIFT-IN-02-UTCID06 rejects null', workAreasInput, [null]);
key('SHIFT-IN-02-UTCID07 rejects string', workAreasInput, ['text']);
key('SHIFT-IN-02-UTCID08 rejects array', workAreasInput, [[]]);
key('SHIFT-IN-02-UTCID09 rejects unexpected key', workAreasInput, [{ ...validAreas(), extra: true }]);
key('SHIFT-IN-02-UTCID10 rejects numeric areas and blank codes', workAreasInput, [{ ...validAreas(), areas: 42 }, { ...validAreas(), areas: [' '] }]);
it('SHIFT-IN-03-UTCID01 accepts valid invitation DTO', () => {
  const dto = { expectedVersion: 0, sitterId };
  expect(invitationInput(dto)).toBe(dto);
});
it('SHIFT-IN-03-UTCID02 accepts version 1000000 and valid sitterId', () => {
  const dto = { expectedVersion: 1000000, sitterId };
  expect(invitationInput(dto)).toEqual(dto);
});
const invite = { expectedVersion: 0, sitterId };
for (const [n, value] of [[3,null],[4,'text'],[5,[]],[6,{sitterId}],[7,{...invite,expectedVersion:undefined}],[8,{...invite,expectedVersion:null}],[9,{...invite,expectedVersion:-1}],[10,{...invite,expectedVersion:1.5}],[11,{...invite,expectedVersion:'0'}],[12,{...invite,expectedVersion:1000001}],[13,{...invite,extra:true}],[16,{...invite,sitterId:null}],[17,{...invite,sitterId:''}],[18,{...invite,sitterId:'invalid'}],[19,{...invite,sitterId:1}],[20,{...invite,sitterId:[]}],[22,{...invite,expectedVersion:Number.MAX_SAFE_INTEGER+1}]]) {
  key('SHIFT-IN-03-UTCID' + String(n).padStart(2, '0') + ' rejects invalid invitation', invitationInput, [value]);
}
it('SHIFT-IN-03-UTCID14 accepts missing sitterId', () => { const dto = { expectedVersion: 0 }; expect(invitationInput(dto)).toBe(dto); });
it('SHIFT-IN-03-UTCID15 accepts undefined sitterId without expectedAction', () => { const dto = { expectedVersion: 0, sitterId: undefined }; expect(invitationInput(dto)).toEqual(dto); });
it('SHIFT-IN-03-UTCID21 accepts upper version boundary', () => { expect(invitationInput({ expectedVersion: 1000000 })).toEqual({ expectedVersion: 1000000 }); });
for (const [n, value] of [[1,'abc12345'],[2,'A._:-z09'],[3,'x'.repeat(128)]]) {
  it('SHIFT-IN-06-UTCID0' + n + ' accepts a valid scheduling key', () => expect(schedulingKey(value)).toBe(value));
}
for (const [n, value] of [[4,undefined],[5,null],[6,''],[7,'        '],[8,'short'],[9,'x'.repeat(129)],[10,'has space'],[11,'\u0111'.repeat(8)],[12,1]]) {
  key('SHIFT-IN-06-UTCID' + String(n).padStart(2, '0') + ' rejects invalid scheduling key', schedulingKey, [value]);
}
const w = (startLocalTime, endLocalTime) => ({ weekday: 1, startLocalTime, endLocalTime });
const monday = time => Date.parse('2026-11-16T' + time + ':00+07:00');
for (const [id, windows, start, end, expected] of [
  ['02-J0724',[w('08:00','12:00')],'08:00','12:00',true],
  ['03-J0725',[w('08:00','12:00')],'11:00','12:01',false],
  ['04-J0726',[w('08:00','12:00')],'07:59','09:00',false],
  ['05-J0727',[w('08:00','12:00'),w('13:00','17:00')],'11:00','14:00',false],
  ['06-J0728',[w('08:00','12:00'),w('12:00','17:00')],'11:00','13:00',true]
]) {
  it('SHIFT-POL-01-UTCID' + id + ' verifies working-window coverage', () => expect(windowsCover(windows, monday(start), monday(end))).toBe(expected));
}