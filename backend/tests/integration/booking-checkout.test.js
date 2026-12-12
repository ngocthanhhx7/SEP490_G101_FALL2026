import { createHmac } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, test, expect, jest } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import { createBookingCheckoutService } from '../../src/services/booking-proposals/booking-checkout.service.js';
import { createBookingPaymentExpiryService } from '../../src/services/booking-proposals/booking-payment-expiry.service.js';
import { createPayosProvider } from '../../src/services/providers/payos/payos.provider.js';
import { bookingCheckoutRuntimeModule } from '../../src/routes/booking-checkout.routes.js';
import { publicServiceAreasModule } from '../../src/routes/public-service-areas.routes.js';
import { pricingRuntimeModule } from '../../src/routes/pricing.routes.js';
import { createSessionService } from '../../src/services/session.service.js';
import { createPricingRepository } from '../../src/services/pricing/pricing.repository.js';
import { createPricingService } from '../../src/services/pricing/pricing.service.js';
import { provisionDemoCatalog } from '../../src/services/demo-catalog-provisioning.service.js';
import { provisionFinanceSources } from '../../src/services/settlements/source-provisioning.js';
import { createBookingFinanceSourceService } from '../../src/services/settlements/booking-finance-source.service.js';
import { createMongoPaymentWebhookRepository } from '../../src/services/providers/payos/mongo-payment-webhook.repository.js';
import { createPayosPaymentWebhookService } from '../../src/services/providers/payos/payment-webhook.service.js';
import { requestId, errorHandler } from '../../src/middlewares/http.js';
import { createCheckoutAvailabilityService } from '../../src/services/booking-proposals/checkout-availability.service.js';
import { createEmployeeScheduleRepository } from '../../src/services/employee-scheduling/employee-schedule.repository.js';
import { provisionEmployeeScheduling } from '../../src/services/employee-scheduling/scheduling-storage.service.js';
import { DEMO_WORK_AREAS } from '../../src/constants/demo-work-areas.js';
import { applyLeashHandlingDecision } from '../../src/services/pricing/leash-handling-policy.service.js';
import { createEmployeeDispatchService } from '../../src/services/employee-scheduling/employee-dispatch.service.js';
import { createBookingCarePlanService } from '../../src/services/booking-proposals/booking-care-plan.service.js';
import { createCounterPickupService } from '../../src/services/counter-booking/counter-pickup.service.js';
import { demoBookingWindow } from '../../src/constants/demo-booking-window.js';
import { createServiceCatalogService } from '../../src/services/service-catalog.service.js';

const responsibilityPolicyVersionId = 'synthetic-booking-v1';
const oid = () => new mongoose.Types.ObjectId();
const owner = { userId: String(oid()), roles: ['CUSTOMER'], state: 'ACTIVE' }, other = { ...owner, userId: String(oid()) };
let replica, connection, pricing, checkout, services, pet, address, app, pricingApp, pricingSession, scheduling, availability;
let at = new Date('2026-11-02T03:00:00Z');
const provider = { createPaymentLink: jest.fn(async input => ({ orderCode: input.orderCode, amount: input.amount, currency: 'VND',
  paymentLinkId: 'synthetic-provider-link', checkoutUrl: 'https://pay.payos.vn/web/synthetic-provider-link' })) };
const item = (code, visitCount = 1) => ({ serviceId: String(services.find(s => s.code === code)._id), petIds: [String(pet._id)], durationMinutes: 60, visitCount });
const quote = async (code = 'home-care', visits = 2) => pricing.basket(owner.userId, { items: [item(code, visits)] });
const input = (q, location = 'HOME') => ({ quoteId: q.quoteId, acceptServicePolicies: true, responsibilityPolicyVersionId,
  careInstructionsConsent: { petId: q.items[0].petVersions[0].id, petVersion: q.items[0].petVersions[0].version ?? 0 },
  visits: q.items.flatMap((row, itemIndex) => Array.from({ length: row.visitCount }, (_, index) => ({ itemIndex,
    startAt: new Date(at.getTime() + (24 + itemIndex * 24 + index * 2) * 3600000).toISOString(), location,
    ...(location !== 'FACILITY' ? { addressId: String(address._id) } : {}) }))) });

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_booking_checkout' }).asPromise();
  await provisionDemoCatalog({ connection, clock: () => at.getTime() - 1000 }); await provisionFinanceSources(connection);
  const repository = createPricingRepository(connection, () => at.getTime());
  pricing = createPricingService({ repository, clock: () => at.getTime() });
  scheduling = createEmployeeScheduleRepository({ connection, clock: () => at.getTime(), coverageAreas: DEMO_WORK_AREAS });
  await provisionEmployeeScheduling(connection);
  availability = createCheckoutAvailabilityService({ connection, repository: scheduling, clock: () => at.getTime(), facilityAddress: 'Synthetic facility address' });
  checkout = createBookingCheckoutService({ connection, clock: () => at.getTime(), selectionGuard: availability.guard, provider, webOrigin: 'http://127.0.0.1:5188', facilityAddress: 'Synthetic facility address' });
  const pricingAuth = { enabled: true, tokenSecret: 'synthetic-booking-checkout-secret-32c', csrfSecret: 'synthetic-booking-checkout-csrf-32c' };
  pricingSession = createSessionService({ connection, clock: () => at.getTime(), tokenSecret: pricingAuth.tokenSecret, csrfSecret: pricingAuth.csrfSecret });
  for (const model of Object.values(connection.models)) { await model.createCollection(); await model.createIndexes(); }
  for (const actor of [owner, other]) await connection.db.collection('users').updateOne(
    { _id: new mongoose.Types.ObjectId(actor.userId) }, { $set: { displayName: 'Synthetic Customer', roles: ['CUSTOMER'], state: 'ACTIVE', authEpoch: 0 } }, { upsert: true });
  services = await connection.models.Service.find().lean();
  await repository.models.PetBreed.create({ code: 'synthetic-checkout-dog', name: 'Synthetic dog', species: 'DOG', active: true, source: 'Synthetic fixture' });
  pet = await repository.models.Pet.create({ ownerId: owner.userId, name: 'Synthetic dog', species: 'DOG', breedCode: 'synthetic-checkout-dog', weightKg: 4, traits: [], careNeedsConfirmed: true });
  address = await repository.models.CustomerAddress.create({ ownerId: owner.userId, label: 'Synthetic home', location: 'Synthetic private address',
    point: { type: 'Point', coordinates: [105.85, 21.02] }, pointConfirmedAt: at, areaCode: 'DISTRICT_HAI_BA_TRUNG', version: 0 });
  const session = { authenticate: async req => {
    const name = req.get('x-test-actor');
    const mixedRole = name?.startsWith('mixed-') ? name.slice(6) : null;
    const actor = mixedRole ? { ...owner, roles: ['CUSTOMER', mixedRole] }
      : ['ADMIN', 'STAFF', 'PET_SITTER'].includes(name) ? { ...owner, roles: [name] } : ({ owner, other })[name];
    return actor ? { ...actor, expiresAt: at.getTime() + 60000 } : null;
  }, verifyCsrf: async (_actor, token) => token === 'synthetic-csrf' };
  const module = bookingCheckoutRuntimeModule({ config: { auth: { enabled: true } }, connection, clock: () => at.getTime(), provider, sessionService: session,
    env: { BOOKING_CHECKOUT_ENABLED: 'true', BOOKING_WEB_ORIGIN: 'http://127.0.0.1:5188', BOOKING_FACILITY_ADDRESS: 'Synthetic facility address' } });
  await connection.models.PublicPolicyVersion.create({
    slug: 'booking', versionId: responsibilityPolicyVersionId, status: 'APPROVED', title: 'Synthetic responsibility policy',
    purpose: 'Synthetic policy fixture', effectiveAt: new Date(at.getTime() - 1000), approvedAt: new Date(at.getTime() - 1000),
    approvedBy: 'Synthetic admin', sourceRef: 'synthetic-test', contentHash: 'synthetic-v1', sections: []
  });
  const pricingModule = pricingRuntimeModule({ config: { auth: pricingAuth }, connection, clock: () => at.getTime() });
  app = express(); app.use(express.json(), requestId); app.use(module.mount, module.router); app.use(errorHandler(() => {}));
  pricingApp = express(); pricingApp.use(express.json(), requestId); pricingApp.use(pricingModule.mount, pricingModule.router); pricingApp.use(errorHandler(() => {}));
}, 600000);
afterAll(async () => { await connection?.close(); await replica?.stop(); }, 30000);
// Scenarios share catalog fixtures, but must not inherit reservations at the same time.
beforeEach(async () => {
  await connection.collection('visits').deleteMany({});
  await connection.collection('bookings').deleteMany({});
});

test('UC-44 checkout giữ hành vi cũ khi phiên bản dịch vụ chưa có trường tasks', async () => {
  const serviceId = services.find(service => service.code === 'home-care')._id;
  await connection.collection('serviceversions').updateMany({ serviceId }, { $unset: { tasks: '' } });
  const q = await quote('home-care', 1);
  const result = await checkout.confirm(owner, input(q), 'legacy-without-tasks');
  const saved = await connection.collection('visits').findOne({ bookingId: new mongoose.Types.ObjectId(result.id) });
  expect(saved.snapshots).not.toHaveProperty('serviceTasks');
  expect(saved.snapshots.checklistItemIds).toEqual(['service-scope', 'pet-condition']);
  expect(saved.snapshots.checklistItems).toEqual([
    { itemId: 'service-scope', label: saved.snapshots.serviceScope },
    { itemId: 'pet-condition', label: 'Ghi nhận tình trạng thú cưng sau chăm sóc' }
  ]);
});

test('UC-44 checkout chốt việc dịch vụ theo phiên bản và Admin sửa không đổi buổi đã đặt', async () => {
  const serviceId = services.find(service => service.code === 'home-care')._id;
  const previous = await connection.models.ServiceVersion.findOne({ serviceId }).sort({ version: -1 }).lean();
  const catalog = createServiceCatalogService({ connection, Service: connection.models.Service,
    ServiceVersion: connection.models.ServiceVersion, PolicyVersion: connection.models.ServicePolicyVersion,
    priceProvider: { getActivePrice: async () => null }, catalogSettings: { isEnabledAt: async () => true }, clock: () => +at });
  const body = { name: previous.name, description: previous.description, scope: previous.scope,
    species: previous.species, state: previous.state, reason: 'Cấu hình việc cho buổi thử nghiệm' };
  try {
    await catalog.update({ serviceId: String(serviceId), actor: { userId: owner.userId }, body: {
      ...body, expectedVersion: previous.version, effectiveAt: new Date(+at - 500).toISOString(),
      tasks: [{ label: 'Chải lông', required: true }, { label: 'Chơi bóng', required: false }]
    } });
    const q = await quote('home-care', 1);
    const extra = {
      ...input(q), careInstructions: {
        confirmed: true, pets: [{ petId: String(pet._id) }],
        tasks: Array.from({ length: 28 }, (_, i) => ({ label: `Dặn dò ${i}` }))
      }
    };
    await expect(checkout.confirm(owner, extra, 'service-tasks-overflow')).rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 422 });
    const result = await checkout.confirm(owner, input(q), 'service-tasks-snapshot');
    const bookingId = new mongoose.Types.ObjectId(result.id);
    const saved = await connection.collection('visits').findOne({ bookingId });
    const serviceTasks = [
      { itemId: 'service-task-1', label: 'Chải lông', required: true },
      { itemId: 'service-task-2', label: 'Chơi bóng', required: false }
    ];
    expect(saved.snapshots.serviceTasks).toEqual(serviceTasks);
    expect(saved.snapshots.checklistItems).toEqual([...serviceTasks,
      { itemId: 'pet-condition', label: 'Ghi nhận tình trạng thú cưng sau chăm sóc', required: true }]);
    expect(saved.snapshots.checklistItemIds).toEqual(['service-task-1', 'pet-condition']);
    expect(saved.snapshots.checklistItems.some(task => task.itemId === 'service-scope')).toBe(false);
    const booking = await connection.collection('bookings').findOne({ _id: bookingId });
    expect(booking.checkoutSnapshot.customerVisits[0].snapshots.serviceTasks).toEqual(serviceTasks);
    await catalog.update({ serviceId: String(serviceId), actor: { userId: owner.userId }, body: {
      ...body, expectedVersion: previous.version + 1, effectiveAt: new Date(+at - 250).toISOString(),
      tasks: [{ label: 'Lau chân', required: false }]
    } });
    expect((await connection.collection('visits').findOne({ _id: saved._id })).snapshots).toEqual(saved.snapshots);
    expect((await connection.collection('bookings').findOne({ _id: bookingId })).checkoutSnapshot).toEqual(booking.checkoutSnapshot);
  } finally {
    // Các bài khác tiếp tục dùng phiên bản danh mục tổng hợp ban đầu.
    await connection.collection('serviceversions').deleteMany({ serviceId, version: { $gt: previous.version } });
  }
});

test('checkout orders a reversed request chronologically in its response, saved snapshot and care shifts', async () => {
  const q = await quote(), body = input(q);
  const secondAddress = await connection.models.CustomerAddress.create({ ownerId: owner.userId, label: 'Other home',
    location: 'Synthetic second address', point: { type: 'Point', coordinates: [105.85, 21.02] },
    pointConfirmedAt: at, areaCode: address.areaCode, version: 0 });
  body.visits[1].addressId = String(secondAddress._id);
  const expectedTimes = body.visits.map(row => row.startAt);
  body.visits.reverse();
  const created = await checkout.confirm(owner, body, 'chronological-checkout');
  expect(created.visits.map(row => row.startAt.toISOString())).toEqual(expectedTimes);
  expect(created.visits.map(row => row.serviceAddress)).toEqual([address.location, secondAddress.location]);
  const bookingId = new mongoose.Types.ObjectId(created.id);
  const booking = await connection.collection('bookings').findOne({ _id: bookingId });
  expect(booking.checkoutSnapshot.customerVisits.map(row => row.startAt.toISOString())).toEqual(expectedTimes);
  expect(booking.checkoutSnapshot.customerVisits.map(row => row.sequence)).toEqual([0, 1]);
  const shifts = await connection.collection('visits').find({ bookingId }).sort({ sequence: 1 }).toArray();
  expect(shifts.map(row => row.startAt.toISOString())).toEqual(expectedTimes);
  expect(shifts.map(row => row.customerVisitId)).toEqual(created.visits.map(row => row.id));
  expect((await checkout.read(owner, created.id)).visits.map(row => row.id)).toEqual(created.visits.map(row => row.id));
  expect((await checkout.confirm(owner, body, 'chronological-checkout')).visits).toEqual(created.visits);
  expect(await connection.collection('bookings').countDocuments({ _id: bookingId })).toBe(1);
  expect(await connection.collection('visits').countDocuments({ bookingId })).toBe(2);
  expect(booking.paymentSnapshot.amountVnd).toBe(q.totalVnd);
});

test('reads legacy reversed schedules chronologically without rewriting their saved snapshots', async () => {
  const q = await quote(), created = await checkout.confirm(owner, input(q), 'legacy-visit-order');
  const bookingId = new mongoose.Types.ObjectId(created.id);
  const saved = await connection.collection('bookings').findOne({ _id: bookingId });
  const reversed = [...saved.checkoutSnapshot.customerVisits].reverse();
  await connection.collection('bookings').updateOne({ _id: bookingId }, { $set: { 'checkoutSnapshot.customerVisits': reversed } });
  const read = await checkout.read(owner, created.id);
  expect(read.visits.map(row => row.id)).toEqual(created.visits.map(row => row.id));
  expect(read.details.terms.map(row => row.startAt)).toEqual(created.visits.map(row => row.startAt));
  const unchanged = await connection.collection('bookings').findOne({ _id: bookingId });
  expect(unchanged.checkoutSnapshot.customerVisits).toEqual(reversed);
});

test('chronological numbering keeps consent errors at the original request index and preserves the chosen sitter', async () => {
  const sitterId = oid();
  await connection.collection('users').insertOne({ _id: sitterId, state: 'ACTIVE', roles: ['PET_SITTER'] });
  await connection.collection('sitterstatuses').insertOne({ userId: sitterId, status: 'ACTIVE' });
  await employeeForCheckout(sitterId, item('home-care').serviceId);
  await connection.collection('visits').insertOne({ _id: oid(), customerId: new mongoose.Types.ObjectId(owner.userId),
    sitterId, petIds: [pet._id], state: 'COMPLETED', startAt: new Date(at.getTime() - 172800000), endAt: new Date(at.getTime() - 169200000) });
  const q = await quote(), body = input(q);
  body.visits.reverse();
  body.visits[0] = { ...body.visits[0], bookingMode: 'DIRECT', requestedSitterId: String(sitterId) };
  await connection.collection('visits').insertOne({ _id: oid(), sitterId, state: 'ASSIGNED',
    startAt: new Date(body.visits[0].startAt), endAt: new Date(Date.parse(body.visits[0].startAt) + 3600000),
    location: 'HOME', addressId: address._id, snapshots: { point: address.point } });
  await expect(checkout.confirm(owner, body, 'reversed-consent'))
    .rejects.toMatchObject({ code: 'SITTER_AVAILABILITY_CONSENT_REQUIRED', details: { lineFields: { 0: { acceptUnavailableSitter: 'SLOT_UNAVAILABLE' } } } });
  expect(await connection.collection('bookings').countDocuments()).toBe(0);
  body.visits[0].acceptUnavailableSitter = true;
  const created = await checkout.confirm(owner, body, 'reversed-consent');
  expect(created.visits.map(row => row.requestedSitterId)).toEqual([null, String(sitterId)]);
  const saved = await connection.collection('bookings').findOne({ _id: new mongoose.Types.ObjectId(created.id) });
  expect(saved.checkoutSnapshot.customerVisits[0].sitterAvailabilityConsentAt).toBeUndefined();
  expect(saved.checkoutSnapshot.customerVisits[1].sitterAvailabilityConsentAt).toEqual(at);
});

test('home-care availability and checkout share the inclusive 120-minute boundary', async () => {
  const q = await quote('home-care', 1);
  const body = input(q);
  const visitAt = minutes => ({ ...body.visits[0], startAt: new Date(at.getTime() + minutes * 60000).toISOString() });
  const short = { ...body, visits: [visitAt(119)] };
  await expect(availability.search(owner, { quoteId: q.quoteId, visit: short.visits[0] }))
    .rejects.toMatchObject({ code: 'BOOKING_NOTICE_REQUIRED', status: 422 });
  await expect(checkout.confirm(owner, short, 'home-notice-boundary'))
    .rejects.toMatchObject({ code: 'BOOKING_NOTICE_REQUIRED', status: 422,
      details: { lineFields: { 0: { startAt: 'BOOKING_NOTICE_REQUIRED' } } } });
  expect(await connection.collection('visits').countDocuments()).toBe(0);
  const exact = { ...body, visits: [visitAt(120)] };
  await expect(availability.search(owner, { quoteId: q.quoteId, visit: exact.visits[0] })).resolves.toHaveProperty('sitters');
  const saved = await checkout.confirm(owner, exact, 'home-notice-boundary');
  expect(saved.visits[0].startAt).toEqual(new Date(exact.visits[0].startAt));
  expect(await checkout.confirm(owner, exact, 'home-notice-boundary')).toMatchObject({ id: saved.id });
  expect(await connection.collection('visits').countDocuments()).toBe(1);
});

