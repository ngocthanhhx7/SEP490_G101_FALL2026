import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { Types } from 'mongoose';
import { startMemoryMongo } from './support/memory-mongo.js';
import { createMongoCustomerReviewRepository } from '../../../src/services/reviews/mongo-customer-review.repository.js';
import { createReviewService, safeReview } from '../../../src/services/reviews/review.service.js';
import { parseAdminReviewListQuery } from '../../../src/validators/review.validator.js';

// R51 · Report 5.1 · UC-87 Rate Visit, My Ratings, UC-74, rating summaries. Expected results: Report 3 GBR-24/48/54.
const NOW = Date.parse('2026-12-14T03:00:00Z'), DAY = 86400000;
const oid = () => new Types.ObjectId();
const actor = role => ({ userId: String(oid()), state: 'ACTIVE', roles: [role], expiresAt: NOW + DAY });
const customer = actor('CUSTOMER'), sitter = actor('PET_SITTER'), admin = actor('ADMIN'), staff = actor('STAFF'), stranger = actor('CUSTOMER');
let db, repository, service;

beforeAll(async () => {
  db = await startMemoryMongo('synthetic_r51_visit_ratings');
  repository = createMongoCustomerReviewRepository({ connection: db.connection, clock: () => NOW });
  service = createReviewService({ repository, clock: () => NOW });
  const { productSalesModels } = await import('../../../src/models/product.model.js'); productSalesModels(db.connection);
  await db.ready();
}, 600000);
afterAll(async () => { await db?.stop(); }, 30000);
beforeEach(async () => {
  await db.clear();
  await db.col('users').insertMany([[customer, 'Nguyễn Văn An', 'CUSTOMER'], [sitter, 'Người chăm sóc giả lập', 'PET_SITTER'], [stranger, 'Khách khác', 'CUSTOMER']].map(([who, displayName, role]) => ({ _id: new Types.ObjectId(who.userId), displayName, roles: [role], state: 'ACTIVE' })));
});
const models = () => db.connection.models;
// A booking that ended `endedAgo` ms ago with one visit finished by the sitter.
async function finished({ endedAgo = DAY, visit = {}, booking = {} } = {}) {
  const bookingId = oid(), visitId = oid(), completedAt = new Date(NOW - endedAgo), customerId = new Types.ObjectId(customer.userId), sitterId = new Types.ObjectId(sitter.userId);
  await db.col('bookings').insertOne({ _id: bookingId, bookingCode: 'BK-R51', customerId, state: 'COMPLETED', completedAt, visitIds: [visitId], version: 1, ...booking });
  await db.col('visits').insertOne({ _id: visitId, bookingId, customerId, sitterId, serviceId: oid(), petIds: [oid()], state: 'COMPLETED', completedAt, version: 2, startAt: new Date(+completedAt - 3600000), endAt: completedAt, snapshots: { serviceName: 'Chăm sóc tại nhà', pets: [{ species: 'CAT' }] }, ...visit });
  await models().PayrollServiceCredit.collection.insertOne({ visitId, bookingId, employeeId: sitterId, sourceVersion: 2, completedAt, onTime: true });
  await models().FinanceSourceEvent.collection.insertOne({ _id: `booking-completed:${bookingId}`, type: 'BookingCompleted', bookingId: String(bookingId), at: completedAt });
  return { bookingId: String(bookingId), visitId: String(visitId) };
}
let keys = 0;
const rate = (visitId, over = {}, who = customer) => service.rateVisit({ actor: who, visitId, idempotencyKey: `r51-rating-${++keys}`, rating: 5, comment: 'Chu đáo', ...over });
async function review(over = {}) {
  const row = { _id: `review-${++keys}`, bookingId: String(oid()), visitId: String(oid()), customerId: customer.userId, sitterId: sitter.userId, direction: 'CUSTOMER_TO_SITTER', rating: 5, comment: 'Chu đáo', tags: [], state: 'PUBLISHED', visibility: 'ROLE_SCOPED', version: 0, createdAt: new Date(NOW - DAY), ...over };
  await models().CustomerVisitReview.collection.insertOne(row); return row._id;
}
async function productRating(over = {}) {
  await models().ProductRating.collection.insertOne({ orderId: oid(), orderCode: 'DH-1', productId: oid(), productCode: 'SP-0001', productName: 'Hạt cho mèo', customerId: new Types.ObjectId(customer.userId), customerName: 'Nguyễn Văn An', rating: 5, comment: '', submittedAt: new Date(NOW - DAY), status: 'SHOWN', version: 0, ...over });
}
async function delivered(daysAgo) {
  await models().ProductOrder.collection.insertOne({ _id: oid(), code: `DH-${++keys}`, idempotencyKey: `r51-${keys}`, channel: 'ONLINE', customerId: new Types.ObjectId(customer.userId), status: 'DELIVERED', deliveredAt: new Date(NOW - daysAgo * DAY), lines: [{ productId: oid(), productCode: 'SP-0001', productName: 'Hạt cho mèo', quantity: 1 }] });
}

