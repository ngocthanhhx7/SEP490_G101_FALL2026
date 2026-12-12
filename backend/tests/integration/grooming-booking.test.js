import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import { createServer } from 'node:http';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { counterBookingRuntimeModule } from '../../src/routes/counter-booking.routes.js';
import { groomingRuntimeModule } from '../../src/routes/grooming.routes.js';
import { registerModules } from '../../src/routes/module-registry.js';
import { requestId, errorHandler } from '../../src/middlewares/http.js';
import { provisionInitialCatalog } from '../../src/services/initial-catalog-provisioning.service.js';
import { provisionServiceDetails } from '../../src/services/service-details-provisioning.service.js';
import { provisionDemoCatalog } from '../../src/services/demo-catalog-provisioning.service.js';
import { provisionCustomerTierStorage } from '../../src/services/customer-tier-storage.service.js';
import { provisionGroomingStorage } from '../../src/services/grooming/grooming-storage.service.js';
import { createGroomingShopServices } from '../../src/services/grooming/grooming-shop-services.service.js';
import { createShopShiftSource } from '../../src/services/grooming/shop-shift-source.service.js';
import { createGroomingSlots } from '../../src/services/grooming/grooming-slots.service.js';
import { createGroomingDiscountHold } from '../../src/services/grooming/grooming-discount-hold.service.js';
import { createPricingRepository } from '../../src/services/pricing/pricing.repository.js';
import { groomingModels } from '../../src/models/grooming-appointment.model.js';
import { payrollModels } from '../../src/models/payroll.model.js';
import { employeeSchedulingModels } from '../../src/models/employee-scheduling.model.js';
import { productSalesModels } from '../../src/models/product.model.js';
import { serviceModel } from '../../src/models/service.model.js';
import { publicPolicyVersionModel } from '../../src/models/public-policy-version.model.js';
import { groomingLocalDate, groomingSlotKey } from '../../src/utils/grooming-slot-time.js';
import { createGroomingBooking } from '../../src/services/grooming/grooming-booking.service.js';
import { createGroomingAppointmentCode } from '../../src/services/grooming/grooming-appointment-code.service.js';
import { createCounterCheckout } from '../../src/services/counter-booking/counter-checkout.service.js';
import { createCounterPickupService } from '../../src/services/counter-booking/counter-pickup.service.js';
import { createBookingRefundBilling } from '../../src/services/complaints/booking-refund-billing.service.js';
import { createBookingCancellationService } from '../../src/services/booking-proposals/booking-cancellation.service.js';
import { createBookingCheckoutService } from '../../src/services/booking-proposals/booking-checkout.service.js';
import { createPricingService } from '../../src/services/pricing/pricing.service.js';
import { provisionFinanceSources } from '../../src/services/settlements/source-provisioning.js';
import { notificationModels } from '../../src/models/notification.model.js';
import { createMongoPaymentWebhookRepository } from '../../src/services/providers/payos/mongo-payment-webhook.repository.js';
import { createPayosPaymentWebhookService } from '../../src/services/providers/payos/payment-webhook.service.js';
import { hasUnpaidGrooming } from '../../src/services/grooming/grooming-unpaid.service.js';

const oid = () => new mongoose.Types.ObjectId();
const ADDRESS = 'Cửa hàng Paw World, 25 Láng Hạ, Đống Đa';
const RESPONSIBILITY_VERSION = 'synthetic-overlap-policy';
const RESPONSIBILITY_HASH = 'synthetic-v1';
const counterPolicyConsent = (source = {}) => ({
  acceptResponsibilityPolicy: true,
  responsibilityPolicyVersionId: source?.responsibilityPolicy?.versionId ?? RESPONSIBILITY_VERSION,
  responsibilityPolicyContentHash: source?.responsibilityPolicy?.contentHash ?? RESPONSIBILITY_HASH
});
const DAY = 86400000, HOUR = 3600000;
// The clock sits on the day after provisioning so every catalog version is already effective.
const TODAY = groomingLocalDate(Date.now() + DAY);
const at = (date, time) => new Date(`${date}T${time}:00+07:00`);
const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const NOW = at(TODAY, '08:00').getTime();
const SHOP_CODES = ['pet-bathing', 'hair-trimming', 'nail-trimming', 'ear-eye-cleaning', 'coat-brushing'];
const WINDOWS = [1, 2, 3, 4, 5, 6, 7].flatMap(weekday => [
  { weekday, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'SHOP' }, { weekday, startLocalTime: '14:00', endLocalTime: '17:00', workLocation: 'SHOP' }
]);
let actors, replica, connection, server, base, db, services, pets, repository, payroll, scheduling, product, counterGrooming;
const sid = code => String(services[code]);
const callApi = (method, path, role, csrf = true) => {
  const req = request(base)[method](path);
  if (role) req.set('x-test-role', role);
  if (method !== 'get') { req.set('Origin', base); if (csrf) req.set('X-CSRF-Token', 'synthetic-csrf'); }
  return req;
};
const call = (method, path, role = 'CUSTOMER', csrf = true) => callApi(method, '/api/v1/grooming' + path, role, csrf);
const pet = (name, code, answers = {}) => ({ petId: String(pets[name]._id), serviceIds: code.map(sid), answers: { biteOrScratch: 'NO', skinCondition: 'NO', ...answers } });
const slotBody = (date, ...rows) => ({ date, pets: rows.map(({ petId, serviceIds }) => ({ petId, serviceIds })) });
const slotsOf = async (date, ...rows) => (await call('post', '/slots').send(slotBody(date, ...rows)).expect(200)).body.data.slots;
const times = slots => slots.map(slot => `${slot.time}:${slot.state[0]}`);
async function reserve(sitterId, time) {
  const start = at(addDays(TODAY, 1), time);
  await db.collection('groomingappointments').insertOne({ code: `SYNTHETIC-${oid()}`, requestReceipt: { key: String(oid()) }, status: 'BOOKED', slot: { startAt: start, endAt: new Date(+start + HOUR) },
    pets: [{ reservedSitterId: sitterId, petId: oid(), status: 'BOOKED', durationMinutes: 60 }] });
}

async function sitter({ type = 'FULL_TIME', codes = SHOP_CODES, windows = WINDOWS, dayOff = [], capabilityActive = true, verified = true,
  signedAt = new Date(NOW - 30 * DAY), effectiveAt = new Date(NOW - 30 * DAY), endsAt, synthetic = false, statusActive = true } = {}) {
  const _id = oid();
  await db.collection('users').insertOne({ _id, displayName: `Synthetic sitter ${_id}`, roles: ['PET_SITTER'], state: 'ACTIVE', ...(synthetic ? { synthetic: true } : {}) });
  await db.collection('sitterstatuses').insertOne({ userId: _id, status: statusActive ? 'ACTIVE' : 'SUSPENDED' });
  await payroll.EmploymentContract.create({ employeeId: _id, version: 1, employmentType: type, salaryBasis: 'GROSS', monthlyBaseVnd: 10000000, payCycle: 'MONTHLY',
    weeklyMinutes: 2400, signedAt, effectiveAt, ...(endsAt ? { endsAt } : {}), contractReference: 'SYNTHETIC-FIXTURE', workplaceRegion: 1,
    workplaceReference: 'Synthetic shop', ...(verified ? { verifiedBy: oid() } : { verifiedBy: oid() }), recordedAt: new Date(NOW - 30 * DAY) });
  if (!verified) await payroll.EmploymentContract.collection.updateOne({ employeeId: _id }, { $unset: { verifiedBy: '' } });
  await db.collection('aisitterprofiles').insertOne({ userId: _id, serviceIds: codes.map(code => services[code]), active: capabilityActive, dayOffDates: [], species: ['DOG', 'CAT'], maxWeightKg: 150, maxPets: 1, allowedTraits: [] });
  await scheduling.EmployeeAvailability.create({ _id: String(_id), zone: 'Asia/Ho_Chi_Minh', workingWindows: windows, areas: [], dayOffDates: dayOff, state: 'ACTIVE', version: 1, effectiveFrom: '2000-01-01' });
  await scheduling.EmployeeAvailabilityRevision.create({ sitterId: String(_id), effectiveFrom: '2000-01-01', version: 1, workingWindows: windows });
  return _id;
}

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_grooming_booking' }).asPromise();
  db = connection.db;
  await provisionInitialCatalog({ connection }); await provisionServiceDetails(connection); await provisionDemoCatalog({ connection });
  repository = createPricingRepository(connection);
  for (const model of Object.values(repository.models)) { await model.createCollection(); await model.createIndexes(); }
  payroll = payrollModels(connection); scheduling = employeeSchedulingModels(connection); product = productSalesModels(connection);
  for (const model of [...Object.values(payroll), ...Object.values(scheduling)]) { await model.createCollection(); await model.createIndexes(); }
  for (const name of ['users', 'bookings', 'payments', 'productorders', 'sitterstatuses', 'aisitterprofiles', 'visits']) await db.createCollection(name).catch(() => {});
  await provisionCustomerTierStorage(connection); await provisionGroomingStorage(connection);
  await provisionFinanceSources(connection);
  const policy = publicPolicyVersionModel(connection);
  await policy.createCollection();
  await policy.create({
    slug: 'booking', versionId: RESPONSIBILITY_VERSION, status: 'APPROVED', title: 'Synthetic booking policy',
    purpose: 'Synthetic fixture', effectiveAt: new Date(NOW - 1), approvedAt: new Date(NOW - 1),
    approvedBy: 'synthetic', sourceRef: 'synthetic-occupancy-fixture', contentHash: 'synthetic-v1', sections: []
  });
  for (const model of Object.values(notificationModels(connection))) { await model.createCollection(); await model.createIndexes(); }
  await db.collection('customer_tier_policies').updateOne({ _id: 'current' }, { $set: {
    state: 'APPROVED', approvedAt: new Date(0), approvedBy: 'synthetic-reviewer', approvalReference: 'synthetic-fixture-only' } });
  const rows = await serviceModel(connection).find({}).select('code').lean();
  services = Object.fromEntries(rows.map(row => [row.code, row._id]));
  await repository.models.PetBreed.create([{ code: 'dog-mixed', name: 'Synthetic dog', species: 'DOG', active: true, source: 'synthetic fixture' },
    { code: 'cat-mixed', name: 'Synthetic cat', species: 'CAT', active: true, source: 'synthetic fixture' }]);
  const session = { authenticate: async req => actors[req.get('x-test-role')] ? { ...actors[req.get('x-test-role')], expiresAt: NOW + HOUR } : null,
    verifyCsrf: async (_actor, token) => token === 'synthetic-csrf' };
  const app = express(); app.use(express.json(), requestId);
  const runtime = { connection, sessionService: session, clock: () => NOW, config: { auth: { enabled: true } } };
  counterGrooming = groomingRuntimeModule({ ...runtime, env: { GROOMING_BOOKING_ENABLED: 'true', BOOKING_FACILITY_ADDRESS: ADDRESS } });
  const counter = counterBookingRuntimeModule({
    ...runtime, env: { COUNTER_BOOKING_ENABLED: 'true', FINANCE_SOURCES_ENABLED: 'true' },
    grooming: counterGrooming, bookingCheckout: createBookingCheckoutService({ connection, clock: runtime.clock }),
    services: { directory: {}, pickup: {} }
  });
  registerModules(app, [counterGrooming, counter]);
  app.use(errorHandler(() => {}));
  server = createServer(app); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
}, 600000);
afterAll(async () => { await new Promise(resolve => server?.close(resolve) ?? resolve()); await connection?.close(); await replica?.stop(); }, 30000);

beforeEach(async () => {
  // The shared server keeps rate-limit counters by user ID across requests.
  actors = Object.fromEntries(['CUSTOMER', 'CUSTOMER2', 'STAFF', 'SALE_STAFF', 'PET_SITTER', 'ADMIN'].map(role =>
    [role, { userId: String(oid()), roles: [role === 'CUSTOMER2' ? 'CUSTOMER' : role], state: 'ACTIVE' }]));
  for (const name of ['users', 'sitterstatuses', 'aisitterprofiles', 'visits', 'bookings', 'customer_tiers']) await db.collection(name).deleteMany({});
  for (const model of [payroll.EmploymentContract, scheduling.EmployeeAvailability, scheduling.EmployeeAvailabilityRevision, ...Object.values(groomingModels(connection))]) await model.deleteMany({});
  await product.ProductCustomerRefusal.collection.deleteMany({});
  await repository.models.Pet.deleteMany({});
  await db.collection('customer_tier_policies').updateOne({ _id: 'current' }, { $set: { state: 'APPROVED' } });
  await repository.models.PricingPolicy.updateMany({ status: 'RETIRED', approvalSource: 'synthetic-restore' }, { $set: { status: 'APPROVED' } });
  await db.collection('users').insertMany(Object.values(actors).map(actor => ({ _id: new mongoose.Types.ObjectId(actor.userId), roles: actor.roles, state: 'ACTIVE' })));
  const owner = actors.CUSTOMER.userId;
  const make = (name, species, breedCode, weightKg, more = {}) => repository.models.Pet.create({ ownerId: owner, name, species, breedCode, weightKg, traits: [], careNeedsConfirmed: true, ...more });
  pets = { Milo: await make('Milo', 'DOG', 'dog-mixed', 12), Bo: await make('Bơ', 'DOG', 'dog-mixed', 4), Muop: await make('Mướp', 'CAT', 'cat-mixed', 4) };
});

async function overlappingBookings(counterKind = null) {
  // Home care is unassigned, so no shared sitter can hide a missing pet check.
  await sitter();
  const customer = actors.CUSTOMER;
  const date = addDays(TODAY, 1), startAt = at(date, '09:00').toISOString();
  const petId = String(pets.Bo._id);
  const address = await repository.models.CustomerAddress.create({ ownerId: customer.userId,
    label: 'Synthetic home', location: 'Synthetic address', pointConfirmedAt: new Date(NOW), areaCode: 'DISTRICT_HAI_BA_TRUNG',
    point: { type: 'Point', coordinates: [105.85, 21.02] }, version: 0 });
  const pricing = createPricingService({ repository, clock: () => NOW });
  const checkout = createBookingCheckoutService({ connection, clock: () => NOW, onlineCheckout: true });
  const home = await pricing.basket(customer.userId, { items: [
    { serviceId: sid('home-care'), petIds: [petId], durationMinutes: 60, visitCount: 1 }
  ] }, { onlineBooking: true });
  const rows = [pet('Bo', ['pet-bathing'])];
  const grooming = await counterGrooming.pricing.price(customer.userId, { pets: rows });
  const counter = createCounterCheckout({ connection, clock: () => NOW, pricing, checkout, grooming: counterGrooming });
  const preview = counterKind && await counter.preview(actors.ADMIN, {
    customerId: customer.userId, date, slot: '09:00', paymentMethod: 'COUNTER_CASH', pickup: { enabled: false },
    lines: counterKind === 'grooming' ? [{ serviceId: sid('pet-bathing'), location: 'FACILITY', petIds: [petId] }]
      : [{ serviceId: sid('home-care'), location: 'HOME', petIds: [petId], addressId: String(address._id), visitCount: 1, starts: [startAt] }],
    answers: counterKind === 'grooming' ? [{ petId, ...rows[0].answers }] : []
  });
  return {
    bookHome: () => checkout.confirm(customer, {
      quoteId: home.quoteId, acceptServicePolicies: true, responsibilityPolicyVersionId: RESPONSIBILITY_VERSION,
      careInstructionsConsent: { petId, petVersion: pets.Bo.version },
      visits: [{ itemIndex: 0, startAt, location: 'HOME', addressId: String(address._id) }]
    }, 'online-overlap-home'),
    bookGrooming: () => call('post', '/appointments').set('Idempotency-Key', 'online-overlap-grooming')
      .send({ startAt, pets: rows, expectedTotalVnd: grooming.totalVnd }),
    bookCounter: () => counter.checkout(actors.ADMIN, { previewId: preview.previewId, ...counterPolicyConsent(preview) }, 'counter-overlap-pet')
  };
}

test('online grooming then home care rejects the overlap and accepts the cancelled grooming slot', async () => {
  const { bookHome, bookGrooming } = await overlappingBookings();
  const appointment = (await bookGrooming().expect(201)).body.data;
  await expect(bookHome()).rejects.toMatchObject({ code: 'VISIT_SCHEDULE_OVERLAP' });
  expect(await db.collection('visits').countDocuments()).toBe(0);
  await call('post', '/appointments/' + appointment.id + '/cancel').set('Idempotency-Key', 'cancel-overlap-grooming').send({}).expect(200);
  await expect(bookHome()).resolves.toMatchObject({ visits: expect.any(Array) });
});

test('online home care then grooming rejects the overlap with a legacy string pet ID', async () => {
  const { bookHome, bookGrooming } = await overlappingBookings();
  await bookHome();
  const home = await db.collection('visits').findOne();
  await db.collection('visits').updateOne({ _id: home._id }, { $set: { petIds: home.petIds.map(String) } });
  const conflict = await bookGrooming().expect(409);
  expect(conflict.body.error.code).toBe('VISIT_SCHEDULE_OVERLAP');
  expect(await db.collection('groomingappointments').countDocuments()).toBe(0);
});

test('concurrent online home care and grooming commit exactly one active reservation', async () => {
  const { bookHome, bookGrooming } = await overlappingBookings();
  const [home, groom] = await Promise.allSettled([bookHome(), bookGrooming()]);
  expect(groom.status).toBe('fulfilled');
  if (home.status === 'fulfilled') {
    expect(groom.value.status).toBe(409);
    expect(groom.value.body.error.code).toBe('VISIT_SCHEDULE_OVERLAP');
  } else {
    expect(home.reason).toMatchObject({ code: 'VISIT_SCHEDULE_OVERLAP' });
    expect(groom.value.status).toBe(201);
  }
  expect(await db.collection('visits').countDocuments() +
    await db.collection('groomingappointments').countDocuments()).toBe(1);
});

test.each(['grooming', 'home'])('counter %s rechecks a conflicting online reservation created after preview', async counterKind => {
  const { bookCounter, bookGrooming, bookHome } = await overlappingBookings(counterKind);
  if (counterKind === 'grooming') await bookHome();
  else await bookGrooming().expect(201);
  const receipts = await db.collection('payments').countDocuments({ counterReceiptId: { $exists: true } });
  await expect(bookCounter()).rejects.toMatchObject({ code: 'VISIT_SCHEDULE_OVERLAP' });
  expect(await db.collection('payments').countDocuments({ counterReceiptId: { $exists: true } })).toBe(receipts);
  expect(await db.collection('visits').countDocuments() +
    await db.collection('groomingappointments').countDocuments()).toBe(1);
});

test('UC-96 T2: a home care and a walk for one pet create two bookings and one verified receipt', async () => {
  const counter = createCounterCheckout({ connection, clock: () => NOW,
    pricing: createPricingService({ repository, clock: () => NOW }),
    checkout: createBookingCheckoutService({ connection, clock: () => NOW }), grooming: counterGrooming });
  const date = addDays(TODAY, 1), petId = String(pets.Bo._id);
  const address = await repository.models.CustomerAddress.create({ ownerId: actors.CUSTOMER.userId,
    label: 'Synthetic home', location: 'Synthetic address', pointConfirmedAt: new Date(NOW), areaCode: 'DISTRICT_HAI_BA_TRUNG',
    point: { type: 'Point', coordinates: [105.85, 21.02] }, version: 0 });
  const lines = ['home-care', 'dog-walking'].map((code, index) => ({
    serviceId: sid(code), location: index ? 'OUTDOOR' : 'HOME', petIds: [petId], addressId: String(address._id),
    visitCount: 1, starts: [at(date, index ? '16:00' : '14:00').toISOString()]
  }));
  const expected = await Promise.all(lines.map(line => counter.preview(actors.ADMIN, {
    customerId: actors.CUSTOMER.userId, date, slot: '09:00', paymentMethod: 'COUNTER_CASH',
    lines: [line], pickup: { enabled: false }
  })));
  const quote = await counter.preview(actors.ADMIN, {
    customerId: actors.CUSTOMER.userId, date, slot: '09:00', paymentMethod: 'COUNTER_CASH',
    lines, pickup: { enabled: false }
  });
  const result = await counter.checkout(actors.ADMIN, { previewId: quote.previewId, ...counterPolicyConsent(quote) }, 'counter-split-service-pet');
  const bookings = await db.collection('bookings').find({ counterCheckoutId: result.receiptId }).toArray();
  expect(bookings).toHaveLength(2);
  expect(result.bookingIds).toEqual(expect.arrayContaining(bookings.map(row => String(row._id))));
  expect(quote.totalVnd).toBe(expected.reduce((sum, row) => sum + row.totalVnd, 0));
  expect(await db.collection('payments').countDocuments({ counterReceiptId: result.receiptId })).toBe(1);
  const billing = createBookingRefundBilling({ connection });
  for (const [index, bookingId] of result.bookingIds.entries()) {
    expect(await billing.read({ bookingId })).toMatchObject({ basisAmountVnd: expected[index].totalVnd });
    const booking = bookings.find(row => String(row._id) === bookingId);
    expect(booking).toMatchObject({ paymentState: 'PAID', state: 'DISPATCH_PENDING',
      paymentSnapshot: { amountVnd: expected[index].totalVnd } });
    const visits = await db.collection('visits').find({ bookingId: booking._id }).toArray();
    expect(visits).toHaveLength(1);
    expect(String(visits[0].serviceId)).toBe(lines[index].serviceId);
    expect(visits[0].petIds.map(String)).toEqual([petId]);
  }
});

