import { readPagination } from './pagination-response.js';
import { ApiError, createApiClient } from './api-client.js';

const CATEGORIES = ['FOOD', 'ACCESSORY'];
const PET_TYPES = ['DOG', 'CAT'];
const RECEIVE_METHODS = ['DELIVERY', 'PICKUP'];
const PAYMENT_METHODS = ['COD', 'PAY_AT_SHOP', 'PREPAID'];
const DELIVERED_BY_VALUES = ['CUSTOMER', 'STAFF', 'SYSTEM'];
const ORDER_REFUND_SOURCES = ['ORDER', 'FAULTY_PRODUCT_CLAIM', 'ORDER_COMPLAINT'];
// The only page a payment link may open: payOS's own checkout (GBR-36). Anything else is not followed.
const PAYOS_CHECKOUT = /^https:\/\/pay\.payos\.vn\/web\//u;
const money = (value) => Number.isSafeInteger(value) && value >= 0;
const text = (value) => typeof value === 'string' && value.length > 0;
const invalid = () => { throw new ApiError('INVALID_RESPONSE', 200); };

function checkProduct(row) {
  if (!row || !text(row.id) || !text(row.code) || !text(row.name) || !CATEGORIES.includes(row.category)
    || !PET_TYPES.includes(row.petType) || !money(row.sellingPrice) || !money(row.available)
    || typeof row.inStock !== 'boolean' || !Array.isArray(row.photos)) invalid();
  if (row.ratingCount !== undefined && !money(row.ratingCount)) invalid();
  if (row.ratingAverage !== undefined && row.ratingAverage !== null
    && (typeof row.ratingAverage !== 'number' || !Number.isFinite(row.ratingAverage)
      || row.ratingAverage < 1 || row.ratingAverage > 5)) invalid();
  return row;
}
function checkPublicRating(row) {
  if (!row || !text(row.id) || !text(row.reviewerName)
    || !Number.isSafeInteger(row.rating) || row.rating < 1 || row.rating > 5
    || typeof row.comment !== 'string' || !text(row.submittedAt)) invalid();
  return row;
}
function checkRatingSummary(summary) {
  if (!summary || !money(summary.count)
    || (summary.average !== null && (typeof summary.average !== 'number' || !Number.isFinite(summary.average)
      || summary.average < 1 || summary.average > 5))) invalid();
  return summary;
}
function checkRatingDistribution(distribution) {
  if (distribution === undefined) return null;
  if (!distribution || typeof distribution !== 'object' || Array.isArray(distribution)) invalid();
  for (const star of [1, 2, 3, 4, 5]) {
    if (!money(distribution[star] ?? 0)) invalid();
  }
  return distribution;
}
function checkCart(cart) {
  if (!cart || !Array.isArray(cart.lines) || !money(cart.lineCount) || !money(cart.subtotal) || !money(cart.total)
    || !money(cart.deliveryFee) || typeof cart.hasUnavailable !== 'boolean'
    || (cart.tierDiscount !== undefined && (!money(cart.tierDiscount) || cart.total !== cart.subtotal - cart.tierDiscount))
    || (cart.prepaidOnly !== undefined && typeof cart.prepaidOnly !== 'boolean')) invalid();
  for (const line of cart.lines) {
    if (!text(line.productId) || !money(line.unitPrice) || !money(line.quantity) || !money(line.lineTotal)
      || !money(line.available) || typeof line.purchasable !== 'boolean' || typeof line.exceedsAvailable !== 'boolean') invalid();
  }
  return cart;
}
function checkOrder(order) {
  if (!order || !text(order.id) || !text(order.code) || !RECEIVE_METHODS.includes(order.receiveMethod)
    || !PAYMENT_METHODS.includes(order.paymentMethod) || typeof order.paid !== 'boolean' || !text(order.status)
    || !Array.isArray(order.lines) || !money(order.subtotal) || !money(order.shippingFee) || !money(order.total)
    || (order.tierDiscount !== undefined && (!money(order.tierDiscount) || order.tierDiscount > order.subtotal
      || order.total !== order.subtotal - order.tierDiscount + order.shippingFee))
    || (order.paymentDeadlineAt !== undefined && order.paymentDeadlineAt !== null && !text(order.paymentDeadlineAt))
    || (order.autoDeliverAt !== undefined && order.autoDeliverAt !== null && !text(order.autoDeliverAt))
    || (order.deliveredBy !== undefined && order.deliveredBy !== null && !DELIVERED_BY_VALUES.includes(order.deliveredBy))) invalid();
  return order;
}
function notPending(response) {
  if (response.pending) throw new ApiError('COMMAND_PENDING', 202);
  return response;
}