test('demo opt-in applies one-minute notice and payment window without changing stored policy', async () => {
  const demoWindow = demoBookingWindow({ BOOKING_DEMO_ONE_MINUTE: 'true' });
  const demoAvailability = createCheckoutAvailabilityService({ connection, repository: scheduling,
    clock: () => +at, facilityAddress: 'Synthetic facility address', demoWindow });
  const demoCheckout = createBookingCheckoutService({ connection, clock: () => +at,
    selectionGuard: demoAvailability.guard, provider, webOrigin: 'http://127.0.0.1:5188',
    facilityAddress: 'Synthetic facility address', demoWindow });
  const q = await quote('home-care', 1), body = input(q);
  const visitAt = minutes => ({ ...body.visits[0], startAt: new Date(+at + minutes * 60000).toISOString() });
  expect(await demoCheckout.options(owner)).toMatchObject({
    paymentWindowMinutes: 1, bookingLimits: { noticeHours: 2, noticeMinutes: 1 }
  });
  await expect(demoAvailability.search(owner, { quoteId: q.quoteId, visit: visitAt(0) }))
    .rejects.toMatchObject({ code: 'BOOKING_NOTICE_REQUIRED', details: { noticeMinutes: 1 } });
  await expect(demoAvailability.search(owner, { quoteId: q.quoteId, visit: visitAt(1) }))
    .rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  await expect(demoAvailability.search(owner, { quoteId: q.quoteId, visit: visitAt(2) })).resolves.toHaveProperty('sitters');
  await expect(demoCheckout.confirm(owner, { ...body, visits: [visitAt(1)] }, 'demo-window-exact'))
    .rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  await expect(demoCheckout.confirm(owner, { ...body, visits: [visitAt(2)] }, 'demo-counter-unpaid', {
    counter: { staffId: owner.userId, receiptId: 'synthetic-demo-counter', method: 'COUNTER_VIETQR',
      phase: 'PENDING', expiresAt: new Date(+at + 15 * 60000) }
  })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  const created = await demoCheckout.confirm(owner, { ...body, visits: [visitAt(2)] }, 'demo-window-valid');
  const saved = await connection.collection('bookings').findOne({ _id: new mongoose.Types.ObjectId(created.id) });
  expect(saved.paymentDeadlineAt.getTime() - saved.createdAt.getTime()).toBe(60000);
  expect(saved.checkoutSnapshot.bookingLimits).toMatchObject({ noticeMinutes: 1, noticeHours: 2 });
  expect(saved.checkoutSnapshot.paymentWindowMinutes).toBe(1);
  expect(await connection.model('SystemSettingVersion').countDocuments({ key: 'BOOKING_SCHEDULE_LIMITS' })).toBe(0);
  const expired = await createBookingPaymentExpiryService({ connection, provider: { getPaymentLink: jest.fn() },
    clock: () => +at + 60001 }).runBatch();
  expect(expired.expired).toBe(1);
  expect(await connection.collection('notifications').findOne({ eventType: 'BOOKING_PAYMENT_EXPIRED',
    'metadata.bookingId': created.id })).toMatchObject({
    message: 'Lịch đặt chưa được thanh toán trong 1 phút nên không còn được giữ. Vui lòng đặt lại.'
  });
  const publicModule = publicServiceAreasModule({ config: { auth: { enabled: true } }, connection,
    clock: () => +at, env: { BOOKING_DEMO_ONE_MINUTE: 'true' } });
  const publicApp = express(); publicApp.use(publicModule.mount, publicModule.router);
  expect((await request(publicApp).get('/api/v1/service-areas/booking-policy').expect(200)).body.data)
    .toMatchObject({ noticeHours: 2, noticeMinutes: 1, paymentWindowMinutes: 1 });
});

test('A1 / GBR-09: OUTDOOR and FACILITY enforce the 120-minute boundary with BOOKING_NOTICE_REQUIRED while preserving payment window check', async () => {
  const outdoorQuote = await pricing.basket(owner.userId, { items: [{ ...item('dog-walking', 1), durationMinutes: 30 }] });
  const outdoorBody = input(outdoorQuote, 'OUTDOOR');
  const outdoorAt = minutes => ({ ...outdoorBody.visits[0], startAt: new Date(at.getTime() + minutes * 60000).toISOString() });
  await expect(checkout.confirm(owner, { ...outdoorBody, visits: [outdoorAt(10)] }, 'outdoor-payment-window'))
    .rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 422 });
  await expect(availability.search(owner, { quoteId: outdoorQuote.quoteId, visit: outdoorAt(119) }))
    .rejects.toMatchObject({ code: 'BOOKING_NOTICE_REQUIRED', status: 422 });
  await expect(checkout.confirm(owner, { ...outdoorBody, visits: [outdoorAt(119)] }, 'outdoor-notice-short'))
    .rejects.toMatchObject({ code: 'BOOKING_NOTICE_REQUIRED', status: 422, details: { lineFields: { 0: { startAt: 'BOOKING_NOTICE_REQUIRED' } } } });
  const outdoorExact = { ...outdoorBody, visits: [outdoorAt(120)] };
  await expect(availability.search(owner, { quoteId: outdoorQuote.quoteId, visit: outdoorExact.visits[0] })).resolves.toHaveProperty('sitters');
  const savedOutdoor = await checkout.confirm(owner, outdoorExact, 'outdoor-notice-exact');
  expect(savedOutdoor.visits[0].location).toBe('OUTDOOR');

  const facilityQuote = await pricing.basket(owner.userId, { items: [{ ...item('pet-massage', 1), durationMinutes: 30 }] });
  const facilityBody = input(facilityQuote, 'FACILITY');
  const facilityAt = minutes => ({ ...facilityBody.visits[0], startAt: new Date(at.getTime() + minutes * 60000).toISOString() });
  await expect(availability.search(owner, { quoteId: facilityQuote.quoteId, visit: facilityAt(119) }))
    .rejects.toMatchObject({ code: 'BOOKING_NOTICE_REQUIRED', status: 422 });
  await expect(checkout.confirm(owner, { ...facilityBody, visits: [facilityAt(119)] }, 'facility-notice-short'))
    .rejects.toMatchObject({ code: 'BOOKING_NOTICE_REQUIRED', status: 422, details: { lineFields: { 0: { startAt: 'BOOKING_NOTICE_REQUIRED' } } } });
  const facilityExact = { ...facilityBody, visits: [facilityAt(240)] };
  await expect(availability.search(owner, { quoteId: facilityQuote.quoteId, visit: facilityExact.visits[0] })).resolves.toHaveProperty('sitters');
  const savedFacility = await checkout.confirm(owner, facilityExact, 'facility-notice-exact');
  expect(savedFacility.visits[0].location).toBe('FACILITY');
});

test('A2 / GBR-20 / ST-BKG-41: rejects bookings with more than one pet (422) without saving while keeping legacy multi-pet bookings readable', async () => {
  const secondPet = await connection.models.Pet.create({ ownerId: owner.userId, name: 'Mimi', species: 'DOG',
    breedCode: pet.breedCode, weightKg: 4, traits: [], careNeedsConfirmed: true });
  const multiPetItem = { ...item('home-care', 1), petIds: [String(pet._id), String(secondPet._id)] };
  await expect(pricing.quote(owner.userId, multiPetItem))
    .rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 422 });
  await expect(pricing.basket(owner.userId, { items: [multiPetItem] }))
    .rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 422 });

  const singleQuote = await quote('home-care', 1);
  await connection.models.DecisionSnapshot.updateOne(
    { _id: singleQuote.quoteId },
    { $set: { 'snapshot.input.items.0.petIds': [String(pet._id), String(secondPet._id)] } }
  );
  const body = input(singleQuote);
  await expect(availability.search(owner, { quoteId: singleQuote.quoteId, visit: body.visits[0] }))
    .rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 422 });
  await expect(checkout.confirm(owner, body, 'multi-pet-rejected'))
    .rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 422 });
  expect(await connection.collection('bookings').countDocuments()).toBe(0);
  expect(await connection.collection('visits').countDocuments()).toBe(0);

  const legacyBookingId = oid(), legacyVisitId = oid();
  await connection.collection('bookings').insertOne({
    _id: legacyBookingId, customerId: new mongoose.Types.ObjectId(owner.userId), quoteId: oid(), state: 'DISPATCH_PENDING',
    version: 0, paymentState: 'PAID', paymentMode: 'PREPAY', paymentSnapshot: { amountVnd: 150000, currency: 'VND' },
    visitIds: [legacyVisitId], createdAt: at,
    checkoutSnapshot: {
      quote: { totalVnd: 150000, baseVnd: 120000, discountVnd: 0, visitCount: 1, items: [{ visitCount: 1 }] },
      customerVisits: [{
        _id: legacyVisitId, state: 'SCHEDULED', startAt: new Date(at.getTime() + 86400000), endAt: new Date(at.getTime() + 90000000),
        location: 'HOME', requestedSitterId: null,
        snapshots: { serviceName: 'Chăm sóc tại nhà', serviceAddress: address.location, pets: [{ id: String(pet._id), name: 'Milo' }, { id: String(secondPet._id), name: 'Mimi' }] }
      }]
    }
  });
  const legacyRead = await checkout.read(owner, String(legacyBookingId));
  expect(legacyRead.visits[0].petNames).toEqual(['Milo', 'Mimi']);
});

test('A2 / GBR-20: online basket and checkout reject multiple lines with different pets (including pre-existing quotes) before writing and allow multiple lines for one pet', async () => {
  const secondPet = await connection.models.Pet.create({ ownerId: owner.userId, name: 'Mimi-multi-line', species: 'DOG',
    breedCode: pet.breedCode, weightKg: 4, traits: [], careNeedsConfirmed: true });
  const twoLineDifferentPets = {
    items: [
      { ...item('home-care', 1), petIds: [String(pet._id)] },
      { ...item('home-care', 1), petIds: [String(secondPet._id)] }
    ]
  };
  await expect(pricing.basket(owner.userId, twoLineDifferentPets))
    .rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 422 });
  expect(await connection.collection('bookings').countDocuments()).toBe(0);
  expect(await connection.collection('visits').countDocuments()).toBe(0);

  // Pre-existing quote with two lines for two different pets (created before this rule)
  const preExistingQuote = await pricing.basket(owner.userId, { items: [item('home-care', 1), item('home-care', 1)] });
  await connection.models.DecisionSnapshot.updateOne(
    { _id: preExistingQuote.quoteId },
    {
      $set: {
        'snapshot.input.items.1.petIds': [String(secondPet._id)],
        'snapshot.result.items.1.petVersions': [{ id: String(secondPet._id), version: secondPet.version }]
      }
    }
  );
  const preExistingBody = input(preExistingQuote);
  await expect(availability.search(owner, { quoteId: preExistingQuote.quoteId, visit: preExistingBody.visits[0] }))
    .rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 422 });
  await expect(checkout.confirm(owner, preExistingBody, 'pre-existing-two-line-diff-pets'))
    .rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 422 });
  expect(await connection.collection('bookings').countDocuments()).toBe(0);
  expect(await connection.collection('visits').countDocuments()).toBe(0);

  // Multiple lines for the SAME pet remain valid and persist a single unique pet in the booking
  const samePetQuote = await pricing.basket(owner.userId, {
    items: [item('home-care', 1), { ...item('dog-walking', 1), durationMinutes: 30 }]
  });
  const samePetBody = input(samePetQuote);
  samePetBody.visits[1].location = 'OUTDOOR';
  const saved = await checkout.confirm(owner, samePetBody, 'multi-line-same-pet-ok');
  expect(saved.state).toBe('AWAITING_PAYMENT');
  const savedVisits = await connection.collection('visits').find({ bookingId: new mongoose.Types.ObjectId(saved.id) }).toArray();
  expect(savedVisits).toHaveLength(2);
  const uniquePetIds = new Set(savedVisits.flatMap(row => row.petIds.map(String)));
  expect(uniquePetIds.size).toBe(1);
  expect([...uniquePetIds]).toEqual([String(pet._id)]);
});

test('A2 / GBR-20: customer HTTP calls to /pricing/basket-quotes and /checkout/bookings with counter: true and two pets return 422 without writing bookings or visits', async () => {
  const secondPet = await connection.models.Pet.create({ ownerId: owner.userId, name: 'Mimi-counter-spoof', species: 'DOG',
    breedCode: pet.breedCode, weightKg: 4, traits: [], careNeedsConfirmed: true });
  const ownerDoc = await connection.db.collection('users').findOne({ _id: new mongoose.Types.ObjectId(owner.userId) });
  const issued = await connection.transaction(dbSession =>
    pricingSession.issueInTransaction(ownerDoc, dbSession, { rememberDevice: false })
  );
  const pricingHeaders = {
    Host: 'localhost',
    Origin: 'http://localhost',
    Cookie: `pwc_session=${issued.token}`,
    'x-csrf-token': issued.csrfToken
  };

  // Sanity check: authenticated customer can quote a valid single-pet basket over HTTP
  await request(pricingApp).post('/api/v1/pricing/basket-quotes')
    .set(pricingHeaders)
    .send({ items: [item('home-care', 1)] })
    .expect(201);

  const twoLineItems = [
    { ...item('home-care', 1), petIds: [String(pet._id)] },
    { ...item('home-care', 1), petIds: [String(secondPet._id)] }
  ];
  const basketTwoLinesSpoof = await request(pricingApp).post('/api/v1/pricing/basket-quotes')
    .set(pricingHeaders)
    .send({ counter: true, items: twoLineItems })
    .expect(422);
  expect(basketTwoLinesSpoof.body.error.code).toBe('VALIDATION_FAILED');

  const basketSingleLineTwoPetsSpoof = await request(pricingApp).post('/api/v1/pricing/basket-quotes')
    .set(pricingHeaders)
    .send({ counter: true, items: [{ ...item('home-care', 1), petIds: [String(pet._id), String(secondPet._id)] }] })
    .expect(422);
  expect(basketSingleLineTwoPetsSpoof.body.error.code).toBe('VALIDATION_FAILED');

  // Even when a multi-pet quote already exists in storage, customer checkout with counter: true is rejected with 422
  const preExistingTwoPetQuote = await pricing.basket(owner.userId, { items: twoLineItems }, { counter: true });
  const checkoutBody = input(preExistingTwoPetQuote);
  const checkoutSpoof = await request(app).post('/api/v1/checkout/bookings')
    .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-test-actor', 'owner')
    .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', 'customer-counter-spoof-checkout')
    .send({ ...checkoutBody, counter: true })
    .expect(422);
  expect(checkoutSpoof.body.error.code).toBe('VALIDATION_FAILED');

  const checkoutWithoutCounter = await request(app).post('/api/v1/checkout/bookings')
    .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-test-actor', 'owner')
    .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', 'customer-two-pet-quote-checkout')
    .send(checkoutBody)
    .expect(422);
  expect(checkoutWithoutCounter.body.error.code).toBe('VALIDATION_FAILED');

  expect(await connection.collection('bookings').countDocuments()).toBe(0);
  expect(await connection.collection('visits').countDocuments()).toBe(0);
});

test('UC25 rejects multiple services for one pet on online pricing and checkout without changing internal compatibility', async () => {
  const items = [item('home-care'), { ...item('dog-walking'), durationMinutes: 30 }];
  await expect(pricing.basket(owner.userId, { items }, { onlineBooking: true }))
    .rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 422 });
  const legacy = await pricing.basket(owner.userId, { items });
  const body = input(legacy);
  body.visits[1].location = 'OUTDOOR';
  await expect(availability.search(owner, { quoteId: legacy.quoteId, visit: body.visits[0] }))
    .rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 422 });
  const response = await request(app).post('/api/v1/checkout/bookings')
    .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-test-actor', 'owner')
    .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', 'uc25-multi-service').send(body).expect(422);
  expect(response.body.error.code).toBe('VALIDATION_FAILED');
  expect(await connection.collection('bookings').countDocuments()).toBe(0);
  expect(await connection.collection('visits').countDocuments()).toBe(0);
});

test('UC25 website batch saves separate one-pet prices and intents atomically and replays one group', async () => {
  const secondPet = await connection.models.Pet.create({ ownerId: owner.userId, name: 'Synthetic second dog', species: 'DOG',
    breedCode: pet.breedCode, weightKg: 6, traits: [], careNeedsConfirmed: true });
  const q1 = await pricing.basket(owner.userId, { items: [item('home-care', 2)] }, { onlineBooking: true });
  const q2 = await pricing.basket(owner.userId, { items: [{ ...item('home-care', 2), petIds: [String(secondPet._id)] }] }, { onlineBooking: true });
  const bodies = [input(q1), input(q2)];
  const endpoint = '/api/v1/checkout/booking-batches';
  const headers = { Host: 'localhost', Origin: 'http://localhost', 'x-test-actor': 'owner', 'x-csrf-token': 'synthetic-csrf', 'Idempotency-Key': 'website-multi-pet-group' };
  const wrong = { ...bodies[1], careInstructionsConsent: { ...bodies[1].careInstructionsConsent, petVersion: 999 } };
  const rejected = await request(app).post(endpoint).set(headers).send({ bookings: [bodies[0], wrong] }).expect(409);
  expect(rejected.body.error).toMatchObject({ code: 'CARE_INSTRUCTIONS_PROFILE_CHANGED', fieldErrors: { batchIndex: 1 } });
  expect(await connection.collection('bookings').countDocuments()).toBe(0);
  expect(await connection.collection('visits').countDocuments()).toBe(0);
  const response = await request(app).post(endpoint).set(headers).send({ bookings: bodies }).expect(201);
  const bookings = response.body.data.bookings;
  expect(bookings.map(row => row.totalVnd)).toEqual([q1.totalVnd, q2.totalVnd]);
  expect(bookings.map(row => row.state)).toEqual(['AWAITING_PAYMENT', 'AWAITING_PAYMENT']);
  expect(bookings.every(row => row.paymentState === 'UNPAID')).toBe(true);
  const ids = bookings.map(row => new mongoose.Types.ObjectId(row.id));
  const visits = await connection.collection('visits').find({ bookingId: { $in: ids } }).toArray();
  expect(visits).toHaveLength(4);
  expect(visits.filter(row => String(row.bookingId) === bookings[0].id).every(row => row.petIds.map(String).join() === String(pet._id))).toBe(true);
  expect(visits.filter(row => String(row.bookingId) === bookings[1].id).every(row => row.petIds.map(String).join() === String(secondPet._id))).toBe(true);
  const intents = await connection.collection('paymentintents').find({ bookingId: { $in: ids } }).toArray();
  expect(intents).toHaveLength(2);
  expect(intents.map(row => row.amountVnd).sort((a, b) => a - b)).toEqual([q1.totalVnd, q2.totalVnd].sort((a, b) => a - b));
  const replay = await request(app).post(endpoint).set(headers).send({ bookings: bodies }).expect(201);
  expect(replay.body.data.bookings.map(row => row.id)).toEqual(bookings.map(row => row.id));
  await request(app).post(endpoint).set(headers).send({ bookings: [...bodies].reverse() }).expect(409);
  expect(await connection.collection('bookings').countDocuments()).toBe(2);
  expect(await connection.collection('visits').countDocuments()).toBe(4);
  await expect(availability.search(owner, { quoteId: q1.quoteId, visit: bodies[0].visits[0] }))
    .rejects.toMatchObject({ code: 'VISIT_SCHEDULE_OVERLAP' });
});

test('different quotes for the same pet cannot reserve overlapping times, including concurrent checkout', async () => {
  const q1 = await quote('home-care', 1), q2 = await quote('home-care', 1);
  const results = await Promise.allSettled([
    checkout.confirm(owner, input(q1), 'cross-booking-race-one'),
    checkout.confirm(owner, input(q2), 'cross-booking-race-two')
  ]);
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(results.find(result => result.status === 'rejected').reason).toMatchObject({ code: 'VISIT_SCHEDULE_OVERLAP', status: 409 });
  expect(await connection.collection('bookings').countDocuments({})).toBe(1);
  expect(await connection.collection('visits').countDocuments({})).toBe(1);
  const next = await pricing.basket(owner.userId, { items: [{ ...item('dog-walking'), durationMinutes: 30 }] });
  const response = await request(app).post('/api/v1/checkout/bookings')
    .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-test-actor', 'owner')
    .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', 'cross-service-conflict')
    .send(input(next, 'OUTDOOR')).expect(409);
  expect(response.body.error).toMatchObject({ code: 'VISIT_SCHEDULE_OVERLAP', fieldErrors: { petName: 'Synthetic dog' } });
  expect(JSON.stringify(response.body)).not.toContain('Synthetic private address');
});

test('adjacent visits, different pets and cancelled reservations do not falsely conflict', async () => {
  const q1 = await quote('home-care', 1), body1 = input(q1);
  const first = await checkout.confirm(owner, body1, 'adjacent-booking-first');
  const q2 = await quote('home-care', 1), body2 = input(q2);
  body2.visits[0].startAt = new Date(Date.parse(body1.visits[0].startAt) + 3600000).toISOString();
  await checkout.confirm(owner, body2, 'adjacent-booking-second');
  const otherPet = await connection.models.Pet.create({ ownerId: owner.userId, name: 'Synthetic second pet', species: 'DOG',
    breedCode: pet.breedCode, weightKg: 4, traits: [], careNeedsConfirmed: true });
  const q3 = await pricing.basket(owner.userId, { items: [{ ...item('home-care'), petIds: [String(otherPet._id)] }] });
  await checkout.confirm(owner, input(q3), 'different-pet-same-time');
  await connection.collection('visits').updateMany({ bookingId: new mongoose.Types.ObjectId(first.id) }, { $set: { state: 'CANCELLED' } });
  const q4 = await quote('home-care', 1);
  await checkout.confirm(owner, input(q4), 'cancelled-slot-is-free');
  expect(await connection.collection('bookings').countDocuments({})).toBe(4);
});

async function employeeForCheckout(sitterId, serviceId) {
  const staffId = oid(), id = String(sitterId);
  await connection.collection('aisitterprofiles').updateOne({ userId: sitterId }, { $set: { userId: sitterId, active: true,
    serviceIds: [new mongoose.Types.ObjectId(serviceId)], species: ['DOG'], allowedTraits: [], maxWeightKg: 25, maxPets: 3, dayOffDates: [] } }, { upsert: true });
  await scheduling.payroll.EmploymentContract.create({ employeeId: sitterId, version: 1, employmentType: 'PART_TIME', salaryBasis: 'GROSS',
    monthlyBaseVnd: 3000000, payCycle: 'MONTHLY', weeklyMinutes: 1200, signedAt: new Date('2026-10-01'), effectiveAt: new Date('2026-10-01'),
    contractReference: 'synthetic-contract-'+id, workplaceRegion: 1, workplaceReference: 'Synthetic workplace', verifiedBy: staffId, recordedAt: at });
  const windows = Array.from({ length: 7 }, (_, index) => ({ weekday: index+1, startLocalTime: '08:00', endLocalTime: '18:00' }));
  await scheduling.models.EmployeeAvailability.create({ _id: id, areas: ['DISTRICT_HAI_BA_TRUNG'], state: 'ACTIVE', dayOffDates: [], workingWindows: windows, version: 1 });
  await scheduling.models.EmployeeAvailabilityRevision.create({ sitterId: id, effectiveFrom: '2026-10-01', version: 1, workingWindows: windows });
}

