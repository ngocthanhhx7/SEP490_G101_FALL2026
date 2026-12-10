import { createProductSalesApi } from '../../src/services/product-sales-api.js';
import { createProductRatingAdminApi } from '../../src/services/product-rating-admin-api.js';
import { formatRatingAverage } from '../../src/utils/product-format.js';

const envelope = (data) => ({ data, meta: { schemaVersion: 1 } });
const reply = (status, body) => ({ status, ok: status < 400, json: async () => body });

describe('product rating API clients & formatRatingAverage', () => {
  test('formatRatingAverage formats one decimal digit with Vietnamese comma', () => {
    expect(formatRatingAverage(4.6)).toBe('4,6');
    expect(formatRatingAverage(5)).toBe('5,0');
    expect(formatRatingAverage(null)).toBe('');
  });

  test('listProductRatings and submitProductRating call expected endpoints and validate DTOs', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(reply(200, envelope({
        summary: { average: 4.6, count: 12 },
        items: [{ id: 'r1', reviewerName: 'Nguyễn V. A.', rating: 5, comment: 'Tốt', submittedAt: '2026-11-24T08:00:00.000Z' }],
        page: 1,
        limit: 10,
        total: 12
      })))
      .mockResolvedValueOnce(reply(201, envelope({
        id: 'r2',
        orderId: 'o1',
        productId: 'p1',
        rating: 5,
        comment: 'Rất ngon'
      })));
    const api = createProductSalesApi({ fetchImpl, getCsrfToken: () => 'csrf-token' });

    const list = await api.listProductRatings('p1', { page: 1, limit: 10 });
    expect(list.data.summary).toEqual({ average: 4.6, count: 12 });
    expect(list.data.items[0].reviewerName).toBe('Nguyễn V. A.');
    expect(fetchImpl.mock.calls[0][0]).toBe('/api/v1/products/p1/ratings?page=1&limit=10');

    const created = await api.submitProductRating('o1', { productId: 'p1', rating: 5, comment: 'Rất ngon' });
    expect(created.id).toBe('r2');
    expect(fetchImpl.mock.calls[1][0]).toBe('/api/v1/product-orders/o1/ratings');
    expect(fetchImpl.mock.calls[1][1].headers.get('X-CSRF-Token')).toBe('csrf-token');
  });

  test('createProductRatingAdminApi lists with filters, hides with reason, and shows again with CSRF', async () => {
    const row = {
      id: 'r1',
      submittedAt: '2026-11-24T08:00:00.000Z',
      productCode: 'SP-0001',
      productName: 'Thức ăn hạt',
      orderCode: 'DH-0001',
      customerName: 'Nguyễn Văn An',
      rating: 4,
      comment: 'Ổn',
      status: 'SHOWN',
      hiddenReason: null,
      hiddenByName: null,
      hiddenAt: null
    };
    const hiddenRow = {
      ...row,
      status: 'HIDDEN',
      hiddenReason: 'Quảng cáo',
      hiddenByName: 'Admin',
      hiddenAt: '2026-11-25T09:00:00.000Z'
    };
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(reply(200, envelope({ items: [row], page: 1, limit: 20, total: 1 })))
      .mockResolvedValueOnce(reply(200, envelope(hiddenRow)))
      .mockResolvedValueOnce(reply(200, envelope(row)));

    const api = createProductRatingAdminApi({ fetchImpl, getCsrfToken: () => 'csrf-admin' });
    const list = await api.listRatings({ product: 'SP-0001', rating: '4', status: 'SHOWN', page: 1, limit: 20 });
    expect(list.data.items).toHaveLength(1);
    expect(fetchImpl.mock.calls[0][0]).toBe('/api/v1/admin/product-ratings?product=SP-0001&rating=4&status=SHOWN&page=1&limit=20');

    const hidden = await api.hideRating('r1', { reason: 'Quảng cáo' });
    expect(hidden.status).toBe('HIDDEN');
    expect(fetchImpl.mock.calls[1][0]).toBe('/api/v1/admin/product-ratings/r1/hide');
    expect(fetchImpl.mock.calls[1][1].headers.get('X-CSRF-Token')).toBe('csrf-admin');

    const shown = await api.showRating('r1');
    expect(shown.status).toBe('SHOWN');
    expect(fetchImpl.mock.calls[2][0]).toBe('/api/v1/admin/product-ratings/r1/show');
  });
});
