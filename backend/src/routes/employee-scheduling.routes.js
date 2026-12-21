import { createDailyTravel } from '../services/employee-scheduling/daily-travel.service.js';
import { createSitterOriginService } from '../services/employee-scheduling/sitter-origin.service.js';
import { Router } from 'express';
import { createEmployeeSchedulingController } from '../controllers/employee-scheduling.controller.js';
import { createEmployeeScheduleRepository } from '../services/employee-scheduling/employee-schedule.repository.js';
import { createEmployeeDispatchService } from '../services/employee-scheduling/employee-dispatch.service.js';
import { createVisitCompletionMonitor } from '../services/employee-scheduling/visit-completion-monitor.service.js';
import { createBookingCarePlanService } from '../services/booking-proposals/booking-care-plan.service.js';
import { createEmployeeScheduleProposalService } from '../services/employee-scheduling/schedule-proposal.service.js';
import { createConfiguredRoutingProvider } from '../services/sitter-matching/commercial-routing.service.js';
import { createSessionService } from '../services/session.service.js';
import { requireSession, requireRoles, requireCsrf } from '../middlewares/session.js';
import { rateLimit } from 'express-rate-limit';
import { createVisitTravelService } from '../services/employee-scheduling/visit-travel.service.js';
import { createVisitTravelController } from '../controllers/visit-travel.controller.js';
import { createVisitHandoverService } from '../services/care/visit-handover.service.js';
import { createVisitHandoverController } from '../controllers/visit-handover.controller.js';
import { createAssignedCareService } from '../services/care/assigned-care.service.js';
import { createAssignedCareController, createAccessNoteAuditController } from '../controllers/assigned-care.controller.js';
import { createAccessNoteAuditService } from '../services/care/access-note-audit.service.js';
import { createOperationalRanker } from '../services/sitter-matching/operational-ranker.service.js';
import { createVisitClosureService } from '../services/employee-scheduling/visit-closure.service.js';
import { createVisitClosureController } from '../controllers/visit-closure.controller.js';
import { createVisitNoteAccess } from '../services/employee-scheduling/visit-note-access.service.js';
import { createNeedsActionService } from '../services/employee-scheduling/needs-action.service.js';
import { createNeedsActionController } from '../controllers/needs-action.controller.js';
import { createVisitContactService } from '../services/employee-scheduling/visit-contact.service.js';
import { createVisitContactController } from '../controllers/visit-contact.controller.js';
import { createCustomerPhoneDirectory } from '../services/product-sales/customer-phone-directory.service.js';
import { createContactCrypto } from '../services/contact-crypto.service.js';
import { createWithdrawalReviewService } from '../services/employee-scheduling/withdrawal-review.service.js';
import { createWithdrawalReviewController } from '../controllers/withdrawal-review.controller.js';
import { createVisitRemindersService } from '../services/employee-scheduling/visit-reminders.service.js';
import { createLateCheckInAlerts } from '../services/employee-scheduling/late-check-in-alert.service.js';
import { createDayOffRequestRepository } from '../services/employee-scheduling/day-off-request.repository.js';
import { createDayOffRequestService } from '../services/day-off-request.service.js';
import { createDayOffReviewService } from '../services/employee-scheduling/day-off-review.service.js';
import { createDayOffRequestController } from '../controllers/day-off-request.controller.js';
import { createBookingCancellationService } from '../services/booking-proposals/booking-cancellation.service.js';
import { createBookingCheckoutController } from '../controllers/booking-checkout.controller.js';

const STAFF_CANDIDATE_READ_LIMIT_PER_MINUTE = 30;

