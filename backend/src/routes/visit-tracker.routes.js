import { Router } from 'express';
import { requireSession } from '../middlewares/session.js';
import { controllerAction } from '../controllers/controller-action.js';
import { createVisitTrackerService } from '../services/visit-tracker/visit-tracker.service.js';

export function createVisitTrackerRouter({ connection, sessionService, clock, travelEnabled, incidentEnabled }) {
  const router = Router();
  const tracker = createVisitTrackerService({ connection, clock, travelEnabled, incidentEnabled });
  router.get('/bookings/:bookingId/visits/:visitId/tracker', (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    res.vary('Cookie');
    next();
  }, requireSession(sessionService, { clock }),
  controllerAction(200, req => tracker.read(req.auth, req.params)));
  router.get('/bookings/:bookingId/visits/:visitId/sitter-avatar', (_req, res, next) => {
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    res.vary('Cookie');
    next();
  }, requireSession(sessionService, { clock }), async (req, res, next) => {
    try {
      res.type('image/jpeg').send(await tracker.readSitterAvatar(req.auth, req.params));
    } catch (error) {
      next(error);
    }
  });
  return router;
}
