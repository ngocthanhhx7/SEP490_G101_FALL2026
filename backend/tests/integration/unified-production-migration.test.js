import { createHash, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, jest, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { Types } from 'mongoose';
import { connectDatabase } from '../../src/config/database.js';
import { loadConfig } from '../../src/config/environment.js';
import { provisionFinanceSources } from '../../src/services/settlements/source-provisioning.js';
import { payrollModels } from '../../src/models/payroll.model.js';
import { createContactCrypto } from '../../src/services/contact-crypto.service.js';
import { createSessionService } from '../../src/services/session.service.js';
import { createBookingCheckoutService } from '../../src/services/booking-proposals/booking-checkout.service.js';
import { createBookingPaymentExpiryService } from '../../src/services/booking-proposals/booking-payment-expiry.service.js';
import {
  createProductOrderPaymentService,
  createProductOrderPaymentSettler
} from '../../src/services/product-sales/product-order-payment.service.js';
import { createCounterCheckout } from '../../src/services/counter-booking/counter-checkout.service.js';
import { createGroomingHandBack } from '../../src/services/grooming/grooming-hand-back.service.js';
import { createDomainNotifications } from '../../src/services/notifications/domain-notifications.service.js';
import { createSchedulingNotifications } from '../../src/services/notifications/scheduling-notifications.service.js';
import { createVisitEmailService } from '../../src/services/notifications/visit-email.service.js';
import { createApplicationMailService } from '../../src/services/applications/application-mail.service.js';
import { createWebPushService } from '../../src/services/notifications/web-push.service.js';
import { createMongoCustomerTierRepository } from '../../src/services/mongo-customer-tier.repository.js';
import { createOperationalReportService } from '../../src/services/dashboards/operational-report.service.js';
import { createPayrollService } from '../../src/services/payroll/payroll.service.js';
import {
  computeManifestDigest,
  createUnifiedProductionMigration
} from '../../src/services/unified-production-migration.service.js';
import {
  canonicalUnifiedApprovalBytes,
  unifiedAuthorization
} from '../../scripts/deployment/unified-migration-approval.js';

const REVISION = 'a'.repeat(40);
const SECRET = 'x'.repeat(32);
const BASE_TIME = Date.parse('2026-12-06T03:00:00Z');
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const OWNER_PUBLIC_PEM = publicKey.export({ type: 'spki', format: 'pem' }).toString('utf8');

let replica;
let connection;
const col = (name) => connection.db.collection(name);
const oid = () => new Types.ObjectId();

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  const env = {
    NODE_ENV: 'test',
    PORT: '0',
    MONGO_URI: replica.getUri(),
    MONGO_DB: 'paw_world_care',
    AUTH_ENABLED: 'true',
    OTP_HMAC_SECRET: SECRET,
    SESSION_TOKEN_SECRET: 's'.repeat(32),
    SESSION_CSRF_SECRET: 'c'.repeat(32),
    CONTACT_LOOKUP_SECRET: 'l'.repeat(32),
    CONTACT_ENCRYPTION_KEY: 'e'.repeat(32)
  };
  connection = await connectDatabase(loadConfig(env));
  await provisionFinanceSources(connection);
  for (const name of [
    'users', 'contacts', 'authsessions', 'demopopulationruns', 'bookings', 'visits', 'paymentintents',
    'payments', 'refunds', 'productorders', 'groomingappointments', 'notifications', 'sitterapplications',
    'application_mails', 'privateimages', 'aivisitoutcomes', 'payrollstatements', 'payrollservicecredits',
    'payrollsourceclaims', 'salaryadvances', 'employmentcontracts', 'employeecounters', 'customer_tier_policies',
    'customer_tiers'
  ]) {
    await connection.db.createCollection(name).catch(() => {});
  }
  for (const model of Object.values(payrollModels(connection))) {
    await model.createCollection().catch(() => {});
    await model.createIndexes();
  }
}, 180000);

beforeEach(async () => {
  const cols = await connection.db.listCollections({}, { nameOnly: true }).toArray();
  for (const { name } of cols) {
    if (name.startsWith('system.')) continue;
    await col(name).deleteMany({});
  }
});

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
});

