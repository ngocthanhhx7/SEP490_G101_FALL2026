import { readPagination } from './pagination-response.js';
import { ApiError, createApiClient } from './api-client.js';

const STATUSES = ['SHOWN', 'HIDDEN'];
const text = (value) => typeof value === 'string' && value.length > 0;
const invalid = () => { throw new ApiError('INVALID_RESPONSE', 200); };

function checkAdminRating(row) {
  if (!row || !text(row.id) || !text(row.submittedAt) || !text(row.productCode) || !text(row.productName)
    || !text(row.orderCode) || !text(row.customerName)
    || !Number.isSafeInteger(row.rating) || row.rating < 1 || row.rating > 5
    || typeof row.comment !== 'string' || !STATUSES.includes(row.status)) invalid();
  if (row.status === 'HIDDEN' && (typeof row.hiddenReason !== 'string' || !text(row.hiddenAt))) invalid();
  return row;
}

function notPending(response) {
  if (response.pending) throw new ApiError('COMMAND_PENDING', 202);
  return response;
}

function buildListParams({ product = '', rating = '', status = 'ALL', from = '', to = '', page = 1, limit = 20 } = {}) {
  const params = new globalThis.URLSearchParams();
  if (product) params.set('product', product);
  if (rating) params.set('rating', String(rating));
  if (status && status !== 'ALL') params.set('status', status);
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  params.set('page', String(page));
  params.set('limit', String(limit));
  return params;
}

// Admin & Sale Staff transport for Product Ratings (R3 UC-98 + read-only Sale Staff quality view).
export function createProductRatingAdminApi(options) {
  const request = createApiClient(options);
  const id = encodeURIComponent;
  return {
    async listRatings(filters = {}, { signal } = {}) {
      const params = buildListParams(filters);
      const response = await request(`/admin/product-ratings?${params.toString()}`, { signal });
      if (!response.data || !Array.isArray(response.data.items)) invalid();
      const pageInfo = readPagination(response.data);
      return {
        ...response,
        data: {
          items: response.data.items.map(checkAdminRating),
          summary: response.data.summary ?? null,
          total: pageInfo.total
        },
        meta: { ...response.meta, page: pageInfo }
      };
    },
    async listSaleStaffRatings(filters = {}, { signal } = {}) {
      const params = buildListParams(filters);
      const response = await request(`/sale-staff/product-ratings?${params.toString()}`, { signal });
      if (!response.data || !Array.isArray(response.data.items)) invalid();
      const pageInfo = readPagination(response.data);
      return {
        ...response,
        data: {
          items: response.data.items.map(checkAdminRating),
          summary: response.data.summary ?? null,
          total: pageInfo.total
        },
        meta: { ...response.meta, page: pageInfo }
      };
    },
    async hideRating(ratingId, { reason }) {
      const response = notPending(await request(`/admin/product-ratings/${id(ratingId)}/hide`, {
        method: 'POST',
        body: { reason }
      }));
      return checkAdminRating(response.data);
    },
    async showRating(ratingId) {
      const response = notPending(await request(`/admin/product-ratings/${id(ratingId)}/show`, {
        method: 'POST',
        body: {}
      }));
      return checkAdminRating(response.data);
    }
  };
}
