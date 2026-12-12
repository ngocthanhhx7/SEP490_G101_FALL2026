import { it } from '@jest/globals';
import { parseSupplierPhoneInput } from '../../src/utils/supplier-validation.js';

for (const [id, raw, expected] of [
  ['01','0936452118',{value:'0936452118'}],['02',' 0936 452 118 ',{value:'0936452118'}],
  ['03','0936.452.118',{value:'0936452118'}],['04','0936-452-118',{value:'0936452118'}],
  ['05','',{value:''}],['06','   ',{value:''}],['07',undefined,{value:''}],['08',null,{value:''}],
  // UC-69 owner-approved 10 Dec phone rules (2abe3460, 24d74d78): normalize +84 and brackets; accept 02 landline.
  ['09','+84936452118',{value:'0936452118'}],['10','(0936) 452 118',{value:'0936452118'}],
  ['11','936452118',{error:'INVALID'}],['12','02438251234',{value:'02438251234'}]
]) {
  it('FE-SUP-01-UTCID' + id + ' verifies the current supplier phone contract', () => expect(parseSupplierPhoneInput(raw)).toEqual(expected));
}