import { describe, test, expect } from '@jest/globals';
import {
  parseAdminRatingListQuery,
  parseHideProductRating,
  parsePublicRatingListQuery,
  parseShowProductRating,
  parseSubmitProductRating
} from '../../src/validators/product-rating.validator.js';

const PRODUCT_ID = '507f1f77bcf86cd799439011';

describe('product-rating.validator', () => {
  test('parseSubmitProductRating accepts valid 1..5 stars and optional comment up to 500 chars', () => {
    expect(parseSubmitProductRating({ productId: PRODUCT_ID, rating: 5, comment: '  Rất tốt!  ' }))
      .toEqual({ productId: PRODUCT_ID, rating: 5, comment: 'Rất tốt!' });
    expect(parseSubmitProductRating({ productId: PRODUCT_ID, rating: 1 }))
      .toEqual({ productId: PRODUCT_ID, rating: 1, comment: '' });
    expect(parseSubmitProductRating({ productId: PRODUCT_ID, rating: 4, comment: 'a'.repeat(500) }).comment.length).toBe(500);
  });

  test('parseSubmitProductRating rejects missing rating (MSG01), out-of-range stars, and >500-char comments', () => {
    expect(() => parseSubmitProductRating({ productId: PRODUCT_ID })).toThrow(expect.objectContaining({
      status: 422,
      code: 'VALIDATION_FAILED',
      details: expect.objectContaining({ messageCode: 'MSG01', fields: { rating: 'REQUIRED' } })
    }));
    expect(() => parseSubmitProductRating({ productId: PRODUCT_ID, rating: 0 })).toThrow(expect.objectContaining({ status: 422 }));
    expect(() => parseSubmitProductRating({ productId: PRODUCT_ID, rating: 6 })).toThrow(expect.objectContaining({ status: 422 }));
    expect(() => parseSubmitProductRating({ productId: PRODUCT_ID, rating: 4.5 })).toThrow(expect.objectContaining({ status: 422 }));
    expect(() => parseSubmitProductRating({ productId: PRODUCT_ID, rating: '5' })).toThrow(expect.objectContaining({ status: 422 }));
    expect(() => parseSubmitProductRating({ productId: PRODUCT_ID, rating: 5, comment: 'a'.repeat(501) }))
      .toThrow(expect.objectContaining({ status: 422 }));
  });

  test('parseHideProductRating requires non-empty reason (MSG01) up to 500 chars', () => {
    expect(parseHideProductRating({ reason: '  Chứa số điện thoại cá nhân  ' })).toEqual({ reason: 'Chứa số điện thoại cá nhân' });
    expect(() => parseHideProductRating({ reason: '   ' })).toThrow(expect.objectContaining({
      status: 422,
      details: expect.objectContaining({ messageCode: 'MSG01', fields: { reason: 'REQUIRED' } })
    }));
    expect(() => parseHideProductRating({})).toThrow(expect.objectContaining({
      status: 422,
      details: expect.objectContaining({ messageCode: 'MSG01' })
    }));
    expect(() => parseHideProductRating({ reason: 'r'.repeat(501) })).toThrow(expect.objectContaining({ status: 422 }));
  });

  test('parsePublicRatingListQuery defaults to 10/page and rejects unknown keys', () => {
    expect(parsePublicRatingListQuery({})).toEqual({ page: 1, limit: 10 });
    expect(parsePublicRatingListQuery({ page: '2', limit: '10' })).toEqual({ page: 2, limit: 10 });
    expect(() => parsePublicRatingListQuery({ status: 'HIDDEN' })).toThrow(expect.objectContaining({ status: 422 }));
  });

  test('parseAdminRatingListQuery defaults to status ALL and 20/page and validates filters', () => {
    expect(parseAdminRatingListQuery({})).toEqual({ page: 1, limit: 20, status: 'ALL' });
    expect(parseAdminRatingListQuery({ product: '  SP-0001 ', rating: '5', status: 'HIDDEN', page: '2' }))
      .toEqual({ page: 2, limit: 20, product: 'SP-0001', rating: 5, status: 'HIDDEN' });
    expect(() => parseAdminRatingListQuery({ rating: '6' })).toThrow(expect.objectContaining({ status: 422 }));
    expect(() => parseAdminRatingListQuery({ status: 'DELETED' })).toThrow(expect.objectContaining({ status: 422 }));
  });

  test('parseShowProductRating accepts empty object and rejects unknown fields', () => {
    expect(parseShowProductRating({})).toEqual({});
    expect(() => parseShowProductRating({ reason: 'no' })).toThrow(expect.objectContaining({ status: 422 }));
  });
});
