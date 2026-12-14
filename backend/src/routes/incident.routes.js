import { ID } from '../constants/incident-fields.js';
import { createIncidentController } from '../controllers/incident.controller.js';
import { Router } from 'express';
import {
  requireCsrf,
  requireRoles,
  requireSession
} from '../middlewares/session.js';
import { AppError } from '../utils/app-error.js';
import { createAdmissionMiddleware, createMediaAdmission } from './private-image.routes.js';

function ensure(service) {
  if (
    !service ||
    typeof service.report !== 'function' ||
    typeof service.list !== 'function' ||
    typeof service.detail !== 'function' ||
    typeof service.resolve !== 'function'
  ) {
    throw new TypeError('Incident service is required');
  }
}

export function createIncidentRouter({
  service,
  sessionPort,
  allowedOrigins,
  clock = Date.now
} = {}) {
  ensure(service);
  const router = Router();
  router.use((_req, res, next) => {
    res.set({
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer'
    });
    res.vary('Cookie');
    next();
  });
  const auth = requireSession(sessionPort, { clock });
  router.param('caseId', (req, _res, next, value) =>
    ID.test(value)
      ? next()
      : next(new AppError(422, 'VALIDATION_FAILED', 'Case ID is invalid'))
  );
  router.param('incidentId', (req, _res, next, value) =>
    ID.test(value)
      ? next()
      : next(new AppError(422, 'VALIDATION_FAILED', 'Incident ID is invalid'))
  );
  const involved = requireRoles('CUSTOMER', 'PET_SITTER');
  const read = requireRoles('CUSTOMER', 'PET_SITTER', 'STAFF');
  const operational = requireRoles('STAFF');
  const csrf = requireCsrf(sessionPort, { allowedOrigins });
  const readEvidence = createAdmissionMiddleware({
    admission: createMediaAdmission(),
    work: async (req, res) => {
      const { body, contentType } = await service.evidence({
        actor: req.auth, caseId: req.params.caseId, mediaId: req.params.mediaId
      });
      res.set({
        'Content-Type': contentType,
        'Content-Disposition': 'attachment; filename="incident-evidence"',
        'X-Content-Type-Options': 'nosniff'
      }).send(body);
    }
  });

  router.post(
    '/incidents',
    auth,
    involved,
    csrf,
    createIncidentController({ service }).createIncidents
  );
  router.post(
    '/visits/:visitId/incidents',
    auth,
    involved,
    csrf,
    createIncidentController({ service }).createVisitsByVisitIdIncidents
  );
  router.get(
    '/incidents/config',
    auth,
    read,
    createIncidentController({ service }).getIncidentConfig
  );
  router.get(
    '/incidents',
    auth,
    operational,
    createIncidentController({ service }).getIncidents
  );
  router.get(
    '/visits/:visitId/incidents',
    auth,
    read,
    createIncidentController({ service }).getVisitsByVisitIdIncidents
  );
  router.get(
    '/incidents/:incidentId',
    auth,
    read,
    createIncidentController({ service }).getIncidentsByIncidentId
  );
  router.get(
    '/cases/:caseId',
    auth,
    read,
    createIncidentController({ service }).getCasesByCaseId
  );
  router.get('/cases/:caseId/evidence/:mediaId/content', auth, read, readEvidence);
  router.post(
    '/cases/:caseId/actions',
    auth,
    operational,
    csrf,
    createIncidentController({ service }).createCasesByCaseIdActions
  );
  router.post(
    '/incidents/:incidentId/actions',
    auth,
    operational,
    csrf,
    createIncidentController({ service }).createIncidentsByIncidentIdActions
  );
  router.post(
    '/cases/:caseId/suspension-proposals',
    auth,
    operational,
    csrf,
    createIncidentController({ service }).createCasesByCaseIdSuspensionProposals
  );
  router.post(
    '/incidents/:incidentId/suspension-proposals',
    auth,
    operational,
    csrf,
    createIncidentController({ service }).createIncidentsByIncidentIdSuspensionProposals
  );
  router.post(
    '/cases/:caseId/resolutions',
    auth,
    operational,
    csrf,
    createIncidentController({ service }).createCasesByCaseIdResolutions
  );
  router.post(
    '/incidents/:incidentId/resolutions',
    auth,
    operational,
    csrf,
    createIncidentController({ service }).createIncidentsByIncidentIdResolutions
  );
  return router;
}

export function incidentModule({ service, sessionPort, allowedOrigins } = {}) {
  return {
    name: 'incidents',
    mount: '/api/v1',
    router: createIncidentRouter({ service, sessionPort, allowedOrigins })
  };
}

export const createIncidentRoutes = createIncidentRouter;
export const createIncidentsRouter = createIncidentRouter;