test('cohort isolation blocks PayOS/email but preserves opted-in Web Push for fixtures while real accounts and historical records operate normally', async () => {
  const realCustomerId = oid();
  const fixtureCustomerId = oid();
  const realAdminId = oid();
  const fixtureAdminId = oid();
  const realStaffId = oid();
  const contactCrypto = createContactCrypto({ lookupSecret: 'l'.repeat(32), encryptionKey: 'e'.repeat(32) });

  await col('users').insertMany([
    { _id: realCustomerId, displayName: 'Trần Thị Mai', roles: ['CUSTOMER'], state: 'ACTIVE', synthetic: false, authEpoch: 0, version: 0 },
    { _id: fixtureCustomerId, displayName: 'Nguyễn Văn An', roles: ['CUSTOMER'], state: 'ACTIVE', synthetic: false, fixtureKey: 'cw:cust-1', authEpoch: 0, version: 0 },
    { _id: realAdminId, displayName: 'Quản Trị Thật', roles: ['ADMIN'], state: 'ACTIVE', synthetic: false, authEpoch: 0, version: 0 },
    { _id: realStaffId, displayName: 'Điều Phối Thật', roles: ['STAFF'], state: 'ACTIVE', synthetic: false, authEpoch: 0, version: 0 },
    { _id: fixtureAdminId, displayName: 'Quản Trị Mẫu', roles: ['ADMIN'], state: 'ACTIVE', synthetic: false, fixtureKey: 'cw:admin-1', authEpoch: 0, version: 0 }
  ]);
  await col('contacts').insertMany([
    {
      _id: oid(), userId: realCustomerId, channel: 'EMAIL', state: 'VERIFIED', verifiedAt: new Date(BASE_TIME - 10000),
      canonicalCiphertext: contactCrypto.encrypt('real.customer@gmail.com'), lookupKey: contactCrypto.lookup('EMAIL', 'real.customer@gmail.com').lookupKey
    },
    {
      _id: oid(), userId: fixtureCustomerId, channel: 'EMAIL', state: 'VERIFIED', verifiedAt: new Date(BASE_TIME - 10000),
      canonicalCiphertext: contactCrypto.encrypt('controlled.demo@gmail.com'), lookupKey: contactCrypto.lookup('EMAIL', 'controlled.demo@gmail.com').lookupKey
    }
  ]);

  const payosSpy = {
    createPaymentLink: jest.fn(async ({ orderCode, amount }) => ({
      orderCode, amount, currency: 'VND', checkoutUrl: `https://pay.payos.vn/web/${orderCode}`, paymentLinkId: `pl-${orderCode}`
    })),
    getPaymentLink: jest.fn(async () => ({ providerStatus: 'EXPIRED', amountPaid: 0 })),
    cancelPaymentLink: jest.fn(async () => ({ providerStatus: 'CANCELLED', amountPaid: 0 }))
  };

  // 1. bookingCheckout paymentLink
  const fixBookingId = oid();
  await col('bookings').insertOne({
    _id: fixBookingId, customerId: fixtureCustomerId, state: 'AWAITING_PAYMENT', paymentState: 'UNPAID',
    paymentMode: 'PREPAY', paymentDeadlineAt: new Date(BASE_TIME + 3600000), version: 0, financeGuardVersion: 0
  });
  await col('paymentintents').insertOne({
    _id: oid(), bookingId: fixBookingId, customerId: fixtureCustomerId, provider: 'PAYOS',
    providerReference: '9000000000001', amountVnd: 200000, currency: 'VND', state: 'PENDING', version: 0,
    expiresAt: new Date(BASE_TIME + 3600000)
  });
  const bookingCheckout = createBookingCheckoutService({
    connection, clock: () => BASE_TIME, provider: payosSpy, webOrigin: 'https://pawworldvn.shop',
    facilityAddress: 'Hà Nội', facilityCoordinates: [105.85, 21.02]
  });
  await expect(
    bookingCheckout.paymentLink({ userId: String(fixtureCustomerId), roles: ['CUSTOMER'], state: 'ACTIVE' }, String(fixBookingId), 'idem-fix-bk-1')
  ).rejects.toMatchObject({ code: 'FIXTURE_PAYMENT_SIMULATED_ONLY', status: 409 });
  expect(payosSpy.createPaymentLink).not.toHaveBeenCalled();

  // 2. bookingPaymentExpiry
  await col('bookings').updateOne({ _id: fixBookingId }, { $set: { paymentDeadlineAt: new Date(BASE_TIME - 5000) } });
  await col('paymentintents').updateOne({ bookingId: fixBookingId }, { $set: { linkState: 'READY', checkoutUrl: 'https://pay.payos.vn/web/sim' } });
  const bookingExpiry = createBookingPaymentExpiryService({ connection, provider: payosSpy, clock: () => BASE_TIME });
  const expSummary = await bookingExpiry.runBatch();
  expect(expSummary.expired).toBe(1);
  expect(payosSpy.getPaymentLink).not.toHaveBeenCalled();

  // 3. productOrderPayment + settler
  const fixOrderId = oid();
  await col('productorders').insertOne({
    _id: fixOrderId, code: 'DH-FIX-1', customerId: fixtureCustomerId, status: 'PLACED', paid: false,
    paymentMethod: 'PREPAID', total: 150000, paymentDeadlineAt: new Date(BASE_TIME + 3600000),
    version: 0, payment: { providerReferences: ['COURSEWORK_SIMULATION_ONLY:101'], linkState: 'READY' }
  });
  const productPayments = createProductOrderPaymentService({
    connection, provider: payosSpy, webOrigin: 'https://pawworldvn.shop', clock: () => BASE_TIME
  });
  await expect(
    productPayments.createLink({ userId: String(fixtureCustomerId), roles: ['CUSTOMER'], state: 'ACTIVE' }, String(fixOrderId))
  ).rejects.toMatchObject({ code: 'FIXTURE_PAYMENT_SIMULATED_ONLY', status: 409 });
  const settler = createProductOrderPaymentSettler({
    provider: payosSpy, handleVerifiedPayment: jest.fn(), connection
  });
  const fixOrderDoc = await col('productorders').findOne({ _id: fixOrderId });
  await expect(settler.settleIfPaid(fixOrderDoc)).resolves.toBe('UNPAID');
  expect(payosSpy.createPaymentLink).not.toHaveBeenCalled();
  expect(payosSpy.getPaymentLink).not.toHaveBeenCalled();

  // 4. groomingHandBack createVietQrPayment + counterCheckout cancel
  const spaId = oid();
  await col('groomingappointments').insertOne({
    _id: spaId, customerId: fixtureCustomerId, code: 'GR-FIX-1', status: 'CHECKED_IN', version: 0,
    slot: { startAt: new Date(BASE_TIME - 3600000) }, pricing: { totalVnd: 250000, currency: 'VND' },
    pets: [{ _id: oid(), status: 'READY', finalPriceVnd: 250000 }]
  });
  const groomingHandBack = createGroomingHandBack({
    connection, clock: () => BASE_TIME, payos: payosSpy, webOrigin: 'https://pawworldvn.shop'
  });
  await expect(
    groomingHandBack.createVietQrPayment(
      { userId: String(realStaffId), roles: ['STAFF'], state: 'ACTIVE' },
      String(spaId),
      { expectedVersion: 0, tipVnd: 0 },
      'idem-fix-grooming-123456'
    )
  ).rejects.toMatchObject({ code: 'FIXTURE_PAYMENT_SIMULATED_ONLY', status: 409 });

  const counterBookingId = oid();
  const counterIntentId = oid();
  const receiptKey = 'a'.repeat(64);
  await col('bookings').insertOne({
    _id: counterBookingId, customerId: fixtureCustomerId, counterCheckoutId: receiptKey,
    state: 'AWAITING_PAYMENT', paymentState: 'UNPAID', version: 0, financeGuardVersion: 0
  });
  await col('paymentintents').insertOne({
    _id: counterIntentId, kind: 'COUNTER_BOOKING', bookingId: counterBookingId, counterReceiptId: receiptKey,
    customerId: fixtureCustomerId, provider: 'PAYOS', providerReference: '9000000000002', amountVnd: 100000,
    currency: 'VND', state: 'PENDING', linkState: 'READY', checkoutUrl: 'https://pay.payos.vn/web/sim2',
    version: 0, expiresAt: new Date(BASE_TIME + 600000)
  });
  await col('financesourcecommands').insertOne({
    _id: receiptKey, fingerprint: 'f'.repeat(64), createdAt: new Date(BASE_TIME),
    result: { receiptId: receiptKey, receivedBy: String(realStaffId), intentId: String(counterIntentId), status: 'PENDING' }
  });
  const counterCheckout = createCounterCheckout({
    connection, clock: () => BASE_TIME, pricing: {}, checkout: {}, grooming: {}, pickup: {},
    provider: payosSpy, webOrigin: 'https://pawworldvn.shop'
  });
  const cancelledCounter = await counterCheckout.cancel({ userId: String(realStaffId), roles: ['SALE_STAFF'], state: 'ACTIVE' }, receiptKey, {});
  expect(cancelledCounter.status).toBe('CANCELLED');
  expect(payosSpy.getPaymentLink).not.toHaveBeenCalled();

  // 5. Notifications, email & push isolation
  const domainNotifications = createDomainNotifications({ connection, clock: () => BASE_TIME });
  await connection.transaction(async (session) => {
    await domainNotifications.productOrder({
      eventId: 'order-fix-1', eventType: 'ProductOrderPlaced',
      order: { _id: fixOrderId, code: 'DH-FIX-1', customerId: fixtureCustomerId, receiveMethod: 'DELIVERY' }
    }, session);
    await domainNotifications.bookingCancelled({
      eventId: 'cancel-fix-1', bookingId: String(fixBookingId), customerId: String(fixtureCustomerId),
      scope: 'BOOKING', sitters: []
    }, session);
  });
  const adminNotifs = await col('notifications').find({ recipientId: String(realAdminId) }).toArray();
  const realStaffNotifs = await col('notifications').find({ recipientId: String(realStaffId) }).toArray();
  expect(adminNotifs).toHaveLength(0);
  expect(realStaffNotifs).toHaveLength(0);
  const fixBookingNotif = await col('notifications').findOne({ recipientId: String(fixtureCustomerId), eventType: 'VisitCancelledByCustomer' });
  expect(fixBookingNotif.emailDelivery).toBeUndefined();

  const visitId = oid();
  await col('visits').insertOne({
    _id: visitId, bookingId: fixBookingId, customerId: fixtureCustomerId, sitterId: null,
    state: 'SCHEDULED', startAt: new Date(BASE_TIME + 7200000), version: 0
  });
  const schedNotifications = createSchedulingNotifications({ col, clock: () => BASE_TIME });
  await connection.transaction(async (session) => {
    await schedNotifications.publish({
      type: 'DispatchReviewRequired', visitId: String(visitId), detail: { version: 0 }
    }, session);
  });
  expect(await col('notifications').countDocuments({ recipientId: String(realAdminId) })).toBe(0);
  expect(await col('notifications').countDocuments({ recipientId: String(fixtureAdminId), eventType: 'DispatchReviewRequired' })).toBe(1);

  const deliverySpy = { send: jest.fn(async () => ({ status: 'ACCEPTED' })) };
  const visitEmail = createVisitEmailService({
    connection, contactCrypto, delivery: deliverySpy, webOrigin: 'https://pawworldvn.shop', clock: () => BASE_TIME
  });
  await col('notifications').insertOne({
    _id: 'email-notif-fix', recipientId: String(fixtureCustomerId), role: 'CUSTOMER', title: 'Test',
    message: 'Msg', deepLink: '/account/bookings', channel: 'IN_APP', createdAt: new Date(BASE_TIME),
    emailDueAt: new Date(BASE_TIME - 1000), emailDelivery: { state: 'PENDING', operationId: 'op-e1', attempts: 0 }
  });
  await expect(visitEmail.runBatch()).resolves.toMatchObject({ processed: 1, skipped: 1 });
  expect(deliverySpy.send).not.toHaveBeenCalled();

  const appMail = createApplicationMailService({
    connection, contactCrypto, delivery: deliverySpy, webOrigin: 'https://pawworldvn.shop', clock: () => BASE_TIME
  });
  const fixAppId = oid();
  await col('sitterapplications').insertOne({
    _id: fixAppId, fixtureKey: 'cw:app-1', ownerUserId: fixtureCustomerId, contactChannel: 'EMAIL',
    contactCiphertext: contactCrypto.encrypt('controlled.demo@gmail.com'), state: 'APPROVED', version: 0
  });
  await connection.transaction(async (session) => {
    await appMail.enqueue(await col('sitterapplications').findOne({ _id: fixAppId }, { session }), session);
  });
  expect((await col('application_mails').findOne({ applicationId: fixAppId })).deliveryState).toBe('SKIPPED');
  expect(deliverySpy.send).not.toHaveBeenCalled();

  const sessions = createSessionService({ connection, tokenSecret: 's'.repeat(32), csrfSecret: 'c'.repeat(32) });
  const pushSpy = jest.fn(async () => {});
  const webPush = createWebPushService({
    connection,
    config: { publicKey: 'p', privateKey: 'k', contact: 'mailto:support@pawworldvn.shop' },
    sessionPort: { getCurrentUser: async () => ({ roles: ['CUSTOMER'] }) },
    clock: () => BASE_TIME,
    send: pushSpy
  });
  await col('authsessions').insertOne({
    sessionId: 'sess-fix-1', userId: fixtureCustomerId, authEpochAtIssue: 0, revokedAt: null,
    expiresAt: new Date(BASE_TIME + 3600000), tokenDigest: 'd'.repeat(64), csrfDigest: 'e'.repeat(64),
    webPush: {
      subscriptionId: 'sub-1', endpointDigest: 'f'.repeat(64), endpoint: 'https://push.example/1',
      keys: { auth: 'YWJjZGVmZ2hpamtsbW5vcA', p256dh: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' },
      since: new Date(BASE_TIME - 60000), nextAt: new Date(BASE_TIME - 1000)
    }
  });
  await webPush.runBatch();
  expect(pushSpy).not.toHaveBeenCalled();
  expect((await col('authsessions').findOne({ sessionId: 'sess-fix-1' })).webPush).toMatchObject({
    subscriptionId: 'sub-1', nextAt: new Date(BASE_TIME + 60000)
  });

  // 6. Customer tier excludes COURSEWORK_SIMULATION_ONLY payments/orders
  const tierRepo = createMongoCustomerTierRepository(connection);
  await col('payments').insertOne({
    _id: oid(), bookingId: oid(), state: 'VERIFIED', verifiedAt: new Date(BASE_TIME - 1000),
    providerTransactionReference: 'COURSEWORK_SIMULATION_ONLY:bk-1', receiptMoney: { amountVnd: 999000, currency: 'VND' },
    bookingAllocations: [{ bookingId: oid(), netVnd: 999000 }]
  });
  await col('productorders').insertOne({
    _id: oid(), customerId: realCustomerId, paid: true, status: 'DELIVERED', total: 888000,
    payment: { providerReferences: ['COURSEWORK_SIMULATION_ONLY:ord-1'] }
  });
  expect(await tierRepo.readOrders([realCustomerId])).toHaveLength(0);

  // 7. Operational report and payroll demo provenance flags
  const reportService = createOperationalReportService({ connection, cursorSecret: 'r'.repeat(32), clock: () => BASE_TIME });
  await col('payments').insertOne({
    _id: oid(), bookingId: fixBookingId, state: 'VERIFIED', provider: 'PAYOS',
    providerTransactionReference: 'COURSEWORK_SIMULATION_ONLY:pay-1',
    receivedAt: new Date(BASE_TIME - 3600000), verifiedAt: new Date(BASE_TIME - 3600000),
    receiptMoney: { amountVnd: 200000, currency: 'VND' }
  });
  const adminActor = { userId: String(realAdminId), roles: ['ADMIN'], state: 'ACTIVE', expiresAt: Date.now() + 3600000 };
  const reportRes = await reportService.read({
    actor: adminActor,
    query: { from: '2026-12-06', to: '2026-12-06', tab: 'payments' }
  });
  expect(reportRes.data.hasSimulatedDemo).toBe(true);
  expect(reportRes.data.items[0].simulatedDemo).toBe(true);

  const payrollService = createPayrollService({ connection, clock: () => new Date(BASE_TIME), cursorSecret: 'p'.repeat(32) });
  await col('payrollstatements').insertOne({
    _id: oid(), reference: 'PL-2026-11-FIX', employeeId: fixtureCustomerId, employeeName: 'Nguyễn Văn An',
    employeeCode: 'PW099', periodStart: new Date('2026-11-01T00:00:00+07:00'), periodEnd: new Date('2026-12-01T00:00:00+07:00'),
    dueAt: new Date('2026-12-05T00:00:00+07:00'), monthKey: '2026-11', status: 'APPROVED', version: 0,
    breakdown: { baseVnd: 3000000, payableVnd: 3000000 }
  });
  const payrollOverview = await payrollService.overview(adminActor);
  expect(payrollOverview.hasSimulatedDemo).toBe(true);
  const payrollStatements = await payrollService.listStatements(adminActor, {});
  expect(payrollStatements.hasSimulatedDemo).toBe(true);
  expect(payrollStatements.items[0].simulatedDemo).toBe(true);

  expect(sessions).toBeDefined();
});

test('unified migration enforces Ed25519 approval, protected entities, timeline/AI/SP-0058 invariants, idempotency, and rollback', async () => {
  const adminId = oid();
  const realUserId = oid();
  const publicDemoSitterId = oid();
  const historicalRefundId = oid();
  const fixtureCustomerId = oid();

  await col('users').insertMany([
    { _id: adminId, displayName: 'Quản Trị Duyệt', roles: ['ADMIN'], state: 'ACTIVE', synthetic: false, authEpoch: 1, version: 0 },
    { _id: realUserId, displayName: 'Người Dùng Thật', roles: ['CUSTOMER'], state: 'ACTIVE', synthetic: false, authEpoch: 0, version: 0 },
    { _id: publicDemoSitterId, displayName: 'Sitter Public', roles: ['PET_SITTER'], state: 'ACTIVE', synthetic: false, fixtureKey: 'pwc-public-demo-20261121-v1:sitter-1', authEpoch: 0, version: 0 },
    { _id: fixtureCustomerId, displayName: 'Nguyễn Thị Hoa (Demo)', roles: ['CUSTOMER'], state: 'ACTIVE', synthetic: false, fixtureKey: 'hanoi-coursework-2026-10-30-v1:customer-1', authEpoch: 0, version: 0 }
  ]);
  await col('refunds').insertOne({
    _id: historicalRefundId, bookingId: oid(), customerId: realUserId, state: 'RECORDED', currency: 'VND', amountVnd: 50000, recordedAt: new Date(BASE_TIME - 86400000)
  });

  const sessions = createSessionService({ connection, tokenSecret: 's'.repeat(32), csrfSecret: 'c'.repeat(32), clock: () => BASE_TIME });
  const adminDoc = await col('users').findOne({ _id: adminId });
  const adminSession = await connection.transaction((s) => sessions.issueInTransaction(adminDoc, s));
  const migration = createUnifiedProductionMigration({ connection, clock: () => BASE_TIME });

  const protectedSnapshot = {
    realUserIds: [String(realUserId)],
    publicDemoSitterIds: [String(publicDemoSitterId)],
    historicalRefundIds: [String(historicalRefundId)],
    missingIdentityPetIds: [],
    missingIdentityBookingIds: []
  };

  const newUserId = oid();
  const newVisitId = oid();
  const newOutcomeId = oid();
  const rawBeforeUser = await col('users').findOne({ _id: fixtureCustomerId }, { raw: true });
  const rawSha = createHash('sha256').update(rawBeforeUser).digest('hex');

  const manifest = {
    schemaVersion: 1,
    runId: 'unified-prod-batch-4-rehearsal-v1',
    batchId: 'batch-4',
    operationId: 'PWC-UNIFIED-BATCH-4',
    targetDatabase: 'paw_world_care',
    referenceTimeIso: new Date(BASE_TIME).toISOString(),
    sp0058Verified: false,
    protectedSnapshot,
    operations: [
      {
        op: 'UPDATE_FIXTURE',
        collection: 'users',
        id: { $oid: String(fixtureCustomerId) },
        expectedVersion: 0,
        expectedBeforeSha256: rawSha,
        set: { displayName: 'Nguyễn Thị Hoa', familyAndMiddleName: 'Nguyễn Thị', givenName: 'Hoa' }
      },
      {
        op: 'INSERT_IF_ABSENT',
        collection: 'users',
        onExisting: 'FAIL',
        document: {
          _id: { $oid: String(newUserId) },
          displayName: 'Lê Minh Tuấn',
          roles: ['PET_SITTER'],
          state: 'ACTIVE',
          synthetic: false,
          fixtureKey: 'unified-fixture-2026:sitter-101',
          authEpoch: 0,
          version: 0
        }
      },
      {
        op: 'INSERT_IF_ABSENT',
        collection: 'visits',
        onExisting: 'FAIL',
        document: {
          _id: { $oid: String(newVisitId) },
          customerId: { $oid: String(fixtureCustomerId) },
          sitterId: { $oid: String(newUserId) },
          state: 'ASSIGNED',
          startAt: { $date: '2026-12-08T02:00:00.000Z' },
          endAt: { $date: '2026-12-08T04:00:00.000Z' },
          version: 0
        }
      },
      {
        op: 'INSERT_IF_ABSENT',
        collection: 'aivisitoutcomes',
        onExisting: 'FAIL',
        document: { _id: { $oid: String(newOutcomeId) }, visitId: { $oid: String(newVisitId) }, trainingEligible: false }
      },
      {
        op: 'UPSERT_COUNTER_FLOOR',
        collection: 'employeecounters',
        id: 'employee-code-seq',
        field: 'seq',
        minValue: 40,
        insertDefaults: { updatedAt: { $date: new Date(BASE_TIME).toISOString() } }
      }
    ]
  };
  const digest = computeManifestDigest(manifest);

  const makeAuth = (mode, approvalId = '1'.repeat(32)) => {
    const approval = mode === 'plan' ? undefined : {
      operationId: manifest.operationId,
      mode,
      database: 'paw_world_care',
      batchId: manifest.batchId,
      manifestDigest: digest,
      sourceRevision: REVISION,
      operatorId: String(adminId),
      approvalId,
      issuedAt: BASE_TIME - 1000,
      expiresAt: BASE_TIME + 15 * 60 * 1000,
      backupSha256: 'b'.repeat(64)
    };
    const signature = approval ? sign(null, canonicalUnifiedApprovalBytes(approval), privateKey).toString('base64url') : undefined;
    return unifiedAuthorization({
      sessions,
      request: { headers: { cookie: `pwc_session=${adminSession.token}` } },
      approval,
      signature,
      ownerPublicKey: OWNER_PUBLIC_PEM,
      database: 'paw_world_care',
      revision: REVISION,
      mode,
      batchId: manifest.batchId,
      operationId: manifest.operationId,
      manifestDigest: digest,
      clock: () => BASE_TIME
    });
  };

  // Transaction session check + authenticate(revokeInvalid: false) does not revoke real ADMIN session on unrelated error
  await expect(migration.plan({ manifest, expectedDigest: digest, authorize: makeAuth('plan') }))
    .resolves.toMatchObject({ state: 'PLANNED', insertCount: 3, updateCount: 1, counterCount: 1 });

  await expect(migration.apply({ manifest, expectedDigest: digest, authorize: makeAuth('apply', '2'.repeat(32)) }))
    .resolves.toMatchObject({ state: 'APPLIED', changed: 5 });

  // Replay with same approval returns changed: 0; replay with DIFFERENT approval rejects
  await expect(migration.apply({ manifest, expectedDigest: digest, authorize: makeAuth('apply', '2'.repeat(32)) }))
    .resolves.toMatchObject({ state: 'APPLIED', changed: 0, replayed: true });
  await expect(migration.apply({ manifest, expectedDigest: digest, authorize: makeAuth('apply', '3'.repeat(32)) }))
    .rejects.toThrow('APPROVAL_ALREADY_USED');

  expect((await col('users').findOne({ _id: fixtureCustomerId })).displayName).toBe('Nguyễn Thị Hoa');
  expect((await col('employeecounters').findOne({ _id: 'employee-code-seq' })).seq).toBe(40);

  // Rollback reverts everything cleanly
  await expect(migration.rollback({ manifest, expectedDigest: digest, authorize: makeAuth('rollback', '4'.repeat(32)) }))
    .resolves.toMatchObject({ state: 'ROLLED_BACK', changed: 5 });
  expect((await col('users').findOne({ _id: fixtureCustomerId })).displayName).toBe('Nguyễn Thị Hoa (Demo)');
  expect(await col('users').findOne({ _id: newUserId })).toBeNull();
  expect(await col('visits').findOne({ _id: newVisitId })).toBeNull();
  expect(await col('employeecounters').findOne({ _id: 'employee-code-seq' })).toBeNull();

  // Negative invariant guards
  const rejectCase = async (mutator, expectedError) => {
    const bad = JSON.parse(JSON.stringify(manifest));
    bad.runId = `unified-prod-bad-${Math.random().toString(16).slice(2, 10)}`;
    mutator(bad);
    const badDigest = computeManifestDigest(bad);
    await expect(migration.plan({
      manifest: bad,
      expectedDigest: badDigest,
      authorize: unifiedAuthorization({
        sessions, request: { headers: { cookie: `pwc_session=${adminSession.token}` } },
        database: 'paw_world_care', revision: REVISION, mode: 'plan',
        batchId: bad.batchId, operationId: bad.operationId, manifestDigest: badDigest, clock: () => BASE_TIME
      })
    })).rejects.toThrow(expectedError);
  };

  await rejectCase((m) => { m.operations = [{ op: 'INSERT_IF_ABSENT', collection: 'authsessions', document: { _id: { $oid: String(oid()) } } }]; }, 'FORBIDDEN_COLLECTION');
  await rejectCase((m) => { m.operations = [{ op: 'INSERT_IF_ABSENT', collection: 'contacts', document: { _id: { $oid: String(oid()) }, userId: { $oid: String(realUserId) } } }]; }, 'PROTECTED_CONTACT_CONFLICT');
  await rejectCase((m) => { m.operations = [{ op: 'INSERT_IF_ABSENT', collection: 'visits', document: { _id: { $oid: String(oid()) }, customerId: { $oid: String(fixtureCustomerId) }, state: 'IN_PROGRESS', startAt: { $date: '2026-12-08T01:00:00.000Z' } } }]; }, 'FUTURE_IN_PROGRESS_FORBIDDEN');
  await rejectCase((m) => { m.operations = [{ op: 'INSERT_IF_ABSENT', collection: 'products', document: { _id: { $oid: String(oid()) }, code: 'SP-0058', photos: ['https://example.invalid/a.jpg'] } }]; }, 'SP0058_UNVERIFIED_IMAGE');
  await rejectCase((m) => { m.operations = [{ op: 'INSERT_IF_ABSENT', collection: 'users', document: { _id: { $oid: String(oid()) }, displayName: 'Demo 01', roles: ['CUSTOMER'], state: 'ACTIVE', synthetic: false, fixtureKey: 'cw:bad-1' } }]; }, 'FIXTURE_NAME_INVALID');
  await rejectCase((m) => { m.operations = [{ op: 'INSERT_IF_ABSENT', collection: 'pets', document: { _id: { $oid: String(oid()) }, ownerId: { $oid: String(fixtureCustomerId) }, photo: 'C:\\temp\\dog.jpg' } }]; }, 'LOCAL_FILE_PATH_FORBIDDEN');
  await rejectCase((m) => { m.operations = [{ op: 'INSERT_IF_ABSENT', collection: 'aivisitoutcomes', document: { _id: { $oid: String(oid()) }, trainingEligible: true } }]; }, 'AI_TRAINING_ISOLATION_REQUIRED');
  await rejectCase((m) => { m.operations = [{ op: 'INSERT_IF_ABSENT', collection: 'aivisitoutcomes', document: { _id: { $oid: String(oid()) }, provenance: { trainingEligible: true } } }]; }, 'AI_TRAINING_ISOLATION_REQUIRED');
  await rejectCase((m) => { m.operations = [{ op: 'INSERT_IF_ABSENT', collection: 'payments', document: { _id: { $oid: String(oid()) }, provider: 'PAYOS', providerTransactionReference: 'REAL-PAYOS-TX' } }]; }, 'SIMULATED_PAYMENT_MARKER_REQUIRED');
  await rejectCase((m) => { m.operations = [{ op: 'INSERT_IF_ABSENT', collection: 'notifications', document: { _id: 'notif-pending-1', recipientId: String(fixtureCustomerId), role: 'CUSTOMER', emailDelivery: { state: 'PENDING', operationId: 'op-1', attempts: 0 } } }]; }, 'PENDING_EMAIL_NOTIFICATION_FORBIDDEN');
  await rejectCase((m) => { m.operations = [{ op: 'INSERT_IF_ABSENT', collection: 'notifications', document: { _id: 'notif-real-1', recipientId: String(realUserId), role: 'CUSTOMER', emailDelivery: { state: 'SKIPPED', code: 'FIXTURE_ACCOUNT_ISOLATED' } } }]; }, 'PROTECTED_OWNER_CONFLICT');
  await rejectCase((m) => { m.operations = [{ op: 'INSERT_IF_ABSENT', collection: 'profileavatars', document: { _id: `user:${String(realUserId)}`, version: 1, body: { $binary: { base64: Buffer.from('fake-jpeg').toString('base64'), subType: '00' } } } }]; }, 'PROTECTED_OWNER_CONFLICT');
  await rejectCase((m) => { m.operations = [{ op: 'INSERT_IF_ABSENT', collection: 'paymentintents', document: { _id: { $oid: String(oid()) }, customerId: { $oid: String(oid()) }, provider: 'PAYOS', providerReference: '89036100730045' } }]; }, 'SIMULATED_INTENT_MARKER_REQUIRED');
  await rejectCase((m) => { m.operations = [{ op: 'UPDATE_FIXTURE', collection: 'users', id: { $oid: String(fixtureCustomerId) }, set: { displayName: 'Tên Hợp Lệ' } }]; }, 'CAS_GUARD_REQUIRED');
});

test('unified migration supports Batch 3-9 collections (binary avatars, provenance AI, fixture intents, skipped notifications, stock CAS, and bumpVersion=false guards)', async () => {
  const adminId = oid();
  const realUserId = oid();
  const fixtureCustomerId = oid();
  const fixturePetId = oid();
  const fixtureAddressId = oid();
  const productId = oid();
  const sp58Id = oid();

  await col('users').insertMany([
    { _id: adminId, displayName: 'Quản Trị Kiểm Thử', roles: ['ADMIN'], state: 'ACTIVE', synthetic: false, authEpoch: 1, version: 0 },
    { _id: realUserId, displayName: 'Người Dùng Thật', roles: ['CUSTOMER'], state: 'ACTIVE', synthetic: false, authEpoch: 0, version: 0 },
    { _id: fixtureCustomerId, displayName: 'Trần Hải Đăng (Demo)', roles: ['CUSTOMER'], state: 'ACTIVE', synthetic: false, fixtureKey: 'hanoi-coursework-2026-10-30-v1:customer-10', authEpoch: 0, version: 0 }
  ]);
  await col('customeraddresses').insertOne({
    _id: fixtureAddressId,
    ownerId: fixtureCustomerId,
    label: 'Địa chỉ demo',
    state: 'ACTIVE',
    version: 0
  });
  await col('pets').insertOne({
    _id: fixturePetId,
    ownerId: fixtureCustomerId,
    name: 'Milo',
    species: 'DOG',
    version: 0
  });
  await col('products').insertMany([
    { _id: productId, code: 'SP-0012', name: 'Hạt dinh dưỡng', priceVnd: 120000, stockOnHand: 254, quantityHeld: 2, version: 19 },
    { _id: sp58Id, code: 'SP-0058', name: 'Sản phẩm placeholder', priceVnd: 50000, stockOnHand: 10, quantityHeld: 0, photos: [], version: 1 }
  ]);

  const sessions = createSessionService({ connection, tokenSecret: 's'.repeat(32), csrfSecret: 'c'.repeat(32), clock: () => BASE_TIME });
  const adminDoc = await col('users').findOne({ _id: adminId });
  const adminSession = await connection.transaction((s) => sessions.issueInTransaction(adminDoc, s));
  const migration = createUnifiedProductionMigration({ connection, clock: () => BASE_TIME });

  const addrRawSha = createHash('sha256').update(await col('customeraddresses').findOne({ _id: fixtureAddressId }, { raw: true })).digest('hex');
  const petRawSha = createHash('sha256').update(await col('pets').findOne({ _id: fixturePetId }, { raw: true })).digest('hex');
  const prodRawSha = createHash('sha256').update(await col('products').findOne({ _id: productId }, { raw: true })).digest('hex');
  const protectedSnapshot = {
    realUserIds: [String(realUserId)],
    publicDemoSitterIds: [],
    historicalRefundIds: [],
    missingIdentityPetIds: [],
    missingIdentityBookingIds: [],
    fixtureUserIds: [String(fixtureCustomerId)]
  };

  const avatarKey = `pet:${String(fixturePetId)}`;
  const outcomeId = oid();
  const intentId = oid();
  const notifId = 'notif-skipped-fixture-1';
  const manifest = {
    schemaVersion: 1,
    runId: 'unified-prod-schema-align-test-v1',
    batchId: 'batch-8',
    operationId: 'PWC-UNIFIED-BATCH-8',
    targetDatabase: 'paw_world_care',
    referenceTimeIso: new Date(BASE_TIME).toISOString(),
    sp0058Verified: false,
    protectedSnapshot,
    operations: [
      {
        op: 'UPDATE_FIXTURE',
        collection: 'users',
        id: { $oid: String(fixtureCustomerId) },
        expectedVersion: 0,
        set: { displayName: 'Trần Hải Đăng', familyAndMiddleName: 'Trần Hải', givenName: 'Đăng', schedulingGuardVersion: 4, reviewGuardVersion: 2 }
      },
      {
        op: 'UPDATE_FIXTURE',
        collection: 'customeraddresses',
        id: { $oid: String(fixtureAddressId) },
        expectedBeforeSha256: addrRawSha,
        bumpVersion: false,
        set: { bookingGuard: 4 }
      },
      {
        op: 'UPDATE_FIXTURE',
        collection: 'pets',
        id: { $oid: String(fixturePetId) },
        expectedBeforeSha256: petRawSha,
        bumpVersion: false,
        set: { bookingGuard: 5, version: 1, updatedAt: { $date: new Date(BASE_TIME).toISOString() } }
      },
      {
        op: 'UPDATE_FIXTURE',
        collection: 'products',
        id: { $oid: String(productId) },
        expectedVersion: 19,
        expectedBeforeSha256: prodRawSha,
        set: { stockOnHand: 257, quantityHeld: 2, updatedAt: { $date: new Date(BASE_TIME).toISOString() } }
      },
      {
        op: 'INSERT_IF_ABSENT',
        collection: 'profileavatars',
        onExisting: 'FAIL',
        document: {
          _id: avatarKey,
          version: 1,
          present: true,
          body: { $binary: { base64: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64'), subType: '00' } }
        }
      },
      {
        op: 'INSERT_IF_ABSENT',
        collection: 'aivisitoutcomes',
        onExisting: 'FAIL',
        document: { _id: { $oid: String(outcomeId) }, visitId: { $oid: String(oid()) }, provenance: { trainingEligible: false } }
      },
      {
        op: 'INSERT_IF_ABSENT',
        collection: 'paymentintents',
        onExisting: 'FAIL',
        document: { _id: { $oid: String(intentId) }, customerId: { $oid: String(fixtureCustomerId) }, provider: 'PAYOS', providerReference: '89036100730099' }
      },
      {
        op: 'INSERT_IF_ABSENT',
        collection: 'bookings',
        onExisting: 'FAIL',
        document: {
          _id: { $oid: String(oid()) },
          customerId: { $oid: String(fixtureCustomerId) },
          state: 'IN_PROGRESS',
          createdAt: { $date: new Date(BASE_TIME - 3600000).toISOString() },
          version: 0
        }
      },
      {
        op: 'INSERT_IF_ABSENT',
        collection: 'notifications',
        onExisting: 'FAIL',
        document: { _id: notifId, recipientId: String(fixtureCustomerId), role: 'CUSTOMER', channel: 'IN_APP', emailDelivery: { state: 'SKIPPED', code: 'FIXTURE_ACCOUNT_ISOLATED' } }
      }
    ]
  };
  const digest = computeManifestDigest(manifest);
  const { privateKey } = generateKeyPairSync('ed25519', {
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
    publicKeyEncoding: { format: 'pem', type: 'spki' }
  });
  const publicPem = createPublicKey(privateKey).export({ format: 'pem', type: 'spki' });
  const makeAuth = (mode, approvalId = '5'.repeat(32)) => {
    const approval = mode === 'plan' ? undefined : {
      operationId: manifest.operationId,
      mode,
      database: 'paw_world_care',
      batchId: manifest.batchId,
      manifestDigest: digest,
      sourceRevision: REVISION,
      operatorId: String(adminId),
      approvalId,
      issuedAt: BASE_TIME - 1000,
      expiresAt: BASE_TIME + 15 * 60 * 1000,
      backupSha256: 'c'.repeat(64)
    };
    const signature = approval ? sign(null, canonicalUnifiedApprovalBytes(approval), privateKey).toString('base64url') : undefined;
    return unifiedAuthorization({
      sessions,
      request: { headers: { cookie: `pwc_session=${adminSession.token}` } },
      approval,
      signature,
      ownerPublicKey: publicPem,
      database: 'paw_world_care',
      revision: REVISION,
      mode,
      batchId: manifest.batchId,
      operationId: manifest.operationId,
      manifestDigest: digest,
      clock: () => BASE_TIME
    });
  };

  await expect(migration.apply({ manifest, expectedDigest: digest, authorize: makeAuth('apply', '6'.repeat(32)) }))
    .resolves.toMatchObject({ state: 'APPLIED', changed: 9, insertCount: 5, updateCount: 4 });

  expect((await col('customeraddresses').findOne({ _id: fixtureAddressId })).bookingGuard).toBe(4);
  expect((await col('customeraddresses').findOne({ _id: fixtureAddressId })).version).toBe(0);
  expect((await col('pets').findOne({ _id: fixturePetId })).version).toBe(1);
  expect((await col('products').findOne({ _id: productId })).stockOnHand).toBe(257);
  expect((await col('products').findOne({ _id: productId })).version).toBe(20);
  expect((await col('profileavatars').findOne({ _id: avatarKey })).present).toBe(true);

  await expect(migration.rollback({ manifest, expectedDigest: digest, authorize: makeAuth('rollback', '7'.repeat(32)) }))
    .resolves.toMatchObject({ state: 'ROLLED_BACK', changed: 9 });

  const revertedAddr = await col('customeraddresses').findOne({ _id: fixtureAddressId });
  expect(revertedAddr.bookingGuard).toBeUndefined();
  expect(revertedAddr.version).toBe(0);
  expect((await col('pets').findOne({ _id: fixturePetId })).version).toBe(0);
  expect((await col('products').findOne({ _id: productId })).stockOnHand).toBe(254);
  expect((await col('products').findOne({ _id: productId })).version).toBe(19);
  expect(await col('profileavatars').findOne({ _id: avatarKey })).toBeNull();
  expect(await col('notifications').findOne({ _id: notifId })).toBeNull();

  const sp58Bad = {
    schemaVersion: 1,
    runId: 'unified-prod-sp58-upd-bad-v1',
    batchId: 'batch-7',
    operationId: 'PWC-UNIFIED-BATCH-7',
    targetDatabase: 'paw_world_care',
    referenceTimeIso: new Date(BASE_TIME).toISOString(),
    sp0058Verified: false,
    protectedSnapshot,
    operations: [{ op: 'UPDATE_FIXTURE', collection: 'products', id: { $oid: String(sp58Id) }, expectedVersion: 1, set: { stockOnHand: 9 } }]
  };
  await expect(migration.plan({
    manifest: sp58Bad,
    expectedDigest: computeManifestDigest(sp58Bad),
    authorize: unifiedAuthorization({
      sessions, request: { headers: { cookie: `pwc_session=${adminSession.token}` } },
      database: 'paw_world_care', revision: REVISION, mode: 'plan',
      batchId: sp58Bad.batchId, operationId: sp58Bad.operationId, manifestDigest: computeManifestDigest(sp58Bad), clock: () => BASE_TIME
    })
  })).rejects.toThrow('SP0058_UNVERIFIED_IMAGE');

  const stockBad = {
    ...sp58Bad,
    runId: 'unified-prod-stock-bad-v1',
    operations: [{ op: 'UPDATE_FIXTURE', collection: 'products', id: { $oid: String(productId) }, expectedVersion: 19, set: { stockOnHand: 1, quantityHeld: 2 } }]
  };
  await expect(migration.plan({
    manifest: stockBad,
    expectedDigest: computeManifestDigest(stockBad),
    authorize: unifiedAuthorization({
      sessions, request: { headers: { cookie: `pwc_session=${adminSession.token}` } },
      database: 'paw_world_care', revision: REVISION, mode: 'plan',
      batchId: stockBad.batchId, operationId: stockBad.operationId, manifestDigest: computeManifestDigest(stockBad), clock: () => BASE_TIME
    })
  })).rejects.toThrow('INVALID_STOCK_BALANCE');

  const futureBookingBad = {
    ...sp58Bad,
    batchId: 'batch-6',
    operationId: 'PWC-UNIFIED-BATCH-6',
    runId: 'unified-prod-future-booking-bad-v1',
    operations: [{ op: 'INSERT_IF_ABSENT', collection: 'bookings', document: { _id: { $oid: String(oid()) }, customerId: { $oid: String(fixtureCustomerId) }, state: 'IN_PROGRESS', createdAt: { $date: new Date(BASE_TIME + 3600000).toISOString() } } }]
  };
  await expect(migration.plan({
    manifest: futureBookingBad,
    expectedDigest: computeManifestDigest(futureBookingBad),
    authorize: unifiedAuthorization({
      sessions, request: { headers: { cookie: `pwc_session=${adminSession.token}` } },
      database: 'paw_world_care', revision: REVISION, mode: 'plan',
      batchId: futureBookingBad.batchId, operationId: futureBookingBad.operationId, manifestDigest: computeManifestDigest(futureBookingBad), clock: () => BASE_TIME
    })
  })).rejects.toThrow('FUTURE_IN_PROGRESS_FORBIDDEN');

  const futureGroomingBad = {
    ...sp58Bad,
    batchId: 'batch-6',
    operationId: 'PWC-UNIFIED-BATCH-6',
    runId: 'unified-prod-future-grooming-bad-v1',
    operations: [{ op: 'INSERT_IF_ABSENT', collection: 'groomingappointments', document: { _id: { $oid: String(oid()) }, customerId: { $oid: String(fixtureCustomerId) }, status: 'CHECKED_IN', slot: { startAt: { $date: new Date(BASE_TIME + 3600000).toISOString() } } } }]
  };
  await expect(migration.plan({
    manifest: futureGroomingBad,
    expectedDigest: computeManifestDigest(futureGroomingBad),
    authorize: unifiedAuthorization({
      sessions, request: { headers: { cookie: `pwc_session=${adminSession.token}` } },
      database: 'paw_world_care', revision: REVISION, mode: 'plan',
      batchId: futureGroomingBad.batchId, operationId: futureGroomingBad.operationId, manifestDigest: computeManifestDigest(futureGroomingBad), clock: () => BASE_TIME
    })
  })).rejects.toThrow('FUTURE_IN_PROGRESS_FORBIDDEN');
});

test('EXT-01 rollback concurrency guards protect reverse-batch dependencies, mutated docs, downstream refs, unversioned updates, counters, and atomicity', async () => {
  const adminId = oid();
  const realUserId = oid();
  const fixtureCustomerId = oid();
  const fixtureSitterId = oid();
  const unversionedProductId = oid();

  await col('users').insertMany([
    { _id: adminId, displayName: 'Quản Trị Kiểm Thử', roles: ['ADMIN'], state: 'ACTIVE', synthetic: false, authEpoch: 1, version: 0 },
    { _id: realUserId, displayName: 'Khách Thật', roles: ['CUSTOMER'], state: 'ACTIVE', synthetic: false, authEpoch: 0, version: 0 },
    { _id: fixtureCustomerId, displayName: 'Phạm Thị Lan (Demo)', roles: ['CUSTOMER'], state: 'ACTIVE', synthetic: false, fixtureKey: 'unified-fixture-2026:cust-ext1', authEpoch: 0, version: 0 },
    { _id: fixtureSitterId, displayName: 'Trần Văn Nam', roles: ['PET_SITTER'], state: 'ACTIVE', synthetic: false, fixtureKey: 'unified-fixture-2026:sitter-ext1', authEpoch: 0, version: 0 }
  ]);
  await col('products').insertOne({
    _id: unversionedProductId,
    code: 'SP-0009',
    name: 'Sữa tắm mẫu',
    stockOnHand: 10,
    quantityHeld: 1,
    updatedAt: new Date(BASE_TIME - 3600000)
  });

  const sessions = createSessionService({ connection, tokenSecret: 's'.repeat(32), csrfSecret: 'c'.repeat(32), clock: () => BASE_TIME });
  const adminDoc = await col('users').findOne({ _id: adminId });
  const adminSession = await connection.transaction((s) => sessions.issueInTransaction(adminDoc, s));
  const migration = createUnifiedProductionMigration({ connection, clock: () => BASE_TIME });
  const protectedSnapshot = {
    realUserIds: [String(realUserId)],
    publicDemoSitterIds: [],
    historicalRefundIds: [],
    missingIdentityPetIds: [],
    missingIdentityBookingIds: []
  };

  const makeAuth = (manifest, mode, approvalId) => {
    const digest = computeManifestDigest(manifest);
    const approval = mode === 'plan' ? undefined : {
      operationId: manifest.operationId,
      mode,
      database: 'paw_world_care',
      batchId: manifest.batchId,
      manifestDigest: digest,
      sourceRevision: REVISION,
      operatorId: String(adminId),
      approvalId,
      issuedAt: BASE_TIME - 1000,
      expiresAt: BASE_TIME + 15 * 60 * 1000,
      backupSha256: 'b'.repeat(64)
    };
    const signature = approval ? sign(null, canonicalUnifiedApprovalBytes(approval), privateKey).toString('base64url') : undefined;
    return unifiedAuthorization({
      sessions,
      request: { headers: { cookie: `pwc_session=${adminSession.token}` } },
      approval,
      signature,
      ownerPublicKey: OWNER_PUBLIC_PEM,
      database: 'paw_world_care',
      revision: REVISION,
      mode,
      batchId: manifest.batchId,
      operationId: manifest.operationId,
      manifestDigest: digest,
      clock: () => BASE_TIME
    });
  };

  const crossVisitId = oid();
  const bookingId = oid();
  const careBindingId = createHash('sha256').update('cross-batch-care').digest('hex');

  // 1) Cross-batch reverse rollback: batch-5 inserts caremediabindings referencing batch-6 visitId
  const batch5Cross = {
    schemaVersion: 1,
    runId: 'unified-prod-ext01-batch5-cross-v1',
    batchId: 'batch-5',
    operationId: 'PWC-UNIFIED-BATCH-5',
    targetDatabase: 'paw_world_care',
    referenceTimeIso: new Date(BASE_TIME).toISOString(),
    sp0058Verified: true,
    protectedSnapshot,
    operations: [
      {
        op: 'INSERT_IF_ABSENT',
        collection: 'caremediabindings',
        onExisting: 'FAIL',
        document: {
          _id: careBindingId,
          visitId: String(crossVisitId),
          ownerId: String(fixtureSitterId),
          kind: 'WF:handover:test:0',
          contentDigest: 'c'.repeat(64),
          createdAt: { $date: new Date(BASE_TIME - 3600000).toISOString() }
        }
      }
    ]
  };
  const batch6Cross = {
    schemaVersion: 1,
    runId: 'unified-prod-ext01-batch6-cross-v1',
    batchId: 'batch-6',
    operationId: 'PWC-UNIFIED-BATCH-6',
    targetDatabase: 'paw_world_care',
    referenceTimeIso: new Date(BASE_TIME).toISOString(),
    sp0058Verified: true,
    protectedSnapshot,
    operations: [
      {
        op: 'INSERT_IF_ABSENT',
        collection: 'bookings',
        onExisting: 'FAIL',
        document: {
          _id: { $oid: String(bookingId) },
          customerId: { $oid: String(fixtureCustomerId) },
          sitterId: { $oid: String(fixtureSitterId) },
          state: 'COMPLETED',
          completedAt: { $date: new Date(BASE_TIME - 1800000).toISOString() },
          version: 0
        }
      },
      {
        op: 'INSERT_IF_ABSENT',
        collection: 'visits',
        onExisting: 'FAIL',
        document: {
          _id: { $oid: String(crossVisitId) },
          bookingId: { $oid: String(bookingId) },
          customerId: { $oid: String(fixtureCustomerId) },
          sitterId: { $oid: String(fixtureSitterId) },
          state: 'COMPLETED',
          startAt: { $date: new Date(BASE_TIME - 7200000).toISOString() },
          endAt: { $date: new Date(BASE_TIME - 3600000).toISOString() },
          version: 0
        }
      }
    ]
  };

  await migration.apply({ manifest: batch5Cross, expectedDigest: computeManifestDigest(batch5Cross), authorize: makeAuth(batch5Cross, 'apply', '10'.repeat(16)) });
  await migration.apply({ manifest: batch6Cross, expectedDigest: computeManifestDigest(batch6Cross), authorize: makeAuth(batch6Cross, 'apply', '11'.repeat(16)) });

  // Attempting to roll back batch-5 before batch-6 must fail with ROLLBACK_DEPENDENCY_ACTIVE
  await expect(
    migration.rollback({ manifest: batch5Cross, expectedDigest: computeManifestDigest(batch5Cross), authorize: makeAuth(batch5Cross, 'rollback', '12'.repeat(16)) })
  ).rejects.toThrow('ROLLBACK_DEPENDENCY_ACTIVE');

  // If the lower batch's caremediabindings doc was mutated concurrently, rolling back batch-6 must reject with ROLLBACK_REFERENCE_CONFLICT
  await col('caremediabindings').updateOne({ _id: careBindingId }, { $set: { kind: 'MUTATED_AFTER_APPLY' } });
  await expect(
    migration.rollback({ manifest: batch6Cross, expectedDigest: computeManifestDigest(batch6Cross), authorize: makeAuth(batch6Cross, 'rollback', '13'.repeat(16)) })
  ).rejects.toThrow('ROLLBACK_REFERENCE_CONFLICT');
  await col('caremediabindings').updateOne({ _id: careBindingId }, { $set: { kind: 'WF:handover:test:0' } });

  // Clean reverse rollback: batch-6 first (untouched batch-5 cross-ref allowed), then batch-5, plus idempotent replay
  await expect(
    migration.rollback({ manifest: batch6Cross, expectedDigest: computeManifestDigest(batch6Cross), authorize: makeAuth(batch6Cross, 'rollback', '14'.repeat(16)) })
  ).resolves.toMatchObject({ state: 'ROLLED_BACK', changed: 2 });
  await expect(
    migration.rollback({ manifest: batch6Cross, expectedDigest: computeManifestDigest(batch6Cross), authorize: makeAuth(batch6Cross, 'rollback', '14'.repeat(16)) })
  ).resolves.toMatchObject({ state: 'ROLLED_BACK', changed: 0, replayed: true });
  await expect(
    migration.rollback({ manifest: batch5Cross, expectedDigest: computeManifestDigest(batch5Cross), authorize: makeAuth(batch5Cross, 'rollback', '15'.repeat(16)) })
  ).resolves.toMatchObject({ state: 'ROLLED_BACK', changed: 1 });
  expect(await col('bookings').findOne({ _id: bookingId })).toBeNull();
  expect(await col('visits').findOne({ _id: crossVisitId })).toBeNull();
  expect(await col('caremediabindings').findOne({ _id: careBindingId })).toBeNull();

  // 2) Mutated inserted doc -> ROLLBACK_CONFLICT
  const mutatedVisitId = oid();
  const mutatedInsertBatch = {
    ...batch6Cross,
    runId: 'unified-prod-ext01-mutated-insert-v1',
    operations: [
      {
        op: 'INSERT_IF_ABSENT',
        collection: 'visits',
        onExisting: 'FAIL',
        document: {
          _id: { $oid: String(mutatedVisitId) },
          customerId: { $oid: String(fixtureCustomerId) },
          sitterId: { $oid: String(fixtureSitterId) },
          state: 'ASSIGNED',
          startAt: { $date: new Date(BASE_TIME - 3600000).toISOString() },
          endAt: { $date: new Date(BASE_TIME - 1800000).toISOString() },
          version: 0
        }
      }
    ]
  };
  await migration.apply({ manifest: mutatedInsertBatch, expectedDigest: computeManifestDigest(mutatedInsertBatch), authorize: makeAuth(mutatedInsertBatch, 'apply', '16'.repeat(16)) });
  await col('visits').updateOne({ _id: mutatedVisitId }, { $set: { state: 'IN_PROGRESS' } });
  await expect(
    migration.rollback({ manifest: mutatedInsertBatch, expectedDigest: computeManifestDigest(mutatedInsertBatch), authorize: makeAuth(mutatedInsertBatch, 'rollback', '17'.repeat(16)) })
  ).rejects.toThrow('ROLLBACK_CONFLICT');
  await col('visits').updateOne({ _id: mutatedVisitId }, { $set: { state: 'ASSIGNED' } });
  await expect(
    migration.rollback({ manifest: mutatedInsertBatch, expectedDigest: computeManifestDigest(mutatedInsertBatch), authorize: makeAuth(mutatedInsertBatch, 'rollback', '18'.repeat(16)) })
  ).resolves.toMatchObject({ state: 'ROLLED_BACK', changed: 1 });

  // 3) New untracked post-migration downstream ref -> ROLLBACK_REFERENCE_CONFLICT
  const referencedBookingId = oid();
  const refBatch = {
    ...batch6Cross,
    runId: 'unified-prod-ext01-downstream-ref-v1',
    operations: [
      {
        op: 'INSERT_IF_ABSENT',
        collection: 'bookings',
        onExisting: 'FAIL',
        document: {
          _id: { $oid: String(referencedBookingId) },
          customerId: { $oid: String(fixtureCustomerId) },
          state: 'DISPATCH_PENDING',
          version: 0
        }
      }
    ]
  };
  await migration.apply({ manifest: refBatch, expectedDigest: computeManifestDigest(refBatch), authorize: makeAuth(refBatch, 'apply', '19'.repeat(16)) });
  const postMigrationVisitId = oid();
  await col('visits').insertOne({ _id: postMigrationVisitId, bookingId: referencedBookingId, customerId: fixtureCustomerId, state: 'ASSIGNED' });
  await expect(
    migration.rollback({ manifest: refBatch, expectedDigest: computeManifestDigest(refBatch), authorize: makeAuth(refBatch, 'rollback', '20'.repeat(16)) })
  ).rejects.toThrow('ROLLBACK_REFERENCE_CONFLICT');
  await col('visits').deleteOne({ _id: postMigrationVisitId });
  await expect(
    migration.rollback({ manifest: refBatch, expectedDigest: computeManifestDigest(refBatch), authorize: makeAuth(refBatch, 'rollback', '21'.repeat(16)) })
  ).resolves.toMatchObject({ state: 'ROLLED_BACK', changed: 1 });

  // 4 & 5 & 7) Unversioned & versioned UPDATE_FIXTURE concurrent mutation + UPSERT_COUNTER_FLOOR increment + atomic partial rollback abort
  const atomicInsertId = oid();
  const atomicVisitDoc = {
    op: 'INSERT_IF_ABSENT',
    collection: 'visits',
    onExisting: 'FAIL',
    document: {
      _id: { $oid: String(atomicInsertId) },
      customerId: { $oid: String(fixtureCustomerId) },
      state: 'ASSIGNED',
      startAt: { $date: new Date(BASE_TIME - 3600000).toISOString() },
      endAt: { $date: new Date(BASE_TIME - 1800000).toISOString() },
      version: 0
    }
  };
  const rawProdBefore = await col('products').findOne({ _id: unversionedProductId }, { raw: true });
  const prodSha = createHash('sha256').update(rawProdBefore).digest('hex');
  const rawFixUserBefore = await col('users').findOne({ _id: fixtureCustomerId }, { raw: true });
  const fixUserSha = createHash('sha256').update(rawFixUserBefore).digest('hex');

  const combinedGuardBatch = {
    schemaVersion: 1,
    runId: 'unified-prod-ext01-combined-guard-v1',
    batchId: 'batch-7',
    operationId: 'PWC-UNIFIED-BATCH-7',
    targetDatabase: 'paw_world_care',
    referenceTimeIso: new Date(BASE_TIME).toISOString(),
    sp0058Verified: true,
    protectedSnapshot,
    operations: [
      {
        op: 'UPDATE_FIXTURE',
        collection: 'products',
        id: { $oid: String(unversionedProductId) },
        expectedBeforeSha256: prodSha,
        bumpVersion: false,
        set: { stockOnHand: 15, quantityHeld: 2 }
      },
      {
        op: 'UPSERT_COUNTER_FLOOR',
        collection: 'productcounters',
        id: 'product-seq',
        field: 'seq',
        minValue: 75,
        insertDefaults: { updatedAt: { $date: new Date(BASE_TIME).toISOString() } }
      },
      atomicVisitDoc
    ]
  };
  await migration.apply({ manifest: combinedGuardBatch, expectedDigest: computeManifestDigest(combinedGuardBatch), authorize: makeAuth(combinedGuardBatch, 'apply', '22'.repeat(16)) });

  // Mutate unversioned product concurrently -> reverse rollback visits atomicVisitDoc FIRST in loop (WAIT: in reverse order atomicVisitDoc runs before counter & product; put atomicVisitDoc LAST in manifest so in reverse order it's deleted FIRST unless aborted, OR check atomic abort via counter/product!)
  // Actually reverse order executes: atomicVisitDoc (delete) -> productcounters (delete) -> products (revert).
  // So if productcounters OR products fails AFTER atomicVisitDoc was deleted inside the transaction, the transaction aborts and atomicVisitDoc MUST STILL EXIST!
  await col('productcounters').updateOne({ _id: 'product-seq' }, { $set: { seq: 76 } });
  await expect(
    migration.rollback({ manifest: combinedGuardBatch, expectedDigest: computeManifestDigest(combinedGuardBatch), authorize: makeAuth(combinedGuardBatch, 'rollback', '23'.repeat(16)) })
  ).rejects.toThrow('ROLLBACK_CONFLICT');
  // Atomic abort verification: atomicVisitDoc was NOT deleted because the rollback transaction aborted!
  expect(await col('visits').findOne({ _id: atomicInsertId })).not.toBeNull();
  await col('productcounters').updateOne({ _id: 'product-seq' }, { $set: { seq: 75 } });

  // Mutate unversioned product (bumpVersion: false) -> still rejects ROLLBACK_CONFLICT and aborts atomicVisitDoc deletion
  await col('products').updateOne({ _id: unversionedProductId }, { $set: { stockOnHand: 14 } });
  await expect(
    migration.rollback({ manifest: combinedGuardBatch, expectedDigest: computeManifestDigest(combinedGuardBatch), authorize: makeAuth(combinedGuardBatch, 'rollback', '24'.repeat(16)) })
  ).rejects.toThrow('ROLLBACK_CONFLICT');
  expect(await col('visits').findOne({ _id: atomicInsertId })).not.toBeNull();
  await col('products').updateOne({ _id: unversionedProductId }, { $set: { stockOnHand: 15 } });

  // Clean rollback of combinedGuardBatch succeeds once restored
  await expect(
    migration.rollback({ manifest: combinedGuardBatch, expectedDigest: computeManifestDigest(combinedGuardBatch), authorize: makeAuth(combinedGuardBatch, 'rollback', '25'.repeat(16)) })
  ).resolves.toMatchObject({ state: 'ROLLED_BACK', changed: 3 });

  // Versioned UPDATE_FIXTURE (bumpVersion: true on users) concurrent mutation -> ROLLBACK_CONFLICT
  const userBatch = {
    schemaVersion: 1,
    runId: 'unified-prod-ext01-versioned-user-v1',
    batchId: 'batch-3',
    operationId: 'PWC-UNIFIED-BATCH-3',
    targetDatabase: 'paw_world_care',
    referenceTimeIso: new Date(BASE_TIME).toISOString(),
    sp0058Verified: true,
    protectedSnapshot,
    operations: [
      {
        op: 'UPDATE_FIXTURE',
        collection: 'users',
        id: { $oid: String(fixtureCustomerId) },
        expectedVersion: 0,
        expectedBeforeSha256: fixUserSha,
        set: { displayName: 'Phạm Thị Lan' }
      }
    ]
  };
  await migration.apply({ manifest: userBatch, expectedDigest: computeManifestDigest(userBatch), authorize: makeAuth(userBatch, 'apply', '26'.repeat(16)) });
  await col('users').updateOne({ _id: fixtureCustomerId }, { $set: { displayName: 'Tên Mới Sau Apply' }, $inc: { version: 1 } });
  await expect(
    migration.rollback({ manifest: userBatch, expectedDigest: computeManifestDigest(userBatch), authorize: makeAuth(userBatch, 'rollback', '27'.repeat(16)) })
  ).rejects.toThrow('ROLLBACK_CONFLICT');
});

test('EXT-02 rejects future referenceTimeIso and future record timestamps across completed, handed-back, delivered, payments, reviews, and product ratings', async () => {
  const adminId = oid();
  const fixtureCustomerId = oid();
  await col('users').insertMany([
    { _id: adminId, displayName: 'Quản Trị Thời Gian', roles: ['ADMIN'], state: 'ACTIVE', synthetic: false, authEpoch: 1, version: 0 },
    { _id: fixtureCustomerId, displayName: 'Nguyễn Văn An', roles: ['CUSTOMER'], state: 'ACTIVE', synthetic: false, fixtureKey: 'unified-fixture-2026:cust-ext2', authEpoch: 0, version: 0 }
  ]);
  const sessions = createSessionService({ connection, tokenSecret: 's'.repeat(32), csrfSecret: 'c'.repeat(32), clock: () => BASE_TIME });
  const adminDoc = await col('users').findOne({ _id: adminId });
  const adminSession = await connection.transaction((s) => sessions.issueInTransaction(adminDoc, s));
  const migration = createUnifiedProductionMigration({ connection, clock: () => BASE_TIME });
  const protectedSnapshot = { realUserIds: [], publicDemoSitterIds: [], historicalRefundIds: [], missingIdentityPetIds: [], missingIdentityBookingIds: [] };
  const futureDate = { $date: new Date(BASE_TIME + 3600000).toISOString() };

  const planRejects = async (manifest, expectedError) => {
    const digest = computeManifestDigest(manifest);
    await expect(migration.plan({
      manifest,
      expectedDigest: digest,
      authorize: unifiedAuthorization({
        sessions, request: { headers: { cookie: `pwc_session=${adminSession.token}` } },
        database: 'paw_world_care', revision: REVISION, mode: 'plan',
        batchId: manifest.batchId, operationId: manifest.operationId, manifestDigest: digest, clock: () => BASE_TIME
      })
    })).rejects.toThrow(expectedError);
  };

  await planRejects({
    schemaVersion: 1,
    runId: 'unified-prod-ext02-future-reftime-v1',
    batchId: 'batch-6',
    operationId: 'PWC-UNIFIED-BATCH-6',
    targetDatabase: 'paw_world_care',
    referenceTimeIso: new Date(BASE_TIME + 10 * 60 * 1000).toISOString(),
    sp0058Verified: true,
    protectedSnapshot,
    operations: [{ op: 'INSERT_IF_ABSENT', collection: 'bookings', onExisting: 'FAIL', document: { _id: { $oid: String(oid()) }, customerId: { $oid: String(fixtureCustomerId) }, state: 'DISPATCH_PENDING' } }]
  }, 'FUTURE_REFERENCE_TIME_FORBIDDEN');

  const futureCases = [
    ['batch-6', 'PWC-UNIFIED-BATCH-6', 'bookings', { _id: { $oid: String(oid()) }, customerId: { $oid: String(fixtureCustomerId) }, state: 'COMPLETED', completedAt: futureDate }],
    ['batch-6', 'PWC-UNIFIED-BATCH-6', 'groomingappointments', { _id: { $oid: String(oid()) }, customerId: { $oid: String(fixtureCustomerId) }, status: 'HANDED_BACK_PAID', handedBackAt: futureDate }],
    ['batch-7', 'PWC-UNIFIED-BATCH-7', 'productorders', { _id: { $oid: String(oid()) }, customerId: { $oid: String(fixtureCustomerId) }, status: 'DELIVERED', deliveredAt: futureDate }],
    ['batch-6', 'PWC-UNIFIED-BATCH-6', 'payments', { _id: { $oid: String(oid()) }, bookingId: { $oid: String(oid()) }, provider: 'PAYOS', providerTransactionReference: 'COURSEWORK_SIMULATION_ONLY:bk-1', state: 'VERIFIED', paidAt: futureDate }],
    ['batch-8', 'PWC-UNIFIED-BATCH-8', 'reviews', { _id: { $oid: String(oid()) }, customerId: { $oid: String(fixtureCustomerId) }, createdAt: futureDate }],
    ['batch-8', 'PWC-UNIFIED-BATCH-8', 'productratings', { _id: { $oid: String(oid()) }, customerId: { $oid: String(fixtureCustomerId) }, submittedAt: futureDate }]
  ];

  for (const [idx, [batchId, operationId, collection, document]] of futureCases.entries()) {
    await planRejects({
      schemaVersion: 1,
      runId: `unified-prod-ext02-future-rec-${idx}`,
      batchId,
      operationId,
      targetDatabase: 'paw_world_care',
      referenceTimeIso: new Date(BASE_TIME).toISOString(),
      sp0058Verified: true,
      protectedSnapshot,
      operations: [{ op: 'INSERT_IF_ABSENT', collection, onExisting: 'FAIL', document }]
    }, 'FUTURE_RECORD_TIMESTAMP_FORBIDDEN');
  }
});

test('EXT-05 simulated payment settles fixture bookings & product orders idempotently and rejects real customers', async () => {
  const realCustomerId = oid();
  const fixtureCustomerId = oid();
  await col('users').insertMany([
    { _id: realCustomerId, displayName: 'Khách Thật EXT05', roles: ['CUSTOMER'], state: 'ACTIVE', synthetic: false, authEpoch: 0, version: 0 },
    { _id: fixtureCustomerId, displayName: 'Lê Thị Hương', roles: ['CUSTOMER'], state: 'ACTIVE', synthetic: false, fixtureKey: 'unified-fixture-2026:cust-ext5', authEpoch: 0, version: 0 }
  ]);

  const payosSpy = {
    createPaymentLink: jest.fn(),
    getPaymentLink: jest.fn(),
    cancelPaymentLink: jest.fn()
  };

  // Booking simulated payment
  const fixBookingId = oid();
  const expiredBookingId = oid();
  const realBookingId = oid();
  const quoteId = oid();
  await col('bookings').insertMany([
    {
      _id: fixBookingId, customerId: fixtureCustomerId, quoteId, state: 'AWAITING_PAYMENT', paymentState: 'UNPAID',
      paymentMode: 'PREPAY', paymentDeadlineAt: new Date(BASE_TIME + 3600000),
      paymentSnapshot: { amountVnd: 240000, currency: 'VND' }, visitIds: [], version: 0, financeGuardVersion: 0
    },
    {
      _id: expiredBookingId, customerId: fixtureCustomerId, quoteId, state: 'AWAITING_PAYMENT', paymentState: 'UNPAID',
      paymentMode: 'PREPAY', paymentDeadlineAt: new Date(BASE_TIME - 1000),
      paymentSnapshot: { amountVnd: 240000, currency: 'VND' }, visitIds: [], version: 0, financeGuardVersion: 0
    },
    {
      _id: realBookingId, customerId: realCustomerId, quoteId, state: 'AWAITING_PAYMENT', paymentState: 'UNPAID',
      paymentMode: 'PREPAY', paymentDeadlineAt: new Date(BASE_TIME + 3600000),
      paymentSnapshot: { amountVnd: 240000, currency: 'VND' }, visitIds: [], version: 0, financeGuardVersion: 0
    }
  ]);

  const bookingCheckout = createBookingCheckoutService({
    connection, clock: () => BASE_TIME, provider: payosSpy, webOrigin: 'https://pawworldvn.shop',
    facilityAddress: 'Hà Nội', facilityCoordinates: [105.85, 21.02]
  });

  const fixActor = { userId: String(fixtureCustomerId), roles: ['CUSTOMER'], state: 'ACTIVE' };
  const realActor = { userId: String(realCustomerId), roles: ['CUSTOMER'], state: 'ACTIVE' };

  await expect(bookingCheckout.simulatedPayment(realActor, String(realBookingId), 'sim-real-key-1'))
    .rejects.toMatchObject({ code: 'SIMULATED_PAYMENT_FIXTURE_ONLY', status: 403 });
  await expect(bookingCheckout.simulatedPayment(fixActor, String(expiredBookingId), 'sim-exp-key-1'))
    .rejects.toMatchObject({ code: 'BOOKING_PAYMENT_EXPIRED', status: 409 });

  const simBookRes = await bookingCheckout.simulatedPayment(fixActor, String(fixBookingId), 'sim-fix-key-1');
  expect(simBookRes).toMatchObject({ id: String(fixBookingId), paymentState: 'PAID', state: 'DISPATCH_PENDING' });
  const simBookReplay = await bookingCheckout.simulatedPayment(fixActor, String(fixBookingId), 'sim-fix-key-1');
  expect(simBookReplay).toMatchObject({ id: String(fixBookingId), paymentState: 'PAID', state: 'DISPATCH_PENDING' });

  const simPayments = await col('payments').find({ bookingId: fixBookingId }).toArray();
  expect(simPayments).toHaveLength(1);
  expect(simPayments[0]).toMatchObject({
    state: 'VERIFIED',
    simulated: true,
    providerTransactionReference: `COURSEWORK_SIMULATION_ONLY:booking:${String(fixBookingId)}`
  });
  expect(await col('notifications').countDocuments({ recipientId: String(fixtureCustomerId) })).toBe(1);
  expect(payosSpy.createPaymentLink).not.toHaveBeenCalled();

  // Product order simulated payment
  const fixOrderId = oid();
  const expiredOrderId = oid();
  const realOrderId = oid();
  await col('productorders').insertMany([
    {
      _id: fixOrderId, code: 'DH-EXT5-1', customerId: fixtureCustomerId, status: 'PLACED', paid: false,
      paymentMethod: 'PREPAID', total: 350000, paymentDeadlineAt: new Date(BASE_TIME + 3600000), version: 0
    },
    {
      _id: expiredOrderId, code: 'DH-EXT5-EXP', customerId: fixtureCustomerId, status: 'PLACED', paid: false,
      paymentMethod: 'PREPAID', total: 350000, paymentDeadlineAt: new Date(BASE_TIME - 1000), version: 0
    },
    {
      _id: realOrderId, code: 'DH-EXT5-REAL', customerId: realCustomerId, status: 'PLACED', paid: false,
      paymentMethod: 'PREPAID', total: 350000, paymentDeadlineAt: new Date(BASE_TIME + 3600000), version: 0
    }
  ]);

  const productPayments = createProductOrderPaymentService({
    connection, provider: payosSpy, webOrigin: 'https://pawworldvn.shop', clock: () => BASE_TIME
  });

  await expect(productPayments.confirmSimulatedPayment(realActor, String(realOrderId)))
    .rejects.toMatchObject({ code: 'SIMULATED_PAYMENT_FIXTURE_ONLY', status: 403 });
  await expect(productPayments.confirmSimulatedPayment(fixActor, String(expiredOrderId)))
    .rejects.toMatchObject({ code: 'ORDER_PAYMENT_EXPIRED', status: 409 });

  await expect(productPayments.confirmSimulatedPayment(fixActor, String(fixOrderId)))
    .resolves.toMatchObject({ orderId: String(fixOrderId), code: 'DH-EXT5-1', paid: true, simulated: true, replayed: false });
  await expect(productPayments.confirmSimulatedPayment(fixActor, String(fixOrderId)))
    .resolves.toMatchObject({ orderId: String(fixOrderId), code: 'DH-EXT5-1', paid: true, simulated: true, replayed: true });

  const paidOrderDoc = await col('productorders').findOne({ _id: fixOrderId });
  expect(paidOrderDoc.paid).toBe(true);
  expect(paidOrderDoc.payment.receipts).toHaveLength(1);
  expect(paidOrderDoc.payment.receipts[0]).toMatchObject({
    state: 'VERIFIED',
    transactionReference: `COURSEWORK_SIMULATION_ONLY:order:${String(fixOrderId)}`
  });
  expect(await col('notifications').countDocuments({ recipientId: String(fixtureCustomerId) })).toBe(2);
});
