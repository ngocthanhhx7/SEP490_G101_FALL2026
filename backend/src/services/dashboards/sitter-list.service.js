import { createProjectionReader, ID, fail, text, integer, date } from './read-projection.js';
export function createSitterListService({ repository } = {}) {
  return createProjectionReader({ kind: 'sitter-list', roles: ["CUSTOMER", "STAFF", "ADMIN"], repository,
    project: (snapshot) => ({ metrics: [], items: snapshot.items.map(row => {
      if (!ID.test(row.id ?? '') || !text(row.displayName, 100) || !row.displayName
        || !text(row.bio, 1000) || !Array.isArray(row.areas) || row.areas.length > 30
        || !row.areas.every(area => text(area, 100))
        || row.approved !== true) fail(503, 'INVALID_PROJECTION');
      const reviewCount = row.reviewsAvailable === false && row.reviewCount === null && row.rating === null ? null : integer(row.reviewCount);
      if (reviewCount > 0 && (!Number.isFinite(row.rating) || row.rating < 1 || row.rating > 5)) fail(503, 'INVALID_PROJECTION');
      let recentRatings;
      if (row.recentRatings !== undefined) {
        if (!reviewCount || !Array.isArray(row.recentRatings) || row.recentRatings.length > Math.min(10, reviewCount)
          || !row.recentRatings.every(review => Number.isInteger(review?.rating) && review.rating >= 1 && review.rating <= 5
            && text(review.comment, 2000))) fail(503, 'INVALID_PROJECTION');
        recentRatings = row.recentRatings.map(review => ({ rating: review.rating, createdAt: date(review.createdAt), comment: review.comment }));
      }
      return { id: row.id, displayName: row.displayName, bio: row.bio, areas: [...row.areas],
        reviewCount, rating: reviewCount ? row.rating : null, ...(reviewCount === null ? { reviewsAvailable: false } : {}),
        ...(recentRatings !== undefined ? { recentRatings } : {}) };
    }) }) });
}
