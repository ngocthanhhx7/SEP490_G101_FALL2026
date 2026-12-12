import { it, expect } from '@jest/globals';
import { parseSubmitProductRating, parseHideProductRating, parsePublicRatingListQuery, parseAdminRatingListQuery, parseShowProductRating } from '../../src/validators/product-rating.validator.js';
import { shortenCustomerName, roundRatingAverage } from '../../src/utils/product-rating-name.js';

const productId = '507f1f77bcf86cd799439011';
const invalid = expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' });

// UC-97, GBR-54: integer stars 1..5, optional comment <= 500 characters.
it('R51-C220-01-UTCID01 accepts a rating and comment', () => {
  expect(parseSubmitProductRating({ productId, rating: 3, comment: 'Good' }))
    .toEqual({ productId, rating: 3, comment: 'Good' });
});
it('R51-C220-01-UTCID02 rejects missing stars with MSG01', () => {
  expect(() => parseSubmitProductRating({ productId })).toThrow(expect.objectContaining({
    status: 422, details: expect.objectContaining({ messageCode: 'MSG01' }) }));
});
it('R51-C220-01-UTCID03 accepts lower star boundary 1', () => {
  expect(parseSubmitProductRating({ productId, rating: 1 })).toEqual({ productId, rating: 1, comment: '' });
});
it('R51-C220-01-UTCID04 accepts upper star boundary 5', () => {
  expect(parseSubmitProductRating({ productId, rating: 5 }).rating).toBe(5);
});
it('R51-C220-01-UTCID05 rejects lower invalid boundary 0', () => {
  expect(() => parseSubmitProductRating({ productId, rating: 0 })).toThrow(invalid);
});
it('R51-C220-01-UTCID06 rejects upper invalid boundary 6', () => {
  expect(() => parseSubmitProductRating({ productId, rating: 6 })).toThrow(invalid);
});
it('R51-C220-01-UTCID07 rejects fractional or string stars', () => {
  for (const rating of [3.5, '5']) expect(() => parseSubmitProductRating({ productId, rating })).toThrow(invalid);
});
it('R51-C220-01-UTCID08 accepts exactly 500 comment characters', () => {
  const comment = 'a'.repeat(500);
  expect(parseSubmitProductRating({ productId, rating: 4, comment }).comment).toBe(comment);
});
it('R51-C220-01-UTCID09 rejects 501 comment characters', () => {
  expect(() => parseSubmitProductRating({ productId, rating: 4, comment: 'a'.repeat(501) })).toThrow(invalid);
});

// UC-98: reason required, maximum 500 characters.
it('R51-C220-02-UTCID01 accepts a nonempty moderation reason', () => {
  expect(parseHideProductRating({ reason: ' Contains advertising ' })).toEqual({ reason: 'Contains advertising' });
});
it('R51-C220-02-UTCID02 rejects missing or blank reason with MSG01', () => {
  for (const body of [{}, { reason: '   ' }]) expect(() => parseHideProductRating(body)).toThrow(
    expect.objectContaining({ status: 422, details: expect.objectContaining({ messageCode: 'MSG01' }) }));
});
it('R51-C220-02-UTCID03 accepts 500 reason characters', () => {
  expect(parseHideProductRating({ reason: 'r'.repeat(500) }).reason.length).toBe(500);
});
it('R51-C220-02-UTCID04 rejects 501 reason characters', () => {
  expect(() => parseHideProductRating({ reason: 'r'.repeat(501) })).toThrow(invalid);
});

// UC-56: public ratings 10 per page, hidden rows excluded by the service.
it('R51-C220-03-UTCID01 defaults to first page with 10 ratings', () => {
  expect(parsePublicRatingListQuery({})).toEqual({ page: 1, limit: 10 });
});
it('R51-C220-03-UTCID02 accepts page 2', () => {
  expect(parsePublicRatingListQuery({ page: '2' })).toEqual({ page: 2, limit: 10 });
});
it('R51-C220-03-UTCID03 rejects public hidden-status filter', () => {
  expect(() => parsePublicRatingListQuery({ status: 'HIDDEN' })).toThrow(invalid);
});

// UC-98: all/shown/hidden status, 1..5 stars, default 20 per page.
it('R51-C220-04-UTCID01 defaults to all ratings and 20 per page', () => {
  expect(parseAdminRatingListQuery({})).toEqual({ page: 1, limit: 20, status: 'ALL' });
});
it('R51-C220-04-UTCID02 accepts product and hidden status filters', () => {
  expect(parseAdminRatingListQuery({ product: 'SP-0001', status: 'HIDDEN', rating: '3' }))
    .toMatchObject({ product: 'SP-0001', status: 'HIDDEN', rating: 3 });
});
it('R51-C220-04-UTCID03 accepts both star boundaries', () => {
  for (const rating of ['1', '5']) expect(parseAdminRatingListQuery({ rating }).rating).toBe(Number(rating));
});
it('R51-C220-04-UTCID04 rejects invalid star boundaries', () => {
  for (const rating of ['0', '6']) expect(() => parseAdminRatingListQuery({ rating })).toThrow(invalid);
});
it('R51-C220-04-UTCID05 rejects unsupported status', () => {
  expect(() => parseAdminRatingListQuery({ status: 'DELETED' })).toThrow(invalid);
});
it('R51-C220-05-UTCID01 accepts show-again without reason', () => {
  expect(parseShowProductRating({})).toEqual({});
});
it('R51-C220-05-UTCID02 accepts absent body for show-again', () => {
  expect(parseShowProductRating(undefined)).toEqual({});
});
it('R51-C220-05-UTCID03 rejects extra show-again fields', () => {
  expect(() => parseShowProductRating({ reason: 'unexpected' })).toThrow(invalid);
});

// UC-56/97, GBR-54: shortened customer name and average to one decimal.
it('R51-C221-01-UTCID01 shortens family name and remaining initials', () => {
  expect(shortenCustomerName('Nguyen Van An')).toBe('Nguyen V. A.');
});
it('R51-C221-01-UTCID02 handles a single name token', () => {
  expect(shortenCustomerName('An')).toBe('An');
});
it('R51-C221-01-UTCID03 handles missing name without exposing personal data', () => {
  expect(shortenCustomerName(null)).toBe('Khách hàng');
});
it('R51-C221-02-UTCID01 rounds an average to one decimal', () => {
  expect(roundRatingAverage(10, 3)).toBe(3.3);
});
it('R51-C221-02-UTCID02 returns null with no ratings', () => {
  expect(roundRatingAverage(0, 0)).toBeNull();
});
it('R51-C221-02-UTCID03 handles a five-star average', () => {
  expect(roundRatingAverage(5, 1)).toBe(5);
});
it('R51-C221-02-UTCID04 does not present a rating for invalid aggregate inputs', () => {
  expect(roundRatingAverage(5, -1)).toBeNull();
  expect(roundRatingAverage(5, 1.5)).toBeNull();
  expect(roundRatingAverage(Number.NaN, 1)).toBeNull();
});