test('counter mixed cash checkout commits one booking and one spa appointment, and replays without duplicate receipts', async () => {
  await sitter();
  const counter = createCounterCheckout({ connection, clock: () => NOW,
    pricing: createPricingService({ repository, clock: () => NOW }),
    checkout: createBookingCheckoutService({ connection, clock: () => NOW, facilityAddress: ADDRESS, facilityCoordinates: [105.81, 21.02] }),
    grooming: counterGrooming });
  const date = addDays(TODAY, 1), petId = String(pets.Bo._id);
  const input = { customerId: actors.CUSTOMER.userId, date, slot: '09:00', paymentMethod: 'COUNTER_CASH',
    lines: [
      { serviceId: sid('pet-bathing'), location: 'FACILITY', petIds: [petId] },
      { serviceId: sid('nail-trimming'), location: 'FACILITY', petIds: [petId] },
      { serviceId: sid('basic-health-check'), location: 'FACILITY', petIds: [petId], visitCount: 1, starts: [at(date, '14:00').toISOString()] }
    ], pickup: { enabled: false }, answers: [{ petId, biteOrScratch: 'YES', skinCondition: 'NO' }] };
  const quote = await counter.preview(actors.ADMIN, input);
  expect(quote.totalVnd).toBeGreaterThan(0);
  expect(await db.collection('bookings').countDocuments()).toBe(0);
  expect(await db.collection('groomingappointments').countDocuments()).toBe(0);
  const result = await counter.checkout(actors.ADMIN, { previewId: quote.previewId, ...counterPolicyConsent(quote) }, 'mixed-cash-test');
  expect(result).toMatchObject({ paid: true, status: 'PAID', totalVnd: quote.totalVnd });
  expect(result.bookingAmountVnd + result.groomingAmountVnd).toBe(quote.totalVnd);
  expect(await db.collection('bookings').countDocuments()).toBe(1);
  expect(await db.collection('groomingappointments').countDocuments()).toBe(1);
  expect(await db.collection('payments').countDocuments({ counterReceiptId: result.receiptId })).toBe(1);
  const savedBooking = await db.collection('bookings').findOne({ counterCheckoutId: result.receiptId });
  const savedSpa = await db.collection('groomingappointments').findOne({ counterCheckoutId: result.receiptId });
  const receipt = await db.collection('payments').findOne({ counterReceiptId: result.receiptId });
  expect(savedBooking).toMatchObject({ createdChannel: 'COUNTER', state: 'DISPATCH_PENDING', paymentState: 'PAID' });
  expect(savedSpa).toMatchObject({ createdChannel: 'COUNTER', counterPaymentState: 'PAID',
    payment: { method: 'CASH', amountVnd: result.groomingAmountVnd } });
  expect(receipt.receiptMoney.amountVnd).toBe(result.bookingAmountVnd);
  expect(receipt.counterTotalVnd).toBe(quote.totalVnd);
  await db.collection('groomingappointments').updateOne({ _id: savedSpa._id }, { $set: { handedBackAt: new Date(NOW) } });
  expect(await hasUnpaidGrooming(connection, actors.CUSTOMER.userId)).toBe(false);
  await db.collection('groomingappointments').updateOne({ _id: savedSpa._id }, { $set: {
    'pets.0.surchargeConsent': true, 'pets.0.surchargeVnd': 30000 } });
  expect(await hasUnpaidGrooming(connection, actors.CUSTOMER.userId)).toBe(true);
  await db.collection('groomingappointments').updateOne({ _id: savedSpa._id },
    { $set: { 'payment.amountVnd': result.groomingAmountVnd + 30000 } });
  expect(await hasUnpaidGrooming(connection, actors.CUSTOMER.userId)).toBe(false);
  expect(await counter.checkout(actors.ADMIN, { previewId: quote.previewId, ...counterPolicyConsent(quote) }, 'mixed-cash-test')).toEqual(result);
  await expect(counter.checkout(actors.ADMIN, { previewId: quote.previewId, ...counterPolicyConsent(quote) }, 'mixed-cash-other')).rejects.toMatchObject({ code: 'QUOTE_ALREADY_USED' });
});

test('wrong-profile correction records each unstarted part once and preserves active work', async () => {
  const { createCounterProfileCorrection } = await import('../../src/services/counter-booking/counter-profile-correction.service.js');
  await sitter();
  const counter = createCounterCheckout({ connection, clock: () => NOW,
    pricing: createPricingService({ repository, clock: () => NOW }),
    checkout: createBookingCheckoutService({ connection, clock: () => NOW, facilityAddress: ADDRESS, facilityCoordinates: [105.81, 21.02] }),
    grooming: counterGrooming });
  const date = addDays(TODAY, 1), petId = String(pets.Bo._id), draftId = '9e31493e-68c9-4638-8c7b-85ccd673cdea';
  await db.collection('pets').updateOne({ _id: pets.Bo._id },
    { $set: { counterCart: { draftId, createdBy: actors.ADMIN.userId } } });
  await db.collection('pets').updateOne({ _id: pets.Muop._id },
    { $set: { counterCart: { draftId, createdBy: actors.ADMIN.userId } } });
  const input = { customerId: actors.CUSTOMER.userId, draftId, date, slot: '09:00', paymentMethod: 'COUNTER_CASH',
    lines: [{ serviceId: sid('pet-bathing'), location: 'FACILITY', petIds: [petId] },
      { serviceId: sid('basic-health-check'), location: 'FACILITY', petIds: [petId],
        visitCount: 2, starts: [at(date, '14:00').toISOString(), at(addDays(date, 1), '14:00').toISOString()] }],
    pickup: { enabled: false }, answers: [{ petId, biteOrScratch: 'NO', skinCondition: 'NO' }] };
  const quote = await counter.preview(actors.ADMIN, input);
  const receipt = await counter.checkout(actors.ADMIN, { previewId: quote.previewId, ...counterPolicyConsent(quote) }, 'wrong-profile-mixed');
  const booking = await db.collection('bookings').findOne({ counterCheckoutId: receipt.receiptId });
  const [started, pending] = await db.collection('visits').find({ bookingId: booking._id }).sort({ startAt: 1 }).toArray();
  await db.collection('visits').updateOne({ _id: started._id },
    { $set: { state: 'IN_PROGRESS', sitterId: new mongoose.Types.ObjectId(actors.PET_SITTER.userId), checkedInAt: new Date(NOW) } });
  const correction = createCounterProfileCorrection({ connection, clock: () => NOW });
  const reason = { reason: 'Hồ sơ khách bị chọn nhầm tại quầy' };
  await expect(correction.correct(actors.CUSTOMER, receipt.receiptId, reason)).rejects.toMatchObject({ status: 403 });
  const result = await correction.correct(actors.STAFF, receipt.receiptId, reason);
  expect(result).toMatchObject({ refundVnd: receipt.bookingAmountVnd / 2 + receipt.groomingAmountVnd,
    started: [{ kind: 'VISIT', id: String(started._id) }] });
  expect(await correction.correct(actors.ADMIN, receipt.receiptId, reason)).toEqual(result);
  expect(await db.collection('visits').findOne({ _id: started._id })).toMatchObject({ state: 'IN_PROGRESS', counterProfileHidden: true });
  expect(await db.collection('visits').findOne({ _id: pending._id })).toMatchObject({ state: 'CANCELLED', cancellationFeeVnd: 0 });
  expect(await db.collection('pets').findOne({ _id: pets.Bo._id })).toMatchObject({ state: 'ARCHIVED' });
  expect(await db.collection('pets').findOne({ _id: pets.Milo._id })).toMatchObject({ state: 'ACTIVE' });
  expect(await db.collection('pets').findOne({ _id: pets.Muop._id })).toMatchObject({ state: 'ARCHIVED' });
  const refunds = db.collection('refunds');
  expect(await refunds.countDocuments({ counterReceiptId: receipt.receiptId })).toBe(2);
  const proposal = { kind: 'VISIT', id: String(started._id), amountVnd: 10000, reason: 'Xác minh số tiền hoàn' };
  const proposalResult = await correction.propose(actors.STAFF, receipt.receiptId, proposal);
  expect(proposalResult.status).toBe('PROPOSED');
  expect(await refunds.countDocuments({ counterReceiptId: receipt.receiptId })).toBe(2);
  await expect(correction.decide(actors.STAFF, receipt.receiptId, { ...proposal, approve: true })).rejects.toMatchObject({ status: 403 });
  const approval = { kind: proposal.kind, id: proposal.id, expectedVersion: proposalResult.version, approve: true };
  await expect(correction.decide(actors.ADMIN, receipt.receiptId, { ...approval, expectedVersion: 999 }))
    .rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
  expect(await correction.decide(actors.ADMIN, receipt.receiptId, approval)).toMatchObject({ status: 'APPROVED' });
  expect(await correction.decide(actors.ADMIN, receipt.receiptId, approval)).toMatchObject({ status: 'APPROVED' });
  expect(await refunds.countDocuments({ counterReceiptId: receipt.receiptId })).toBe(3);
  await expect(counterGrooming.booking.read(actors.CUSTOMER.userId, receipt.appointmentId)).rejects.toMatchObject({ status: 404 });
});

test.each(['visit', 'incident case', 'legacy complaint case'])('wrong-profile approval blocks a stale proposal after a %s refund for the same visit', async source => {
  const { createCounterProfileCorrection } = await import('../../src/services/counter-booking/counter-profile-correction.service.js');
  const counter = createCounterCheckout({ connection, clock: () => NOW,
    pricing: createPricingService({ repository, clock: () => NOW }),
    checkout: createBookingCheckoutService({ connection, clock: () => NOW, facilityAddress: ADDRESS, facilityCoordinates: [105.81, 21.02] }),
    grooming: counterGrooming });
  const date = addDays(TODAY, 1);
  const quote = await counter.preview(actors.ADMIN, {
    customerId: actors.CUSTOMER.userId, date, slot: '09:00', paymentMethod: 'COUNTER_CASH', pickup: { enabled: false },
    lines: [{ serviceId: sid('basic-health-check'), location: 'FACILITY', petIds: [String(pets.Bo._id)], visitCount: 2,
      starts: [at(date, '14:00').toISOString(), at(addDays(date, 1), '14:00').toISOString()] }]
  });
  const { receiptId } = await counter.checkout(actors.ADMIN, { previewId: quote.previewId, ...counterPolicyConsent(quote) },
    'wrong-profile-refund-cap-' + source.replaceAll(' ', '-'));
  const booking = await db.collection('bookings').findOne({ counterCheckoutId: receiptId });
  await db.collection('visits').updateMany({ bookingId: booking._id }, { $set: { state: 'IN_PROGRESS' } });
  const correction = createCounterProfileCorrection({ connection, clock: () => NOW });
  const { started: [first, second] } = await correction.correct(actors.STAFF, receiptId, { reason: 'Lưu nhầm hồ sơ' });
  expect(second.limitVnd).toBeGreaterThanOrEqual(20000);
  const propose = part => correction.propose(actors.STAFF, receiptId,
    { kind: part.kind, id: part.id, amountVnd: 20000, reason: 'Đề xuất hoàn cho buổi đã bắt đầu' });
  const approve = (part, proposal) => correction.decide(actors.ADMIN, receiptId,
    { kind: part.kind, id: part.id, expectedVersion: proposal.version, approve: true });
  const firstProposal = await propose(first);
  const refunds = db.collection('refunds');
  const visitId = new mongoose.Types.ObjectId(first.id);
  const legacyCase = source === 'legacy complaint case';
  const caseId = legacyCase ? '51810c51-a903-4fab-8361-b645f1f73c15' : oid();
  if (source !== 'visit') {
    await db.collection('cases').insertOne({ _id: caseId, bookingId: legacyCase ? String(booking._id) : booking._id,
      visitId: String(visitId), kind: legacyCase ? 'COMPLAINT' : 'INCIDENT' });
  }
  await refunds.insertOne({ _id: 'other-refund-' + receiptId, bookingId: booking._id,
    ...(source === 'visit' ? { visitId } : { sourceRef: { type: 'CASE', id: String(caseId) } }),
    amountVnd: first.limitVnd - 10000, state: 'RECORDED', currency: 'VND' });
  await expect(approve(first, firstProposal)).rejects.toMatchObject({ status: 422, code: 'REFUND_CAP_EXCEEDED',
    details: { messageCode: 'MSG44', available: 10000 } });
  expect((await correction.read(actors.ADMIN, receiptId)).started[0].proposal.status).toBe('PROPOSED');
  expect(await refunds.countDocuments({ bookingId: booking._id })).toBe(1);
  const secondProposal = await propose(second);
  const approval = await approve(second, secondProposal);
  expect(approval.status).toBe('APPROVED');
  expect(await approve(second, secondProposal)).toEqual(approval);
  expect(await refunds.countDocuments({ bookingId: booking._id })).toBe(2);
});

test('counter VietQR reserves three linked orders for 15 minutes, then verified webhook pays the cart without creating duplicates', async () => {
  await sitter();
  const provider = { createPaymentLink: async input => ({ orderCode: input.orderCode, amount: input.amount,
    checkoutUrl: 'https://pay.payos.vn/web/synthetic-counter', paymentLinkId: 'synthetic', qrCode: 'synthetic-vietqr-provider-data' }), verifyWebhook: async body => body };
  const counter = createCounterCheckout({ connection, clock: () => NOW,
    pricing: createPricingService({ repository, clock: () => NOW }),
    checkout: createBookingCheckoutService({ connection, clock: () => NOW, facilityAddress: ADDRESS, facilityCoordinates: [105.81, 21.02] }),
    grooming: counterGrooming, provider, webOrigin: 'http://localhost:5173' });
  const date = addDays(TODAY, 1), petId = String(pets.Bo._id);
  const input = { customerId: actors.CUSTOMER.userId, date, slot: '09:00', paymentMethod: 'COUNTER_VIETQR',
    lines: [{ serviceId: sid('pet-bathing'), location: 'FACILITY', petIds: [petId] },
      { serviceId: sid('basic-health-check'), location: 'FACILITY', petIds: [petId], visitCount: 1, starts: [at(date, '14:00').toISOString()] },
      { serviceId: sid('pet-massage'), location: 'FACILITY', petIds: [petId], visitCount: 1, starts: [at(date, '16:00').toISOString()] }],
    pickup: { enabled: false }, answers: [{ petId, biteOrScratch: 'NO', skinCondition: 'NO' }] };
  const quote = await counter.preview(actors.ADMIN, input);
  const pending = await counter.checkout(actors.ADMIN, { previewId: quote.previewId, ...counterPolicyConsent(quote) }, 'mixed-qr-test');
  expect(pending).toMatchObject({ status: 'PENDING', paid: false, checkoutUrl: 'https://pay.payos.vn/web/synthetic-counter',
    qrCode: 'synthetic-vietqr-provider-data', expiresAt: new Date(NOW + 15 * 60000), totalVnd: quote.totalVnd });
  expect(await counter.status(actors.ADMIN, pending.receiptId)).toMatchObject({ qrCode: pending.qrCode });
  expect(await db.collection('bookings').countDocuments()).toBe(2);
  expect(await db.collection('groomingappointments').countDocuments()).toBe(1);
  expect(await db.collection('bookings').findOne({ counterCheckoutId: pending.receiptId }))
    .toMatchObject({ state: 'AWAITING_PAYMENT', paymentState: 'UNPAID', createdChannel: 'COUNTER' });
  expect(await db.collection('groomingappointments').findOne({ counterCheckoutId: pending.receiptId }))
    .toMatchObject({ status: 'BOOKED', counterPaymentState: 'AWAITING_PAYMENT', createdChannel: 'COUNTER' });
  expect(await db.collection('payments').countDocuments({ counterReceiptId: pending.receiptId })).toBe(0);
  const intent = await db.collection('paymentintents').findOne({ _id: new mongoose.Types.ObjectId(pending.intentId) });
  const webhook = createPayosPaymentWebhookService({ provider, clock: () => new Date(NOW),
    repository: createMongoPaymentWebhookRepository({ connection, getCounterCheckout: () => counter }) });
  const payload = { orderCode: Number(intent.providerReference), reference: 'synthetic-counter-bank-reference', amount: quote.totalVnd,
    currency: 'VND', code: '00', paymentLinkId: 'synthetic', transactionDateTime: new Date(NOW).toISOString() };
  expect(await webhook.handleWebhook(payload)).toEqual({ status: 'PAYMENT_VERIFIED' });
  expect(await webhook.handleWebhook(payload)).toEqual({ status: 'DUPLICATE' });
  expect(await counter.status(actors.ADMIN, pending.receiptId)).toMatchObject({ status: 'PAID', totalVnd: quote.totalVnd });
  expect(await db.collection('bookings').countDocuments()).toBe(2);
  expect(await db.collection('groomingappointments').countDocuments()).toBe(1);
  expect(await db.collection('payments').countDocuments({ counterReceiptId: pending.receiptId })).toBe(1);
  expect(await db.collection('bookings').findOne({ counterCheckoutId: pending.receiptId }))
    .toMatchObject({ state: 'DISPATCH_PENDING', paymentState: 'PAID' });
  const booking = await db.collection('bookings').findOne({ counterCheckoutId: pending.receiptId });
  const receipt = await db.collection('payments').findOne({ counterReceiptId: pending.receiptId });
  expect(receipt.receiptMoney.amountVnd).toBe(booking.paymentSnapshot.amountVnd);
  expect(receipt.counterTotalVnd).toBe(quote.totalVnd);
  const members = await db.collection('bookings').find({ counterCheckoutId: pending.receiptId }).toArray();
  expect(members).toHaveLength(2);
  expect(members.every(row => row.state === 'DISPATCH_PENDING' && row.paymentState === 'PAID')).toBe(true);
  expect(receipt.bookingAllocations).toEqual(expect.arrayContaining(members.map(row => ({
    bookingId: row._id, amountVnd: row.paymentSnapshot.amountVnd
  }))));
  const bookedVnd = members.reduce((sum, row) => sum + row.paymentSnapshot.amountVnd, 0);
  expect(await db.collection('groomingappointments').findOne({ counterCheckoutId: pending.receiptId }))
    .toMatchObject({ counterPaymentState: 'PAID', payment: { method: 'VIETQR', amountVnd: pending.totalVnd - bookedVnd } });

  const bookingId = String(receipt.bookingId);
  const billing = createBookingRefundBilling({ connection });
  const cancellation = createBookingCancellationService({ connection, clock: () => NOW });
  const preview = () => cancellation.preview(actors.CUSTOMER, bookingId, { scope: 'BOOKING' });
  const before = await preview();
  expect(before.capRemainingVnd).toBe(receipt.receiptMoney.amountVnd);
  const extra = { ...payload, reference: 'synthetic-extra-counter-transfer' };
  expect(await webhook.handleWebhook(extra)).toEqual({
    status: 'RECONCILIATION_REQUIRED', reason: 'COUNTER_VIETQR_ALREADY_PAID'
  });
  const refunds = db.collection('refunds');
  const lateRefund = await refunds.findOne({ sourceType: 'PAYOS_LATE_PAYMENT', counterReceiptId: pending.receiptId });
  expect(lateRefund).toMatchObject({ state: 'RECORDED', amountVnd: quote.totalVnd, bookingId: receipt.bookingId });
  expect(lateRefund.paymentId).not.toEqual(receipt._id);
  expect(await billing.read({ bookingId })).toMatchObject({ approvedTotalVnd: 0, billTotalVnd: receipt.receiptMoney.amountVnd });
  expect(await preview()).toEqual(before);

  const { createCounterProfileCorrection } = await import('../../src/services/counter-booking/counter-profile-correction.service.js');
  const correction = createCounterProfileCorrection({ connection, clock: () => NOW });
  expect(await correction.correct(actors.STAFF, pending.receiptId, { reason: 'Lưu nhầm hồ sơ tại quầy' }))
    .toMatchObject({ refundVnd: quote.totalVnd });
  expect(await refunds.findOne({ _id: lateRefund._id })).toEqual(lateRefund);
});