test.each(['ADMIN', 'STAFF', 'PET_SITTER'])('checkout service rejects retained Customer membership for %s before reading a quote', async role => {
  await expect(checkout.confirm({ ...owner, roles: ['CUSTOMER', role] }, {}, 'synthetic-denied-checkout'))
    .rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
  for (const path of ['/options', '/bookings/aaaaaaaaaaaaaaaaaaaaaaaa']) {
    const response = await request(app).get('/api/v1/checkout' + path).set('x-test-actor', role).expect(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
  }
  await request(app).get('/api/v1/checkout/options').set('x-test-actor', 'mixed-' + role).expect(401);
  const response = await request(app).post('/api/v1/checkout/bookings').set('x-test-actor', role)
    .set('Origin', 'http://127.0.0.1:5188').set('X-CSRF-Token', 'synthetic-csrf').send({}).expect(403);
  expect(response.body.error.code).toBe('FORBIDDEN');
});

test('confirms one immutable booking for concurrent identical retries and preserves exact post-combo commission', async () => {
  const q = await pricing.basket(owner.userId, { items: [item('pet-bathing', 3), item('home-care', 3)] });
  const body = input(q); body.visits.slice(0, 3).forEach(row => { row.location = 'FACILITY'; delete row.addressId; });
  const results = await Promise.all([checkout.confirm(owner, body, 'checkout-concurrent-001'), checkout.confirm(owner, body, 'checkout-concurrent-001')]);
  expect(results[0]).toEqual(results[1]); expect(results[0]).toMatchObject({ totalVnd: 620400, state: 'AWAITING_PAYMENT', paymentMode: 'PREPAY' });
  const booking = await connection.collection('bookings').findOne({ _id: new mongoose.Types.ObjectId(results[0].id) });
  expect(booking.paymentDeadlineAt.getTime() - booking.createdAt.getTime()).toBe(15 * 60000);
  expect(await connection.collection('bookings').countDocuments({ quoteId: booking.quoteId })).toBe(1);
  const notifications = await connection.models.Notification.find({ eventId: `booking:${booking._id}` }).lean();
  expect(notifications).toHaveLength(1);
  expect(notifications[0]).toMatchObject({ recipientId: owner.userId, role: 'CUSTOMER', eventType: 'BOOKING_CREATED', deepLink: '/account/bookings' });
  const visits = await connection.collection('visits').find({ bookingId: booking._id }).sort({ sequence: 1 }).toArray();
  expect(visits.map(row => row.snapshots.employeeServiceNetVnd)).toEqual([94000, 94000, 94000, 112800, 112800, 112800]);
  expect(visits.every(row => row.sitterId === null && row.state === 'SCHEDULED')).toBe(true);
  expect(visits[3].snapshots.point).toEqual({ type: 'Point', coordinates: [105.85, 21.02] });
  expect(visits[0].snapshots.point).toBeUndefined();
  expect(booking.paymentSnapshot).toEqual({ amountVnd: 620400, currency: 'VND' });
  await expect(checkout.confirm(owner, body, 'checkout-another-key')).rejects.toMatchObject({ code: 'QUOTE_ALREADY_USED' });
  await expect(checkout.read(other, results[0].id)).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
});

test('ST-BKG-01 applies the approved booking-day tier discount and allocates every paid visit exactly', async () => {
  const db = connection.db;
  const tiers = db.collection('customer_tiers'), policies = db.collection('customer_tier_policies');
  await tiers.updateOne({ _id: new mongoose.Types.ObjectId(owner.userId) }, { $set: { tier: 'SILVER' } }, { upsert: true });
  await policies.updateOne({ _id: 'current' }, { $set: {
    version: 1, state: 'APPROVED', approvedAt: new Date(at.getTime() - 1000),
    approvedBy: 'synthetic-reviewer', approvalReference: 'synthetic-tier-policy',
    discountsBps: { MEMBER: 0, SILVER: 300, GOLD: 500 }
  } }, { upsert: true });
  try {
    const q = await quote('home-care', 3);
    expect(q.tier).toMatchObject({ code: 'SILVER', discountBps: 300, policyVersion: 1 });
    expect(q.orderFeeVnd).toBe(0);
    expect(q.tierDiscountVnd).toBe(Math.floor(q.subtotalVnd * 300 / 10000));
    expect(q.totalVnd).toBe(q.subtotalVnd - q.tierDiscountVnd);
    const booking = await checkout.confirm(owner, input(q), 'tier-booking-silver-001');
    const saved = await connection.collection('bookings').findOne({ _id: new mongoose.Types.ObjectId(booking.id) });
    const visits = saved.checkoutSnapshot.customerVisits;
    expect(visits.reduce((sum, visit) => sum + visit.snapshots.tierDiscountVnd, 0)).toBe(q.tierDiscountVnd);
    expect(visits.reduce((sum, visit) => sum + visit.snapshots.employeeServiceNetVnd, 0)).toBe(q.totalVnd);
    expect(saved.paymentSnapshot.amountVnd).toBe(q.totalVnd);
    const detail = await checkout.read(owner, booking.id);
    expect(detail.details.price).toMatchObject({
      tierCode: 'SILVER', tierDiscountVnd: q.tierDiscountVnd, totalVnd: q.totalVnd
    });
    await tiers.updateOne({ _id: new mongoose.Types.ObjectId(owner.userId) }, { $set: { tier: 'GOLD' } });
    expect((await checkout.read(owner, booking.id)).details.price.tierCode).toBe('SILVER');
  } finally {
    await tiers.deleteOne({ _id: new mongoose.Types.ObjectId(owner.userId) });
    await policies.deleteOne({ _id: 'current' });
  }
});

test('binds advisory selection to owned current match and immutable care snapshot without exposing care to checkout views', async () => {
  const sitterId = oid();
  await connection.collection('users').insertOne({ _id: sitterId, state: 'ACTIVE', roles: ['PET_SITTER'] });
  await connection.collection('sitterpublicprofiles').insertOne({ userId: sitterId, state: 'APPROVED' });
  await connection.collection('sitterstatuses').insertOne({ userId: sitterId, status: 'ACTIVE' });
  await employeeForCheckout(sitterId, item('home-care').serviceId);
  await connection.collection('visits').insertOne({
    _id: oid(), customerId: new mongoose.Types.ObjectId(owner.userId), sitterId, petIds: [pet._id], state: 'COMPLETED',
    startAt: new Date(at.getTime() - 86400000), endAt: new Date(at.getTime() - 82800000),
    snapshots: { pets: [{ id: String(pet._id), name: pet.name }] }
  });
  await connection.models.Pet.updateOne({ _id: pet._id }, { $set: { ageMonths: 12, careProfile: { allergies: { status: 'UNKNOWN' } } } });
  await connection.models.CustomerAddress.updateOne({ _id: address._id }, { $set: { privateAccessNotes: 'Synthetic secret entry' } });
  const currentPet = await connection.models.Pet.findById(pet._id).lean(), q = await quote('home-care', 1), body = input(q);
  const [match] = await connection.models.DecisionSnapshot.create([{ ownerId: owner.userId, kind: 'MATCH', requestHash: 'synthetic-match',
    expiresAt: new Date(at.getTime() + 300000), snapshot: { input: { serviceId: item('home-care').serviceId, petIds: [String(pet._id)], addressId: String(address._id),
      startAt: body.visits[0].startAt, endAt: new Date(Date.parse(body.visits[0].startAt) + 3600000).toISOString() },
    result: { featureVersion: 'PWC_MATCH_FEATURES_V1', capturedAt: at.toISOString(), candidates: [{ sitterId: String(sitterId), breakdown: ['fit', 'travel', 'quality', 'reliability', 'workload'].map(key => ({ key, normalized: 0.7 })) }] }, petVersions: [{ id: pet._id, version: currentPet.version }], addressVersion: address.version } }]);
  body.visits[0].requestedSitterId = String(sitterId); body.visits[0].matchId = String(match._id);
  await connection.models.DecisionSnapshot.updateOne({ _id: match._id }, { $set: { ownerId: other.userId } });
  await expect(checkout.confirm(owner, body, 'match-foreign')).rejects.toMatchObject({ code: 'MATCH_EXPIRED' });
  await connection.models.DecisionSnapshot.updateOne({ _id: match._id }, { $set: { ownerId: owner.userId, expiresAt: new Date(at.getTime() - 1) } });
  await expect(checkout.confirm(owner, body, 'match-expired')).rejects.toMatchObject({ code: 'MATCH_EXPIRED' });
  await connection.models.DecisionSnapshot.updateOne({ _id: match._id }, { $set: { expiresAt: new Date(at.getTime() + 300000), 'snapshot.addressVersion': 999 } });
  await expect(checkout.confirm(owner, body, 'match-address-changed')).rejects.toMatchObject({ code: 'MATCH_CHANGED' });
  await connection.models.DecisionSnapshot.updateOne({ _id: match._id }, { $set: { 'snapshot.addressVersion': address.version } });
  const changed = globalThis.structuredClone(body); changed.visits[0].startAt = new Date(Date.parse(body.visits[0].startAt) + 60000).toISOString();
  await expect(checkout.confirm(owner, changed, 'match-time-changed')).rejects.toMatchObject({ code: 'MATCH_CHANGED' });
  const result = await checkout.confirm(owner, body, 'match-valid-selection');
  const visit = await connection.collection('visits').findOne({ bookingId: new mongoose.Types.ObjectId(result.id) });
  expect(visit).toMatchObject({ requestedSitterId: sitterId, recommendationRef: { matchId: String(match._id), advisory: true },
    snapshots: { care: { schemaVersion: 1, privateAccessNotes: 'Synthetic secret entry', pets: [{ ageMonths: 12, careProfile: { allergies: { status: 'UNKNOWN' } } }] } } });
  expect(JSON.stringify(result)).not.toContain('Synthetic secret entry');
  await connection.models.Pet.updateOne({ _id: pet._id }, { $set: { careProfile: { allergies: { status: 'KNOWN', value: 'Changed later' } } } });
  expect(visit.snapshots.care.pets[0].careProfile.allergies.status).toBe('UNKNOWN');
  expect(visit.recommendationRef.featureSnapshot.candidates[0].features).toMatchObject({ fit: 0.7, travel: 0.7 });
  expect(await checkout.confirm(owner, body, 'match-valid-selection')).toEqual(result);
  const another = await quote('home-care', 1);
  await expect(checkout.confirm(owner, { ...body, quoteId: another.quoteId }, 'match-another-quote')).rejects.toMatchObject({ code: 'MATCH_ALREADY_USED' });
});

test('ST-BKG-21 / GBR-12: preferred sitter lists only sitters who cared for chosen pets, blocks strangers, and allows booking busy preferred sitter', async () => {
  const previousSitterId = oid(), strangerSitterId = oid();
  await connection.collection('users').insertMany([
    { _id: previousSitterId, displayName: 'Synthetic previous sitter', state: 'ACTIVE', roles: ['PET_SITTER'] },
    { _id: strangerSitterId, displayName: 'Synthetic stranger sitter', state: 'ACTIVE', roles: ['PET_SITTER'] }
  ]);
  await connection.collection('sitterpublicprofiles').insertMany([
    { userId: previousSitterId, state: 'APPROVED' },
    { userId: strangerSitterId, state: 'APPROVED' }
  ]);
  await connection.collection('sitterstatuses').insertMany([
    { userId: previousSitterId, status: 'ACTIVE' },
    { userId: strangerSitterId, status: 'ACTIVE' }
  ]);
  await employeeForCheckout(previousSitterId, item('home-care').serviceId);
  await employeeForCheckout(strangerSitterId, item('home-care').serviceId);
  await connection.collection('visits').insertOne({
    _id: oid(), customerId: new mongoose.Types.ObjectId(owner.userId), sitterId: previousSitterId, petIds: [pet._id], state: 'COMPLETED',
    startAt: new Date(at.getTime() - 172800000), endAt: new Date(at.getTime() - 169200000),
    snapshots: { pets: [{ id: String(pet._id), name: pet.name }] }
  });

  const q = await quote('home-care', 1), body = input(q), visit = body.visits[0];
  const result = await availability.search(owner, { quoteId: q.quoteId, visit });
  expect(result.sitters).toContainEqual(expect.objectContaining({ id: String(previousSitterId), displayName: 'Synthetic previous sitter', eligible: true }));
  expect(result.sitters.map(row => row.id)).not.toContain(String(strangerSitterId));
  await expect(availability.search(other, { quoteId: q.quoteId, visit })).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });

  // Stranger sitter is rejected at checkout even if called directly via API (GBR-12).
  await expect(
    checkout.confirm(owner, { ...body, visits: [{ ...visit, bookingMode: 'DIRECT', requestedSitterId: String(strangerSitterId) }] }, 'directed-stranger-blocked')
  ).rejects.toMatchObject({ code: 'PREFERRED_SITTER_HISTORY_REQUIRED', status: 409 });

  // Previous sitter becomes busy: availability flags ineligible for MSG162, yet "Book anyway" succeeds with requestedSitterId preserved.
  await connection.collection('visits').insertOne({ _id: oid(), sitterId: previousSitterId, state: 'ASSIGNED', startAt: new Date(visit.startAt),
    endAt: new Date(Date.parse(visit.startAt) + 3600000), location: 'HOME', addressId: address._id, snapshots: { point: address.point } });
  const unavailable = await availability.search(owner, { quoteId: q.quoteId, visit });
  expect(unavailable.sitters).toContainEqual(expect.objectContaining({ id: String(previousSitterId), eligible: false, unavailableReason: 'SLOT_UNAVAILABLE' }));
  await connection.collection('aisitterprofiles').updateOne({ userId: previousSitterId }, { $set: { active: false } });
  await expect(checkout.confirm(owner, { ...body, visits: [{ ...visit, bookingMode: 'DIRECT', requestedSitterId: String(previousSitterId) }] }, 'directed-capability-lost'))
    .rejects.toMatchObject({ code: 'SERVICE_CAPABILITY_REQUIRED', status: 409 });
  await connection.collection('aisitterprofiles').updateOne({ userId: previousSitterId }, { $set: { active: true } });
  const directedVisit = { ...visit, bookingMode: 'DIRECT', requestedSitterId: String(previousSitterId) };
  await expect(checkout.confirm(owner, { ...body, visits: [directedVisit] }, 'directed-no-consent'))
    .rejects.toMatchObject({ code: 'SITTER_AVAILABILITY_CONSENT_REQUIRED', status: 409,
      details: { lineFields: { 0: { acceptUnavailableSitter: 'SLOT_UNAVAILABLE' } } } });
  const booked = await checkout.confirm(owner, { ...body, visits: [{ ...directedVisit, acceptUnavailableSitter: true }] }, 'directed-book-anyway');
  expect(booked.state).toBe('AWAITING_PAYMENT');
  expect(booked.visits[0].requestedSitterId).toBe(String(previousSitterId));
});

test('system checkout preserves advisory candidate order without directing an employee', async () => {
  const q = await quote('home-care', 1), body = input(q), candidates = [String(oid()), String(oid())];
  const currentPet = await connection.models.Pet.findById(pet._id).lean();
  const [match] = await connection.models.DecisionSnapshot.create([{ ownerId: owner.userId, kind: 'MATCH', requestHash: 'synthetic-system-match',
    expiresAt: new Date(at.getTime() + 300000), snapshot: { input: { serviceId: item('home-care').serviceId, petIds: [String(pet._id)], addressId: String(address._id),
      startAt: body.visits[0].startAt, endAt: new Date(Date.parse(body.visits[0].startAt) + 3600000).toISOString() },
    result: { candidates: candidates.map(sitterId => ({ sitterId })) }, petVersions: [{ id: pet._id, version: currentPet.version }], addressVersion: address.version } }]);
  body.visits[0] = { ...body.visits[0], bookingMode: 'SYSTEM', matchId: String(match._id) };
  const result = await checkout.confirm(owner, body, 'system-with-match');
  const visit = await connection.collection('visits').findOne({ bookingId: new mongoose.Types.ObjectId(result.id) });
  expect(visit).toMatchObject({ bookingMode: 'SYSTEM', requestedSitterId: null, sitterId: null,
    recommendationRef: { matchId: String(match._id), candidateIds: candidates, advisory: true } });
});

test('availability endpoint requires session and CSRF and never caches private results', async () => {
  const q = await quote('home-care', 1), body = { quoteId: q.quoteId, visit: input(q).visits[0] };
  const anonymous = await request(app).post('/api/v1/checkout/availability').send(body).expect(401);
  expect(anonymous.headers['cache-control']).toContain('no-store');
  await request(app).post('/api/v1/checkout/availability').set('x-test-actor', 'owner').send(body).expect(403);
  const disabled = await request(app).post('/api/v1/checkout/availability').set('Host', 'localhost').set('Origin', 'http://localhost')
    .set('x-test-actor', 'owner').set('x-csrf-token', 'synthetic-csrf').send(body).expect(503);
  expect(disabled.body.error.code).toBe('SCHEDULING_UNAVAILABLE');
  expect(disabled.headers['cache-control']).toContain('no-store');
});

test('online checkout refuses an owned address reserved for counter bookings', async () => {
  const q = await quote('home-care', 1);
  const hidden = await connection.models.CustomerAddress.create({
    ownerId: owner.userId, label: 'Synthetic counter address', location: 'Synthetic counter location',
    areaCode: address.areaCode, point: { type: 'Point', coordinates: [105.85, 21.02] },
    pointConfirmedAt: at, version: 0, profileHidden: true, createdChannel: 'COUNTER'
  });
  const body = input(q);
  body.visits[0].addressId = String(hidden._id);
  const before = await connection.collection('bookings').countDocuments();
  await expect(checkout.confirm(owner, body, 'online-counter-address-001'))
    .rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
  expect(await connection.collection('bookings').countDocuments()).toBe(before);
});

test('rejects changed price/policy/pets, expired quote, missing consent, overlap and foreign address without writing orders', async () => {
  const q = await quote(), body = input(q), before = await connection.collection('bookings').countDocuments();
  const notificationsBefore = await connection.models.Notification.countDocuments();
  await expect(checkout.confirm(owner, { ...body, acceptServicePolicies: false }, 'checkout-no-consent')).rejects.toMatchObject({ code: 'SERVICE_POLICY_CONSENT_REQUIRED' });
  await expect(checkout.confirm(other, body, 'checkout-foreign-quote')).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
  await expect(checkout.confirm(owner, { ...body, visits: body.visits.map(row => ({ ...row, addressId: String(oid()) })) }, 'checkout-foreign-address')).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
  await expect(checkout.confirm(owner, { ...body, visits: body.visits.map(row => ({ ...row, startAt: body.visits[0].startAt })) }, 'checkout-overlap')).rejects.toMatchObject({ code: 'VISIT_SCHEDULE_OVERLAP',
    details: { lineFields: { 1: { startAt: 'VISIT_SCHEDULE_OVERLAP' } } } });
  await connection.models.Pet.updateOne({ _id: pet._id }, { $inc: { version: 1 } });
  await expect(checkout.confirm(owner, body, 'checkout-pet-change')).rejects.toMatchObject({ code: 'QUOTE_CHANGED' });
  const fresh = await quote();
  await connection.models.DecisionSnapshot.updateOne({ _id: fresh.quoteId }, { $set: { expiresAt: new Date(at.getTime() - 1) } });
  await expect(checkout.confirm(owner, input(fresh), 'checkout-expired-quote')).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
  const oldPolicy = await quote();
  const current = await connection.models.ServicePolicyVersion.findOne({ serviceId: item('home-care').serviceId }).lean();
  const fields = { ...current }; delete fields._id;
  await connection.models.ServicePolicyVersion.create({ ...fields, version: current.version + 1, effectiveAt: at, title: 'Synthetic new conditions' });
  await expect(checkout.confirm(owner, input(oldPolicy), 'checkout-changed-policy')).rejects.toMatchObject({ code: 'QUOTE_CHANGED' });
  expect(await connection.collection('bookings').countDocuments()).toBe(before);
  expect(await connection.models.Notification.countDocuments()).toBe(notificationsBefore);
});

