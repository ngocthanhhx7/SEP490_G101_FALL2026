import { expect, jest, test } from '@jest/globals';
jest.unstable_mockModule('../../../src/models/product.model.js', () => ({ productSalesModels: c => c.models }));
jest.unstable_mockModule('../../../src/services/notifications/domain-notifications.service.js',
  () => ({ createDomainNotifications: ({ connection }) => ({ productOrder: connection.notification }) }));
const { createProductOrderExpiryService } = await import('../../../src/services/product-sales/product-order-management.service.js');

const now = Date.parse('2026-11-28T04:00:00Z');
const week = 7 * 86400000;
function setup(age) {
  const order = { _id: 'a'.repeat(24), customerId: 'b'.repeat(24), channel: 'ONLINE', receiveMethod: 'DELIVERY',
    paymentMethod: 'COD', status: 'HANDED_TO_CARRIER', paid: false, version: 1, handedToCarrierAt: new Date(now-age) };
  function matches(filter) {
    return Object.entries(filter).every(([key,value]) => {
      if (value?.$lte) return order[key] <= value.$lte;
      if (value?.$ne) return order[key] !== value.$ne;
      return order[key] === value;
    });
  }
  function query(read) {
    const chain = { select: () => chain, sort: () => chain, limit: () => chain, session: () => chain, lean: async () => read() };
    return chain;
  }
  const ProductOrder = {
    find: filter => query(() => matches(filter) ? [{ ...order }] : []),
    findOne: filter => query(() => matches(filter) ? { ...order } : null),
    findOneAndUpdate: (filter, update) => query(() => {
      if (!matches(filter)) return null;
      Object.assign(order, update.$set);
      order.version += update.$inc.version;
      return { ...order };
    })
  };
  const notification = jest.fn();
  const connection = { models: { ProductOrder }, notification, transaction: async work => work({}) };
  const worker = createProductOrderExpiryService({ connection, clock: () => now });
  return { worker, order, notification };
}
test('JOB04-COD-BEFORE waits before the seven-day delivery threshold', async () => {
  const { worker, order, notification } = setup(week-1000);
  expect(await worker.runBatch()).toMatchObject({ delivered: 0, failed: 0 });
  expect(order).toMatchObject({ status: 'HANDED_TO_CARRIER', paid: false });
  expect(notification).not.toHaveBeenCalled();
});
test('JOB04-COD-WAIT keeps system-confirmed delivery unpaid until carrier collection is recorded', async () => {
  const { worker, order } = setup(week+1000);
  expect(await worker.runBatch()).toMatchObject({ delivered: 1, failed: 0 });
  expect(order).toMatchObject({ status: 'DELIVERED', deliveredBy: 'SYSTEM', paid: false });
});
test('JOB04-COD-REPEAT notifies once across two worker scans', async () => {
  const { worker, order, notification } = setup(week+1000);
  expect(await worker.runBatch()).toMatchObject({ delivered: 1, failed: 0 });
  const version = order.version;
  expect(await worker.runBatch()).toMatchObject({ delivered: 0, failed: 0 });
  expect(order.version).toBe(version);
  expect(notification).toHaveBeenCalledTimes(1);
});