test.each([0, 1000])('counter late VietQR after confirmed expiry queues one full refund and keeps both reservations expired (extraVnd: %s)', async extraVnd => {
  await sitter();
  let tick = NOW;
  const provider = { createPaymentLink: async body => ({ orderCode: body.orderCode, amount: body.amount,
    checkoutUrl: 'https://pay.payos.vn/web/synthetic-expiry', paymentLinkId: 'synthetic' }),
  verifyWebhook: async body => body,
  getPaymentLink: async orderCode => ({ orderCode, amount: intent.amountVnd, amountPaid: 0, providerStatus: 'EXPIRED' }) };
  const counter = createCounterCheckout({ connection, clock: () => tick,
    pricing: createPricingService({ repository, clock: () => tick }),
    checkout: createBookingCheckoutService({ connection, clock: () => tick, facilityAddress: ADDRESS, facilityCoordinates: [105.81, 21.02] }),
    grooming: counterGrooming, provider, webOrigin: 'http://localhost:5173' });
  const date = addDays(TODAY, 1), petId = String(pets.Bo._id);
  const preview = await counter.preview(actors.ADMIN, { customerId: actors.CUSTOMER.userId,
    date, slot: '09:00', paymentMethod: 'COUNTER_VIETQR',
    lines: [{ serviceId: sid('pet-bathing'), location: 'FACILITY', petIds: [petId] },
      { serviceId: sid('basic-health-check'), location: 'FACILITY', petIds: [petId], visitCount: 1,
        starts: [at(date, '14:00').toISOString()] }], pickup: { enabled: false },
    answers: [{ petId, biteOrScratch: 'NO', skinCondition: 'NO' }] });
  const pending = await counter.checkout(actors.ADMIN, { previewId: preview.previewId, ...counterPolicyConsent(preview) }, `mixed-expiry-test-${extraVnd}`);
  const intent = await db.collection('paymentintents').findOne({ _id: new mongoose.Types.ObjectId(pending.intentId) });
  tick += 16 * 60000;
  expect(await counter.expireBatch()).toMatchObject({ expired: 1 });
  const webhook = createPayosPaymentWebhookService({ provider, clock: () => new Date(tick),
    repository: createMongoPaymentWebhookRepository({ connection, getCounterCheckout: () => counter }) });
  const capture = { orderCode: Number(intent.providerReference), reference: `synthetic-mixed-expired-${extraVnd}`,
    amount: intent.amountVnd + extraVnd, currency: 'VND', code: '00', paymentLinkId: 'synthetic' };
  expect(await webhook.handleWebhook(capture)).toEqual({ status: 'RECONCILIATION_REQUIRED', reason: 'INTENT_EXPIRED' });
  expect(await webhook.handleWebhook({ ...capture, transactionDateTime: new Date(tick).toISOString() })).toEqual({ status: 'DUPLICATE' });
  expect(await db.collection('bookings').findOne({ counterCheckoutId: pending.receiptId }))
    .toMatchObject({ state: 'PAYMENT_EXPIRED' });
  const expiredSpa = await db.collection('groomingappointments').findOne({ counterCheckoutId: pending.receiptId });
  expect(expiredSpa).toMatchObject({ status: 'CANCELLED', counterPaymentState: 'CANCELLED',
    cancellation: { byRole: 'SYSTEM', reason: 'Payment expired' } });
  expect(expiredSpa.cancellation).not.toHaveProperty('byUserId');
  expect(expiredSpa.noShow).toBeUndefined();
  expect(await db.collection('visits').countDocuments({ bookingId: new mongoose.Types.ObjectId(pending.bookingId),
    state: { $ne: 'CANCELLED' } })).toBe(0);
  expect(await counter.status(actors.ADMIN, pending.receiptId)).toMatchObject({ status: 'EXPIRED' });
  expect(await db.collection('payments').countDocuments({ counterReceiptId: pending.receiptId, state: 'RECONCILIATION_REQUIRED' })).toBe(1);
  const refunds = await db.collection('refunds').find({ counterReceiptId: pending.receiptId, sourceType: 'PAYOS_LATE_PAYMENT' }).toArray();
  expect(refunds).toHaveLength(1);
  expect(refunds[0]).toMatchObject({ amountVnd: capture.amount, state: 'RECORDED',
    providerTransactionReference: capture.reference, groomingAppointmentId: expiredSpa._id });
  expect(intent.amountVnd).toBe(preview.totalVnd);
});

async function createPendingCounterVietqrBasket({ key, multiBooking = false, includeSpa = true }) {
  await sitter();
  let tick = NOW;
  let remoteLookup = null;
  let lookupError = null;
  const linkId = 'synthetic-counter-link-' + key;
  const provider = {
    createPaymentLink: async body => ({
      orderCode: body.orderCode, amount: body.amount,
      checkoutUrl: 'https://pay.payos.vn/web/' + linkId, paymentLinkId: linkId
    }),
    verifyWebhook: async body => body,
    getPaymentLink: async () => {
      if (lookupError) throw lookupError;
      return remoteLookup;
    }
  };
  const buildCounter = () => createCounterCheckout({
    connection, clock: () => tick,
    pricing: createPricingService({ repository, clock: () => tick }),
    checkout: createBookingCheckoutService({ connection, clock: () => tick, facilityAddress: ADDRESS, facilityCoordinates: [105.81, 21.02] }),
    grooming: counterGrooming, provider, webOrigin: 'http://localhost:5173'
  });
  const counter = buildCounter();
  const date = addDays(TODAY, 1);
  const boId = String(pets.Bo._id), miloId = String(pets.Milo._id);
  const lines = [
    ...(includeSpa ? [{ serviceId: sid('pet-bathing'), location: 'FACILITY', petIds: [boId] }] : []),
    {
      serviceId: sid('basic-health-check'), location: 'FACILITY',
      petIds: multiBooking ? [boId, miloId] : [boId],
      visitCount: 1, starts: [at(date, '14:00').toISOString()]
    }
  ];
  const preview = await counter.preview(actors.ADMIN, {
    customerId: actors.CUSTOMER.userId,
    date, slot: '09:00',
    paymentMethod: 'COUNTER_VIETQR',
    lines,
    pickup: { enabled: false },
    answers: includeSpa ? [{ petId: boId, biteOrScratch: 'NO', skinCondition: 'NO' }] : []
  });
  const pending = await counter.checkout(actors.ADMIN, { previewId: preview.previewId, ...counterPolicyConsent(preview) }, key);
  const intent = await db.collection('paymentintents').findOne({ _id: new mongoose.Types.ObjectId(pending.intentId) });
  tick += 16 * 60000;
  const baseLookup = {
    orderCode: Number(intent.providerReference), amount: intent.amountVnd,
    amountPaid: intent.amountVnd, amountRemaining: 0, providerStatus: 'PAID', paymentLinkId: linkId
  };
  return {
    counter, buildCounter, provider, pending, intent, linkId, baseLookup,
    getTick: () => tick,
    setRemote: value => { lookupError = null; remoteLookup = value; },
    setLookupError: err => { lookupError = err; },
    cleanup: () => db.collection('paymentintents').deleteOne({ _id: intent._id })
  };
}

test('IT-N33 atomicity (a): single-booking counter basket leaves every record unchanged when a visit guard fails', async () => {
  const ctx = await createPendingCounterVietqrBasket({ key: 'counter-atomic-a', multiBooking: false, includeSpa: false });
  try {
    expect(ctx.pending.bookingIds).toHaveLength(1);
    const bookingId = new mongoose.Types.ObjectId(ctx.pending.bookingIds[0]);
    await db.collection('visits').updateOne({ bookingId }, { $set: { state: 'CANCELLED' } });
    ctx.setRemote({ ...ctx.baseLookup, paidTransaction: { reference: 'bank-ctr-atomic-a', amountVnd: ctx.intent.amountVnd } });

    expect(await ctx.buildCounter().expireBatch()).toMatchObject({ expired: 0, settled: 0, deferred: 1 });
    expect(await db.collection('bookings').findOne({ _id: bookingId })).toMatchObject({ state: 'AWAITING_PAYMENT', paymentState: 'UNPAID' });
    expect(await db.collection('paymentintents').findOne({ _id: ctx.intent._id })).toMatchObject({ state: 'PENDING' });
    expect(await db.collection('payments').countDocuments({ counterReceiptId: ctx.pending.receiptId })).toBe(0);
    expect(await db.collection('financesourcecommands').findOne({ _id: ctx.pending.receiptId })).toMatchObject({ result: { status: 'PENDING' } });
  } finally {
    await ctx.cleanup();
  }
});

test.each(['second-booking-visit', 'grooming-appointment'])('IT-N33 atomicity (b): multi-booking + spa basket leaves first booking unchanged when %s fails guard', async brokenPart => {
  const ctx = await createPendingCounterVietqrBasket({ key: 'counter-atomic-b-' + brokenPart, multiBooking: true, includeSpa: true });
  try {
    expect(ctx.pending.bookingIds).toHaveLength(2);
    const [firstId, secondId] = ctx.pending.bookingIds.map(value => new mongoose.Types.ObjectId(value));
    if (brokenPart === 'second-booking-visit') {
      await db.collection('visits').updateOne({ bookingId: secondId }, { $set: { state: 'CANCELLED' } });
    } else {
      await db.collection('groomingappointments').updateOne(
        { _id: new mongoose.Types.ObjectId(ctx.pending.appointmentId) },
        { $set: { status: 'CANCELLED', counterPaymentState: 'CANCELLED' } }
      );
    }
    ctx.setRemote({ ...ctx.baseLookup, paidTransaction: { reference: 'bank-ctr-atomic-b-' + brokenPart, amountVnd: ctx.intent.amountVnd } });

    expect(await ctx.buildCounter().expireBatch()).toMatchObject({ expired: 0, settled: 0, deferred: 1 });
    expect(await db.collection('bookings').findOne({ _id: firstId })).toMatchObject({ state: 'AWAITING_PAYMENT', paymentState: 'UNPAID' });
    expect(await db.collection('bookings').findOne({ _id: secondId })).toMatchObject({ state: 'AWAITING_PAYMENT', paymentState: 'UNPAID' });
    if (brokenPart === 'second-booking-visit') {
      expect(await db.collection('groomingappointments').findOne({ _id: new mongoose.Types.ObjectId(ctx.pending.appointmentId) }))
        .toMatchObject({ status: 'BOOKED', counterPaymentState: 'AWAITING_PAYMENT' });
    }
    expect(await db.collection('paymentintents').findOne({ _id: ctx.intent._id })).toMatchObject({ state: 'PENDING' });
    expect(await db.collection('payments').countDocuments({ counterReceiptId: ctx.pending.receiptId })).toBe(0);
    expect(await db.collection('financesourcecommands').findOne({ _id: ctx.pending.receiptId })).toMatchObject({ result: { status: 'PENDING' } });
  } finally {
    await ctx.cleanup();
  }
});

test('IT-N33 atomicity (c): concurrent and repeated counter settle calls record payment once and late webhook returns DUPLICATE (GBR-18)', async () => {
  const ctx = await createPendingCounterVietqrBasket({ key: 'counter-atomic-c', multiBooking: true, includeSpa: true });
  const bankReference = 'bank-ctr-atomic-c';
  ctx.setRemote({ ...ctx.baseLookup, paidTransaction: { reference: bankReference, amountVnd: ctx.intent.amountVnd } });

  const concurrent = await Promise.all([ctx.buildCounter().expireBatch(), ctx.buildCounter().expireBatch()]);
  expect(concurrent.reduce((sum, row) => sum + row.settled, 0)).toBe(1);
  expect(concurrent.reduce((sum, row) => sum + row.expired, 0)).toBe(0);
  expect(await ctx.buildCounter().expireBatch()).toMatchObject({ expired: 0, settled: 0, deferred: 0 });
  expect(await db.collection('payments').countDocuments({ counterReceiptId: ctx.pending.receiptId })).toBe(1);
  expect(await db.collection('refunds').countDocuments({ counterReceiptId: ctx.pending.receiptId })).toBe(0);

  const webhook = createPayosPaymentWebhookService({
    provider: ctx.provider, clock: () => new Date(ctx.getTick()),
    repository: createMongoPaymentWebhookRepository({ connection, getCounterCheckout: () => ctx.counter })
  });
  expect(await webhook.handleWebhook({
    orderCode: Number(ctx.intent.providerReference), reference: bankReference,
    amount: ctx.intent.amountVnd, currency: 'VND', code: '00', paymentLinkId: ctx.linkId
  })).toEqual({ status: 'DUPLICATE' });
  expect(await db.collection('payments').countDocuments({ counterReceiptId: ctx.pending.receiptId })).toBe(1);
  expect(await db.collection('refunds').countDocuments({ counterReceiptId: ctx.pending.receiptId })).toBe(0);
});

test('IT-N33 atomicity (d) & R3 clauses 1/3: multi-booking + spa basket defers on payOS outage or mismatched PAID, then settles all records atomically (GBR-51)', async () => {
  const ctx = await createPendingCounterVietqrBasket({ key: 'counter-atomic-d', multiBooking: true, includeSpa: true });
  expect(ctx.pending.bookingIds).toHaveLength(2);
  const bookingIds = ctx.pending.bookingIds.map(value => new mongoose.Types.ObjectId(value));

  // R3 clause 3: temporary payOS API-02 outage defers without expiring or settling.
  ctx.setLookupError(Object.assign(new Error('payOS timeout'), { status: 503, code: 'PAYOS_TIMEOUT' }));
  expect(await ctx.buildCounter().expireBatch()).toMatchObject({ expired: 0, settled: 0, deferred: 1 });
  expect(await db.collection('paymentintents').findOne({ _id: ctx.intent._id })).toMatchObject({ state: 'PENDING' });

  // Incomplete or mismatched PAID evidence must also defer.
  for (const invalid of [
    ctx.baseLookup,
    { ...ctx.baseLookup, paymentLinkId: 'wrong-link', paidTransaction: { reference: 'bank-ctr-d-bad', amountVnd: ctx.intent.amountVnd } },
    { ...ctx.baseLookup, paidTransaction: { reference: 'bank-ctr-d-bad', amountVnd: ctx.intent.amountVnd - 1 } }
  ]) {
    ctx.setRemote(invalid);
    expect(await ctx.buildCounter().expireBatch()).toMatchObject({ expired: 0, settled: 0, deferred: 1 });
  }

  // Verified PAID lookup settles intent, 1 receipt, all bookings, and grooming appointment together.
  const bankReference = 'bank-ctr-atomic-d-ok';
  ctx.setRemote({ ...ctx.baseLookup, paidTransaction: { reference: bankReference, amountVnd: ctx.intent.amountVnd } });
  expect(await ctx.buildCounter().expireBatch()).toMatchObject({ expired: 0, settled: 1, deferred: 0 });

  expect(await db.collection('paymentintents').findOne({ _id: ctx.intent._id })).toMatchObject({ state: 'PAID' });
  expect(await ctx.counter.status(actors.ADMIN, ctx.pending.receiptId)).toMatchObject({ status: 'PAID', paid: true });

  const settledBookings = await db.collection('bookings').find({ _id: { $in: bookingIds } }).toArray();
  expect(settledBookings).toHaveLength(2);
  for (const row of settledBookings) {
    expect(row).toMatchObject({ state: 'DISPATCH_PENDING', paymentState: 'PAID' });
    expect(await db.collection('visits').countDocuments({ bookingId: row._id, state: 'SCHEDULED' })).toBe(1);
  }

  const settledSpa = await db.collection('groomingappointments').findOne({ _id: new mongoose.Types.ObjectId(ctx.pending.appointmentId) });
  expect(settledSpa).toMatchObject({
    status: 'BOOKED', counterPaymentState: 'PAID',
    prepaid: { receiptId: ctx.pending.receiptId, method: 'COUNTER_VIETQR' }
  });

  const receipts = await db.collection('payments').find({ counterReceiptId: ctx.pending.receiptId }).toArray();
  expect(receipts).toHaveLength(1);
  expect(receipts[0]).toMatchObject({
    state: 'VERIFIED',
    providerTransactionReference: bankReference,
    counterTotalVnd: ctx.intent.amountVnd,
    groomingAppointmentId: settledSpa._id
  });
  expect(receipts[0].bookingAllocations).toHaveLength(2);
  expect(await db.collection('notifications').findOne({
    recipientId: actors.CUSTOMER.userId,
    message: 'Lịch hẹn spa đã được đặt tại quầy và thanh toán.'
  })).toBeTruthy();
});

test('IT-N33 order (JOB-03 first, webhook second): multi-booking + spa basket settles once with 0 refunds and DUPLICATE webhook', async () => {
  const ctx = await createPendingCounterVietqrBasket({ key: 'counter-order-job03-first', multiBooking: true, includeSpa: true });
  const bankReference = 'bank-ctr-order-job03-first';
  ctx.setRemote({ ...ctx.baseLookup, paidTransaction: { reference: bankReference, amountVnd: ctx.intent.amountVnd } });

  expect(await ctx.buildCounter().expireBatch()).toMatchObject({ expired: 0, settled: 1, deferred: 0 });
  const webhook = createPayosPaymentWebhookService({
    provider: ctx.provider, clock: () => new Date(ctx.getTick()),
    repository: createMongoPaymentWebhookRepository({ connection, getCounterCheckout: () => ctx.counter })
  });
  expect(await webhook.handleWebhook({
    orderCode: Number(ctx.intent.providerReference), reference: bankReference,
    amount: ctx.intent.amountVnd, currency: 'VND', code: '00', paymentLinkId: ctx.linkId
  })).toEqual({ status: 'DUPLICATE' });

  expect(await db.collection('paymentintents').findOne({ _id: ctx.intent._id })).toMatchObject({ state: 'PAID' });
  expect(await db.collection('payments').countDocuments({ counterReceiptId: ctx.pending.receiptId })).toBe(1);
  expect(await db.collection('refunds').countDocuments({ counterReceiptId: ctx.pending.receiptId })).toBe(0);
  const bookings = await db.collection('bookings').find({ counterCheckoutId: ctx.pending.receiptId }).toArray();
  expect(bookings).toHaveLength(2);
  for (const row of bookings) expect(row).toMatchObject({ state: 'DISPATCH_PENDING', paymentState: 'PAID' });
  expect(await db.collection('groomingappointments').findOne({ counterCheckoutId: ctx.pending.receiptId }))
    .toMatchObject({ status: 'BOOKED', counterPaymentState: 'PAID' });
});

test('IT-N33 order (webhook first after 15m while PENDING, JOB-03 second): multi-booking + spa basket settles once atomically with 0 refunds', async () => {
  const ctx = await createPendingCounterVietqrBasket({ key: 'counter-order-ipn-first', multiBooking: true, includeSpa: true });
  const bankReference = 'bank-ctr-order-ipn-first';
  ctx.setRemote({ ...ctx.baseLookup, paidTransaction: { reference: bankReference, amountVnd: ctx.intent.amountVnd } });

  const webhook = createPayosPaymentWebhookService({
    provider: ctx.provider, clock: () => new Date(ctx.getTick()),
    repository: createMongoPaymentWebhookRepository({ connection, getCounterCheckout: () => ctx.counter })
  });
  const payload = {
    orderCode: Number(ctx.intent.providerReference), reference: bankReference,
    amount: ctx.intent.amountVnd, currency: 'VND', code: '00', paymentLinkId: ctx.linkId
  };
  expect(await webhook.handleWebhook(payload)).toEqual({ status: 'PAYMENT_VERIFIED' });
  expect(await ctx.buildCounter().expireBatch()).toMatchObject({ expired: 0, settled: 0, deferred: 0 });

  expect(await db.collection('paymentintents').findOne({ _id: ctx.intent._id })).toMatchObject({ state: 'PAID' });
  expect(await ctx.counter.status(actors.ADMIN, ctx.pending.receiptId)).toMatchObject({ status: 'PAID', paid: true });
  const bookings = await db.collection('bookings').find({ counterCheckoutId: ctx.pending.receiptId }).toArray();
  expect(bookings).toHaveLength(2);
  for (const row of bookings) {
    expect(row).toMatchObject({ state: 'DISPATCH_PENDING', paymentState: 'PAID' });
    expect(await db.collection('visits').countDocuments({ bookingId: row._id, state: 'SCHEDULED' })).toBe(1);
  }
  const spa = await db.collection('groomingappointments').findOne({ counterCheckoutId: ctx.pending.receiptId });
  expect(spa).toMatchObject({
    status: 'BOOKED', counterPaymentState: 'PAID',
    prepaid: { receiptId: ctx.pending.receiptId, method: 'COUNTER_VIETQR' }
  });
  const receipts = await db.collection('payments').find({ counterReceiptId: ctx.pending.receiptId }).toArray();
  expect(receipts).toHaveLength(1);
  expect(receipts[0]).toMatchObject({
    state: 'VERIFIED', providerTransactionReference: bankReference,
    counterTotalVnd: ctx.intent.amountVnd, groomingAppointmentId: spa._id
  });
  expect(receipts[0].bookingAllocations).toHaveLength(2);
  expect(await db.collection('refunds').countDocuments({ counterReceiptId: ctx.pending.receiptId })).toBe(0);
  expect(await db.collection('notifications').findOne({
    recipientId: actors.CUSTOMER.userId,
    message: 'Lịch hẹn spa đã được đặt tại quầy và thanh toán.'
  })).toBeTruthy();
});

