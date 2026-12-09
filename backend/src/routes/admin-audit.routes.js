import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { createAdminAuditController } from '../controllers/admin-audit.controller.js';
import { privateResponse } from '../middlewares/private-response.js';
import { requireRoles, requireSession } from '../middlewares/session.js';
import { createAdminAuditService } from '../services/audit/admin-audit.service.js';
import { createContactCrypto } from '../services/contact-crypto.service.js';
import { createSessionService } from '../services/session.service.js';

export function adminAuditRuntimeModule({
  config,
  connection,
  clock = Date.now,
  sessionService: suppliedSessionService,
  compensationProfile = 'EMPLOYEE'
} = {}) {
  if (!config?.auth?.enabled || !connection?.db) return null;

  const sessionService = suppliedSessionService ?? createSessionService({
    connection,
    clock,
    tokenSecret: config.auth.tokenSecret,
    csrfSecret: config.auth.csrfSecret
  });

  const contactCrypto = config.auth.contactLookupSecret && config.auth.contactEncryptionKey
    ? createContactCrypto({
      lookupSecret: config.auth.contactLookupSecret,
      encryptionKey: config.auth.contactEncryptionKey
    })
    : null;

  const service = createAdminAuditService({
    connection,
    contactCrypto,
    cursorSecret: config.auth.tokenSecret,
    compensationProfile
  });

  const controller = createAdminAuditController(service);
  const readLimiter = rateLimit({
    windowMs: 60000,
    limit: 120,
    keyGenerator: req => String(req.auth.userId),
    standardHeaders: 'draft-8',
    legacyHeaders: false
  });

  const router = Router();
  router.use(
    privateResponse,
    requireSession(sessionService, { clock }),
    requireRoles('ADMIN'),
    readLimiter
  );

  router.get('/', controller.list);
  router.get('/facets', controller.facets);
  router.get('/:eventId', controller.getById);

  return {
    name: 'admin-audit',
    mount: '/api/v1/admin/audit-events',
    router,
    service
  };
}