// Transport and DTO validation only. Prices, stock and totals are always the backend's numbers.
export function createProductSalesApi(options) {
  const request = createApiClient(options);
  const id = encodeURIComponent;
  return {
    async listProducts({ search, category, petType, minPrice, maxPrice, inStock, minRating, sort, page, limit } = {}, { signal } = {}) {
      const params = new globalThis.URLSearchParams();
      if (search) params.set('search', search);
      if (category) params.set('category', category);
      if (petType) params.set('petType', petType);
      if (minPrice !== undefined && minPrice !== '') params.set('minPrice', String(minPrice));
      if (maxPrice !== undefined && maxPrice !== '') params.set('maxPrice', String(maxPrice));
      if (inStock !== undefined && inStock !== '') params.set('inStock', String(inStock));
      if (minRating !== undefined && minRating !== '') params.set('minRating', String(minRating));
      if (sort && sort !== 'default') params.set('sort', sort);
      if (page !== undefined) params.set('page', page);
      if (limit !== undefined) params.set('limit', limit);
      const query = params.toString();
      const response = await request(`/products${query ? `?${query}` : ''}`, { signal });
      if (!Array.isArray(response.data?.items)) invalid();
      const paging = response.data;
      if (paging.page !== undefined && (!Number.isSafeInteger(paging.page) || paging.page < 1
        || !Number.isSafeInteger(paging.limit) || paging.limit < 1 || !money(paging.total))) invalid();
      return { ...response, data: paging.items.map(checkProduct), meta: { ...response.meta,
        ...(paging.page !== undefined ? { page: { page: paging.page, limit: paging.limit, total: paging.total } } : {}) } };
    },
    async getProduct(productId, { signal } = {}) {
      const response = await request(`/products/${id(productId)}`, { signal });
      checkProduct(response.data);
        if (typeof response.data.description !== 'string'
          || (response.data.soldQuantity !== undefined && !money(response.data.soldQuantity))) invalid();
      return response;
    },
    async listProductRatings(productId, { page = 1, limit = 10 } = {}, { signal } = {}) {
      const response = await request(`/products/${id(productId)}/ratings?page=${page}&limit=${limit}`, { signal });
      if (!response.data || !Array.isArray(response.data.items)) invalid();
      const summary = checkRatingSummary(response.data.summary);
      const distribution = checkRatingDistribution(response.data.distribution);
      const items = response.data.items.map(checkPublicRating);
      return {
        ...response,
        data: { summary, ...(distribution ? { distribution } : {}), items },
        meta: { ...response.meta, page: readPagination(response.data) }
      };
    },
    async submitProductRating(orderId, { productId, rating, comment = '' }) {
      const response = notPending(await request(`/product-orders/${id(orderId)}/ratings`, {
        method: 'POST',
        body: { productId, rating, comment }
      }));
      const row = response.data;
      if (!row || !text(row.id) || !text(row.productId) || !Number.isSafeInteger(row.rating)) invalid();
      return row;
    },
    async getProductCustomerPrice(productId, { signal } = {}) {
      const response = await request(`/products/${id(productId)}/customer-price`, { signal });
      const price = response.data;
      if (!price || !money(price.unitPrice) || !money(price.unitDiscount) || !money(price.discountedUnitPrice)
        || price.discountedUnitPrice !== price.unitPrice - price.unitDiscount || !money(price.discountBps)
        || price.discountBps > 10000 || !['MEMBER', 'SILVER', 'GOLD'].includes(price.tierCode)) invalid();
      return response;
    },
    async getCart({ signal } = {}) {
      const response = await request('/product-cart', { signal });
      return { ...response, data: checkCart(response.data) };
    },
    async addToCart(productId, quantity) {
      const response = notPending(await request('/product-cart/lines', { method: 'POST', body: { productId, quantity } }));
      return checkCart(response.data);
    },
    async setCartLine(productId, quantity) {
      const response = notPending(await request(`/product-cart/lines/${id(productId)}`, { method: 'PATCH', body: { quantity } }));
      return checkCart(response.data);
    },
    async removeCartLine(productId) {
      const response = notPending(await request(`/product-cart/lines/${id(productId)}`, { method: 'DELETE' }));
      return checkCart(response.data);
    },
    async removeCartLines(productIds) {
      const response = notPending(await request('/product-cart/lines/remove', { method: 'POST', body: { productIds } }));
      return checkCart(response.data);
    },
    async addresses({ signal } = {}) {
      const [response, catalog] = await Promise.all([
        request('/pet-care/addresses', { signal }),
        request('/pet-care/catalog', { signal })
      ]);
      const areas = catalog.data?.workAreas;
      if (!Array.isArray(areas) || areas.some(area => !text(area?.code))
        || !Array.isArray(response.data) || response.data.some(address => !address || !text(address.id ?? address._id)
          || !text(address.label) || !text(address.areaCode))) invalid();
      // Delivery uses current coverage. The saved-address served flag also requires a confirmed pin.
      const activeAreaCodes = new Set(areas.map(area => area.code));
      return { ...response, data: response.data.map(address => ({ ...address, areaOpen: activeAreaCodes.has(address.areaCode) })) };
    },
    async placeOrder(body, idempotencyKey) {
      const response = notPending(await request('/product-orders', { method: 'POST', body, idempotencyKey }));
      return checkOrder(response.data);
    },
    // The payOS page of a prepaid order that is not paid yet (UC-62 step 7). The caller opens `checkoutUrl`.
    async createPaymentLink(orderId) {
      const response = notPending(await request(`/product-orders/${encodeURIComponent(orderId)}/payment-link`, { method: 'POST', body: {} }));
      if (!PAYOS_CHECKOUT.test(response.data?.checkoutUrl ?? '')) invalid();
      return response.data;
    },
    async confirmSimulatedPayment(orderId) {
      const response = notPending(await request(`/product-orders/${encodeURIComponent(orderId)}/simulated-payment`, { method: 'POST', body: {} }));
      return response.data;
    },
    async getOrder(orderId, { signal } = {}) {
      return { data: checkOrder((await request(`/product-orders/${encodeURIComponent(orderId)}`, { signal })).data) };
    },
    async listOrders({ signal, page = 1, limit = 20, search, date, status } = {}) {
      const params = new globalThis.URLSearchParams({ page, limit });
      if (search) params.set('search', search);
      if (date) params.set('date', date);
      if (status) params.set('status', status);
      const response = await request(`/product-orders?${params}`, { signal });
      if (!Array.isArray(response.data?.items)) invalid();
      return { ...response, data: response.data.items.map(checkOrder), meta: { ...response.meta, page: readPagination(response.data) } };
    },
    async cancelOrder(orderId, { expectedVersion, idempotencyKey } = {}) {
      const body = expectedVersion !== undefined ? { expectedVersion } : {};
      const response = notPending(await request(`/product-orders/${encodeURIComponent(orderId)}/cancel`, {
        method: 'POST',
        body,
        ...(idempotencyKey ? { idempotencyKey } : {})
      }));
      return checkOrder(response.data);
    },
    async confirmReceived(orderId) {
      const response = notPending(await request(`/product-orders/${id(orderId)}/confirm-received`, { method: 'POST', body: {} }));
      return checkOrder(response.data);
    },
    // Admin "Order refunds" tab on Refund Processing (cancelled/returned orders, faulty claims, order complaints).
    async listOrderRefunds({ signal, page = 1, limit = 20 } = {}) {
      const response = await request(`/admin/product-orders/refunds?page=${page}&limit=${limit}`, { signal });
      if (!Array.isArray(response.data?.items)) invalid();
      const items = response.data.items.map((item) => {
        checkOrder(item);
        if (item.refundMarked !== true || !money(item.refundAmountVnd)) invalid();
        if (item.refundSource !== undefined && !ORDER_REFUND_SOURCES.includes(item.refundSource)) invalid();
        if (item.sourceCode !== undefined && !text(item.sourceCode)) invalid();
        if (item.recordedAt !== undefined && item.recordedAt !== null && !text(item.recordedAt)) invalid();
        return item;
      });
      return {
        ...response,
        data: { items, total: readPagination(response.data).total },
        meta: { ...response.meta, page: readPagination(response.data) }
      };
    }
  };
}