test('IT-N33 concurrency (webhook and JOB-03 simultaneously): multi-booking + spa basket produces exactly 1 receipt and 0 refunds', async () => {
  const ctx = await createPendingCounterVietqrBasket({ key: 'counter-order-concurrent', multiBooking: true, includeSpa: true });
  const bankReference = 'bank-ctr-order-concurrent';
  ctx.setRemote({ ...ctx.baseLookup, paidTransaction: { reference: bankReference, amountVnd: ctx.intent.amountVnd } });

  const webhook = createPayosPaymentWebhookService({
    provider: ctx.provider, clock: () => new Date(ctx.getTick()),
    repository: createMongoPaymentWebhookRepository({ connection, getCounterCheckout: () => ctx.buildCounter() })
  });
  const payload = {
    orderCode: Number(ctx.intent.providerReference), reference: bankReference,
    amount: ctx.intent.amountVnd, currency: 'VND', code: '00', paymentLinkId: ctx.linkId
  };
  const [ipnResult, jobResult] = await Promise.all([
    webhook.handleWebhook(payload),
    ctx.buildCounter().expireBatch()
  ]);
  expect(['PAYMENT_VERIFIED', 'DUPLICATE']).toContain(ipnResult.status);
  expect(jobResult.expired).toBe(0);
  expect((ipnResult.status === 'PAYMENT_VERIFIED' ? 1 : 0) + jobResult.settled).toBe(1);

  expect(await db.collection('paymentintents').findOne({ _id: ctx.intent._id })).toMatchObject({ state: 'PAID' });
  expect(await db.collection('payments').countDocuments({ counterReceiptId: ctx.pending.receiptId })).toBe(1);
  expect(await db.collection('payments').findOne({ counterReceiptId: ctx.pending.receiptId })).toMatchObject({
    state: 'VERIFIED', providerTransactionReference: bankReference
  });
  expect(await db.collection('refunds').countDocuments({ counterReceiptId: ctx.pending.receiptId })).toBe(0);
  const bookings = await db.collection('bookings').find({ counterCheckoutId: ctx.pending.receiptId }).toArray();
  expect(bookings).toHaveLength(2);
  for (const row of bookings) expect(row).toMatchObject({ state: 'DISPATCH_PENDING', paymentState: 'PAID' });
  expect(await db.collection('groomingappointments').findOne({ counterCheckoutId: ctx.pending.receiptId }))
    .toMatchObject({ status: 'BOOKED', counterPaymentState: 'PAID' });
});

test('IT-N33 replay (late webhook delivered twice): records 1 receipt and returns DUPLICATE on replay', async () => {
  const ctx = await createPendingCounterVietqrBasket({ key: 'counter-late-ipn-replay', multiBooking: true, includeSpa: true });
  const bankReference = 'bank-ctr-late-ipn-replay';
  const webhook = createPayosPaymentWebhookService({
    provider: ctx.provider, clock: () => new Date(ctx.getTick()),
    repository: createMongoPaymentWebhookRepository({ connection, getCounterCheckout: () => ctx.counter })
  });
  const payload = {
    orderCode: Number(ctx.intent.providerReference), reference: bankReference,
    amount: ctx.intent.amountVnd, currency: 'VND', code: '00', paymentLinkId: ctx.linkId
  };
  expect(await webhook.handleWebhook(payload)).toEqual({ status: 'PAYMENT_VERIFIED' });
  expect(await webhook.handleWebhook({ ...payload, transactionDateTime: new Date(ctx.getTick()).toISOString() }))
    .toEqual({ status: 'DUPLICATE' });
  expect(await db.collection('payments').countDocuments({ counterReceiptId: ctx.pending.receiptId })).toBe(1);
  expect(await db.collection('refunds').countDocuments({ counterReceiptId: ctx.pending.receiptId })).toBe(0);
});

test('IT-N33 promotion: promotes an existing counter reconciliation receipt in place without creating a second payment row', async () => {
  const ctx = await createPendingCounterVietqrBasket({ key: 'counter-promote-prior', multiBooking: true, includeSpa: true });
  const bankReference = 'bank-ctr-promote-prior';
  const secondBookingId = new mongoose.Types.ObjectId(ctx.pending.bookingIds[1]);
  // Simulate a transient guard block when the late webhook arrives: keep PENDING with one reconciliation receipt and zero refunds.
  await db.collection('visits').updateOne({ bookingId: secondBookingId }, { $set: { state: 'CANCELLED' } });
  const webhook = createPayosPaymentWebhookService({
    provider: ctx.provider, clock: () => new Date(ctx.getTick()),
    repository: createMongoPaymentWebhookRepository({ connection, getCounterCheckout: () => ctx.counter })
  });
  expect(await webhook.handleWebhook({
    orderCode: Number(ctx.intent.providerReference), reference: bankReference,
    amount: ctx.intent.amountVnd, currency: 'VND', code: '00', paymentLinkId: ctx.linkId
  })).toEqual({ status: 'RECONCILIATION_REQUIRED', reason: 'INTENT_EXPIRED' });

  const priorReceipt = await db.collection('payments').findOne({ counterReceiptId: ctx.pending.receiptId });
  expect(priorReceipt).toMatchObject({ state: 'RECONCILIATION_REQUIRED', reconcileReason: 'INTENT_EXPIRED' });
  expect(priorReceipt).not.toHaveProperty('lateRefundId');
  expect(await db.collection('refunds').countDocuments({ counterReceiptId: ctx.pending.receiptId })).toBe(0);
  expect(await db.collection('paymentintents').findOne({ _id: ctx.intent._id })).toMatchObject({ state: 'PENDING' });
  expect(await db.collection('bookings').findOne({ _id: new mongoose.Types.ObjectId(ctx.pending.bookingIds[0]) }))
    .toMatchObject({ state: 'AWAITING_PAYMENT', paymentState: 'UNPAID' });

  // Once guards pass, verified API-02 PAID promotes the exact same payment document to VERIFIED.
  await db.collection('visits').updateOne({ bookingId: secondBookingId }, { $set: { state: 'SCHEDULED' } });
  ctx.setRemote({ ...ctx.baseLookup, paidTransaction: { reference: bankReference, amountVnd: ctx.intent.amountVnd } });
  expect(await ctx.buildCounter().expireBatch()).toMatchObject({ expired: 0, settled: 1, deferred: 0 });
  const receipts = await db.collection('payments').find({ counterReceiptId: ctx.pending.receiptId }).toArray();
  expect(receipts).toHaveLength(1);
  expect(receipts[0]._id).toEqual(priorReceipt._id);
  expect(receipts[0]).toMatchObject({ state: 'VERIFIED', counterTotalVnd: ctx.intent.amountVnd });
  expect(receipts[0]).not.toHaveProperty('reconcileReason');
  expect(await db.collection('refunds').countDocuments({ counterReceiptId: ctx.pending.receiptId })).toBe(0);
  expect(await db.collection('paymentintents').findOne({ _id: ctx.intent._id })).toMatchObject({ state: 'PAID' });
});

test('counter VietQR cancellation confirms payOS is unpaid before freeing a spa-only held slot', async () => {
  await sitter();
  let requestAmount = null;
  const provider = { createPaymentLink: async payload => {
    requestAmount = payload.amount;
    return { orderCode: payload.orderCode, amount: payload.amount,
      checkoutUrl: 'https://pay.payos.vn/web/synthetic-cancel', paymentLinkId: 'synthetic' };
  }, getPaymentLink: async orderCode => ({ orderCode, amount: requestAmount, amountPaid: 0, providerStatus: 'PENDING' }),
  cancelPaymentLink: async orderCode => ({ orderCode, amount: requestAmount, amountPaid: 0, providerStatus: 'CANCELLED' }) };
  const counter = createCounterCheckout({ connection, clock: () => NOW,
    pricing: createPricingService({ repository, clock: () => NOW }),
    checkout: createBookingCheckoutService({ connection, clock: () => NOW, facilityAddress: ADDRESS, facilityCoordinates: [105.81, 21.02] }),
    grooming: counterGrooming, provider, webOrigin: 'http://localhost:5173' });
  const date = addDays(TODAY, 1), petId = String(pets.Bo._id);
  const quote = await counter.preview(actors.ADMIN, { customerId: actors.CUSTOMER.userId,
    date, slot: '09:00', paymentMethod: 'COUNTER_VIETQR',
    lines: [{ serviceId: sid('pet-bathing'), location: 'FACILITY', petIds: [petId] }],
    pickup: { enabled: false }, answers: [{ petId, biteOrScratch: 'NO', skinCondition: 'NO' }] });
  const pending = await counter.checkout(actors.ADMIN, { previewId: quote.previewId, ...counterPolicyConsent(quote) }, 'cancel-spa-only');
  expect(await db.collection('groomingappointments').findOne({ counterCheckoutId: pending.receiptId }))
    .toMatchObject({ status: 'BOOKED', counterPaymentState: 'AWAITING_PAYMENT' });
  expect(await counter.cancel(actors.ADMIN, pending.receiptId)).toMatchObject({ status: 'CANCELLED' });
  expect(await db.collection('groomingappointments').findOne({ counterCheckoutId: pending.receiptId }))
    .toMatchObject({ status: 'CANCELLED', counterPaymentState: 'CANCELLED' });
  expect((await db.collection('groomingappointments').findOne({ counterCheckoutId: pending.receiptId })).cancellation).toBeUndefined();
  expect(await db.collection('bookings').countDocuments({ counterCheckoutId: pending.receiptId })).toBe(0);
  expect(await db.collection('payments').countDocuments({ counterReceiptId: pending.receiptId })).toBe(0);
});

test('counter mixed checkout rolls back both orders if grooming slot becomes unavailable after preview', async () => {
  await sitter();
  const counter = createCounterCheckout({ connection, clock: () => NOW,
    pricing: createPricingService({ repository, clock: () => NOW }),
    checkout: createBookingCheckoutService({ connection, clock: () => NOW, facilityAddress: ADDRESS, facilityCoordinates: [105.81, 21.02] }),
    grooming: counterGrooming });
  const date = addDays(TODAY, 1), petId = String(pets.Bo._id);
  const quote = await counter.preview(actors.ADMIN, { customerId: actors.CUSTOMER.userId,
    date, slot: '09:00', paymentMethod: 'COUNTER_CASH',
    lines: [{ serviceId: sid('pet-bathing'), location: 'FACILITY', petIds: [petId] },
      { serviceId: sid('basic-health-check'), location: 'FACILITY', petIds: [petId],
        visitCount: 1, starts: [at(date, '14:00').toISOString()] },
      { serviceId: sid('pet-massage'), location: 'FACILITY', petIds: [petId], visitCount: 1, starts: [at(date, '16:00').toISOString()] }],
    pickup: { enabled: false }, answers: [{ petId, biteOrScratch: 'NO', skinCondition: 'NO' }] });
  const start = at(date, '09:00');
  await db.collection('groomingappointments').insertOne({ code: 'SYNTHETIC-SLOT-TAKEN',
    status: 'BOOKED', slot: { startAt: start, endAt: new Date(+start + HOUR) },
    pets: [{ petId: pets.Bo._id, slotKeys: [`${date}T09:00+07:00`], status: 'BOOKED' }] });
  const receiptsBefore = await db.collection('payments').countDocuments({ counterReceiptId: { $exists: true } });
  await expect(counter.checkout(actors.ADMIN, { previewId: quote.previewId, ...counterPolicyConsent(quote) }, 'rollback-on-spa-conflict'))
    .rejects.toMatchObject({ code: 'GROOMING_PET_ALREADY_BOOKED' });
  expect(await db.collection('bookings').countDocuments()).toBe(0);
  expect(await db.collection('visits').countDocuments()).toBe(0);
  expect(await db.collection('payments').countDocuments({ counterReceiptId: { $exists: true } })).toBe(receiptsBefore);
  expect(await db.collection('groomingappointments').countDocuments()).toBe(1);
});

test('counter checkout creates one booking per pet for separate lines and one multi-pet line', async () => {
  await sitter();
  const counter = createCounterCheckout({ connection, clock: () => NOW,
    pricing: createPricingService({ repository, clock: () => NOW }),
    checkout: createBookingCheckoutService({ connection, clock: () => NOW, facilityAddress: ADDRESS, facilityCoordinates: [105.81, 21.02] }),
    grooming: counterGrooming });
  const date = addDays(TODAY, 1), boId = String(pets.Bo._id), miloId = String(pets.Milo._id);

  // Case 1: two non-spa lines for two different pets in one counter checkout
  const twoLineInput = {
    customerId: actors.CUSTOMER.userId, date, slot: '09:00', paymentMethod: 'COUNTER_CASH',
    lines: [
      { serviceId: sid('basic-health-check'), location: 'FACILITY', petIds: [boId], visitCount: 1, starts: [at(date, '14:00').toISOString()] },
      { serviceId: sid('basic-health-check'), location: 'FACILITY', petIds: [miloId], visitCount: 1, starts: [at(date, '15:00').toISOString()] }
    ],
    pickup: { enabled: false }, answers: []
  };
  const twoLineQuote = await counter.preview(actors.ADMIN, twoLineInput);
  expect(twoLineQuote.totalVnd).toBeGreaterThan(0);
  const twoLineResult = await counter.checkout(actors.ADMIN, { previewId: twoLineQuote.previewId, ...counterPolicyConsent(twoLineQuote) }, 'counter-two-line-diff-pets');
  expect(twoLineResult).toMatchObject({ paid: true, status: 'PAID', totalVnd: twoLineQuote.totalVnd });

  // Case 2: one non-spa line selecting multiple pets when pricing policy allows maxPets >= 2
  const healthId = new mongoose.Types.ObjectId(sid('basic-health-check'));
  const policyDoc = await repository.models.PricingPolicy.findOne({ serviceId: healthId, status: 'APPROVED' }).sort({ version: -1 }).lean();
  await repository.models.PricingPolicy.updateOne({ _id: policyDoc._id }, { $set: { maxPets: 4 } });
  try {
    const singleLineMultiPetInput = {
      customerId: actors.CUSTOMER.userId, date, slot: '09:00', paymentMethod: 'COUNTER_CASH',
      lines: [
        { serviceId: sid('basic-health-check'), location: 'FACILITY', petIds: [boId, miloId], visitCount: 1, starts: [at(date, '16:00').toISOString()] }
      ],
      pickup: { enabled: false }, answers: []
    };
    const multiPetQuote = await counter.preview(actors.ADMIN, singleLineMultiPetInput);
    expect(multiPetQuote.totalVnd).toBeGreaterThan(0);
    const multiPetResult = await counter.checkout(actors.ADMIN, { previewId: multiPetQuote.previewId, ...counterPolicyConsent(multiPetQuote) }, 'counter-one-line-multi-pet');
    expect(multiPetResult).toMatchObject({ paid: true, status: 'PAID', totalVnd: multiPetQuote.totalVnd });
    expect(multiPetResult.bookingIds).toHaveLength(2);
    expect(await db.collection('payments').countDocuments({ counterReceiptId: multiPetResult.receiptId })).toBe(1);
  } finally {
    await repository.models.PricingPolicy.updateOne({ _id: policyDoc._id }, { $set: { maxPets: policyDoc.maxPets } });
  }
});

