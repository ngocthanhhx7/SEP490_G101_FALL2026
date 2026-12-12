import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { storefrontSupportController } from '../controllers/storefront-support.controller.js';
import { privateResponse } from '../middlewares/private-response.js';
import { requireCsrf, requireGuestOrCustomer, requireRoles, requireSession } from '../middlewares/session.js';
import { requireSameOrigin } from '../middlewares/same-origin.js';
import { storefrontDirectoryModel } from '../models/storefront-directory.model.js';
import { createStorefrontDirectory } from '../services/support/storefront-directory.service.js';
import { createSupportChat } from '../services/support/support-chat.service.js';
import { createSupportTopicProvider } from '../services/support/support-topic-provider.js';
import { AppError } from '../utils/app-error.js';

export function storefrontSupportModule({ connection, sessionService, clock, env, logger, readCatalog }) {
  const router = Router();
  const Model = typeof connection?.model === 'function' ? storefrontDirectoryModel(connection) : null;
  const directory = createStorefrontDirectory({ Model, clock });
  const classify = createSupportTopicProvider({ env, clock, logger });
  const controller = storefrontSupportController({
    directory, chat: createSupportChat({ directory, classify, readCatalog }), aiAvailable: Boolean(classify)
  });

  router.use(privateResponse);
  router.get('/directory', controller.publicDirectory);
  router.post('/chat', requireSameOrigin, rateLimit({
    windowMs: 60_000, limit: 12, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: (_req, _res, next) => next(new AppError(429, 'RATE_LIMITED', 'Please try again later'))
  }), requireGuestOrCustomer(sessionService), controller.chat);
  if (Model && sessionService) {
    const admin = [requireSession(sessionService, { clock }), requireRoles('ADMIN')];
    router.get('/admin/directory', ...admin, controller.adminDirectory);
    router.put('/admin/directory', ...admin, requireCsrf(sessionService), controller.saveDirectory);
  }
  return { name: 'storefront-support', mount: '/api/v1/support', router };
}
