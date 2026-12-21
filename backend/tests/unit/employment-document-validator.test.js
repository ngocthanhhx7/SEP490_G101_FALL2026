import { test, expect } from '@jest/globals';
import { employmentTermsInput } from '../../src/validators/employment-document.validator.js';
import { employmentTerms } from '../fixtures/employment-terms.js';
const now=Date.parse('2026-11-05T03:00:00Z');
function rejected(overrides){try{employmentTermsInput(employmentTerms(overrides),now);}catch(error){return error;}throw Error('Expected rejection');}
test('reports all invalid fields without echoing private values',()=>{
 const error=rejected({employerName:'',identityNumber:'secret invalid identity',dateOfBirth:'2026-02-30',identityIssuedOn:'2030-01-01',plannedSigningOn:'2026-11-08',effectiveOn:'2026-11-06',monthlyAllowanceVnd:-1});
 expect(error).toMatchObject({status:422,code:'CONTRACT_INFORMATION_REQUIRED',details:{fields:{employerName:'REQUIRED_TEXT',identityNumber:'IDENTITY_NUMBER',dateOfBirth:'CALENDAR_DATE',identityIssuedOn:'IDENTITY_DATE',plannedSigningOn:'SIGN_BEFORE_EFFECTIVE',monthlyAllowanceVnd:'WHOLE_NUMBER'}}});
 expect(JSON.stringify(error.details)).not.toContain('secret invalid identity');
});
test.each([['endsOn',{termType:'FIXED',effectiveOn:'2026-11-06',endsOn:'2030-11-07'},'FIXED_TERM_RANGE'],['monthlyBaseVnd',{monthlyBaseVnd:1000000},'BELOW_MINIMUM_WAGE'],['workplaceRegion',{workplaceRegion:0},'WHOLE_NUMBER']])('identifies %s', (key,input,reason)=>{
 expect(rejected(input).details.fields[key]).toBe(reason);
});
test('identity normalization is consistent with saved terms',()=>{
 expect(employmentTermsInput(employmentTerms({identityNumber:' 012345678901 '}),now).identityNumber).toBe('012345678901');
});

test.each(['Name', 'Male', 'Nam/Nữ', '', null, 1, { value: 'Nam' }])('rejects unsupported contract gender %p with a safe field reason', gender => {
 const error=rejected({gender});
 expect(error).toMatchObject({status:422,code:'VALIDATION_FAILED',details:{fields:{gender:'INVALID_GENDER'}}});
 expect(error.details).toEqual({fields:{gender:'INVALID_GENDER'}});
});

test.each([['Nam','Nam'],['Nữ','Nữ'],['Khác','Khác'],[' nam ','Nam'],['NỮ','Nữ'],['Nu\u031b\u0303','Nữ']])('canonicalizes supported gender %s to %s', (gender,expected)=>{
 expect(employmentTermsInput(employmentTerms({gender}),now).gender).toBe(expected);
});

test('rejects whitespace-only required fields with Vietnamese MSG01 message', () => {
 const error = rejected({ signingPlace: '   ', effectiveOn: '   ' });
 expect(error).toMatchObject({
   status: 422,
   code: 'CONTRACT_INFORMATION_REQUIRED',
   message: 'Trường này là bắt buộc.',
   details: { fields: { signingPlace: 'REQUIRED_TEXT', effectiveOn: 'REQUIRED_TEXT' } }
 });
});

test.each([
 ['same day (0 months)', '2026-11-06'],
 ['before start (negative)', '2026-10-06'],
 ['under 1 month', '2026-11-20'],
 ['one day past the first month', '2026-12-07'],
 ['one day short of 36 months', '2029-11-05'],
 ['over 36 months (37 months)', '2029-12-06']
])('rejects fixed term %s with Vietnamese range message', (_label, endsOn) => {
 const error = rejected({ termType: 'FIXED', effectiveOn: '2026-11-06', endsOn });
 expect(error).toMatchObject({
   status: 422,
   code: 'VALIDATION_FAILED',
   message: 'Thời hạn hợp đồng phải từ 1 đến 36 tháng.',
   details: { fields: { endsOn: 'FIXED_TERM_RANGE' } }
 });
});

test.each([['1 month', '2026-12-06'], ['36 months', '2029-11-06']])('accepts boundary fixed term %s', (_label, endsOn) => {
 expect(employmentTermsInput(employmentTerms({ termType: 'FIXED', effectiveOn: '2026-11-06', endsOn }), now).endsOn).toBe(endsOn);
});

test.each([
 ['2027-01-31', '2027-02-28'],
 ['2028-01-31', '2028-02-29'],
 ['2028-02-29', '2031-02-28'],
 ['2027-01-31', '2027-03-31']
])('clamps from the original start %s to the target month %s', (effectiveOn, endsOn) => {
 expect(employmentTermsInput(employmentTerms({ termType: 'FIXED', effectiveOn, endsOn }), now).endsOn).toBe(endsOn);
});

test.each([undefined, null, '  '])('requires a fixed contract end date for %p', endsOn => {
 expect(rejected({ termType: 'FIXED', endsOn })).toMatchObject({ status: 422, details: { fields: { endsOn: 'REQUIRED' } } });
});

test('rejects indefinite terms even when an end date is supplied', () => {
 expect(rejected({ termType: 'INDEFINITE', endsOn: '2027-10-15' })).toMatchObject({ status: 422, details: { fields: { termType: 'INVALID' } } });
});

test('uses the Vietnamese birthday across leap years and accepts the inclusive lower bound', () => {
  const at = Date.parse('2028-03-01T01:00:00+07:00');
  for (const dateOfBirth of ['2010-03-01', '1900-01-01']) {
    expect(employmentTermsInput(employmentTerms({ dateOfBirth }), at).dateOfBirth).toBe(dateOfBirth);
  }
  for (const dateOfBirth of ['2010-03-02', '1899-12-31']) {
    expect(() => employmentTermsInput(employmentTerms({ dateOfBirth }), at)).toThrow();
  }
});
test('checks both contacts and allows the explicit absent email marker', () => {
  const invalid = rejected({ employerEmail: 'x', employeeEmail: 'x', employerPhone: 'x', employeePhone: 'x' });
  expect(invalid.details.fields).toEqual({ employerEmail: 'INVALID_EMAIL', employeeEmail: 'INVALID_EMAIL',
    employerPhone: 'INVALID_TEL', employeePhone: 'INVALID_TEL' });
  const valid = { employerPhone: '024 1234 5678', employeePhone: '+84912345678', employeeEmail: 'Không có' };
  expect(employmentTermsInput(employmentTerms(valid), now)).toMatchObject(valid);
});