describe('options and access', () => {
  test('IT-FE22-UC58-01 gets the selected pet from Pet Profile and accepts a valid shop grooming service', async () => {
    const options = (await call('get', '/options').expect(200)).body.data;
    const bathing = options.services.find(row => row.code === 'pet-bathing');
    expect(bathing).toMatchObject({ bookable: true, durationMinutes: 60 });

    const quote = (await call('post', '/quotes').send({ pets: [pet('Milo', ['pet-bathing'])] }).expect(200)).body.data;
    expect(quote.pets).toEqual([expect.objectContaining({ petId: String(pets.Milo._id), name: 'Milo', priceVnd: 110000 })]);
  });

  test('lists the five shop services, the fixed questions, the shop and the seven-day window', async () => {
    const data = (await call('get', '/options').expect(200)).body.data;
    expect(data.services.map(row => row.code).sort()).toEqual([...SHOP_CODES].sort());
    expect(data.services.every(row => row.bookable && row.durationMinutes > 0 && row.fromPriceVnd > 0)).toBe(true);
    expect(data.services.find(row => row.code === 'pet-bathing')).toMatchObject({ durationMinutes: 60, fromPriceVnd: 100000 });
    expect(data.services.find(row => row.code === 'hair-trimming')).toMatchObject({ durationMinutes: 90, fromPriceVnd: 200000 });
    expect(data.shop).toEqual({ address: ADDRESS, hotline: null });
    expect(data.pickupMapEnabled).toBe(false);
    expect(data.window).toEqual({ slotMinutes: 60, firstDate: TODAY, lastDate: addDays(TODAY, 6), minLeadMinutes: 60 });
    expect(data.questions.map(row => row.code)).toEqual(['biteOrScratch', 'skinCondition']);
    expect(data.questions[0]).toMatchObject({ blocking: ['YES'], answers: [['NO', 'Không'], ['SOMETIMES', 'Đôi khi'], ['YES', 'Có']] });
  });

  test('home, boarding, health and massage services are not shop grooming services', async () => {
    const codes = (await call('get', '/options').expect(200)).body.data.services.map(row => row.code);
    for (const code of ['home-care', 'pet-boarding', 'basic-health-check', 'pet-massage', 'dog-walking', 'basic-training']) expect(codes).not.toContain(code);
  });

  test.each(['STAFF', 'PET_SITTER', 'ADMIN'])('%s cannot use any grooming endpoint', async role => {
    await call('get', '/options', role).expect(403);
    await call('post', '/slots', role).send({}).expect(403);
    await call('post', '/quotes', role).send({}).expect(403);
  });

  test('an anonymous caller gets 401 and a customer POST without CSRF gets 403', async () => {
    await call('get', '/options', null).expect(401);
    await call('post', '/quotes', null).send({}).expect(401);
    await call('post', '/quotes', 'CUSTOMER', false).send({}).expect(403);
  });

  test('the module is absent unless GROOMING_BOOKING_ENABLED is true and rejects an invalid flag', () => {
    const base = { connection, config: { auth: { enabled: true } } };
    expect(groomingRuntimeModule({ ...base, env: {} })).toBeNull();
    expect(groomingRuntimeModule({ ...base, env: { GROOMING_BOOKING_ENABLED: 'false' } })).toBeNull();
    expect(groomingRuntimeModule({ connection, config: { auth: { enabled: false } }, env: { GROOMING_BOOKING_ENABLED: 'true' } })).toBeNull();
    expect(() => groomingRuntimeModule({ ...base, env: { GROOMING_BOOKING_ENABLED: 'yes' } })).toThrow(TypeError);
  });

  test('a service without an APPROVED pricing policy is listed as not bookable and cannot be chosen', async () => {
    await repository.models.PricingPolicy.updateMany({ serviceId: services['pet-bathing'] }, { $set: { status: 'RETIRED', approvalSource: 'synthetic-restore' } });
    const data = (await call('get', '/options').expect(200)).body.data;
    expect(data.services.find(row => row.code === 'pet-bathing').bookable).toBe(false);
    expect(data.services.find(row => row.code === 'hair-trimming').bookable).toBe(true);
    await call('post', '/quotes').send({ pets: [pet('Bo', ['pet-bathing'])] }).expect(409).expect(res => expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE'));
    await sitter();
    await call('post', '/slots').send(slotBody(addDays(TODAY, 1), pet('Bo', ['pet-bathing']))).expect(409);
  });
});

describe.each([
  ['UC-58', '/api/v1/grooming/slots', 'CUSTOMER'],
  ['UC-96', '/api/v1/counter-bookings/slots', 'SALE_STAFF']
])('%s short shop shift', (_useCase, path, role) => {
  const date = addDays(TODAY, 1);
  const weekday = new Date(date + 'T00:00:00Z').getUTCDay() || 7;
  const windows = [{ weekday, startLocalTime: '08:00', endLocalTime: '08:45', workLocation: 'SHOP' }];
  const slot = { startAt: at(date, '08:00').toISOString(), time: '08:00' };
  const list = async (...pets) => {
    const body = slotBody(date, ...pets);
    if (role === 'SALE_STAFF') body.customerId = actors.CUSTOMER.userId;
    const response = await callApi('post', path, role).send(body).expect(200);
    return response.body.data.slots;
  };

  test('lists 08:00 when the shop shift covers the 45-minute service', async () => {
    await sitter({ windows });
    expect(await list(pet('Bo', ['coat-brushing']))).toEqual([{ ...slot, state: 'AVAILABLE' }]);
  });

  test('lists no slot when the same shift cannot cover a 60-minute service', async () => {
    await sitter({ windows });
    expect(await list(pet('Bo', ['pet-bathing']))).toEqual([]);
  });

  test('lists 08:00 as full until two distinct sitters cover both pets', async () => {
    const selected = [pet('Bo', ['coat-brushing']), pet('Milo', ['coat-brushing'])];
    await sitter({ windows });
    expect(await list(...selected)).toEqual([{ ...slot, state: 'FULL' }]);
    await sitter({ windows });
    expect(await list(...selected)).toEqual([{ ...slot, state: 'AVAILABLE' }]);
  });
});

describe('time slots', () => {
  test('IT-FE22-UC58-02 finds slots only when a skilled full-time Pet Sitter is on a shop shift', async () => {
    await sitter();
    expect(times(await slotsOf(addDays(TODAY, 1), pet('Bo', ['pet-bathing'])))).toEqual(['08:00:A', '09:00:A', '10:00:A', '11:00:A', '14:00:A', '15:00:A', '16:00:A']);
  });

  test('today lists only slots starting at least sixty minutes from now', async () => {
    await sitter();
    expect(times(await slotsOf(TODAY, pet('Bo', ['pet-bathing'])))).toEqual(['09:00:A', '10:00:A', '11:00:A', '14:00:A', '15:00:A', '16:00:A']);
  });

  test('the lead time boundary is exact: 60 minutes is bookable and 59 minutes is not', async () => {
    await sitter();
    const shopServices = createGroomingShopServices({ connection, clock: () => NOW });
    const slotsAt = clock => createGroomingSlots({ connection, clock, shopServices, shiftSource: createShopShiftSource({ connection, clock }) })
      .list(actors.CUSTOMER.userId, { date: TODAY, pets: [{ petId: String(pets.Bo._id), serviceIds: [sid('pet-bathing')] }] });
    const exact = await slotsAt(() => at(TODAY, '07:00').getTime());
    expect(times(exact.slots)[0]).toBe('08:00:A');
    const late = await slotsAt(() => at(TODAY, '07:01').getTime());
    expect(times(late.slots)[0]).toBe('09:00:A');
  });

  test('the window is seven days: day six is listed, day seven is refused', async () => {
    await sitter();
    expect((await slotsOf(addDays(TODAY, 6), pet('Bo', ['pet-bathing']))).length).toBeGreaterThan(0);
    await call('post', '/slots').send(slotBody(addDays(TODAY, 7), pet('Bo', ['pet-bathing']))).expect(422);
    await call('post', '/slots').send(slotBody(addDays(TODAY, -1), pet('Bo', ['pet-bathing']))).expect(422);
  });

  test('ST-GRM-15 counter slots enforce >= now + 2 hours and <= now + 30 days', async () => {
    await sitter();
    const shopServices = createGroomingShopServices({ connection, clock: () => NOW });
    const listCounterAt = (clock, date) => createGroomingSlots({
      connection, clock, shopServices, shiftSource: createShopShiftSource({ connection, clock })
    }).list(
      actors.CUSTOMER.userId,
      { date, pets: [{ petId: String(pets.Bo._id), serviceIds: [sid('pet-bathing')] }] },
      { counter: true }
    );

    // Evening 18:30 today: none of 08:00..16:00 can be listed (< now + 2h).
    const eveningToday = await listCounterAt(() => at(TODAY, '18:30').getTime(), TODAY);
    expect(eveningToday.slots).toEqual([]);

    // Day +30 at 09:00: only slots <= now + 30 days (08:00, 09:00) are listed, matching booking.book().
    const day30 = addDays(TODAY, 30);
    const upperBound = await listCounterAt(() => at(TODAY, '09:00').getTime(), day30);
    expect(times(upperBound.slots)).toEqual(['08:00:A', '09:00:A']);
  });

  test.each([
    ['a part-time sitter', { type: 'PART_TIME' }],
    ['a sitter without the service capability', { codes: ['hair-trimming'] }],
    ['an inactive capability record', { capabilityActive: false }],
    ['a day off', { dayOff: [addDays(TODAY, 1)] }],
    ['hours that never cover a whole slot', { windows: [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, startLocalTime: '08:00', endLocalTime: '08:30' })) }],
    ['an unverified contract', { verified: false }],
    ['an expired contract', { endsAt: new Date(NOW - DAY) }],
    ['a contract not yet effective', { effectiveAt: new Date(NOW + 30 * DAY) }],
    ['a suspended sitter', { statusActive: false }],
    ['a synthetic account', { synthetic: true }]
  ])('%s opens no slot', async (_label, fixture) => {
    await sitter(fixture);
    expect(await slotsOf(addDays(TODAY, 1), pet('Bo', ['pet-bathing']))).toEqual([]);
  });

  test('a same-day home visit requires travel verification rather than assuming zero travel to the shop', async () => {
    const id = await sitter();
    await db.collection('visits').insertOne({ sitterId: id, state: 'ASSIGNED', startAt: at(addDays(TODAY, 1), '10:30'), endAt: at(addDays(TODAY, 1), '11:30') });
    expect(await slotsOf(addDays(TODAY, 1), pet('Bo', ['pet-bathing']))).toEqual([]);
    await db.collection('visits').updateOne({ sitterId: id }, { $set: { state: 'COMPLETED' } });
    expect(await slotsOf(addDays(TODAY, 1), pet('Bo', ['pet-bathing']))).toEqual([]);
    expect(await slotsOf(addDays(TODAY, 2), pet('Bo', ['pet-bathing']))).toHaveLength(7);
  });

  test('a slot whose places are all held is listed as full and the others stay open', async () => {
    const id = await sitter();
    await reserve(id, '09:00'); await reserve(id, '15:00');
    expect(times(await slotsOf(addDays(TODAY, 1), pet('Bo', ['pet-bathing'])))).toEqual(['08:00:A', '09:00:F', '10:00:A', '11:00:A', '14:00:A', '15:00:F', '16:00:A']);
  });

  test('ST-GRM-05 marks a slot as PET_ALREADY_BOOKED with the pet name when the selected pet already has an active appointment', async () => {
    const id = await sitter();
    const start = at(addDays(TODAY, 1), '09:00');
    await db.collection('groomingappointments').insertOne({
      code: `SYNTHETIC-${oid()}`, requestReceipt: { key: String(oid()) }, status: 'BOOKED',
      slot: { startAt: start, endAt: new Date(+start + HOUR) },
      pets: [{ reservedSitterId: id, petId: pets.Milo._id, name: 'Milo', status: 'BOOKED', durationMinutes: 60, slotKeys: [groomingSlotKey(start)] }]
    });
    await reserve(id, '15:00');
    const slots = await slotsOf(addDays(TODAY, 1), pet('Milo', ['pet-bathing']));
    expect(slots.find(slot => slot.time === '09:00')).toMatchObject({ time: '09:00', state: 'PET_ALREADY_BOOKED', conflictPetName: 'Milo' });
    expect(slots.find(slot => slot.time === '15:00')).toEqual(expect.objectContaining({ time: '15:00', state: 'FULL' }));
    expect(slots.find(slot => slot.time === '15:00').conflictPetName).toBeUndefined();
  });

  test('lists slots at the pet history limit and requires review when the limit is exceeded', async () => {
    await sitter();
    const date = addDays(TODAY, 1);
    const start = at(date, '09:00');
    const appointments = db.collection('groomingappointments');
    const appointment = () => ({
      code: `SYNTHETIC-${oid()}`, requestReceipt: { key: String(oid()) }, status: 'BOOKED',
      slot: { startAt: start, endAt: new Date(+start + HOUR) },
      pets: [{ petId: pets.Milo._id, status: 'BOOKED', slotKeys: [groomingSlotKey(start)] }]
    });
    const selected = pet('Milo', ['pet-bathing']);
    await appointments.insertMany(Array.from({ length: 200 }, appointment));
    expect(await slotsOf(date, selected)).toContainEqual(expect.objectContaining({
      time: '09:00', state: 'PET_ALREADY_BOOKED'
    }));

    await appointments.insertOne(appointment());
    const response = await call('post', '/slots').send(slotBody(date, selected)).expect(503);
    expect(response.body.error.code).toBe('GROOMING_ROSTER_REVIEW_REQUIRED');
  });

  test('capacity is the number of sitters: two sitters keep a slot open after one place is held', async () => {
    const first = await sitter(), second = await sitter();
    await reserve(first, '09:00');
    const slots = await slotsOf(addDays(TODAY, 1), pet('Bo', ['pet-bathing']));
    expect(times(slots)).toContain('09:00:A');
    await reserve(second, '09:00');
    expect(times(await slotsOf(addDays(TODAY, 1), pet('Bo', ['pet-bathing'])))).toContain('09:00:F');
  });

  test('pets are groomed at the same time, so two pets need two places', async () => {
    await sitter();
    const two = await slotsOf(addDays(TODAY, 1), pet('Bo', ['pet-bathing']), pet('Milo', ['pet-bathing']));
    expect(two.map(slot => slot.state)).toEqual(Array(7).fill('FULL'));
    await sitter();
    expect((await slotsOf(addDays(TODAY, 1), pet('Bo', ['pet-bathing']), pet('Milo', ['pet-bathing']))).map(slot => slot.state)).toEqual(Array(7).fill('AVAILABLE'));
  });

  test('services of one pet run one after another and need every slot they cover', async () => {
    await sitter();
    // Bathing 60 + hair trimming 90 = 150 minutes = three slots.
    const slots = await slotsOf(addDays(TODAY, 1), pet('Bo', ['pet-bathing', 'hair-trimming']));
    expect(times(slots)).toEqual(['08:00:A', '09:00:A', '10:00:F', '11:00:F', '14:00:A', '15:00:F', '16:00:F']);
  });

  test('a sitter must have every chosen service to be counted', async () => {
    await sitter({ codes: ['pet-bathing'] });
    expect(await slotsOf(addDays(TODAY, 1), pet('Bo', ['pet-bathing', 'hair-trimming']))).toEqual([]);
    expect((await slotsOf(addDays(TODAY, 1), pet('Bo', ['pet-bathing']))).length).toBe(7);
  });

  test('validation and ownership', async () => {
    await sitter();
    const good = pet('Bo', ['pet-bathing']);
    await call('post', '/slots').send({ date: addDays(TODAY, 1), pets: [] }).expect(422);
    await call('post', '/slots').send({ date: '2026-02-30', pets: [good] }).expect(422);
    await call('post', '/slots').send({ date: addDays(TODAY, 1), pets: [good], extra: 1 }).expect(422);
    await call('post', '/slots').send({ date: addDays(TODAY, 1), pets: [good, good] }).expect(422);
    await call('post', '/slots').send({ date: addDays(TODAY, 1), pets: [{ petId: good.petId, serviceIds: [] }] }).expect(422);
    await call('post', '/slots', 'CUSTOMER2').send(slotBody(addDays(TODAY, 1), good)).expect(404);
    await repository.models.Pet.updateOne({ _id: pets.Bo._id }, { $set: { state: 'ARCHIVED' } });
    await call('post', '/slots').send(slotBody(addDays(TODAY, 1), good)).expect(404);
    await call('post', '/slots').send(slotBody(addDays(TODAY, 1), { petId: String(pets.Milo._id), serviceIds: [String(services['home-care'])] })).expect(409);
  });
});

describe('final price', () => {
  const lines = row => row.lines.map(line => [line.label, line.sizeLabel, line.amountVnd]);

  test('prices each service by the pet size from the approved policy, per pet, with the tier discount on the total', async () => {
    await db.collection('customer_tiers').insertOne({ _id: new mongoose.Types.ObjectId(actors.CUSTOMER.userId), tier: 'SILVER', asOf: new Date(NOW) });
    const body = { pets: [pet('Milo', ['pet-bathing', 'nail-trimming']), pet('Bo', ['pet-bathing', 'hair-trimming']), pet('Muop', ['pet-bathing'])] };
    const data = (await call('post', '/quotes').send(body).expect(200)).body.data;
    expect(data.currency).toBe('VND');
    expect(data.pets.map(row => row.name)).toEqual(['Milo', 'Bơ', 'Mướp']);
    // Medium dog (5 to 15 kg) +10%; dog under 5 kg no surcharge; medium cat (4 to 6 kg) +10%.
    expect(lines(data.pets[0])).toEqual([['Tắm và vệ sinh thú cưng', 'chó 5–15 kg', 110000], ['Cắt móng', 'chó 5–15 kg', 55000]]);
    expect(data.pets[0].priceVnd).toBe(165000);
    expect(lines(data.pets[1])).toEqual([['Tắm và vệ sinh thú cưng', 'chó dưới 5 kg', 100000], ['Cắt tỉa lông', 'chó dưới 5 kg', 200000]]);
    expect(data.pets[1].priceVnd).toBe(300000);
    expect(lines(data.pets[2])).toEqual([['Tắm và vệ sinh thú cưng', 'mèo 4–6 kg', 110000]]);
    expect(data.subtotalVnd).toBe(165000 + 300000 + 110000);
    expect(data.tier).toMatchObject({ code: 'SILVER', discountBps: 300, applied: true, blockedReason: null });
    expect(data.tier.discountVnd).toBe(17250);
    expect(data.totalVnd).toBe(575000 - 17250);
  });

  test('the combo discount, order tier and care-trait surcharges of home care never apply', async () => {
    await repository.models.Pet.updateOne({ _id: pets.Bo._id }, { $set: { traits: ['fleas', 'long-coat', 'stranger-fear'] } });
    const data = (await call('post', '/quotes').send({ pets: [pet('Bo', ['pet-bathing'])] }).expect(200)).body.data;
    expect(data.subtotalVnd).toBe(100000);
    expect(data.pets[0].lines).toHaveLength(1);
  });

  test.each([
    ['a Member without a tier record', null, 0, 'MEMBER'],
    ['Silver', 'SILVER', 300, 'SILVER'],
    ['Gold', 'GOLD', 500, 'GOLD']
  ])('%s gets the policy discount', async (_label, tier, bps, code) => {
    if (tier) await db.collection('customer_tiers').insertOne({ _id: new mongoose.Types.ObjectId(actors.CUSTOMER.userId), tier, asOf: new Date(NOW) });
    const data = (await call('post', '/quotes').send({ pets: [pet('Milo', ['pet-bathing', 'hair-trimming'])] }).expect(200)).body.data;
    expect(data.subtotalVnd).toBe(110000 + 220000);
    expect(data.tier).toMatchObject({ code, discountBps: bps, blockedReason: null });
    expect(data.tier.discountVnd).toBe(Math.floor(330000 * bps / 10000));
    expect(data.totalVnd).toBe(330000 - data.tier.discountVnd);
  });

  test('the discount is rounded down to a whole dong', async () => {
    await db.collection('customer_tiers').insertOne({ _id: new mongoose.Types.ObjectId(actors.CUSTOMER.userId), tier: 'SILVER', asOf: new Date(NOW) });
    await db.collection('customer_tier_policies').updateOne({ _id: 'current' }, { $set: { 'discountsBps.SILVER': 333 } });
    const data = (await call('post', '/quotes').send({ pets: [pet('Milo', ['nail-trimming'])] }).expect(200)).body.data;
    expect(data.subtotalVnd).toBe(55000);
    expect(data.tier.discountVnd).toBe(1831);
    expect(data.totalVnd).toBe(53169);
  });

  test('an overdue bill keeps the tier but gives no discount', async () => {
    await db.collection('customer_tiers').insertOne({ _id: new mongoose.Types.ObjectId(actors.CUSTOMER.userId), tier: 'GOLD', asOf: new Date(NOW) });
    await db.collection('bookings').insertOne({ customerId: new mongoose.Types.ObjectId(actors.CUSTOMER.userId), paymentState: 'OVERDUE' });
    const data = (await call('post', '/quotes').send({ pets: [pet('Milo', ['pet-bathing'])] }).expect(200)).body.data;
    expect(data.tier).toEqual({ code: 'GOLD', discountBps: 0, discountVnd: 0, applied: false, blockedReason: 'OVERDUE' });
    expect(data.totalVnd).toBe(data.subtotalVnd);
  });

  test('a customer who may only pay in advance gets no discount; two refusals are still within the limit', async () => {
    const customerId = new mongoose.Types.ObjectId(actors.CUSTOMER.userId);
    await db.collection('customer_tiers').insertOne({ _id: customerId, tier: 'GOLD', asOf: new Date(NOW) });
    await product.ProductCustomerRefusal.collection.insertMany([{ customerId, orderId: oid() }, { customerId, orderId: oid() }]);
    expect((await call('post', '/quotes').send({ pets: [pet('Milo', ['pet-bathing'])] }).expect(200)).body.data.tier).toMatchObject({ discountBps: 500, blockedReason: null });
    await product.ProductCustomerRefusal.collection.insertOne({ customerId, orderId: oid() });
    const data = (await call('post', '/quotes').send({ pets: [pet('Milo', ['pet-bathing'])] }).expect(200)).body.data;
    expect(data.tier).toMatchObject({ code: 'GOLD', discountBps: 0, discountVnd: 0, applied: false, blockedReason: 'PREPAID_ONLY' });
  });

  test('an unapproved tier policy gives no discount instead of an error', async () => {
    await db.collection('customer_tiers').insertOne({ _id: new mongoose.Types.ObjectId(actors.CUSTOMER.userId), tier: 'GOLD', asOf: new Date(NOW) });
    await db.collection('customer_tier_policies').updateOne({ _id: 'current' }, { $set: { state: 'DRAFT' } });
    const data = (await call('post', '/quotes').send({ pets: [pet('Milo', ['pet-bathing'])] }).expect(200)).body.data;
    expect(data.tier).toMatchObject({ discountBps: 0, discountVnd: 0, applied: false, blockedReason: 'POLICY_UNAPPROVED' });
  });

  test('IT-FE22-UC58-06 refers a dangerous pet to the shop (MSG63) and stores nothing', async () => {
    const response = await call('post', '/quotes').send({ pets: [pet('Milo', ['pet-bathing']), pet('Bo', ['pet-bathing'], { biteOrScratch: 'YES' })] }).expect(422);
    expect(response.body.error).toMatchObject({ code: 'GROOMING_PET_REFERRAL_REQUIRED', petId: String(pets.Bo._id), petName: 'Bơ', hotline: null });
    const { GroomingAppointment } = groomingModels(connection);
    expect(await GroomingAppointment.countDocuments()).toBe(0);
    expect(await db.collection('groomingslots').countDocuments({})).toBe(0);
  });

  test('"sometimes" biting and a skin condition can still be booked', async () => {
    const data = (await call('post', '/quotes').send({ pets: [pet('Milo', ['pet-bathing'], { biteOrScratch: 'SOMETIMES', skinCondition: 'YES' })] }).expect(200)).body.data;
    expect(data.pets[0].priceVnd).toBe(110000);
  });

  test('validation, ownership and unavailable services', async () => {
    const good = pet('Bo', ['pet-bathing']);
    await call('post', '/quotes').send({ pets: [] }).expect(422);
    await call('post', '/quotes').send({ pets: [{ petId: good.petId, serviceIds: good.serviceIds }] }).expect(422);
    await call('post', '/quotes').send({ pets: [{ ...good, answers: { biteOrScratch: 'MAYBE', skinCondition: 'NO' } }] }).expect(422);
    await call('post', '/quotes').send({ pets: [{ ...good, answers: { biteOrScratch: 'NO' } }] }).expect(422);
    await call('post', '/quotes').send({ pets: [good, good] }).expect(422);
    await call('post', '/quotes', 'CUSTOMER2').send({ pets: [good] }).expect(404);
    await call('post', '/quotes').send({ pets: [{ ...good, serviceIds: [String(services['home-care'])] }] }).expect(409);
    await call('post', '/quotes').send({ pets: [{ ...good, serviceIds: [String(oid())] }] }).expect(409);
    // The cat is not supported by a dog-only service; the shop catalog has no such service, so a cat price still works.
    expect((await call('post', '/quotes').send({ pets: [pet('Muop', ['ear-eye-cleaning'])] }).expect(200)).body.data.pets[0].priceVnd).toBeGreaterThan(0);
  });
});

