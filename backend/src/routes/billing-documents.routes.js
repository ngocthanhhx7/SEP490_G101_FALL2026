import { Router } from 'express';
import { requireCsrf, requireRoles, requireSession } from '../middlewares/session.js';
import { createSessionService } from '../services/session.service.js';
import { createBillingDocumentsService } from '../services/billing/billing-documents.service.js';
import { createBillingDocumentsController } from '../controllers/billing-documents.controller.js';

export function billingDocumentsRuntimeModule({ config, connection, clock = Date.now, sessionService }) {
  if (!config?.auth?.enabled || !connection?.db) return null;
  const session = sessionService ?? createSessionService({
    connection,
    clock,
    tokenSecret: config.auth.tokenSecret,
    csrfSecret: config.auth.csrfSecret
  });
  const service = createBillingDocumentsService({ connection, clock });
  const controller = createBillingDocumentsController(service);
  const router = Router();
  const csrf = requireCsrf(session);

  router.use(
    (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); },
    requireSession(session, { clock })
  );
  router.get('/', requireRoles('ADMIN', 'STAFF', 'SALE_STAFF'), controller.list);
  router.get('/:sourceType/:sourceId', requireRoles('CUSTOMER', 'SALE_STAFF', 'STAFF', 'ADMIN'), controller.read);
  router.post('/:sourceType/:sourceId/print-audit', requireRoles('CUSTOMER', 'SALE_STAFF', 'STAFF', 'ADMIN'), csrf, controller.printAudit);

  return { name: 'billing-documents', mount: '/api/v1/billing-documents', router, service };
}
