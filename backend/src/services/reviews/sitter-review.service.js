import { AppError } from '../../utils/app-error.js';

// Retired extension: GBR-48 explicitly forbids Pet Sitter-to-Customer ratings.
// Keep direct legacy imports fail-closed; no repository or policy may enable a write.
export function createSitterReviewService() {
  async function rateCustomer() {
    throw new AppError(403, 'FORBIDDEN', 'Pet sitters do not rate customers');
  }
  return Object.freeze({
    rateCustomer,
    rateSitter: rateCustomer,
    create: rateCustomer,
    createRating: rateCustomer
  });
}
export const createSitterRatingService = createSitterReviewService;
