import express from 'express';
import request from 'supertest';
import { expect, jest, test } from '@jest/globals';
import { createReviewRouter } from '../../src/routes/review.routes.js';
import { errorHandler, requestId } from '../../src/middlewares/http.js';

function appFor(role) {
  const service = { rateVisit: jest.fn(), rateCustomer: jest.fn(), rateSitter: jest.fn() };
  const sessionPort = { authenticate: async () => ({ userId: 'user-1', sessionId: 'session-1', state: 'ACTIVE', roles: [role], expiresAt: Date.now() + 60000 }), verifyCsrf: async (_actor, token) => token === 'csrf-test' };
  const app = express(); app.use(express.json(), requestId); app.use('/api/v1/reviews', createReviewRouter({ service, sessionPort, allowedOrigins: ['https://pwc.example.invalid'] })); app.use(errorHandler(() => {}));
  return { app, service };
}
const csrf = requestBuilder => requestBuilder.set('Origin', 'https://pwc.example.invalid').set('X-CSRF-Token', 'csrf-test').set('Idempotency-Key', 'sitter-key-1');

test.each(['PET_SITTER', 'CUSTOMER', 'STAFF', 'ADMIN'])('GBR-48: retired reverse route is absent for %s', async role => {
  const { app, service } = appFor(role);
  await csrf(request(app).post('/api/v1/reviews/sitter/visits/visit-1')).send({ expectedVersion: 4, rating: 5 }).expect(404);
  expect(service.rateCustomer).not.toHaveBeenCalled();
  expect(service.rateSitter).not.toHaveBeenCalled();
  expect(service.rateVisit).not.toHaveBeenCalled();
});

test.each(['PET_SITTER', 'STAFF', 'ADMIN'])('GBR-48: %s cannot use any Customer rating POST alias', async role => {
  const { app, service } = appFor(role);
  for (const suffix of ['/visits/visit-1', '/visits/visit-1/rating', '/visits/visit-1/ratings', '']) {
    await csrf(request(app).post('/api/v1/reviews' + suffix)).send(suffix ? { rating: 5 } : { visitId: 'visit-1', rating: 5 }).expect(403);
  }
  expect(service.rateVisit).not.toHaveBeenCalled();
});
