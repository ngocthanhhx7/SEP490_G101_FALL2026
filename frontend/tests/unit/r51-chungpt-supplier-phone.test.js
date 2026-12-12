import { it } from '@jest/globals';
import { parseSupplierPhoneInput } from '../../src/utils/supplier-validation.js';

for (const [id, raw, expected] of [
  ['01','0936452118',{value:'0936452118'}],['02',' 0936 452 118 ',{value:'0936452118'}],
  ['03','0936.452.118',{value:'0936452118'}],['04','0936-452-118',{value:'0936452118'}],
  ['05','',{value:''}],['06','   ',{value:''}],['07',undefined,{value:''}],['08',null,{value:''}],
  ['09','+84936452118',{error:'INVALID'}],['10','(0936) 452 118',{error:'INVALID'}],
  ['11','936452118',{error:'INVALID'}],['12','02438251234',{error:'INVALID'}]
]) {
  it('FE-SUP-01-UTCID' + id + ' verifies the workbook phone expectation', () => expect(parseSupplierPhoneInput(raw)).toEqual(expected));
}