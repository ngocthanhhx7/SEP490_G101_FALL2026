import { Router } from 'express';
import { createIncidentRouter } from './incident.routes.js';
import { createIncidentService } from '../services/incidents/incident.service.js';
import { createMongoIncidentRepository } from '../services/incidents/mongo-incident.repository.js';
import { createServiceWorkflowRouter } from './service-workflow.routes.js';
import { createServiceWorkflowService } from '../services/care/service-workflow.service.js';
import { createVisitWorkflowService } from '../services/care/visit-workflow.service.js';
import { requireSession, requireCsrf, requireRoles } from '../middlewares/session.js';
import { createSessionService } from '../services/session.service.js';
import { createBookingFinanceSourceService } from '../services/settlements/booking-finance-source.service.js';
import { createMongoPaymentWebhookRepository } from '../services/providers/payos/mongo-payment-webhook.repository.js';
import { createPayosPaymentWebhookService } from '../services/providers/payos/payment-webhook.service.js';
import { createPayosProvider, loadPayosConfig } from '../services/providers/payos/payos.provider.js';
import { createFinanceSourceController } from '../controllers/finance-source.controller.js';
import { createComplaintService } from '../services/complaints/complaint.service.js';
import { createMongoComplaintRepository } from '../services/complaints/mongo-complaint.repository.js';
import { createBookingRefundBilling } from '../services/complaints/booking-refund-billing.service.js';
import { createBookingCancellationService } from '../services/booking-proposals/booking-cancellation.service.js';
import { createMongoRefundService } from '../services/refunds/mongo-refund.repository.js';
import { createComplaintRouter } from './complaint.routes.js';
import { storageProfile } from '../config/storage-profile.js';
import { loadR2Config } from '../config/r2.js';
import { createPrivateImageService } from '../services/private-image.service.js';
import { createContactCrypto } from '../services/contact-crypto.service.js';
import { createCustomerPhoneDirectory } from '../services/product-sales/customer-phone-directory.service.js';

export function financeSourceRuntime({ config, connection, ports, env = {}, clock = Date.now, sessionService, getCounterCheckout, getGroomingHandBack }) {
  if (env.FINANCE_SOURCES_ENABLED !== undefined && !['true', 'false'].includes(env.FINANCE_SOURCES_ENABLED)) {
    throw new TypeError('FINANCE_SOURCES_ENABLED must be true or false');
  }
  if (env.FINANCE_SOURCES_ENABLED !== 'true' || !config.auth?.enabled || !connection?.db) return null;
  const compensationModel = storageProfile(env);
  const service = createBookingFinanceSourceService({ connection, clock: () => new Date(clock()), compensationModel,
    walkTrackingEnabled: env.EMPLOYEE_SCHEDULING_ENABLED === 'true' && env.VISIT_TRAVEL_ENABLED === 'true' });
  const session = sessionService ?? createSessionService({ connection, clock,
    tokenSecret: config.auth.tokenSecret, csrfSecret: config.auth.csrfSecret });
  const payos = loadPayosConfig(env);
  const paymentRepository = createMongoPaymentWebhookRepository({ connection, finance: service, getCounterCheckout, getGroomingHandBack });
  const webhook = payos ? createPayosPaymentWebhookService({ provider: createPayosProvider(payos),
    repository: paymentRepository, clock: () => new Date(clock()) }) : null;
  const refunds = createMongoRefundService({ connection, clock: () => new Date(clock()) });
  const bookingCancellation = createBookingCancellationService({ connection, clock });
  const controller = createFinanceSourceController({ service, webhook, bookingCancellation });
  const router = Router();
  const r2 = loadR2Config(env);
  const images = r2 && ports?.privateMedia ? createPrivateImageService({ connection, media: ports.privateMedia,
    secret: config.auth.tokenSecret, maxImagesPerUser: r2.maxImagesPerUser }) : null;
  const incidentHotline = env.PAWWORLD_HOTLINE?.trim() || env.GROOMING_SHOP_HOTLINE?.trim() || null;
  const bookingRefundBilling = createBookingRefundBilling({ connection });
  const incidents = createIncidentService({
    repository: createMongoIncidentRepository({ connection, finance: service, clock, compensationModel }),
    billing: bookingRefundBilling,
    clock,
    hotline: incidentHotline,
    readImage: images?.readScoped
  });
  router.use(createIncidentRouter({ service: incidents, sessionPort: session, clock }));
  router.use(createServiceWorkflowRouter({ templates: createServiceWorkflowService({ connection, clock }),
    execution: createVisitWorkflowService({ connection, clock }), sessionService: session, clock }));
  const { contactLookupSecret, contactEncryptionKey } = config.auth;
  const phones = contactLookupSecret && contactEncryptionKey ? createCustomerPhoneDirectory({ connection,
    contactCrypto: createContactCrypto({ lookupSecret: contactLookupSecret, encryptionKey: contactEncryptionKey }) }) : null;
  const complaints = createComplaintService({
    repository: createMongoComplaintRepository({ connection,
      finance: service, cursorSecret: config.auth.tokenSecret, compensationModel, phones, clock }),
    billing: bookingRefundBilling,
    readImage: images?.read,
    clock
  });
  router.use('/complaints', createComplaintRouter({ service: complaints, sessionService: session, clock }));
  router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
  const auth = requireSession(session, { clock }), csrf = requireCsrf(session), sitter = requireRoles('PET_SITTER');
  router.get('/visits/:id/assigned-summary', auth, sitter, controller.assignedVisitSummary);
  router.get('/visits/:id/execution', auth, sitter, controller.execution);
  router.post('/visits/:id/check-ins', auth, sitter, csrf, controller.checkIn);
  router.patch('/visits/:id/checklists', auth, sitter, csrf, controller.checklist);
  router.post('/visits/:id/check-outs', auth, sitter, csrf, controller.checkOut);
  router.post('/bookings/:id/tax-assessments', auth, requireRoles('ADMIN'), csrf, controller.assessment);
  router.get('/admin/booking-refunds', auth, requireRoles('ADMIN'), controller.adminBookingRefunds);
  if (webhook) router.post('/payments/payos/webhook', controller.payment);
  return { router, service, complaints, bookingCancellation, refunds, settlePaidBooking: paymentRepository.settlePaidBooking };
}
