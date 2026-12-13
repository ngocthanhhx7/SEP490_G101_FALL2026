import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { Types } from 'mongoose';
import { knownDefect } from './support/known-defect.js';
import { startMemoryMongo } from './support/memory-mongo.js';
import { createProductRatingService, readProductRatingSummaries } from '../../../src/services/product-sales/product-rating.service.js';
import { parseAdminRatingListQuery, parseHideProductRating, parseSubmitProductRating } from '../../../src/validators/product-rating.validator.js';

// R51 · Report 5.1 · UC-97 Rate Product, UC-98 Hide Product Rating, UC-56. Expected results: Report 3 GBR-54, MSG01/MSG185.
const NOW = Date.parse('2026-12-14T03:00:00Z'), DAY = 86400000, WINDOW = 30 * DAY;
const oid = () => new Types.ObjectId();
const actor = role => ({ userId: String(oid()), state: 'ACTIVE', roles: [role], expiresAt: NOW + DAY });
const customer = actor('CUSTOMER'), admin = actor('ADMIN'), sale = actor('SALE_STAFF');
const productId = oid(), otherProductId = oid();
let db, ratings;

beforeAll(async () => {
  db = await startMemoryMongo('synthetic_r51_product_ratings');
  ratings = createProductRatingService({ connection: db.connection, clock: () => NOW });
  await db.ready();
}, 600000);
afterAll(async () => { await db?.stop(); }, 30000);
beforeEach(async () => {
  await db.clear();
  await db.col('users').insertMany([{ _id: new Types.ObjectId(customer.userId), displayName: 'Nguyễn Văn An', roles: ['CUSTOMER'], state: 'ACTIVE' }, { _id: new Types.ObjectId(admin.userId), displayName: 'Quản trị giả lập', roles: ['ADMIN'], state: 'ACTIVE' }]);
  await db.connection.models.Product.collection.insertOne({ _id: productId, code: 'SP-0001', name: 'Hạt cho mèo', visible: true, deletedAt: null });
});
let sequence = 0;
async function order(over = {}) {
  const row = { _id: oid(), idempotencyKey: `r51-${++sequence}`, code: `DH-${sequence}`, channel: 'ONLINE', customerId: new Types.ObjectId(customer.userId), status: 'DELIVERED', deliveredAt: new Date(NOW - DAY), lines: [{ productId, productCode: 'SP-0001', productName: 'Hạt cho mèo', quantity: 1 }], ...over };
  await db.connection.models.ProductOrder.collection.insertOne(row); return String(row._id);
}
async function rated(over = {}) {
  const row = { _id: oid(), orderId: oid(), orderCode: 'DH-9', productId, productCode: 'SP-0001', productName: 'Hạt cho mèo', customerId: new Types.ObjectId(customer.userId), customerName: 'Nguyễn Văn An', rating: 5, comment: 'Mèo thích', submittedAt: new Date(NOW - DAY), status: 'SHOWN', version: 0, ...over };
  await db.connection.models.ProductRating.collection.insertOne(row); return String(row._id);
}
const hidden = { status: 'HIDDEN', hiddenReason: 'Có số điện thoại', hiddenByName: 'Quản trị giả lập', hiddenBy: oid(), hiddenAt: new Date(NOW) };
const stars = { productId: String(productId), rating: 5, comment: ' Mèo rất thích ' };

