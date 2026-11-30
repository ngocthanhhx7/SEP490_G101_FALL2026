import { ApiError, createApiClient } from './api-client.js';

const DASHBOARD_COUNTS = ['PREPARE', 'AWAITING_PICKUP', 'RETURNING', 'LOW_STOCK', 'CLAIMS_TO_CHECK'];
const ACTION_STATUSES = {
  ORDER_PREPARE: 'PLACED', ORDER_PICKUP: 'READY', ORDER_RETURN: 'BEING_RETURNED', CLAIM_CHECK: 'WAITING_CHECK'
};
const OBJECT_ID = /^[a-f\d]{24}$/iu;
const validDate = value => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const optionalDate = value => value === null || validDate(value);
const nonnegative = value => Number.isSafeInteger(value) && value >= 0;

function validAction(item) {
  return item && OBJECT_ID.test(item.id) && typeof item.code === 'string' && item.code.length > 0
    && ACTION_STATUSES[item.kind] === item.status && validDate(item.createdAt)
    && optionalDate(item.updatedAt) && optionalDate(item.pickupDeadlineAt)
    && typeof item.isOverdue === 'boolean';
}

function validStock(item) {
  return item && OBJECT_ID.test(item.id) && typeof item.code === 'string' && item.code.length > 0
    && typeof item.name === 'string' && item.name.length > 0 && nonnegative(item.stockOnHand)
    && nonnegative(item.quantityHeld) && Number.isSafeInteger(item.available)
    && item.available === item.stockOnHand - item.quantityHeld;
}

export async function readSaleStaffDashboard({ signal } = {}) {
  const request = createApiClient();
  const result = await request('/dashboards/sale-staff', { signal });
  const counts = result.data?.counts;
  if (!counts || !DASHBOARD_COUNTS.every(key => nonnegative(counts[key]))
    || !Array.isArray(result.data.actionQueue) || result.data.actionQueue.length > 10
    || !result.data.actionQueue.every(validAction)
    || !Array.isArray(result.data.lowStockItems) || result.data.lowStockItems.length > 10
    || !result.data.lowStockItems.every(validStock) || !nonnegative(result.data.lowStockThreshold)) {
    throw new ApiError('INVALID_RESPONSE', 503);
  }
  return result;
}