describe('discount hold rule', () => {
  const customerId = () => new mongoose.Types.ObjectId(actors.CUSTOMER.userId);
  const refusals = count => product.ProductCustomerRefusal.collection.insertMany(Array.from({ length: count }, () => ({ customerId: customerId(), orderId: oid() })));
  const hold = refusalLimit => createGroomingDiscountHold({ connection, refusalLimit });

  test.each([undefined, ''])('an unset limit (%j) falls back to the default of two refusals', async value => {
    await refusals(2);
    expect(await hold(value).read(actors.CUSTOMER.userId)).toBeNull();
    await refusals(1);
    expect(await hold(value).read(actors.CUSTOMER.userId)).toBe('PREPAID_ONLY');
  });

  test.each([2, '-1', '1.5', 'abc', ' 3', '1e3', '9007199254740993', null])('a limit of %j is refused when the hold is created', value => {
    expect(() => hold(value)).toThrow(new TypeError('PRODUCT_REFUSAL_LIMIT must be a non-negative safe integer'));
  });

  test('the limit is inclusive: exactly the limit still gets the discount, one more does not', async () => {
    await refusals(3);
    expect(await hold('3').read(actors.CUSTOMER.userId)).toBeNull();
    expect(await hold('2').read(actors.CUSTOMER.userId)).toBe('PREPAID_ONLY');
    expect(await hold('0').read(actors.CUSTOMER.userId)).toBe('PREPAID_ONLY');
  });

  test('a limit of zero blocks nothing until the first refusal', async () => {
    expect(await hold('0').read(actors.CUSTOMER.userId)).toBeNull();
    await refusals(1);
    expect(await hold('0').read(actors.CUSTOMER.userId)).toBe('PREPAID_ONLY');
  });

  test('the largest safe integer is accepted and counts without a cap', async () => {
    await refusals(5);
    expect(await hold(String(Number.MAX_SAFE_INTEGER)).read(actors.CUSTOMER.userId)).toBeNull();
  });

  test('refusals of another customer are not counted', async () => {
    await product.ProductCustomerRefusal.collection.insertMany([1, 2, 3].map(() => ({ customerId: oid(), orderId: oid() })));
    expect(await hold('2').read(actors.CUSTOMER.userId)).toBeNull();
  });

  test('a bill is overdue by its payment state or by an overdue booking that is not paid', async () => {
    const id = customerId();
    expect(await hold('2').read(actors.CUSTOMER.userId)).toBeNull();
    await db.collection('bookings').insertOne({ customerId: id, state: 'OVERDUE', paymentState: 'PAID' });
    expect(await hold('2').read(actors.CUSTOMER.userId)).toBeNull();
    await db.collection('bookings').insertOne({ customerId: id, state: 'OVERDUE', paymentState: 'UNPAID' });
    expect(await hold('2').read(actors.CUSTOMER.userId)).toBe('OVERDUE');
    await db.collection('bookings').deleteMany({});
    await db.collection('bookings').insertOne({ customerId: oid(), paymentState: 'OVERDUE' });
    expect(await hold('2').read(actors.CUSTOMER.userId)).toBeNull();
  });

  test('too many refusals are reported before an overdue bill', async () => {
    await refusals(3);
    await db.collection('bookings').insertOne({ customerId: customerId(), paymentState: 'OVERDUE' });
    expect(await hold('2').read(actors.CUSTOMER.userId)).toBe('PREPAID_ONLY');
  });
});

describe('VietQR link recovery and expiry regression', () => {
  const makeCounter = (tick, prov) => createCounterCheckout({
    connection, clock: () => tick(),
    pricing: createPricingService({ repository, clock: () => tick() }),
    checkout: createBookingCheckoutService({ connection, clock: () => tick(), facilityAddress: ADDRESS, facilityCoordinates: [105.81, 21.02] }),
    grooming: counterGrooming, provider: prov, webOrigin: 'http://localhost:5173'
  });
  // Minimal stub that lets checkout succeed but whose qrView call will not cache a URL,
  // so we can inject crash state before calling status() with the real recovery provider.
  const checkoutStub = {
    createPaymentLink: async input => ({ orderCode: input.orderCode, amount: input.amount,
      checkoutUrl: 'https://pay.payos.vn/web/stub-initial', paymentLinkId: 'stub-initial' })
  };

  test('JOB-CT-01: process crashes before payOS responds — qrView retries creation after recovery delay', async () => {
    // Checkout succeeds normally (stub provider), then we simulate a crash by wiping
    // checkoutUrl/paymentLinkId and setting linkState: CREATING with an old enough timestamp.
    await sitter();
    let tick = NOW;
    const stubCounter = makeCounter(() => tick, checkoutStub);
    const date = addDays(TODAY, 1), petId = String(pets.Bo._id);
    const preview = await stubCounter.preview(actors.ADMIN, { customerId: actors.CUSTOMER.userId,
      date, slot: '09:00', paymentMethod: 'COUNTER_VIETQR',
      lines: [{ serviceId: sid('pet-bathing'), location: 'FACILITY', petIds: [petId] }],
      pickup: { enabled: false }, answers: [{ petId, biteOrScratch: 'NO', skinCondition: 'NO' }] });
    const pending = await stubCounter.checkout(actors.ADMIN, { previewId: preview.previewId, ...counterPolicyConsent(preview) }, 'crash-recovery-test');
    expect(pending.status).toBe('PENDING');

    // Simulate crash: wipe saved link, set CREATING with old timestamp (> RECOVERY_DELAY_MS=60s)
    const crashedAt = new Date(tick - 70000);
    await db.collection('paymentintents').updateOne(
      { _id: new mongoose.Types.ObjectId(pending.intentId) },
      { $set: { linkState: 'CREATING', linkRequestedAt: crashedAt },
        $unset: { checkoutUrl: '', paymentLinkId: '' } }
    );

    // Recovery provider: getPaymentLink is called FIRST → PAYOS_LINK_NOT_FOUND, then createPaymentLink succeeds
    const calls = [];
    const recoveryProvider = {
      createPaymentLink: async input => {
        calls.push('create');
        return { orderCode: input.orderCode, amount: input.amount,
          checkoutUrl: 'https://pay.payos.vn/web/recovered-link', paymentLinkId: 'recovered' };
      },
      getPaymentLink: async () => {
        calls.push('lookup');
        throw Object.assign(new Error('not found'), { code: 'PAYOS_LINK_NOT_FOUND' });
      }
    };
    const counter = makeCounter(() => tick, recoveryProvider);
    const status = await counter.status(actors.ADMIN, pending.receiptId);
    expect(status.checkoutUrl).toBe('https://pay.payos.vn/web/recovered-link');
    expect(calls).toEqual(['lookup', 'create']);
    const intent = await db.collection('paymentintents').findOne({ _id: new mongoose.Types.ObjectId(pending.intentId) });
    expect(intent.linkState).toBe('READY');
  });

  test('JOB-CT-02: link created at payOS but response lost — status restores old link via lookup without calling create again', async () => {
    // 1. Timeout/lost response leaves intent in RECONCILIATION_REQUIRED (link exists remotely at payOS).
    // 2. Subsequent status() call (even after recovery delay) looks up payOS first, restores old link,
    //    and does NOT send another createPaymentLink call (which would be rejected for duplicate orderCode).
    await sitter();
    let tick = NOW;
    let createCalls = 0, lookupCalls = 0;
    const lostResponseProvider = {
      createPaymentLink: async () => {
        createCalls++;
        throw Object.assign(new Error('timeout after payOS created link'), { code: 'PAYOS_TIMEOUT', details: { uncertain: true } });
      }
    };
    const stubCounter = makeCounter(() => tick, lostResponseProvider);
    const date = addDays(TODAY, 1), petId = String(pets.Bo._id);
    const preview = await stubCounter.preview(actors.ADMIN, { customerId: actors.CUSTOMER.userId,
      date, slot: '09:00', paymentMethod: 'COUNTER_VIETQR',
      lines: [{ serviceId: sid('pet-bathing'), location: 'FACILITY', petIds: [petId] }],
      pickup: { enabled: false }, answers: [{ petId, biteOrScratch: 'NO', skinCondition: 'NO' }] });
    const pending = await stubCounter.checkout(actors.ADMIN, { previewId: preview.previewId, ...counterPolicyConsent(preview) }, 'response-lost-test');
    expect(pending.checkoutUrl).toBeUndefined();
    expect(createCalls).toBe(1);
    const during = await db.collection('paymentintents').findOne({ _id: new mongoose.Types.ObjectId(pending.intentId) });
    expect(during.linkState).toBe('RECONCILIATION_REQUIRED');

    // Advance past recovery delay and also test stale CREATING crash state -> lookup must run first either way
    tick += 70000;
    const existingUrl = 'https://pay.payos.vn/web/existing-order-link';
    const counter = makeCounter(() => tick, {
      getPaymentLink: async orderCode => {
        lookupCalls++;
        expect(orderCode).toBe(Number(during.providerReference));
        return { orderCode, amount: pending.totalVnd, amountPaid: 0, providerStatus: 'PENDING',
          checkoutUrl: existingUrl, paymentLinkId: 'existing-link-id' };
      },
      createPaymentLink: async () => {
        createCalls++;
        throw Object.assign(new Error('Đơn hàng đã tồn tại'), { code: 'PAYOS_REQUEST_REJECTED', details: { uncertain: false } });
      }
    });
    const status = await counter.status(actors.ADMIN, pending.receiptId);
    expect(status.checkoutUrl).toBe(existingUrl);
    expect(lookupCalls).toBe(1);
    expect(createCalls).toBe(1); // No extra create call sent on recovery!
    const after = await db.collection('paymentintents').findOne({ _id: new mongoose.Types.ObjectId(pending.intentId) });
    expect(after).toMatchObject({ linkState: 'READY', checkoutUrl: existingUrl, paymentLinkId: 'existing-link-id' });

    // Same guarantee when process crashed mid-flight leaving stale linkState: 'CREATING' > 60s old
    await db.collection('paymentintents').updateOne(
      { _id: after._id },
      { $set: { linkState: 'CREATING', linkRequestedAt: new Date(tick - 70000) },
        $unset: { checkoutUrl: '', paymentLinkId: '' } }
    );
    const crashedStatus = await counter.status(actors.ADMIN, pending.receiptId);
    expect(crashedStatus.checkoutUrl).toBe(existingUrl);
    expect(lookupCalls).toBe(2);
    expect(createCalls).toBe(1);

    // PAYOS_REQUEST_REJECTED from createPaymentLink must classify as RECONCILIATION_REQUIRED, not FAILED.
    // payOS responded with a business-level rejection (e.g. duplicate orderCode) so the POST reached payOS
    // and a link may already exist. The next status() must do lookup-first and restore the link without
    // sending another POST.
    await db.collection('paymentintents').updateOne(
      { _id: after._id },
      { $unset: { linkState: '', linkRequestedAt: '', checkoutUrl: '', paymentLinkId: '' } }
    );
    let rejectedCreateCalls = 0, rejectedLookupCalls = 0;
    const rejectedUrl = 'https://pay.payos.vn/web/rejected-duplicate-link';
    const rejectedProvider = {
      createPaymentLink: async () => {
        rejectedCreateCalls++;
        throw Object.assign(new Error('Mã đơn hàng đã tồn tại'), { code: 'PAYOS_REQUEST_REJECTED', details: { uncertain: false } });
      },
      getPaymentLink: async orderCode => {
        rejectedLookupCalls++;
        return { orderCode, amount: pending.totalVnd, amountPaid: 0, providerStatus: 'PENDING',
          checkoutUrl: rejectedUrl, paymentLinkId: 'rejected-link-id' };
      },
    };
    // First status(): createPaymentLink called; payOS rejects with PAYOS_REQUEST_REJECTED.
    // Intent must land on RECONCILIATION_REQUIRED (lookup can still recover the link).
    const rejectedCounter = makeCounter(() => tick, rejectedProvider);
    await rejectedCounter.status(actors.ADMIN, pending.receiptId);
    expect(rejectedCreateCalls).toBe(1);
    const rejectedIntent = await db.collection('paymentintents').findOne({ _id: new mongoose.Types.ObjectId(pending.intentId) });
    expect(rejectedIntent.linkState).toBe('RECONCILIATION_REQUIRED'); // must NOT be 'FAILED'

    // Second status(): lookup runs first, link found at payOS, restored — no additional POST.
    const rejectedStatus2 = await rejectedCounter.status(actors.ADMIN, pending.receiptId);
    expect(rejectedStatus2.checkoutUrl).toBe(rejectedUrl);
    expect(rejectedLookupCalls).toBe(1);
    expect(rejectedCreateCalls).toBe(1); // no extra create after rejection
    const recoveredIntent = await db.collection('paymentintents').findOne({ _id: new mongoose.Types.ObjectId(pending.intentId) });
    expect(recoveredIntent).toMatchObject({ linkState: 'READY', checkoutUrl: rejectedUrl, paymentLinkId: 'rejected-link-id' });
  });

  test('JOB-CT-03: expiry with no link ever requested — expireBatch releases booking and spa without calling payOS', async () => {
    // Checkout with stub, wipe link state so intent looks like "never submitted", then expire.
    await db.collection('paymentintents').deleteMany({}); // isolate from earlier tests' intents
    await sitter();
    let tick = NOW;
    let getPaymentLinkCalls = 0;
    const stubCounter = makeCounter(() => tick, checkoutStub);
    const date = addDays(TODAY, 1), petId = String(pets.Bo._id);
    const preview = await stubCounter.preview(actors.ADMIN, { customerId: actors.CUSTOMER.userId,
      date, slot: '09:00', paymentMethod: 'COUNTER_VIETQR',
      lines: [{ serviceId: sid('pet-bathing'), location: 'FACILITY', petIds: [petId] }],
      pickup: { enabled: false }, answers: [{ petId, biteOrScratch: 'NO', skinCondition: 'NO' }] });
    const pending = await stubCounter.checkout(actors.ADMIN, { previewId: preview.previewId, ...counterPolicyConsent(preview) }, 'no-link-expiry-test');
    // Wipe link fields to simulate "never submitted"
    await db.collection('paymentintents').updateOne(
      { _id: new mongoose.Types.ObjectId(pending.intentId) },
      { $unset: { linkState: '', linkRequestedAt: '', checkoutUrl: '', paymentLinkId: '' } }
    );
    // Advance clock past the 15-min expiry
    tick += 16 * 60000;
    const counter = makeCounter(() => tick, {
      getPaymentLink: async () => { getPaymentLinkCalls++; return null; }
    });
    // expireBatch must expire without asking payOS (no linkRequestedAt)
    const result = await counter.expireBatch();
    expect(result).toMatchObject({ expired: 1 });
    expect(getPaymentLinkCalls).toBe(0);
    expect(await db.collection('groomingappointments').findOne({ counterCheckoutId: pending.receiptId }))
      .toMatchObject({ status: 'CANCELLED', counterPaymentState: 'CANCELLED' });
  });

  test('JOB-CT-04: expireBatch paginates past 50 unreconciled intents — deferred ones do not block later intents', async () => {
    await sitter();
    let tick = NOW;
    const expiredAt = new Date(tick - 60000); // already overdue

    // Insert 51 synthetic counter intents: first 50 have linkState CREATING (unverifiable),
    // last 1 has no linkState (never submitted — safe to expire directly).
    const intentsCol = db.collection('paymentintents');
    const deferredIds = [];
    for (let i = 0; i < 50; i++) {
      const _id = new mongoose.Types.ObjectId();
      deferredIds.push(_id);
      const receiptId = 'synthetic-deferred-receipt-' + i;
      await db.collection('financesourcecommands').insertOne({
        _id: receiptId, fingerprint: 'x', result: { status: 'PENDING', totalVnd: 100000, receivedBy: actors.ADMIN.userId },
        createdAt: new Date(tick - 120000)
      });
      await intentsCol.insertOne({ _id, kind: 'COUNTER_BOOKING', provider: 'PAYOS',
        providerReference: String(1000000000 + i), state: 'PENDING', version: 0,
        amountVnd: 100000, currency: 'VND', expiresAt: expiredAt,
        customerId: new mongoose.Types.ObjectId(actors.CUSTOMER.userId),
        counterReceiptId: receiptId, counterStaffId: actors.ADMIN.userId,
        // linkState CREATING with very recent timestamp — canRecoverUnpublishedAttempt returns false
        linkState: 'CREATING', linkRequestedAt: new Date(tick - 5000),
        counterPreview: { input: {}, totals: { totalVnd: 100000 } },
        createdAt: new Date(tick - 120000) });
    }

    // Last intent: never submitted (no linkState, no linkRequestedAt)
    const lastId = new mongoose.Types.ObjectId();
    const lastReceiptId = 'synthetic-last-receipt';
    await db.collection('financesourcecommands').insertOne({
      _id: lastReceiptId, fingerprint: 'y', result: { status: 'PENDING', totalVnd: 50000, receivedBy: actors.ADMIN.userId },
      createdAt: new Date(tick - 120000)
    });
    await intentsCol.insertOne({ _id: lastId, kind: 'COUNTER_BOOKING', provider: 'PAYOS',
      providerReference: String(2000000000), state: 'PENDING', version: 0,
      amountVnd: 50000, currency: 'VND', expiresAt: expiredAt,
      customerId: new mongoose.Types.ObjectId(actors.CUSTOMER.userId),
      counterReceiptId: lastReceiptId, counterStaffId: actors.ADMIN.userId,
      counterPreview: { input: {}, totals: { totalVnd: 50000 } },
      createdAt: new Date(tick - 110000) });

    // Provider cannot verify any of the deferred ones (throws network error)
    const unverifiableProvider = {
      getPaymentLink: async () => { throw new Error('network error'); }
    };
    const counter = makeCounter(() => tick, unverifiableProvider);

    // First expireBatch: fetches first 50 (by _id), all deferred — cursor advances
    const r1 = await counter.expireBatch();
    expect(r1.expired).toBe(0);
    expect(r1.deferred).toBe(50);

    // Second expireBatch: cursor points after the 50th, so fetches the last one (no linkState → safe to expire)
    const r2 = await counter.expireBatch();
    expect(r2.expired).toBe(1);

    expect(await intentsCol.findOne({ _id: lastId })).toMatchObject({ state: 'EXPIRED' });
    // The 50 deferred ones are still PENDING
    expect(await intentsCol.countDocuments({ _id: { $in: deferredIds }, state: 'PENDING' })).toBe(50);
  });

  test('JOB-CT-05: spa notification timing — only "awaiting payment" before webhook, "paid" after', async () => {
    await db.collection('notifications').deleteMany({});
    await sitter();
    let tick = NOW;
    const provider = {
      createPaymentLink: async input => ({ orderCode: input.orderCode, amount: input.amount,
        checkoutUrl: 'https://pay.payos.vn/web/spa-notif', paymentLinkId: 'spa-notif' }),
      verifyWebhook: async body => body
    };
    const counter = makeCounter(() => tick, provider);
    const { Notification } = notificationModels(connection);
    const date = addDays(TODAY, 1), petId = String(pets.Bo._id);
    const preview = await counter.preview(actors.ADMIN, { customerId: actors.CUSTOMER.userId,
      date, slot: '09:00', paymentMethod: 'COUNTER_VIETQR',
      lines: [{ serviceId: sid('pet-bathing'), location: 'FACILITY', petIds: [petId] }],
      pickup: { enabled: false }, answers: [{ petId, biteOrScratch: 'NO', skinCondition: 'NO' }] });
    const pending = await counter.checkout(actors.ADMIN, { previewId: preview.previewId, ...counterPolicyConsent(preview) }, 'spa-notif-test');
    expect(pending.status).toBe('PENDING');

    // Before webhook: notification must say "chờ thanh toán", NOT the paid confirmation
    const notifBefore = await Notification.findOne({ recipientId: actors.CUSTOMER.userId, eventType: 'BOOKING_CREATED' }).lean();
    expect(notifBefore).not.toBeNull();
    expect(notifBefore.message).toMatch(/chờ thanh toán/);
    expect(notifBefore.message).not.toMatch(/và thanh toán\./);

    // Send payment webhook
    const intent = await db.collection('paymentintents').findOne({ _id: new mongoose.Types.ObjectId(pending.intentId) });
    const webhook = createPayosPaymentWebhookService({ provider, clock: () => new Date(tick),
      repository: createMongoPaymentWebhookRepository({ connection, getCounterCheckout: () => counter }) });
    const payload = { orderCode: Number(intent.providerReference), reference: 'spa-notif-bank-ref',
      amount: pending.totalVnd, currency: 'VND', code: '00', paymentLinkId: 'spa-notif',
      transactionDateTime: new Date(tick).toISOString() };
    expect(await webhook.handleWebhook(payload)).toEqual({ status: 'PAYMENT_VERIFIED' });

    // After webhook: notification message must be updated to "đã...thanh toán" (not "chờ thanh toán")
    const notifAfter = await Notification.findOne({ recipientId: actors.CUSTOMER.userId, eventType: 'BOOKING_CREATED' }).lean();
    expect(notifAfter.message).not.toMatch(/chờ thanh toán/);
    expect(notifAfter.message).toMatch(/và thanh toán\./);
  });
});

