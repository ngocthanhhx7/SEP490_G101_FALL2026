import { expect, jest, test } from '@jest/globals';
import { createSitterReviewService } from '../../src/services/reviews/sitter-review.service.js';

test.each(['rateCustomer', 'rateSitter', 'create', 'createRating'])(
  'GBR-48: legacy %s cannot write a reverse rating even with an allowing policy', async method => {
    const repository = { runForVisitActor: jest.fn() };
    const policy = { getSitterRatingDecision: jest.fn(async () => ({ allow: true, visibility: 'ROLE_SCOPED', reviewState: 'PUBLISHED' })) };
    const service = createSitterReviewService({ repository, policy });
    const actor = { userId: 'sitter-1', roles: ['PET_SITTER'], state: 'ACTIVE', expiresAt: Date.now() + 60000 };
    await expect(service[method]({ actor, visitId: 'visit-1', rating: 5, expectedVersion: 1, idempotencyKey: 'sitter-rating-key' }))
      .rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    expect(repository.runForVisitActor).not.toHaveBeenCalled();
    expect(policy.getSitterRatingDecision).not.toHaveBeenCalled();
  }
);
