import { expect, jest, test } from '@jest/globals';
import { createSaleStaffDashboardService, sortSaleStaffActions } from '../../src/services/product-sales/sale-staff-dashboard.service.js';
import { createStockLowFilters } from '../../src/services/product-sales/stock-low-filter.js';

const STOCK_LOW_FILTER = createStockLowFilters(5).lowFilter;

const at = value => new Date(`2026-11-30T${value}:00.000Z`);
const row = (id, code, status, createdAt, extra = {}) => ({ _id: id, code, status, createdAt: at(createdAt),
  updatedAt: at(createdAt), ...extra });

function query(rows) {
  return { select: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(),
    lean: jest.fn(async () => rows) };
}

test('builds one bounded action queue with pickup deadlines, return updates and claim submission time', async () => {
  const orders = {
    ready: [row('a', 'DH-0001', 'READY', '06:00', { pickupDeadlineAt: at('09:00') }),
      row('b', 'DH-0002', 'READY', '06:00', { pickupDeadlineAt: at('11:00') })],
    undated: [], returning: [row('c', 'DH-0003', 'BEING_RETURNED', '04:00', { updatedAt: at('08:00') })],
    placed: [row('d', 'DH-0004', 'PLACED', '05:00')]
  };
  const ProductOrder = {
    aggregate: jest.fn(() => ({ option: async () => [
      { _id: 'PLACED', count: 1 }, { _id: 'READY', count: 2 }, { _id: 'BEING_RETURNED', count: 1 }
    ] })),
    find: jest.fn(filter => query(filter.status === 'READY'
      ? filter.pickupDeadlineAt === null ? orders.undated : orders.ready
      : filter.status === 'BEING_RETURNED' ? orders.returning : orders.placed))
  };
  const Product = {
    countDocuments: jest.fn(async () => 1),
    aggregate: jest.fn(() => ({ option: async () => [
      { _id: 'p', code: 'SP-0001', name: 'Hạt', stockOnHand: 4, quantityHeld: 2, available: 2 }
    ] }))
  };
  const FaultyProductClaim = {
    countDocuments: jest.fn(async () => 1),
    find: jest.fn(() => query([row('e', 'KN-0001', 'WAITING_CHECK', '07:00')]))
  };
  const service = createSaleStaffDashboardService({ models: { Product, ProductOrder, FaultyProductClaim },
    clock: () => +at('10:00') });
  const result = await service.read({ state: 'ACTIVE', roles: ['SALE_STAFF'] });

  expect(result.counts).toEqual({ PREPARE: 1, AWAITING_PICKUP: 2, RETURNING: 1, LOW_STOCK: 1, CLAIMS_TO_CHECK: 1 });
  expect(result.actionQueue.map(item => [item.kind, item.code, item.isOverdue])).toEqual([
    ['ORDER_PICKUP', 'DH-0001', true], ['ORDER_PICKUP', 'DH-0002', false],
    ['CLAIM_CHECK', 'KN-0001', false], ['ORDER_RETURN', 'DH-0003', false], ['ORDER_PREPARE', 'DH-0004', false]
  ]);
  expect(result.actionQueue.find(item => item.kind === 'ORDER_RETURN').updatedAt).toEqual(at('08:00'));
  expect(result.actionQueue.find(item => item.kind === 'CLAIM_CHECK').createdAt).toEqual(at('07:00'));
  expect(result.lowStockItems).toEqual([{ id: 'p', code: 'SP-0001', name: 'Hạt', stockOnHand: 4, quantityHeld: 2, available: 2 }]);
  expect(Product.countDocuments).toHaveBeenCalledWith(STOCK_LOW_FILTER);
  expect(Product.aggregate.mock.calls[0][0]).toEqual(expect.arrayContaining([
    { $match: STOCK_LOW_FILTER }, { $sort: { available: 1, _id: 1 } }, { $limit: 10 }
  ]));
  expect(ProductOrder.find.mock.calls.every(([filter]) => filter.channel.$ne === 'COUNTER')).toBe(true);
  expect(ProductOrder.find).toHaveBeenCalledWith(expect.objectContaining({ status: { $in: ['PLACED'] },
    $nor: [{ paymentMethod: 'PREPAID', paid: { $ne: true } }] }));
});

test('counts To prepare without unpaid prepaid orders and uses the configured low-stock threshold', async () => {
  const ProductOrder = {
    aggregate: jest.fn(() => ({ option: async () => [{ _id: 'PLACED', count: 3, unpaidPrepaid: 1 }, { _id: 'READY', count: 1, unpaidPrepaid: 0 }] })),
    find: jest.fn(() => query([]))
  };
  const Product = { countDocuments: jest.fn(async () => 0), aggregate: jest.fn(() => ({ option: async () => [] })) };
  const FaultyProductClaim = { countDocuments: jest.fn(async () => 0), find: jest.fn(() => query([])) };
  const service = createSaleStaffDashboardService({ models: { Product, ProductOrder, FaultyProductClaim }, lowStockThreshold: 2 });
  const result = await service.read({ state: 'ACTIVE', roles: ['SALE_STAFF'] });

  expect(result.counts).toMatchObject({ PREPARE: 2, AWAITING_PICKUP: 1 });
  expect(result.lowStockThreshold).toBe(2);
  expect(Product.countDocuments).toHaveBeenCalledWith(createStockLowFilters(2).lowFilter);
});

test('queue keeps only the ten most urgent records and places undated pickups last within the pickup group', () => {
  const items = Array.from({ length: 12 }, (_, index) => ({ id: String(index).padStart(2, '0'), kind: 'ORDER_PREPARE',
    createdAt: at('06:00'), isOverdue: false }));
  items.push({ id: 'undated', kind: 'ORDER_PICKUP', pickupDeadlineAt: null, isOverdue: false });
  items.push({ id: 'due', kind: 'ORDER_PICKUP', pickupDeadlineAt: at('11:00'), isOverdue: false });
  const result = sortSaleStaffActions(items);
  expect(result).toHaveLength(10);
  expect(result.slice(0, 2).map(item => item.id)).toEqual(['due', 'undated']);
  expect(result.at(-1).id).toBe('07');
});
