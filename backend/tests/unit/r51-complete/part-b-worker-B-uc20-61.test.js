import { jest, expect, test } from '@jest/globals';
import { parseRemoveCartLines } from '../../../src/validators/product-cart.validator.js';
jest.unstable_mockModule('../../../src/models/payroll.model.js', () => ({ payrollModels: c => c.models }));
jest.unstable_mockModule('../../../src/models/user.model.js', () => ({ userModel: () => ({}) }));
jest.unstable_mockModule('../../../src/models/sitter-application.model.js', () => ({ sitterApplicationModels: () => ({ SitterStatus: {}, SitterApplication: {} }) }));
jest.unstable_mockModule('../../../src/services/payroll/payroll-storage.service.js', () => ({ assertPayrollStorage: async () => {} }));
jest.unstable_mockModule('../../../src/services/payroll/payroll-draft.service.js', () => ({ createPayrollDraftService: () => ({}) }));
jest.unstable_mockModule('../../../src/services/payroll/commission-source.service.js', () => ({ createCommissionSources: () => ({}) }));
jest.unstable_mockModule('../../../src/services/notifications/domain-notifications.service.js', () => ({ createDomainNotifications: () => ({}) }));
jest.unstable_mockModule('../../../src/models/product.model.js', () => ({ productSalesModels: c => c.models }));
const { createPayrollService } = await import('../../../src/services/payroll/payroll.service.js');
const { createProductCartService } = await import('../../../src/services/product-sales/product-cart.service.js');
const OWN = '111111111111111111111111', OTHER = '222222222222222222222222';
const A = 'aaaaaaaaaaaaaaaaaaaaaaaa', B = 'bbbbbbbbbbbbbbbbbbbbbbbb', C = 'cccccccccccccccccccccccc';
const NOW = new Date('2026-12-13T03:00:00Z');
const sitter = { userId: OWN, state: 'ACTIVE', roles: ['PET_SITTER'] };
const customer = { ...sitter, roles: ['CUSTOMER'] };
function chain(value) {
  const q = { sort: () => q, select: () => q, limit: () => q, maxTimeMS: () => q, session: () => q, lean: async () => value };
  return q;
}
function payrollFixture() {
  const statement = { _id: A, employeeId: OWN, reference: 'PAY-001', periodStart: new Date('2026-11-01T00:00:00+07:00'), periodEnd: new Date('2026-12-01T00:00:00+07:00'), status: 'PAID', breakdown: { netVnd: 8000000 } };
  const adjustment = { _id: B, employeeId: OWN, statementId: A, requestedAt: NOW, status: 'SUBMITTED', amountVnd: 100000 };
  const advance = { _id: C, employeeId: OWN, amountVnd: 500000, status: 'APPROVED', requestedAt: NOW, consentAccepted: true, settlementConsentReference: 'ADV-001' };
  const models = {
    EmploymentContract: { find: jest.fn(() => chain([])), findOne: jest.fn(() => chain(null)) },
    SalaryAdvance: { find: jest.fn(filter => chain(filter.employeeId === OWN ? [advance] : [])) },
    PayrollStatement: { find: jest.fn(filter => chain(filter.employeeId === OWN ? [statement] : [])) },
    PayrollAdjustment: { find: jest.fn(filter => chain(filter.employeeId === OWN ? [adjustment] : [])) }
  };
  const service = createPayrollService({ connection: { models }, clock: () => NOW, cursorSecret: 's'.repeat(32) });
  return { service, models, statement };
}
test('R51-C240-01-UTCID01 own earnings resolves only owned statement references', async () => {
  const f = payrollFixture();
  const result = await f.service.own(sitter, {});
  expect(result).toMatchObject({ currentMonth: '2026-12', activeContractId: null, statements: [{ id: A, employeeId: OWN, status: 'PAID', breakdown: { netVnd: 8000000 } }], adjustments: [{ statementId: A, statementReference: 'PAY-001', statementPeriodStart: f.statement.periodStart, statementPeriodEnd: f.statement.periodEnd }], advances: [{ id: C, settlementConsentReference: 'ADV-001' }] });
  expect(f.models.PayrollStatement.find).toHaveBeenCalledWith({ employeeId: OWN, _id: { $in: [A] } });
  expect(f.models.SalaryAdvance.find).toHaveBeenCalledWith({ employeeId: OWN });
  expect(f.models.PayrollAdjustment.find).toHaveBeenCalledWith({ employeeId: OWN });
});
test('R51-C240-01-UTCID02 own earnings excludes another employee records', async () => {
  const f = payrollFixture();
  const result = await f.service.own({ ...sitter, userId: OTHER }, {});
  expect(result).toMatchObject({ statements: [], advances: [], adjustments: [], contracts: [] });
  expect(f.models.PayrollStatement.find).toHaveBeenCalledTimes(1);
  expect(f.models.PayrollStatement.find).toHaveBeenCalledWith({ employeeId: OTHER });
});
test('R51-C240-01-UTCID03 own earnings denies customer role before data read', async () => {
  const f = payrollFixture();
  await expect(f.service.own(customer, {})).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
  expect(f.models.PayrollStatement.find).not.toHaveBeenCalled();
});
test('R51-C240-01-UTCID04 own earnings rejects foreign employee selector', async () => {
  const f = payrollFixture();
  await expect(f.service.own(sitter, { employeeId: OTHER })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  expect(f.models.PayrollStatement.find).not.toHaveBeenCalled();
});
function cartFixture() {
  const cart = { customerId: OWN, lines: [{ productId: A, quantity: 1 }, { productId: B, quantity: 2 }, { productId: C, quantity: 3 }], version: 1 };
  const otherCart = { customerId: OTHER, lines: [{ productId: A, quantity: 1 }], version: 1 };
  const products = [A,B,C].map(_id => ({ _id, visible: true, sellingPrice: 10000, stockOnHand: 10, quantityHeld: 1 }));
  const session = {};
  const Product = { find: jest.fn(filter => chain(products.filter(p => filter._id.$in.includes(p._id)))), updateOne: jest.fn() };
  const ProductCart = { findOne: jest.fn(filter => chain(filter.customerId === OWN ? cart : otherCart)),
    updateOne: jest.fn(async (filter, update) => {
      const target = filter.customerId === OWN ? cart : otherCart;
      const ids = update.$pull.lines.productId.$in;
      if (target.lines.some(line => ids.includes(line.productId))) {
        target.lines = target.lines.filter(line => !ids.includes(line.productId)); target.version += update.$inc.version;
      }
    }) };
  const connection = { models: { Product, ProductCart }, transaction: jest.fn(async work => work(session)) };
  const service = createProductCartService({ connection, eligibility: { read: async () => ({ tierCode: 'MEMBER', discountBps: 0, prepaidOnly: false }) } });
  return { service, cart, otherCart, ProductCart, Product, products, connection, session };
}
test('R51-C241-01-UTCID01 remove selected cart lines atomically and retain unselected lines', async () => {
  const f = cartFixture();
  const result = await f.service.removeLines(customer, { productIds: [A,B] });
  expect(result).toMatchObject({ lines: [{ productId: C, quantity: 3 }], total: 30000, lineCount: 1 });
  expect(f.ProductCart.updateOne).toHaveBeenCalledWith({ customerId: OWN, 'lines.productId': { $in: [A,B] } }, { $pull: { lines: { productId: { $in: [A,B] } } }, $inc: { version: 1 } }, { session: f.session });
  expect(f.connection.transaction).toHaveBeenCalledTimes(1);
  expect(f.otherCart.lines).toEqual([{ productId: A, quantity: 1 }]);
  expect(f.products.map(p => [p.stockOnHand,p.quantityHeld])).toEqual([[10,1],[10,1],[10,1]]);
  expect(f.Product.updateOne).not.toHaveBeenCalled();
});
test('R51-C241-01-UTCID02 remove all selected lines returns an empty zero-total cart', async () => {
  const f = cartFixture();
  expect(await f.service.removeLines(customer, { productIds: [A,B,C] })).toMatchObject({ lines: [], total: 0, lineCount: 0 });
  expect(f.Product.updateOne).not.toHaveBeenCalled();
});
test('R51-C241-01-UTCID03 reject duplicate selected IDs before cart mutation', async () => {
  const f = cartFixture();
  await expect(f.service.removeLines(customer, { productIds: [A,A.toUpperCase()] })).rejects.toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });
  expect(f.ProductCart.updateOne).not.toHaveBeenCalled();
});
test('R51-C241-01-UTCID04 reject staff bulk removal before cart mutation', async () => {
  const f = cartFixture();
  await expect(f.service.removeLines({ ...customer, roles: ['STAFF'] }, { productIds: [A] })).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
  expect(f.ProductCart.updateOne).not.toHaveBeenCalled();
});
test('R51-C242-01-UTCID01 normalize multiple unique IDs', () => {
  expect(parseRemoveCartLines({ productIds: [A.toUpperCase(),B] })).toEqual({ productIds: [A,B] });
});
test('R51-C242-01-UTCID02 accept one and thirty unique IDs at array boundaries', () => {
  const thirty = Array.from({ length: 30 }, (_, i) => i.toString(16).padStart(24,'0'));
  expect(parseRemoveCartLines({ productIds: [A] })).toEqual({ productIds: [A] });
  expect(parseRemoveCartLines({ productIds: thirty })).toEqual({ productIds: thirty });
});
test('R51-C242-01-UTCID03 reject empty and over-limit selection', () => {
  const thirtyOne = Array.from({ length: 31 }, (_, i) => i.toString(16).padStart(24,'0'));
  expect(() => parseRemoveCartLines({ productIds: [] })).toThrow(expect.objectContaining({ code: 'VALIDATION_FAILED', status: 422 }));
  expect(() => parseRemoveCartLines({ productIds: thirtyOne })).toThrow(expect.objectContaining({ code: 'VALIDATION_FAILED', status: 422 }));
});
test('R51-C242-01-UTCID04 reject invalid IDs and case-insensitive duplicates', () => {
  expect(() => parseRemoveCartLines({ productIds: ['invalid'] })).toThrow(expect.objectContaining({ code: 'VALIDATION_FAILED', status: 422 }));
  expect(() => parseRemoveCartLines({ productIds: [A,A.toUpperCase()] })).toThrow(expect.objectContaining({ code: 'VALIDATION_FAILED', status: 422 }));
});
