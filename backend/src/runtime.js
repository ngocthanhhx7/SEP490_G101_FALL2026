import { createServer } from 'node:http';
import { loadConfig } from './config/environment.js';
import { connectDatabase } from './config/database.js';
import { createApp } from './app.js';
import { startWebPushWorker } from './jobs/web-push.job.js';
import { startEarningAccrualWorker } from './jobs/earning-accrual.job.js';
import { startEmployeeDispatchWorker } from './jobs/employee-dispatch.job.js';
import { startBookingChangeWorker } from './jobs/booking-change.job.js';
import { startApplicationMailWorker } from './jobs/application-mail.job.js';
import { startCustomerTierWorker } from './jobs/customer-tier.job.js';
import { createCustomerTierService } from './services/customer-tier.service.js';
import { createMongoCustomerTierRepository } from './services/mongo-customer-tier.repository.js';
import { startProductPickupExpiryWorker } from './jobs/product-pickup-expiry.job.js';
import { createProductOrderExpiryService } from './services/product-sales/product-order-management.service.js';
import { createProductOrderPaymentSettler } from './services/product-sales/product-order-payment.service.js';
import { createPayosPaymentWebhookService } from './services/providers/payos/payment-webhook.service.js';
import { createMongoPaymentWebhookRepository } from './services/providers/payos/mongo-payment-webhook.repository.js';
import { createPayosProvider, loadPayosConfig } from './services/providers/payos/payos.provider.js';
import { assertRuntimeStorageProfile } from './config/storage-profile.js';
import { assertFinanceSourceStorage } from './services/settlements/source-provisioning.js';
import { assertRawOperationalValidation } from './services/raw-operational-validation.service.js';
import { referenceCatalogSource } from './models/reference-catalog-source.js';
import { assertReferenceCatalogStorage } from './services/reference-catalog-storage.service.js';
import { startVisitCompletionMonitor } from './jobs/visit-completion-monitor.job.js';
import { startBookingNotificationsWorker } from './jobs/booking-notifications.job.js';
import { startBookingPaymentExpiryWorker } from './jobs/booking-payment-expiry.job.js';

