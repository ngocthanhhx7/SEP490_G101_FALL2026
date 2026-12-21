import { serviceAreaRuntimeModule } from './routes/service-area.routes.js';
import { petRecordImportRuntimeModule } from './routes/pet-record-import.routes.js';
import { avatarRuntimeModule } from './routes/avatar.routes.js';
import { pricingRuntimeModule } from './routes/pricing.routes.js';
import { petCareRuntimeModule } from './routes/pet-care.routes.js';
import { aiRuntimeModule } from './routes/sitter-recommendations.routes.js';
import { storefrontSupportModule } from './routes/storefront-support.routes.js';
import { contactModule } from './routes/contact.routes.js';
import { serviceCatalogRuntimeModules } from './routes/service-catalog-runtime.js';
import { customerProfileRuntimeModule } from './routes/customer-profile.routes.js';
import { applicationStatusModule } from './routes/application-status.routes.js';
import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { createVisitEmailService } from './services/notifications/visit-email.service.js';
import { parseWebOrigin } from './config/web-origin.js';
import { createPorts } from './config/ports.js';
import { mountPerfMetrics } from './middlewares/perf-metrics.js';
import { requestId, notFound, errorHandler } from './middlewares/http.js';
import { errorPayload } from './utils/app-error.js';
import { healthModule } from './routes/health.routes.js';
import { authenticationModule } from './routes/auth.module.js';
import { userAdminModule } from './routes/user-admin.routes.js';
import { adminAuditRuntimeModule } from './routes/admin-audit.routes.js';
import { registerModules } from './routes/module-registry.js';
import { createProviderPortOverrides } from './config/provider-ports.js';
import { publicPolicyModule } from './routes/public-policy.routes.js';
import { publicServiceAreasModule } from './routes/public-service-areas.routes.js';
import { privateImageRuntimeModule, applicantDocumentRuntimeModule } from './routes/private-image.routes.js';
import { sitterApplicationRuntimeModule } from './routes/sitter-application.routes.js';

import { settlementRequestRuntimeModule } from './routes/settlement-runtime.js';
import { dashboardReadRuntimeModule } from './routes/dashboard-runtime.routes.js';
import { adminSettlementRuntimeModule } from './routes/admin-settlement-runtime.js';
import { sitterPublicProfileModule } from './routes/sitter-public-profile.routes.js';
import { sitterManagementModule } from './routes/sitter-management.routes.js';
import { financeSourceRuntime } from './routes/finance-source-runtime.js';
import { refundLifecycleModule } from './routes/refunds.routes.js';
import { payrollRuntimeModule } from './routes/employee-payroll.routes.js';
import { bookingCheckoutRuntimeModule } from './routes/booking-checkout.routes.js';
import { employeeSchedulingRuntimeModule } from './routes/employee-scheduling.routes.js';
import { bookingChangeRuntimeModule } from './routes/booking-change.routes.js';
import { mapsRuntimeModule } from './routes/maps.routes.js';
import { productSalesRuntimeModules } from './routes/product-sales.routes.js';
import { groomingRuntimeModule } from './routes/grooming.routes.js';
import { counterBookingRuntimeModule } from './routes/counter-booking.routes.js';
import { billingDocumentsRuntimeModule } from './routes/billing-documents.routes.js';
import { customerReadRuntime } from './routes/customer-read-runtime.js';
import { storageProfile, assertProfileModels } from './config/storage-profile.js';
import { selectReferenceCatalogSource, assertReferenceCatalogModels } from './models/reference-catalog-source.js';
import { assertEmbeddedPresentationModels } from './models/service-presentation.model.js';


