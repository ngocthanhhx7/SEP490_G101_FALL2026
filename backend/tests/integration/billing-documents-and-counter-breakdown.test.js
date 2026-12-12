import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { createBillingDocumentsService } from '../../src/services/billing/billing-documents.service.js';
import { createSessionService } from '../../src/services/session.service.js';
import { provisionDeploymentStorage } from '../../src/services/deployment-storage.service.js';
import { BOOKING_OWNER_INDEX } from '../../src/services/booking-read-storage.service.js';
import { provisionInitialCatalog } from '../../src/services/initial-catalog-provisioning.service.js';
import { provisionServiceDetails } from '../../src/services/service-details-provisioning.service.js';
import { provisionDemoCatalog } from '../../src/services/demo-catalog-provisioning.service.js';
import { provisionCustomerTierStorage } from '../../src/services/customer-tier-storage.service.js';
import { provisionGroomingStorage } from '../../src/services/grooming/grooming-storage.service.js';
import { provisionFinanceSources } from '../../src/services/settlements/source-provisioning.js';
import { AREA_POLICY_ID } from '../../src/services/service-area-catalog.service.js';
import { createPricingRepository } from '../../src/services/pricing/pricing.repository.js';
import { createGroomingSurchargeService } from '../../src/services/grooming/grooming-surcharge.service.js';
import { groomingModels } from '../../src/models/grooming-appointment.model.js';
import { payrollModels } from '../../src/models/payroll.model.js';
import { employeeSchedulingModels } from '../../src/models/employee-scheduling.model.js';
import { productSalesModels } from '../../src/models/product.model.js';
import { publicPolicyVersionModel } from '../../src/models/public-policy-version.model.js';
import { serviceModel } from '../../src/models/service.model.js';
import { identityModels } from '../../src/models/identity.model.js';
import { groomingLocalDate } from '../../src/utils/grooming-slot-time.js';

const HOST = 'localhost:3000';
const ORIGIN = 'http://localhost:3000';
const ADDRESS = '25 Láng Hạ, Đống Đa, Hà Nội';
const DAY = 86400000;
const TODAY = groomingLocalDate(Date.now() + DAY);
const at = (date, time) => new Date(`${date}T${time}:00+07:00`);
const BASE_NOW = at(TODAY, '08:00').getTime();

const oid = () => new mongoose.Types.ObjectId();

const TEST_CONFIG = {
  env: 'test',
  app: { name: 'paw-world-care-billing-test', version: '0.1.0' },
  rateLimitWindowMs: 60000,
  rateLimitMax: 2000,
  auth: {
    enabled: true,
    tokenSecret: 't'.repeat(32),
    csrfSecret: 'c'.repeat(32),
    otpSecret: 'o'.repeat(32),
    contactLookupSecret: 'l'.repeat(32),
    contactEncryptionKey: 'e'.repeat(32)
  }
};

const ENV_FLAGS = Object.freeze({
  AUTH_ENABLED: 'true',
  BOOKING_CHECKOUT_ENABLED: 'true',
  BOOKING_FACILITY_ADDRESS: ADDRESS,
  COUNTER_BOOKING_ENABLED: 'true',
  EMPLOYEE_SCHEDULING_ENABLED: 'true',
  FINANCE_SOURCES_ENABLED: 'true',
  GROOMING_BOOKING_ENABLED: 'true',
  PRODUCT_SALES_ENABLED: 'true',
  BOOKING_WEB_ORIGIN: ORIGIN
});

const WINDOWS = [1, 2, 3, 4, 5, 6, 7].flatMap(weekday => [
  { weekday, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'SHOP' },
  { weekday, startLocalTime: '13:00', endLocalTime: '18:00', workLocation: 'SHOP' }
]);