describe('VISIT-RATE-01 runForVisitActor', () => {
  it('VISIT-RATE-01-UTCID01 completed booking saves rating and displays immediately on sitter profile', async () => {
    const { visitId } = await finished();
    await expect(rate(visitId)).resolves.toMatchObject({ state: 'PUBLISHED', review: { rating: 5, comment: 'Chu đáo' } });
    await expect(repository.listBySitter({ sitterId: sitter.userId })).resolves.toMatchObject({ summary: { average: 5, count: 1 } });
  });
  it('VISIT-RATE-01-UTCID02 concurrent ratings for same visit save only one review', async () => {
    const { visitId } = await finished();
    const results = await Promise.allSettled([rate(visitId), rate(visitId, { rating: 1 })]);
    expect(results.map(row => row.status).sort()).toEqual(['fulfilled', 'rejected']);
    await expect(rate(visitId)).rejects.toMatchObject({ status: 409, code: 'REVIEW_ALREADY_EXISTS' });
    expect(await models().CustomerVisitReview.countDocuments()).toBe(1);
  });
  it('VISIT-RATE-01-UTCID03 blocks rating when booking still has unfinished visits', async () => {
    const { visitId } = await finished({ booking: { state: 'IN_PROGRESS', completedAt: null } });
    await expect(rate(visitId)).rejects.toMatchObject({ status: 409, code: 'VERIFIED_COMPLETION_REQUIRED' });
  });
  it('VISIT-RATE-01-UTCID04 accepts rating at exact 7-day deadline and rejects 1 ms later', async () => {
    await expect(rate((await finished({ endedAgo: 7 * DAY })).visitId)).resolves.toMatchObject({ state: 'PUBLISHED' });
    await expect(rate((await finished({ endedAgo: 7 * DAY + 1 })).visitId)).rejects.toMatchObject({ status: 409, code: 'REVIEW_WINDOW_EXPIRED' });
  });
  it('VISIT-RATE-01-UTCID05 cannot rate another customer visit', async () => {
    const { visitId } = await finished();
    await expect(rate(visitId, {}, stranger)).rejects.toMatchObject({ status: 404 });
  });
});
describe('VISIT-RATE-02 listByCustomer', () => {
  const mine = () => repository.listByCustomer({ customerId: customer.userId });
  it('VISIT-RATE-02-UTCID01 groups items into pending, submitted, and expired accurately', async () => {
    await finished(); await finished({ endedAgo: 8 * DAY }); await delivered(2); await delivered(31); await review(); await productRating();
    const result = await mine();
    expect(result.counts).toEqual({ pending: 2, submitted: 2, expired: 2 });
    expect(result.pending.map(row => row.targetType).sort()).toEqual(['PRODUCT', 'SITTER']);
  });
  it('VISIT-RATE-02-UTCID02 excludes bookings and ratings belonging to another customer', async () => {
    await finished({ booking: { customerId: new Types.ObjectId(stranger.userId) } }); await review({ customerId: stranger.userId });
    await expect(mine()).resolves.toMatchObject({ counts: { pending: 0, submitted: 0, expired: 0 } });
  });
  it('VISIT-RATE-02-UTCID03 keeps items at exact 7-day and 30-day boundaries in pending', async () => {
    await finished({ endedAgo: 7 * DAY }); await delivered(30);
    await expect(mine()).resolves.toMatchObject({ counts: { pending: 2, expired: 0 } });
  });
  // Report 3 GBR-54, UC-98: the customer is not told that an Admin hid the product rating.
  it('VISIT-RATE-02-UTCID04 hides HIDDEN moderation status from customer when product rating is hidden', async () => {
    await productRating({ status: 'HIDDEN', hiddenReason: 'Có số điện thoại', hiddenAt: new Date(NOW) });
    expect((await mine()).submitted.map(row => row.status)).not.toContain('HIDDEN');
  });
});
describe('VISIT-RATE-03 listBySitter', () => {
  const list = over => repository.listBySitter({ sitterId: sitter.userId, ...over });
  it('VISIT-RATE-03-UTCID01 returns average, count, negative count, and masked customer names', async () => {
    await review({ rating: 5 }); await review({ rating: 2 });
    await expect(list()).resolves.toMatchObject({ total: 2, summary: { average: 3.5, count: 2, negativeCount: 1 }, items: [{ reviewerLabel: 'Nguyễn V. A.' }, { reviewerLabel: 'Nguyễn V. A.' }] });
  });
  it('VISIT-RATE-03-UTCID02 filtering by 5 stars filters items without changing overall average', async () => {
    await review({ rating: 5 }); await review({ rating: 2 });
    await expect(list({ rating: 5 })).resolves.toMatchObject({ total: 1, summary: { average: 3.5, count: 2 } });
  });
  it('VISIT-RATE-03-UTCID03 returns null average and 0 count when sitter has no ratings', async () => {
    await expect(list()).resolves.toMatchObject({ total: 0, items: [], summary: { average: null, count: 0 } });
  });
});
describe('VISIT-RATE-04 listForOperations', () => {
  it('VISIT-RATE-04-UTCID01 Admin searches by customer name and sees full customer name', async () => {
    await review();
    await expect(repository.listForOperations({ actor: admin, search: 'Văn An' })).resolves.toMatchObject({ total: 1, items: [{ customerName: 'Nguyễn Văn An', sitterName: 'Người chăm sóc giả lập' }] });
  });
  it('VISIT-RATE-04-UTCID02 Staff sees masked customer name only', async () => {
    await review();
    await expect(repository.listForOperations({ actor: staff })).resolves.toMatchObject({ items: [{ customerName: 'Nguyễn V. A.' }] });
  });
  it('VISIT-RATE-04-UTCID03 date filter includes start and end of Vietnam local day', async () => {
    for (const at of ['2026-12-09T16:59:59.999Z', '2026-12-09T17:00:00.000Z', '2026-12-10T16:59:59.999Z', '2026-12-10T17:00:00.000Z']) await review({ createdAt: new Date(at) });
    await expect(repository.listForOperations({ actor: admin, from: '2026-12-10', to: '2026-12-10' })).resolves.toMatchObject({ total: 2 });
  });
  it('VISIT-RATE-04-UTCID04 returns empty list when no ratings match keyword', async () => {
    await review();
    await expect(repository.listForOperations({ actor: admin, search: 'Không tồn tại' })).resolves.toMatchObject({ total: 0, items: [] });
  });
});
describe('VISIT-RATE-05 qualityOverview', () => {
  it('VISIT-RATE-05-UTCID01 aggregates 30-day product ratings: average, 1-2 star count, and response rate', async () => {
    const orderId = oid(), productId = oid();
    await models().ProductOrder.collection.insertOne({ _id: orderId, code: 'DH-77', idempotencyKey: 'r51-77', channel: 'ONLINE', customerId: oid(), status: 'DELIVERED', deliveredAt: new Date(NOW - 2 * DAY), lines: [{ productId }, { productId: oid() }] });
    await productRating({ orderId, productId, rating: 2 }); await productRating({ rating: 5 });
    await expect(repository.qualityOverview({ days: 30 })).resolves.toMatchObject({ product: { average: 3.5, count: 2, negativeCount: 1, eligibleCount: 2, cohortSubmittedCount: 1, responseRate: 50 } });
  });
  it('VISIT-RATE-05-UTCID02 Sale Staff sees product section only and Staff sees sitter section only', async () => {
    await expect(service.qualityOverview({ actor: actor('SALE_STAFF') })).resolves.toMatchObject({ product: { count: 0 }, sitter: null });
    await expect(service.qualityOverview({ actor: staff })).resolves.toMatchObject({ product: null, sitter: { count: 0 } });
  });
  it('VISIT-RATE-05-UTCID03 customer cannot view quality overview', async () => {
    await expect(service.qualityOverview({ actor: customer })).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
  });
  it('VISIT-RATE-05-UTCID04 includes rating exactly 7 days old and excludes older or hidden ratings', async () => {
    await productRating({ submittedAt: new Date(NOW - 7 * DAY) }); await productRating({ submittedAt: new Date(NOW - 7 * DAY - 1), rating: 1 }); await productRating({ rating: 1, status: 'HIDDEN' });
    // Only the Admin is told about hidden ratings; they never count in the average (Report 3, UC-98).
    await expect(repository.qualityOverview({ days: 7, includeHidden: true })).resolves.toMatchObject({ product: { average: 5, count: 1, hiddenCount: 1 } });
    await expect(repository.qualityOverview({ days: 7 })).resolves.toMatchObject({ product: { average: 5, count: 1, hiddenCount: 0 } });
  });
});
describe('VISIT-RATE-06 get', () => {
  it('VISIT-RATE-06-UTCID01 author customer, rated sitter, and Staff can all view the review', async () => {
    const reviewId = await review();
    for (const who of [customer, sitter, staff]) await expect(service.get({ actor: who, reviewId })).resolves.toMatchObject({ id: reviewId, rating: 5 });
  });
  it('VISIT-RATE-06-UTCID02 another customer cannot view the review', async () => {
    await expect(service.get({ actor: stranger, reviewId: await review() })).rejects.toMatchObject({ status: 404, code: 'RESOURCE_NOT_FOUND' });
  });
  it('VISIT-RATE-06-UTCID03 non-existent review ID returns 404', async () => {
    await expect(service.get({ actor: customer, reviewId: 'khong-co' })).rejects.toMatchObject({ status: 404 });
  });
});
describe('VISIT-RATE-07 safeReview', () => {
  const row = { _id: 'review-1', visitId: 'visit-1', rating: 1, state: 'PUBLISHED', createdAt: 'x', customerId: 'bi-mat', verifiedSource: {} };
  it('VISIT-RATE-07-UTCID01 projects public fields only without customerId or internal data', () => {
    expect(safeReview(row)).toEqual({ id: 'review-1', visitId: 'visit-1', direction: 'CUSTOMER_TO_SITTER', rating: 1, comment: null, tags: [], state: 'PUBLISHED', visibility: 'ROLE_SCOPED', createdAt: 'x', updatedAt: null, version: 0 });
  });
  it('VISIT-RATE-07-UTCID02 invalid state or null record returns null', () => {
    expect([safeReview({ ...row, state: 'LA' }), safeReview(null)]).toEqual([null, null]);
  });
  it('VISIT-RATE-07-UTCID03 accepts ratings 1 and 5 and returns null for 0 and 6', () => {
    expect([1, 5, 0, 6].map(rating => safeReview({ ...row, rating })?.rating ?? null)).toEqual([1, 5, null, null]);
  });
});
describe('VISIT-RATE-IN-01 parseAdminReviewListQuery', () => {
  it('VISIT-RATE-IN-01-UTCID01 parses all valid filter parameters', () => {
    expect(parseAdminReviewListQuery({ search: ' Văn  An ', rating: '4', state: 'PUBLISHED', from: '2026-12-01', to: '2026-12-12', page: '2' })).toEqual({ page: 2, limit: 20, search: 'Văn An', rating: 4, state: 'PUBLISHED', from: '2026-12-01', to: '2026-12-12' });
  });
  it('VISIT-RATE-IN-01-UTCID02 rejects unknown state, invalid calendar date, and unknown query key', () => {
    for (const query of [{ state: 'LA' }, { from: '2026-02-30' }, { khac: '1' }]) expect(() => parseAdminReviewListQuery(query)).toThrow(expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' }));
  });
  it('VISIT-RATE-IN-01-UTCID03 accepts 100-character search term and rejects 101 characters', () => {
    expect(parseAdminReviewListQuery({ search: 'a'.repeat(100) }).search).toHaveLength(100);
    expect(() => parseAdminReviewListQuery({ search: 'a'.repeat(101) })).toThrow(expect.objectContaining({ status: 422 }));
  });
});