describe('storage', () => {
  test('populated legacy command storage stops provisioning for review and is preserved', async () => {
    const legacy = db.collection('groomingcommands');
    await legacy.insertOne({ _id: 'synthetic-legacy-receipt', result: { id: 'original' } });
    try {
      await expect(provisionGroomingStorage(connection)).rejects.toMatchObject({ code: 'GROOMING_MIGRATION_REQUIRED' });
      expect(await legacy.findOne({ _id: 'synthetic-legacy-receipt' })).toMatchObject({ result: { id: 'original' } });
    } finally { await legacy.drop(); } // Isolated synthetic test database only.
  });
  test('provisioning creates only two justified collections and preserves unique appointment/receipt keys', async () => {
    await provisionGroomingStorage(connection);
    const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map(row => row.name);
    for (const name of ['groomingappointments', 'groomingcounters']) expect(names).toContain(name);
    for (const name of ['groomingslots', 'groomingcommands']) expect(names).not.toContain(name);
    const indexes = await groomingModels(connection).GroomingAppointment.collection.listIndexes().toArray();
    expect(indexes.some(row => row.unique && JSON.stringify(row.key) === JSON.stringify({ code: 1 }))).toBe(true);
    expect(indexes.map(row => JSON.stringify(row.key))).toEqual(expect.arrayContaining([
      JSON.stringify({ customerId: 1, 'slot.startAt': -1 }), JSON.stringify({ 'slot.localDate': 1, status: 1, 'slot.startAt': 1 }),
      JSON.stringify({ 'pets.petId': 1, 'slot.startAt': 1 })]));
  });

  const appointment = (more = {}, petMore = {}) => ({
    code: 'GR-0001', customerId: oid(), slot: { startAt: at(TODAY, '10:00'), endAt: at(TODAY, '11:00'), localDate: TODAY, startLocalTime: '10:00' },
    requestReceipt: { key: String(oid()), fingerprint: 'synthetic', result: {} },
    pets: [{ petId: oid(), reservedSitterId: oid(), petSnapshot: { name: 'Milo', species: 'DOG', breedCode: 'dog-mixed', weightKg: 12, petVersion: 0 },
      services: [{ serviceId: oid(), name: 'Tắm và vệ sinh thú cưng', durationMinutes: 60, priceVnd: 110000 }],
      answers: { biteOrScratch: 'NO', skinCondition: 'NO' }, finalPriceVnd: 110000, durationMinutes: 60, slotKeys: [`${TODAY}T10:00+07:00`], ...petMore }],
    tier: { code: 'SILVER', discountBps: 300, discountBlockedReason: null }, pricing: { subtotalVnd: 110000, tierDiscountVnd: 3300, totalVnd: 106700, currency: 'VND' },
    shop: { address: ADDRESS }, bookedAt: new Date(NOW), ...more
  });

  test('an appointment starts Booked with Booked pets, has a unique code and never stores a very risky bite answer', async () => {
    const { GroomingAppointment } = groomingModels(connection);
    const saved = await GroomingAppointment.create(appointment());
    expect(saved.status).toBe('BOOKED');
    expect(saved.pets[0].status).toBe('BOOKED');
    expect(saved.version).toBe(0);
    await expect(GroomingAppointment.create(appointment())).rejects.toMatchObject({ code: 11000 });
    await expect(GroomingAppointment.create(appointment({ code: 'GR-0002' }, { answers: { biteOrScratch: 'YES', skinCondition: 'NO' } }))).rejects.toMatchObject({ name: 'ValidationError' });
    await expect(GroomingAppointment.create(appointment({ code: 'BAD' }))).rejects.toMatchObject({ name: 'ValidationError' });
    await expect(GroomingAppointment.create(appointment({ code: 'GR-0003', status: 'PAID' }))).rejects.toMatchObject({ name: 'ValidationError' });
    await expect(GroomingAppointment.create(appointment({ code: 'GR-0004', pets: [] }))).rejects.toMatchObject({ name: 'ValidationError' });
  });

  test('a later use case can change one pet through arrayFilters without touching the others', async () => {
    const { GroomingAppointment } = groomingModels(connection);
    const saved = await GroomingAppointment.create(appointment({ code: 'GR-0010' }));
    await GroomingAppointment.updateOne({ _id: saved._id }, { $set: { 'pets.$[pet].status': 'CHECKED_IN', 'pets.$[pet].confirmedDifficulty': 'NORMAL' } },
      { arrayFilters: [{ 'pet._id': saved.pets[0]._id }] });
    expect((await GroomingAppointment.findById(saved._id).lean()).pets[0]).toMatchObject({ status: 'CHECKED_IN', confirmedDifficulty: 'NORMAL' });
  });
});

test.each(['FAILED', 'CANCELLED', 'EXPIRED'])('UC-96 T12: checked VietQR %s releases a known unpaid hold', async providerStatus => {
  await sitter();
  let amount;
  const provider = {
    createPaymentLink: async input => {
      amount = input.amount;
      return { orderCode: input.orderCode, amount, checkoutUrl: 'https://pay.payos.vn/web/terminal', paymentLinkId: 'terminal' };
    },
    getPaymentLink: async orderCode => ({ orderCode, amount, amountPaid: 0, providerStatus })
  };
  const counter = createCounterCheckout({ connection, clock: () => NOW,
    pricing: createPricingService({ repository, clock: () => NOW }),
    checkout: createBookingCheckoutService({ connection, clock: () => NOW, facilityAddress: ADDRESS }),
    grooming: counterGrooming, provider, webOrigin: 'http://127.0.0.1:5471' });
  const date = addDays(TODAY, 1), petId = String(pets.Bo._id);
  const input = { customerId: actors.CUSTOMER.userId, date, slot: '09:00', paymentMethod: 'COUNTER_VIETQR',
    lines: [{ serviceId: sid('pet-bathing'), location: 'FACILITY', petIds: [petId] }],
    pickup: { enabled: false }, answers: [{ petId, biteOrScratch: 'NO', skinCondition: 'NO' }] };
  const quote = await counter.preview(actors.ADMIN, input);
  const pending = await counter.checkout(actors.ADMIN, { previewId: quote.previewId, ...counterPolicyConsent(quote) }, `terminal-${providerStatus}`);
  expect(pending.status).toBe('PENDING');
  expect(await counter.status(actors.ADMIN, pending.receiptId)).toMatchObject({ status: providerStatus });
  expect(await db.collection('groomingappointments').findOne({ counterCheckoutId: pending.receiptId }))
    .toMatchObject({ status: 'CANCELLED' });
  expect(await db.collection('payments').countDocuments({ counterReceiptId: pending.receiptId })).toBe(0);
  const cash = await counter.preview(actors.ADMIN, { ...input, paymentMethod: 'COUNTER_CASH' });
  expect(await counter.checkout(actors.ADMIN, { previewId: cash.previewId, ...counterPolicyConsent(cash) }, `terminal-cash-${providerStatus}`))
    .toMatchObject({ status: 'PAID' });
});

test('UC-96 GBR-40: Sale Staff can still book grooming at the counter for a customer who exceeded the 12-month no-show limit', async () => {
  await sitter();
  const ownerOid = new mongoose.Types.ObjectId(actors.CUSTOMER.userId);
  const staffOid = new mongoose.Types.ObjectId(actors.STAFF.userId);
  for (let i = 1; i <= 3; i += 1) {
    const startAt = at(addDays(TODAY, -i), '09:00');
    await db.collection('groomingappointments').insertOne({
      code: `GR-960${i}`,
      customerId: ownerOid,
      status: 'NO_SHOW',
      slot: { startAt, endAt: new Date(+startAt + HOUR), localDate: addDays(TODAY, -i), startLocalTime: '09:00' },
      pets: [{
        _id: oid(), petId: pets.Bo._id, reservedSitterId: oid(), status: 'CANCELLED_NO_CHARGE',
        petSnapshot: { name: 'Bơ', species: 'DOG', breedCode: 'dog-mixed', weightKg: 4, petVersion: 0 },
        services: [{ serviceId: services['pet-bathing'], name: 'Tắm và vệ sinh thú cưng', durationMinutes: 60, priceVnd: 110000 }],
        answers: { biteOrScratch: 'NO', skinCondition: 'NO' }, finalPriceVnd: 110000, durationMinutes: 60,
        slotKeys: [groomingSlotKey(startAt)]
      }],
      tier: { code: null, discountBps: 0, discountBlockedReason: null },
      pricing: { subtotalVnd: 110000, tierDiscountVnd: 0, totalVnd: 110000, currency: 'VND' },
      shop: { address: ADDRESS },
      bookedAt: new Date(NOW - (i + 1) * DAY),
      noShow: { at: new Date(NOW - i * DAY), byStaffId: staffOid },
      requestReceipt: { key: `noshow-seed-${i}`, fingerprint: 'seed', result: {} },
      version: 1
    });
  }

  // Online UC-58 is blocked for this customer...
  const options = (await call('get', '/options').expect(200)).body.data;
  expect(options).toMatchObject({ noShowLimitExceeded: true, noShowCount: 3 });

  // ...while Sale Staff counter booking (UC-96) succeeds without being blocked!
  const counter = createCounterCheckout({
    connection, clock: () => NOW,
    pricing: createPricingService({ repository, clock: () => NOW }),
    checkout: createBookingCheckoutService({ connection, clock: () => NOW, facilityAddress: ADDRESS }),
    grooming: counterGrooming
  });
  const date = addDays(TODAY, 1), petId = String(pets.Bo._id);
  const input = {
    customerId: actors.CUSTOMER.userId, date, slot: '09:00', paymentMethod: 'COUNTER_CASH',
    lines: [{ serviceId: sid('pet-bathing'), location: 'FACILITY', petIds: [petId] }],
    pickup: { enabled: false }, answers: [{ petId, biteOrScratch: 'NO', skinCondition: 'NO' }]
  };
  const preview = await counter.preview(actors.SALE_STAFF, input);
  const paid = await counter.checkout(actors.SALE_STAFF, { previewId: preview.previewId, ...counterPolicyConsent(preview) }, 'counter-noshow-allowed');
  expect(paid).toMatchObject({ status: 'PAID', paid: true });
  expect(paid.appointmentId).toBeTruthy();
  const saved = await db.collection('groomingappointments').findOne({ _id: new mongoose.Types.ObjectId(paid.appointmentId) });
  expect(saved).toMatchObject({ status: 'BOOKED', createdChannel: 'COUNTER', counterPaymentState: 'PAID' });
});

const t13Orders = ['before cash', 'stale classification before cash', 'after cash', 'before and replay after', 'legacy receipt before cash',
  'repair missing refund on replay', 'several transfers', 'expiry', 'after expiry',
  'concurrent #1', 'concurrent #2', 'concurrent stale #3', 'concurrent stale #4'];
test.each(['LOOKUP_503', 'CANCEL_TIMEOUT'].flatMap(failure => t13Orders.map(order => [failure, order])))(
  'UC-96 T13: %s / %s refunds every unapplied VietQR transfer once', async (failure, order) => {
  await sitter();
  let amount, cancelCalls = 0, currentTime = NOW;
  const provider = {
    verifyWebhook: async body => body,
    createPaymentLink: async input => {
      amount = input.amount;
      return { orderCode: input.orderCode, amount, checkoutUrl: 'https://pay.payos.vn/web/offline-cash', paymentLinkId: 'offline-cash' };
    },
    getPaymentLink: async orderCode => {
      if (failure === 'LOOKUP_503') throw Object.assign(new Error('Provider HTTP 503'), {
        code: 'PAYOS_REQUEST_FAILED', status: 503, details: { providerHttpStatus: 503 }
      });
      return { orderCode, amount, amountPaid: 0, providerStatus: 'PENDING' };
    },
    cancelPaymentLink: async () => {
      cancelCalls++;
      throw Object.assign(new Error('Cancel timed out'), { code: 'PAYOS_TIMEOUT', status: 503 });
    }
  };
  const counter = createCounterCheckout({ connection, clock: () => currentTime,
    pricing: createPricingService({ repository, clock: () => NOW }),
    checkout: createBookingCheckoutService({ connection, clock: () => NOW, facilityAddress: ADDRESS }),
    grooming: counterGrooming, provider, webOrigin: 'http://127.0.0.1:5471' });
  const date = addDays(TODAY, 1), petId = String(pets.Bo._id);
  const input = { customerId: actors.CUSTOMER.userId, date, slot: '09:00', paymentMethod: 'COUNTER_VIETQR',
    lines: [{ serviceId: sid('pet-bathing'), location: 'FACILITY', petIds: [petId] }],
    pickup: { enabled: false }, answers: [{ petId, biteOrScratch: 'NO', skinCondition: 'NO' }] };
  const suffix = String(oid());
  const qrQuote = await counter.preview(actors.ADMIN, input);
  const pending = await counter.checkout(actors.ADMIN, { previewId: qrQuote.previewId, ...counterPolicyConsent(qrQuote) }, `cash-fallback-${suffix}`);
  await expect(counter.cancel(actors.ADMIN, pending.receiptId)).rejects.toMatchObject({ code: 'PAYMENT_RECONCILIATION_REQUIRED' });
  const switched = await counter.cancel(actors.ADMIN, pending.receiptId, { switchToCash: true });
  expect(switched).toMatchObject({ status: 'CANCELLED', reconciliationRequired: true });
  expect(await counter.cancel(actors.ADMIN, pending.receiptId, { switchToCash: true })).toEqual(switched);
  expect(cancelCalls).toBe(failure === 'LOOKUP_503' ? 0 : 2);
  expect(await db.collection('paymentintents').findOne({ _id: new mongoose.Types.ObjectId(pending.intentId) }))
    .toMatchObject({ state: 'RECONCILIATION_REQUIRED', counterReceiptId: pending.receiptId, amountVnd: qrQuote.totalVnd });
  expect(await db.collection('payments').countDocuments({ counterReceiptId: pending.receiptId })).toBe(0);
  const intentId = new mongoose.Types.ObjectId(pending.intentId);
  const intent = await db.collection('paymentintents').findOne({ _id: intentId });
  const webhookRepository = createMongoPaymentWebhookRepository({ connection, getCounterCheckout: () => counter });
  const webhook = createPayosPaymentWebhookService({ provider, clock: () => new Date(currentTime),
    repository: order.includes('stale') ? { ...webhookRepository,
      async findPaymentIntentByProviderReference(reference) {
        // Reproduce classification based on a read that completed before the cash switch.
        return { ...await webhookRepository.findPaymentIntentByProviderReference(reference), state: 'PENDING', version: 0 };
      }
    } : webhookRepository });
  const capture = { orderCode: Number(intent.providerReference), reference: 'late-t13-' + suffix,
    amount: qrQuote.totalVnd, currency: 'VND', code: '00', paymentLinkId: 'offline-cash' };
  const second = { ...capture, reference: 'second-t13-' + suffix, amount: capture.amount + 10000 };
  const cash = await counter.preview(actors.ADMIN, { ...input, paymentMethod: 'COUNTER_CASH' });
  const collect = () => counter.checkout(actors.ADMIN, { previewId: cash.previewId, ...counterPolicyConsent(cash) }, 'collect-cash-' + suffix);
  const deliver = () => webhook.handleWebhook(capture);
  const countRefunds = () => db.collection('refunds').countDocuments({ providerTransactionReference: capture.reference });
  const abandoned = ['expiry', 'after expiry'].includes(order);
  let paid, statusBeforeCash;
  const beforeCash = ['before cash', 'stale classification before cash', 'before and replay after',
    'legacy receipt before cash', 'several transfers', 'expiry'];
  if (beforeCash.includes(order)) {
    expect(await deliver()).toMatchObject({ status: 'RECONCILIATION_REQUIRED' });
    if (order === 'legacy receipt before cash') {
      // Shape of a successful early callback stored by the previous PR head.
      await db.collection('payments').updateOne({ providerTransactionReference: capture.reference },
        { $set: { reconcileReason: 'INTENT_NOT_PENDING', bookingId: null }, $unset: { counterReceiptId: '', verifiedAt: '' } });
    }
    if (order === 'several transfers') {
      expect(await webhook.handleWebhook(second)).toMatchObject({ status: 'RECONCILIATION_REQUIRED' });
      expect(await db.collection('refunds').countDocuments({ providerTransactionReference: second.reference })).toBe(0);
    }
    expect(await countRefunds()).toBe(0);
    statusBeforeCash = await counter.status(actors.ADMIN, pending.receiptId);
  }
  if (abandoned) {
    currentTime = +intent.expiresAt + 1000;
    await counter.expireBatch();
    if (order === 'after expiry') expect(await deliver()).toMatchObject({ status: 'RECONCILIATION_REQUIRED' });
    expect(await countRefunds()).toBe(1);
    await counter.expireBatch();
    expect(await counter.status(actors.ADMIN, pending.receiptId)).toMatchObject({ status: 'EXPIRED' });
  } else if (order.startsWith('concurrent')) {
    const cashFirst = order.endsWith('1') || order.endsWith('3');
    const operations = cashFirst ? [collect(), deliver(), deliver()] : [deliver(), collect(), deliver()];
    paid = (await Promise.all(operations))[cashFirst ? 0 : 1];
  } else {
    paid = await collect();
    if (['after cash', 'repair missing refund on replay'].includes(order)) expect(await deliver()).toEqual({
      status: 'RECONCILIATION_REQUIRED', reason: 'COUNTER_CASH_REPLACED'
    });
    expect(await countRefunds()).toBe(1);
    if (order === 'repair missing refund on replay') {
      // The receipt and event commands remain committed across retries.
      await db.collection('refunds').deleteOne({ providerTransactionReference: capture.reference });
      expect(await deliver()).toEqual({ status: 'RECONCILIATION_REQUIRED', reason: 'COUNTER_CASH_REPLACED' });
    }
    if (order === 'several transfers') {
      expect(await webhook.handleWebhook(second)).toEqual({ status: 'DUPLICATE' });
      const extraRefund = await db.collection('refunds').find({ providerTransactionReference: second.reference }).toArray();
      expect(extraRefund).toEqual([expect.objectContaining({ counterReceiptId: pending.receiptId, amountVnd: second.amount })]);
    }
  }
  if (paid) {
    expect(paid).toMatchObject({ status: 'PAID', method: 'COUNTER_CASH', totalVnd: qrQuote.totalVnd });
    expect(await collect()).toEqual(paid);
  }
  if (order !== 'before cash') {
    expect(await deliver()).toEqual({ status: 'DUPLICATE' });
    expect(await webhook.handleWebhook({ ...capture, transactionDateTime: new Date(currentTime).toISOString() }))
      .toEqual({ status: 'DUPLICATE' });
  }
  if (statusBeforeCash) expect(statusBeforeCash).toMatchObject({ status: 'CANCELLED', vietQrReceived: true });
  const payments = db.collection('payments');
  const late = await payments.find({ providerTransactionReference: capture.reference }).toArray();
  expect(late).toHaveLength(1);
  expect(late[0]).toMatchObject({ intentId, counterReceiptId: pending.receiptId, state: 'RECONCILIATION_REQUIRED',
    receiptMoney: { amountVnd: capture.amount, currency: 'VND' } });
  const refunds = await db.collection('refunds').find({ providerTransactionReference: capture.reference }).toArray();
  expect(refunds).toHaveLength(1);
  expect(refunds[0]).toMatchObject({ paymentId: late[0]._id, amountVnd: capture.amount,
    state: 'RECORDED', sourceType: 'PAYOS_LATE_PAYMENT' });
  const appointments = db.collection('groomingappointments');
  const applied = await payments.find({ groomingAppointmentId: { $in: (await appointments.find({
    'pets.petId': pets.Bo._id
  }).toArray()).map(row => row._id) }, state: { $in: ['VERIFIED', 'COUNTER_VERIFIED'] } }).toArray();
  expect(applied).toHaveLength(paid ? 1 : 0);
  if (paid) expect(applied[0]).toMatchObject({ provider: 'COUNTER_CASH', counterReceiptId: paid.receiptId });
  expect(await db.collection('groomingappointments').findOne({ counterCheckoutId: pending.receiptId }))
    .toMatchObject({ status: 'CANCELLED', counterPaymentState: 'CANCELLED' });
  if (paid) expect(await db.collection('groomingappointments').findOne({ counterCheckoutId: paid.receiptId }))
    .toMatchObject({ status: 'BOOKED', counterPaymentState: 'PAID' });
});