export function employeeSchedulingRuntimeModule({ config, connection, env = {}, clock = Date.now, sessionService, coverageAreas }) {
  if (env.EMPLOYEE_SCHEDULING_ENABLED !== undefined && !['true', 'false'].includes(env.EMPLOYEE_SCHEDULING_ENABLED)) throw new TypeError('Invalid EMPLOYEE_SCHEDULING_ENABLED');
  if (env.EMPLOYEE_SCHEDULING_ENABLED !== 'true' || !config.auth?.enabled || !connection?.db) return null;
  if (env.VISIT_TRAVEL_ENABLED !== undefined && !['true', 'false'].includes(env.VISIT_TRAVEL_ENABLED)) throw new TypeError('Invalid VISIT_TRAVEL_ENABLED');
  const visitTravelEnabled = env.VISIT_TRAVEL_ENABLED === 'true';
  const routingProvider = createConfiguredRoutingProvider({ env, config, clock });
  const repository = createEmployeeScheduleRepository({ connection, clock, coverageAreas, routingProvider });
  const carePlans = createBookingCarePlanService({ connection, clock });
  const noteAccess = createVisitNoteAccess({ repository, clock, secret: config.auth.tokenSecret });
  const dispatch = createEmployeeDispatchService({ repository, clock, carePlans, noteAccess,
    autoDispatchWithdrawals: env.EMPLOYEE_DISPATCH_AGENT_ENABLED === 'true',
    ranker: config.ai?.enabled ? createOperationalRanker({ connection, routingProvider, clock }) : undefined });
  const session = sessionService ?? createSessionService({ connection, clock, tokenSecret: config.auth.tokenSecret, csrfSecret: config.auth.csrfSecret });
  const proposals = createEmployeeScheduleProposalService({ repository, dispatch, clock });
  const c = createEmployeeSchedulingController({ repository, dispatch, carePlans, proposals, visitTravelEnabled,
    origins: createSitterOriginService({ repository, clock }) }), router = Router();
  const csrf = requireCsrf(session), sitter = requireRoles('PET_SITTER'), staff = requireRoles('STAFF', 'ADMIN');
  router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); res.vary('Cookie'); next(); }, requireSession(session, { clock }));
  router.get('/availability', sitter, c.availability);
  router.put('/availability', sitter, csrf, c.saveAvailability);
  const dayOffRepository = createDayOffRequestRepository({ repository, clock });
  const dayOffService = createDayOffRequestService({
    repository: dayOffRepository.servicePort, clock: () => new Date(clock())
  });
  const dayOffReview = createDayOffReviewService({ repository: dayOffRepository,
    connection, requeue: dispatch.requeueVisit, clock });
  const daysOff = createDayOffRequestController({ service: dayOffService, repository: dayOffRepository, review: dayOffReview });
  router.get('/day-off-requests/me', sitter, daysOff.load);
  router.get('/day-off-requests/affected-visits', sitter, daysOff.preview);
  router.post('/day-off-requests', sitter, csrf, daysOff.create);
  router.post('/day-off-requests/:id/withdraw', sitter, csrf, daysOff.withdraw);
  router.get('/day-off-requests', staff, daysOff.list);
  router.get('/day-off-requests/:id', staff, daysOff.detail);
  router.post('/day-off-requests/:id/approve', staff, csrf, daysOff.approve);
  router.post('/day-off-requests/:id/reject', staff, csrf, daysOff.reject);
  router.get('/day-origins', sitter, c.origins);
  router.put('/day-origins', sitter, csrf, c.saveOrigin);
  router.get('/calendar', sitter, c.calendar);
  router.get('/work-areas', sitter, c.areas);
  router.put('/work-areas', sitter, csrf, c.saveAreas);
  router.get('/offers', sitter, c.offers);
  router.get('/offers/:id', sitter, c.offer);
  router.get('/assignments', sitter, c.assignments);
  router.get('/visits/:id/withdrawal-options', sitter, c.withdrawalOptions);
  router.post('/visits/:id/withdrawals', sitter, csrf, c.withdraw);
  const care = createAssignedCareController(createAssignedCareService({ connection, repository, clock, noteAccess }));
  router.get('/visits/:id/care', sitter, care.get);
  router.post('/visits/:id/care/acknowledgements', sitter, csrf, care.acknowledge);
  router.get('/visits/:id/access-notes', requireRoles('PET_SITTER', 'STAFF', 'ADMIN'), care.accessNotes);
  const audit = createAccessNoteAuditController(createAccessNoteAuditService({ repository }));
  router.get('/access-note-audit', requireRoles('ADMIN'), audit.list);
  const handover = createVisitHandoverController(createVisitHandoverService({ repository, clock }));
  router.get('/visits/:id/handover', sitter, handover.get);
  router.get('/visits/:id/handover/reports/:reportVisitId', sitter, handover.earlierReport);
  router.post('/visits/:id/handover-confirmations', sitter, csrf, handover.confirm);
  router.post('/offers/:id/acceptances', sitter, csrf, c.accept);
  router.post('/offers/:id/declines', sitter, csrf, c.decline);
  router.get('/dispatch', staff, c.queue);
  router.get('/visits/:id/dispatch', staff, c.dispatchDetails);
  const withdrawalReview = createWithdrawalReviewController(createWithdrawalReviewService({ repository, clock,
    requeue: env.EMPLOYEE_DISPATCH_AGENT_ENABLED === 'true' ? dispatch.requeueWithdrawal : undefined }));
  router.get('/visits/:id/withdrawal-review', staff, withdrawalReview.details);
  router.post('/visits/:id/withdrawal-decisions', staff, csrf, withdrawalReview.decide);
  router.get('/visits/:id/candidates', staff, rateLimit({ windowMs: 60000, limit: STAFF_CANDIDATE_READ_LIMIT_PER_MINUTE, keyGenerator: req => String(req.auth.userId), standardHeaders: 'draft-8', legacyHeaders: false }), c.candidates);
  router.post('/visits/:id/invitations', staff, csrf, c.invite);
  router.get('/visits/:id/reassignment', staff, rateLimit({ windowMs: 60000, limit: STAFF_CANDIDATE_READ_LIMIT_PER_MINUTE, keyGenerator: req => String(req.auth.userId), standardHeaders: 'draft-8', legacyHeaders: false }), c.reassignmentDetails);
  router.post('/visits/:id/reassignments', staff, csrf, c.reassign);
  const closures = createVisitClosureController(createVisitClosureService({ repository, clock }));
  router.get('/closable-visits', staff, closures.list);
  router.get('/visits/:id/closure', staff, closures.details);
  router.post('/visits/:id/closures', staff, csrf, closures.close);
  const staffCancellations = createBookingCheckoutController(createBookingCancellationService({ connection, clock }));
  router.post('/visits/:id/staff-cancellations', staff, csrf, staffCancellations.cancelVisitByStaff);
  // Phone numbers need the contact keys; without them the contact route answers 503 instead of failing at start-up.
  const phones = config.auth.contactLookupSecret && config.auth.contactEncryptionKey ? createCustomerPhoneDirectory({ connection,
    contactCrypto: createContactCrypto({ lookupSecret: config.auth.contactLookupSecret, encryptionKey: config.auth.contactEncryptionKey }) }) : null;
  const board = createNeedsActionController(createNeedsActionService({ repository, clock, noteAccess, cursorSecret: config.auth.tokenSecret }));
  const contacts = createVisitContactController(createVisitContactService({ repository, clock, phones }));
  router.get('/visit-board', staff, rateLimit({ windowMs: 60000, limit: 120, keyGenerator: req => String(req.auth.userId), standardHeaders: 'draft-8', legacyHeaders: false }), board.list);
  router.get('/visits/:id/contact', staff, rateLimit({ windowMs: 60000, limit: 30, keyGenerator: req => String(req.auth.userId), standardHeaders: 'draft-8', legacyHeaders: false }), contacts.read);

  router.post('/visits/:id/closure-verifications', requireRoles('ADMIN'), csrf, closures.verify);
  router.post('/visits/:id/schedule-proposals', staff, csrf, c.propose);
  router.get('/proposals/:id', requireRoles('CUSTOMER'), c.proposal);
  router.post('/proposals/:id/confirmation', requireRoles('CUSTOMER'), csrf, c.confirmProposal);
  router.get('/care-plans', staff, c.plans);
  router.post('/care-plans/:id/preview', staff, csrf, c.previewPlan);
  router.post('/care-plans/:id/finalization', staff, csrf, c.finalizePlan);
  if (visitTravelEnabled) {
    const t = createVisitTravelController({ service: createVisitTravelService({ repository, routingProvider, clock }) });
    const reads = rateLimit({ windowMs: 60000, limit: 120, keyGenerator: req => String(req.auth.userId), standardHeaders: 'draft-8', legacyHeaders: false });
    const writes = rateLimit({ windowMs: 60000, limit: 20, keyGenerator: req => String(req.auth.userId), standardHeaders: 'draft-8', legacyHeaders: false });
    const eta = rateLimit({ windowMs: 60000, limit: 2, keyGenerator: req => String(req.auth.userId), standardHeaders: 'draft-8', legacyHeaders: false });
    router.get('/travel-visits', staff, reads, t.list);
    router.get('/visits/:id/travel', reads, t.get);
    router.post('/visits/:id/travel', sitter, csrf, writes, t.command);
    router.put('/visits/:id/travel/location', sitter, csrf, writes, t.locate);
    router.post('/visits/:id/travel/eta', csrf, eta, t.eta);
    const walk = createVisitTravelController({ service: createVisitTravelService({ repository, clock, dogWalk: true }) });
    router.get('/visits/:id/dog-walk', requireRoles('CUSTOMER', 'PET_SITTER'), reads, walk.get);
    router.post('/visits/:id/dog-walk', sitter, csrf, writes, walk.command);
    router.put('/visits/:id/dog-walk/location', sitter, csrf, writes, walk.locate);
  }
  return { name: 'employee-scheduling', mount: '/api/v1/employee-scheduling', router, repository, dispatch, carePlans, proposals,
    visitReminders: createVisitRemindersService({ connection, clock }),
    dailyTravel: createDailyTravel({ connection, clock, routingProvider }),
    lateCheckInAlerts: createLateCheckInAlerts({ repository, clock }),
    completionMonitor: createVisitCompletionMonitor({ repository, clock }) };
}
