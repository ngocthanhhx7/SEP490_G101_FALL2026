import { describe, expect, it, jest } from '@jest/globals';
import { advanceInput, payrollAdjustmentDecisionInput } from '../../../src/validators/payroll.validator.js';
import { parseCreateProduct } from '../../../src/validators/product-management.validator.js';
import { parseSetCartLine } from '../../../src/validators/product-cart.validator.js';
import { parseCreateSupplier, parseSupplierPhone } from '../../../src/validators/supplier-management.validator.js';
import { proposalConfirmationInput } from '../../../src/validators/employee-scheduling.validator.js';
import { parseConfirmReturned } from '../../../src/validators/product-order-management.validator.js';
import { AppError } from '../../../src/utils/app-error.js';

const validationError = expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' });
const omitKey = (obj, key) => Object.fromEntries(Object.entries(obj).filter(([k]) => k !== key));

function expectSilentAppValidationError(fn, expectedFields) {
  const spies = ['log', 'info', 'warn', 'error', 'debug'].map((k) => (
    jest.spyOn(console, k).mockImplementation(() => {})
  ));
  try {
    let thrown;
    try {
      fn();
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(AppError);
    expect(thrown.status).toBe(422);
    expect(thrown.code).toBe('VALIDATION_FAILED');
    if (expectedFields) {
      expect(thrown.details?.fields).toEqual(expectedFields);
    }
    spies.forEach((s) => expect(s).not.toHaveBeenCalled());
  } finally {
    spies.forEach((s) => s.mockRestore());
  }
}

function runSilent(fn) {
  const spies = ['log', 'info', 'warn', 'error', 'debug'].map((k) => (
    jest.spyOn(console, k).mockImplementation(() => {})
  ));
  try {
    const result = fn();
    spies.forEach((s) => expect(s).not.toHaveBeenCalled());
    return result;
  } finally {
    spies.forEach((s) => s.mockRestore());
  }
}

describe('November port - Extra 57 backend validator cases', () => {
  describe('M075-BE-payroll (HaiDV: SAL-IN-02)', () => {
    const baseAdvance = {
      amountVnd: 100000,
      reason: 'QA',
      settlementPeriod: '2026-12',
      settlementConsentReference: 'A-1'
    };

    it('SAL-IN-02-UTCID05 rejects string amountVnd "1" with 422 VALIDATION_FAILED', () => {
      expect(() => advanceInput({ ...baseAdvance, amountVnd: '1' })).toThrow(validationError);
    });

    it('SAL-IN-02-UTCID09 rejects single-digit month settlementPeriod "2026-1" with 422 VALIDATION_FAILED', () => {
      expect(() => advanceInput({ ...baseAdvance, settlementPeriod: '2026-1' })).toThrow(validationError);
    });

    it('SAL-IN-02-UTCID24 rejects settlementConsentReference of length 161 exceeding max length', () => {
      expect(() => advanceInput({
        ...baseAdvance,
        settlementConsentReference: 'a'.repeat(161)
      })).toThrow(validationError);
    });

    it('SAL-IN-02-UTCID25 rejects unexpected extra field or multiple invalid fields with 422 VALIDATION_FAILED', () => {
      expect(() => advanceInput({ ...baseAdvance, extra: 1 })).toThrow(validationError);
      expect(() => advanceInput({
        amountVnd: 0,
        reason: '',
        settlementPeriod: '2026-13',
        settlementConsentReference: ''
      })).toThrow(validationError);
    });
  });

  describe('M075-BE-payroll (NhatNHA: SAL-IN-06)', () => {
    const baseRecon = {
      expectedVersion: 0,
      action: 'RECONCILE',
      agreementReference: 'QA-AG',
      resolutionReference: 'QA-RES'
    };

    it('SAL-IN-06-UTCID04 accepts RECONCILE decision with agreementReference and resolutionReference', () => {
      expect(payrollAdjustmentDecisionInput(baseRecon)).toEqual(baseRecon);
    });

    it('SAL-IN-06-UTCID06 accepts expectedVersion 0 and rejects missing, decimal, string, or out-of-range version', () => {
      expect(
        payrollAdjustmentDecisionInput({ action: 'APPROVE', expectedVersion: 0, reason: 'QA' }).expectedVersion
      ).toBe(0);
      for (const expectedVersion of [undefined, null, -1, 1.5, '0', 1000001]) {
        expect(() => payrollAdjustmentDecisionInput({ ...baseRecon, expectedVersion })).toThrow(validationError);
      }
    });

    it('SAL-IN-06-UTCID07 rejects APPROVE and REJECT adjustment decisions without a valid reason', () => {
      for (const action of ['APPROVE', 'REJECT']) {
        for (const reason of ['', undefined, 42]) {
          expect(() => payrollAdjustmentDecisionInput({ expectedVersion: 0, action, reason })).toThrow(validationError);
        }
      }
    });

    it('SAL-IN-06-UTCID09 rejects RECONCILE decision missing agreementReference', () => {
      expect(() => payrollAdjustmentDecisionInput(omitKey(baseRecon, 'agreementReference'))).toThrow(validationError);
    });

    it('SAL-IN-06-UTCID10 rejects RECONCILE decision missing resolutionReference', () => {
      expect(() => payrollAdjustmentDecisionInput(omitKey(baseRecon, 'resolutionReference'))).toThrow(validationError);
    });

    it('SAL-IN-06-UTCID11 rejects APPROVE decision carrying incompatible transferReference', () => {
      expect(() => payrollAdjustmentDecisionInput({
        expectedVersion: 0,
        action: 'APPROVE',
        reason: 'QA',
        transferReference: 'QA-PAY'
      })).toThrow(validationError);
    });

    it('SAL-IN-06-UTCID12 rejects unexpected extra field or multiple invalid fields on adjustment decision', () => {
      expect(() => payrollAdjustmentDecisionInput({ ...baseRecon, extra: true })).toThrow(validationError);
      expect(() => payrollAdjustmentDecisionInput({
        action: 'NOPE',
        expectedVersion: -1,
        amountVnd: 0
      })).toThrow(validationError);
    });
  });

  describe('M076-BE-product-management (NhatNHA: PRODUCT-IN-01)', () => {
    const baseProduct = { name: 'QA', category: 'FOOD', petType: 'DOG', sellingPrice: 60000 };
    const payload = (over = {}) => ({ ...baseProduct, ...over });
    const normalized = (over = {}) => ({ ...baseProduct, description: '', ...over });

    it('PRODUCT-IN-01-UTCID01 accepts valid FOOD/DOG product DTO with integer sellingPrice', () => {
      expect(runSilent(() => parseCreateProduct(payload()))).toEqual(normalized());
    });

    it('PRODUCT-IN-01-UTCID02 accepts valid ACCESSORY/CAT product DTO omitting description', () => {
      expect(
        runSilent(() => parseCreateProduct(payload({ category: 'ACCESSORY', petType: 'CAT' })))
      ).toEqual(normalized({ category: 'ACCESSORY', petType: 'CAT' }));
    });

    it('PRODUCT-IN-01-UTCID03 accepts name at lower boundary 1 char and upper boundary 200 chars', () => {
      for (const name of ['x', 'x'.repeat(200)]) {
        expect(runSilent(() => parseCreateProduct(payload({ name })))).toEqual(normalized({ name }));
      }
    });

    it('PRODUCT-IN-01-UTCID04 accepts 4000-char description and normalizes multiline CRLF description', () => {
      const maxText = 'x'.repeat(4000);
      expect(runSilent(() => parseCreateProduct(payload({ description: maxText })))).toEqual(
        normalized({ description: maxText })
      );
      expect(runSilent(() => parseCreateProduct(payload({ description: ' QA\r\nline ' })))).toEqual(
        normalized({ description: 'QA\nline' })
      );
    });

    it('PRODUCT-IN-01-UTCID05 accepts sellingPrice at lower boundary 1 and upper boundary 100000000', () => {
      for (const sellingPrice of [1, 100000000]) {
        expect(runSilent(() => parseCreateProduct(payload({ sellingPrice })))).toEqual(
          normalized({ sellingPrice })
        );
      }
    });

    it('PRODUCT-IN-01-UTCID06 rejects product DTO missing any required field', () => {
      for (const key of Object.keys(baseProduct)) {
        const body = payload();
        delete body[key];
        expectSilentAppValidationError(() => parseCreateProduct(body));
      }
      expectSilentAppValidationError(() => parseCreateProduct({}));
    });

    it('PRODUCT-IN-01-UTCID07 rejects null, blank, non-string, or >200-char product name', () => {
      for (const name of [null, '  ', 7, 'x'.repeat(201)]) {
        expectSilentAppValidationError(() => parseCreateProduct(payload({ name })));
      }
    });

    it('PRODUCT-IN-01-UTCID08 rejects out-of-enum category or petType', () => {
      expectSilentAppValidationError(() => parseCreateProduct(payload({ category: 'TOYS' })));
      expectSilentAppValidationError(() => parseCreateProduct(payload({ petType: 'BIRD' })));
    });

    it('PRODUCT-IN-01-UTCID10 rejects sellingPrice of 0, negative, decimal, malformed string, or >100000000', () => {
      for (const sellingPrice of [0, -1, 1.5, 'bad', 100000001]) {
        expectSilentAppValidationError(() => parseCreateProduct(payload({ sellingPrice })));
      }
    });

    it('PRODUCT-IN-01-UTCID11 rejects unexpected server-managed fields on create product DTO', () => {
      for (const key of ['code', 'stockOnHand', 'visible', 'supplierId']) {
        expectSilentAppValidationError(() => parseCreateProduct(payload({ [key]: 1 })));
      }
    });

    it('PRODUCT-IN-01-UTCID12 reports all invalid fields together when multiple product fields are invalid', () => {
      expectSilentAppValidationError(
        () => parseCreateProduct(payload({ category: 'TOYS', petType: 'BIRD', sellingPrice: 0 })),
        { category: 'INVALID', petType: 'INVALID', sellingPrice: 'WHOLE_NUMBER' }
      );
    });
  });

  describe('M077-BE-product-cart (NhatNHA: CART-IN-02)', () => {
    const productId = 'a'.repeat(24);

    it('CART-IN-02-UTCID01 accepts valid path productId with quantity 1', () => {
      expect(runSilent(() => parseSetCartLine(productId, { quantity: 1 }))).toEqual({ productId, quantity: 1 });
    });

    it('CART-IN-02-UTCID02 accepts quantity 99 at upper boundary', () => {
      expect(runSilent(() => parseSetCartLine(productId, { quantity: 99 }))).toEqual({ productId, quantity: 99 });
    });

    it('CART-IN-02-UTCID03 rejects missing, null, empty, malformed, or non-string path productId', () => {
      for (const key of [undefined, null, '', 'bad', 5]) {
        expectSilentAppValidationError(() => parseSetCartLine(key, { quantity: 1 }));
      }
    });

    it('CART-IN-02-UTCID04 rejects missing or null quantity in set-cart-line body', () => {
      expectSilentAppValidationError(() => parseSetCartLine(productId, {}));
      expectSilentAppValidationError(() => parseSetCartLine(productId, { quantity: null }));
    });

    it('CART-IN-02-UTCID05 rejects zero or negative quantity in set-cart-line body', () => {
      for (const quantity of [0, -1]) {
        expectSilentAppValidationError(() => parseSetCartLine(productId, { quantity }));
      }
    });

    it('CART-IN-02-UTCID06 rejects decimal or string quantity in set-cart-line body', () => {
      for (const quantity of [1.5, '2']) {
        expectSilentAppValidationError(() => parseSetCartLine(productId, { quantity }));
      }
    });

    it('CART-IN-02-UTCID08 rejects client-supplied price field in set-cart-line body', () => {
      expectSilentAppValidationError(() => parseSetCartLine(productId, { quantity: 1, price: 60000 }));
    });

    it('CART-IN-02-UTCID09 rejects empty body in set-cart-line request', () => {
      expectSilentAppValidationError(() => parseSetCartLine(productId, {}));
    });
  });

  describe('M080-BE-supplier-management (NhatNHA: SUP-IN-03)', () => {
    const id1 = '665f1c0e2b7d4a0012345678';
    const id2 = '665f1c0e2b7d4a0012345679';
    const validPhone = '0936452118';
    const validEmail = 'qa@example.test';
    const normalSupplier = {
      name: 'QA',
      nameKey: 'qa',
      phone: validPhone,
      email: '',
      contactName: '',
      productIds: []
    };

    it('SUP-IN-03-UTCID01 normalizes full create supplier DTO including collapsed name, contact, phone, email, and nameKey', () => {
      expect(
        runSilent(() => parseCreateSupplier({
          name: ' QA  Store ',
          contactName: ' QA Person ',
          phone: '0936 452 118',
          email: ` ${validEmail} `,
          productIds: [id1]
        }))
      ).toEqual({
        name: 'QA Store',
        nameKey: 'qa store',
        contactName: 'QA Person',
        phone: validPhone,
        email: validEmail,
        productIds: [id1]
      });
    });

    it('SUP-IN-03-UTCID02 accepts supplier with name and valid phone only', () => {
      expect(
        runSilent(() => parseCreateSupplier({ name: ' QA ', phone: '0900000000' }))
      ).toEqual({
        name: 'QA',
        nameKey: 'qa',
        contactName: '',
        phone: '0900000000',
        email: '',
        productIds: []
      });
    });

    it('SUP-IN-03-UTCID03 accepts supplier with name and valid email only', () => {
      expect(
        runSilent(() => parseCreateSupplier({ name: ' QA ', email: validEmail }))
      ).toEqual({
        name: 'QA',
        nameKey: 'qa',
        contactName: '',
        phone: '',
        email: validEmail,
        productIds: []
      });
    });

    it('SUP-IN-03-UTCID04 applies valid defaults when contactName, email, and productIds are omitted', () => {
      expect(runSilent(() => parseCreateSupplier({ name: 'QA', phone: validPhone }))).toEqual(normalSupplier);
    });

    it('SUP-IN-03-UTCID05 deduplicates repeated productIds while preserving original order', () => {
      expect(
        runSilent(() => parseCreateSupplier({ name: 'QA', phone: validPhone, productIds: [id2, id1, id2] }))
      ).toEqual({ ...normalSupplier, productIds: [id2, id1] });
    });

    it('SUP-IN-03-UTCID06 rejects empty or whitespace-only supplier name with fields.name=REQUIRED', () => {
      for (const name of ['', '  ']) {
        expectSilentAppValidationError(
          () => parseCreateSupplier({ name, phone: validPhone }),
          { name: 'REQUIRED' }
        );
      }
    });

    it('SUP-IN-03-UTCID07 rejects 101-char contactName with fields.contactName=TOO_LONG', () => {
      expectSilentAppValidationError(
        () => parseCreateSupplier({ name: 'QA', phone: validPhone, contactName: 'A'.repeat(101) }),
        { contactName: 'TOO_LONG' }
      );
    });

    it('SUP-IN-03-UTCID08 reports both phone and email INVALID when both are malformed', () => {
      expectSilentAppValidationError(
        () => parseCreateSupplier({ name: 'QA', phone: 'abc', email: 'broken' }),
        { phone: 'INVALID', email: 'INVALID' }
      );
    });

    it('SUP-IN-03-UTCID09 reports CONTACT_REQUIRED on both phone and email when neither is provided', () => {
      expectSilentAppValidationError(
        () => parseCreateSupplier({ name: ' QA ' }),
        { phone: 'CONTACT_REQUIRED', email: 'CONTACT_REQUIRED' }
      );
    });

    it('SUP-IN-03-UTCID10 rejects non-array productIds or array containing invalid ObjectId', () => {
      for (const productIds of ['x', [4], ['not-an-id']]) {
        expectSilentAppValidationError(
          () => parseCreateSupplier({ name: 'QA', phone: validPhone, productIds }),
          { productIds: 'INVALID' }
        );
      }
    });

    it('SUP-IN-03-UTCID11 rejects 201 productIds with fields.productIds=TOO_MANY', () => {
      const tooMany = Array.from({ length: 201 }, (_, i) => i.toString(16).padStart(24, '0'));
      expectSilentAppValidationError(
        () => parseCreateSupplier({ name: 'QA', phone: validPhone, productIds: tooMany }),
        { productIds: 'TOO_MANY' }
      );
    });

    it('SUP-IN-03-UTCID12 rejects 201-char name, server-managed fields, or non-object body', () => {
      expectSilentAppValidationError(
        () => parseCreateSupplier({ name: 'x'.repeat(201), phone: validPhone }),
        { name: 'TOO_LONG' }
      );
      for (const key of ['status', 'version', 'nameKey', 'id']) {
        expectSilentAppValidationError(() => parseCreateSupplier({ name: 'QA', phone: validPhone, [key]: 'x' }));
      }
      for (const body of [null, undefined, [], 3, 'x']) {
        expectSilentAppValidationError(() => parseCreateSupplier(body));
      }
    });
  });

  describe('M074-BE-employee-scheduling (DatDT: SHIFT-IN-05)', () => {
    const baseSelected = {
      expectedVersion: 0,
      selectedSlot: {
        startAt: '2026-12-01T09:00:00+07:00',
        endAt: '2026-12-01T10:00:00+07:00'
      }
    };

    it('SHIFT-IN-05-UTCID02 rejects missing or undefined expectedVersion with 422 VALIDATION_FAILED', () => {
      expect(() => proposalConfirmationInput(omitKey(baseSelected, 'expectedVersion'))).toThrow(validationError);
      expect(() => proposalConfirmationInput({ ...baseSelected, expectedVersion: undefined })).toThrow(validationError);
    });

    it('SHIFT-IN-05-UTCID03 rejects null expectedVersion with 422 VALIDATION_FAILED', () => {
      expect(() => proposalConfirmationInput({ ...baseSelected, expectedVersion: null })).toThrow(validationError);
    });

    it('SHIFT-IN-05-UTCID04 rejects negative expectedVersion -1 with 422 VALIDATION_FAILED', () => {
      expect(() => proposalConfirmationInput({ ...baseSelected, expectedVersion: -1 })).toThrow(validationError);
    });

    it('SHIFT-IN-05-UTCID05 rejects decimal expectedVersion 1.5 with 422 VALIDATION_FAILED', () => {
      expect(() => proposalConfirmationInput({ ...baseSelected, expectedVersion: 1.5 })).toThrow(validationError);
    });

    it('SHIFT-IN-05-UTCID06 rejects string expectedVersion "0" while accepting numeric 0', () => {
      expect(proposalConfirmationInput(baseSelected).expectedVersion).toBe(0);
      expect(() => proposalConfirmationInput({ ...baseSelected, expectedVersion: '0' })).toThrow(validationError);
    });

    it('SHIFT-IN-05-UTCID07 rejects expectedVersion 1000001 above upper bound 1000000', () => {
      expect(() => proposalConfirmationInput({ ...baseSelected, expectedVersion: 1000001 })).toThrow(validationError);
    });

    it('SHIFT-IN-05-UTCID14 rejects non-existent calendar date or timezone-less timestamp in selectedSlot', () => {
      for (const startAt of ['bad', '2026-12-01T09:00:00', '2026-11-31T09:00:00+07:00']) {
        expect(() => proposalConfirmationInput({
          ...baseSelected,
          selectedSlot: { ...baseSelected.selectedSlot, startAt }
        })).toThrow(validationError);
      }
    });
  });

  describe('M079-BE-product-order-management (DatDT: ORDER-MGMT-IN-03)', () => {
    const baseReturn = {
      reason: 'SHOP_FAULT',
      lines: [{ productId: 'a'.repeat(24), resellableQuantity: 1 }]
    };

    it('ORDER-MGMT-IN-03-UTCID11 rejects 501-char note or control character while allowing 500-char and CRLF', () => {
      for (const note of ['a'.repeat(501), 'a\u0007b']) {
        expect(() => parseConfirmReturned({ ...baseReturn, note })).toThrow(validationError);
      }
      expect(parseConfirmReturned({ ...baseReturn, note: 'a'.repeat(500) }).note).toHaveLength(500);
      expect(parseConfirmReturned({ ...baseReturn, note: 'a\r\nb' }).note).toBe('a\nb');
      expect(parseConfirmReturned(baseReturn).note).toBeUndefined();
    });
  });

  describe('M080-BE-supplier-management (DatDT: SUP-IN-01)', () => {
    it('SUP-IN-01-UTCID01 preserves valid 10-digit mobile phone 0936452118', () => {
      expect(runSilent(() => parseSupplierPhone('0936452118'))).toEqual({ value: '0936452118' });
    });

    it('SUP-IN-01-UTCID02 strips spaces from valid phone 0936 452 118', () => {
      expect(runSilent(() => parseSupplierPhone('0936 452 118'))).toEqual({ value: '0936452118' });
    });

    it('SUP-IN-01-UTCID03 trims whitespace and strips dots from 0936.452.118', () => {
      expect(runSilent(() => parseSupplierPhone(' 0936.452.118 '))).toEqual({ value: '0936452118' });
    });

    it('SUP-IN-01-UTCID04 strips hyphens from valid phone 0936-452-118', () => {
      expect(runSilent(() => parseSupplierPhone('0936-452-118'))).toEqual({ value: '0936452118' });
    });

    it('SUP-IN-01-UTCID05 preserves valid 10-digit landline phone 0243825123', () => {
      expect(runSilent(() => parseSupplierPhone('0243825123'))).toEqual({ value: '0243825123' });
    });

    it('SUP-IN-01-UTCID06 returns empty string value for undefined or null phone', () => {
      expect(runSilent(() => parseSupplierPhone(undefined))).toEqual({ value: '' });
      expect(runSilent(() => parseSupplierPhone(null))).toEqual({ value: '' });
    });

    it('SUP-IN-01-UTCID07 returns empty string value for empty or whitespace-only phone', () => {
      expect(runSilent(() => parseSupplierPhone(''))).toEqual({ value: '' });
      expect(runSilent(() => parseSupplierPhone('   '))).toEqual({ value: '' });
    });
  });
});
