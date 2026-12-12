import { it, expect } from '@jest/globals';
import { parseHandToCarrier } from '../../src/validators/product-order-management.validator.js';
import { parseUpdateSupplier } from '../../src/validators/supplier-management.validator.js';
import { supplierNameKey } from '../../src/utils/supplier-name.js';

const invalid = expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' });
for (const [id, raw, value] of [['01',' VN7290018342 ','VN7290018342'],['02','A_1','A_1'],['03','A'.repeat(64),'A'.repeat(64)]]) {
  it('ORDER-MGMT-IN-01-UTCID' + id + ' normalizes valid tracking code', () => expect(parseHandToCarrier({ trackingCode: raw })).toEqual({ trackingCode: value }));
}
it('ORDER-MGMT-IN-01-UTCID04 allows optional empty tracking codes', () => {
  for (const body of [undefined, {}, { trackingCode: null }, { trackingCode: '   ' }]) expect(parseHandToCarrier(body)).toEqual({ trackingCode: '' });
});
for (const [id, body] of [['05',{trackingCode:'ab'}],['06',{trackingCode:'VN 729'}],['07',{trackingCode:'A'.repeat(65)}],['08',{trackingCode:123}],['09',{trackingCode:'VN729',status:'DELIVERED'}],['10',{trackingCode:'VN@729'}]]) {
  it('ORDER-MGMT-IN-01-UTCID' + id + ' rejects invalid tracking DTO', () => expect(() => parseHandToCarrier(body)).toThrow(invalid));
}
it('SUP-IN-04-UTCID01 normalizes contact name and retains version', () => expect(parseUpdateSupplier({ version: 2, contactName: ' New ' })).toEqual({ version: 2, contactName: 'New' }));
it('SUP-IN-04-UTCID02 accepts version zero and normalizes supplier name key', () => expect(parseUpdateSupplier({ version: 0, name: 'Example supplier' })).toEqual({ version: 0, name: 'Example supplier', nameKey: supplierNameKey('Example supplier') }));
it('SUP-IN-04-UTCID03 retains explicitly cleared contact and product fields', () => expect(parseUpdateSupplier({ version: 1, phone: '', email: '', productIds: [] })).toEqual({ version: 1, phone: '', email: '', productIds: [] }));
it('SUP-IN-04-UTCID04 returns only the edited field and version', () => expect(parseUpdateSupplier({ version: 1, contactName: 'Contact' })).toEqual({ version: 1, contactName: 'Contact' }));
for (const [id, bodies] of [['05',[{name:'A'}]],['06',[{version:-1,name:'A'},{version:1.5,name:'A'},{version:'1',name:'A'}]],['07',[{version:1}]],['08',[{version:1,status:'STOPPED'},{version:1,nameKey:'x'},{version:1,code:'x'}]]]) {
  it('SUP-IN-04-UTCID' + id + ' rejects invalid update DTO', () => { for (const body of bodies) expect(() => parseUpdateSupplier(body)).toThrow(invalid); });
}
it('SUP-IN-04-UTCID09 reports required name and invalid phone', () => expect(() => parseUpdateSupplier({ version: 1, name: ' ', phone: 'x' })).toThrow(expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED', details: expect.objectContaining({ fields: { name: 'REQUIRED', phone: 'INVALID' } }) })));