export function createApp({
  config,
  connection,
  lifecycle,
  portOverrides,
  moduleFactories = [],
  logger = () => {},
  env = process.env,
  clock = Date.now,
  referenceCatalog,
  createOtpCode
}) {
  if (createOtpCode !== undefined && (config.nodeEnv !== 'development' || config.host !== '127.0.0.1'
    || config.database !== 'pwc_council_demo' || connection?.name !== config.database
    || connection.host !== '127.0.0.1')) {
    throw new TypeError('Custom OTP generation requires the local council demo');
  }
  const app = express();
  if (connection?.models) selectReferenceCatalogSource(connection, referenceCatalog);
  const basePorts = createPorts();
  const providerPortOverrides = createProviderPortOverrides({
    env,
    fallbackContactDelivery: basePorts.contactDelivery,
    logger
  });
  const ports = createPorts({ ...providerPortOverrides, ...portOverrides });
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxyHops);
  app.use(requestId, helmet());
  if (env.PERF_METRICS === 'true') mountPerfMetrics(app);
  const ipBudget = (windowMs, limit) => rateLimit({
      windowMs, limit,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      skip: (req) => req.path === '/health' || (req.method === 'GET' && /^\/api\/v1\/products\/[0-9a-f]{24}\/photos\/[0-9a-f]{64}$/i.test(req.path)),
      handler: (req, res) =>
        res
          .status(429)
          .json(errorPayload(req, 'RATE_LIMITED', 'Too many requests'))
    });
  const generalBudget = ipBudget(config.rateLimitWindowMs, config.rateLimitMax);
  const renderBudget = ipBudget(60000, 600);
  app.use((req, res, next) => {
    const render = req.method === 'GET' && /^\/api\/v1\/maps\/render\/.+/i.test(req.path);
    return (render ? renderBudget : generalBudget)(req, res, next);
  });
  app.use(express.json({ limit: '64kb', strict: true }));
  const compensationProfile = storageProfile(env);
  const context = { config, connection, lifecycle, ports, clock, env };
  const ai = aiRuntimeModule(context);
  const pricing = pricingRuntimeModule(context);
  const petCare = petCareRuntimeModule(context);
  const auth = authenticationModule({ ...context, logger, createOtpCode });
  if (auth && typeof connection?.model === 'function' && env.EMAIL_ENABLED === 'true') {
    app.locals.visitEmail = createVisitEmailService({ connection, clock, contactCrypto: auth.contactCrypto,
      delivery: ports.notificationDelivery, webOrigin: parseWebOrigin(env.BOOKING_WEB_ORIGIN) ?? 'https://pawworldvn.shop' });
  }
  if (auth && typeof connection?.model === 'function') {
    const customerRead = customerReadRuntime({ ...context, sessionService: auth.sessionService });
    auth.router.use(customerRead.router);
    app.locals.webPush = customerRead.webPush;
  }
  let counterBooking;
  let grooming;
  const financeSources = financeSourceRuntime({
    ...context,
    sessionService: auth?.sessionService,
    getCounterCheckout: () => counterBooking?.checkout,
    getGroomingHandBack: () => grooming?.handBackService
  });
  if (auth && financeSources) auth.router.use(financeSources.router);
  app.locals.financeSources = financeSources?.service ?? null;
  app.locals.complaintBilling = financeSources ? { readBookingComplaintHold: financeSources.complaints.readBookingComplaintHold } : null;
  app.locals.compensationProfile = compensationProfile;
  const customerProfile = customerProfileRuntimeModule(context);
  const avatars = avatarRuntimeModule(context);
  const petRecordImport = petRecordImportRuntimeModule(context);
  const applicationStatus = applicationStatusModule(context);
  const userAdmin = config.auth?.enabled ? userAdminModule(context) : null;
  const adminAudit = config.auth?.enabled && typeof connection?.db === 'object'
    ? adminAuditRuntimeModule({ ...context, sessionService: auth?.sessionService, compensationProfile })
    : null;
  const privateImages = privateImageRuntimeModule(context);
  const applicantDocuments = applicantDocumentRuntimeModule(context);
  const publicProfiles = auth && typeof connection?.model === 'function'
    ? sitterPublicProfileModule({ ...context, sessionService: auth.sessionService }) : null;
  const sitterManagement = auth && typeof connection?.model === 'function'
    ? sitterManagementModule({ ...context, sessionService: auth.sessionService }) : null;
  const payroll = payrollRuntimeModule(context);
  const checkout = bookingCheckoutRuntimeModule({ ...context, settlePaidBooking: financeSources?.settlePaidBooking });
  app.locals.bookingPaymentExpiry = checkout?.paymentExpiry ?? null;
  const employeeScheduling = employeeSchedulingRuntimeModule(context);
  const bookingChange = auth && checkout && employeeScheduling
    ? bookingChangeRuntimeModule({ ...context, sessionService: auth.sessionService,
      repository: employeeScheduling.repository, requeue: employeeScheduling.dispatch.requeueVisit })
    : null;
  if (bookingChange) auth.router.use(bookingChange.router);
  app.locals.bookingChange = bookingChange?.service ?? null;
  app.locals.visitCompletionMonitor = employeeScheduling?.completionMonitor ?? null;
  app.locals.visitReminders = employeeScheduling?.visitReminders ?? null;
  app.locals.dailyTravel = employeeScheduling?.dailyTravel ?? null;
  app.locals.lateCheckInAlerts = employeeScheduling?.lateCheckInAlerts ?? null;
  const serviceAreas = serviceAreaRuntimeModule(context);
  const maps = mapsRuntimeModule(context);
  const productSales = productSalesRuntimeModules({ ...context, sessionService: auth?.sessionService });
  grooming = groomingRuntimeModule({ ...context, sessionService: auth?.sessionService });
  if (env.EMPLOYEE_DISPATCH_AGENT_ENABLED !== undefined && !['true', 'false'].includes(env.EMPLOYEE_DISPATCH_AGENT_ENABLED)) throw new TypeError('Invalid EMPLOYEE_DISPATCH_AGENT_ENABLED');
  if (env.EMPLOYEE_DISPATCH_AGENT_ENABLED === 'true' && !employeeScheduling) throw new TypeError('Employee dispatch agent requires employee scheduling');
  app.locals.employeeDispatch = env.EMPLOYEE_DISPATCH_AGENT_ENABLED === 'true' ? employeeScheduling.dispatch : null;
  const suppliedModules = moduleFactories.map((factory) => factory(context))
    .filter(module => module !== null && module !== undefined);
  const sitterApplications = config.auth?.enabled && !suppliedModules.some(module => module.name === 'sitter-applications')
    ? sitterApplicationRuntimeModule({ ...context, requeueVisit: employeeScheduling?.dispatch?.requeueVisit }) : null;
  app.locals.applicationMail = env.EMAIL_ENABLED === 'true' ? (sitterApplications ?? suppliedModules.find(module => module.name === 'sitter-applications'))?.applicationMail : null;

  const catalogModules = serviceCatalogRuntimeModules(context).filter(
    (module) =>
      !suppliedModules.some((supplied) => supplied.name === module.name)
  );
  const publicCatalog = catalogModules.find(module => module.name === 'service-catalog')?.catalog;
  counterBooking = counterBookingRuntimeModule({
    ...context, sessionService: auth?.sessionService,
    catalog: publicCatalog,
    bookingCheckout: checkout?.service, grooming
  });
  const billingDocuments = billingDocumentsRuntimeModule({
    ...context,
    sessionService: auth?.sessionService
  });
  if (counterBooking?.checkout) {
    const onlinePaymentExpiry = app.locals.bookingPaymentExpiry;
    app.locals.bookingPaymentExpiry = { async runBatch() {
      const [online, counter] = await Promise.all([
        onlinePaymentExpiry?.runBatch() ?? Promise.resolve({ expired: 0, deferred: 0 }),
        counterBooking.checkout.expireBatch()
      ]);
      return { expired: (online.expired ?? 0) + counter.expired,
        deferred: (online.deferred ?? 0) + counter.deferred, settled: online.settled ?? 0 };
    } };
  }
  const settlement = suppliedModules.some(module => module.name === 'settlement-requests')
    ? null : settlementRequestRuntimeModule(context);
  const adminSettlement = suppliedModules.some(module => module.name === 'admin-settlements')
    ? null : adminSettlementRuntimeModule(context);
  const refundLifecycle = financeSources?.refunds && auth?.sessionService
    && !suppliedModules.some(module => module.name === 'refund-lifecycle')
    ? refundLifecycleModule({ refundService: financeSources.refunds, sessionService: auth.sessionService })
    : null;
  const dashboards = suppliedModules.some(module => module.name === 'dashboard-read')
    ? null : dashboardReadRuntimeModule({ ...context, sessionService: auth?.sessionService });
  const suppliedDashboards = suppliedModules.filter(module => module.name === 'dashboard-read');
  if (suppliedDashboards.length > 1) throw new TypeError('Duplicate dashboard module');
  if (auth) {
    const dashboard = dashboards ?? suppliedDashboards[0];
    if (dashboard) {
      if (dashboard.mount !== auth.mount) throw new TypeError('Dashboard must share the authenticated API mount');
      auth.router.use(dashboard.router);
    }
  }
  registerModules(app, [
    contactModule({ ...context, sessionService: auth?.sessionService }),
    storefrontSupportModule({ ...context, sessionService: auth?.sessionService, logger,
      readCatalog: publicCatalog?.publicList }),
    healthModule(context),
    publicPolicyModule(context),
    publicServiceAreasModule(context),
    ...(serviceAreas ? [serviceAreas] : []),
    ...(auth ? [auth] : []),
    ...(customerProfile ? [customerProfile] : []),
    ...(avatars ? [avatars] : []),
    ...(petRecordImport ? [petRecordImport] : []),
    ...(applicationStatus ? [applicationStatus] : []),
    ...(userAdmin ? [userAdmin] : []),
    ...(adminAudit ? [adminAudit] : []),
    ...(privateImages ? [privateImages] : []),
    ...(applicantDocuments ? [applicantDocuments] : []),
    ...(sitterApplications ? [sitterApplications] : []),
    ...(publicProfiles ? [publicProfiles] : []),
    ...(sitterManagement ? [sitterManagement] : []),
    ...(payroll ? [payroll] : []),
    ...(checkout ? [checkout] : []),
    ...(employeeScheduling ? [employeeScheduling] : []),
    ...(maps ? [maps] : []),
    ...productSales,
    ...(grooming ? [grooming] : []),
    ...(counterBooking ? [counterBooking] : []),
    ...(billingDocuments ? [billingDocuments] : []),
    ...(settlement ? [settlement] : []),
    ...(dashboards && !auth ? [dashboards] : []),
    ...(adminSettlement ? [adminSettlement] : []),
    ...(refundLifecycle ? [refundLifecycle] : []),
    ...catalogModules,
    ...(pricing ? [pricing] : []),
    ...(petCare ? [petCare] : []),
    ...(ai ? [ai] : []),
    ...suppliedModules.filter(module => !auth || module.name !== 'dashboard-read')
  ]);
  if (connection?.models) assertProfileModels(connection, compensationProfile);
  if (connection?.models) assertReferenceCatalogModels(connection);
  if (connection?.models) assertEmbeddedPresentationModels(connection);
  app.use(notFound, errorHandler(logger));
  return app;
}
