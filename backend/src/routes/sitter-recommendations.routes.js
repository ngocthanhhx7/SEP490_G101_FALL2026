import { Router } from 'express';
import { createSessionService } from '../services/session.service.js';
import {
  requireSession,
  requireRoles,
  requireCsrf
} from '../middlewares/session.js';
import { createAiRepository } from '../services/sitter-matching/matching.repository.js';
import { createAiService } from '../services/sitter-matching/recommendation.service.js';
import { createAiManagement } from '../services/sitter-matching/management.service.js';
import { createAiController } from '../controllers/sitter-recommendations.controller.js';
import { createConfiguredRoutingProvider } from '../services/sitter-matching/commercial-routing.service.js';
import { demoBookingWindow } from '../constants/demo-booking-window.js';
import { HOME_BOOKING_NOTICE_MS } from '../constants/booking-notice.js';
export function aiRuntimeModule({
  config,
  connection,
  clock = Date.now,
  env = {},
  routingProvider
}) {
  if (!config.ai?.enabled || !config.auth?.enabled) return null;
  const repository = createAiRepository(connection, clock, { employeeSchedulingEnabled: env.EMPLOYEE_SCHEDULING_ENABLED === 'true' });
  const session = createSessionService({
    connection,
    clock,
    tokenSecret: config.auth.tokenSecret,
    csrfSecret: config.auth.csrfSecret
  });
  const service = createAiService({
    repository,
    homeNoticeMs: demoBookingWindow(env)?.noticeMinutes * 60000 || HOME_BOOKING_NOTICE_MS,
    routingProvider:
      routingProvider ??
      createConfiguredRoutingProvider({ env, config, clock }),
    clock
  });
  const management = createAiManagement({ repository, clock }),
    c = createAiController({ service, management });
  const router = Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });

  router.use(requireSession(session, { clock }));
  const admin = requireRoles('ADMIN'),
    csrf = requireCsrf(session);

  router.get('/admin/ranking-policies', admin, c.listRankingPolicies);
  router.post('/admin/ranking-policies/simulate', admin, csrf, c.simulateRanking);
  router.post('/admin/ranking-policies', admin, csrf, c.ranking);
  router.post('/admin/ranking-policies/:version/approve', admin, csrf, c.approveRankingPolicy);
  router.post('/admin/ranking-policies/:version/rollback', admin, csrf, c.rollbackRankingPolicy);
  router.get('/admin/ranking-analytics', admin, c.rankingAnalytics);
  router.put('/admin/sitters/:userId', admin, csrf, c.sitter);
  router.post('/admin/schedule-blocks', admin, csrf, c.block);
  router.post('/admin/outcomes', admin, csrf, c.outcome);
  router.get('/admin/status', admin, c.status);
  return { name: 'ai', mount: '/api/v1/ai', router };
}