describe('PRODUCT-RATE-01 submit', () => {
  it('PRODUCT-RATE-01-UTCID01 delivered order saves 5-star rating and displays immediately with masked name', async () => {
    await expect(ratings.submit(customer, await order(), stars)).resolves.toMatchObject({ rating: 5, comment: 'Mèo rất thích', reviewerName: 'Nguyễn V. A.', status: 'SHOWN' });
  });
  it('PRODUCT-RATE-01-UTCID02 rejects duplicate rating for same product in same order including concurrent calls', async () => {
    const orderId = await order();
    const results = await Promise.allSettled([ratings.submit(customer, orderId, stars), ratings.submit(customer, orderId, stars)]);
    expect(results.map(row => row.status).sort()).toEqual(['fulfilled', 'rejected']);
    await expect(ratings.submit(customer, orderId, stars)).rejects.toMatchObject({ status: 409, code: 'PRODUCT_RATING_ALREADY_SUBMITTED', details: { messageCode: 'MSG185' } });
    expect(await db.connection.models.ProductRating.countDocuments()).toBe(1);
  });
  it('PRODUCT-RATE-01-UTCID03 counter sale order cannot be rated', async () => {
    await expect(ratings.submit(customer, await order({ channel: 'COUNTER', status: 'PAID' }), stars)).rejects.toMatchObject({ status: 409 });
  });
  it('PRODUCT-RATE-01-UTCID04 undelivered order cannot be rated', async () => {
    await expect(ratings.submit(customer, await order({ status: 'HANDED_TO_CARRIER', deliveredAt: null }), stars)).rejects.toMatchObject({ status: 409, code: 'PRODUCT_RATING_ORDER_NOT_ELIGIBLE' });
  });
  it('PRODUCT-RATE-01-UTCID05 accepts rating at exact 30-day deadline and rejects 1 ms later with MSG185', async () => {
    await expect(ratings.submit(customer, await order({ status: 'PICKED_UP', deliveredAt: new Date(NOW - WINDOW) }), stars)).resolves.toMatchObject({ rating: 5 });
    await expect(ratings.submit(customer, await order({ deliveredAt: new Date(NOW - WINDOW - 1) }), stars)).rejects.toMatchObject({ status: 409, details: { messageCode: 'MSG185' } });
  });
  it('PRODUCT-RATE-01-UTCID06 cannot rate another customer order', async () => {
    await expect(ratings.submit(customer, await order({ customerId: oid() }), stars)).rejects.toMatchObject({ status: 403 });
  });
});
describe('PRODUCT-RATE-02 readProductRatingSummaries', () => {
  const read = async ids => [...await readProductRatingSummaries(db.connection.models.ProductRating, ids)];
  it('PRODUCT-RATE-02-UTCID01 computes average, count, and per-star distribution', async () => {
    await rated({ rating: 5 }); await rated({ rating: 4 });
    expect(await read([productId])).toEqual([[String(productId), { average: 4.5, count: 2, distribution: { 1: 0, 2: 0, 3: 0, 4: 1, 5: 1 } }]]);
  });
  it('PRODUCT-RATE-02-UTCID02 excludes hidden ratings from average and count', async () => {
    await rated({ rating: 5 }); await rated({ rating: 1, ...hidden });
    expect(await read([productId])).toEqual([[String(productId), expect.objectContaining({ average: 5, count: 1 })]]);
  });
  it('PRODUCT-RATE-02-UTCID03 returns empty summary for unrated product or empty product IDs list', async () => {
    expect(await read([otherProductId])).toEqual([]); expect(await read([])).toEqual([]);
  });
});
describe('PRODUCT-RATE-03 listPublic', () => {
  it('PRODUCT-RATE-03-UTCID01 lists newest first with masked name without leaking customerId or orderId', async () => {
    await rated({ comment: 'Cũ', submittedAt: new Date(NOW - 2 * DAY) }); await rated({ comment: 'Mới' });
    const result = await ratings.listPublic(String(productId), {});
    expect(result.items.map(row => row.comment)).toEqual(['Mới', 'Cũ']);
    expect(Object.keys(result.items[0]).sort()).toEqual(['comment', 'id', 'rating', 'reviewerName', 'submittedAt']);
    expect(result.items[0].reviewerName).toBe('Nguyễn V. A.');
  });
  it('PRODUCT-RATE-03-UTCID02 hidden ratings do not appear on public product page', async () => {
    await rated(hidden);
    await expect(ratings.listPublic(String(productId), {})).resolves.toMatchObject({ items: [], summary: { average: null, count: 0 } });
  });
  it('PRODUCT-RATE-03-UTCID03 unavailable or missing product returns 404', async () => {
    await expect(ratings.listPublic(String(otherProductId), {})).rejects.toMatchObject({ status: 404 });
  });
});
describe('PRODUCT-RATE-04 hide', () => {
  it('PRODUCT-RATE-04-UTCID01 Admin hides rating storing reason, actor, and timestamp without notifying customer', async () => {
    await expect(ratings.hide(admin, await rated(), { reason: ' Có số điện thoại ' })).resolves.toMatchObject({ status: 'HIDDEN', hiddenReason: 'Có số điện thoại', hiddenByName: 'Quản trị giả lập', hiddenAt: new Date(NOW) });
    expect(await db.col('notifications').countDocuments()).toBe(0);
  });
  it('PRODUCT-RATE-04-UTCID02 Sale Staff cannot hide ratings', async () => {
    await expect(ratings.hide(sale, await rated(), { reason: 'Quảng cáo' })).rejects.toMatchObject({ status: 403 });
  });
  it('PRODUCT-RATE-04-UTCID03 cannot hide an already hidden rating', async () => {
    await expect(ratings.hide(admin, await rated(hidden), { reason: 'Quảng cáo' })).rejects.toMatchObject({ status: 409, code: 'PRODUCT_RATING_STATE_CONFLICT' });
  });
});
describe('PRODUCT-RATE-05 show', () => {
  it('PRODUCT-RATE-05-UTCID01 restores hidden rating back into summary average', async () => {
    await expect(ratings.show(admin, await rated(hidden))).resolves.toMatchObject({ status: 'SHOWN', hiddenReason: null });
    expect((await readProductRatingSummaries(db.connection.models.ProductRating, [productId])).get(String(productId)).count).toBe(1);
  });
  it('PRODUCT-RATE-05-UTCID02 cannot show an already shown rating', async () => {
    await expect(ratings.show(admin, await rated())).rejects.toMatchObject({ status: 409, code: 'PRODUCT_RATING_STATE_CONFLICT' });
  });
  it('PRODUCT-RATE-05-UTCID03 Sale Staff cannot restore hidden ratings', async () => {
    await expect(ratings.show(sale, await rated(hidden))).rejects.toMatchObject({ status: 403 });
  });
});
describe('PRODUCT-RATE-06 listAdmin', () => {
  it('PRODUCT-RATE-06-UTCID01 filters by product code, rating, and status showing full customer name and hidden reason', async () => {
    await rated({ rating: 1, ...hidden }); await rated({ rating: 5 });
    await expect(ratings.listAdmin(admin, { product: 'SP-0001', rating: '1', status: 'HIDDEN' })).resolves.toMatchObject({ total: 1, items: [{ customerName: 'Nguyễn Văn An', rating: 1, hiddenReason: 'Có số điện thoại', hiddenByName: 'Quản trị giả lập' }] });
  });
  it('PRODUCT-RATE-06-UTCID02 customer cannot access admin ratings list', async () => {
    await expect(ratings.listAdmin(customer, {})).rejects.toMatchObject({ status: 403 });
  });
  it('PRODUCT-RATE-06-UTCID03 paginates 21 ratings into 20 on page 1 and 1 on page 2', async () => {
    for (let index = 0; index < 21; index++) await rated({ submittedAt: new Date(NOW - index) });
    const pages = [await ratings.listAdmin(admin, {}), await ratings.listAdmin(admin, { page: '2' })];
    expect(pages.map(page => [page.items.length, page.total])).toEqual([[20, 21], [1, 21]]);
  });
});
describe('PRODUCT-RATE-07 listForSaleStaff', () => {
  it('PRODUCT-RATE-07-UTCID01 Sale Staff sees shown ratings with masked customer name and no customerId', async () => {
    await rated();
    const result = await ratings.listForSaleStaff(sale, {});
    expect(result.items[0]).toMatchObject({ customerName: 'Nguyễn V. A.', rating: 5 }); expect(result.items[0]).not.toHaveProperty('customerId');
  });
  it('PRODUCT-RATE-07-UTCID02 customer cannot access Sale Staff ratings list', async () => {
    await expect(ratings.listForSaleStaff(customer, {})).rejects.toMatchObject({ status: 403 });
  });
  // Report 3 GBR-54, UC-98: a hidden rating is shown only to the Admin.
  const saleStaffItems = async () => {
    await rated(hidden);
    return (await ratings.listForSaleStaff(sale, {})).items;
  };
  it('PRODUCT-RATE-07-UTCID03 hidden ratings are not shown to Sale Staff', knownDefect({
    report3: async () => { expect(await saleStaffItems()).toEqual([]); },
    current: async () => { expect(await saleStaffItems()).toEqual([expect.objectContaining({ status: 'HIDDEN', hiddenReason: 'Có số điện thoại' })]); }
  }));
});
describe('PRODUCT-RATE-IN-01 parseSubmitProductRating', () => {
  it('PRODUCT-RATE-IN-01-UTCID01 parses rating and trims optional comment', () => {
    expect(parseSubmitProductRating(stars)).toEqual({ ...stars, comment: 'Mèo rất thích' });
    expect(parseSubmitProductRating({ productId: String(productId), rating: 1 })).toEqual({ productId: String(productId), rating: 1, comment: '' });
  });
  it('PRODUCT-RATE-IN-01-UTCID02 missing star rating returns MSG01', () => {
    expect(() => parseSubmitProductRating({ productId: String(productId) })).toThrow(expect.objectContaining({ status: 422, details: expect.objectContaining({ messageCode: 'MSG01' }) }));
  });
  it('PRODUCT-RATE-IN-01-UTCID03 rejects 0-star and 6-star ratings', () => {
    for (const rating of [0, 6]) expect(() => parseSubmitProductRating({ ...stars, rating })).toThrow(expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' }));
  });
  it('PRODUCT-RATE-IN-01-UTCID04 accepts 500-character comment and rejects 501 characters', () => {
    expect(parseSubmitProductRating({ ...stars, comment: 'a'.repeat(500) }).comment).toHaveLength(500);
    expect(() => parseSubmitProductRating({ ...stars, comment: 'a'.repeat(501) })).toThrow(expect.objectContaining({ status: 422 }));
  });
});
describe('PRODUCT-RATE-IN-02 parseHideProductRating', () => {
  it('PRODUCT-RATE-IN-02-UTCID01 trims valid hide reason', () => {
    expect(parseHideProductRating({ reason: ' Quảng cáo ' })).toEqual({ reason: 'Quảng cáo' });
  });
  it('PRODUCT-RATE-IN-02-UTCID02 blank hide reason returns MSG01', () => {
    for (const body of [{}, { reason: '   ' }]) expect(() => parseHideProductRating(body)).toThrow(expect.objectContaining({ status: 422, details: expect.objectContaining({ messageCode: 'MSG01' }) }));
  });
  it('PRODUCT-RATE-IN-02-UTCID03 accepts 500-character hide reason and rejects 501 characters', () => {
    expect(parseHideProductRating({ reason: 'a'.repeat(500) }).reason).toHaveLength(500);
    expect(() => parseHideProductRating({ reason: 'a'.repeat(501) })).toThrow(expect.objectContaining({ status: 422 }));
  });
});
describe('PRODUCT-RATE-IN-03 parseAdminRatingListQuery', () => {
  it('PRODUCT-RATE-IN-03-UTCID01 defaults to ALL status, page 1, 20 items per page', () => {
    expect(parseAdminRatingListQuery({})).toEqual({ page: 1, limit: 20, status: 'ALL' });
  });
  it('PRODUCT-RATE-IN-03-UTCID02 parses product, rating, status, and date range filters', () => {
    expect(parseAdminRatingListQuery({ product: ' Hạt  mèo ', rating: '5', status: 'SHOWN', from: '2026-12-01', to: '2026-12-12' })).toMatchObject({ product: 'Hạt mèo', rating: 5, status: 'SHOWN', from: '2026-12-01', to: '2026-12-12' });
  });
  it('PRODUCT-RATE-IN-03-UTCID03 rejects 0-star, 6-star, and inverted date range', () => {
    for (const query of [{ rating: '0' }, { rating: '6' }, { from: '2026-12-02', to: '2026-12-01' }]) expect(() => parseAdminRatingListQuery(query)).toThrow(expect.objectContaining({ status: 422 }));
  });
});