test('single visit also requires prepaid payOS before dispatch; guarded HTTP endpoints enforce session and CSRF', async () => {
  const q = await quote('home-care', 1), body = input(q);
  const path = '/api/v1/checkout/bookings';
  const confirm = payload => request(app).post(path).set('Host', 'localhost').set('Origin', 'http://localhost')
    .set('x-test-actor', 'owner').set('x-csrf-token', 'synthetic-csrf')
    .set('Idempotency-Key', 'checkout-postpay-001').send(payload);
  const result = (await confirm(body).expect(201)).body.data;
  expect(result).toMatchObject({ state: 'AWAITING_PAYMENT', paymentMode: 'PREPAY', paymentState: 'UNPAID', totalVnd: q.totalVnd });
  expect((await confirm(body).expect(201)).body.data).toEqual(result);
  const later = new Date(Date.parse(body.visits[0].startAt) + 3600000).toISOString();
  const conflict = await confirm({ ...body, visits: [{ ...body.visits[0], startAt: later }] }).expect(409);
  expect(conflict.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  const detail = `${path}/${result.id}`;
  await request(app).get(detail).expect(401);
  await request(app).get(detail).set('x-test-actor', 'other').expect(404)
    .expect(({ body: denied }) => expect(denied.error.code).toBe('RESOURCE_NOT_FOUND'));
  await request(app).post(path).set('x-test-actor', 'owner').send(body).expect(403);
  const read = await request(app).get(detail).set('x-test-actor', 'owner').expect(200).expect('Cache-Control', 'private, no-store');
  expect(read.body.data).toMatchObject(result);
  expect(read.body.data.details.price).toMatchObject({ visitCount: 1, totalVnd: q.totalVnd });
  const bookingId = new mongoose.Types.ObjectId(result.id);
  expect(await connection.collection('bookings').countDocuments()).toBe(1);
  expect(await connection.collection('paymentintents').countDocuments({ bookingId })).toBe(1);
  const savedVisits = await connection.collection('visits').find({ bookingId }).toArray();
  expect(savedVisits).toHaveLength(1);
  expect(savedVisits[0].startAt.toISOString()).toBe(body.visits[0].startAt);
});

test('provider link is created once from server amount and replayed without authorizing payment from browser redirects', async () => {
  const q = await quote(), booking = await checkout.confirm(owner, input(q), 'checkout-provider-001'); provider.createPaymentLink.mockClear();
  const first = await checkout.paymentLink(owner, booking.id, 'payment-link-stable');
  expect(await checkout.paymentLink(owner, booking.id, 'payment-link-stable')).toEqual(first);
  expect(provider.createPaymentLink).toHaveBeenCalledTimes(1);
  expect(provider.createPaymentLink.mock.calls[0][0]).toMatchObject({ amount: q.totalVnd, description: 'PAWWORLD',
    returnUrl: `http://127.0.0.1:5188/account/bookings/${booking.id}?view=payment&payment=returned`,
    cancelUrl: `http://127.0.0.1:5188/account/bookings/${booking.id}?view=payment&payment=cancelled` });
  expect((await checkout.read(owner, booking.id)).paymentState).toBe('UNPAID');
  const finance = createBookingFinanceSourceService({ connection });
  const repository = createMongoPaymentWebhookRepository({ connection, finance });
  const webhook = createPayosPaymentWebhookService({ provider: { verifyWebhook: value => value }, repository, clock: () => at });
  const intent = await connection.collection('paymentintents').findOne({ bookingId: new mongoose.Types.ObjectId(booking.id) });
  const receipt = { orderCode: Number(intent.providerReference), reference: 'synthetic-checkout-bank', amount: intent.amountVnd, currency: 'VND', code: '00', paymentLinkId: 'synthetic-provider-link' };
  expect(await webhook.handleWebhook(receipt)).toMatchObject({ status: 'PAYMENT_VERIFIED' });
  expect((await checkout.read(owner, booking.id)).state).toBe('DISPATCH_PENDING');
});

test('approved zero-fee handling policy repairs quoting and automatically plans dispatch without assigning work', async () => {
  const targetService = services.find(service => service.code === 'dog-walking');
  const policyModel = connection.models.PricingPolicy;
  const original = await policyModel.findOne({ serviceId: targetService._id }).sort({ version: -1 }).lean();
  await policyModel.updateOne({ _id: original._id }, { $pull: { rules: { code: 'leash-handling' } } });
  const ownPet = await connection.models.Pet.create({ ownerId: owner.userId, name: 'Synthetic handling dog', species: 'DOG',
    breedCode: pet.breedCode, weightKg: 15, traits: ['leash-handling'], careNeedsConfirmed: true });
  const selections = { items: [{ serviceId: String(targetService._id), petIds: [String(ownPet._id)], durationMinutes: 30, visitCount: 1 }] };
  await expect(pricing.basket(owner.userId, selections)).rejects.toMatchObject({ code: 'PRICING_REVIEW_REQUIRED' });
  const policyClock = () => at.getTime() - 1000;
  expect(await applyLeashHandlingDecision({ connection, clock: policyClock })).toMatchObject({ state: 'DRY_RUN', changed: 1 });
  expect((await policyModel.findById(original._id).lean()).rules.some(rule => rule.code === 'leash-handling')).toBe(false);
  expect(await applyLeashHandlingDecision({ connection, apply: true, clock: policyClock })).toMatchObject({ state: 'APPLIED', changed: 1 });
  expect(await applyLeashHandlingDecision({ connection, apply: true, clock: policyClock })).toMatchObject({ changed: 0 });
  const q = await pricing.basket(owner.userId, selections), request = input(q, 'OUTDOOR');
  const booked = await checkout.confirm(owner, request, 'handled-dog-booking');
  expect(await checkout.confirm(owner, request, 'handled-dog-booking')).toEqual(booked);
  const staff = { userId: String(oid()), roles: ['STAFF'], state: 'ACTIVE' };
  const plans = createBookingCarePlanService({ connection, clock: () => at.getTime() });
  expect((await plans.list(staff)).items.some(row => row.id === booked.id)).toBe(false);
  const dispatch = createEmployeeDispatchService({ repository: scheduling, clock: () => at.getTime() });
  const saved = await connection.collection('bookings').findOne({ _id: new mongoose.Types.ObjectId(booked.id) });
  expect(saved).toMatchObject({ carePlanState: 'APPROVED', carePlanSnapshot: { source: 'SYSTEM_CHECKOUT', approvedBy: 'SYSTEM_DISPATCH' } });
  expect((await dispatch.queue(staff)).items.some(row => row.bookingId === booked.id)).toBe(false);
  expect(await connection.collection('visits').countDocuments({ bookingId: new mongoose.Types.ObjectId(booked.id), sitterId: { $ne: null } })).toBe(0);
  await connection.models.Pet.updateOne({ _id: ownPet._id }, { $set: { traits: ['unapproved-care-need'] } });
  await expect(pricing.basket(owner.userId, selections)).rejects.toMatchObject({ code: 'PRICING_REVIEW_REQUIRED' });
});

test.each([false, true])('PWC-UT-002 late callback reconciles without reviving slots (JOB-03 ran: %s)', async workerRan => {
  const q = await quote('home-care', 1);
  const booked = await checkout.confirm(owner, input(q), `defect-002-booking-${workerRan}`);
  const bookingId = new mongoose.Types.ObjectId(booked.id);
  const intent = await connection.collection('paymentintents').findOne({ bookingId });
  let replacement;
  if (workerRan) {
    const worker = createBookingPaymentExpiryService({ connection, provider: { getPaymentLink: jest.fn() },
      clock: () => +intent.expiresAt + 1000 });
    expect(await worker.runBatch()).toMatchObject({ expired: 1 });
    replacement = await checkout.confirm(owner, input(await quote('home-care', 1)), 'replacement-after-job03');
  }
  const beforeIntent = await connection.collection('paymentintents').findOne({ _id: intent._id });
  const beforeVisits = await connection.collection('visits').find({ bookingId }).sort({ _id: 1 }).toArray();
  const finance = createBookingFinanceSourceService({ connection });
  const repository = createMongoPaymentWebhookRepository({ connection, finance });
  const webhook = createPayosPaymentWebhookService({ provider: { verifyWebhook: data => data }, repository,
    clock: () => new Date(+intent.expiresAt + 120000) });
  const receipt = { orderCode: Number(intent.providerReference), reference: `synthetic-paying-before-deadline-${workerRan}`,
    amount: workerRan ? intent.amountVnd : intent.amountVnd - 1000,
    currency: 'VND', code: '00', transactionDateTime: new Date(+intent.expiresAt - 300000).toISOString() };

  const outcomes = await Promise.all([
    webhook.handleWebhook(receipt),
    webhook.handleWebhook({ ...receipt, transactionDateTime: new Date(+intent.expiresAt + 1000).toISOString() })
  ]);
  expect(outcomes).toEqual(expect.arrayContaining([
    { status: 'RECONCILIATION_REQUIRED', reason: 'INTENT_EXPIRED' }, { status: 'DUPLICATE' }
  ]));
  await expect(webhook.handleWebhook(receipt)).resolves.toEqual({ status: 'DUPLICATE' });
  expect(await connection.collection('payments').countDocuments({ bookingId, state: 'VERIFIED' })).toBe(0);
  expect(await connection.collection('payments').countDocuments({ bookingId, state: 'RECONCILIATION_REQUIRED' })).toBe(1);
  const refunds = await connection.collection('refunds').find({ bookingId, sourceType: 'PAYOS_LATE_PAYMENT' }).toArray();
  expect(refunds).toHaveLength(workerRan ? 1 : 0);
  if (workerRan) expect(refunds[0]).toMatchObject({ amountVnd: receipt.amount, state: 'RECORDED', currency: 'VND',
    providerTransactionReference: receipt.reference });
  const afterIntent = await connection.collection('paymentintents').findOne({ _id: intent._id });
  const afterVisits = await connection.collection('visits').find({ bookingId }).sort({ _id: 1 }).toArray();
  expect(afterIntent).toEqual(beforeIntent);
  expect(afterVisits).toEqual(beforeVisits);
  expect(await checkout.read(owner, booked.id)).toMatchObject({ state: workerRan ? 'PAYMENT_EXPIRED' : 'AWAITING_PAYMENT', paymentState: 'UNPAID' });
  expect(await connection.collection('financesourceevents').countDocuments({ bookingId: booked.id, type: 'PaymentVerified' })).toBe(0);
  if (replacement) expect(await checkout.read(owner, replacement.id)).toMatchObject({ state: 'AWAITING_PAYMENT', paymentState: 'UNPAID' });
  else {
    const worker = createBookingPaymentExpiryService({ connection, provider: { getPaymentLink: jest.fn() },
      clock: () => +intent.expiresAt + 180000 });
    expect(await worker.runBatch()).toMatchObject({ expired: 0, deferred: 1 });
  }
});

test('Mongo webhook repository independently rejects a late MARK_PAID decision', async () => {
  const booked = await checkout.confirm(owner, input(await quote('home-care', 1)), 'repository-late-guard');
  const bookingId = new mongoose.Types.ObjectId(booked.id);
  const intent = await connection.collection('paymentintents').findOne({ bookingId });
  const repository = createMongoPaymentWebhookRepository({ connection, finance: createBookingFinanceSourceService({ connection }) });
  const result = await repository.recordWebhookOutcome({ eventId: 'synthetic-late-repository',
    receipt: { receivedAt: new Date(+intent.expiresAt + 1), providerTransactionDateTime: new Date(+intent.expiresAt - 60000).toISOString(),
      providerTransactionReference: 'synthetic-late-repository-bank', providerOrderCode: intent.providerReference,
      providerCode: '00', amountVnd: intent.amountVnd, currency: 'VND' },
    decision: { type: 'MARK_PAID', intentId: String(intent._id), expectedIntentVersion: intent.version } });
  expect(result.status).toBe('RECONCILIATION_REQUIRED');
  expect(await connection.collection('paymentintents').findOne({ _id: intent._id })).toEqual(intent);
  expect(await checkout.read(owner, booked.id)).toMatchObject({ state: 'AWAITING_PAYMENT', paymentState: 'UNPAID' });
  expect(await connection.collection('payments').countDocuments({ bookingId, state: 'VERIFIED' })).toBe(0);
});

test('PWC-UT-003 a failed attempt keeps the booking unpaid and retries with a new provider reference', async () => {
  const q = await quote('home-care', 1);
  const booked = await checkout.confirm(owner, input(q), 'defect-003-booking');
  const bookingId = new mongoose.Types.ObjectId(booked.id);
  const intents = connection.collection('paymentintents');
  const intent = await intents.findOne({ bookingId });
  const finance = createBookingFinanceSourceService({ connection });
  const repository = createMongoPaymentWebhookRepository({ connection, finance });
  const webhook = createPayosPaymentWebhookService({ provider: { verifyWebhook: data => data }, repository, clock: () => at });
  const receipt = { orderCode: Number(intent.providerReference), reference: 'synthetic-payment-failed',
    amount: intent.amountVnd, currency: 'VND', code: '99' };

  await expect(webhook.handleWebhook(receipt)).resolves.toEqual({ status: 'PAYMENT_FAILED' });
  await expect(webhook.handleWebhook(receipt)).resolves.toEqual({ status: 'DUPLICATE' });
  expect(await intents.findOne({ _id: intent._id })).toMatchObject({ state: 'FAILED' });
  expect(await checkout.read(owner, booked.id)).toMatchObject({ state: 'AWAITING_PAYMENT', paymentState: 'UNPAID' });
  expect(await checkout.read(owner, booked.id)).toHaveProperty('paymentAttemptState', 'FAILED');
  expect(await connection.collection('payments').countDocuments({ bookingId })).toBe(0);

  const retryService = createBookingCheckoutService({ connection, clock: () => +at, provider: {
    createPaymentLink: provider.createPaymentLink,
    getPaymentLink: async orderCode => ({ orderCode, amount: intent.amountVnd, amountPaid: 0, providerStatus: 'FAILED' })
  }, webOrigin: 'http://127.0.0.1:5188', facilityAddress: 'Synthetic facility address' });
  await expect(retryService.paymentLink(owner, booked.id, 'defect-003-retry')).resolves.toHaveProperty('checkoutUrl');
  const next = await intents.findOne({ bookingId, state: 'PENDING' });
  expect(next.providerReference).not.toBe(intent.providerReference);
  expect(next.expiresAt).toEqual(intent.expiresAt);
});

test('expired and uncertain provider requests never create another link or revive an unpaid order', async () => {
  const q = await quote(), booking = await checkout.confirm(owner, input(q), 'checkout-uncertain-001');
  provider.createPaymentLink.mockRejectedValueOnce(new Error('Synthetic lost acknowledgement'));
  await expect(checkout.paymentLink(owner, booking.id, 'link-uncertain-001')).rejects.toThrow('Synthetic lost acknowledgement');
  await expect(checkout.paymentLink(owner, booking.id, 'link-uncertain-002')).rejects.toMatchObject({ code: 'PAYMENT_LINK_RECONCILIATION_REQUIRED' });
  const intent = await connection.collection('paymentintents').findOne({ bookingId: new mongoose.Types.ObjectId(booking.id) });
  at = new Date(intent.expiresAt);
  const finance = createBookingFinanceSourceService({ connection }), repository = createMongoPaymentWebhookRepository({ connection, finance });
  const webhook = createPayosPaymentWebhookService({ provider: { verifyWebhook: value => value }, repository, clock: () => at });
  expect(await webhook.handleWebhook({ orderCode: Number(intent.providerReference), reference: 'synthetic-late-bank', amount: intent.amountVnd, currency: 'VND', code: '00' }))
    .toMatchObject({ status: 'RECONCILIATION_REQUIRED', reason: 'INTENT_EXPIRED' });
  // R3 GBR-18: late delivery alone cannot expire a still-held booking.
  expect((await checkout.read(owner, booking.id)).state).toBe('AWAITING_PAYMENT');
  expect(await connection.collection('refunds').countDocuments({ bookingId: intent.bookingId })).toBe(0);
  await expect(checkout.paymentLink(owner, booking.id, 'link-expired-001')).rejects.toMatchObject({ code: 'INVALID_STATE' });
});

test('GBR-18 replaces a cancelled unpaid payOS link while booking is within its 15-minute window', async () => {
  const q = await quote(), booking = await checkout.confirm(owner, input(q), 'checkout-cancelled-link');
  const initial = await checkout.paymentLink(owner, booking.id, 'link-cancelled-first');
  expect(initial.checkoutUrl).toContain('pay.payos.vn');
  const original = await connection.collection('paymentintents').findOne({ bookingId: new mongoose.Types.ObjectId(booking.id) });
  const recoverable = createBookingCheckoutService({ connection, clock: () => at.getTime(), provider: {
    createPaymentLink: provider.createPaymentLink,
    getPaymentLink: async orderCode => ({ orderCode, amount: original.amountVnd, amountPaid: 0,
      amountRemaining: original.amountVnd, providerStatus: 'CANCELLED' })
  }, webOrigin: 'http://127.0.0.1:5188', facilityAddress: 'Synthetic facility address' });
  const fresh = await recoverable.paymentLink(owner, booking.id, 'link-cancelled-next');
  expect(fresh.checkoutUrl).toContain('pay.payos.vn');
  expect(await connection.collection('paymentintents').countDocuments({ bookingId: original.bookingId })).toBe(2);
  expect((await connection.collection('paymentintents').findOne({ _id: original._id })).state).toBe('CANCELLED');
  const next = await connection.collection('paymentintents').findOne({ bookingId: original.bookingId, state: 'PENDING' });
  expect(next.providerReference).not.toBe(original.providerReference);
  expect(next.expiresAt).toEqual(original.expiresAt);
  const replaced = await connection.collection('paymentintents').findOne({ _id: original._id });
  expect(replaced.state).toBe('CANCELLED');
  expect(replaced.providerTerminalStatus).toBe('CANCELLED');
});

test('ST-BKG-17 retries link creation with the original order code after payOS reports it missing', async () => {
  const q = await quote('home-care', 1), booking = await checkout.confirm(owner, input(q), 'recover-creation-error');
  const failed = createBookingCheckoutService({ connection, clock: () => at.getTime(),
    provider: { createPaymentLink: async () => { throw { code: 'PAYOS_TIMEOUT', details: { uncertain: true } }; } },
    webOrigin: 'http://127.0.0.1:5188', facilityAddress: 'Synthetic facility address' });
  await expect(failed.paymentLink(owner, booking.id, 'link-failed-creation'))
    .rejects.toMatchObject({ code: 'PAYOS_TIMEOUT' });
  const id = new mongoose.Types.ObjectId(booking.id);
  const original = await connection.collection('paymentintents').findOne({ bookingId: id, state: 'PENDING' });
  expect(original.linkState).toBe('RECONCILIATION_REQUIRED');
  const recovered = createBookingCheckoutService({ connection, clock: () => at.getTime(),
    provider: {
      getPaymentLink: async () => { throw { code: 'PAYOS_LINK_NOT_FOUND' }; },
      createPaymentLink: provider.createPaymentLink
    }, webOrigin: 'http://127.0.0.1:5188', facilityAddress: 'Synthetic facility address' });
  const next = await recovered.paymentLink(owner, booking.id, 'link-retry-after-missing-code');
  expect(next.checkoutUrl).toContain('https://pay.payos.vn/web/');
  const after = await connection.collection('paymentintents').findOne({ _id: original._id });
  expect(after.providerReference).toBe(original.providerReference);
  expect(after.linkState).toBe('READY');
  expect(after.linkRequestedAt).toBeInstanceOf(Date);
  expect(await connection.collection('paymentintents').countDocuments({ bookingId: id })).toBe(1);
});

test('ST-BKG-17 / JOB-03 keeps in-flight create markers through retry 404 and deadline expiry', async () => {
  const q = await quote('home-care', 1), booking = await checkout.confirm(owner, input(q), 'link-inflight-404-race');
  const bookingId = new mongoose.Types.ObjectId(booking.id);
  let releaseCreate, signalStarted;
  const started = new Promise(resolve => { signalStarted = resolve; });
  const pendingCreate = new Promise(resolve => { releaseCreate = resolve; });
  const lookup = jest.fn(async () => { throw { code: 'PAYOS_LINK_NOT_FOUND' }; });
  const create = jest.fn(async input => {
    signalStarted();
    await pendingCreate;
    return { orderCode: input.orderCode, amount: input.amount, currency: 'VND',
      paymentLinkId: 'synthetic-delayed-link', checkoutUrl: 'https://pay.payos.vn/web/synthetic-delayed-link' };
  });
  const service = createBookingCheckoutService({ connection, clock: () => at.getTime(), provider: {
    getPaymentLink: lookup, createPaymentLink: create
  }, webOrigin: 'http://127.0.0.1:5188', facilityAddress: 'Synthetic facility address' });
  const first = service.paymentLink(owner, booking.id, 'link-first-still-inflight');
  await started;
  const intent = await connection.collection('paymentintents').findOne({ bookingId });
  expect(intent).toMatchObject({ linkState: 'CREATING', state: 'PENDING' });
  expect(intent.linkRequestedAt).toBeInstanceOf(Date);
  try {
    await expect(service.paymentLink(owner, booking.id, 'link-retry-while-inflight'))
      .rejects.toMatchObject({ code: 'COMMAND_PENDING', status: 409 });
    expect(lookup).not.toHaveBeenCalled();
    const during = await connection.collection('paymentintents').findOne({ _id: intent._id });
    expect(during.linkState).toBe('CREATING');
    expect(during.linkRequestedAt).toEqual(intent.linkRequestedAt);
    const result = await createBookingPaymentExpiryService({ connection, provider: { getPaymentLink: lookup },
      clock: () => intent.expiresAt.getTime() + 1000 }).runBatch();
    expect(result).toMatchObject({ expired: 0, deferred: 1 });
    expect((await connection.collection('bookings').findOne({ _id: bookingId })).state).toBe('AWAITING_PAYMENT');
    expect((await connection.collection('paymentintents').findOne({ _id: intent._id })).state).toBe('PENDING');
  } finally {
    releaseCreate();
  }
  const firstResult = await first;
  expect(firstResult.checkoutUrl).toBe('https://pay.payos.vn/web/synthetic-delayed-link');
  expect(create).toHaveBeenCalledTimes(1);
  const completed = await connection.collection('paymentintents').findOne({ _id: intent._id });
  expect(completed.linkState).toBe('READY');
  expect(completed.linkRequestedAt).toEqual(intent.linkRequestedAt);
  expect(completed.checkoutUrl).toBe(firstResult.checkoutUrl);
  expect((await connection.collection('bookings').findOne({ _id: bookingId })).state).toBe('AWAITING_PAYMENT');
});

test('ST-BKG-17 retries a completed failed request only once and retains its prior payOS submission marker', async () => {
  const q = await quote('home-care', 1), booking = await checkout.confirm(owner, input(q), 'link-404-cas-retry');
  const bookingId = new mongoose.Types.ObjectId(booking.id);
  const failed = createBookingCheckoutService({ connection, clock: () => at.getTime(), provider: {
    createPaymentLink: async () => { throw { code: 'PAYOS_TIMEOUT', details: { uncertain: true } }; }
  }, webOrigin: 'http://127.0.0.1:5188', facilityAddress: 'Synthetic facility address' });
  await expect(failed.paymentLink(owner, booking.id, 'initial-failed-creation')).rejects.toMatchObject({ code: 'PAYOS_TIMEOUT' });
  const original = await connection.collection('paymentintents').findOne({ bookingId });
  expect(original.linkState).toBe('RECONCILIATION_REQUIRED');
  expect(original.linkRequestedAt).toBeInstanceOf(Date);
  let release, signalStarted;
  const started = new Promise(resolve => { signalStarted = resolve; });
  const blockedCreate = new Promise(resolve => { release = resolve; });
  const lookup = jest.fn(async () => { throw { code: 'PAYOS_LINK_NOT_FOUND' }; });
  const create = jest.fn(async input => {
    signalStarted();
    await blockedCreate;
    return { orderCode: input.orderCode, amount: input.amount, currency: 'VND',
      paymentLinkId: 'synthetic-retried-link', checkoutUrl: 'https://pay.payos.vn/web/synthetic-retried-link' };
  });
  const recovered = createBookingCheckoutService({ connection, clock: () => at.getTime(), provider: {
    getPaymentLink: lookup, createPaymentLink: create
  }, webOrigin: 'http://127.0.0.1:5188', facilityAddress: 'Synthetic facility address' });
  const firstRetry = recovered.paymentLink(owner, booking.id, 'first-retry-after-404');
  await started;
  try {
    await expect(recovered.paymentLink(owner, booking.id, 'second-retry-after-404'))
      .rejects.toMatchObject({ code: 'COMMAND_PENDING', status: 409 });
    expect(lookup).toHaveBeenCalledTimes(1);
    const during = await connection.collection('paymentintents').findOne({ _id: original._id });
    expect(during.linkState).toBe('CREATING');
    expect(during.linkRequestedAt).toBeInstanceOf(Date);
    const expiry = await createBookingPaymentExpiryService({ connection, provider: { getPaymentLink: lookup },
      clock: () => original.expiresAt.getTime() + 1000 }).runBatch();
    expect(expiry).toMatchObject({ expired: 0, deferred: 1 });
    expect((await connection.collection('bookings').findOne({ _id: bookingId })).state).toBe('AWAITING_PAYMENT');
  } finally {
    release();
  }
  expect((await firstRetry).checkoutUrl).toBe('https://pay.payos.vn/web/synthetic-retried-link');
  expect(create).toHaveBeenCalledTimes(1);
  const saved = await connection.collection('paymentintents').findOne({ _id: original._id });
  expect(saved.linkState).toBe('READY');
  expect(saved.linkRequestedAt).toBeInstanceOf(Date);
  expect(saved.providerReference).toBe(original.providerReference);
  expect(await connection.collection('paymentintents').countDocuments({ bookingId })).toBe(1);
});

test('ST-BKG-14 blocks a new home booking for a handed-back grooming amount still unpaid', async () => {
  const ownerId = new mongoose.Types.ObjectId(owner.userId);
  await connection.db.collection('groomingappointments').insertOne({
    _id: oid(), customerId: ownerId, handedBackAt: new Date(at.getTime() - 24 * 3600000),
    pricing: { totalVnd: 150000 }, payment: { amountVnd: 50000 }
  });
  const q = await quote();
  await expect(checkout.confirm(owner, input(q), 'grooming-debt-block-001'))
    .rejects.toMatchObject({ code: 'GROOMING_PAYMENT_OUTSTANDING' });
  await connection.db.collection('groomingappointments').deleteMany({ customerId: ownerId });
});

test('ST-BKG-14 refuses a home booking at an address outside the open service areas', async () => {
  const q = await quote();
  await connection.collection('customeraddresses').updateOne({ _id: address._id }, { $set: { areaCode: 'SYNTHETIC_CLOSED_AREA' } });
  try {
    await expect(checkout.confirm(owner, input(q), 'closed-area-block-001'))
      .rejects.toMatchObject({ code: 'ADDRESS_OUT_OF_SERVICE_AREA', status: 422 });
    expect(await connection.collection('bookings').countDocuments()).toBe(0);
  } finally {
    await connection.collection('customeraddresses').updateOne({ _id: address._id }, { $set: { areaCode: 'DISTRICT_HAI_BA_TRUNG' } });
  }
});

test('ST-BKG-12 allows 01/12 to 31/12 and rejects 01/12 to 01/01 with MSG20', async () => {
  const q = await quote('home-care', 2);
  const allowed = input(q);
  allowed.visits[0].startAt = '2026-12-01T09:00:00+07:00';
  allowed.visits[1].startAt = '2026-12-31T09:00:00+07:00';
  const created = await checkout.confirm(owner, allowed, 'booking-span-30-days');
  expect(created.id).toBeTruthy();

  const nextQuote = await quote('home-care', 2);
  const rejected = input(nextQuote);
  rejected.visits[0].startAt = '2026-12-01T09:00:00+07:00';
  rejected.visits[1].startAt = '2027-01-01T09:00:00+07:00';
  await expect(checkout.confirm(owner, rejected, 'booking-span-31-days'))
    .rejects.toMatchObject({ code: 'MSG20' });
});

test('ST-BKG-12 enforces the 30-day calendar boundary regardless of time of day', async () => {
  const q = await quote('home-care', 2);
  const allowed = input(q);
  allowed.visits[0].startAt = '2026-12-01T08:00:00+07:00';
  allowed.visits[1].startAt = '2026-12-31T18:00:00+07:00';
  const created = await checkout.confirm(owner, allowed, 'booking-span-30-days-diff-hours');
  expect(created.id).toBeTruthy();

  const nextQuote = await quote('home-care', 2);
  const rejected = input(nextQuote);
  rejected.visits[0].startAt = '2026-12-01T08:00:00+07:00';
  rejected.visits[1].startAt = '2027-01-01T07:00:00+07:00';
  await expect(checkout.confirm(owner, rejected, 'booking-span-31-days-diff-hours'))
    .rejects.toMatchObject({ code: 'MSG20' });
});

test('JOB-03 expires an unpaid booking only after payOS verifies its terminal unpaid state', async () => {
  const q = await quote('home-care', 1);
  const booking = await checkout.confirm(owner, input(q), 'booking-expiry-with-proof');
  const intent = await connection.collection('paymentintents').findOne({ bookingId: new mongoose.Types.ObjectId(booking.id) });
  await connection.collection('paymentintents').updateOne({ _id: intent._id }, { $set: {
    linkState: 'READY', linkRequestedAt: at, paymentLinkId: 'synthetic-link',
    checkoutUrl: 'https://pay.payos.vn/web/synthetic-link'
  } });
  const started = await createBookingPaymentExpiryService({ connection,
    provider: { getPaymentLink: async orderCode => ({ orderCode, amount: intent.amountVnd,
      amountPaid: 0, providerStatus: 'PENDING' }) },
    clock: () => intent.expiresAt.getTime() + 1000 }).runBatch();
  expect(started).toMatchObject({ expired: 0, deferred: expect.any(Number) });
  expect((await checkout.read(owner, booking.id)).state).toBe('AWAITING_PAYMENT');
  const result = await createBookingPaymentExpiryService({ connection,
    provider: { getPaymentLink: async orderCode => ({ orderCode, amount: intent.amountVnd,
      amountPaid: 0, providerStatus: 'EXPIRED' }) },
    clock: () => intent.expiresAt.getTime() + 1000 }).runBatch();
  expect(result.expired).toBe(1);
  expect((await checkout.read(owner, booking.id)).state).toBe('PAYMENT_EXPIRED');
});

test.each([
  [false, -1000], [true, -1000], [false, 1000], [true, 1000]
])('IT-N33 (IT-OVD-02): JOB-03 settles verified API-02 PAID booking once, skips MSG67, and treats late IPN as DUPLICATE (late IPN first: %s, transfer offset: %s)', async (lateFirst, offset) => {
  const suffix = lateFirst + '-' + offset;
  const booked = await checkout.confirm(owner, input(await quote('home-care', 1)), 'job03-paid-' + suffix);
  const bookingId = new mongoose.Types.ObjectId(booked.id);
  await checkout.paymentLink(owner, booked.id, 'job03-paid-link-' + suffix);
  const intent = await connection.collection('paymentintents').findOne({ bookingId });
  const reference = 'job03-actual-bank-reference-' + suffix;
  const lookup = { orderCode: Number(intent.providerReference), amount: intent.amountVnd,
    amountPaid: intent.amountVnd, amountRemaining: 0, providerStatus: 'PAID', paymentLinkId: intent.paymentLinkId,
    paidTransaction: { reference, amountVnd: intent.amountVnd } };
  const repository = createMongoPaymentWebhookRepository({ connection, finance: createBookingFinanceSourceService({ connection }) });
  const clock = () => +intent.expiresAt + 2000;
  const webhook = createPayosPaymentWebhookService({ provider: { verifyWebhook: data => data }, repository, clock: () => new Date(clock()) });
  const receipt = { orderCode: lookup.orderCode, reference, amount: intent.amountVnd,
    currency: 'VND', code: '00', paymentLinkId: intent.paymentLinkId,
    transactionDateTime: new Date(+intent.expiresAt + offset).toISOString() };
  if (lateFirst) {
    expect(await webhook.handleWebhook(receipt)).toMatchObject({
      status: 'RECONCILIATION_REQUIRED', reason: 'INTENT_EXPIRED'
    });
    expect((await checkout.read(owner, booked.id)).state).toBe('AWAITING_PAYMENT');
  }
  const worker = createBookingPaymentExpiryService({ connection, provider: { getPaymentLink: async () => lookup },
    settlePaidBooking: repository.settlePaidBooking, clock });
  const concurrent = createBookingPaymentExpiryService({ connection, provider: { getPaymentLink: async () => lookup },
    settlePaidBooking: repository.settlePaidBooking, clock });
  const runs = await Promise.all([worker.runBatch(), concurrent.runBatch()]);
  expect(runs.reduce((sum, row) => sum + row.settled, 0)).toBe(1);
  expect(runs.reduce((sum, row) => sum + row.expired, 0)).toBe(0);
  expect(await checkout.read(owner, booked.id)).toMatchObject({ state: 'DISPATCH_PENDING', paymentState: 'PAID' });
  expect(await connection.collection('paymentintents').findOne({ _id: intent._id })).toMatchObject({ state: 'PAID' });
  // Late webhook after JOB-03 settlement must be ignored as DUPLICATE, never recording a second payment.
  await expect(webhook.handleWebhook(receipt)).resolves.toEqual({ status: 'DUPLICATE' });
  expect(await worker.runBatch()).toMatchObject({ checked: 0, expired: 0, settled: 0 });
  expect(await connection.collection('payments').countDocuments({ bookingId })).toBe(1);
  expect(await connection.collection('payments').findOne({ bookingId })).toMatchObject({
    state: 'VERIFIED',
    providerTransactionReference: reference,
    receiptMoney: { amountVnd: intent.amountVnd, currency: 'VND' }
  });
  expect(await connection.collection('refunds').countDocuments({ bookingId })).toBe(0);
  expect(await connection.collection('visits').countDocuments({ bookingId, state: 'SCHEDULED' })).toBe(1);
  expect(await connection.collection('financesourceevents').countDocuments({ bookingId: booked.id, type: 'PaymentVerified' })).toBe(1);
  expect(await connection.collection('notifications').countDocuments({
    'metadata.bookingId': booked.id, eventType: 'BOOKING_PAYMENT_EXPIRED'
  })).toBe(0);
});

test.each([
  ['partial', false], ['partial', true], ['excess', false], ['split', false], ['split', true]
])('JOB-03 refunds terminal late receipts exactly once (%s, worker first: %s)', async (kind, workerFirst) => {
  const suffix = kind + '-' + workerFirst;
  const booked = await checkout.confirm(owner, input(await quote('home-care', 1)), 'job03-refund-' + suffix);
  const bookingKey = new mongoose.Types.ObjectId(booked.id);
  await checkout.paymentLink(owner, booked.id, 'job03-refund-link-' + suffix);
  const intent = await connection.collection('paymentintents').findOne({ bookingId: bookingKey });
  const amounts = kind === 'partial' ? [10000] : kind === 'excess' ? [intent.amountVnd + 1000] : [3000, 7000];
  const receiptTotal = amounts.reduce((sum, amount) => sum + amount, 0);
  const clock = () => +intent.expiresAt + 86400000;
  const repository = createMongoPaymentWebhookRepository({ connection, finance: createBookingFinanceSourceService({ connection }) });
  const webhook = createPayosPaymentWebhookService({ provider: { verifyWebhook: data => data }, repository, clock: () => new Date(clock()) });
  const lookup = { orderCode: Number(intent.providerReference), amount: intent.amountVnd, amountPaid: receiptTotal,
    providerStatus: 'CANCELLED', paymentLinkId: intent.paymentLinkId };
  const worker = createBookingPaymentExpiryService({ connection, provider: { getPaymentLink: async () => lookup }, clock });
  if (workerFirst) {
    expect(await worker.runBatch()).toMatchObject({ expired: 0, deferred: 1 });
    expect(await connection.collection('refunds').countDocuments({ bookingId: bookingKey })).toBe(0);
  }
  const receipts = amounts.map((amount, index) => ({ orderCode: lookup.orderCode, reference: 'job03-refund-bank-' + suffix + '-' + index,
    amount, currency: 'VND', code: '00', paymentLinkId: intent.paymentLinkId }));
  for (const receipt of receipts) {
    expect(await webhook.handleWebhook(receipt)).toMatchObject({ status: 'RECONCILIATION_REQUIRED' });
    expect(await webhook.handleWebhook(receipt)).toEqual({ status: 'DUPLICATE' });
  }
  // A mismatched amount or link cannot authorize expiry or a refund.
  for (const inconsistent of [{ ...lookup, amountPaid: receiptTotal + 1 }, { ...lookup, paymentLinkId: 'wrong-link' }]) {
    const rejected = createBookingPaymentExpiryService({ connection, provider: { getPaymentLink: async () => inconsistent }, clock });
    expect(await rejected.runBatch()).toMatchObject({ expired: 0, deferred: 1 });
    expect(await connection.collection('refunds').countDocuments({ bookingId: bookingKey })).toBe(0);
  }
  const concurrent = createBookingPaymentExpiryService({ connection, provider: { getPaymentLink: async () => lookup }, clock });
  const outcomes = await Promise.all([worker.runBatch(), concurrent.runBatch()]);
  expect(outcomes.reduce((sum, outcome) => sum + outcome.expired, 0)).toBe(1);
  expect(await worker.runBatch()).toMatchObject({ expired: 0, settled: 0 });
  for (const receipt of receipts) expect(await webhook.handleWebhook(receipt)).toEqual({ status: 'DUPLICATE' });
  expect(await checkout.read(owner, booked.id)).toMatchObject({ state: 'PAYMENT_EXPIRED', paymentState: 'UNPAID' });
  expect(await connection.collection('visits').countDocuments({ bookingId: bookingKey, state: 'CANCELLED' })).toBe(1);
  expect(await connection.collection('paymentintents').findOne({ _id: intent._id })).toMatchObject({ state: 'EXPIRED' });
  const payments = await connection.collection('payments').find({ bookingId: bookingKey }).toArray();
  const refunds = await connection.collection('refunds').find({ bookingId: bookingKey }).toArray();
  expect(payments).toHaveLength(amounts.length);
  expect(refunds).toHaveLength(amounts.length);
  expect(refunds.reduce((sum, row) => sum + row.amountVnd, 0)).toBe(receiptTotal);
  for (const payment of payments) expect(refunds).toContainEqual(expect.objectContaining({
    _id: payment.lateRefundId, paymentId: payment._id, state: 'RECORDED', sourceType: 'PAYOS_LATE_PAYMENT',
    amountVnd: payment.receiptMoney.amountVnd, providerTransactionReference: payment.providerTransactionReference
  }));
  expect(await connection.collection('financesourceevents').countDocuments({ bookingId: booked.id, type: 'PaymentVerified' })).toBe(0);
  // A distinct transfer delivered after the committed expiry follows the
  // existing late-IPN refund path; neither replay can reopen the booking.
  const later = { ...receipts[0], reference: 'job03-refund-later-' + suffix, amount: 2000 };
  expect(await webhook.handleWebhook(later)).toMatchObject({ status: 'RECONCILIATION_REQUIRED' });
  expect(await webhook.handleWebhook(later)).toEqual({ status: 'DUPLICATE' });
  const finalRefunds = await connection.collection('refunds').find({ bookingId: bookingKey }).toArray();
  expect(finalRefunds).toHaveLength(amounts.length + 1);
  expect(finalRefunds.reduce((sum, row) => sum + row.amountVnd, 0)).toBe(receiptTotal + 2000);
  expect(await checkout.read(owner, booked.id)).toMatchObject({ state: 'PAYMENT_EXPIRED', paymentState: 'UNPAID' });
});

test('JOB-03 defers a PAID lookup without an exact full-transfer reference and link binding', async () => {
  const booked = await checkout.confirm(owner, input(await quote('home-care', 1)), 'job03-ambiguous-paid');
  await checkout.paymentLink(owner, booked.id, 'job03-ambiguous-link');
  const bookingId = new mongoose.Types.ObjectId(booked.id);
  const intent = await connection.collection('paymentintents').findOne({ bookingId });
  const lookup = { orderCode: Number(intent.providerReference), amount: intent.amountVnd,
    amountPaid: intent.amountVnd, amountRemaining: 0, providerStatus: 'PAID', paymentLinkId: intent.paymentLinkId };
  const settlePaidBooking = jest.fn();
  for (const result of [lookup, { ...lookup, paymentLinkId: 'wrong-link', paidTransaction: { reference: 'bank', amountVnd: intent.amountVnd } },
    { ...lookup, paidTransaction: { reference: 'bank', amountVnd: intent.amountVnd - 1 } }]) {
    const worker = createBookingPaymentExpiryService({ connection, provider: { getPaymentLink: async () => result },
      settlePaidBooking, clock: () => +intent.expiresAt + 1000 });
    expect(await worker.runBatch()).toMatchObject({ deferred: 1, expired: 0, settled: 0 });
  }
  expect(settlePaidBooking).not.toHaveBeenCalled();
  expect((await checkout.read(owner, booked.id)).state).toBe('AWAITING_PAYMENT');
  expect(await connection.collection('payments').countDocuments({ bookingId })).toBe(0);
});

test('IT-N33 (R3 26.3, GBR-18 clause 2): late full payment after PAYMENT_EXPIRED records once and queues one full refund without reopening booking', async () => {
  const booked = await checkout.confirm(owner, input(await quote('home-care', 1)), 'job03-r3-clause2');
  const bookingId = new mongoose.Types.ObjectId(booked.id);
  await checkout.paymentLink(owner, booked.id, 'job03-r3-clause2-link');
  const intent = await connection.collection('paymentintents').findOne({ bookingId });
  const clock = () => +intent.expiresAt + 2000;
  const repository = createMongoPaymentWebhookRepository({ connection, finance: createBookingFinanceSourceService({ connection }) });
  const expireWorker = createBookingPaymentExpiryService({
    connection,
    provider: { getPaymentLink: async orderCode => ({ orderCode, amount: intent.amountVnd, amountPaid: 0, providerStatus: 'EXPIRED' }) },
    settlePaidBooking: repository.settlePaidBooking,
    clock
  });
  expect(await expireWorker.runBatch()).toMatchObject({ expired: 1, settled: 0, deferred: 0 });
  expect(await checkout.read(owner, booked.id)).toMatchObject({ state: 'PAYMENT_EXPIRED', paymentState: 'UNPAID' });

  const webhook = createPayosPaymentWebhookService({ provider: { verifyWebhook: data => data }, repository, clock: () => new Date(clock() + 5000) });
  const lateFull = {
    orderCode: Number(intent.providerReference), reference: 'job03-r3-clause2-bank',
    amount: intent.amountVnd, currency: 'VND', code: '00', paymentLinkId: intent.paymentLinkId
  };
  expect(await webhook.handleWebhook(lateFull)).toMatchObject({ status: 'RECONCILIATION_REQUIRED', reason: 'INTENT_EXPIRED' });
  expect(await webhook.handleWebhook(lateFull)).toEqual({ status: 'DUPLICATE' });
  expect(await checkout.read(owner, booked.id)).toMatchObject({ state: 'PAYMENT_EXPIRED', paymentState: 'UNPAID' });
  expect(await connection.collection('payments').countDocuments({ bookingId })).toBe(1);
  const refunds = await connection.collection('refunds').find({ bookingId, sourceType: 'PAYOS_LATE_PAYMENT' }).toArray();
  expect(refunds).toHaveLength(1);
  expect(refunds[0]).toMatchObject({ amountVnd: intent.amountVnd, state: 'RECORDED', providerTransactionReference: lateFull.reference });
});

test('IT-N33 (R3 26.3 clause 3): JOB-03 defers when payOS API-02 is unreachable and settles on retry after recovery', async () => {
  const booked = await checkout.confirm(owner, input(await quote('home-care', 1)), 'job03-r3-clause3');
  const bookingId = new mongoose.Types.ObjectId(booked.id);
  await checkout.paymentLink(owner, booked.id, 'job03-r3-clause3-link');
  const intent = await connection.collection('paymentintents').findOne({ bookingId });
  const clock = () => +intent.expiresAt + 2000;
  const repository = createMongoPaymentWebhookRepository({ connection, finance: createBookingFinanceSourceService({ connection }) });
  let reachable = false;
  const lookup = {
    orderCode: Number(intent.providerReference), amount: intent.amountVnd,
    amountPaid: intent.amountVnd, amountRemaining: 0, providerStatus: 'PAID',
    paymentLinkId: intent.paymentLinkId,
    paidTransaction: { reference: 'job03-r3-clause3-bank', amountVnd: intent.amountVnd }
  };
  const worker = createBookingPaymentExpiryService({
    connection,
    provider: {
      getPaymentLink: async () => {
        if (!reachable) throw Object.assign(new Error('payOS timeout'), { status: 503, code: 'PAYOS_TIMEOUT' });
        return lookup;
      }
    },
    settlePaidBooking: repository.settlePaidBooking,
    clock
  });

  expect(await worker.runBatch()).toMatchObject({ deferred: 1, expired: 0, settled: 0 });
  expect(await checkout.read(owner, booked.id)).toMatchObject({ state: 'AWAITING_PAYMENT', paymentState: 'UNPAID' });
  expect(await connection.collection('payments').countDocuments({ bookingId })).toBe(0);
  expect(await connection.collection('refunds').countDocuments({ bookingId })).toBe(0);
  expect(await connection.collection('notifications').countDocuments({
    'metadata.bookingId': booked.id, eventType: 'BOOKING_PAYMENT_EXPIRED'
  })).toBe(0);

  reachable = true;
  expect(await worker.runBatch()).toMatchObject({ deferred: 0, expired: 0, settled: 1 });
  expect(await checkout.read(owner, booked.id)).toMatchObject({ state: 'DISPATCH_PENDING', paymentState: 'PAID' });
  expect(await connection.collection('payments').countDocuments({ bookingId })).toBe(1);
});

test('JOB-03 expires checkout abandoned before requesting a payOS link without lookup', async () => {
  const q = await quote('home-care', 1);
  const booking = await checkout.confirm(owner, input(q), 'booking-expiry-never-opened-link');
  const bookingId = new mongoose.Types.ObjectId(booking.id);
  const intent = await connection.collection('paymentintents').findOne({ bookingId });
  expect(intent).toMatchObject({ state: 'PENDING', version: 0 });
  expect(intent).not.toHaveProperty('linkRequestedAt');
  expect(intent).not.toHaveProperty('checkoutUrl');
  const lookup = jest.fn(async () => { throw { code: 'PAYOS_REQUEST_FAILED', details: { providerHttpStatus: 404 } }; });
  const worker = createBookingPaymentExpiryService({ connection, provider: { getPaymentLink: lookup },
    clock: () => intent.expiresAt.getTime() + 1000 });
  expect(await worker.runBatch()).toMatchObject({ expired: 1, deferred: 0 });
  expect(lookup).not.toHaveBeenCalled();
  expect((await connection.collection('bookings').findOne({ _id: bookingId })).state).toBe('PAYMENT_EXPIRED');
  expect((await connection.collection('paymentintents').findOne({ _id: intent._id })).state).toBe('EXPIRED');
  expect(await connection.collection('visits').countDocuments({ bookingId, state: 'CANCELLED' })).toBe(1);
  expect(await connection.collection('financesourceevents').countDocuments({ _id: `booking-payment-expired:${bookingId}` })).toBe(1);
  expect(await worker.runBatch()).toMatchObject({ expired: 0 });
});

test('JOB-03 defers an attempted payOS link on lookup 404 instead of assuming no payment', async () => {
  const q = await quote('home-care', 1);
  const booking = await checkout.confirm(owner, input(q), 'booking-expiry-uncertain-link');
  const bookingId = new mongoose.Types.ObjectId(booking.id);
  const intent = await connection.collection('paymentintents').findOne({ bookingId });
  await connection.collection('paymentintents').updateOne({ _id: intent._id },
    { $set: { linkState: 'RECONCILIATION_REQUIRED', linkRequestedAt: at } });
  const lookup = jest.fn(async () => { throw { code: 'PAYOS_REQUEST_FAILED', details: { providerHttpStatus: 404 } }; });
  const result = await createBookingPaymentExpiryService({ connection, provider: { getPaymentLink: lookup },
    clock: () => intent.expiresAt.getTime() + 1000 }).runBatch();
  expect(result).toMatchObject({ expired: 0, deferred: 1 });
  expect(lookup).toHaveBeenCalledWith(Number(intent.providerReference));
  expect((await connection.collection('bookings').findOne({ _id: bookingId })).state).toBe('AWAITING_PAYMENT');
  expect((await connection.collection('paymentintents').findOne({ _id: intent._id })).state).toBe('PENDING');
});

test('checkout recovers a stale unpublished claim using the same payOS order code', async () => {
  const q = await quote('home-care', 1);
  const booking = await checkout.confirm(owner, input(q), 'recover-stale-unpublished-link');
  const intent = await connection.collection('paymentintents').findOne({ bookingId: new mongoose.Types.ObjectId(booking.id) });
  await connection.collection('paymentintents').updateOne({ _id: intent._id },
    { $set: { linkState: 'CREATING', linkRequestedAt: at } });
  const lookupProvider = createPayosProvider({ clientId: 'synthetic-client', apiKey: 'synthetic-api-key',
    checksumKey: 'synthetic-checksum', fetchImpl: async () => ({ ok: true, status: 200,
      json: async () => ({ code: '101', desc: 'Mã thanh toán không tồn tại' }) }) });
  const recovered = createBookingCheckoutService({ connection, clock: () => at.getTime() + 61_000,
    webOrigin: 'http://127.0.0.1:5188', provider: {
      getPaymentLink: lookupProvider.getPaymentLink,
      createPaymentLink: provider.createPaymentLink
    } });
  expect((await recovered.paymentLink(owner, booking.id, 'recover-stale-before-expiry')).checkoutUrl)
    .toContain('https://pay.payos.vn/web/');
  expect(provider.createPaymentLink).toHaveBeenLastCalledWith(expect.objectContaining({
    orderCode: Number(intent.providerReference), expiredAt: Math.floor(+intent.expiresAt / 1000)
  }));
});

test('checkout restores a link created before a crash from a signed payOS lookup without another POST', async () => {
  const q = await quote('home-care', 1);
  const booking = await checkout.confirm(owner, input(q), 'restore-published-at-provider');
  const intent = await connection.collection('paymentintents').findOne({ bookingId: new mongoose.Types.ObjectId(booking.id) });
  await connection.collection('paymentintents').updateOne({ _id: intent._id },
    { $set: { linkState: 'CREATING', linkRequestedAt: at } });
  const id = '124c33293c934a85be5b7f8761a27a07';
  const data = { amount: intent.amountVnd, amountPaid: 0, amountRemaining: intent.amountVnd,
    id, orderCode: Number(intent.providerReference), status: 'PENDING' };
  const checksumKey = 'synthetic-checksum';
  const signature = createHmac('sha256', checksumKey).update(
    Object.entries(data).map(([key, value]) => `${key}=${value}`).join('&')).digest('hex');
  const fetchImpl = jest.fn(async () => ({ ok: true, status: 200,
    json: async () => ({ code: '00', data, signature }) }));
  const recovered = createBookingCheckoutService({ connection, clock: () => at.getTime() + 61_000,
    webOrigin: 'http://127.0.0.1:5188', provider: createPayosProvider({ clientId: 'synthetic-client',
      apiKey: 'synthetic-api-key', checksumKey, fetchImpl }) });

  const link = await recovered.paymentLink(owner, booking.id, 'restore-signed-provider-link');

  expect(link.checkoutUrl).toBe(`https://pay.payos.vn/web/${id}`);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(fetchImpl.mock.calls[0][1].method).toBe('GET');
  expect(await connection.collection('paymentintents').findOne({ _id: intent._id })).toMatchObject({
    state: 'PENDING', linkState: 'READY', paymentLinkId: id, checkoutUrl: link.checkoutUrl
  });
  expect((await checkout.read(owner, booking.id)).paymentState).toBe('UNPAID');
});

test('JOB-03 requires the payOS business response before expiring a stale unpublished claim', async () => {
  const q = await quote('home-care', 1);
  const booking = await checkout.confirm(owner, input(q), 'booking-expiry-crashed-claim');
  const bookingId = new mongoose.Types.ObjectId(booking.id);
  const intent = await connection.collection('paymentintents').findOne({ bookingId });
  await connection.collection('paymentintents').updateOne({ _id: intent._id },
    { $set: { linkState: 'CREATING', linkRequestedAt: at } });
  const lookup = jest.fn()
    .mockRejectedValueOnce({ code: 'PAYOS_REQUEST_FAILED', details: { providerHttpStatus: 404 } })
    .mockRejectedValueOnce({ code: 'PAYOS_LINK_NOT_FOUND' });
  const worker = createBookingPaymentExpiryService({ connection, provider: { getPaymentLink: lookup },
    clock: () => intent.expiresAt.getTime() + 1000 });
  expect(await worker.runBatch()).toMatchObject({ expired: 0, deferred: 1 });
  const result = await worker.runBatch();
  expect(result).toMatchObject({ expired: 1, deferred: 0 });
  expect(lookup).toHaveBeenCalledWith(Number(intent.providerReference));
  expect((await connection.collection('bookings').findOne({ _id: bookingId })).state).toBe('PAYMENT_EXPIRED');
  expect((await connection.collection('paymentintents').findOne({ _id: intent._id })).state).toBe('EXPIRED');
});

test('JOB-03 keeps a stale unpublished claim when payOS confirms money received', async () => {
  const q = await quote('home-care', 1);
  const booking = await checkout.confirm(owner, input(q), 'booking-expiry-crashed-after-post');
  const bookingId = new mongoose.Types.ObjectId(booking.id);
  const intent = await connection.collection('paymentintents').findOne({ bookingId });
  await connection.collection('paymentintents').updateOne({ _id: intent._id },
    { $set: { linkState: 'CREATING', linkRequestedAt: at } });
  const lookup = jest.fn(async orderCode => ({ orderCode, amount: intent.amountVnd, amountPaid: intent.amountVnd, providerStatus: 'PAID' }));
  const result = await createBookingPaymentExpiryService({ connection, provider: { getPaymentLink: lookup },
    clock: () => intent.expiresAt.getTime() + 1000 }).runBatch();
  expect(result).toMatchObject({ expired: 0, deferred: 1 });
  expect(lookup).toHaveBeenCalledWith(Number(intent.providerReference));
  expect((await connection.collection('bookings').findOne({ _id: bookingId })).state).toBe('AWAITING_PAYMENT');
  expect((await connection.collection('paymentintents').findOne({ _id: intent._id })).state).toBe('PENDING');
});

test('JOB-03 pages beyond 50 deferred bookings and revisits deferred items after wraparound', async () => {
  const expiryAt = new Date(at.getTime() - 60_000);
  const bookingIds = Array.from({ length: 51 }, () => oid()).sort((a, b) => a.toHexString().localeCompare(b.toHexString()));
  const visitIds = bookingIds.map(() => oid());
  await connection.collection('bookings').insertMany(bookingIds.map((_id, index) => ({
    _id, customerId: new mongoose.Types.ObjectId(owner.userId), paymentMode: 'PREPAY',
    state: 'AWAITING_PAYMENT', paymentState: 'UNPAID', paymentDeadlineAt: expiryAt,
    version: 0, financeGuardVersion: 0, visitIds: [visitIds[index]]
  })));
  await connection.collection('visits').insertMany(bookingIds.map((bookingId, index) => ({
    _id: visitIds[index], bookingId, state: 'SCHEDULED', version: 0
  })));
  await connection.collection('paymentintents').insertMany(bookingIds.map((bookingId, index) => ({
    _id: oid(), bookingId, customerId: new mongoose.Types.ObjectId(owner.userId), provider: 'PAYOS',
    providerReference: String(1_500_000_000_000 + index), amountVnd: 100_000,
    currency: 'VND', version: 0, expiresAt: expiryAt, state: 'PENDING',
    ...(index < 50 ? { linkState: 'CREATING', linkRequestedAt: at } : {})
  })));
  let resolvedByPayos = false;
  const provider = { getPaymentLink: jest.fn(async orderCode => {
    if (resolvedByPayos) return { orderCode, amount: 100_000, amountPaid: 0, providerStatus: 'EXPIRED' };
    throw { code: 'PAYOS_REQUEST_FAILED', details: { providerHttpStatus: 404 } };
  }) };
  const worker = createBookingPaymentExpiryService({ connection, provider,
    clock: () => at.getTime() });
  expect(await worker.runBatch()).toMatchObject({ checked: 50, expired: 0, deferred: 50 });
  expect((await connection.collection('bookings').findOne({ _id: bookingIds[50] })).state).toBe('AWAITING_PAYMENT');
  expect(await worker.runBatch()).toMatchObject({ checked: 1, expired: 1, deferred: 0 });
  expect((await connection.collection('bookings').findOne({ _id: bookingIds[50] })).state).toBe('PAYMENT_EXPIRED');
  expect((await connection.collection('visits').findOne({ _id: visitIds[50] })).state).toBe('CANCELLED');
  expect((await connection.collection('paymentintents').findOne({ bookingId: bookingIds[50] })).state).toBe('EXPIRED');
  expect(await connection.collection('financesourceevents').countDocuments({
    _id: `booking-payment-expired:${bookingIds[50]}`
  })).toBe(1);
  expect(await worker.runBatch()).toMatchObject({ checked: 50, expired: 0, deferred: 50 });
  expect(provider.getPaymentLink).toHaveBeenCalledTimes(100);
  expect(await connection.collection('bookings').countDocuments({
    _id: { $in: bookingIds.slice(0, 50) }, state: 'AWAITING_PAYMENT'
  })).toBe(50);
  // Previously deferred entries remain eligible. A later provider confirmation
  // must finalize them rather than leaving them in a permanently skipped page.
  resolvedByPayos = true;
  expect(await worker.runBatch()).toMatchObject({ checked: 50, expired: 50, deferred: 0 });
  expect(await connection.collection('bookings').countDocuments({
    _id: { $in: bookingIds }, state: 'PAYMENT_EXPIRED'
  })).toBe(51);
  expect(await worker.runBatch()).toMatchObject({ checked: 0, expired: 0 });
});

test('JOB-03 never expires an unsubmitted intent if a verified payment receipt already exists', async () => {
  const q = await quote('home-care', 1);
  const booking = await checkout.confirm(owner, input(q), 'booking-expiry-local-with-receipt');
  const bookingId = new mongoose.Types.ObjectId(booking.id);
  const intent = await connection.collection('paymentintents').findOne({ bookingId });
  await connection.collection('payments').insertOne({ bookingId, state: 'VERIFIED',
    amountVnd: intent.amountVnd, currency: 'VND' });
  const lookup = jest.fn();
  const result = await createBookingPaymentExpiryService({ connection, provider: { getPaymentLink: lookup },
    clock: () => intent.expiresAt.getTime() + 1000 }).runBatch();
  expect(result).toMatchObject({ expired: 0, deferred: 1 });
  expect(lookup).not.toHaveBeenCalled();
  expect((await connection.collection('bookings').findOne({ _id: bookingId })).state).toBe('AWAITING_PAYMENT');
  expect((await connection.collection('paymentintents').findOne({ _id: intent._id })).state).toBe('PENDING');
});

test('JOB-03 expires a replaced payOS link when the new intent was never submitted', async () => {
  const q = await quote('home-care', 1);
  const booking = await checkout.confirm(owner, input(q), 'booking-expiry-replaced-unsubmitted');
  const bookingId = new mongoose.Types.ObjectId(booking.id);
  await checkout.paymentLink(owner, booking.id, 'replace-expiry-first-link');
  const original = await connection.collection('paymentintents').findOne({ bookingId });
  const replace = createBookingCheckoutService({ connection, clock: () => at.getTime(), provider: {
    createPaymentLink: provider.createPaymentLink,
    getPaymentLink: async orderCode => ({ orderCode, amount: original.amountVnd, amountPaid: 0,
      amountRemaining: original.amountVnd, providerStatus: 'CANCELLED' })
  }, webOrigin: 'http://127.0.0.1:5188', facilityAddress: 'Synthetic facility address' });
  await replace.paymentLink(owner, booking.id, 'replace-expiry-second-link');
  const previous = await connection.collection('paymentintents').findOne({ _id: original._id });
  const newest = await connection.collection('paymentintents').findOne({ bookingId, state: 'PENDING' });
  // The second link was created above; model a customer leaving immediately
  // after replacement's intent was persisted but before its provider request.
  await connection.collection('paymentintents').updateOne({ _id: newest._id },
    { $unset: { linkState: '', linkRequestedAt: '', checkoutUrl: '', paymentLinkId: '' } });
  expect(previous).toMatchObject({ state: 'CANCELLED', providerTerminalStatus: 'CANCELLED' });
  expect(newest.providerReference).not.toBe(original.providerReference);
  const lookup = jest.fn(async () => { throw { code: 'PAYOS_REQUEST_FAILED', details: { providerHttpStatus: 404 } }; });
  const worker = createBookingPaymentExpiryService({ connection, provider: { getPaymentLink: lookup },
    clock: () => original.expiresAt.getTime() + 1000 });
  expect(await worker.runBatch()).toMatchObject({ expired: 1, deferred: 0 });
  expect(lookup).not.toHaveBeenCalled();
  expect((await connection.collection('bookings').findOne({ _id: bookingId })).state).toBe('PAYMENT_EXPIRED');
  expect((await connection.collection('paymentintents').findOne({ _id: previous._id })).state).toBe('CANCELLED');
  expect((await connection.collection('paymentintents').findOne({ _id: newest._id })).state).toBe('EXPIRED');
  expect(await connection.collection('visits').countDocuments({ bookingId, state: 'CANCELLED' })).toBe(1);
  expect(await connection.collection('financesourceevents').countDocuments({ _id: `booking-payment-expired:${bookingId}` })).toBe(1);
  expect(await worker.runBatch()).toMatchObject({ expired: 0 });
});

test('JOB-03 defers a replaced link when older terminal evidence is missing and payOS returns 404', async () => {
  const q = await quote('home-care', 1);
  const booking = await checkout.confirm(owner, input(q), 'booking-expiry-missing-old-evidence');
  const bookingId = new mongoose.Types.ObjectId(booking.id);
  const old = await connection.collection('paymentintents').findOne({ bookingId });
  await connection.collection('paymentintents').updateOne({ _id: old._id },
    { $set: { state: 'CANCELLED', linkState: 'READY', linkRequestedAt: at } });
  await connection.collection('paymentintents').insertOne({ _id: oid(), bookingId, provider: 'PAYOS',
    providerReference: '1777777777777', amountVnd: old.amountVnd, currency: 'VND', state: 'PENDING',
    version: 0, expiresAt: old.expiresAt, createdAt: at });
  const lookup = jest.fn(async () => { throw { code: 'PAYOS_REQUEST_FAILED', details: { providerHttpStatus: 404 } }; });
  const result = await createBookingPaymentExpiryService({ connection, provider: { getPaymentLink: lookup },
    clock: () => old.expiresAt.getTime() + 1000 }).runBatch();
  expect(result).toMatchObject({ expired: 0, deferred: 1 });
  expect(lookup).toHaveBeenCalledWith(Number(old.providerReference));
  expect((await connection.collection('bookings').findOne({ _id: bookingId })).state).toBe('AWAITING_PAYMENT');
});

test('JOB-03 checks an older replaced attempt without cached proof, but skips the unsubmitted new intent', async () => {
  const q = await quote('home-care', 1);
  const booking = await checkout.confirm(owner, input(q), 'booking-expiry-older-attempt-lookup');
  const bookingId = new mongoose.Types.ObjectId(booking.id);
  const old = await connection.collection('paymentintents').findOne({ bookingId });
  await connection.collection('paymentintents').updateOne({ _id: old._id },
    { $set: { state: 'CANCELLED', linkState: 'READY', linkRequestedAt: at } });
  await connection.collection('paymentintents').insertOne({ _id: oid(), bookingId, provider: 'PAYOS',
    providerReference: '1999999999999', amountVnd: old.amountVnd, currency: 'VND', state: 'PENDING',
    version: 0, expiresAt: old.expiresAt, createdAt: at });
  const lookup = jest.fn(async orderCode => ({ orderCode, amount: old.amountVnd, amountPaid: 0,
    providerStatus: 'CANCELLED' }));
  const result = await createBookingPaymentExpiryService({ connection, provider: { getPaymentLink: lookup },
    clock: () => old.expiresAt.getTime() + 1000 }).runBatch();
  expect(result).toMatchObject({ expired: 1, deferred: 0 });
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(lookup).toHaveBeenCalledWith(Number(old.providerReference));
  expect((await connection.collection('bookings').findOne({ _id: bookingId })).state).toBe('PAYMENT_EXPIRED');
});

test('JOB-03 rechecks a replacement intent claimed during provider reconciliation inside the transaction', async () => {
  const q = await quote('home-care', 1);
  const booking = await checkout.confirm(owner, input(q), 'booking-expiry-replacement-race');
  const bookingId = new mongoose.Types.ObjectId(booking.id);
  const old = await connection.collection('paymentintents').findOne({ bookingId });
  await connection.collection('paymentintents').updateOne({ _id: old._id },
    { $set: { state: 'CANCELLED', linkState: 'READY', linkRequestedAt: at } });
  const newestId = oid();
  await connection.collection('paymentintents').insertOne({ _id: newestId, bookingId, provider: 'PAYOS',
    providerReference: '1888888888888', amountVnd: old.amountVnd, currency: 'VND', state: 'PENDING',
    version: 0, expiresAt: old.expiresAt, createdAt: at });
  const lookup = jest.fn(async orderCode => {
    await connection.collection('paymentintents').updateOne({ _id: newestId },
      { $set: { linkState: 'CREATING', linkRequestedAt: at } });
    return { orderCode, amount: old.amountVnd, amountPaid: 0, providerStatus: 'CANCELLED' };
  });
  const result = await createBookingPaymentExpiryService({ connection, provider: { getPaymentLink: lookup },
    clock: () => old.expiresAt.getTime() + 1000 }).runBatch();
  expect(result).toMatchObject({ expired: 0, deferred: 1 });
  expect(lookup).toHaveBeenCalledWith(Number(old.providerReference));
  expect((await connection.collection('bookings').findOne({ _id: bookingId })).state).toBe('AWAITING_PAYMENT');
  expect((await connection.collection('paymentintents').findOne({ _id: newestId })).state).toBe('PENDING');
});

test('JOB-03 never expires replaced intents with a payment awaiting reconciliation', async () => {
  const q = await quote('home-care', 1);
  const booking = await checkout.confirm(owner, input(q), 'booking-expiry-replacement-receipt-review');
  const bookingId = new mongoose.Types.ObjectId(booking.id);
  const old = await connection.collection('paymentintents').findOne({ bookingId });
  await connection.collection('paymentintents').updateOne({ _id: old._id },
    { $set: { state: 'CANCELLED', providerTerminalStatus: 'CANCELLED' } });
  await connection.collection('paymentintents').insertOne({ _id: oid(), bookingId, provider: 'PAYOS',
    providerReference: '1666666666666', amountVnd: old.amountVnd, currency: 'VND', state: 'PENDING',
    version: 0, expiresAt: old.expiresAt, createdAt: at });
  await connection.collection('payments').insertOne({ bookingId, state: 'RECONCILIATION_REQUIRED',
    provider: 'PAYOS', providerEventId: 'synthetic-replacement-review-event',
    amountVnd: old.amountVnd, currency: 'VND' });
  const lookup = jest.fn();
  const result = await createBookingPaymentExpiryService({ connection, provider: { getPaymentLink: lookup },
    clock: () => old.expiresAt.getTime() + 1000 }).runBatch();
  expect(result).toMatchObject({ expired: 0, deferred: 1 });
  expect(lookup).not.toHaveBeenCalled();
  expect((await connection.collection('bookings').findOne({ _id: bookingId })).state).toBe('AWAITING_PAYMENT');
});


test('ST-BKG-21 / GBR-12: checkout options disable AI recommendations and list only sitters who previously cared for the customer', async () => {
  expect((await checkout.options(owner)).recommendationAllowed).toBe(false);
  const priorSitter = oid();
  await connection.collection('users').insertOne({ _id: priorSitter, displayName: 'Prior Care Sitter', state: 'ACTIVE', roles: ['PET_SITTER'] });
  await connection.collection('sitterstatuses').insertOne({ userId: priorSitter, status: 'ACTIVE' });
  expect((await checkout.options(owner)).sitters.map(s => s.id)).not.toContain(String(priorSitter));
  await connection.collection('visits').insertOne({ customerId: new mongoose.Types.ObjectId(owner.userId), sitterId: priorSitter, state: 'COMPLETED' });
  const after = await checkout.options(owner);
  expect(after.recommendationAllowed).toBe(false);
  expect(after.sitters).toContainEqual({ id: String(priorSitter), displayName: 'Prior Care Sitter' });
});

test('owned detail exposes saved pet names and assigned sitter name without contacts or private care notes', async () => {
  const q = await quote('home-care', 1), saved = await checkout.confirm(owner, input(q), 'detail-readable-owned-order');
  const sitterId = oid();
  await connection.collection('users').insertOne({ _id: sitterId, displayName: 'Synthetic assigned sitter', roles: ['PET_SITTER'], state: 'ACTIVE', privateContact: 'Do not expose' });
  await connection.collection('visits').updateMany({ bookingId: new mongoose.Types.ObjectId(saved.id) }, { $set: { state: 'ASSIGNED', sitterId } });
  const detail = await checkout.read(owner, saved.id);
  expect(detail.visits[0].petNames).toEqual(['Synthetic dog']);
  expect(detail.careShifts[0].sitterName).toBe('Synthetic assigned sitter');
  expect(JSON.stringify(detail)).not.toContain('Do not expose');
  expect(JSON.stringify(detail)).not.toContain('privateAccessNotes');
  await expect(checkout.read(other, saved.id)).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
});


test('checkout captures published workflow and later publication cannot rewrite booked care shifts', async () => {
  const { createServiceWorkflowService } = await import('../../src/services/care/service-workflow.service.js');
  const { serviceWorkflowVersionModel } = await import('../../src/models/service-workflow-version.model.js');
  const { serviceWorkflowDrafts } = await import('../../src/constants/service-workflow-drafts.js');
  const model = serviceWorkflowVersionModel(connection); await model.createCollection(); await model.createIndexes();
  const administrator = { userId: String(oid()), state: 'ACTIVE', roles: ['ADMIN'] };
  await connection.collection('users').insertOne({ _id: new mongoose.Types.ObjectId(administrator.userId), state: 'ACTIVE', roles: ['ADMIN'] });
  const service = services.find(row => row.code === 'home-care'), templates = createServiceWorkflowService({ connection, clock: () => +at });
  const definition = serviceWorkflowDrafts.find(row => row.code === 'home-care').definition;
  try {
    await templates.mutate(administrator, String(service._id), 'DRAFT', { expectedVersion: 0, definition }, 'checkout-workflow-v1-draft');
    await templates.mutate(administrator, String(service._id), 'PUBLISH', { expectedVersion: 1 }, 'checkout-workflow-v1-publish');
    const first = await checkout.confirm(owner, input(await quote('home-care', 1)), 'workflow-checkout-first');
    const booked = await connection.collection('visits').findOne({ bookingId: new mongoose.Types.ObjectId(first.id) });
    expect(booked.snapshots.workflow.definition.title).toBe(definition.title);
    await templates.mutate(administrator, String(service._id), 'DRAFT', { expectedVersion: 2, definition: { ...definition, title: 'Care V2' } }, 'checkout-workflow-v2-draft');
    await templates.mutate(administrator, String(service._id), 'PUBLISH', { expectedVersion: 3 }, 'checkout-workflow-v2-publish');
    const q2 = await quote('home-care', 1), body2 = input(q2); body2.visits[0].startAt = new Date(Date.parse(body2.visits[0].startAt) + 3 * 3600000).toISOString();
    const second = await checkout.confirm(owner, body2, 'workflow-checkout-second');
    expect((await connection.collection('visits').findOne({ bookingId: new mongoose.Types.ObjectId(second.id) })).snapshots.workflow.definition.title).toBe('Care V2');
    expect((await connection.collection('visits').findOne({ _id: booked._id })).snapshots.workflow).toEqual(booked.snapshots.workflow);
    const detail = await checkout.read(owner, first.id);
    expect(detail.details.visits[0].workflow.mode).toBe('VERSIONED');
  } finally {
    await connection.collection('services').updateOne({ _id: service._id }, { $unset: { workflowDraft: '', workflowPublished: '', workflowRevision: '' } });
  }
});

test('published website limits govern new availability and checkout without rewriting earlier bookings', async () => {
  const baseline = await quote('home-care', 1);
  const original = await checkout.confirm(owner, input(baseline), 'pre-policy-checkout');
  const short = await quote('home-care', 1);
  const shortBody = input(short);
  shortBody.visits[0].startAt = new Date(+at + 3 * 3600000).toISOString();
  const long = await quote();
  const longBody = input(long);
  longBody.visits[1].startAt = new Date(+at + 4 * 86400000).toISOString();
  const settings = connection.model('SystemSettingVersion');
  const row = await settings.create({
    key: 'BOOKING_SCHEDULE_LIMITS', version: 1, bookingLimits: { noticeHours: 4, maxSpanDays: 2 },
    changedBy: oid(), reason: 'Synthetic approved scheduling limits', effectiveAt: at, recordedAt: at
  });
  try {
    expect(await checkout.options(owner)).toMatchObject({
      bookingLimits: { noticeHours: 4, maxSpanDays: 2 }, paymentWindowMinutes: 15
    });
    await expect(availability.search(owner, { quoteId: short.quoteId, visit: shortBody.visits[0] }))
      .rejects.toMatchObject({ code: 'BOOKING_NOTICE_REQUIRED', details: { noticeHours: 4 } });
    await expect(checkout.confirm(owner, shortBody, 'notice-after-policy'))
      .rejects.toMatchObject({ code: 'BOOKING_NOTICE_REQUIRED', details: { noticeHours: 4 } });
    await expect(checkout.confirm(owner, longBody, 'span-after-policy'))
      .rejects.toMatchObject({ code: 'MSG20', details: { maxSpanDays: 2 } });
    expect(await checkout.confirm(owner, input(baseline), 'pre-policy-checkout')).toMatchObject({ id: original.id });
    const stored = await connection.collection('bookings').findOne({ _id: new mongoose.Types.ObjectId(original.id) });
    expect(stored.checkoutSnapshot.bookingLimits).toEqual({ noticeHours: 2, maxSpanDays: 30, version: 0 });
  } finally {
    await settings.collection.deleteOne({ _id: row._id });
  }
});

test('guest policy endpoint returns only the active public booking limits', async () => {
  const publicApp = express();
  const module = publicServiceAreasModule({ config: { auth: { enabled: true } }, connection, clock: () => +at });
  publicApp.use(module.mount, module.router);
  const limits = '/api/v1/service-areas/booking-policy';
  expect((await request(publicApp).get(limits).expect(200)).body.data).toEqual({
    noticeHours: 2,
    maxSpanDays: 30,
    maxVisits: 60,
    freeCancellationHours: 24,
    cancellationFeePercent: 30,
    paymentWindowMinutes: 15
  });

  const settings = connection.model('SystemSettingVersion');
  const common = { key: 'BOOKING_SCHEDULE_LIMITS', changedBy: oid(), reason: 'Synthetic internal note', recordedAt: at };
  const rows = await settings.create([
    { ...common, version: 1, bookingLimits: { noticeHours: 5, maxSpanDays: 21 }, effectiveAt: at },
    { ...common, version: 2, bookingLimits: { noticeHours: 8, maxSpanDays: 12 }, effectiveAt: new Date(+at + 3600000) }
  ]);
  try {
    expect((await request(publicApp).get(limits).expect(200)).body.data).toEqual({
      noticeHours: 5,
      maxSpanDays: 21,
      maxVisits: 60,
      freeCancellationHours: 24,
      cancellationFeePercent: 30,
      paymentWindowMinutes: 15
    });
  } finally {
    await settings.collection.deleteMany({ _id: { $in: rows.map(row => row._id) } });
  }
});

test('online checkout rejects a currently shop-grooming-only service even with a saved quote', async () => {
  const service = services.find(row => row.code === 'nail-trimming');
  const original = await connection.models.Service.findById(service._id).lean();
  const q = await pricing.basket(owner.userId, { items: [{ ...item('nail-trimming'), durationMinutes: 15 }] });
  try {
    await connection.models.Service.updateOne({ _id: service._id }, { $set: { 'presentation.locations': ['FACILITY'] } });
    const r = await request(app).post('/api/v1/checkout/bookings')
      .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-test-actor', 'owner')
      .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', 'outside-online-location')
      .send(input(q, 'FACILITY')).expect(422);
    expect(r.body.error.code).toBe('ONLINE_BOOKING_SERVICE_UNSUPPORTED');
    expect(await connection.collection('bookings').countDocuments()).toBe(0);
  } finally { await connection.models.Service.updateOne({ _id: service._id }, { $set: { presentation: original.presentation } }); }
});

test('UC25 blocks absent or stale public responsibility policy and records the current version', async () => {
  const model = connection.models.PublicPolicyVersion;
  const options = () => request(app).get('/api/v1/checkout/options').set('x-test-actor', 'owner').expect(200);
  const submit = (body, key) => request(app).post('/api/v1/checkout/bookings')
    .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-test-actor', 'owner')
    .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', key).send(body);
  const body = input(await quote('vet-escort', 1));
  await model.updateOne({ slug: 'booking', versionId: responsibilityPolicyVersionId }, { $set: { status: 'RETIRED' } });
  try {
    expect((await options()).body.data.responsibilityPolicyVersionId).toBeNull();
    expect((await submit(body, 'responsibility-unpublished').expect(409)).body.error.code).toBe('RESPONSIBILITY_POLICY_UNAVAILABLE');
  } finally {
    await model.updateOne({ slug: 'booking', versionId: responsibilityPolicyVersionId }, { $set: { status: 'APPROVED' } });
  }
  expect((await options()).body.data.responsibilityPolicyVersionId).toBe(responsibilityPolicyVersionId);
  expect((await submit({ ...body, responsibilityPolicyVersionId: 'older-policy' }, 'responsibility-stale').expect(409)).body.error.code)
    .toBe('RESPONSIBILITY_POLICY_CHANGED');
  expect(await connection.collection('bookings').countDocuments()).toBe(0);
  const { body: response } = await submit(body, 'responsibility-confirm').expect(201);
  const saved = await connection.collection('bookings').findOne({ _id: new mongoose.Types.ObjectId(response.data.id) });
  expect(saved.checkoutSnapshot.responsibilityConsent).toMatchObject({ versionId: responsibilityPolicyVersionId, contentHash: 'synthetic-v1' });
});

test('checkout availability distinguishes an owned expired quote and an address that needs replacement', async () => {
  const q = await quote('home-care', 1);
  const visit = input(q).visits[0];
  await expect(availability.search(owner, { quoteId: q.quoteId, visit: { ...visit, addressId: String(oid()) } }))
    .rejects.toMatchObject({ status: 404, code: 'CHECKOUT_ADDRESS_UNAVAILABLE' });
  await connection.models.DecisionSnapshot.updateOne({ _id: q.quoteId }, { $set: { expiresAt: new Date(at.getTime() - 1) } });
  await expect(availability.search(owner, { quoteId: q.quoteId, visit }))
    .rejects.toMatchObject({ status: 409, code: 'CHECKOUT_QUOTE_EXPIRED' });
  await expect(availability.search(other, { quoteId: q.quoteId, visit }))
    .rejects.toMatchObject({ status: 404, code: 'RESOURCE_NOT_FOUND' });
});

test.each([true, false])('IT-N11 (IT-CBK-02): online checkout and availability return 422 ADDRESS_OUT_OF_SERVICE_AREA (MSG18) for outside-area address (confirmed: %s)', async confirmed => {
  const outsideId = oid();
  await connection.collection('customeraddresses').insertOne({
    _id: outsideId, ownerId: new mongoose.Types.ObjectId(owner.userId), label: 'Ngoài vùng',
    location: '99 Khu Ngoài Vùng, Hà Nội', areaCode: 'SYNTHETIC_CLOSED_AREA', state: 'ACTIVE', version: 0,
    ...(confirmed ? { point: { type: 'Point', coordinates: [105.85, 21.02] }, pointConfirmedAt: at } : {})
  });
  try {
    const q = await quote('home-care', 1);
    const body = input(q);
    body.visits[0].addressId = String(outsideId);

    await expect(availability.search(owner, { quoteId: q.quoteId, visit: body.visits[0] }))
      .rejects.toMatchObject({
        status: 422,
        code: 'ADDRESS_OUT_OF_SERVICE_AREA',
        message: 'Rất tiếc, chúng tôi chưa phục vụ địa chỉ này.'
      });

    const confirmRes = await request(app).post('/api/v1/checkout/bookings')
      .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-test-actor', 'owner')
      .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', `it-n11-outside-${confirmed}`)
      .send(body)
      .expect(422);
    expect(confirmRes.body.error.code).toBe('ADDRESS_OUT_OF_SERVICE_AREA');
    expect(confirmRes.body.error.message).toBe('Rất tiếc, chúng tôi chưa phục vụ địa chỉ này.');
    expect(await connection.collection('bookings').countDocuments()).toBe(0);
  } finally {
    await connection.collection('customeraddresses').deleteOne({ _id: outsideId });
  }
});

test('UC25 refuses a quote that priced two dog-walking units and saves a configured single-unit visit', async () => {
  const submit = (q, key) => request(app).post('/api/v1/checkout/bookings')
    .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-test-actor', 'owner')
    .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', key).send(input(q, 'OUTDOOR'));
  const forged = await quote('dog-walking', 1);
  expect((await submit(forged, 'duration-stale-basket').expect(409)).body.error.code).toBe('BOOKING_DURATION_CHANGED');
  const q = await pricing.basket(owner.userId, { items: [{ ...item('dog-walking'), durationMinutes: 30 }] }, { onlineBooking: true });
  const { body } = await submit(q, 'duration-configured-basket').expect(201);
  expect(q.baseVnd).toBe(80000);
  expect(Date.parse(body.data.visits[0].endAt) - Date.parse(body.data.visits[0].startAt)).toBe(30 * 60000);
  await expect(pricing.basket(owner.userId, { items: [item('dog-walking')] }, { onlineBooking: true }))
    .rejects.toMatchObject({ code: 'BOOKING_DURATION_CHANGED' });
});

test('UC25 queues only an accepted work-area mismatch for Staff after payment', async () => {
  const sitterId = oid();
  await connection.collection('users').insertOne({ _id: sitterId, state: 'ACTIVE', roles: ['PET_SITTER'] });
  await connection.collection('sitterstatuses').insertOne({ userId: sitterId, status: 'ACTIVE' });
  await employeeForCheckout(sitterId, item('home-care').serviceId);
  await connection.collection('visits').insertOne({ _id: oid(), customerId: new mongoose.Types.ObjectId(owner.userId),
    sitterId, petIds: [pet._id], state: 'COMPLETED', startAt: new Date(+at - 172800000), endAt: new Date(+at - 169200000) });
  const otherArea = await connection.models.CustomerAddress.create({ ownerId: owner.userId, label: 'Synthetic second area',
    location: 'Synthetic address', point: address.point, pointConfirmedAt: at, areaCode: 'DISTRICT_CAU_GIAY', version: 0 });
  const q = await quote('home-care', 2), body = input(q);
  body.visits = body.visits.map(row => ({ ...row, bookingMode: 'DIRECT', requestedSitterId: String(sitterId) }));
  body.visits[1].addressId = String(otherArea._id);
  const { requestedSitterId: ignored, bookingMode: mode, ...visit } = body.visits[1];
  void ignored; void mode;
  expect((await availability.search(owner, { quoteId: q.quoteId, visit })).sitters)
    .toContainEqual(expect.objectContaining({ id: String(sitterId), unavailableReason: 'WORK_AREA_MISMATCH' }));
  await expect(checkout.confirm(owner, body, 'outside-area-no-consent')).rejects.toMatchObject({
    code: 'SITTER_AVAILABILITY_CONSENT_REQUIRED', details: { lineFields: { 1: { acceptUnavailableSitter: 'WORK_AREA_MISMATCH' } } }
  });
  body.visits[1].acceptUnavailableSitter = true;
  const booked = await checkout.confirm(owner, body, 'outside-area-with-consent');
  const bookingId = new mongoose.Types.ObjectId(booked.id);
  const shifts = await connection.collection('visits').find({ bookingId }).sort({ sequence: 1 }).toArray();
  expect(shifts[0]).not.toHaveProperty('dispatchReview');
  expect(shifts[1]).toMatchObject({ dispatchReview: { code: 'DIRECTED_SCHEDULE_REVIEW_REQUIRED', reason: 'WORK_AREA_MISMATCH' } });
  const staff = { userId: String(oid()), roles: ['STAFF'], state: 'ACTIVE' };
  await connection.collection('users').insertOne({ _id: new mongoose.Types.ObjectId(staff.userId), state: staff.state, roles: staff.roles });
  const dispatch = createEmployeeDispatchService({ repository: scheduling, clock: () => +at });
  expect((await dispatch.queue(staff, { visitId: String(shifts[1]._id) })).items).toEqual([]);
  await checkout.paymentLink(owner, booked.id, 'outside-area-payment-link');
  const intent = await connection.collection('paymentintents').findOne({ bookingId });
  const webhook = createPayosPaymentWebhookService({ provider: { verifyWebhook: row => row },
    repository: createMongoPaymentWebhookRepository({ connection, finance: createBookingFinanceSourceService({ connection }) }), clock: () => at });
  const outcome = await webhook.handleWebhook({ orderCode: Number(intent.providerReference), reference: 'synthetic-outside-area',
    amount: intent.amountVnd, currency: 'VND', code: '00', paymentLinkId: intent.paymentLinkId });
  expect(outcome.status).toBe('PAYMENT_VERIFIED');
  expect((await dispatch.queue(staff, { visitId: String(shifts[1]._id) })).items[0]).toMatchObject({ dispatchState: 'NEEDS_STAFF' });
  await expect(dispatch.invite(staff, String(shifts[1]._id), { expectedVersion: 0, sitterId: String(sitterId) }, 'outside-area-invite'))
    .rejects.toMatchObject({ code: 'DIRECTED_SCHEDULE_REVIEW_REQUIRED' });
  expect(await scheduling.models.EmployeeVisitOffer.countDocuments({ visitId: shifts[1]._id })).toBe(0);
});

test('UC25 online accepted capability mismatch is held for Staff only after payment', async () => {
  const sitterId = oid();
  await connection.collection('users').insertOne({ _id: sitterId, state: 'ACTIVE', roles: ['PET_SITTER'] });
  await connection.collection('sitterstatuses').insertOne({ userId: sitterId, status: 'ACTIVE' });
  await employeeForCheckout(sitterId, item('home-care').serviceId);
  await connection.collection('visits').insertOne({ _id: oid(), customerId: new mongoose.Types.ObjectId(owner.userId),
    sitterId, petIds: [pet._id], state: 'COMPLETED', startAt: new Date(+at - 172800000), endAt: new Date(+at - 169200000) });
  await connection.collection('aisitterprofiles').updateOne({ userId: sitterId }, { $set: { active: false } });
  const online = createBookingCheckoutService({ connection, clock: () => +at, selectionGuard: availability.guard,
    provider, webOrigin: 'http://127.0.0.1:5188', facilityAddress: 'Synthetic facility address', onlineCheckout: true });
  const body = input(await quote('home-care', 1));
  body.visits[0] = { ...body.visits[0], requestedSitterId: String(sitterId), bookingMode: 'DIRECT' };
  await expect(online.confirm(owner, body, 'uc25-capability-no-consent')).rejects.toMatchObject({
    code: 'SITTER_AVAILABILITY_CONSENT_REQUIRED', details: { lineFields: { 0: { acceptUnavailableSitter: 'SERVICE_CAPABILITY_REQUIRED' } } }
  });
  expect(await connection.collection('bookings').countDocuments()).toBe(0);
  body.visits[0].acceptUnavailableSitter = true;
  const saved = await online.confirm(owner, body, 'uc25-capability-consent');
  const bookingId = new mongoose.Types.ObjectId(saved.id);
  const shift = await connection.collection('visits').findOne({ bookingId });
  expect(shift).toMatchObject({ requestedSitterId: sitterId, sitterAvailabilityConsentAt: at,
    dispatchReview: { code: 'DIRECTED_SCHEDULE_REVIEW_REQUIRED', reason: 'SERVICE_CAPABILITY_REQUIRED' } });
  const staff = { userId: String(oid()), roles: ['STAFF'], state: 'ACTIVE' };
  await connection.collection('users').insertOne({ _id: new mongoose.Types.ObjectId(staff.userId), state: staff.state, roles: staff.roles });
  const dispatch = createEmployeeDispatchService({ repository: scheduling, clock: () => +at });
  expect((await dispatch.queue(staff, { visitId: String(shift._id) })).items).toEqual([]);
  await online.paymentLink(owner, saved.id, 'uc25-capability-payment');
  const intent = await connection.collection('paymentintents').findOne({ bookingId });
  const webhook = createPayosPaymentWebhookService({ provider: { verifyWebhook: row => row },
    repository: createMongoPaymentWebhookRepository({ connection, finance: createBookingFinanceSourceService({ connection }) }), clock: () => at });
  expect((await webhook.handleWebhook({ orderCode: Number(intent.providerReference), reference: 'synthetic-capability',
    amount: intent.amountVnd, currency: 'VND', code: '00', paymentLinkId: intent.paymentLinkId })).status).toBe('PAYMENT_VERIFIED');
  // Even if the capability becomes valid again, only a customer-approved proposal can release this explicit review.
  await connection.collection('aisitterprofiles').updateOne({ userId: sitterId }, { $set: { active: true } });
  expect((await dispatch.queue(staff, { visitId: String(shift._id) })).items[0]).toMatchObject({ dispatchState: 'NEEDS_STAFF' });
  await dispatch.runBatch();
  await expect(dispatch.invite(staff, String(shift._id), { expectedVersion: 0, sitterId: String(sitterId) }, 'uc25-capability-invite'))
    .rejects.toMatchObject({ code: 'DIRECTED_SCHEDULE_REVIEW_REQUIRED' });
  expect(await scheduling.models.EmployeeVisitOffer.countDocuments({ visitId: shift._id })).toBe(0);
});

test('initial UC40 confirmation is versioned, required and replay-safe for online checkout', async () => {
  await connection.models.Pet.updateOne({ _id: pet._id }, {
    $set: { 'careProfile.feeding': { status: 'KNOWN', value: 'Synthetic evening meal' } }, $inc: { version: 1 }
  });
  const body = input(await quote('home-care', 1));
  const submit = (payload, key) => request(app).post('/api/v1/checkout/bookings')
    .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-test-actor', 'owner')
    .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', key).send(payload);
  const { careInstructionsConsent, ...withoutConsent } = body;
  expect((await submit(withoutConsent, 'care-initial-missing').expect(422)).body.error.code).toBe('CARE_INSTRUCTIONS_CONSENT_REQUIRED');
  expect((await submit({ ...body, careInstructionsConsent: { ...careInstructionsConsent, petVersion: 0 } }, 'care-initial-stale')
    .expect(409)).body.error.code).toBe('CARE_INSTRUCTIONS_PROFILE_CHANGED');
  expect(await connection.collection('bookings').countDocuments()).toBe(0);
  const { body: created } = await submit(body, 'care-initial-same-command').expect(201);
  expect((await submit(body, 'care-initial-same-command').expect(201)).body.data.id).toBe(created.data.id);
  const bookingId = new mongoose.Types.ObjectId(created.data.id);
  const saved = await connection.collection('bookings').findOne({ _id: bookingId });
  expect(saved.checkoutSnapshot.careInstructionsConsent).toEqual({ ...careInstructionsConsent, consentedAt: at });
  const savedVisit = await connection.collection('visits').findOne({ bookingId });
  expect(savedVisit).toMatchObject({ careInstructions: { version: 1, confirmedAt: at,
    pets: [expect.objectContaining({ feeding: 'Synthetic evening meal' })] } });
  expect(savedVisit).not.toHaveProperty('currentInstructionVersion');
  expect(savedVisit.snapshots.care).not.toHaveProperty('customerInstructions');
  expect(await connection.collection('visits').countDocuments({ bookingId })).toBe(1);
});


test('online booking follows effective Admin visit locations but rejects unconfigured locations', async () => {
  const service = services.find(row => row.code === 'pet-massage');
  const original = await connection.models.Service.findById(service._id).lean();
  try {
    await connection.models.Service.updateOne({ _id: service._id }, { $set: { 'presentation.locations': ['HOME'], 'presentation.durationMinutes': 30 } });
    const q = await pricing.basket(owner.userId, { items: [{ ...item('pet-massage'), durationMinutes: 30 }] }, { onlineBooking: true });
    const response = await request(app).post('/api/v1/checkout/bookings')
      .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-test-actor', 'owner')
      .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', 'admin-location-online').send(input(q)).expect(201);
    expect(response.body.data.visits[0].location).toBe('HOME');
    await connection.models.Service.updateOne({ _id: service._id }, { $set: { 'presentation.locations': ['FACILITY'] } });
    const shopQuote = await pricing.basket(owner.userId, { items: [{ ...item('pet-massage'), durationMinutes: 30 }] }, { onlineBooking: true });
    const shopBody = input(shopQuote, 'FACILITY');
    shopBody.visits[0].startAt = new Date(+at + 48 * 3600000).toISOString();
    const shop = await request(app).post('/api/v1/checkout/bookings')
      .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-test-actor', 'owner')
      .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', 'admin-facility-online').send(shopBody).expect(201);
    expect(shop.body.data.visits[0]).toMatchObject({ location: 'FACILITY', serviceAddress: 'Synthetic facility address' });
    const unusedQuote = await pricing.basket(owner.userId, { items: [{ ...item('pet-massage'), durationMinutes: 30 }] }, { onlineBooking: true });
    await connection.models.Service.updateOne({ _id: service._id }, { $set: { 'presentation.locations': [] } });
    await expect(pricing.basket(owner.userId, { items: [{ ...item('pet-massage'), durationMinutes: 30 }] }, { onlineBooking: true }))
      .rejects.toMatchObject({ code: 'ONLINE_BOOKING_SERVICE_UNSUPPORTED' });
    const rejected = await request(app).post('/api/v1/checkout/bookings')
      .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-test-actor', 'owner')
      .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', 'admin-location-forged').send(input(unusedQuote, 'FACILITY')).expect(422);
    expect(rejected.body.error.code).toBe('ONLINE_BOOKING_SERVICE_UNSUPPORTED');
  } finally {
    await connection.models.Service.updateOne({ _id: service._id }, { $set: { presentation: original.presentation } });
  }
});

test('UC25 rechecks the pickup policy and distance before saving a facility booking, and preserves optional care notes', async () => {
  const service = services.find(row => row.code === 'pet-massage');
  const original = await connection.models.Service.findById(service._id).lean();
  let distance = 2000, version = 1, fee = 20000;
  const pickup = createCounterPickupService({ connection, facilityCoordinates: [105.85, 21.02],
    routeDistance: async () => distance, settings: { current: async () => ({ version, maxKm: 3,
      tiers: [{ fromKm: 0, toKm: 3, feeVnd: fee }] }) } });
  const online = createBookingCheckoutService({ connection, clock: () => +at, selectionGuard: availability.guard,
    provider, webOrigin: 'http://127.0.0.1:5188', facilityAddress: 'Synthetic facility address', pickup, onlineCheckout: true });
  try {
    await connection.models.Service.updateOne({ _id: service._id }, { $set: { 'presentation.locations': ['FACILITY'], 'presentation.durationMinutes': 30 } });
    const q = await pricing.basket(owner.userId, { items: [{ ...item('pet-massage'), durationMinutes: 30 }] }, { onlineBooking: true });
    const body = input(q, 'FACILITY');
    const old = await pickup.quoteForCustomer(owner.userId, String(address._id));
    body.visits[0].pickup = { addressId: String(address._id), policyVersion: old.policyVersion, expectedFeeVnd: old.feeVnd };
    body.visits[0].careRequirements = 'Synthetic extra care request';
    version = 2; fee = 30000;
    await expect(online.confirm(owner, body, 'uc25-pickup-stale')).rejects.toMatchObject({
      code: 'PICKUP_QUOTE_CHANGED', details: { lineFields: { 0: { pickup: 'PICKUP_QUOTE_CHANGED' } } }
    });
    distance = 4000;
    await expect(online.confirm(owner, body, 'uc25-pickup-far')).rejects.toMatchObject({
      code: 'PICKUP_DISTANCE_EXCEEDED', details: { distanceKm: 4, maxKm: 3, lineFields: { 0: { pickup: 'PICKUP_DISTANCE_EXCEEDED' } } }
    });
    distance = NaN;
    await expect(online.confirm(owner, body, 'uc25-pickup-unknown')).rejects.toMatchObject({
      code: 'PICKUP_DISTANCE_UNAVAILABLE', details: { lineFields: { 0: { pickup: 'PICKUP_DISTANCE_UNAVAILABLE' } } }
    });
    expect(await connection.collection('bookings').countDocuments()).toBe(0);
    expect(await connection.collection('visits').countDocuments()).toBe(0);
    distance = 2000;
    const updated = await pickup.quoteForCustomer(owner.userId, String(address._id));
    body.visits[0].pickup = { addressId: String(address._id), policyVersion: updated.policyVersion, expectedFeeVnd: updated.feeVnd };
    const booked = await online.confirm(owner, body, 'uc25-pickup-confirmed');
    const stored = await connection.collection('bookings').findOne({ _id: new mongoose.Types.ObjectId(booked.id) });
    expect(stored.paymentSnapshot.amountVnd).toBe(q.totalVnd + 30000);
    expect(stored.checkoutSnapshot.quote).toMatchObject({ pickupFeeVnd: 30000, serviceTotalVnd: q.totalVnd });
    const shift = await connection.collection('visits').findOne({ bookingId: stored._id });
    expect(shift.snapshots.care.customerInstructions).toBe('Synthetic extra care request');
    expect(shift.snapshots.pickup).toMatchObject({ feeVnd: 30000, distanceMeters: 2000, policyVersion: 2 });
  } finally {
    await connection.models.Service.updateOne({ _id: service._id }, { $set: { presentation: original.presentation } });
  }
});


test.each([['PER_KM', 'km', { distanceMeters: 2500 }, 25000], ['PER_DAY', 'ngày', { dayCount: 3 }, 30000]])(
  'online %s keeps its approved billing quantity and price', async (billingMode, unitLabel, quantity, expectedBase) => {
    const service = services.find(row => row.code === 'pet-massage');
    const original = await connection.models.Service.findById(service._id).lean();
    const Policy = connection.models.PricingPolicy, Price = connection.models.ServicePriceVersion;
    const policy = await Policy.findOne({serviceId: service._id,status:'APPROVED'}).lean();
    const price = await Price.findOne({serviceId: service._id}).sort({version:-1}).lean();
    try {
      await connection.models.Service.updateOne({_id:service._id},{$set:{'presentation.locations':['HOME'],'presentation.durationMinutes':30}});
      await Policy.collection.updateOne({_id:policy._id},{$set:{billingMode}});
      await Price.collection.updateOne({_id:price._id},{$set:{amountVnd:10000,unitLabel}});
      const q = await pricing.basket(owner.userId,{items:[{...item('pet-massage'),durationMinutes:30,...quantity}]},{onlineBooking:true});
      expect(q.baseVnd).toBe(expectedBase);
      const res = await request(app).post('/api/v1/checkout/bookings')
        .set('Host','localhost').set('Origin','http://localhost').set('x-test-actor','owner')
        .set('x-csrf-token','synthetic-csrf').set('Idempotency-Key','online-billing-'+billingMode).send(input(q)).expect(201);
      const visit=res.body.data.visits[0];
      expect(Date.parse(visit.endAt)-Date.parse(visit.startAt)).toBe((billingMode==='PER_DAY'?3*1440:30)*60000);
    } finally {
      await connection.models.Service.updateOne({_id:service._id},{$set:{presentation:original.presentation}});
      await Policy.collection.updateOne({_id:policy._id},{$set:{billingMode:policy.billingMode}});
      await Price.collection.updateOne({_id:price._id},{$set:{amountVnd:price.amountVnd,unitLabel:price.unitLabel}});
    }
  });

test('BOOK-02 rejects out-of-bounds Dak Lak address at checkout with 422 ADDRESS_OUT_OF_SERVICE_AREA', async () => {
  const outsideId = oid();
  await connection.collection('customeraddresses').insertOne({
    _id: outsideId, ownerId: new mongoose.Types.ObjectId(owner.userId), label: 'Nhà trọ',
    location: 'Quầy Thuốc Dũng Thúy Thôn 7, Phường Buôn Ma Thuột, Tỉnh Đắk Lắk',
    areaCode: 'HANOI_CAU_GIAY', areaLabel: 'Hà Nội', point: { type: 'Point', coordinates: [108.0378, 12.6667] },
    pointConfirmedAt: at, version: 0, state: 'ACTIVE'
  });
  const q = await quote('home-care', 1);
  const body = {
    ...input(q, 'HOME'),
    visits: [{ ...input(q, 'HOME').visits[0], addressId: String(outsideId) }]
  };
  const res = await request(app).post('/api/v1/checkout/bookings')
    .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-test-actor', 'owner')
    .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', 'dak-lak-out-of-bounds').send(body).expect(422);
  expect(res.body.error.code).toBe('ADDRESS_OUT_OF_SERVICE_AREA');
  expect(await connection.collection('bookings').countDocuments()).toBe(0);
});

test('BR-03/04/11 persists pre-checkout careInstructions snapshot v1 before payment and rejects custom required/medication tasks', async () => {
  const q = await quote('home-care', 1);
  const badRequired = {
    ...input(q, 'HOME'),
    careInstructions: {
      pets: [{ petId: String(pet._id), feeding: 'Ăn tối lúc 18h' }],
      tasks: [{ label: 'Ép làm việc bắt buộc', required: true }],
      homeAccessNote: 'Mật khẩu 9988'
    }
  };
  const resReq = await request(app).post('/api/v1/checkout/bookings')
    .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-test-actor', 'owner')
    .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', 'precare-bad-required').send(badRequired).expect(422);
  expect(resReq.body.error.code).toBe('VALIDATION_FAILED');

  const badMed = {
    ...input(q, 'HOME'),
    careInstructions: {
      pets: [{ petId: String(pet._id) }],
      tasks: [{ label: 'Cho bé uống thuốc kháng sinh', required: false }]
    }
  };
  const resMed = await request(app).post('/api/v1/checkout/bookings')
    .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-test-actor', 'owner')
    .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', 'precare-bad-med').send(badMed).expect(422);
  expect(resMed.body.error.code).toBe('MEDICATION_TASK_NOT_ALLOWED');

  const unconfirmedHome = {
    ...input(q, 'HOME'),
    careInstructions: {
      confirmed: false,
      pets: [{ petId: String(pet._id), feeding: 'Hạt + pate lúc 18h' }]
    }
  };
  const resUnconfirmed = await request(app).post('/api/v1/checkout/bookings')
    .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-test-actor', 'owner')
    .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', 'precare-unconfirmed').send(unconfirmedHome).expect(422);
  expect(resUnconfirmed.body.error.code).toBe('CARE_INSTRUCTIONS_CONSENT_REQUIRED');

  const validHome = {
    ...input(q, 'HOME'),
    careInstructions: {
      confirmed: true,
      pets: [{ petId: String(pet._id), feeding: 'Hạt + pate lúc 18h', behavior: 'Hiền, sợ tiếng máy sấy', medicine: 'Theo dõi nhẹ (tham khảo)' }],
      tasks: [{ label: 'Lau bát nước sau khi ăn', required: false }],
      homeAccessNote: 'Chìa khóa gửi bảo vệ'
    }
  };
  validHome.careInstructions.pets[0].behavior = 'a'.repeat(2001);
  await request(app).post('/api/v1/checkout/bookings')
    .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-test-actor', 'owner')
    .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', 'precare-too-long').send(validHome).expect(422);
  validHome.careInstructions.pets[0].behavior = 'a'.repeat(2000);
  const created = await request(app).post('/api/v1/checkout/bookings')
    .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-test-actor', 'owner')
    .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', 'precare-valid-home').send(validHome).expect(201);
  expect(created.body.data.state).toBe('AWAITING_PAYMENT');
  const savedVisit = await connection.collection('visits').findOne({ bookingId: new mongoose.Types.ObjectId(created.body.data.id) });
  expect(savedVisit.careInstructions).toMatchObject({
    version: 1,
    source: 'CUSTOMER_PRE_CHECKOUT',
    homeAccessNote: 'Chìa khóa gửi bảo vệ',
    pets: [expect.objectContaining({ feeding: 'Hạt + pate lúc 18h' })],
    tasks: expect.arrayContaining([
      expect.objectContaining({ label: 'Lau bát nước sau khi ăn', required: false, locked: false })
    ])
  });
  expect(savedVisit.snapshots.checklistItemIds).not.toContain('custom-task-1');

  // FACILITY without pickup strips homeAccessNote cleanly
  const facilityService = services.find(row => row.code === 'pet-massage');
  const origDoc = await connection.models.Service.findById(facilityService._id).lean();
  await connection.models.Service.updateOne({ _id: facilityService._id }, { $set: { 'presentation.locations': ['FACILITY'], 'presentation.durationMinutes': 30 } });
  try {
    const qFac = await pricing.basket(owner.userId, { items: [{ ...item('pet-massage'), durationMinutes: 30 }] }, { onlineBooking: true });
    const facBase = input(qFac, 'FACILITY');
    const facBody = {
      ...facBase,
      visits: facBase.visits.map(v => ({ ...v, startAt: new Date(at.getTime() + 48 * 3600000).toISOString() })),
      careInstructions: {
        confirmed: true,
        pets: [{ petId: String(pet._id), feeding: 'Khẩu phần tại cửa hàng' }],
        tasks: [{ label: 'Giữ khăn riêng của bé', required: false }],
        homeAccessNote: 'Cổng nhà riêng'
      }
    };
    const resFac = await request(app).post('/api/v1/checkout/bookings')
      .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-test-actor', 'owner')
      .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', 'precare-valid-facility').send(facBody).expect(201);
    const facVisit = await connection.collection('visits').findOne({ bookingId: new mongoose.Types.ObjectId(resFac.body.data.id) });
    expect(facVisit.careInstructions.homeAccessNote).toBe('');
    expect(facVisit.careInstructions.tasks).toContainEqual(expect.objectContaining({ label: 'Giữ khăn riêng của bé', required: false }));
  } finally {
    await connection.models.Service.updateOne({ _id: facilityService._id }, { $set: { presentation: origDoc.presentation } });
  }
});

test('GBR-10: Hanoi open-ward addresses "12 phố Huế, Hai Bà Trưng" and "12 phố Hải Phòng" (without "Hà Nội") pass availability and home checkout', async () => {
  const hueId = oid(), haiPhongId = oid();
  await connection.collection('customeraddresses').insertMany([
    {
      _id: hueId, ownerId: new mongoose.Types.ObjectId(owner.userId), label: 'Nhà phố Huế',
      location: '12 phố Huế, Hai Bà Trưng', areaCode: 'DISTRICT_HAI_BA_TRUNG',
      point: { type: 'Point', coordinates: [105.852, 21.015] }, pointConfirmedAt: at, version: 0, state: 'ACTIVE'
    },
    {
      _id: haiPhongId, ownerId: new mongoose.Types.ObjectId(owner.userId), label: 'Nhà phố Hải Phòng',
      location: '12 phố Hải Phòng', areaCode: 'DISTRICT_HAI_BA_TRUNG',
      point: { type: 'Point', coordinates: [105.852, 21.015] }, pointConfirmedAt: at, version: 0, state: 'ACTIVE'
    }
  ]);
  try {
    for (const [index, addrId] of [[0, hueId], [1, haiPhongId]]) {
      const q = await quote('home-care', 1);
      const base = input(q, 'HOME');
      const body = {
        ...base,
        visits: [{
          ...base.visits[0],
          startAt: new Date(at.getTime() + (72 + index * 24) * 3600000).toISOString(),
          addressId: String(addrId)
        }]
      };
      await expect(availability.search(owner, { quoteId: q.quoteId, visit: body.visits[0] }))
        .resolves.toMatchObject({ complete: true });
      const res = await request(app).post('/api/v1/checkout/bookings')
        .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-test-actor', 'owner')
        .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', `gbr10-hanoi-street-${index}`).send(body).expect(201);
      expect(res.body.data.id).toBeTruthy();
    }
  } finally {
    await connection.collection('customeraddresses').deleteMany({ _id: { $in: [hueId, haiPhongId] } });
  }
});

test('GBR-53: pickup quotes and confirms by road distance even when confirmed coordinates fall outside the Hanoi bounding box', async () => {
  const service = services.find(row => row.code === 'pet-massage');
  const original = await connection.models.Service.findById(service._id).lean();
  const outsideBoundsId = oid();
  await connection.collection('customeraddresses').insertOne({
    _id: outsideBoundsId, ownerId: new mongoose.Types.ObjectId(owner.userId), label: 'Nhà ngoại thành',
    location: '99 Khu đô thị Ecopark, Văn Giang', areaCode: 'DISTRICT_GIA_LAM',
    point: { type: 'Point', coordinates: [106.25, 21.05] }, pointConfirmedAt: at, version: 0, state: 'ACTIVE'
  });
  let distance = 2500, routeFailure = null;
  const pickup = createCounterPickupService({
    connection,
    facilityCoordinates: [105.85, 21.02],
    routeDistance: async () => {
      if (routeFailure) throw routeFailure;
      return distance;
    },
    settings: {
      current: async () => ({
        version: 1,
        maxKm: 5,
        tiers: [
          { fromKm: 0, toKm: 3, feeVnd: 20000 },
          { fromKm: 3, toKm: 5, feeVnd: 35000 }
        ]
      })
    }
  });
  const online = createBookingCheckoutService({
    connection, clock: () => +at, selectionGuard: availability.guard,
    provider, webOrigin: 'http://127.0.0.1:5188', facilityAddress: 'Synthetic facility address', pickup, onlineCheckout: true
  });
  try {
    await connection.models.Service.updateOne({ _id: service._id }, { $set: { 'presentation.locations': ['FACILITY'], 'presentation.durationMinutes': 30 } });
    const q = await pricing.basket(owner.userId, { items: [{ ...item('pet-massage'), durationMinutes: 30 }] }, { onlineBooking: true });
    const body = input(q, 'FACILITY');

    // Within distance band -> quotes fee for both online and counter, and confirms UC-25 booking
    const quotedOnline = await pickup.quoteForCustomer(owner.userId, String(outsideBoundsId));
    expect(quotedOnline).toMatchObject({ allowed: true, distanceKm: 2.5, feeVnd: 20000, policyVersion: 1 });
    const quotedCounter = await pickup.quote({ state: 'ACTIVE', roles: ['SALE_STAFF'] }, { customerId: owner.userId, addressId: String(outsideBoundsId) });
    expect(quotedCounter).toMatchObject({ allowed: true, distanceKm: 2.5, feeVnd: 20000 });
    body.visits[0].pickup = { addressId: String(outsideBoundsId), policyVersion: quotedOnline.policyVersion, expectedFeeVnd: quotedOnline.feeVnd };

    // Beyond longest band -> MSG172 (PICKUP_DISTANCE_EXCEEDED)
    distance = 7200;
    const farQuote = await pickup.quoteForCustomer(owner.userId, String(outsideBoundsId));
    expect(farQuote).toMatchObject({ allowed: false, distanceKm: 7.2, maxKm: 5 });
    await expect(online.confirm(owner, body, 'gbr53-outside-bounds-far')).rejects.toMatchObject({
      status: 422, code: 'PICKUP_DISTANCE_EXCEEDED', details: { distanceKm: 7.2, maxKm: 5 }
    });

    // Route calculation error -> MSG173 (PICKUP_DISTANCE_UNAVAILABLE)
    routeFailure = new Error('OSRM timeout');
    await expect(pickup.quoteForCustomer(owner.userId, String(outsideBoundsId))).rejects.toThrow('OSRM timeout');
    routeFailure = null;
    distance = NaN;
    await expect(online.confirm(owner, body, 'gbr53-outside-bounds-unavailable')).rejects.toMatchObject({
      status: 503, code: 'PICKUP_DISTANCE_UNAVAILABLE'
    });

    // Back within distance band -> confirms UC-25 booking with pickup fee
    distance = 2500;
    const booked = await online.confirm(owner, body, 'gbr53-outside-bounds-ok');
    const stored = await connection.collection('bookings').findOne({ _id: new mongoose.Types.ObjectId(booked.id) });
    expect(stored.paymentSnapshot.amountVnd).toBe(q.totalVnd + 20000);
  } finally {
    await connection.models.Service.updateOne({ _id: service._id }, { $set: { presentation: original.presentation } });
    await connection.collection('customeraddresses').deleteOne({ _id: outsideBoundsId });
  }
});

test('GBR-10: home visit remains blocked with MSG18 when Admin pauses the address service area', async () => {
  await connection.collection('serviceareas').insertMany([
    { _id: 'coverage-policy', level: 'CONTROL', enabled: false, version: 1, guardVersion: 1, sourceVersion: 'test' },
    { _id: 'DISTRICT_HAI_BA_TRUNG', level: 'DISTRICT', label: 'Khu vực Hai Bà Trưng', enabled: false, version: 1, sourceVersion: 'test' }
  ]);
  try {
    const q = await quote('home-care', 1);
    const body = input(q, 'HOME');
    await expect(availability.search(owner, { quoteId: q.quoteId, visit: body.visits[0] }))
      .rejects.toMatchObject({
        status: 422,
        code: 'ADDRESS_OUT_OF_SERVICE_AREA',
        message: 'Rất tiếc, chúng tôi chưa phục vụ địa chỉ này.'
      });
    const res = await request(app).post('/api/v1/checkout/bookings')
      .set('Host', 'localhost').set('Origin', 'http://localhost').set('x-test-actor', 'owner')
      .set('x-csrf-token', 'synthetic-csrf').set('Idempotency-Key', 'gbr10-admin-paused-area').send(body).expect(422);
    expect(res.body.error.code).toBe('ADDRESS_OUT_OF_SERVICE_AREA');
    expect(res.body.error.message).toBe('Rất tiếc, chúng tôi chưa phục vụ địa chỉ này.');
  } finally {
    await connection.collection('serviceareas').deleteMany({ _id: { $in: ['coverage-policy', 'DISTRICT_HAI_BA_TRUNG'] } });
  }
});