export async function startRuntime({ env = process.env, logger = () => {}, ...appOptions } = {}) {
  const config = loadConfig(env);
  const connection = await connectDatabase(config);
  const lifecycle = { draining: false };
  let webPushWorker, visitEmailWorker;
  let visitReminderWorker;
  let dailyTravelWorker;
  let lateCheckInWorker;
  let server, accrualWorker, dispatchWorker, applicationMailWorker, customerTierWorker, productPickupExpiryWorker, completionMonitor, bookingChangeWorker, bookingPaymentExpiryWorker;
  try {
    const app = createApp({ ...appOptions, config, connection, lifecycle, logger, env });
    if (config.nodeEnv === 'production') {
      await assertRuntimeStorageProfile(connection, app.locals.compensationProfile);
      if (app.locals.financeSources) {
        await assertFinanceSourceStorage(connection, { legacyTasks: app.locals.compensationProfile === 'LEGACY_PARTNER' });
        await assertRawOperationalValidation(connection.db);
      }
    }
    if (referenceCatalogSource(connection) === 'target') await assertReferenceCatalogStorage(connection.db);
    server = createServer(app);
    server.requestTimeout = 15000;
    server.headersTimeout = 10000;
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.port, config.host, resolve);
    });
    if (app.locals.financeSources && app.locals.compensationProfile === 'LEGACY_PARTNER') accrualWorker = startEarningAccrualWorker({ service: app.locals.financeSources, logger });
    if (app.locals.employeeDispatch) dispatchWorker = startEmployeeDispatchWorker({ service: app.locals.employeeDispatch, logger });
    if (app.locals.visitCompletionMonitor) completionMonitor = startVisitCompletionMonitor({ service: app.locals.visitCompletionMonitor, logger });
    if (app.locals.visitReminders) visitReminderWorker = startBookingNotificationsWorker({ service: app.locals.visitReminders, intervalMs: 15 * 60000, event: 'visit_reminders', logger });
    if (app.locals.dailyTravel) dailyTravelWorker = startBookingNotificationsWorker({
      service: app.locals.dailyTravel, intervalMs: 5000, event: 'daily_travel', logger
    });
    if (app.locals.lateCheckInAlerts) lateCheckInWorker = startBookingNotificationsWorker({ service: app.locals.lateCheckInAlerts, intervalMs: 5 * 60000, event: 'late_check_in_alerts', logger });
    if (app.locals.visitEmail) visitEmailWorker = startBookingNotificationsWorker({
      service: app.locals.visitEmail, intervalMs: 15000, event: 'visit_email_batch', logger
    });
    if (app.locals.webPush) webPushWorker = startWebPushWorker({ service: app.locals.webPush, logger });
    if (app.locals.bookingChange) bookingChangeWorker = startBookingChangeWorker({ service: app.locals.bookingChange, logger });
    if (app.locals.bookingPaymentExpiry) bookingPaymentExpiryWorker = startBookingPaymentExpiryWorker({ service: app.locals.bookingPaymentExpiry, logger });
    if (app.locals.applicationMail) applicationMailWorker = startApplicationMailWorker({ service: app.locals.applicationMail, logger });
    customerTierWorker = startCustomerTierWorker({ enabled: config.customerTierJobEnabled, createService: () =>
      createCustomerTierService({ repository: createMongoCustomerTierRepository(connection), logger }) });
    productPickupExpiryWorker = startProductPickupExpiryWorker({
      enabled: config.productPickupExpiryJobEnabled && env.PRODUCT_SALES_ENABLED === 'true' && config.auth.enabled,
      createService: () => createProductOrderExpiryService({ connection, clock: appOptions.clock, logger, payments: productPaymentSettler(config, env, connection, appOptions.clock) }),
      logger
    });
  } catch {
    await Promise.allSettled([visitReminderWorker?.stop(), dailyTravelWorker?.stop(), lateCheckInWorker?.stop(), bookingPaymentExpiryWorker?.stop(), webPushWorker?.stop(),
      visitEmailWorker?.stop(), productPickupExpiryWorker?.stop(), completionMonitor?.stop(), customerTierWorker?.stop(),
      applicationMailWorker?.stop(), bookingChangeWorker?.stop(), dispatchWorker?.stop(), accrualWorker?.stop()]);
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    await connection.close();
    throw new Error('HTTP server failed to start');
  }
  let stopping;
  function stop() {
    if (stopping) return stopping;
    lifecycle.draining = true;
    stopping = (async () => {
      let forced = false;
      const timer = setTimeout(() => { forced = true; server.closeAllConnections(); }, config.shutdownTimeoutMs);
      try { await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve())); }
      finally {
        clearTimeout(timer);
        await visitReminderWorker?.stop();
        await dailyTravelWorker?.stop();
        await lateCheckInWorker?.stop();
        await webPushWorker?.stop();
        await visitEmailWorker?.stop();
        await productPickupExpiryWorker?.stop();
        await completionMonitor?.stop();
        await customerTierWorker?.stop();
        await applicationMailWorker?.stop();
        await bookingChangeWorker?.stop();
        await bookingPaymentExpiryWorker?.stop();
        await dispatchWorker?.stop();
        await accrualWorker?.stop();
        await connection.close();
      }
      logger({ event: 'shutdown_complete', forced });
    })();
    return stopping;
  }
  return { server, connection, lifecycle, config, stop };
}

// The expiry job asks payOS before it cancels an unpaid prepaid order (R3 JOB-04). Without payOS no order can be paid,
// so there is nothing to ask and the job cancels on the deadline alone.
function productPaymentSettler(config, env, connection, clock = Date.now) {
  const payos = loadPayosConfig(env);
  if (!payos) return null;
  const provider = createPayosProvider(payos);
  const webhook = createPayosPaymentWebhookService({ provider, clock: () => new Date(clock()),
    repository: createMongoPaymentWebhookRepository({ connection }) });
  return createProductOrderPaymentSettler({ provider, handleVerifiedPayment: webhook.handleVerifiedPayment, connection });
}