describe('Billing Documents, Counter Financial Breakdown, FIN-08 & Facility Unified Views', () => {
  let replica;
  let connection;
  let db;
  let app;
  let sessionService;
  let repository;
  let payroll;
  let scheduling;
  let services;
  let activeAreaCode = 'DISTRICT_DONG_DA';
  let currentNow = BASE_NOW;

  let adminUser;
  let staffUser;
  let saleUser;
  let sitterUser;
  let customerUser;
  let otherCustomerUser;
  let petDog;
  let seq = 0;
  const nextIdem = () => `synthetic-billing-idem-${++seq}`;

  async function issue(userDoc) {
    return connection.transaction(mongoSession => sessionService.issueInTransaction(userDoc, mongoSession));
  }

  function as(session, { csrf = true, idempotencyKey = null } = {}) {
    return {
      Host: HOST,
      Origin: ORIGIN,
      Cookie: `${sessionService.cookieName}=${session.token}`,
      ...(csrf ? { 'X-CSRF-Token': session.csrfToken } : {}),
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {})
    };
  }

  async function seedUser(displayName, roles) {
    const _id = oid();
    const doc = {
      _id,
      displayName,
      roles,
      state: 'ACTIVE',
      authEpoch: 0,
      version: 0,
      createdAt: new Date(currentNow),
      updatedAt: new Date(currentNow)
    };
    await db.collection('users').insertOne(doc);
    return doc;
  }

  async function seedActiveSitter(displayName, serviceCodes) {
    const sitterId = oid();
    await db.collection('users').insertOne({
      _id: sitterId,
      displayName,
      roles: ['PET_SITTER'],
      state: 'ACTIVE',
      authEpoch: 0,
      version: 0
    });
    await db.collection('sitterstatuses').insertOne({ userId: sitterId, status: 'ACTIVE' });
    await payroll.EmploymentContract.create({
      employeeId: sitterId,
      version: 1,
      employmentType: 'FULL_TIME',
      salaryBasis: 'GROSS',
      monthlyBaseVnd: 9000000,
      payCycle: 'MONTHLY',
      weeklyMinutes: 2400,
      signedAt: new Date(currentNow - 20 * DAY),
      effectiveAt: new Date(currentNow - 20 * DAY),
      contractReference: `SYN-CTR-${String(sitterId).slice(-6)}`,
      workplaceRegion: 1,
      workplaceReference: ADDRESS,
      verifiedBy: adminUser._id,
      recordedAt: new Date(currentNow - 20 * DAY)
    });
    await db.collection('aisitterprofiles').insertOne({
      userId: sitterId,
      serviceIds: serviceCodes.map(code => services[code]),
      areaCodes: [activeAreaCode],
      active: true,
      dayOffDates: [],
      species: ['DOG', 'CAT'],
      maxWeightKg: 80,
      maxPets: 2,
      allowedTraits: []
    });
    await scheduling.EmployeeAvailability.create({
      _id: String(sitterId),
      zone: 'Asia/Ho_Chi_Minh',
      workingWindows: WINDOWS,
      areas: [activeAreaCode],
      dayOffDates: [],
      state: 'ACTIVE',
      version: 1,
      effectiveFrom: '2025-01-01'
    });
    await scheduling.EmployeeAvailabilityRevision.create({
      sitterId: String(sitterId),
      effectiveFrom: '2025-01-01',
      version: 1,
      workingWindows: WINDOWS
    });
    return sitterId;
  }

  async function seedPhoto(ownerId) {
    const id = String(++seq).padStart(64, 'a');
    await db.collection('privateimages').insertOne({
      _id: id,
      ownerId,
      inputDigest: `syn-in-${id}`,
      storageRef: `private-images/${id}`,
      contentType: 'image/png',
      contentDigest: `syn-cnt-${id}`,
      byteLength: 8,
      state: 'READY',
      createdAt: new Date(currentNow)
    });
    return id;
  }

  beforeAll(async () => {
    replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
    connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_billing_finance_suite' }).asPromise();
    db = connection.db;

    await provisionInitialCatalog({ connection });
    await provisionServiceDetails(connection);
    await provisionDemoCatalog({ connection });
    repository = createPricingRepository(connection);
    payroll = payrollModels(connection);
    scheduling = employeeSchedulingModels(connection);
    productSalesModels(connection);
    groomingModels(connection);
    identityModels(connection);
    for (const model of Object.values(connection.models)) {
      await model.createCollection().catch(() => {});
      await model.createIndexes().catch(() => {});
    }
    await provisionFinanceSources(connection);
    await provisionCustomerTierStorage(connection);
    await provisionGroomingStorage(connection);
    await db.collection('bookings').createIndex(BOOKING_OWNER_INDEX.key, { name: BOOKING_OWNER_INDEX.name });
    await provisionDeploymentStorage({ connection, env: ENV_FLAGS });
    await db.collection('customer_tier_policies').updateOne(
      { _id: 'current' },
      { $set: { state: 'APPROVED', approvedAt: new Date(0), approvedBy: 'synthetic-reviewer', approvalReference: 'synthetic' } }
    );
    await repository.models.PetBreed.updateOne(
      { code: 'dog-mixed' },
      { $setOnInsert: { code: 'dog-mixed', name: 'Synthetic dog', species: 'DOG', active: true, source: 'synthetic fixture' } },
      { upsert: true }
    );
    await publicPolicyVersionModel(connection).updateOne(
      { slug: 'booking', versionId: 'booking-v1-billing-test' },
      {
        $setOnInsert: {
          slug: 'booking',
          versionId: 'booking-v1-billing-test',
          status: 'APPROVED',
          title: 'Chính sách trách nhiệm đặt lịch',
          purpose: 'Fixture chính sách trách nhiệm cho kiểm thử',
          effectiveAt: new Date(0),
          approvedAt: new Date(0),
          approvedBy: 'synthetic',
          sourceRef: 'synthetic-billing-test',
          contentHash: 'hash-booking-v1-billing-test',
          sections: []
        }
      },
      { upsert: true }
    );

    const clock = () => currentNow;
    sessionService = createSessionService({
      connection,
      clock,
      tokenSecret: TEST_CONFIG.auth.tokenSecret,
      csrfSecret: TEST_CONFIG.auth.csrfSecret
    });
    app = createApp({ config: TEST_CONFIG, connection, clock, env: ENV_FLAGS });

    const serviceDocs = await serviceModel(connection).find({}).select('code').lean();
    services = Object.fromEntries(serviceDocs.map(doc => [doc.code, doc._id]));
    const existingArea = await db.collection('serviceareas').findOne({ enabled: true, level: { $in: ['COMMUNE', 'DISTRICT'] } });
    if (existingArea) {
      activeAreaCode = existingArea._id;
    } else {
      await db.collection('serviceareas').updateOne(
        { _id: activeAreaCode },
        { $setOnInsert: { level: 'DISTRICT', label: 'Quận Đống Đa', enabled: true, version: 0 } },
        { upsert: true }
      );
    }
    await db.collection('serviceareas').updateOne(
      { _id: AREA_POLICY_ID },
      { $setOnInsert: { level: 'CONTROL', enabled: false, version: 0, sourceVersion: 'synthetic' } },
      { upsert: true }
    );
  }, 600000);

  afterAll(async () => {
    await connection?.close();
    await replica?.stop();
  }, 30000);

  beforeEach(async () => {
    currentNow = BASE_NOW;
    seq = 0;
    const DecisionSnapshotModel = connection.models.DecisionSnapshot;
    const clearCollections = [
      'users', 'contacts', 'pets', 'bookings', 'visits', 'payments', 'paymentintents',
      'countercheckouts', 'groomingappointments', 'productorders',
      'refunds', 'financesourceevents', 'financesourcecommands', 'sitterstatuses',
      'aisitterprofiles', 'employeeavailabilities', 'employeeavailabilityrevisions',
      'employmentcontracts', 'notifications', 'privateimages', 'customeraddresses'
    ];
    if (DecisionSnapshotModel) {
      await DecisionSnapshotModel.deleteMany({});
    }
    for (const name of clearCollections) {
      await db.collection(name).deleteMany({}).catch(() => {});
    }

    adminUser = await seedUser('Quản trị viên Thử nghiệm', ['ADMIN']);
    staffUser = await seedUser('Nhân viên Vận hành', ['STAFF']);
    saleUser = await seedUser('Nhân viên Quầy', ['SALE_STAFF']);
    customerUser = await seedUser('Nguyễn Khách Chính', ['CUSTOMER']);
    otherCustomerUser = await seedUser('Trần Khách Khác', ['CUSTOMER']);

    const sitterId = await seedActiveSitter('Nguyễn Sitter Spa', Object.keys(services));
    sitterUser = await db.collection('users').findOne({ _id: sitterId });

    petDog = await repository.models.Pet.create({
      ownerId: customerUser._id,
      name: 'Milo',
      species: 'DOG',
      breedCode: 'dog-mixed',
      weightKg: 8,
      traits: [],
      careNeedsConfirmed: true
    });
  });

  test('Counter booking: new customer intake without login, itemized preview breakdown, FIN-08 line-level QUOTE_CHANGED, multi-booking cash allocation & audit event', async () => {
    const saleSess = await issue(saleUser);
    const staffSess = await issue(staffUser);
    const adminSess = await issue(adminUser);

    // 1. Create counter customer without email or login
    const createCustRes = await request(app)
      .post('/api/v1/counter-bookings/customers')
      .set(as(saleSess, { idempotencyKey: nextIdem() }))
      .send({ phone: '0901234567', familyAndMiddleName: 'Lê Thị', givenName: 'Hương' });
    if (createCustRes.status !== 201) {
      throw new Error(`Unexpected /customers status ${createCustRes.status}: ${JSON.stringify(createCustRes.body)}`);
    }
    const counterCustomer = createCustRes.body.data.customer;
    expect(counterCustomer.displayName).toBe('Lê Thị Hương');

    const storedUser = await db.collection('users').findOne({ _id: new mongoose.Types.ObjectId(counterCustomer.id) });
    expect(storedUser.createdChannel).toBe('COUNTER');

    const storedContact = await db.collection('contacts').findOne({ userId: new mongoose.Types.ObjectId(counterCustomer.id) });
    expect(storedContact.channel).toBe('PHONE');
    expect(storedContact.state).toBe('UNVERIFIED');

    // Duplicate phone rejected with 409
    await request(app)
      .post('/api/v1/counter-bookings/customers')
      .set(as(saleSess, { idempotencyKey: nextIdem() }))
      .send({ phone: '0901234567', familyAndMiddleName: 'Trùng', givenName: 'Số' })
      .expect(409);

    // 2. Add a pet & address for that counter customer
    const counterPet = await repository.models.Pet.create({
      ownerId: new mongoose.Types.ObjectId(counterCustomer.id),
      name: 'Lucky',
      species: 'DOG',
      breedCode: 'dog-mixed',
      weightKg: 7,
      traits: [],
      careNeedsConfirmed: true
    });
    const addrId = oid();
    await db.collection('customeraddresses').insertOne({
      _id: addrId,
      ownerId: new mongoose.Types.ObjectId(counterCustomer.id),
      label: 'Nhà riêng',
      location: '12 Nguyễn Chí Thanh, Láng Thượng, Đống Đa, Hà Nội',
      point: { type: 'Point', coordinates: [105.809, 21.024] },
      areaCode: activeAreaCode,
      pointConfirmedAt: new Date(currentNow),
      privateAccessNotes: 'Synthetic fixture',
      state: 'ACTIVE',
      version: 0,
      createdAt: new Date(currentNow)
    });

    const lookupRes = await request(app)
      .post('/api/v1/counter-bookings/customer-lookups')
      .set(as(saleSess))
      .send({ phone: '0901234567' })
      .expect(200);
    expect(lookupRes.body.data.customer.pets).toHaveLength(1);

    const servicesRes = await request(app)
      .get('/api/v1/counter-bookings/services')
      .set(as(saleSess, { csrf: false }))
      .expect(200);
    const catalogServices = servicesRes.body.data.services;
    const bathService = catalogServices.find(s => String(s.id) === String(services['pet-bathing']));
    const facilityVisitService = catalogServices.find(s => s.executionWorkflow === 'VISIT_BASED' && s.locations.includes('FACILITY'));
    const homeVisitService = catalogServices.find(s => s.executionWorkflow === 'VISIT_BASED' && s.locations.includes('HOME'));
    expect(bathService.executionWorkflow).toBe('GROOMING');
    expect(facilityVisitService).toBeTruthy();
    expect(homeVisitService).toBeTruthy();

    // 3. Preview mixed counter basket: VISIT_BASED (FACILITY) + GROOMING (FIN-09 mixed basket allocation)
    const visit1Start = at(TODAY, '14:00').toISOString();
    const previewInput = {
      customerId: counterCustomer.id,
      date: TODAY,
      slot: '10:00',
      paymentMethod: 'COUNTER_CASH',
      pickup: { enabled: false },
      lines: [
        {
          serviceId: String(facilityVisitService.id),
          petIds: [counterPet.id],
          location: 'FACILITY',
          visitCount: 1,
          starts: [visit1Start]
        },
        {
          serviceId: String(bathService.id),
          petIds: [counterPet.id],
          location: 'FACILITY'
        }
      ],
      answers: [{ petId: counterPet.id, biteOrScratch: 'NO', skinCondition: 'NO' }]
    };

    const previewRes = await request(app)
      .post('/api/v1/counter-bookings/previews')
      .set(as(saleSess))
      .send(previewInput);
    if (previewRes.status !== 200) {
      throw new Error(`Unexpected /previews status ${previewRes.status}: ${JSON.stringify(previewRes.body)}`);
    }
    const quote = previewRes.body.data;
    expect(quote).toEqual(expect.objectContaining({
      baseVnd: expect.any(Number),
      surchargeVnd: expect.any(Number),
      grossVnd: expect.any(Number),
      comboDiscountVnd: expect.any(Number),
      subtotalVnd: expect.any(Number),
      tierDiscountVnd: expect.any(Number),
      pickupFeeVnd: expect.any(Number),
      orderFeeVnd: expect.any(Number),
      totalVnd: expect.any(Number),
      previewId: expect.any(String)
    }));
    expect(quote.grossVnd).toBe(quote.baseVnd + quote.surchargeVnd);
    expect(quote.subtotalVnd).toBe(quote.grossVnd - quote.comboDiscountVnd);
    expect(quote.lineBreakdown).toHaveLength(2);

    // 4. FIN-08: tamper stored lineTotalsDigest while totalVnd stays identical -> QUOTE_CHANGED 409
    const snapUpdate = await connection.models.DecisionSnapshot.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(quote.previewId) },
      { $set: { 'snapshot.totals.lineTotalsDigest': 'tampered-digest-for-fin08' } }
    );
    expect(snapUpdate.modifiedCount).toBe(1);
    const fin08Res = await request(app)
      .post('/api/v1/counter-bookings')
      .set(as(saleSess, { idempotencyKey: nextIdem() }))
      .send({
        previewId: quote.previewId,
        acceptResponsibilityPolicy: true,
        ...(quote.responsibilityPolicy ? {
          responsibilityPolicyVersionId: quote.responsibilityPolicy.versionId,
          responsibilityPolicyContentHash: quote.responsibilityPolicy.contentHash
        } : {})
      })
      .expect(409);
    expect(fin08Res.body.error.code).toBe('QUOTE_CHANGED');

    // Re-preview cleanly and complete cash checkout
    const freshPreview = await request(app)
      .post('/api/v1/counter-bookings/previews')
      .set(as(saleSess))
      .send(previewInput)
      .expect(200);
    const freshQuote = freshPreview.body.data;

    const checkoutRes = await request(app)
      .post('/api/v1/counter-bookings')
      .set(as(saleSess, { idempotencyKey: nextIdem() }))
      .send({
        previewId: freshQuote.previewId,
        acceptResponsibilityPolicy: true,
        ...(freshQuote.responsibilityPolicy ? {
          responsibilityPolicyVersionId: freshQuote.responsibilityPolicy.versionId,
          responsibilityPolicyContentHash: freshQuote.responsibilityPolicy.contentHash
        } : {})
      })
      .expect(201);
    const receipt = checkoutRes.body.data;
    expect(receipt.status).toBe('PAID');
    expect(receipt.paid).toBe(true);
    expect(receipt.bookingIds).toHaveLength(1);
    expect(receipt.appointmentId).toBeTruthy();
    expect(receipt.bookingCodes).toHaveLength(1);
    expect(receipt.appointmentCode).toBeTruthy();
    expect(receipt.allocations).toHaveLength(2);
    expect(receipt.allocations.reduce((s, a) => s + a.amountVnd, 0)).toBe(freshQuote.totalVnd);
    expect(receipt.breakdown.totalVnd).toBe(freshQuote.totalVnd);

    // 5. Verify CASH_PAYMENT_RECORDED written to financesourceevents
    const cashAuditEvent = await db.collection('financesourceevents').findOne({ type: 'CASH_PAYMENT_RECORDED' });
    expect(cashAuditEvent).toBeTruthy();

    // 6. Verify per-booking details allocates exact booking share (no mixed-basket double-counting)
    const firstBookingId = receipt.bookingIds[0];
    const staffDetail = await request(app)
      .get(`/api/v1/staff/bookings/${firstBookingId}`)
      .set(as(staffSess, { csrf: false }))
      .expect(200);
    const detailData = staffDetail.body.data;
    expect(detailData.createdChannel).toBe('COUNTER');
    expect(detailData.executionWorkflow).toBe('VISIT_BASED');
    expect(detailData.invoiceStatus).toBe('PENDING_PROVIDER_CONFIG');
    const bookingAlloc = receipt.allocations.find(a => a.kind === 'BOOKING');
    const groomAlloc = receipt.allocations.find(a => a.kind === 'GROOMING');
    expect(detailData.details.price.totalVnd).toBe(bookingAlloc.amountVnd);
    expect(detailData.details.price.totalVnd).toBeLessThan(freshQuote.totalVnd);

    const bookDocDetail = await request(app)
      .get(`/api/v1/billing-documents/BOOKING/${bookingAlloc.id}`)
      .set(as(adminSess, { csrf: false }))
      .expect(200);
    expect(bookDocDetail.body.data.summary.totalCollectedVnd).toBe(bookingAlloc.amountVnd);
    expect(bookDocDetail.body.data.payments[0].amountVnd).toBe(bookingAlloc.amountVnd);

    const groomDocDetail = await request(app)
      .get(`/api/v1/billing-documents/GROOMING/${groomAlloc.id}`)
      .set(as(adminSess, { csrf: false }))
      .expect(200);
    expect(groomDocDetail.body.data.summary.totalCollectedVnd).toBe(groomAlloc.amountVnd);
    expect(bookDocDetail.body.data.summary.totalCollectedVnd + groomDocDetail.body.data.summary.totalCollectedVnd).toBe(freshQuote.totalVnd);
  });

  test('Grooming surcharge pinned policy & evidence, customer view payable/payments/refunds, facility-schedule IXSCAN, staff unified list & billing-documents RBAC', async () => {
    const customerSess = await issue(customerUser);
    const otherCustSess = await issue(otherCustomerUser);
    const staffSess = await issue(staffUser);
    const saleSess = await issue(saleUser);
    const sitterSess = await issue(sitterUser);
    const adminSess = await issue(adminUser);

    // Pick a real DOG-compatible configurable surcharge rule on pet-bathing APPROVED PricingPolicy
    const bathServiceId = services['pet-bathing'];
    const bathPolicy = await repository.models.PricingPolicy.findOne({ serviceId: bathServiceId, status: 'APPROVED' }).lean();
    const surchargeRule = (bathPolicy?.rules ?? []).find(r =>
      ((r.bps ?? 0) > 0 || (r.flatVnd ?? 0) > 0)
      && (!r.when?.species || r.when.species === 'DOG')
      && !r.when?.maxWeightKg
      && !r.when?.minWeightKg
    );
    expect(surchargeRule).toBeTruthy();
    const surchargeRuleCode = surchargeRule.code;

    // Pinned version enforcement: requesting pinned policyVersion that doesn't exist fails loudly instead of falling back
    const surchargeSvc = createGroomingSurchargeService({ connection, clock: () => currentNow });
    await expect(surchargeSvc.calculateForPet(
      {
        petSnapshot: { species: 'DOG', weightKg: 8 },
        services: [{ serviceId: bathServiceId, priceVnd: 150000, policyVersion: 9999, priceVersion: 1 }]
      },
      [surchargeRuleCode]
    )).rejects.toMatchObject({ code: 'PRICING_POLICY_UNAVAILABLE', status: 409 });

    // Customer quotes & books online grooming at TODAY 09:00
    const quotePayload = {
      pets: [{
        petId: petDog.id,
        serviceIds: [String(bathServiceId)],
        answers: { biteOrScratch: 'NO', skinCondition: 'NO' }
      }]
    };
    const quoteRes = await request(app)
      .post('/api/v1/grooming/quotes')
      .set(as(customerSess))
      .send(quotePayload);
    if (quoteRes.status !== 200) {
      throw new Error(`Unexpected /quotes status ${quoteRes.status}: ${JSON.stringify(quoteRes.body)}`);
    }
    const expectedTotalVnd = quoteRes.body.data.totalVnd;

    const bookGroomRes = await request(app)
      .post('/api/v1/grooming/appointments')
      .set(as(customerSess, { idempotencyKey: nextIdem() }))
      .send({
        startAt: at(TODAY, '09:00').toISOString(),
        pets: quotePayload.pets,
        expectedTotalVnd
      });
    if (bookGroomRes.status !== 201) {
      throw new Error(`Unexpected /appointments status ${bookGroomRes.status}: ${JSON.stringify(bookGroomRes.body)}`);
    }
    const groomingId = bookGroomRes.body.data.id;
    const groomingDocBefore = await db.collection('groomingappointments').findOne({ _id: new mongoose.Types.ObjectId(groomingId) });
    const groomingPetId = String(groomingDocBefore.pets[0]._id);
    const checkInPhotoId = await seedPhoto(staffUser._id);

    // Check-in with surcharge + consent evidence
    const checkInRes = await request(app)
      .post(`/api/v1/grooming/staff/appointments/${groomingId}/check-in`)
      .set(as(staffSess, { idempotencyKey: nextIdem() }))
      .send({
        expectedVersion: groomingDocBefore.version,
        pets: [{
          petId: groomingPetId,
          photoIds: [checkInPhotoId],
          condition: 'Lông rối vùng bụng, bé hợp tác',
          sitterId: String(sitterUser._id),
          surchargeRuleCode,
          surchargeConsent: true,
          surchargeReason: 'Lông rối vùng bụng cần chải gỡ kỹ',
          surchargeConsentMethod: 'COUNTER_IN_PERSON'
        }]
      });
    if (checkInRes.status !== 200) {
      throw new Error(`Unexpected /check-in status ${checkInRes.status}: ${JSON.stringify(checkInRes.body)}`);
    }

    const afterCheckIn = await db.collection('groomingappointments').findOne({ _id: new mongoose.Types.ObjectId(groomingId) });
    const checkedPet = afterCheckIn.pets[0];
    const petServiceSum = (checkedPet.services ?? []).reduce((sum, svc) => sum + (svc.priceVnd ?? 0), 0);
    expect(checkedPet.surchargeConsent).toBe(true);
    expect(checkedPet.surchargeVnd).toBeGreaterThan(0);
    expect(checkedPet.surchargeReason).toBe('Lông rối vùng bụng cần chải gỡ kỹ');
    expect(checkedPet.surchargeConsentMethod).toBe('COUNTER_IN_PERSON');
    expect(checkedPet.surchargeBeforeVnd).toBe(petServiceSum);
    expect(checkedPet.surchargeAfterVnd).toBe(petServiceSum + checkedPet.surchargeVnd);
    expect(checkedPet.surchargePolicyVersion).toBeGreaterThanOrEqual(1);
    expect(checkedPet.surchargeConsentRecordedBy).toEqual(staffUser._id);

    // SURCHARGE_CONFIRMED audit event recorded
    const surchargeEvent = await db.collection('financesourceevents').findOne({ type: 'SURCHARGE_CONFIRMED' });
    expect(surchargeEvent).toBeTruthy();

    // Sitter starts & marks pet ready
    const startedRes = await request(app)
      .post(`/api/v1/grooming/sitter/appointments/${groomingId}/pets/${groomingPetId}/start`)
      .set(as(sitterSess, { idempotencyKey: nextIdem() }))
      .send({ expectedVersion: afterCheckIn.version })
      .expect(200);
    await request(app)
      .post(`/api/v1/grooming/sitter/appointments/${groomingId}/pets/${groomingPetId}/ready`)
      .set(as(sitterSess, { idempotencyKey: nextIdem() }))
      .send({ expectedVersion: startedRes.body.data.version })
      .expect(200);

    const custViewBeforePay = await request(app)
      .get(`/api/v1/grooming/appointments/${groomingId}`)
      .set(as(customerSess, { csrf: false }))
      .expect(200);
    const totalDue = custViewBeforePay.body.data.payable.remainingDueVnd;
    expect(totalDue).toBe(petServiceSum + checkedPet.surchargeVnd);
    expect(custViewBeforePay.body.data.payable.surchargeVnd).toBe(checkedPet.surchargeVnd);

    // Record cash payment + tip, mark pet handed back & complete hand-back
    const cashRes = await request(app)
      .post(`/api/v1/grooming/staff/appointments/${groomingId}/payments/cash`)
      .set(as(staffSess, { idempotencyKey: nextIdem() }))
      .send({
        cashGivenVnd: totalDue + 10000,
        tipVnd: 10000,
        expectedVersion: startedRes.body.data.version + 1
      })
      .expect(200);

    const handBackRes = await request(app)
      .post(`/api/v1/grooming/staff/appointments/${groomingId}/pets/${groomingPetId}/hand-back`)
      .set(as(staffSess, { idempotencyKey: nextIdem() }))
      .send({ handedBack: true, expectedVersion: cashRes.body.data.version })
      .expect(200);

    await request(app)
      .post(`/api/v1/grooming/staff/appointments/${groomingId}/hand-back-complete`)
      .set(as(staffSess, { idempotencyKey: nextIdem() }))
      .send({ expectedVersion: handBackRes.body.data.version })
      .expect(200);

    // Customer view returns full financial truth & invoice status; other customer gets 404
    const custViewAfterPay = await request(app)
      .get(`/api/v1/grooming/appointments/${groomingId}`)
      .set(as(customerSess, { csrf: false }))
      .expect(200);
    expect(custViewAfterPay.body.data.billingStatus).toBe('PAID');
    expect(custViewAfterPay.body.data.invoiceStatus).toBe('PENDING_PROVIDER_CONFIG');
    expect(custViewAfterPay.body.data.payable.gratuityVnd).toBe(10000);
    expect(custViewAfterPay.body.data.shopPayments).toHaveLength(1);
    expect(custViewAfterPay.body.data.pets[0].surchargeReason).toBe('Lông rối vùng bụng cần chải gỡ kỹ');

    await request(app)
      .get(`/api/v1/grooming/appointments/${groomingId}`)
      .set(as(otherCustSess, { csrf: false }))
      .expect(404);

    // Insert a FACILITY VISIT_BASED booking + visit for unified schedule & unified all-bookings test
    const sittingBookingId = oid();
    const sittingVisitId = oid();
    const visitStartAt = at(TODAY, '13:30');
    await db.collection('bookings').insertOne({
      _id: sittingBookingId,
      bookingCode: 'BK-FAC-TEST1',
      customerId: customerUser._id,
      state: 'CONFIRMED',
      paymentState: 'PAID',
      paymentMode: 'PREPAID',
      createdChannel: 'ONLINE',
      originalVisitCount: 1,
      paymentSnapshot: { amountVnd: 220000 },
      checkoutSnapshot: {
        quote: { baseVnd: 200000, surchargeVnd: 20000, discountVnd: 0, tierDiscountVnd: 0, pickupFeeVnd: 0, orderFeeVnd: 0, totalVnd: 220000 },
        customerVisits: [{
          visitIndex: 0,
          location: 'FACILITY',
          startAt: visitStartAt,
          snapshots: { serviceName: 'Trông giữ tại cửa hàng', pets: [{ name: 'Milo' }] }
        }]
      },
      createdAt: new Date(currentNow),
      paidAt: new Date(currentNow)
    });
    await db.collection('visits').insertOne({
      _id: sittingVisitId,
      bookingId: sittingBookingId,
      customerId: customerUser._id,
      sitterId: sitterUser._id,
      visitIndex: 0,
      location: 'FACILITY',
      addressSnapshot: ADDRESS,
      startAt: visitStartAt,
      endAt: new Date(visitStartAt.getTime() + 60 * 60000),
      state: 'ACCEPTED',
      snapshots: { serviceName: 'Trông giữ tại cửa hàng', pets: [{ name: 'Milo' }] }
    });

    // Facility schedule merges BOTH GROOMING & FACILITY VISIT_BASED rows
    const facilityRes = await request(app)
      .get(`/api/v1/grooming/staff/facility-schedule?date=${TODAY}`)
      .set(as(staffSess, { csrf: false }))
      .expect(200);
    const facilityItems = facilityRes.body.data.items;
    expect(facilityItems.some(item => item.executionWorkflow === 'GROOMING' && item.id === groomingId)).toBe(true);
    expect(facilityItems.some(item => item.executionWorkflow === 'VISIT_BASED' && item.bookingId === String(sittingBookingId))).toBe(true);
    const laneItems = facilityRes.body.data.lanes.flatMap(l => l.items ?? []);
    expect(laneItems.some(item => item.executionWorkflow === 'GROOMING' && item.id === groomingId)).toBe(true);
    expect(laneItems.some(item => item.executionWorkflow === 'VISIT_BASED' && item.bookingId === String(sittingBookingId))).toBe(true);

    // Explain checks: confirm IXSCAN (no COLLSCAN) on both groomingappointments & visits queries
    const groomExplain = await db.collection('groomingappointments').find(
      { 'slot.localDate': TODAY }
    ).sort({ 'slot.startAt': 1, _id: 1 }).limit(120).explain('executionStats');
    const groomPlan = JSON.stringify(groomExplain.queryPlanner.winningPlan);
    expect(groomPlan).toContain('IXSCAN');
    expect(groomPlan).not.toContain('COLLSCAN');

    const dayStart = new Date(`${TODAY}T00:00:00+07:00`);
    const dayEnd = new Date(dayStart.getTime() + DAY);
    const visitsExplain = await db.collection('visits').find(
      { startAt: { $gte: dayStart, $lt: dayEnd }, location: 'FACILITY' }
    ).sort({ startAt: 1, _id: 1 }).limit(120).explain('executionStats');
    const visitsPlan = JSON.stringify(visitsExplain.queryPlanner.winningPlan);
    expect(visitsPlan).toContain('IXSCAN');
    expect(visitsPlan).not.toContain('COLLSCAN');

    // Unified Staff All Bookings list
    const staffUnifiedRes = await request(app)
      .get('/api/v1/staff/bookings?workflow=ALL&channel=ONLINE')
      .set(as(staffSess, { csrf: false }))
      .expect(200);
    expect(staffUnifiedRes.body.data.items.some(row => row.executionWorkflow === 'GROOMING')).toBe(true);
    expect(staffUnifiedRes.body.data.items.some(row => row.executionWorkflow === 'VISIT_BASED' && row.bookingCode === 'BK-FAC-TEST1')).toBe(true);

    const groomingOnlyRes = await request(app)
      .get('/api/v1/staff/bookings?workflow=GROOMING&location=FACILITY')
      .set(as(staffSess, { csrf: false }))
      .expect(200);
    expect(groomingOnlyRes.body.data.items.every(row => row.executionWorkflow === 'GROOMING')).toBe(true);

    // Create a counter product order for RBAC verification on /api/v1/billing-documents
    const orderId = oid();
    await db.collection('productorders').insertOne({
      _id: orderId,
      code: 'DH-COUNTER-01',
      channel: 'COUNTER',
      customerId: customerUser._id,
      counterCustomerName: 'Nguyễn Khách Chính',
      status: 'COMPLETED',
      paid: true,
      paymentMethod: 'CASH',
      subtotal: 150000,
      tierDiscount: 0,
      shippingFee: 0,
      total: 150000,
      lines: [{ productName: 'Hạt dinh dưỡng', quantity: 1, unitPrice: 150000, lineTotal: 150000 }],
      cashPayment: { amount: 150000, receivedAt: new Date(currentNow), receivedBy: saleUser._id },
      createdAt: new Date(currentNow)
    });

    // Billing Documents RBAC matrix
    await request(app).get('/api/v1/billing-documents').set(as(customerSess, { csrf: false })).expect(403);
    await request(app).get('/api/v1/billing-documents').set(as(sitterSess, { csrf: false })).expect(403);

    // IT-FE22-UC60-18: legacy recipient metadata remains readable by the shared receipt.
    await db.collection('groomingappointments').updateOne({ _id: new mongoose.Types.ObjectId(groomingId) }, {
      $set: { 'tips.0.sitterId': sitterUser._id }
    });
    // Customer can read own grooming & booking receipts, cannot read another customer's receipt (404)
    const ownGroomDoc = await request(app)
      .get(`/api/v1/billing-documents/GROOMING/${groomingId}`)
      .set(as(customerSess, { csrf: false }))
      .expect(200);
    expect(ownGroomDoc.body.data.legalDisclaimer).toBe('PHIẾU XÁC NHẬN THANH TOÁN — KHÔNG PHẢI HÓA ĐƠN ĐIỆN TỬ / HÓA ĐƠN THUẾ');
    expect(ownGroomDoc.body.data.invoice).toEqual(expect.objectContaining({
      status: 'PENDING_PROVIDER_CONFIG',
      providerConfigured: false,
      taxProfileConfigured: false
    }));
    expect(ownGroomDoc.body.data.summary.tipVnd).toBe(10000);
    expect(ownGroomDoc.body.data.payments).toEqual([expect.objectContaining({ tipVnd: 10000 })]);

    await request(app)
      .get(`/api/v1/billing-documents/GROOMING/${groomingId}`)
      .set(as(otherCustSess, { csrf: false }))
      .expect(404);
    await request(app)
      .get(`/api/v1/billing-documents/BOOKING/${sittingBookingId}`)
      .set(as(otherCustSess, { csrf: false }))
      .expect(404);
    await request(app)
      .get(`/api/v1/billing-documents/GROOMING/${groomingId}`)
      .set(as(sitterSess, { csrf: false }))
      .expect(403);

    // SALE_STAFF sees only counter documents & gets 403 on online booking/grooming
    const saleListRes = await request(app)
      .get('/api/v1/billing-documents')
      .set(as(saleSess, { csrf: false }))
      .expect(200);
    expect(saleListRes.body.data.items.every(row => row.bookingChannel === 'COUNTER')).toBe(true);
    await request(app)
      .get(`/api/v1/billing-documents/BOOKING/${sittingBookingId}`)
      .set(as(saleSess, { csrf: false }))
      .expect(403);
    await request(app)
      .get(`/api/v1/billing-documents/PRODUCT_ORDER/${orderId}`)
      .set(as(saleSess, { csrf: false }))
      .expect(200);

    // STAFF sees services (online + counter) but gets 403 on PRODUCT_ORDER
    const staffListRes = await request(app)
      .get('/api/v1/billing-documents')
      .set(as(staffSess, { csrf: false }))
      .expect(200);
    expect(staffListRes.body.data.items.some(row => row.sourceType === 'PRODUCT_ORDER')).toBe(false);
    await request(app)
      .get(`/api/v1/billing-documents/PRODUCT_ORDER/${orderId}`)
      .set(as(staffSess, { csrf: false }))
      .expect(403);

    // ADMIN sees all & print audit is idempotent within same minute
    const adminListRes = await request(app)
      .get('/api/v1/billing-documents')
      .set(as(adminSess, { csrf: false }))
      .expect(200);
    expect(adminListRes.body.data.items.some(row => row.sourceType === 'PRODUCT_ORDER')).toBe(true);
    expect(adminListRes.body.data.items.some(row => row.sourceType === 'GROOMING')).toBe(true);
    expect(adminListRes.body.data.items.some(row => row.sourceType === 'BOOKING')).toBe(true);

    const print1 = await request(app)
      .post(`/api/v1/billing-documents/GROOMING/${groomingId}/print-audit`)
      .set(as(customerSess))
      .send({ paperSize: 'THERMAL_80MM' })
      .expect(200);
    const print2 = await request(app)
      .post(`/api/v1/billing-documents/GROOMING/${groomingId}/print-audit`)
      .set(as(customerSess))
      .send({ paperSize: 'THERMAL_80MM' })
      .expect(200);
    expect(print1.body.data.eventId).toBe(print2.body.data.eventId);
    const printEvents = await db.collection('financesourceevents').find({ type: 'BILLING_DOCUMENT_PRINTED' }).toArray();
    expect(printEvents).toHaveLength(1);
  });

  test('finds older PAID records across >80 same-day UNPAID records before limiting and preserves full-scope summary', async () => {
    const adminSess = await issue(adminUser);
    const custUser = customerUser;
    const dayStart = new Date(`${TODAY}T01:00:00.000Z`);

    // 1. Seed 1 older PAID booking (with _id-derived BK-... code), 1 older PAID grooming, 1 older PAID product order
    const olderBookingId = oid();
    const olderBookingCode = `BK-${String(olderBookingId).slice(-8).toUpperCase()}`;
    const olderGroomingId = oid();
    const olderOrderId = oid();
    const serviceId = services['pet-care-basic'] ?? oid();

    await db.collection('bookings').insertOne({
      _id: olderBookingId,
      customerId: custUser._id,
      quoteId: oid(),
      quoteVersion: 1,
      originalVisitCount: 1,
      careVisitCount: 1,
      visitIds: [oid()],
      state: 'COMPLETED',
      paymentMode: 'PREPAY',
      paymentState: 'PAID',
      paymentSnapshot: { amountVnd: 200000, currency: 'VND' },
      paidAt: dayStart,
      createdAt: dayStart,
      completedAt: new Date(dayStart.getTime() + 3600000),
      checkoutSnapshot: {
        quote: { baseVnd: 200000, surchargeVnd: 0, discountVnd: 0, tierDiscountVnd: 0, pickupFeeVnd: 0, orderFeeVnd: 0, totalVnd: 200000 },
        customerVisits: [{ location: 'HOME', startAt: dayStart, snapshots: { serviceName: 'Chăm sóc tại gia', pets: [{ name: 'Milo' }] } }]
      },
      version: 1,
      storageContractVersion: 1
    });

    await db.collection('groomingappointments').insertOne({
      _id: olderGroomingId,
      code: 'GR-HIST-001',
      customerId: custUser._id,
      createdChannel: 'COUNTER',
      counterPaymentState: 'PAID',
      slot: {
        startAt: new Date(dayStart.getTime() + 1000),
        endAt: new Date(dayStart.getTime() + 3601000),
        localDate: TODAY,
        startLocalTime: '08:00'
      },
      status: 'HANDED_BACK_PAID',
      pets: [{
        petId: oid(),
        petSnapshot: { name: 'Miu', species: 'CAT', weightKg: 4 },
        services: [{ serviceId, name: 'Tắm và vệ sinh thú cưng', durationMinutes: 60, priceVnd: 150000 }],
        durationMinutes: 60,
        finalPriceVnd: 150000,
        status: 'READY',
        handedBack: true
      }],
      tier: { code: 'MEMBER', discountBps: 0 },
      pricing: { subtotalVnd: 150000, tierDiscountVnd: 0, totalVnd: 150000, currency: 'VND' },
      prepaid: { amountVnd: 150000, method: 'COUNTER_CASH', paidAt: dayStart },
      shopPayments: [],
      shop: { address: ADDRESS },
      bookedAt: new Date(dayStart.getTime() + 1000),
      handedBackAt: new Date(dayStart.getTime() + 3601000),
      requestReceipt: { key: 'idem-hist-gr-1', digest: 'd1' },
      version: 1
    });

    await db.collection('productorders').insertOne({
      _id: olderOrderId,
      code: 'DH-HIST-001',
      idempotencyKey: 'idem-order-hist-001',
      channel: 'ONLINE',
      receiveMethod: 'PICKUP',
      customerId: custUser._id,
      status: 'PICKED_UP',
      paid: true,
      total: 350000,
      payment: { paidAt: new Date(dayStart.getTime() + 2000), receipts: [] },
      createdAt: new Date(dayStart.getTime() + 2000)
    });

    // 2. Seed 85 newer UNPAID bookings, 85 newer UNPAID grooming appointments, and 85 newer UNPAID product orders on the SAME Vietnam day
    const unpaidBookings = [];
    const unpaidGrooming = [];
    const unpaidOrders = [];
    for (let idx = 1; idx <= 85; idx += 1) {
      const ts = new Date(dayStart.getTime() + (idx + 10) * 60000);
      unpaidBookings.push({
        _id: oid(),
        customerId: custUser._id,
        bookingCode: `BK-UNP-${String(idx).padStart(3, '0')}`,
        quoteId: oid(),
        quoteVersion: 1,
        originalVisitCount: 1,
        careVisitCount: 1,
        visitIds: [oid()],
        state: 'DISPATCH_PENDING',
        paymentMode: 'POSTPAY',
        paymentState: 'UNPAID',
        paymentSnapshot: { amountVnd: 100000, currency: 'VND' },
        createdAt: ts,
        checkoutSnapshot: {
          quote: { baseVnd: 100000, surchargeVnd: 0, discountVnd: 0, tierDiscountVnd: 0, pickupFeeVnd: 0, orderFeeVnd: 0, totalVnd: 100000 },
          customerVisits: [{ location: 'HOME', startAt: ts, snapshots: { serviceName: 'Chăm sóc tại gia', pets: [{ name: 'Bé' }] } }]
        },
        version: 1,
        storageContractVersion: 1
      });
      unpaidGrooming.push({
        _id: oid(),
        code: `GR-UNP-${String(idx).padStart(3, '0')}`,
        customerId: custUser._id,
        slot: { startAt: ts, endAt: new Date(ts.getTime() + 3600000), localDate: TODAY, startLocalTime: '10:00' },
        status: 'BOOKED',
        pets: [{
          petId: oid(),
          petSnapshot: { name: 'Bé', species: 'DOG', weightKg: 6 },
          services: [{ serviceId, name: 'Cắt móng', durationMinutes: 30, priceVnd: 50000 }],
          durationMinutes: 30,
          finalPriceVnd: 50000,
          status: 'BOOKED',
          handedBack: false
        }],
        tier: { code: 'MEMBER', discountBps: 0 },
        pricing: { subtotalVnd: 50000, tierDiscountVnd: 0, totalVnd: 50000, currency: 'VND' },
        shop: { address: ADDRESS },
        bookedAt: ts,
        requestReceipt: { key: `idem-unp-gr-${idx}`, digest: `du-${idx}` },
        version: 0
      });
      unpaidOrders.push({
        _id: oid(),
        code: `DH-UNP-${String(idx).padStart(3, '0')}`,
        idempotencyKey: `idem-order-unp-${idx}`,
        channel: 'ONLINE',
        receiveMethod: 'DELIVERY',
        customerId: custUser._id,
        status: 'PLACED',
        paid: false,
        total: 90000,
        createdAt: ts
      });
    }
    await db.collection('bookings').insertMany(unpaidBookings);
    await db.collection('groomingappointments').insertMany(unpaidGrooming);
    await db.collection('productorders').insertMany(unpaidOrders);

    // Exact code search finds the older PAID _id-derived booking beyond >80 newer UNPAID records
    const searchBookingRes = await request(app)
      .get(`/api/v1/billing-documents?search=${encodeURIComponent(olderBookingCode)}&from=${TODAY}&to=${TODAY}`)
      .set(as(adminSess, { csrf: false }))
      .expect(200);
    expect(searchBookingRes.body.data.items).toHaveLength(1);
    expect(searchBookingRes.body.data.items[0].referenceCode).toBe(olderBookingCode);
    expect(searchBookingRes.body.data.summary.totalCollectedVnd).toBe(200000);

    const directBookingRes = await request(app)
      .get(`/api/v1/billing-documents/BOOKING/${olderBookingId}`)
      .set(as(adminSess, { csrf: false }))
      .expect(200);
    expect(searchBookingRes.body.data.summary.totalCollectedVnd).toBe(directBookingRes.body.data.summary.totalCollectedVnd);

    // Exact code search for older PAID grooming & product order beyond 85 newer UNPAID records
    const searchGroomingRes = await request(app)
      .get(`/api/v1/billing-documents?search=PT-GR-HIST-001&from=${TODAY}&to=${TODAY}`)
      .set(as(adminSess, { csrf: false }))
      .expect(200);
    expect(searchGroomingRes.body.data.items).toHaveLength(1);
    expect(searchGroomingRes.body.data.summary.totalCollectedVnd).toBe(150000);

    const searchOrderRes = await request(app)
      .get(`/api/v1/billing-documents?search=DH-HIST-001&from=${TODAY}&to=${TODAY}`)
      .set(as(adminSess, { csrf: false }))
      .expect(200);
    expect(searchOrderRes.body.data.items).toHaveLength(1);
    expect(searchOrderRes.body.data.summary.totalCollectedVnd).toBe(350000);

    // Search by PT- prefix, PT substring, T- prefix cut, and K-<hex> _id-derived substring must not return false negatives
    const searchPtPrefixRes = await request(app)
      .get(`/api/v1/billing-documents?search=${encodeURIComponent('PT-')}&paymentState=PAID&from=${TODAY}&to=${TODAY}`)
      .set(as(adminSess, { csrf: false }))
      .expect(200);
    expect(searchPtPrefixRes.body.data.summary.matchedCount).toBe(3);
    expect(searchPtPrefixRes.body.data.summary.totalCollectedVnd).toBe(700000);

    const searchPtOnlyRes = await request(app)
      .get(`/api/v1/billing-documents?search=PT&paymentState=PAID&from=${TODAY}&to=${TODAY}`)
      .set(as(adminSess, { csrf: false }))
      .expect(200);
    expect(searchPtOnlyRes.body.data.summary.matchedCount).toBe(3);

    const searchTPrefixRes = await request(app)
      .get(`/api/v1/billing-documents?search=T-GR-HIST-001&from=${TODAY}&to=${TODAY}`)
      .set(as(adminSess, { csrf: false }))
      .expect(200);
    expect(searchTPrefixRes.body.data.items).toHaveLength(1);

    const kSuffix = `K-${String(olderBookingId).slice(-8).toUpperCase()}`;
    const searchKSuffixRes = await request(app)
      .get(`/api/v1/billing-documents?search=${encodeURIComponent(kSuffix)}&from=${TODAY}&to=${TODAY}`)
      .set(as(adminSess, { csrf: false }))
      .expect(200);
    expect(searchKSuffixRes.body.data.items).toHaveLength(1);
    expect(searchKSuffixRes.body.data.items[0].referenceCode).toBe(olderBookingCode);

    // Filter paymentState=PAID returns all 3 older PAID docs across all 3 collections with exact summary
    const paidFilterRes = await request(app)
      .get(`/api/v1/billing-documents?paymentState=PAID&from=${TODAY}&to=${TODAY}`)
      .set(as(adminSess, { csrf: false }))
      .expect(200);
    expect(paidFilterRes.body.data.items.map(r => r.referenceCode).sort()).toEqual([olderBookingCode, 'DH-HIST-001', 'GR-HIST-001'].sort());
    expect(paidFilterRes.body.data.summary.matchedCount).toBe(3);
    expect(paidFilterRes.body.data.summary.totalCollectedVnd).toBe(700000);
    expect(paidFilterRes.body.data.summary.truncated).toBe(false);

    // Unfiltered query with small page limit still aggregates full filtered scope accurately & supports full pagination
    const page1Res = await request(app)
      .get(`/api/v1/billing-documents?page=1&limit=20&from=${TODAY}&to=${TODAY}`)
      .set(as(adminSess, { csrf: false }))
      .expect(200);
    expect(page1Res.body.data.items).toHaveLength(20);
    expect(page1Res.body.data.summary.matchedCount).toBe(258);
    expect(page1Res.body.data.summary.displayedCount).toBe(20);
    expect(page1Res.body.data.summary.totalCollectedVnd).toBe(700000);
    expect(page1Res.body.data.summary.truncated).toBe(false);
    expect(page1Res.body.data.pagination).toEqual({ page: 1, limit: 20, total: 258, totalPages: 13 });

    const page2Res = await request(app)
      .get(`/api/v1/billing-documents?page=2&limit=20&from=${TODAY}&to=${TODAY}`)
      .set(as(adminSess, { csrf: false }))
      .expect(200);
    expect(page2Res.body.data.items).toHaveLength(20);
    expect(page2Res.body.data.summary.totalCollectedVnd).toBe(700000);
    expect(page2Res.body.data.pagination).toEqual({ page: 2, limit: 20, total: 258, totalPages: 13 });
    const page1Ids = new Set(page1Res.body.data.items.map(r => `${r.sourceType}:${r.sourceId}`));
    const page2Ids = new Set(page2Res.body.data.items.map(r => `${r.sourceType}:${r.sourceId}`));
    expect([...page2Ids].some(id => page1Ids.has(id))).toBe(false);
    expect(Date.parse(page1Res.body.data.items[19].occurredAt))
      .toBeGreaterThanOrEqual(Date.parse(page2Res.body.data.items[0].occurredAt));

    const lastPageRes = await request(app)
      .get(`/api/v1/billing-documents?page=13&limit=20&from=${TODAY}&to=${TODAY}`)
      .set(as(adminSess, { csrf: false }))
      .expect(200);
    expect(lastPageRes.body.data.items).toHaveLength(18);
    expect(lastPageRes.body.data.pagination).toEqual({ page: 13, limit: 20, total: 258, totalPages: 13 });
    expect(lastPageRes.body.data.items.map(r => r.referenceCode).sort())
      .toEqual(expect.arrayContaining([olderBookingCode, 'DH-HIST-001']));

    // Out-of-range page parameter returns 422 validation failure
    await request(app)
      .get(`/api/v1/billing-documents?page=0&limit=20&from=${TODAY}&to=${TODAY}`)
      .set(as(adminSess, { csrf: false }))
      .expect(422);
    await request(app)
      .get(`/api/v1/billing-documents?page=201&limit=20&from=${TODAY}&to=${TODAY}`)
      .set(as(adminSess, { csrf: false }))
      .expect(422);

    // Tight scanOptions triggers bounded scan truncation flag transparently
    const boundedSvc = createBillingDocumentsService({
      connection,
      clock: () => currentNow,
      scanOptions: { batchSize: 10, maxScanBatches: 2 }
    });
    const boundedRes = await boundedSvc.list(
      { userId: String(adminUser._id), state: 'ACTIVE', roles: ['ADMIN'] },
      { from: TODAY, to: TODAY }
    );
    expect(boundedRes.summary.truncated).toBe(true);
    expect(boundedRes.summary.truncatedSources).toEqual(expect.arrayContaining(['BOOKING', 'GROOMING', 'PRODUCT_ORDER']));
  });
});
