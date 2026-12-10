import { PRODUCT_ORDER_TAB_STATUSES } from '../../constants/product-fields.js';
import { COUNTER_CHANNEL } from '../../constants/counter-sale-fields.js';

// R3 Order Management / UC-64: a prepaid order that is not paid yet cannot be prepared, so it is not in the tab
// To prepare (it shows in All as waiting for payment until JOB-04 cancels it). The query form and the aggregation
// form below state the same rule; keep them together.
const UNPAID_PREPAID_FILTER = Object.freeze({ paymentMethod: 'PREPAID', paid: { $ne: true } });
const UNPAID_PREPAID_EXPRESSION = Object.freeze({ $and: [{ $eq: ['$paymentMethod', 'PREPAID'] }, { $ne: ['$paid', true] }] });
const TABS_WITHOUT_UNPAID_PREPAID = new Set(['PREPARE']);

// The orders of one Order Management tab. The list, the tab counts and the Sale Staff Dashboard (UC-94) all use it.
export function productOrderTabFilter(tab) {
  const filter = { channel: { $ne: COUNTER_CHANNEL }, status: { $in: [...PRODUCT_ORDER_TAB_STATUSES[tab]] } };
  if (TABS_WITHOUT_UNPAID_PREPAID.has(tab)) filter.$nor = [UNPAID_PREPAID_FILTER];
  return filter;
}

export async function readProductOrderTabCounts(ProductOrder) {
  const grouped = await ProductOrder.aggregate([
    { $match: { channel: { $ne: COUNTER_CHANNEL }, status: { $in: [...new Set(Object.values(PRODUCT_ORDER_TAB_STATUSES).flat())] } } },
    { $group: { _id: '$status', count: { $sum: 1 }, unpaidPrepaid: { $sum: { $cond: [UNPAID_PREPAID_EXPRESSION, 1, 0] } } } }
  ]).option({ maxTimeMS: 5000 });
  const byStatus = new Map(grouped.map(row => [row._id, row]));
  return Object.fromEntries(Object.entries(PRODUCT_ORDER_TAB_STATUSES).map(([key, statuses]) =>
    [key, statuses.reduce((sum, status) => {
      const row = byStatus.get(status);
      if (!row) return sum;
      return sum + row.count - (TABS_WITHOUT_UNPAID_PREPAID.has(key) ? row.unpaidPrepaid ?? 0 : 0);
    }, 0)]));
}