test.each(['COUNTER_CASH', 'COUNTER_VIETQR'])('ST-BKG-56: counter %s checkout rejects missing/false responsibility flag and persists current policy version on every booking and spa appointment', async paymentMethod => {
  await sitter();
  const provider = {
    createPaymentLink: async body => ({
      orderCode: body.orderCode, amount: body.amount,
      checkoutUrl: 'https://pay.payos.vn/web/synthetic-policy-' + paymentMethod,
      paymentLinkId: 'synthetic-policy-link-' + paymentMethod
    }),
    getPaymentLink: async orderCode => ({ orderCode, amount: 0, amountPaid: 0, providerStatus: 'PENDING' })
  };
  const counter = createCounterCheckout({
    connection, clock: () => NOW,
    pricing: createPricingService({ repository, clock: () => NOW }),
    checkout: createBookingCheckoutService({ connection, clock: () => NOW, facilityAddress: ADDRESS, facilityCoordinates: [105.81, 21.02] }),
    grooming: counterGrooming, provider, webOrigin: 'http://localhost:5173'
  });
  const date = addDays(TODAY, 1);
  const boId = String(pets.Bo._id), miloId = String(pets.Milo._id);
  const preview = await counter.preview(actors.ADMIN, {
    customerId: actors.CUSTOMER.userId, date, slot: '09:00', paymentMethod,
    lines: [
      { serviceId: sid('pet-bathing'), location: 'FACILITY', petIds: [boId] },
      { serviceId: sid('basic-health-check'), location: 'FACILITY', petIds: [boId, miloId], visitCount: 1,
        starts: [at(date, '14:00').toISOString()] }
    ],
    pickup: { enabled: false },
    answers: [{ petId: boId, biteOrScratch: 'NO', skinCondition: 'NO' }]
  });

  // Missing or false flag must be rejected with 422 and store nothing.
  await expect(counter.checkout(actors.ADMIN, { previewId: preview.previewId }, 'policy-missing-' + paymentMethod))
    .rejects.toMatchObject({ status: 422 });
  await expect(counter.checkout(actors.ADMIN, { previewId: preview.previewId, acceptResponsibilityPolicy: false }, 'policy-false-' + paymentMethod))
    .rejects.toMatchObject({ status: 422, code: 'RESPONSIBILITY_POLICY_REQUIRED' });
  expect(await db.collection('bookings').countDocuments()).toBe(0);
  expect(await db.collection('groomingappointments').countDocuments()).toBe(0);

  // Accepted flag must include the read policy versionId/contentHash and saves it on all bookings and the grooming appointment.
  expect(preview.responsibilityPolicy).toMatchObject({
    versionId: RESPONSIBILITY_VERSION,
    contentHash: RESPONSIBILITY_HASH
  });
  await expect(counter.checkout(actors.ADMIN, {
    previewId: preview.previewId, acceptResponsibilityPolicy: true
  }, 'policy-missing-version-' + paymentMethod)).rejects.toMatchObject({ status: 409, code: 'RESPONSIBILITY_POLICY_CHANGED' });
  await expect(counter.checkout(actors.ADMIN, {
    previewId: preview.previewId,
    acceptResponsibilityPolicy: true,
    responsibilityPolicyVersionId: preview.responsibilityPolicy.versionId,
    responsibilityPolicyContentHash: 'wrong-hash-v1'
  }, 'policy-wrong-hash-' + paymentMethod)).rejects.toMatchObject({ status: 409, code: 'RESPONSIBILITY_POLICY_CHANGED' });
  expect(await db.collection('bookings').countDocuments()).toBe(0);
  expect(await db.collection('groomingappointments').countDocuments()).toBe(0);

  const result = await counter.checkout(actors.ADMIN, {
    previewId: preview.previewId, ...counterPolicyConsent(preview)
  }, 'policy-ok-' + paymentMethod);
  expect(result.bookingIds).toHaveLength(2);
  expect(result.appointmentId).toBeTruthy();

  const expectedConsent = {
    versionId: RESPONSIBILITY_VERSION,
    contentHash: RESPONSIBILITY_HASH,
    effectiveAt: expect.any(Date),
    consentedAt: expect.any(Date)
  };
  const bookings = await db.collection('bookings').find({ counterCheckoutId: result.receiptId }).toArray();
  expect(bookings).toHaveLength(2);
  for (const row of bookings) {
    expect(row.checkoutSnapshot.responsibilityConsent).toMatchObject(expectedConsent);
  }
  const appointment = await db.collection('groomingappointments').findOne({ counterCheckoutId: result.receiptId });
  expect(appointment.responsibilityConsent).toMatchObject(expectedConsent);
});

test.each(['COUNTER_CASH', 'COUNTER_VIETQR'])('ST-BKG-56: counter %s mixed basket rejects V1 consent after V2 policy is published without leaving partial rows, then records V2 after re-confirmation', async paymentMethod => {
  await sitter();
  let createLinkCalls = 0;
  let clockNow = NOW;
  const provider = {
    createPaymentLink: async body => {
      createLinkCalls += 1;
      return {
        orderCode: body.orderCode, amount: body.amount,
        checkoutUrl: 'https://pay.payos.vn/web/synthetic-v2-' + paymentMethod,
        paymentLinkId: 'synthetic-v2-link-' + paymentMethod
      };
    },
    getPaymentLink: async orderCode => ({ orderCode, amount: 0, amountPaid: 0, providerStatus: 'PENDING' }),
    verifyWebhook: payload => payload
  };
  const counter = createCounterCheckout({
    connection, clock: () => clockNow,
    pricing: createPricingService({ repository, clock: () => clockNow }),
    checkout: createBookingCheckoutService({ connection, clock: () => clockNow, facilityAddress: ADDRESS, facilityCoordinates: [105.81, 21.02] }),
    grooming: counterGrooming, provider, webOrigin: 'http://localhost:5173'
  });
  const date = addDays(TODAY, 1);
  const boId = String(pets.Bo._id), miloId = String(pets.Milo._id);
  const basketInput = {
    customerId: actors.CUSTOMER.userId, date, slot: '09:00', paymentMethod,
    lines: [
      { serviceId: sid('pet-bathing'), location: 'FACILITY', petIds: [boId] },
      { serviceId: sid('basic-health-check'), location: 'FACILITY', petIds: [boId, miloId], visitCount: 1,
        starts: [at(date, '14:00').toISOString()] }
    ],
    pickup: { enabled: false },
    answers: [{ petId: boId, biteOrScratch: 'NO', skinCondition: 'NO' }]
  };

  // Step 1: Preview under V1 policy.
  const previewV1 = await counter.preview(actors.ADMIN, basketInput);
  expect(previewV1.responsibilityPolicy).toMatchObject({
    versionId: RESPONSIBILITY_VERSION,
    contentHash: RESPONSIBILITY_HASH
  });

  // Step 2: Publish V2 after preview (newer effectiveAt than V1's NOW - 1) before checkout is confirmed.
  const v2Version = 'synthetic-overlap-policy-v2';
  const v2Hash = 'synthetic-hash-v2';
  const v2EffectiveAt = new Date(NOW);
  clockNow = NOW + 1000;
  await publicPolicyVersionModel(connection).create({
    slug: 'booking', versionId: v2Version, status: 'APPROVED', title: 'Synthetic booking policy v2',
    purpose: 'Synthetic v2 change regression', effectiveAt: v2EffectiveAt, approvedAt: v2EffectiveAt,
    approvedBy: 'synthetic', sourceRef: 'synthetic-v2-fixture', contentHash: v2Hash, sections: []
  });

  try {
    const paymentsBefore = await db.collection('payments').countDocuments();
    const intentsBefore = await db.collection('paymentintents').countDocuments();

    // Step 3: Submitting V1 consent must be rejected with 409 RESPONSIBILITY_POLICY_CHANGED and leave zero partial rows.
    await expect(counter.checkout(actors.ADMIN, {
      previewId: previewV1.previewId,
      acceptResponsibilityPolicy: true,
      responsibilityPolicyVersionId: previewV1.responsibilityPolicy.versionId,
      responsibilityPolicyContentHash: previewV1.responsibilityPolicy.contentHash
    }, 'policy-v1-stale-' + paymentMethod)).rejects.toMatchObject({ status: 409, code: 'RESPONSIBILITY_POLICY_CHANGED' });

    expect(createLinkCalls).toBe(0);
    expect(await db.collection('bookings').countDocuments()).toBe(0);
    expect(await db.collection('groomingappointments').countDocuments()).toBe(0);
    expect(await db.collection('payments').countDocuments()).toBe(paymentsBefore);
    expect(await db.collection('paymentintents').countDocuments()).toBe(intentsBefore);
    expect(await db.collection('financesourcecommands').findOne({ _id: 'counter-preview:' + previewV1.previewId })).toBeNull();

    // Step 4: Refresh preview under V2 and re-confirm with V2 identity.
    const previewV2 = await counter.preview(actors.ADMIN, basketInput);
    expect(previewV2.responsibilityPolicy).toMatchObject({ versionId: v2Version, contentHash: v2Hash });

    const confirmed = await counter.checkout(actors.ADMIN, {
      previewId: previewV2.previewId,
      ...counterPolicyConsent(previewV2)
    }, 'policy-v2-confirmed-' + paymentMethod);

    if (paymentMethod === 'COUNTER_CASH') {
      expect(confirmed).toMatchObject({ status: 'PAID', paid: true });
    } else {
      expect(confirmed).toMatchObject({ status: 'PENDING', paid: false });
      expect(createLinkCalls).toBe(1);
      // Settle VietQR via signed webhook and confirm V2 consent stays intact on every booking and spa appointment.
      const intent = await db.collection('paymentintents').findOne({ _id: new mongoose.Types.ObjectId(confirmed.intentId) });
      const webhookService = createPayosPaymentWebhookService({
        provider,
        clock: () => new Date(clockNow),
        repository: createMongoPaymentWebhookRepository({ connection, getCounterCheckout: () => counter })
      });
      expect(await webhookService.handleWebhook({
        orderCode: Number(intent.providerReference),
        amount: intent.amountVnd,
        currency: 'VND',
        code: '00',
        reference: 'TX-POLICY-V2-QR',
        paymentLinkId: intent.paymentLinkId,
        transactionDateTime: new Date(clockNow).toISOString()
      })).toEqual({ status: 'PAYMENT_VERIFIED' });
      const paidStatus = await counter.status(actors.ADMIN, confirmed.receiptId);
      expect(paidStatus.status).toBe('PAID');
    }

    const expectedV2 = {
      versionId: v2Version,
      contentHash: v2Hash,
      effectiveAt: v2EffectiveAt,
      consentedAt: expect.any(Date)
    };
    const savedBookings = await db.collection('bookings').find({ counterCheckoutId: confirmed.receiptId }).toArray();
    expect(savedBookings).toHaveLength(2);
    for (const row of savedBookings) {
      expect(row.checkoutSnapshot.responsibilityConsent).toMatchObject(expectedV2);
    }
    const savedAppointment = await db.collection('groomingappointments').findOne({ counterCheckoutId: confirmed.receiptId });
    expect(savedAppointment.responsibilityConsent).toMatchObject(expectedV2);
  } finally {
    await db.collection('publicpolicyversions').deleteOne({ slug: 'booking', versionId: v2Version });
  }
});

test('ST-BKG-56: counter checkout returns 409 RESPONSIBILITY_POLICY_UNAVAILABLE and stores nothing when no booking policy is published', async () => {
  await sitter();
  const saved = await db.collection('publicpolicyversions').find({ slug: 'booking' }).toArray();
  await db.collection('publicpolicyversions').deleteMany({ slug: 'booking' });
  try {
    const counter = createCounterCheckout({
      connection, clock: () => NOW,
      pricing: createPricingService({ repository, clock: () => NOW }),
      checkout: createBookingCheckoutService({ connection, clock: () => NOW, facilityAddress: ADDRESS, facilityCoordinates: [105.81, 21.02] }),
      grooming: counterGrooming
    });
    const date = addDays(TODAY, 1), boId = String(pets.Bo._id);
    const preview = await counter.preview(actors.ADMIN, {
      customerId: actors.CUSTOMER.userId, date, slot: '09:00', paymentMethod: 'COUNTER_CASH',
      lines: [{ serviceId: sid('pet-bathing'), location: 'FACILITY', petIds: [boId] }],
      pickup: { enabled: false },
      answers: [{ petId: boId, biteOrScratch: 'NO', skinCondition: 'NO' }]
    });
    expect(preview.responsibilityPolicy).toBeNull();
    const paymentsBefore = await db.collection('payments').countDocuments();
    await expect(counter.checkout(actors.ADMIN, {
      previewId: preview.previewId, acceptResponsibilityPolicy: true
    }, 'policy-unpublished')).rejects.toMatchObject({ status: 409, code: 'RESPONSIBILITY_POLICY_UNAVAILABLE' });
    expect(await db.collection('bookings').countDocuments()).toBe(0);
    expect(await db.collection('groomingappointments').countDocuments()).toBe(0);
    expect(await db.collection('payments').countDocuments()).toBe(paymentsBefore);
  } finally {
    if (saved.length) await db.collection('publicpolicyversions').insertMany(saved);
  }
});

test('BR-07/BR-14: counter and grooming optional careNote records staff actor safely and rejects medication directive', async () => {
  await sitter();
  const counter = createCounterCheckout({
    connection, clock: () => NOW,
    pricing: createPricingService({ repository, clock: () => NOW }),
    checkout: createBookingCheckoutService({ connection, clock: () => NOW, facilityAddress: ADDRESS, facilityCoordinates: [105.81, 21.02] }),
    grooming: counterGrooming
  });
  const date = addDays(TODAY, 1), boId = String(pets.Bo._id);
  const preview = await counter.preview(actors.ADMIN, {
    customerId: actors.CUSTOMER.userId, date, slot: '10:00', paymentMethod: 'COUNTER_CASH',
    lines: [{ serviceId: sid('pet-bathing'), location: 'FACILITY', petIds: [boId] }],
    pickup: { enabled: false },
    answers: [{ petId: boId, biteOrScratch: 'NO', skinCondition: 'NO' }],
    careNote: 'Bé nhạy cảm với máy sấy công suất lớn, xin giữ gió nhẹ.'
  });
  const confirmed = await counter.checkout(actors.ADMIN, {
    previewId: preview.previewId,
    acceptResponsibilityPolicy: true,
    responsibilityPolicyVersionId: preview.responsibilityPolicy.versionId,
    responsibilityPolicyContentHash: preview.responsibilityPolicy.contentHash
  }, 'counter-care-note-ok');
  const savedAppointment = await db.collection('groomingappointments').findOne({ counterCheckoutId: confirmed.receiptId });
  expect(savedAppointment.pets[0].careNote).toBe('Bé nhạy cảm với máy sấy công suất lớn, xin giữ gió nhẹ.');

  await expect(counter.preview(actors.ADMIN, {
    customerId: actors.CUSTOMER.userId, date, slot: '11:00', paymentMethod: 'COUNTER_CASH',
    lines: [{ serviceId: sid('pet-bathing'), location: 'FACILITY', petIds: [boId] }],
    pickup: { enabled: false },
    answers: [{ petId: boId, biteOrScratch: 'NO', skinCondition: 'NO' }],
    careNote: 'Cho bé uống thuốc kháng sinh sau tắm'
  })).rejects.toMatchObject({ status: 422, code: 'MEDICATION_TASK_NOT_ALLOWED' });
});

test('GBR-53: UC-58 online grooming and UC-96 counter pickup evaluate road distance without blocking by service-area bounds', async () => {
  await sitter();
  const outsideAddr = await repository.models.CustomerAddress.create({
    ownerId: actors.CUSTOMER.userId,
    label: 'Nhà ngoại thành',
    location: '99 Khu đô thị Ecopark, Văn Giang',
    point: { type: 'Point', coordinates: [106.25, 21.05] },
    pointConfirmedAt: new Date(NOW),
    areaCode: 'DISTRICT_GIA_LAM',
    version: 0
  });
  let distance = 2500;
  const pickup = createCounterPickupService({
    connection,
    facilityCoordinates: [105.81, 21.02],
    routeDistance: async () => distance,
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
  const groomingWithPickup = {
    pricing: counterGrooming.pricing,
    booking: createGroomingBooking({
      connection,
      clock: () => NOW,
      pricing: counterGrooming.pricing,
      shiftSource: createShopShiftSource({ connection, clock: () => NOW }),
      codes: createGroomingAppointmentCode({ connection }),
      facilityAddress: ADDRESS,
      pickup
    })
  };
  const counter = createCounterCheckout({
    connection,
    clock: () => NOW,
    pricing: createPricingService({ repository, clock: () => NOW }),
    checkout: createBookingCheckoutService({ connection, clock: () => NOW, facilityAddress: ADDRESS, facilityCoordinates: [105.81, 21.02], pickup }),
    grooming: groomingWithPickup,
    pickup
  });
  try {
    const date = addDays(TODAY, 1), boId = String(pets.Bo._id), miloId = String(pets.Milo._id);
    const fare = await pickup.quoteForCustomer(actors.CUSTOMER.userId, String(outsideAddr._id));
    expect(fare).toMatchObject({ allowed: true, feeVnd: 20000, distanceKm: 2.5 });

    // UC-58 online grooming booking with pickup outside Hanoi bounds succeeds by road distance
    const qOnline = await groomingWithPickup.pricing.price(actors.CUSTOMER.userId, {
      pets: [{ petId: boId, serviceIds: [sid('pet-bathing')], answers: { biteOrScratch: 'NO', skinCondition: 'NO' } }]
    });
    const bookedOnline = await groomingWithPickup.booking.book(actors.CUSTOMER.userId, {
      startAt: at(date, '09:00').toISOString(),
      expectedTotalVnd: qOnline.totalVnd + 20000,
      pickup: { addressId: String(outsideAddr._id), policyVersion: 1, expectedFeeVnd: 20000 },
      pets: [{ petId: boId, serviceIds: [sid('pet-bathing')], answers: { biteOrScratch: 'NO', skinCondition: 'NO' } }]
    }, 'gbr53-uc58-pickup-ok');
    expect(bookedOnline.pickup).toMatchObject({ feeVnd: 20000, distanceMeters: 2500 });

    // UC-96 counter preview & checkout with same outside-bounds pickup address succeeds by road distance
    const counterPreview = await counter.preview(actors.ADMIN, {
      customerId: actors.CUSTOMER.userId, date, slot: '10:00', paymentMethod: 'COUNTER_CASH',
      lines: [{ serviceId: sid('pet-bathing'), location: 'FACILITY', petIds: [miloId] }],
      pickup: { enabled: true, addressId: String(outsideAddr._id) },
      answers: [{ petId: miloId, biteOrScratch: 'NO', skinCondition: 'NO' }]
    });
    expect(counterPreview.pickupFeeVnd).toBe(20000);
    const counterDone = await counter.checkout(actors.ADMIN, {
      previewId: counterPreview.previewId,
      ...counterPolicyConsent(counterPreview)
    }, 'gbr53-uc96-pickup-ok');
    expect(counterDone.status).toBe('PAID');

    // Distance > maxKm -> MSG172 (PICKUP_DISTANCE_EXCEEDED)
    distance = 6200;
    await expect(groomingWithPickup.booking.book(actors.CUSTOMER.userId, {
      startAt: at(date, '11:00').toISOString(),
      expectedTotalVnd: qOnline.totalVnd + 20000,
      pickup: { addressId: String(outsideAddr._id), policyVersion: 1, expectedFeeVnd: 20000 },
      pets: [{ petId: boId, serviceIds: [sid('pet-bathing')], answers: { biteOrScratch: 'NO', skinCondition: 'NO' } }]
    }, 'gbr53-uc58-pickup-far')).rejects.toMatchObject({ status: 422, code: 'PICKUP_DISTANCE_EXCEEDED' });

    // Distance unavailable -> MSG173 (PICKUP_DISTANCE_UNAVAILABLE)
    distance = NaN;
    await expect(groomingWithPickup.booking.book(actors.CUSTOMER.userId, {
      startAt: at(date, '11:00').toISOString(),
      expectedTotalVnd: qOnline.totalVnd + 20000,
      pickup: { addressId: String(outsideAddr._id), policyVersion: 1, expectedFeeVnd: 20000 },
      pets: [{ petId: boId, serviceIds: [sid('pet-bathing')], answers: { biteOrScratch: 'NO', skinCondition: 'NO' } }]
    }, 'gbr53-uc58-pickup-err')).rejects.toMatchObject({ status: 503, code: 'PICKUP_DISTANCE_UNAVAILABLE' });
  } finally {
    await repository.models.CustomerAddress.deleteOne({ _id: outsideAddr._id });
  }
});
