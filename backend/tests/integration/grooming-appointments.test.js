import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import { createServer } from 'node:http';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { groomingRuntimeModule } from '../../src/routes/grooming.routes.js';
import { counterBookingRuntimeModule } from '../../src/routes/counter-booking.routes.js';
import { customerReadRuntime } from '../../src/routes/customer-read-runtime.js';
import { registerModules } from '../../src/routes/module-registry.js';
import { requestId, errorHandler } from '../../src/middlewares/http.js';
import { provisionInitialCatalog } from '../../src/services/initial-catalog-provisioning.service.js';
import { provisionServiceDetails } from '../../src/services/service-details-provisioning.service.js';
import { provisionDemoCatalog } from '../../src/services/demo-catalog-provisioning.service.js';
import { provisionCustomerTierStorage } from '../../src/services/customer-tier-storage.service.js';
import { createCustomerTierService } from '../../src/services/customer-tier.service.js';
import { createMongoCustomerTierRepository } from '../../src/services/mongo-customer-tier.repository.js';
import { CUSTOMER_TIER_COLLECTIONS } from '../../src/models/customer-tier.model.js';
import { provisionGroomingStorage } from '../../src/services/grooming/grooming-storage.service.js';
import { createPricingRepository } from '../../src/services/pricing/pricing.repository.js';
import { groomingModels } from '../../src/models/grooming-appointment.model.js';
import { payrollModels } from '../../src/models/payroll.model.js';
import { employeeSchedulingModels } from '../../src/models/employee-scheduling.model.js';
import { productSalesModels } from '../../src/models/product.model.js';
import { serviceModel } from '../../src/models/service.model.js';
import { groomingLocalDate } from '../../src/utils/grooming-slot-time.js';
import { createEmployeeScheduleRepository } from '../../src/services/employee-scheduling/employee-schedule.repository.js';
import { groomingPetRefundPrices } from '../../src/services/grooming/grooming-staff-resolution.service.js';
import { calculateGroomingPayable } from '../../src/services/grooming/grooming-payable.service.js';
import { groomingUnpaidMongoFilter, isGroomingAppointmentUnpaid } from '../../src/services/grooming/grooming-unpaid.service.js';
import { groomingOccupancy } from '../../src/services/employee-scheduling/grooming-occupancy.service.js';
import { provisionFinanceSources } from '../../src/services/settlements/source-provisioning.js';
import { createPayosPaymentWebhookService } from '../../src/services/providers/payos/payment-webhook.service.js';
import { createMongoPaymentWebhookRepository } from '../../src/services/providers/payos/mongo-payment-webhook.repository.js';
import { createBookingCheckoutService } from '../../src/services/booking-proposals/booking-checkout.service.js';

const oid = () => new mongoose.Types.ObjectId();
const ADDRESS = 'Cửa hàng Paw World, 25 Láng Hạ, Đống Đa';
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
const actors = Object.fromEntries(['CUSTOMER', 'CUSTOMER2', 'CUSTOMER3', 'CUSTOMER4', 'STAFF', 'PET_SITTER', 'ADMIN'].map(role =>
  [role, { userId: String(oid()), roles: [role.startsWith('CUSTOMER') ? 'CUSTOMER' : role], state: 'ACTIVE' }]));
let replica, connection, server, base, db, services, pets, repository, payroll, scheduling, product;
const sid = code => String(services[code]);
const call = (method, path, role = 'CUSTOMER', csrf = true) => {
  const req = request(base)[method](`/api/v1/grooming${path}`);
  if (role) req.set('x-test-role', role);
  if (method !== 'get') { req.set('Origin', base); if (csrf) req.set('X-CSRF-Token', 'synthetic-csrf'); }
  return req;
};
const slotBody = (date, ...rows) => ({ date, pets: rows.map(({ petId, serviceIds }) => ({ petId, serviceIds })) });
const slotsOf = async (date, ...rows) => (await call('post', '/slots').send(slotBody(date, ...rows)).expect(200)).body.data.slots;
const times = slots => slots.map(slot => `${slot.time}:${slot.state[0]}`);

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
  for (const name of ['users', 'bookings', 'payments', 'paymentintents', 'productorders', 'sitterstatuses', 'aisitterprofiles', 'visits', 'refunds', 'notifications']) await db.createCollection(name).catch(() => {});
  await provisionFinanceSources(connection);
  await provisionCustomerTierStorage(connection); await provisionGroomingStorage(connection);
  await db.collection('customer_tier_policies').updateOne({ _id: 'current' }, { $set: {
    state: 'APPROVED', approvedAt: new Date(0), approvedBy: 'synthetic-reviewer', approvalReference: 'synthetic-fixture-only' } });
  const rows = await serviceModel(connection).find({}).select('code').lean();
  services = Object.fromEntries(rows.map(row => [row.code, row._id]));
  await repository.models.PetBreed.create([{ code: 'dog-mixed', name: 'Synthetic dog', species: 'DOG', active: true, source: 'synthetic fixture' },
    { code: 'cat-mixed', name: 'Synthetic cat', species: 'CAT', active: true, source: 'synthetic fixture' }]);
}, 600000);

let currentNow = NOW;
const dynamicActors = new Map();
const photoBytesStore = new Map();
let payosCreateFailure = false;
let activePayosWebhook = null;
const payosLinkRequests = [];

// A new app for every test starts the rate limiters from zero, so the many bookings of one customer never reach the limit.
async function startApp({ hotline, counterBooking = false } = {}) {
  await stopApp();
  const session = {
    authenticate: async req => {
      const roleKey = req.get('x-test-role');
      const actor = actors[roleKey] ?? dynamicActors.get(roleKey);
      return actor ? { ...actor, expiresAt: currentNow + HOUR } : null;
    },
    verifyCsrf: async (_actor, token) => token === 'synthetic-csrf'
  };
  const mockPrivateImages = {
    async readScoped({ id, authorize }) {
      const entry = photoBytesStore.get(id);
      if (!entry || !(await authorize(entry))) {
        const err = new Error('Private image not found');
        err.status = 404; err.code = 'RESOURCE_NOT_FOUND';
        throw err;
      }
      return { body: entry.body, contentType: entry.contentType };
    }
  };
  const mockPayos = {
    async createPaymentLink({ orderCode, amount, description }) {
      payosLinkRequests.push({ orderCode, amount, description });
      if (payosCreateFailure) throw new Error('Synthetic payOS error');
      return {
        paymentLinkId: `plink-${orderCode}`,
        checkoutUrl: `https://pay.payos.vn/web/${orderCode}`,
        qrCode: `00020101021238570010A000000727012700069704220113${orderCode}5406${amount}6304ABCD`
      };
    },
    async getPaymentLink(orderCode) {
      const link = payosLinkRequests.find(row => row.orderCode === orderCode);
      return { orderCode, amount: link.amount, amountPaid: 0, providerStatus: 'PENDING', paymentLinkId: `plink-${orderCode}` };
    },
    async cancelPaymentLink(orderCode) {
      const link = payosLinkRequests.find(row => row.orderCode === orderCode);
      return { orderCode, amount: link.amount, amountPaid: 0, providerStatus: 'CANCELLED', paymentLinkId: `plink-${orderCode}` };
    },
    async verifyWebhook(body) {
      if (!body || typeof body.data !== 'object') throw new Error('Invalid synthetic payOS signature');
      return body.data;
    }
  };
  const app = express(); app.use(express.json(), requestId);
  const groomingModule = groomingRuntimeModule({
    connection,
    sessionService: session,
    clock: () => currentNow,
    privateImages: mockPrivateImages,
    payos: mockPayos,
    env: { GROOMING_BOOKING_ENABLED: 'true', BOOKING_FACILITY_ADDRESS: ADDRESS, ...(hotline ? { GROOMING_SHOP_HOTLINE: hotline } : {}) },
    config: { auth: { enabled: true } }
  });
  activePayosWebhook = createPayosPaymentWebhookService({
    provider: mockPayos,
    repository: createMongoPaymentWebhookRepository({
      connection,
      finance: null,
      getGroomingHandBack: () => groomingModule.handBackService
    }),
    clock: () => new Date(currentNow)
  });
  const { router: readRouter } = customerReadRuntime({
    connection, sessionService: session, clock: () => currentNow,
    config: { auth: { enabled: true, tokenSecret: 'synthetic-staff-bookings-test-secret' } },
    env: { FINANCE_SOURCES_ENABLED: 'true' }
  });
  app.use('/api/v1', readRouter);
  const modules = [groomingModule];
  if (counterBooking) {
    const clock = () => currentNow;
    modules.push(counterBookingRuntimeModule({ connection, clock, sessionService: session,
      config: { auth: { enabled: true } }, env: { COUNTER_BOOKING_ENABLED: 'true', FINANCE_SOURCES_ENABLED: 'true' },
      grooming: groomingModule, bookingCheckout: createBookingCheckoutService({ connection, clock }),
      services: { directory: {}, pickup: {} } }));
  }
  registerModules(app, modules);
  app.use(errorHandler(() => {}));
  server = createServer(app); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
}
const stopApp = () => new Promise(resolve => (server ? server.close(() => { server = null; resolve(); }) : resolve()));
afterAll(async () => { await stopApp(); await connection?.close(); await replica?.stop(); }, 30000);
afterEach(stopApp);

beforeEach(async () => {
  currentNow = NOW;
  payosCreateFailure = false;
  payosLinkRequests.length = 0;
  dynamicActors.clear();
  photoBytesStore.clear();
  await startApp();
  for (const name of ['users', 'sitterstatuses', 'aisitterprofiles', 'visits', 'bookings', 'customer_tiers', 'privateimages', 'notifications', 'refunds', 'paymentintents', 'payments', 'finance_source_commands', 'finance_source_events']) await db.collection(name).deleteMany({});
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

test('BA UC-79 GBR-51/53: Staff cancels only selected spa pets, records paid refund per pet, keeps pickup fee until all cancel', async () => {
  await sitter(); await sitter();
  const booked = (await bookFor([row(pets.Milo, ['pet-bathing']), row(pets.Bo, ['pet-bathing'])],
    { startAt: startOf('11:00') }).expect(201)).body.data;
  const id = booked.id, _id = new mongoose.Types.ObjectId(id);
  const original = await APPOINTMENTS().findById(id).lean();
  const fee = 30000, paid = original.pricing.totalVnd + fee;
  await db.collection('groomingappointments').updateOne({ _id }, { $set: {
    createdChannel: 'COUNTER', counterPaymentState: 'PAID',
    'pricing.pickupFeeVnd': fee, 'pricing.totalVnd': paid,
    pickup: { feeVnd: fee }, prepaid: { amountVnd: paid }, payment: { amountVnd: paid }
  } });
  const current = await db.collection('groomingappointments').findOne({ _id });
  const amounts = groomingPetRefundPrices(current);
  const first = String(current.pets[0]._id), second = String(current.pets[1]._id);
  const path = petId => `/staff/appointments/${id}/pets/${petId}/cancel`;
  await call('post', path(first), 'CUSTOMER').send({
    customerContacted: true, reason: 'Không có người grooming', expectedVersion: 0
  }).expect(403);
  await call('post', path(first), 'STAFF').send({
    customerContacted: false, reason: 'Không có người grooming', expectedVersion: 0
  }).expect(422);
  const one = await call('post', path(first), 'STAFF').send({
    customerContacted: true, reason: 'Đã gọi khách, không có người thay', expectedVersion: 0
  }).expect(200);
  expect(one.body.data).toMatchObject({ appointmentCancelled: false,
    refundRecordedVnd: amounts.prices[0] });
  const partial = await db.collection('groomingappointments').findOne({ _id });
  expect(partial.status).toBe('BOOKED');
  expect(partial.pets.map(pet => pet.status)).toEqual(['CANCELLED_NO_CHARGE', 'BOOKED']);
  expect(await db.collection('refunds').countDocuments({ appointmentId: _id, sourceType: 'GROOMING_CANCELLATION' })).toBe(1);
  const two = await call('post', path(second), 'STAFF').send({
    customerContacted: true, reason: 'Đã gọi khách, không có người thay', expectedVersion: 1,
    pickupTransportState: 'NOT_DEPARTED'
  }).expect(200);
  expect(two.body.data).toMatchObject({ appointmentCancelled: true,
    refundRecordedVnd: amounts.prices[1] + fee, transferMethod: 'OUTSIDE_PWC' });
  expect((await db.collection('groomingappointments').findOne({ _id })).status).toBe('CANCELLED');
  const refunds = await db.collection('refunds').find({ appointmentId: _id,
    sourceType: 'GROOMING_CANCELLATION' }).toArray();
  expect(refunds).toHaveLength(3);
  expect(refunds.reduce((sum, refund) => sum + refund.amountVnd, 0)).toBe(paid);
  expect(refunds.every(refund => refund.state === 'RECORDED' &&
    refund.disposition === 'ACCOUNTING_REFUND')).toBe(true);
  const staffRefunds = await call('get', `/staff/appointments/${id}/refunds`, 'STAFF').expect(200);
  expect(staffRefunds.body.data).toMatchObject({ transferMethod: 'OUTSIDE_PWC' });
  expect(staffRefunds.body.data.items).toHaveLength(3);
  await call('get', `/staff/appointments/${id}/refunds`, 'CUSTOMER').expect(403);
  expect(await db.collection('notifications').countDocuments({
    recipientId: actors.CUSTOMER.userId, eventType: 'GroomingPetCancelledNoCharge' })).toBe(2);
  await call('post', path(first), 'STAFF').send({
    customerContacted: true, reason: 'Thử hủy lại', expectedVersion: 2
  }).expect(409);
});

test('BA UC-79: pending counter checkout cannot be canceled by changing only a grooming row', async () => {
  await sitter();
  const booked = (await bookFor([row(pets.Milo, ['pet-bathing'])],
    { startAt: startOf('11:00') }).expect(201)).body.data;
  const id = booked.id, _id = new mongoose.Types.ObjectId(id);
  await db.collection('groomingappointments').updateOne({ _id }, {
    $set: { createdChannel: 'COUNTER', counterPaymentState: 'AWAITING_PAYMENT',
      counterCheckoutId: 'pending-provider-receipt' }
  });
  const doc = await db.collection('groomingappointments').findOne({ _id });
  const response = await call('post', `/staff/appointments/${id}/pets/${doc.pets[0]._id}/cancel`, 'STAFF')
    .send({ customerContacted: true, reason: 'Đã gọi khách', expectedVersion: 0 }).expect(409);
  expect(response.body.error.code).toBe('COUNTER_CHECKOUT_CANCEL_REQUIRED');
  expect((await db.collection('groomingappointments').findOne({ _id })).status).toBe('BOOKED');
});

test('BA UC-79 GBR-40: at spa check-in Staff assigns a distinct qualified Pet Sitter, not the day-off sitter', async () => {
  await sitter();
  const booked = (await bookFor([row(pets.Milo, ['pet-bathing'])],
    { startAt: startOf('11:00') }).expect(201)).body.data;
  const candidate = await sitter();
  const id = booked.id, _id = new mongoose.Types.ObjectId(id);
  const original = await db.collection('groomingappointments').findOne({ _id });
  const petId = String(original.pets[0]._id), previous = String(original.pets[0].reservedSitterId);
  await db.collection('groomingappointments').updateOne({ _id }, {
    $set: { status: 'CHECKED_IN', 'pets.0.status': 'CHECKED_IN' } });
  const root = `/staff/appointments/${id}/pets/${petId}`;
  const choices = await call('get', root + '/candidates', 'STAFF').expect(200);
  expect(choices.body.data.candidates.map(row => row.sitterId)).toContain(String(candidate));
  const assigned = await call('post', root + '/assign', 'STAFF').send({
    sitterId: String(candidate), expectedVersion: 0
  }).expect(200);
  expect(assigned.body.data.assignedSitterId).toBe(String(candidate));
  const latest = await db.collection('groomingappointments').findOne({ _id });
  expect(String(latest.pets[0].reservedSitterId)).toBe(String(candidate));
  expect(String(latest.pets[0].assignedSitterId)).toBe(String(candidate));
  expect(String(latest.pets[0].dayOffOriginalSitterId)).toBe(previous);
  await call('post', root + '/cancel', 'STAFF').send({
    customerContacted: true, reason: 'Thử hủy sau khi giao', expectedVersion: 1
  }).expect(409);
});

test('PR581: late grooming check-in uses the real service window in candidates AND assignment', async () => {
  const morning = [1, 2, 3, 4, 5, 6, 7].map(weekday => ({
    weekday, startLocalTime: '09:00', endLocalTime: '12:00', workLocation: 'SHOP'
  }));
  const afternoon = [1, 2, 3, 4, 5, 6, 7].map(weekday => ({
    weekday, startLocalTime: '14:00', endLocalTime: '17:00', workLocation: 'SHOP'
  }));
  await sitter({ windows: morning });
  const booked = (await bookFor([row(pets.Milo, ['pet-bathing'])],
    { startAt: startOf('10:00') }).expect(201)).body.data;
  const expiredShiftSitter = await sitter({ windows: morning });
  const availableSitter = await sitter({ windows: afternoon });
  const original = await db.collection('groomingappointments').findOne({ _id: new mongoose.Types.ObjectId(booked.id) });
  const petId = String(original.pets[0]._id), root = `/staff/appointments/${booked.id}/pets/${petId}`;
  await db.collection('groomingappointments').updateOne({ _id: original._id }, {
    $set: { status: 'CHECKED_IN', 'pets.0.status': 'CHECKED_IN' }
  });
  currentNow = at(TODAY, '14:00').getTime();
  const candidates = await call('get', root + '/candidates', 'STAFF').expect(200);
  const ids = candidates.body.data.candidates.map(person => person.sitterId);
  expect(ids).not.toContain(String(expiredShiftSitter));
  expect(ids).toContain(String(availableSitter));
  const rejected = await call('post', root + '/assign', 'STAFF').send({
    sitterId: String(expiredShiftSitter), expectedVersion: 0
  }).expect(409);
  expect(rejected.body.error.code).toBe('GROOMING_SITTER_NOT_ELIGIBLE');
  const assigned = await call('post', root + '/assign', 'STAFF').send({
    sitterId: String(availableSitter), expectedVersion: 0
  }).expect(200);
  expect(assigned.body.data.assignedSitterId).toBe(String(availableSitter));
  expect((await db.collection('groomingappointments').findOne({ _id: original._id })).slot.startAt)
    .toEqual(at(TODAY, '10:00'));
});

test('PR581: a late grooming reassignment rejects overlapping real-time work and a previous-day booking', async () => {
  await sitter();
  const booked = (await bookFor([row(pets.Milo, ['pet-bathing'])],
    { startAt: startOf('10:00') }).expect(201)).body.data;
  const candidate = await sitter();
  const original = await db.collection('groomingappointments').findOne({ _id: new mongoose.Types.ObjectId(booked.id) });
  const petId = String(original.pets[0]._id), root = `/staff/appointments/${booked.id}/pets/${petId}`;
  await db.collection('groomingappointments').updateOne({ _id: original._id }, {
    $set: { status: 'CHECKED_IN', 'pets.0.status': 'CHECKED_IN' }
  });
  currentNow = at(TODAY, '14:00').getTime();
  const busyVisit = oid();
  await db.collection('visits').insertOne({ _id: busyVisit, sitterId: candidate,
    state: 'ASSIGNED', startAt: at(TODAY, '14:30'), endAt: at(TODAY, '15:30') });
  const candidates = await call('get', root + '/candidates', 'STAFF').expect(200);
  expect(candidates.body.data.candidates.map(row => row.sitterId)).not.toContain(String(candidate));
  const conflict = await call('post', root + '/assign', 'STAFF').send({
    sitterId: String(candidate), expectedVersion: 0
  }).expect(409);
  expect(conflict.body.error.code).toBe('GROOMING_SITTER_NOT_ELIGIBLE');
  await db.collection('visits').deleteOne({ _id: busyVisit });
  currentNow = at(addDays(TODAY, 1), '09:00').getTime();
  const old = await call('get', root + '/candidates', 'STAFF').expect(409);
  expect(old.body.error.code).toBe('GROOMING_SERVICE_WINDOW_EXPIRED');
  const noAssignment = await call('post', root + '/assign', 'STAFF').send({
    sitterId: String(candidate), expectedVersion: 0
  }).expect(409);
  expect(noAssignment.body.error.code).toBe('GROOMING_SERVICE_WINDOW_EXPIRED');
  expect((await db.collection('groomingappointments').findOne({ _id: original._id })).pets[0].assignedSitterId).toBeFalsy();
});

test.each(['sequential', 'concurrent'])(
  'PR581 P1: %s late assignments cannot double-book one groomer at the effective 14:00 interval', async mode => {
    const morning = [1, 2, 3, 4, 5, 6, 7].map(weekday => ({
      weekday, startLocalTime: '09:00', endLocalTime: '12:00', workLocation: 'SHOP'
    }));
    const afternoon = [1, 2, 3, 4, 5, 6, 7].map(weekday => ({
      weekday, startLocalTime: '14:00', endLocalTime: '17:00', workLocation: 'SHOP'
    }));
    await sitter({ windows: morning });
    const first = (await bookFor([row(pets.Milo, ['pet-bathing'])],
      { startAt: startOf('10:00') }).expect(201)).body.data;
    const second = (await bookFor([row(pets.Bo, ['pet-bathing'])],
      { startAt: startOf('11:00') }).expect(201)).body.data;
    const groomer = await sitter({ windows: afternoon });
    const ids = [first.id, second.id].map(value => new mongoose.Types.ObjectId(value));
    const initial = await db.collection('groomingappointments').find({ _id: { $in: ids } }).toArray();
    const petIds = [first.id, second.id].map(id =>
      String(initial.find(doc => String(doc._id) === id).pets[0]._id));
    await db.collection('groomingappointments').updateMany({ _id: { $in: ids } }, {
      $set: { status: 'CHECKED_IN', 'pets.0.status': 'CHECKED_IN' }
    });
    const path = index => `/staff/appointments/${[first.id, second.id][index]}/pets/${petIds[index]}`;
    currentNow = at(TODAY, '14:00').getTime();
    for (let i = 0; i < 2; i++) {
      const candidates = await call('get', path(i) + '/candidates', 'STAFF').expect(200);
      expect(candidates.body.data.candidates.map(person => person.sitterId)).toContain(String(groomer));
    }
    const send = index => call('post', path(index) + '/assign', 'STAFF')
      .send({ sitterId: String(groomer), expectedVersion: 0 });
    let results;
    if (mode === 'concurrent') {
      results = await Promise.all([send(0), send(1)]);
    } else {
      const accepted = await send(0).expect(200);
      const after = await call('get', path(1) + '/candidates', 'STAFF').expect(200);
      expect(after.body.data.candidates.map(person => person.sitterId)).not.toContain(String(groomer));
      results = [accepted, await send(1)];
    }
    expect(results.map(result => result.status).sort()).toEqual([200, 409]);
    const rejected = results.find(result => result.status === 409);
    expect(rejected.body.error.code).toBe('GROOMING_SITTER_NOT_ELIGIBLE');

    const updated = await db.collection('groomingappointments').find({ _id: { $in: ids } }).toArray();
    const acceptedDocs = updated.filter(doc => doc.pets[0].assignedSitterId);
    expect(acceptedDocs).toHaveLength(1);
    const accepted = acceptedDocs[0], rejectedDoc = updated.find(doc => doc._id.toString() !== String(accepted._id));
    expect(accepted.pets[0].assignmentWindow).toMatchObject({
      startAt: at(TODAY, '14:00'), endAt: at(TODAY, '15:00')
    });
    expect(accepted.slot.startAt).toEqual(at(TODAY, accepted._id.equals(ids[0]) ? '10:00' : '11:00'));
    expect(rejectedDoc.pets[0].assignedSitterId).toBeFalsy();
    expect(rejectedDoc.pets[0].assignmentWindow).toBeUndefined();
    expect(rejectedDoc.version).toBe(0);

    // Original slot has ended, yet occupancy must still see the 14:00 booking.
    const occupied = await groomingOccupancy({
      connection, sitterIds: [String(groomer)],
      from: at(TODAY, '14:00'), to: at(TODAY, '15:30')
    });
    expect(occupied.filter(row => ids.some(id => String(id) === String(row.groomingAppointmentId))))
      .toMatchObject([{ startAt: at(TODAY, '14:00'), endAt: at(TODAY, '15:00') }]);
    const events = await db.collection('notifications').find({
      eventType: 'GroomingPetReassigned', 'metadata.appointmentId': { $in: [first.id, second.id] }
    }).toArray();
    expect(events).toHaveLength(1);
    expect(events[0].metadata.appointmentId).toBe(String(accepted._id));
  }
);

const START = at(TODAY, '09:00').toISOString();
const startOf = (time, date = TODAY) => at(date, time).toISOString();
const keyOf = (time, date = TODAY) => `${date}T${time}+07:00`;
const NO_SLOT_STORE = () => db.collection('groomingslots');
const APPOINTMENTS = () => groomingModels(connection).GroomingAppointment;
const held = async time => { const docs = await APPOINTMENTS().find({ status: 'BOOKED' }).lean(); const count = docs.flatMap(doc => doc.pets).filter(pet => pet.reservedSitterId && pet.status !== 'CANCELLED_NO_CHARGE' && pet.slotKeys.includes(keyOf(time))).length; return count || undefined; };
const petOf = (role, name, species = 'DOG', weightKg = 12) => repository.models.Pet.create({ ownerId: actors[role].userId, name, species,
  breedCode: species === 'DOG' ? 'dog-mixed' : 'cat-mixed', weightKg, traits: [], careNeedsConfirmed: true });
const row = (petDoc, codes, answers = {}) => ({ petId: String(petDoc._id), serviceIds: codes.map(sid), answers: { biteOrScratch: 'NO', skinCondition: 'NO', ...answers } });
const totalOf = async (rows, role = 'CUSTOMER') => (await call('post', '/quotes', role).send({ pets: rows }).expect(200)).body.data.totalVnd;
const payload = (rows, total, startAt = START) => ({ startAt, pets: rows, expectedTotalVnd: total });
const book = (body, key = `synthetic-key-${oid()}`, role = 'CUSTOMER') => call('post', '/appointments', role).set('Idempotency-Key', key).send(body);
// Resolves with the response; `.expect(status)` checks the status first, like a supertest request.
const bookFor = (rows, { startAt = START, role = 'CUSTOMER', key } = {}) => {
  const response = (async () => book(payload(rows, await totalOf(rows, role), startAt), key, role))();
  response.expect = async status => { const result = await response; expect(result.status).toBe(status); return result; };
  return response;
};
const seed = async ({ code, status = 'BOOKED', petStatus = 'BOOKED', petDoc = pets.Milo, times = ['10:00'], more = {} }) => APPOINTMENTS().create({
  code, customerId: oid(), slot: { startAt: at(TODAY, times[0]), endAt: at(TODAY, '12:00'), localDate: TODAY, startLocalTime: times[0] }, status,
  requestReceipt: { key: String(oid()), fingerprint: 'synthetic', result: {} },
  pets: [{ reservedSitterId: oid(), petId: petDoc._id, petSnapshot: { name: petDoc.name, species: 'DOG', breedCode: 'dog-mixed', weightKg: 12, petVersion: 0 }, status: petStatus,
    services: [{ serviceId: oid(), name: 'Tắm và vệ sinh thú cưng', durationMinutes: 60, priceVnd: 110000 }],
    answers: { biteOrScratch: 'NO', skinCondition: 'NO' }, finalPriceVnd: 110000, durationMinutes: 60 * times.length, slotKeys: times.map(time => keyOf(time)) }],
  tier: { code: null, discountBps: 0, discountBlockedReason: null }, pricing: { subtotalVnd: 110000, tierDiscountVnd: 0, totalVnd: 110000, currency: 'VND' },
  shop: { address: ADDRESS }, bookedAt: new Date(NOW), ...more
});

describe('access and input', () => {
  test('only a signed-in customer can use the appointment endpoints', async () => {
    await call('post', '/appointments', null).send({}).expect(401);
    await call('get', '/appointments', null).expect(401);
    await call('get', `/appointments/${oid()}`, null).expect(401);
    for (const role of ['STAFF', 'PET_SITTER', 'ADMIN']) {
      await book({}, undefined, role).expect(403);
      await call('get', '/appointments', role).expect(403);
      await call('get', `/appointments/${oid()}`, role).expect(403);
    }
    await call('post', '/appointments', 'CUSTOMER', false).set('Idempotency-Key', 'synthetic-key-1').send({}).expect(403);
  });

  test('refuses a missing or malformed Idempotency-Key and a malformed body before anything is stored', async () => {
    await sitter();
    const rows = [row(pets.Milo, ['pet-bathing'])];
    const good = payload(rows, await totalOf(rows));
    await call('post', '/appointments').send(good).expect(422);
    for (const key of ['short', 'x'.repeat(201), 'has space in key']) await book(good, key).expect(422);
    const bad = [{ ...good, extra: 1 }, { ...good, expectedTotalVnd: 110000.5 }, { ...good, expectedTotalVnd: -1 }, { ...good, expectedTotalVnd: '110000' },
      { ...good, startAt: startOf('09:30') }, { ...good, startAt: START.replace('.000Z', 'Z') }, { ...good, startAt: 'tomorrow' }, { ...good, startAt: 1 },
      { ...good, pets: [] }, { ...good, pets: [rows[0], rows[0]] }, { startAt: good.startAt, pets: rows }];
    for (const body of bad) await book(body).expect(422);
    expect(await APPOINTMENTS().countDocuments()).toBe(0);
    expect(await NO_SLOT_STORE().countDocuments({})).toBe(0);
  });

  test('refuses a slot that is too soon or outside the seven-day window and accepts the boundaries', async () => {
    await sitter();
    const rows = [row(pets.Milo, ['pet-bathing'])], total = await totalOf(rows);
    await book(payload(rows, total, startOf('08:00'))).expect(422);
    await book(payload(rows, total, startOf('00:00', addDays(TODAY, 7)))).expect(422);
    await book(payload(rows, total, startOf('10:00', addDays(TODAY, -1)))).expect(422);
    await book(payload(rows, total, START)).expect(201);
    await book(payload([row(pets.Bo, ['pet-bathing'])], await totalOf([row(pets.Bo, ['pet-bathing'])]), startOf('10:00', addDays(TODAY, 6)))).expect(201);
  });

  test('refuses another customer pet, an archived pet and a service that is not a shop service', async () => {
    await sitter();
    const other = await petOf('CUSTOMER2', 'Lu');
    await book(payload([row(other, ['pet-bathing'])], 110000)).expect(404);
    await repository.models.Pet.collection.updateOne({ _id: pets.Bo._id }, { $set: { state: 'ARCHIVED' } });
    await book(payload([row(pets.Bo, ['pet-bathing'])], 100000)).expect(404);
    const response = await book(payload([row(pets.Milo, ['home-care'])], 0)).expect(409);
    expect(response.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(await APPOINTMENTS().countDocuments()).toBe(0);
  });

  test('a pet that bites or scratches is referred to the shop and nothing is held', async () => {
    await sitter();
    const response = await book(payload([row(pets.Bo, ['pet-bathing'], { biteOrScratch: 'YES' })], 100000)).expect(422);
    expect(response.body.error).toMatchObject({ code: 'GROOMING_PET_REFERRAL_REQUIRED', petName: 'Bơ' });
    expect(await APPOINTMENTS().countDocuments()).toBe(0);
    expect(await NO_SLOT_STORE().countDocuments({})).toBe(0);
  });

  test('needs the shop address', async () => {
    await sitter();
    const bare = groomingRuntimeModule({ connection, sessionService: { authenticate: async () => null, verifyCsrf: async () => true }, clock: () => NOW,
      env: { GROOMING_BOOKING_ENABLED: 'true' }, config: { auth: { enabled: true } } });
    const rows = [row(pets.Milo, ['pet-bathing'])];
    await expect(bare.service.book(actors.CUSTOMER, payload(rows, await totalOf(rows)), 'synthetic-key-address')).rejects
      .toMatchObject({ status: 409, code: 'FACILITY_ADDRESS_REQUIRED' });
  });
});

describe('booking', () => {
  test('IT-FE22-UC58-10 saves a Booked appointment, holds the selected slot and requires no deposit', async () => {
    await sitter(); await sitter();
    const rows = [row(pets.Milo, ['pet-bathing', 'nail-trimming']), row(pets.Bo, ['hair-trimming'])];
    const response = await bookFor(rows, { startAt: startOf('10:00') }).expect(201);
    const data = response.body.data;
    expect(data).toMatchObject({ code: 'GR-0001', status: 'BOOKED', depositRequired: false, shop: { address: ADDRESS, hotline: null },
      slot: { startAt: startOf('10:00'), localDate: TODAY, startLocalTime: '10:00' },
      pricing: { subtotalVnd: 110000 + 55000 + 200000, tierDiscountVnd: 0, totalVnd: 365000, currency: 'VND' } });
    expect(data.pets.map(item => [item.name, item.status, item.finalPriceVnd, item.durationMinutes]))
      .toEqual([['Milo', 'BOOKED', 165000, 75], ['Bơ', 'BOOKED', 200000, 90]]);
    expect(data.pets[0].services.map(item => [item.name, item.priceVnd, item.sizeLabel])).toEqual([['Tắm và vệ sinh thú cưng', 110000, 'chó 5–15 kg'], ['Cắt móng', 55000, 'chó 5–15 kg']]);
    const saved = await APPOINTMENTS().findById(data.id).lean();
    expect(saved).toMatchObject({ code: 'GR-0001', status: 'BOOKED', customerId: new mongoose.Types.ObjectId(actors.CUSTOMER.userId), version: 0 });
    expect(saved.pets.map(item => item.slotKeys)).toEqual([[keyOf('10:00'), keyOf('11:00')], [keyOf('10:00'), keyOf('11:00')]]);
    expect(saved.pets[0].answers).toEqual({ biteOrScratch: 'NO', skinCondition: 'NO' });
    expect(saved.slot.endAt).toEqual(at(TODAY, '11:30'));
    expect(saved.payment).toBeUndefined();
    expect(await held('10:00')).toBe(2);
    expect(await held('11:00')).toBe(2);
    expect(await held('12:00')).toBeUndefined();
    expect((await call('get', `/appointments/${data.id}`).expect(200)).body.data).toEqual(data);
  });

  test('a pet whose services run longer holds every slot it needs, a pet with a shorter plan holds fewer', async () => {
    await sitter(); await sitter();
    const rows = [row(pets.Milo, ['pet-bathing', 'hair-trimming']), row(pets.Muop, ['nail-trimming'])];
    await bookFor(rows).expect(201);
    expect([await held('09:00'), await held('10:00'), await held('11:00'), await held('12:00')]).toEqual([2, 1, 1, undefined]);
  });

  test('IT-FE22-UC58-03 calculates per-pet prices and tier discount before saving the appointment', async () => {
    await sitter(); await sitter();
    await db.collection('customer_tiers').insertOne({ _id: new mongoose.Types.ObjectId(actors.CUSTOMER.userId), tier: 'GOLD', asOf: new Date(NOW) });
    const first = (await bookFor([row(pets.Milo, ['pet-bathing'])]).expect(201)).body.data;
    expect(first.tier).toEqual({ code: 'GOLD', discountBps: 500, discountBlockedReason: null });
    expect(first.pricing).toMatchObject({ subtotalVnd: 110000, tierDiscountVnd: 5500, totalVnd: 104500 });
    const second = (await bookFor([row(pets.Bo, ['pet-bathing'])], { startAt: startOf('10:00') }).expect(201)).body.data;
    expect(second.code).toBe('GR-0002');
    expect((await APPOINTMENTS().findById(first.id).lean()).tier).toMatchObject({ code: 'GOLD', discountBps: 500 });
  });

  test('an overdue bill is stored as the reason for no discount', async () => {
    await sitter();
    await db.collection('customer_tiers').insertOne({ _id: new mongoose.Types.ObjectId(actors.CUSTOMER.userId), tier: 'GOLD', asOf: new Date(NOW) });
    await db.collection('bookings').insertOne({ customerId: new mongoose.Types.ObjectId(actors.CUSTOMER.userId), paymentState: 'OVERDUE' });
    const data = (await bookFor([row(pets.Milo, ['pet-bathing'])]).expect(201)).body.data;
    expect(data.tier).toEqual({ code: 'GOLD', discountBps: 0, discountBlockedReason: 'OVERDUE' });
    expect(data.pricing.tierDiscountVnd).toBe(0);
  });

  test('IT-FE22-UC58-09 refuses a stale price and returns the new total for confirmation', async () => {
    await sitter();
    const rows = [row(pets.Milo, ['pet-bathing'])];
    const response = await book(payload(rows, 99000)).expect(409);
    expect(response.body.error).toMatchObject({ code: 'GROOMING_PRICE_CHANGED', message: 'Giá vừa thay đổi. Vui lòng xem lại giá cuối trước khi xác nhận.',
      expectedTotalVnd: 99000, totalVnd: 110000 });
    expect(await APPOINTMENTS().countDocuments()).toBe(0);
    expect(await NO_SLOT_STORE().countDocuments({})).toBe(0);
  });

  test('a slot with no sitter on shift is refused as taken', async () => {
    await sitter();
    const response = await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('13:00') }).expect(409);
    expect(response.body.error).toMatchObject({ code: 'GROOMING_SLOT_TAKEN', startAt: startOf('13:00') });
    expect(await APPOINTMENTS().countDocuments()).toBe(0);
  });
});

describe('authoritative employee reservations', () => {
  test('generic legacy HOME availability does not imply a shop shift', async () => {
    await sitter({ windows: WINDOWS.map(({ workLocation: _location, ...window }) => window) });
    expect(await slotsOf(TODAY, { petId: String(pets.Milo._id), serviceIds: [sid('pet-bathing')] })).toEqual([]);
    const response = await bookFor([row(pets.Milo, ['pet-bathing'])]).expect(409);
    expect(response.body.error.code).toBe('GROOMING_SLOT_TAKEN');
  });
  test('different pets may use distinct employees with different service capabilities', async () => {
    const bathing = await sitter({ codes: ['pet-bathing'] }), nails = await sitter({ codes: ['nail-trimming'] });
    const response = await bookFor([row(pets.Milo, ['pet-bathing']), row(pets.Bo, ['nail-trimming'])]).expect(201);
    const saved = await APPOINTMENTS().findById(response.body.data.id).lean();
    expect(saved.pets.map(pet => String(pet.reservedSitterId))).toEqual([String(bathing), String(nails)]);
  });
  test('capability species, weight and traits are authoritative for each pet', async () => {
    const employeeId = await sitter();
    await db.collection('aisitterprofiles').updateOne({ userId: employeeId }, { $set: { species: ['CAT'] } });
    await bookFor([row(pets.Milo, ['pet-bathing'])]).expect(409);
    await db.collection('aisitterprofiles').updateOne({ userId: employeeId }, { $set: { species: ['DOG'], maxWeightKg: 5 } });
    await bookFor([row(pets.Milo, ['pet-bathing'])]).expect(409);
    await db.collection('aisitterprofiles').updateOne({ userId: employeeId }, { $set: { maxWeightKg: 150 } });
    await db.collection('aisitterprofiles').updateOne({ userId: employeeId }, { $unset: { maxWeightKg: '' } });
    await bookFor([row(pets.Milo, ['pet-bathing'])]).expect(409);
    await db.collection('aisitterprofiles').updateOne({ userId: employeeId }, { $set: { maxWeightKg: 150 } });
    await repository.models.Pet.collection.updateOne({ _id: pets.Milo._id }, { $set: { traits: ['SYNTHETIC_SPECIAL_CARE'] } });
    await bookFor([row(pets.Milo, ['pet-bathing'])]).expect(409);
    expect(await APPOINTMENTS().countDocuments()).toBe(0);
  });
  test('booking and removing a SHOP window serialize through the same employee guard', async () => {
    const employeeId = await sitter(), employee = createEmployeeScheduleRepository({ connection, clock: () => NOW, coverageAreas: [] });
    const input = payload([row(pets.Milo, ['pet-bathing'])], await totalOf([row(pets.Milo, ['pet-bathing'])]));
    const [reservation, update] = await Promise.allSettled([
      book(input).then(response => { if (response.status !== 201) throw new Error(response.body.error.code); return response; }),
      employee.availability.updateMine({ actor: { userId: String(employeeId), roles: ['PET_SITTER'], state: 'ACTIVE' }, command: {
        expectedVersion: 1, idempotencyKey: 'synthetic-remove-shop-window', zone: 'Asia/Ho_Chi_Minh', effectiveFrom: TODAY,
        workingWindows: []
      } })
    ]);
    expect([reservation, update].filter(result => result.status === 'fulfilled')).toHaveLength(1);
    if (reservation.status === 'fulfilled') {
      expect(update.reason.code).toBe('CONFIRMED_VISIT_CONFLICT');
      expect((await scheduling.EmployeeAvailability.findById(String(employeeId)).lean()).version).toBe(1);
    } else expect(await APPOINTMENTS().countDocuments()).toBe(0);
  });
  test('concurrent bookings of the same pet cannot reserve two different employees', async () => {
    await sitter(); await sitter();
    const rows = [row(pets.Milo, ['pet-bathing'])];
    const responses = await Promise.all([bookFor(rows), bookFor(rows)]);
    expect(responses.map(response => response.status).sort()).toEqual([201, 409]);
    expect(responses.find(response => response.status === 409).body.error.code).toBe('GROOMING_PET_ALREADY_BOOKED');
    expect(await APPOINTMENTS().countDocuments()).toBe(1);
  });
});

describe('slot holding', () => {
  test('IT-FE22-UC58-07 lets only one customer reserve the last place and returns MSG64 to the other', async () => {
    await sitter();
    const lu = await petOf('CUSTOMER2', 'Lu');
    const [a, b] = await Promise.all([
      bookFor([row(pets.Milo, ['pet-bathing'])]), bookFor([row(lu, ['pet-bathing'])], { role: 'CUSTOMER2' })
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect([a, b].find(response => response.status === 409).body.error).toMatchObject({ code: 'GROOMING_SLOT_TAKEN' });
    expect(await held('09:00')).toBe(1);
    expect(await APPOINTMENTS().countDocuments()).toBe(1);
    expect(await APPOINTMENTS().countDocuments({ 'requestReceipt.key': { $exists: true } })).toBe(1);
  });

  test('four customers racing for two places on a slot with no record yet: exactly two succeed', async () => {
    await sitter(); await sitter();
    const roles = ['CUSTOMER', 'CUSTOMER2', 'CUSTOMER3', 'CUSTOMER4'];
    const owned = [pets.Milo, ...await Promise.all(roles.slice(1).map(role => petOf(role, `Pet ${role}`)))];
    const responses = await Promise.all(roles.map((role, index) => bookFor([row(owned[index], ['pet-bathing'])], { role })));
    expect(responses.map(response => response.status).sort()).toEqual([201, 201, 409, 409]);
    expect(responses.filter(response => response.status === 409).every(response => response.body.error.code === 'GROOMING_SLOT_TAKEN')).toBe(true);
    expect(await held('09:00')).toBe(2);
    const codes = (await APPOINTMENTS().find().lean()).map(doc => doc.code).sort();
    expect(codes).toHaveLength(2);
    expect(new Set(codes).size).toBe(2);
  });

  test('an appointment with more pets than the capacity on a slot with no record is refused and leaves no record', async () => {
    await sitter();
    const response = await bookFor([row(pets.Milo, ['pet-bathing']), row(pets.Bo, ['pet-bathing'])]).expect(409);
    expect(response.body.error.code).toBe('GROOMING_SLOT_TAKEN');
    expect(await NO_SLOT_STORE().countDocuments({})).toBe(0);
    expect(await APPOINTMENTS().countDocuments()).toBe(0);
    // Sequence gaps are allowed; a failed reservation still creates no appointment.
    expect(await APPOINTMENTS().countDocuments()).toBe(0);
    await bookFor([row(pets.Milo, ['pet-bathing'])]).expect(201);
  });

  test('more pets than the capacity only in a later hour of a long plan is refused', async () => {
    await sitter(); await sitter();
    await bookFor([row(pets.Milo, ['pet-bathing', 'hair-trimming']), row(pets.Bo, ['nail-trimming'])]).expect(201);
    const other = await petOf('CUSTOMER2', 'Other pet');
    await bookFor([row(other, ['pet-bathing'])], { startAt: startOf('10:00'), role: 'CUSTOMER2' }).expect(201);
    const response = await bookFor([row(pets.Muop, ['pet-bathing', 'nail-trimming'])], { startAt: startOf('10:00') }).expect(409);
    expect(response.body.error.code).toBe('GROOMING_SLOT_TAKEN');
  });

  test('a slot that is full in a later hour leaves no place held in the earlier hours of the same appointment', async () => {
    await sitter();
    await bookFor([row(pets.Bo, ['pet-bathing'])], { startAt: startOf('11:00') }).expect(201);
    const response = await bookFor([row(pets.Milo, ['pet-bathing', 'hair-trimming'])]).expect(409);
    expect(response.body.error.code).toBe('GROOMING_SLOT_TAKEN');
    expect(await held('09:00')).toBeUndefined();
    expect(await held('11:00')).toBe(1);
    expect(await APPOINTMENTS().countDocuments()).toBe(1);
    expect(await APPOINTMENTS().countDocuments({ 'requestReceipt.key': { $exists: true } })).toBe(1);
  });

  test('a slot kept full by another appointment is shown as FULL and cannot be booked', async () => {
    await sitter();
    await bookFor([row(pets.Milo, ['pet-bathing'])]).expect(201);
    const slots = await slotsOf(TODAY, { petId: String(pets.Bo._id), serviceIds: [sid('pet-bathing')] });
    expect(times(slots).slice(0, 3)).toEqual(['09:00:F', '10:00:A', '11:00:A']);
    await bookFor([row(pets.Bo, ['pet-bathing'])]).expect(409);
    await bookFor([row(pets.Bo, ['pet-bathing'])], { startAt: startOf('10:00') }).expect(201);
  });
});

describe('Idempotency-Key', () => {
  test('the same key and content answers with the appointment already saved and holds nothing more', async () => {
    await sitter(); await sitter();
    const rows = [row(pets.Milo, ['pet-bathing'])], body = payload(rows, await totalOf(rows));
    const first = await book(body, 'synthetic-key-replay').expect(201);
    const again = await book(body, 'synthetic-key-replay').expect(201);
    expect(again.body.data).toEqual(first.body.data);
    expect(await held('09:00')).toBe(1);
    expect(await APPOINTMENTS().countDocuments()).toBe(1);
    expect((await groomingModels(connection).GroomingCounter.findById('appointment-code').lean()).value).toBe(1);
  });

  test('the same key with other content is a conflict, and the same content in another order is not', async () => {
    await sitter(); await sitter();
    const rows = [row(pets.Milo, ['pet-bathing', 'nail-trimming']), row(pets.Bo, ['pet-bathing'])];
    const body = payload(rows, await totalOf(rows));
    const first = await book(body, 'synthetic-key-content').expect(201);
    const reordered = { ...body, pets: [rows[1], { ...rows[0], serviceIds: [...rows[0].serviceIds].reverse() }] };
    expect((await book(reordered, 'synthetic-key-content').expect(201)).body.data.id).toBe(first.body.data.id);
    const other = [row(pets.Milo, ['pet-bathing'])];
    const response = await book(payload(other, await totalOf(other)), 'synthetic-key-content').expect(409);
    expect(response.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect(await APPOINTMENTS().countDocuments()).toBe(1);
  });

  test('two identical requests at the same moment save one appointment', async () => {
    await sitter(); await sitter();
    const rows = [row(pets.Milo, ['pet-bathing'])], body = payload(rows, await totalOf(rows));
    const [a, b] = await Promise.all([book(body, 'synthetic-key-twice'), book(body, 'synthetic-key-twice')]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body.data.id).toBe(b.body.data.id);
    expect(await APPOINTMENTS().countDocuments()).toBe(1);
    expect(await held('09:00')).toBe(1);
  });

  test('a key belongs to its customer: another customer using the same key books separately', async () => {
    await sitter(); await sitter();
    const lu = await petOf('CUSTOMER2', 'Lu');
    const mine = await bookFor([row(pets.Milo, ['pet-bathing'])], { key: 'synthetic-key-shared' }).expect(201);
    const theirs = await bookFor([row(lu, ['pet-bathing'])], { key: 'synthetic-key-shared', role: 'CUSTOMER2' }).expect(201);
    expect(theirs.body.data.id).not.toBe(mine.body.data.id);
  });
});

describe('a pet cannot have two overlapping appointments (Q6)', () => {
  test.each([['BOOKED', true], ['CHECKED_IN', true], ['NO_SHOW', false], ['HANDED_BACK_PAID', false], ['CLOSED_NO_CHARGE', false], ['CANCELLED', false]])(
    'an existing %s appointment of the pet blocks: %s', async (status, blocks) => {
      await sitter(); await sitter();
      await seed({ code: 'GR-0100', status, times: ['09:00'] });
      const response = await bookFor([row(pets.Milo, ['pet-bathing'])]);
      if (blocks) {
        expect(response.status).toBe(409);
        expect(response.body.error).toMatchObject({ code: 'GROOMING_PET_ALREADY_BOOKED', petId: String(pets.Milo._id), petName: 'Milo',
          message: 'Milo đã có lịch tại cửa hàng vào giờ này. Vui lòng chọn giờ khác.' });
        expect(await APPOINTMENTS().countDocuments()).toBe(1);
        expect(await NO_SLOT_STORE().countDocuments({})).toBe(0);
      } else {
        expect(response.status).toBe(201);
      }
    });

  test.each([['CANCELLED_NO_CHARGE', false], ['BOOKED', true], ['CHECKED_IN', true], ['IN_PROGRESS', true], ['READY', true], ['STOPPED', true]])(
    'a pet that is %s inside a Booked appointment blocks: %s', async (petStatus, blocks) => {
      await sitter(); await sitter();
      await seed({ code: 'GR-0101', petStatus, times: ['09:00'] });
      expect((await bookFor([row(pets.Milo, ['pet-bathing'])])).status).toBe(blocks ? 409 : 201);
    });

  test('only overlapping hours block: the hours before and after are free, a long plan blocks every hour it covers', async () => {
    await sitter(); await sitter();
    await seed({ code: 'GR-0102', times: ['10:00', '11:00'] });
    await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: START }).expect(201);
    await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('10:00') }).expect(409);
    await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('11:00') }).expect(409);
    await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('14:00') }).expect(201);
  });

  test('a plan that starts earlier but runs into an existing appointment overlaps too', async () => {
    await sitter(); await sitter();
    await seed({ code: 'GR-0105', times: ['10:00'] });
    const response = await bookFor([row(pets.Milo, ['pet-bathing', 'hair-trimming'])], { startAt: START });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('GROOMING_PET_ALREADY_BOOKED');
  });

  test('another pet, and the same pet on another day, do not block', async () => {
    await sitter(); await sitter();
    await seed({ code: 'GR-0103', petDoc: pets.Bo, times: ['09:00'] });
    await bookFor([row(pets.Milo, ['pet-bathing'])]).expect(201);
    await bookFor([row(pets.Bo, ['pet-bathing'])], { startAt: startOf('09:00', addDays(TODAY, 1)) }).expect(201);
    await bookFor([row(pets.Bo, ['pet-bathing'])]).expect(409);
  });

  test('one busy pet of several refuses the whole appointment and names that pet', async () => {
    await sitter(); await sitter();
    await seed({ code: 'GR-0104', petDoc: pets.Bo, times: ['09:00'] });
    const response = await bookFor([row(pets.Milo, ['pet-bathing']), row(pets.Bo, ['pet-bathing'])]);
    expect(response.status).toBe(409);
    expect(response.body.error).toMatchObject({ code: 'GROOMING_PET_ALREADY_BOOKED', petName: 'Bơ' });
    expect(await NO_SLOT_STORE().countDocuments({})).toBe(0);
  });

  test('IT-FE22-UC58-08 prevents two overlapping appointments for the same pet', async () => {
    await sitter(); await sitter();
    const rows = [row(pets.Milo, ['pet-bathing'])], body = payload(rows, await totalOf(rows));
    const responses = await Promise.all([book(body, 'synthetic-key-one'), book(body, 'synthetic-key-two')]);
    expect(responses.map(response => response.status).sort()).toEqual([201, 409]);
    expect(responses.find(response => response.status === 409).body.error.code).toBe('GROOMING_PET_ALREADY_BOOKED');
    expect(await APPOINTMENTS().countDocuments()).toBe(1);
    expect(await held('09:00')).toBe(1);
  });
});

describe('reading appointments', () => {
  const mine = more => ({ customerId: new mongoose.Types.ObjectId(actors.CUSTOMER.userId), ...more });

  test('lists only the own appointments, latest slot first, with paging and a status filter', async () => {
    await seed({ code: 'GR-0201', times: ['10:00'], more: mine() });
    await seed({ code: 'GR-0202', times: ['11:00'], petDoc: pets.Bo, status: 'NO_SHOW', more: mine() });
    await seed({ code: 'GR-0203', times: ['14:00'], petDoc: pets.Muop, more: mine() });
    await seed({ code: 'GR-0299', times: ['15:00'], petDoc: pets.Muop });
    const all = (await call('get', '/appointments').expect(200)).body.data;
    expect(all).toMatchObject({ page: 1, limit: 20, total: 3 });
    expect(all.items.map(item => item.code)).toEqual(['GR-0203', 'GR-0202', 'GR-0201']);
    const second = (await call('get', '/appointments?page=2&limit=2').expect(200)).body.data;
    expect([second.total, second.items.map(item => item.code)]).toEqual([3, ['GR-0201']]);
    expect((await call('get', '/appointments?status=NO_SHOW').expect(200)).body.data.items.map(item => item.code)).toEqual(['GR-0202']);
    expect((await call('get', '/appointments', 'CUSTOMER2').expect(200)).body.data).toMatchObject({ total: 0, items: [] });
  });

  test('reads one own appointment and answers 404 for another customer appointment, an unknown id and a malformed id', async () => {
    const own = await seed({ code: 'GR-0201', more: mine() });
    const other = await seed({ code: 'GR-0202', petDoc: pets.Bo });
    expect((await call('get', `/appointments/${own._id}`).expect(200)).body.data).toMatchObject({ id: String(own._id), code: 'GR-0201', status: 'BOOKED' });
    for (const id of [other._id, oid(), 'not-an-id', '123']) expect((await call('get', `/appointments/${id}`)).status).toBe(404);
    expect((await call('get', `/appointments/${own._id}`, 'CUSTOMER2')).status).toBe(404);
    expect((await call('get', `/appointments/${other._id}`)).body.error.code).toBe('RESOURCE_NOT_FOUND');
  });

  test('refuses an unknown query field, a bad page and an unknown status', async () => {
    for (const query of ['foo=1', 'page=0', 'limit=51', 'status=PAID', 'status=', 'upcoming=yes']) expect((await call('get', `/appointments?${query}`)).status).toBe(422);
  });

  test('lists upcoming BOOKED appointments earliest first with serverNow when upcoming=true', async () => {
    await seed({ code: 'GR-0210', times: ['14:00'], more: mine() });
    await seed({ code: 'GR-0211', times: ['10:00'], petDoc: pets.Bo, more: mine() });
    await seed({ code: 'GR-0212', times: ['11:00'], petDoc: pets.Muop, status: 'CANCELLED', more: mine() });
    await seed({ code: 'GR-0213', times: ['15:00'], petDoc: pets.Muop, status: 'CHECKED_IN', more: mine() });
    await seed({ code: 'GR-0214', times: ['07:00'], petDoc: pets.Bo, more: mine() });
    const upcoming = (await call('get', '/appointments?upcoming=true').expect(200)).body.data;
    expect(upcoming.serverNow).toBe(new Date(NOW).toISOString());
    expect(upcoming.items.map(item => item.code)).toEqual(['GR-0211', 'GR-0210']);
  });

  test('does not show internal check-in, work, staff or payment fields to the customer', async () => {
    const saved = await seed({ code: 'GR-0201', more: mine({ checkIn: { at: new Date(NOW), byStaffId: oid() }, payment: { tipVnd: 5000, method: 'CASH' }, version: 3 }) });
    await APPOINTMENTS().updateOne({ _id: saved._id }, { $set: { 'pets.0.checkInCondition': 'Gãi nhiều', 'pets.0.assignedSitterId': oid(), 'pets.0.confirmedDifficulty': 'HARD' } });
    const text = JSON.stringify((await call('get', `/appointments/${saved._id}`).expect(200)).body.data);
    for (const hidden of ['checkIn', 'Gãi nhiều', 'assignedSitterId', 'confirmedDifficulty', 'payment', 'tipVnd', 'byStaffId', 'version', 'slotKeys', 'customerId']) {
      expect(text).not.toContain(hidden);
    }
  });
});

test('IT-FE22-UC58-04 rejects a new appointment while a handed-back appointment has an outstanding balance', async () => {
  await sitter();
  const rows = [row(pets.Milo, ['pet-bathing'])];
  const quote = await totalOf(rows);
  const debt = await seed({
    code: 'GR-0300',
    status: 'HANDED_BACK_PAID',
    more: {
      customerId: new mongoose.Types.ObjectId(actors.CUSTOMER.userId),
      handedBackAt: new Date(NOW - DAY)
    }
  });

  const denied = await book(payload(rows, quote)).expect(409);
  expect(denied.body.error).toMatchObject({
    code: 'GROOMING_PAYMENT_OUTSTANDING', message: expect.stringContaining('MSG21')
  });
  expect(await APPOINTMENTS().countDocuments()).toBe(1);
  expect(await APPOINTMENTS().findById(debt._id).lean()).toMatchObject({
    status: 'HANDED_BACK_PAID', handedBackAt: new Date(NOW - DAY)
  });
});

describe('UC-60 Hand Back Pet and Take Payment (R3 22.2.2, GBR-11, GBR-40, GBR-51, GBR-53)', () => {
  const registerSitterActor = sitterId => {
    const key = `SITTER_UC60_${String(sitterId)}`;
    dynamicActors.set(key, { userId: String(sitterId), roles: ['PET_SITTER'], state: 'ACTIVE' });
    return key;
  };
  let uc60PhotoSeq = 1;
  async function seedUc60Photo(ownerUserId = actors.STAFF.userId) {
    const id = String(uc60PhotoSeq++).padStart(64, 'b');
    const body = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await db.collection('privateimages').insertOne({
      _id: id,
      ownerId: new mongoose.Types.ObjectId(ownerUserId),
      inputDigest: 'synthetic-uc60-digest',
      storageRef: `private-images/${id}`,
      contentType: 'image/png',
      contentDigest: 'synthetic-uc60-content-digest',
      byteLength: body.length,
      state: 'READY'
    });
    photoBytesStore.set(id, { id, body, contentType: 'image/png' });
    return id;
  }

  async function seedCheckedInAppointment({
    petRows = [row(pets.Milo, ['pet-bathing'])],
    startTime = '09:00',
    surchargeRuleCode = null,
    pickupFeeVnd = 0,
    counterPrepaid = false
  } = {}) {
    const sitters = [];
    for (let i = 0; i < petRows.length; i++) sitters.push(await sitter());
    const booked = (await bookFor(petRows, { startAt: startOf(startTime) }).expect(201)).body.data;
    const raw = await db.collection('groomingappointments').findOne({ _id: new mongoose.Types.ObjectId(booked.id) });

    const setFields = {};
    if (pickupFeeVnd > 0) {
      setFields.pickup = {
        addressId: oid(),
        addressLabel: 'Nhà riêng',
        addressText: '128 Kim Mã, Ba Đình, Hà Nội',
        distanceMeters: 2500,
        tier: { fromKm: 0, toKm: 5 },
        feeVnd: pickupFeeVnd,
        policyVersion: 1,
        pickedUpAt: new Date(currentNow - 15 * 60000)
      };
      setFields['pricing.pickupFeeVnd'] = pickupFeeVnd;
      setFields['pricing.totalVnd'] = raw.pricing.totalVnd + pickupFeeVnd;
    }
    if (counterPrepaid) {
      const totalPaid = (setFields['pricing.totalVnd'] ?? raw.pricing.totalVnd);
      setFields.createdChannel = 'COUNTER';
      setFields.counterPaymentState = 'PAID';
      setFields.prepaid = {
        receiptId: `counter-rcpt-${booked.code}`,
        amountVnd: totalPaid,
        method: 'COUNTER_CASH',
        receivedBy: new mongoose.Types.ObjectId(actors.STAFF.userId),
        paidAt: new Date(currentNow - HOUR)
      };
      setFields.payment = {
        method: 'CASH',
        amountVnd: totalPaid,
        paidAt: new Date(currentNow - HOUR),
        receivedBy: new mongoose.Types.ObjectId(actors.STAFF.userId)
      };
    }
    if (Object.keys(setFields).length) {
      await db.collection('groomingappointments').updateOne({ _id: raw._id }, { $set: setFields });
    }

    const refreshed = await db.collection('groomingappointments').findOne({ _id: raw._id });
    const checkInPets = [];
    for (let idx = 0; idx < refreshed.pets.length; idx++) {
      const pet = refreshed.pets[idx];
      const photoId = await seedUc60Photo();
      checkInPets.push({
        petId: String(pet._id),
        photoIds: [photoId],
        condition: 'Lông bình thường, hợp tác.',
        sitterId: String(sitters[idx]),
        ...(surchargeRuleCode && idx === 0 ? { surchargeRuleCode, surchargeConsent: true } : {})
      });
    }
    await call('post', `/staff/appointments/${booked.id}/check-in`, 'STAFF')
      .send({ expectedVersion: refreshed.version ?? 0, pets: checkInPets })
      .expect(200);

    const checkedIn = await db.collection('groomingappointments').findOne({ _id: raw._id });
    return {
      id: booked.id,
      code: booked.code,
      doc: checkedIn,
      sitters,
      sitterActors: sitters.map(registerSitterActor)
    };
  }

  async function readyUc60(ctx) {
    const petId = String(ctx.doc.pets[0]._id);
    await call('post', `/sitter/appointments/${ctx.id}/pets/${petId}/start`, ctx.sitterActors[0]).send({ expectedVersion: 1 }).expect(200);
    await call('post', `/sitter/appointments/${ctx.id}/pets/${petId}/ready`, ctx.sitterActors[0]).send({ expectedVersion: 2 }).expect(200);
    return (await call('get', `/staff/appointments/${ctx.id}/hand-back-summary`, 'STAFF').expect(200)).body.data;
  }

  const uc60PaidPayload = (qr, reference) => ({ code: '00', success: true, data: {
    orderCode: Number(qr.orderCode), amount: qr.amountVnd, currency: 'VND', code: '00', reference,
    transactionDateTime: new Date(currentNow).toISOString()
  } });

  test('IT-FE22-UC60-19: Staff cancels a pending VietQR with version and CSRF; Customer is forbidden', async () => {
    const ctx = await seedCheckedInAppointment({ counterPrepaid: true });
    const ready = await readyUc60(ctx);
    const qr = (await call('post', `/staff/appointments/${ctx.id}/payments/vietqr`, 'STAFF')
      .set('Idempotency-Key', 'uc60-cancel-tip-only').send({ expectedVersion: ready.version, amountVnd: 0, tipVnd: 50000 }).expect(200)).body.data;
    const summary = (await call('get', `/staff/appointments/${ctx.id}/hand-back-summary`, 'STAFF').expect(200)).body.data;
    const path = `/staff/appointments/${ctx.id}/payments/vietqr/cancel`;
    await call('post', path, 'CUSTOMER').send({ expectedVersion: summary.version }).expect(403);
    await call('post', path, 'STAFF', false).send({ expectedVersion: summary.version }).expect(403);
    await call('post', path, 'STAFF').send({}).expect(422);
    await call('post', path, 'STAFF').send({ expectedVersion: summary.version }).expect(200);
    const intent = await db.collection('paymentintents').findOne({ _id: new mongoose.Types.ObjectId(qr.intentId) });
    expect(intent).toMatchObject({ state: 'CANCELLED', cancelReason: 'STAFF_CANCELLED' });
    const after = (await call('get', `/staff/appointments/${ctx.id}/hand-back-summary`, 'STAFF').expect(200)).body.data;
    expect(after.hasPendingVietQr).toBe(false);
    await call('post', `/staff/appointments/${ctx.id}/hand-back-complete`, 'STAFF')
      .send({ expectedVersion: after.version, handedBackPetIds: [String(ctx.doc.pets[0]._id)] }).expect(200);
  });

  test.each(['CASH', 'VIETQR'])('IT-FE22-UC60-13: counter prepaid without surcharge collects only tip via %s and then closes', async method => {
    const ctx = await seedCheckedInAppointment({ counterPrepaid: true });
    const summary = await readyUc60(ctx);
    expect(summary).toMatchObject({ canTakePayment: false, canTakeTipOnly: true, hasPendingVietQr: false,
      payable: { remainingDueVnd: 0, readyPetCount: 1 } });
    if (method === 'CASH') {
      const collected = (await call('post', `/staff/appointments/${ctx.id}/payments/cash`, 'STAFF')
        .send({ expectedVersion: summary.version, amountVnd: 0, tipVnd: 50000, cashGivenVnd: 50000 }).expect(200)).body.data;
      expect(collected).toMatchObject({ amountVnd: 0, tipVnd: 50000, messageCode: 'MSG139' });
      expect(collected.message).toContain('50');
    } else {
      const qr = (await call('post', `/staff/appointments/${ctx.id}/payments/vietqr`, 'STAFF')
        .set('Idempotency-Key', 'uc60-only-tip').send({ expectedVersion: summary.version, amountVnd: 0, tipVnd: 50000 }).expect(200)).body.data;
      expect(payosLinkRequests[0].amount).toBe(50000);
      expect(qr).toMatchObject({ amountVnd: 50000, billAmountVnd: 0, tipVnd: 50000 });
      expect(qr).not.toHaveProperty('tipSitterId');
      const pending = (await call('get', `/staff/appointments/${ctx.id}/hand-back-summary`, 'STAFF').expect(200)).body.data;
      expect(pending.hasPendingVietQr).toBe(true);
      const payload = uc60PaidPayload(qr, 'UC60-TIP-ONLY');
      await activePayosWebhook.handleWebhook(payload);
      await activePayosWebhook.handleWebhook(payload);
    }
    const stored = await db.collection('groomingappointments').findOne({ _id: ctx.doc._id });
    expect(stored.status).toBe('CHECKED_IN');
    expect(stored.shopPayments).toHaveLength(1);
    expect(stored.shopPayments[0]).toMatchObject({ amountVnd: 0, tipVnd: 50000 });
    expect(stored.tips).toHaveLength(1);
    expect(stored.tips[0]).not.toHaveProperty('sitterId');
    const summaryAfter = (await call('get', `/staff/appointments/${ctx.id}/hand-back-summary`, 'STAFF').expect(200)).body.data;
    expect(summaryAfter.tips[0]).toMatchObject({ amountVnd: 50000, paymentId: stored.shopPayments[0].paymentId });
    expect(summaryAfter.tips[0]).not.toHaveProperty('sitterName');
    const closed = await call('post', `/staff/appointments/${ctx.id}/hand-back-complete`, 'STAFF')
      .send({ expectedVersion: stored.version, handedBackPetIds: [String(ctx.doc.pets[0]._id)] }).expect(200);
    expect(closed.body.data.status).toBe('HANDED_BACK_PAID');
    await call('post', `/staff/appointments/${ctx.id}/payments/cash`, 'STAFF')
      .send({ expectedVersion: closed.body.data.version, amountVnd: 0, tipVnd: 10000, cashGivenVnd: 10000 }).expect(409);
    await call('post', `/staff/appointments/${ctx.id}/payments/vietqr`, 'STAFF')
      .set('Idempotency-Key', 'uc60-closed-tip').send({ tipVnd: 10000 }).expect(409);
  });

  test('IT-FE22-UC60-14: fully prepaid without tip creates no payment; removed recipient and missing cash version return 422', async () => {
    const ctx = await seedCheckedInAppointment({ counterPrepaid: true });
    const summary = await readyUc60(ctx);
    await call('post', `/staff/appointments/${ctx.id}/payments/cash`, 'STAFF')
      .send({ expectedVersion: summary.version, amountVnd: 0, cashGivenVnd: 0, tipVnd: 0 }).expect(409);
    await call('post', `/staff/appointments/${ctx.id}/payments/vietqr`, 'STAFF')
      .set('Idempotency-Key', 'uc60-zero-no-tip').send({ amountVnd: 0, tipVnd: 0 }).expect(409);
    for (const method of ['cash', 'vietqr']) {
      await call('post', `/staff/appointments/${ctx.id}/payments/${method}`, 'STAFF')
        .set('Idempotency-Key', `uc60-invalid-${method}`)
        .send({ expectedVersion: summary.version, ...(method === 'cash' ? { cashGivenVnd: 50000 } : {}),
          tipVnd: 50000, tipSitterId: String(ctx.sitters[0]) }).expect(422);
    }
    const missing = await call('post', `/staff/appointments/${ctx.id}/payments/cash`, 'STAFF')
      .send({ cashGivenVnd: 50000, tipVnd: 50000 }).expect(422);
    expect(missing.body.error).toMatchObject({ code: 'VALIDATION_FAILED', field: 'expectedVersion' });
    const stored = await db.collection('groomingappointments').findOne({ _id: ctx.doc._id });
    expect(stored.shopPayments ?? []).toHaveLength(0);
    expect(await db.collection('paymentintents').countDocuments()).toBe(0);
    await call('post', `/staff/appointments/${ctx.id}/hand-back-complete`, 'STAFF')
      .send({ expectedVersion: summary.version, handedBackPetIds: [String(ctx.doc.pets[0]._id)] }).expect(200);
  });

  test('IT-FE22-UC60-15: partial collection before hand-back and debt settlement each retain their own tip without adding debt', async () => {
    const ctx = await seedCheckedInAppointment();
    const summary = await readyUc60(ctx);
    for (const method of ['cash', 'vietqr']) {
      await call('post', `/staff/appointments/${ctx.id}/payments/${method}`, 'STAFF')
        .set('Idempotency-Key', `uc60-debt-zero-${method}`)
        .send({ expectedVersion: summary.version, amountVnd: 0, tipVnd: 20000,
          ...(method === 'cash' ? { cashGivenVnd: 20000 } : {}) }).expect(422);
    }
    const first = (await call('post', `/staff/appointments/${ctx.id}/payments/cash`, 'STAFF')
      .send({ expectedVersion: summary.version, amountVnd: 50000, tipVnd: 20000, cashGivenVnd: 70000 }).expect(200)).body.data;
    const unpaid = (await call('post', `/staff/appointments/${ctx.id}/hand-back-unpaid`, 'STAFF')
      .send({ expectedVersion: first.version, reason: 'Khách trả sau', handedBackPetIds: [String(ctx.doc.pets[0]._id)] }).expect(200)).body.data;
    expect(unpaid.outstandingAmountVnd).toBe(summary.payable.remainingDueVnd - 50000);
    const second = (await call('post', `/staff/appointments/${ctx.id}/payments/cash`, 'STAFF')
      .send({ expectedVersion: unpaid.version, tipVnd: 30000, cashGivenVnd: unpaid.outstandingAmountVnd + 30000 }).expect(200)).body.data;
    expect(second).toMatchObject({ status: 'HANDED_BACK_PAID', payable: { tipVnd: 50000, remainingDueVnd: 0 } });
    const stored = await db.collection('groomingappointments').findOne({ _id: ctx.doc._id });
    expect(stored.outstandingAmountVnd).toBe(0);
    expect(stored.shopPayments.map(payment => payment.tipVnd)).toEqual([20000, 30000]);
  });

  test.each(['complete', 'unpaid'])('IT-FE22-UC60-16: %s closing cancels pending QR; late transfer refunded once; new debt QR settles', async mode => {
    const ctx = await seedCheckedInAppointment({ counterPrepaid: mode === 'complete' });
    await readyUc60(ctx);
    const qr = (await call('post', `/staff/appointments/${ctx.id}/payments/vietqr`, 'STAFF')
      .set('Idempotency-Key', `uc60-close-${mode}`).send({ tipVnd: 50000 }).expect(200)).body.data;
    const closed = (await call('post', `/staff/appointments/${ctx.id}/hand-back-${mode}`, 'STAFF')
      .send({ expectedVersion: qr.version, handedBackPetIds: [String(ctx.doc.pets[0]._id)],
        ...(mode === 'unpaid' ? { reason: 'Khách hẹn trả sau' } : {}) }).expect(200)).body.data;
    expect(await db.collection('paymentintents').findOne({ providerReference: qr.orderCode }))
      .toMatchObject({ state: 'CANCELLED', cancelReason: 'APPOINTMENT_CLOSED' });
    const before = await db.collection('groomingappointments').findOne({ _id: ctx.doc._id });
    const payload = uc60PaidPayload(qr, `UC60-LATE-CLOSED-${mode}`);
    await activePayosWebhook.handleWebhook(payload);
    await activePayosWebhook.handleWebhook(payload);
    expect(await db.collection('groomingappointments').findOne({ _id: ctx.doc._id })).toEqual(before);
    expect(await db.collection('payments').countDocuments({ groomingAppointmentId: ctx.doc._id, state: 'RECONCILIATION_REQUIRED' })).toBe(1);
    const refunds = await db.collection('refunds').find({ appointmentId: ctx.doc._id, sourceType: 'PAYOS_LATE_PAYMENT' }).toArray();
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({ amountVnd: qr.amountVnd, reason: expect.stringContaining('đã đóng') });
    if (mode === 'unpaid') {
      const fresh = (await call('post', `/staff/appointments/${ctx.id}/payments/vietqr`, 'STAFF')
        .set('Idempotency-Key', 'uc60-new-debt-qr').send({ expectedVersion: closed.version, tipVnd: 30000 }).expect(200)).body.data;
      await activePayosWebhook.handleWebhook(uc60PaidPayload(fresh, 'UC60-NEW-DEBT-PAID'));
      expect(await db.collection('groomingappointments').findOne({ _id: ctx.doc._id }))
        .toMatchObject({ status: 'HANDED_BACK_PAID', outstandingAmountVnd: 0, tips: [{ amountVnd: 30000 }] });
    }
  });

  test('IT-FE22-UC60-17: Staff cancellation finishing the last pet emits one shared pickup notification; all-cancelled emits none', async () => {
    const ctx = await seedCheckedInAppointment({ petRows: [row(pets.Milo, ['pet-bathing']), row(pets.Bo, ['pet-bathing'])] });
    const firstId = String(ctx.doc.pets[0]._id), lastId = String(ctx.doc.pets[1]._id);
    await call('post', `/sitter/appointments/${ctx.id}/pets/${firstId}/start`, ctx.sitterActors[0]).send({ expectedVersion: 1 }).expect(200);
    await call('post', `/sitter/appointments/${ctx.id}/pets/${firstId}/ready`, ctx.sitterActors[0]).send({ expectedVersion: 2 }).expect(200);
    await db.collection('groomingappointments').updateOne({ _id: ctx.doc._id }, { $unset: { 'pets.1.assignedSitterId': '' } });
    const cancelled = (await call('post', `/staff/appointments/${ctx.id}/pets/${lastId}/cancel`, 'STAFF')
      .send({ expectedVersion: 3, customerContacted: true, reason: 'Khách đồng ý hủy bé cuối' }).expect(200)).body.data;
    expect(cancelled.appointmentCancelled).toBe(false);
    const notifications = await db.collection('notifications').find({ eventId: `grooming-ready-for-pickup:${ctx.id}` }).toArray();
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({ eventType: 'GroomingReadyForPickup', recipientId: actors.CUSTOMER.userId,
      deepLink: '/account/bookings' });
    await call('post', `/sitter/appointments/${ctx.id}/pets/${firstId}/ready`, ctx.sitterActors[0])
      .send({ expectedVersion: cancelled.version }).expect(409);
    expect(await db.collection('notifications').countDocuments({ eventId: `grooming-ready-for-pickup:${ctx.id}` })).toBe(1);
    const other = await seedCheckedInAppointment({ petRows: [row(pets.Muop, ['pet-bathing'])], startTime: '14:00' });
    await db.collection('groomingappointments').updateOne({ _id: other.doc._id }, { $unset: { 'pets.0.assignedSitterId': '' } });
    await call('post', `/staff/appointments/${other.id}/pets/${String(other.doc.pets[0]._id)}/cancel`, 'STAFF')
      .send({ expectedVersion: 1, customerContacted: true, reason: 'Khách hủy toàn bộ' }).expect(200);
    expect(await db.collection('notifications').countDocuments({ eventId: `grooming-ready-for-pickup:${other.id}` })).toBe(0);
  });

  test('IT-FE22-UC60-18: legacy intent and tip recipients stay readable through summary without exposing recipient fields', async () => {
    const ctx = await seedCheckedInAppointment();
    await readyUc60(ctx);
    const qr = (await call('post', `/staff/appointments/${ctx.id}/payments/vietqr`, 'STAFF')
      .set('Idempotency-Key', 'uc60-legacy-intent').send({ tipVnd: 50000 }).expect(200)).body.data;
    await db.collection('paymentintents').updateOne({ providerReference: qr.orderCode }, { $set: { tipSitterId: ctx.sitters[0] } });
    await activePayosWebhook.handleWebhook(uc60PaidPayload(qr, 'UC60-LEGACY-TIP'));
    const stored = await db.collection('groomingappointments').findOne({ _id: ctx.doc._id });
    expect(stored.tips[0].sitterId).toEqual(ctx.sitters[0]);
    const summary = (await call('get', `/staff/appointments/${ctx.id}/hand-back-summary`, 'STAFF').expect(200)).body.data;
    expect(summary.tips[0]).toMatchObject({ amountVnd: 50000, paymentId: stored.shopPayments[0].paymentId });
    expect(summary.tips[0]).not.toHaveProperty('sitterId');
    expect(summary.tips[0]).not.toHaveProperty('sitterName');
    expect(summary.activeVietQr).not.toHaveProperty('tipSitterId');
  });

  async function groomingTierSpend(daysLater) {
    const job = createCustomerTierService({ repository: createMongoCustomerTierRepository(connection),
      clock: () => NOW + daysLater * DAY });
    const result = await job.run();
    expect(result.status).toBe('COMPLETED');
    const row = await db.collection(CUSTOMER_TIER_COLLECTIONS.results).findOne({ runId: result.day,
      customerId: new mongoose.Types.ObjectId(actors.CUSTOMER.userId) });
    expect(row?.incomplete).toBe(false);
    return row.totalVnd;
  }

  test.each([['CASH', 1], ['VIETQR', 2]])('TN-JOB05-01 counts the UC-60 service and excludes tip after real %s collection', async (method, jobDay) => {
    const ctx = await seedCheckedInAppointment({ petRows: [row(pets.Bo, ['pet-bathing', 'hair-trimming'])] });
    const petId = String(ctx.doc.pets[0]._id);
    await call('post', `/sitter/appointments/${ctx.id}/pets/${petId}/start`, ctx.sitterActors[0]).send({ expectedVersion: 1 }).expect(200);
    await call('post', `/sitter/appointments/${ctx.id}/pets/${petId}/ready`, ctx.sitterActors[0]).send({ expectedVersion: 2 }).expect(200);
    const summary = (await call('get', `/staff/appointments/${ctx.id}/hand-back-summary`, 'STAFF').expect(200)).body.data;
    expect(summary.payable.remainingDueVnd).toBe(300_000);

    const tip = { tipVnd: 50_000 };
    if (method === 'CASH') {
      await call('post', `/staff/appointments/${ctx.id}/payments/cash`, 'STAFF')
        .send({ expectedVersion: 3, amountVnd: 300_000, cashGivenVnd: 350_000, ...tip }).expect(200);
    } else {
      const qr = (await call('post', `/staff/appointments/${ctx.id}/payments/vietqr`, 'STAFF')
        .set('Idempotency-Key', 'uc60-job05-vietqr-tip').send({ expectedVersion: 3, ...tip }).expect(200)).body.data;
      expect(qr).toMatchObject({ amountVnd: 350_000, billAmountVnd: 300_000, tipVnd: 50_000 });
      const settled = await activePayosWebhook.handleWebhook({ data: { orderCode: Number(qr.orderCode),
        amount: 350_000, currency: 'VND', code: '00', reference: 'TX-UC60-JOB05-TIP',
        paymentLinkId: `plink-${qr.orderCode}`, transactionDateTime: `${TODAY} 10:05:00` } });
      expect(settled.status).toBe('PAYMENT_VERIFIED');
    }

    const stored = await db.collection('groomingappointments').findOne({ _id: ctx.doc._id });
    const receipt = { method, amountVnd: 300_000, tipVnd: 50_000, paidAt: expect.any(Date) };
    expect(stored.payment).toMatchObject(receipt);
    expect(stored.shopPayments).toMatchObject([receipt]);
    expect(stored.tips).toMatchObject([{ method, amountVnd: 50_000 }]);
    expect(await groomingTierSpend(jobDay)).toBe(300_000);
  });

  test('TN-JOB05-01 counts actual UC-96 counter prepayment and an agreed UC-60 surcharge once', async () => {
    await startApp({ counterBooking: true });
    const sitterId = await sitter();
    const sitterActor = registerSitterActor(sitterId);
    const postCounter = path => request(base).post(`/api/v1/counter-bookings${path}`)
      .set('x-test-role', 'ADMIN').set('Origin', base).set('X-CSRF-Token', 'synthetic-csrf');
    const ownerPetId = String(pets.Bo._id);
    const { publicPolicyVersionModel } = await import('../../src/models/public-policy-version.model.js');
    const PolicyVersion = publicPolicyVersionModel(connection);
    await PolicyVersion.createCollection().catch(() => {});
    await PolicyVersion.updateOne(
      { slug: 'booking', versionId: 'synthetic-counter-policy-v1' },
      { $setOnInsert: {
        slug: 'booking', versionId: 'synthetic-counter-policy-v1', status: 'APPROVED',
        title: 'Synthetic responsibility policy', purpose: 'Synthetic fixture',
        effectiveAt: new Date(currentNow - 86400000), approvedAt: new Date(currentNow - 86400000),
        approvedBy: 'synthetic', sourceRef: 'synthetic-counter-fixture', contentHash: 'synthetic-hash-v1', sections: []
      } },
      { upsert: true }
    );
    const preview = (await postCounter('/previews').send({
      customerId: actors.CUSTOMER.userId, date: TODAY, slot: '10:00', paymentMethod: 'COUNTER_CASH',
      lines: [{ serviceId: sid('hair-trimming'), location: 'FACILITY', petIds: [ownerPetId] }],
      pickup: { enabled: false }, answers: [{ petId: ownerPetId, biteOrScratch: 'NO', skinCondition: 'NO' }]
    }).expect(200)).body.data;
    expect(preview.totalVnd).toBe(200_000);
    expect(preview.responsibilityPolicy).toMatchObject({
      versionId: 'synthetic-counter-policy-v1', contentHash: 'synthetic-hash-v1'
    });
    const checkout = (await postCounter('').set('Idempotency-Key', 'uc96-job05-spa-prepayment')
      .send({
        previewId: preview.previewId,
        acceptResponsibilityPolicy: true,
        responsibilityPolicyVersionId: preview.responsibilityPolicy.versionId,
        responsibilityPolicyContentHash: preview.responsibilityPolicy.contentHash
      }).expect(201)).body.data;
    expect(checkout).toMatchObject({ status: 'PAID', paid: true, totalVnd: 200_000, groomingAmountVnd: 200_000 });
    const filter = { _id: new mongoose.Types.ObjectId(checkout.appointmentId) };
    const prepaid = await db.collection('groomingappointments').findOne(filter);
    expect(prepaid).toMatchObject({ createdChannel: 'COUNTER', counterCheckoutId: checkout.receiptId,
      prepaid: { amountVnd: 200_000, method: 'COUNTER_CASH' }, payment: { amountVnd: 200_000 } });
    expect(prepaid.shopPayments ?? []).toHaveLength(0);

    currentNow = +at(TODAY, '10:00');
    const petId = String(prepaid.pets[0]._id), appointment = `/appointments/${checkout.appointmentId}`;
    const checkIn = (await call('post', `/staff${appointment}/check-in`, 'STAFF').send({ expectedVersion: prepaid.version,
      pets: [{ petId, photoIds: [await seedUc60Photo()], condition: 'Bé sợ người lạ khi vào cửa hàng.',
        sitterId: String(sitterId), surchargeRuleCode: 'stranger-fear', surchargeConsent: true }] }).expect(200)).body.data;
    const started = (await call('post', `/sitter${appointment}/pets/${petId}/start`, sitterActor)
      .send({ expectedVersion: checkIn.version }).expect(200)).body.data;
    await call('post', `/sitter${appointment}/pets/${petId}/ready`, sitterActor)
      .send({ expectedVersion: started.version }).expect(200);
    const summary = (await call('get', `/staff${appointment}/hand-back-summary`, 'STAFF').expect(200)).body.data;
    expect(summary.payable).toMatchObject({ serviceSubtotalVnd: 200_000, surchargeVnd: 50_000,
      prepaidAppliedVnd: 200_000, paidVnd: 0, remainingDueVnd: 50_000 });

    const cash = (await call('post', `/staff${appointment}/payments/cash`, 'STAFF').send({ expectedVersion: summary.version,
      amountVnd: 50_000, cashGivenVnd: 70_000, tipVnd: 20_000 }).expect(200)).body.data;
    const handedBack = (await call('post', `/staff${appointment}/pets/${petId}/hand-back`, 'STAFF')
      .send({ handedBack: true, expectedVersion: cash.version }).expect(200)).body.data;
    await call('post', `/staff${appointment}/hand-back-complete`, 'STAFF')
      .send({ expectedVersion: handedBack.version }).expect(200);

    const settled = await db.collection('groomingappointments').findOne(filter);
    expect(settled).toMatchObject({ status: 'HANDED_BACK_PAID', prepaid: { amountVnd: 200_000 },
      payment: { amountVnd: 250_000, tipVnd: 20_000 },
      shopPayments: [{ method: 'CASH', amountVnd: 50_000, tipVnd: 20_000 }] });
    expect(await groomingTierSpend(5)).toBe(250_000);
  });

  test('IT-FE22-UC60-01/02/03/06/07/11: gates hand-back until all pets finish, computes cash + change + tip (not payroll/not debt), excludes stopped pets, and requires every pet handed back before closing', async () => {
    const ctx = await seedCheckedInAppointment({
      petRows: [row(pets.Milo, ['pet-bathing']), row(pets.Bo, ['pet-bathing'])],
      surchargeRuleCode: 'tangled-coat'
    });
    const [miloSub, boSub] = ctx.doc.pets;
    const miloId = String(miloSub._id);
    const boId = String(boSub._id);

    // IT-FE22-UC60-01: Cannot take payment or close while pets are still CHECKED_IN / IN_PROGRESS.
    await call('post', `/staff/appointments/${ctx.id}/payments/cash`, 'STAFF')
      .send({ expectedVersion: 1, cashGivenVnd: 500000 }).expect(409);
    await call('post', `/staff/appointments/${ctx.id}/hand-back-complete`, 'STAFF')
      .send({ expectedVersion: 1 }).expect(409);

    // Sitter 0 starts & finishes Milo (READY); Sitter 1 stops Bơ for safety (STOPPED).
    await call('post', `/sitter/appointments/${ctx.id}/pets/${miloId}/start`, ctx.sitterActors[0]).send({ expectedVersion: 1 }).expect(200);
    await call('post', `/sitter/appointments/${ctx.id}/pets/${miloId}/ready`, ctx.sitterActors[0]).send({ expectedVersion: 2 }).expect(200);
    await call('post', `/sitter/appointments/${ctx.id}/pets/${boId}/stop`, ctx.sitterActors[1])
      .send({ reason: 'Bơ quá căng thẳng khi sấy, dừng an toàn.', expectedVersion: 3 }).expect(200);

    // IT-FE22-UC60-02 & 07: Customer notified once all pets finished; payable includes Milo + agreed surcharge and EXCLUDES STOPPED Bơ!
    expect(await db.collection('notifications').countDocuments({
      recipientId: actors.CUSTOMER.userId, eventType: 'GroomingReadyForPickup'
    })).toBe(1);

    const summary = (await call('get', `/staff/appointments/${ctx.id}/hand-back-summary`, 'STAFF').expect(200)).body.data;
    const expectedBill = miloSub.finalPriceVnd + miloSub.surchargeVnd;
    expect(summary.allPetsFinished).toBe(true);
    expect(summary.payable).toMatchObject({
      valid: true,
      readyPetCount: 1,
      serviceSubtotalVnd: miloSub.finalPriceVnd,
      surchargeVnd: miloSub.surchargeVnd,
      grossTotalVnd: expectedBill,
      prepaidAppliedVnd: 0,
      paidVnd: 0,
      remainingDueVnd: expectedBill
    });
    expect(summary).not.toHaveProperty('eligibleTipSitters');

    // IT-FE22-UC60-03 & 06: Record full cash payment + 20,000 VND tip; compute change; reject duplicate payment; tip stays off payroll.
    const cashGiven = expectedBill + 20000 + 30000;
    const cashRes = (await call('post', `/staff/appointments/${ctx.id}/payments/cash`, 'STAFF')
      .send({
        expectedVersion: summary.version,
        cashGivenVnd: cashGiven,
        tipVnd: 20000,
      }).expect(200)).body.data;
    expect(cashRes).toMatchObject({
      method: 'CASH',
      amountVnd: expectedBill,
      tipVnd: 20000,
      cashGivenVnd: cashGiven,
      changeVnd: 30000,
      messageCode: 'MSG139'
    });
    expect(cashRes.payable).toMatchObject({
      grossTotalVnd: expectedBill,
      prepaidAppliedVnd: 0,
      paidVnd: expectedBill,
      tipVnd: 20000,
      remainingDueVnd: 0
    });

    // Duplicate cash payment rejected once paid in full.
    await call('post', `/staff/appointments/${ctx.id}/payments/cash`, 'STAFF')
      .send({ expectedVersion: cashRes.version, cashGivenVnd: expectedBill }).expect(409);

    // Tip is recorded without a recipient and does NOT touch payroll collections.
    const storedAfterPay = await db.collection('groomingappointments').findOne({ _id: ctx.doc._id });
    expect(storedAfterPay.tips).toHaveLength(1);
    expect(storedAfterPay.tips[0]).not.toHaveProperty('sitterId');
    expect(storedAfterPay.tips[0].amountVnd).toBe(20000);
    expect(await payroll.PayrollStatement.countDocuments()).toBe(0);

    // IT-FE22-UC60-11: Cannot complete hand-back until EVERY pet (including STOPPED Bơ!) is marked handed back.
    await call('post', `/staff/appointments/${ctx.id}/hand-back-complete`, 'STAFF')
      .send({ expectedVersion: cashRes.version }).expect(409);
    const hb1 = (await call('post', `/staff/appointments/${ctx.id}/pets/${miloId}/hand-back`, 'STAFF')
      .send({ handedBack: true, expectedVersion: cashRes.version }).expect(200)).body.data;
    await call('post', `/staff/appointments/${ctx.id}/hand-back-complete`, 'STAFF')
      .send({ expectedVersion: hb1.version }).expect(409);
    const hb2 = (await call('post', `/staff/appointments/${ctx.id}/pets/${boId}/hand-back`, 'STAFF')
      .send({ handedBack: true, expectedVersion: hb1.version }).expect(200)).body.data;

    // Now closing succeeds -> HANDED_BACK_PAID + MSG140.
    const closed = (await call('post', `/staff/appointments/${ctx.id}/hand-back-complete`, 'STAFF')
      .send({ expectedVersion: hb2.version }).expect(200)).body.data;
    expect(closed).toMatchObject({ status: 'HANDED_BACK_PAID', messageCode: 'MSG140' });
    expect(closed.handedBackAt).toBeTruthy();
  });

  test('IT-FE22-UC60-04/05/12: handles VietQR failure (MSG32) with retry, confirms successful payOS webhook with tip once, and processes repeated payOS webhook idempotently', async () => {
    const ctx = await seedCheckedInAppointment({ petRows: [row(pets.Milo, ['pet-bathing'])] });
    const miloId = String(ctx.doc.pets[0]._id);
    const expectedBill = ctx.doc.pets[0].finalPriceVnd;

    await call('post', `/sitter/appointments/${ctx.id}/pets/${miloId}/start`, ctx.sitterActors[0]).send({ expectedVersion: 1 }).expect(200);
    await call('post', `/sitter/appointments/${ctx.id}/pets/${miloId}/ready`, ctx.sitterActors[0]).send({ expectedVersion: 2 }).expect(200);

    // IT-FE22-UC60-05 (a): payOS provider outage returns 502 with MSG32.
    payosCreateFailure = true;
    const failedCreate = await call('post', `/staff/appointments/${ctx.id}/payments/vietqr`, 'STAFF')
      .set('Idempotency-Key', 'uc60-qr-fail-001')
      .send({ expectedVersion: 3, tipVnd: 15000 })
      .expect(502);
    expect(failedCreate.body.error.messageCode).toBe('MSG32');

    // IT-FE22-UC60-05 (b): Create QR succeeds, then payOS returns failed transaction webhook (code '01') -> MSG32 & permits retry!
    payosCreateFailure = false;
    const afterCreateFailure = (await call('get', `/staff/appointments/${ctx.id}/hand-back-summary`, 'STAFF').expect(200)).body.data;
    const firstQr = (await call('post', `/staff/appointments/${ctx.id}/payments/vietqr`, 'STAFF')
      .set('Idempotency-Key', 'uc60-qr-attempt-1')
      .send({ expectedVersion: afterCreateFailure.version, tipVnd: 15000 })
      .expect(200)).body.data;
    expect(firstQr.state).toBe('PENDING');
    expect(firstQr.amountVnd).toBe(expectedBill + 15000);

    const failWebhookResult = await activePayosWebhook.handleWebhook({
      data: {
        orderCode: Number(firstQr.orderCode),
        amount: expectedBill + 15000,
        currency: 'VND',
        code: '01',
        reference: 'TX-FAIL-001',
        paymentLinkId: `plink-${firstQr.orderCode}`,
        transactionDateTime: '2026-12-03 10:05:00'
      }
    });
    expect(failWebhookResult).toEqual({ status: 'PAYMENT_FAILED' });

    const summaryAfterFail = (await call('get', `/staff/appointments/${ctx.id}/hand-back-summary`, 'STAFF').expect(200)).body.data;
    expect(summaryAfterFail.activeVietQr).toMatchObject({ state: 'FAILED', failureCode: 'MSG32' });
    expect(summaryAfterFail.payable.remainingDueVnd).toBe(expectedBill);

    // IT-FE22-UC60-04: Retry creates a new VietQR link and successful payOS webhook records payment + tip once!
    const retryQr = (await call('post', `/staff/appointments/${ctx.id}/payments/vietqr`, 'STAFF')
      .set('Idempotency-Key', 'uc60-qr-attempt-2')
      .send({ expectedVersion: firstQr.version, tipVnd: 15000 })
      .expect(200)).body.data;
    expect(retryQr.orderCode).not.toBe(firstQr.orderCode);

    const successPayload = {
      data: {
        orderCode: Number(retryQr.orderCode),
        amount: expectedBill + 15000,
        currency: 'VND',
        code: '00',
        reference: 'TX-SUCCESS-002',
        paymentLinkId: `plink-${retryQr.orderCode}`,
        transactionDateTime: '2026-12-03 10:07:00'
      }
    };
    const paidRes = await activePayosWebhook.handleWebhook(successPayload);
    expect(paidRes).toEqual({ status: 'PAYMENT_VERIFIED' });

    // IT-FE22-UC60-12: Repeated payOS webhook is idempotent (zero duplicate payment or tip)!
    const duplicateRes = await activePayosWebhook.handleWebhook(successPayload);
    expect(duplicateRes).toMatchObject({ status: 'DUPLICATE' });

    const finalDoc = await db.collection('groomingappointments').findOne({ _id: ctx.doc._id });
    expect(finalDoc.shopPayments).toHaveLength(1);
    expect(finalDoc.shopPayments[0]).toMatchObject({
      method: 'VIETQR', amountVnd: expectedBill, tipVnd: 15000, providerTransactionReference: 'TX-SUCCESS-002'
    });
    expect(finalDoc.tips).toHaveLength(1);
    expect(finalDoc.tips[0].amountVnd).toBe(15000);
  });

  test('UC-60 VietQR with tip sends payable + tip to payOS, cancels old QR on tip change, records payment and tip once on webhook, and keeps tip out of debt', async () => {
    const ctx = await seedCheckedInAppointment({
      petRows: [row(pets.Milo, ['pet-bathing'])],
      surchargeRuleCode: 'tangled-coat'
    });
    const miloSub = ctx.doc.pets[0];
    const miloId = String(miloSub._id);
    const expectedBill = miloSub.finalPriceVnd + miloSub.surchargeVnd;

    await call('post', `/sitter/appointments/${ctx.id}/pets/${miloId}/start`, ctx.sitterActors[0]).send({ expectedVersion: 1 }).expect(200);
    await call('post', `/sitter/appointments/${ctx.id}/pets/${miloId}/ready`, ctx.sitterActors[0]).send({ expectedVersion: 2 }).expect(200);

    // 1) Initial QR created without tip -> payOS receives exact payable amount.
    const qrNoTip = (await call('post', `/staff/appointments/${ctx.id}/payments/vietqr`, 'STAFF')
      .set('Idempotency-Key', 'uc60-tip-qr-0')
      .send({ expectedVersion: 3 })
      .expect(200)).body.data;
    expect(payosLinkRequests[0].amount).toBe(expectedBill);
    expect(qrNoTip).toMatchObject({ amountVnd: expectedBill, billAmountVnd: expectedBill, tipVnd: 0 });

    // 2) Staff adds 20,000 VND tip and regenerates QR -> payOS receives payable + tip, old QR is CANCELLED.
    const qrWithTip = (await call('post', `/staff/appointments/${ctx.id}/payments/vietqr`, 'STAFF')
      .set('Idempotency-Key', 'uc60-tip-qr-20k')
      .send({ expectedVersion: qrNoTip.version, tipVnd: 20000 })
      .expect(200)).body.data;
    expect(payosLinkRequests[1].amount).toBe(expectedBill + 20000);
    expect(qrWithTip).toMatchObject({
      amountVnd: expectedBill + 20000,
      billAmountVnd: expectedBill,
      tipVnd: 20000,
    });

    const oldIntent = await db.collection('paymentintents').findOne({ providerReference: qrNoTip.orderCode });
    expect(oldIntent.state).toBe('CANCELLED');

    // 3) Stale webhook for cancelled old QR must NOT record payment or tip.
    const staleWebhook = await activePayosWebhook.handleWebhook({
      data: {
        orderCode: Number(qrNoTip.orderCode),
        amount: expectedBill,
        currency: 'VND',
        code: '00',
        reference: 'TX-STALE-OLD',
        paymentLinkId: `plink-${qrNoTip.orderCode}`,
        transactionDateTime: '2026-12-03 10:15:00'
      }
    });
    expect(staleWebhook).toMatchObject({ status: 'RECONCILIATION_REQUIRED' });
    const midDoc = await db.collection('groomingappointments').findOne({ _id: ctx.doc._id });
    expect(midDoc.shopPayments ?? []).toHaveLength(0);
    expect(midDoc.tips ?? []).toHaveLength(0);

    // 4) Valid webhook for new QR (payable + tip) records bill and tip ONCE; duplicate is ignored; tip is NOT debt.
    const validPayload = {
      data: {
        orderCode: Number(qrWithTip.orderCode),
        amount: expectedBill + 20000,
        currency: 'VND',
        code: '00',
        reference: 'TX-TIP-OK-20K',
        paymentLinkId: `plink-${qrWithTip.orderCode}`,
        transactionDateTime: '2026-12-03 10:17:00'
      }
    };
    expect(await activePayosWebhook.handleWebhook(validPayload)).toEqual({ status: 'PAYMENT_VERIFIED' });
    expect(await activePayosWebhook.handleWebhook(validPayload)).toEqual({ status: 'DUPLICATE' });

    const paidSummary = (await call('get', `/staff/appointments/${ctx.id}/hand-back-summary`, 'STAFF').expect(200)).body.data;
    expect(paidSummary.payable).toMatchObject({
      grossTotalVnd: expectedBill,
      paidVnd: expectedBill,
      tipVnd: 20000,
      remainingDueVnd: 0
    });
    expect(paidSummary.shopPayments).toHaveLength(1);
    expect(paidSummary.tips).toHaveLength(1);
    expect(paidSummary.tips[0]).toMatchObject({ amountVnd: 20000, method: 'VIETQR' });
    expect(paidSummary.tips[0]).not.toHaveProperty('sitterId');

    const storedAfter = await db.collection('groomingappointments').findOne({ _id: ctx.doc._id });
    expect(isGroomingAppointmentUnpaid({ ...storedAfter, handedBackAt: new Date(currentNow) })).toBe(false);
  });

  test('UC-60 PR696 [P1] / TN-JOB05-01: late or duplicate VietQR stays in reconciliation and does not change customer spend', async () => {
    // --- A) Tip change cancels old QR -> 3 concurrent callbacks for old QR with same reference -> 1 reconciliation payment + 1 refund; new QR still pays cleanly ---
    const ctx1 = await seedCheckedInAppointment({
      petRows: [row(pets.Milo, ['pet-bathing'])],
      surchargeRuleCode: 'tangled-coat'
    });
    const milo1 = ctx1.doc.pets[0];
    const milo1Id = String(milo1._id);
    const bill1 = milo1.finalPriceVnd + milo1.surchargeVnd;
    await call('post', `/sitter/appointments/${ctx1.id}/pets/${milo1Id}/start`, ctx1.sitterActors[0]).send({ expectedVersion: 1 }).expect(200);
    await call('post', `/sitter/appointments/${ctx1.id}/pets/${milo1Id}/ready`, ctx1.sitterActors[0]).send({ expectedVersion: 2 }).expect(200);

    const qrOld = (await call('post', `/staff/appointments/${ctx1.id}/payments/vietqr`, 'STAFF')
      .set('Idempotency-Key', 'p1-tip-qr-old')
      .send({ expectedVersion: 3 })
      .expect(200)).body.data;
    const qrNew = (await call('post', `/staff/appointments/${ctx1.id}/payments/vietqr`, 'STAFF')
      .set('Idempotency-Key', 'p1-tip-qr-new')
      .send({ expectedVersion: qrOld.version, tipVnd: 20000 })
      .expect(200)).body.data;

    // Fire 3 concurrent callbacks for cancelled qrOld with the SAME bank reference (different timestamps/eventIds).
    const oldCallbacks = await Promise.all([1, 2, 3].map(seq => activePayosWebhook.handleWebhook({
      data: {
        orderCode: Number(qrOld.orderCode),
        amount: bill1,
        currency: 'VND',
        code: '00',
        reference: 'TX-P1-OLD-CANCELLED',
        paymentLinkId: `plink-${qrOld.orderCode}`,
        transactionDateTime: `2026-12-03 10:15:0${seq}`
      }
    })));
    expect(oldCallbacks.filter(r => r.status === 'RECONCILIATION_REQUIRED')).toHaveLength(1);
    expect(oldCallbacks.filter(r => r.status === 'DUPLICATE')).toHaveLength(2);
    expect(oldCallbacks.find(r => r.status === 'RECONCILIATION_REQUIRED').reason).toBe('INTENT_CANCELLED_REPLACED');

    const paymentsAfterOld = await db.collection('payments').find({ groomingAppointmentId: ctx1.doc._id }).toArray();
    const refundsAfterOld = await db.collection('refunds').find({ appointmentId: ctx1.doc._id }).toArray();
    expect(paymentsAfterOld).toHaveLength(1);
    expect(paymentsAfterOld[0]).toMatchObject({
      provider: 'PAYOS',
      state: 'RECONCILIATION_REQUIRED',
      reconcileReason: 'INTENT_CANCELLED_REPLACED',
      providerTransactionReference: 'TX-P1-OLD-CANCELLED',
      appointmentCode: ctx1.doc.code,
      receiptMoney: { amountVnd: bill1, currency: 'VND' }
    });
    expect(refundsAfterOld).toHaveLength(1);
    expect(refundsAfterOld[0]).toMatchObject({
      sourceType: 'PAYOS_LATE_PAYMENT',
      kind: 'VIETQR_OVERPAYMENT',
      disposition: 'ACCOUNTING_REFUND',
      state: 'RECORDED',
      amountVnd: bill1,
      currency: 'VND',
      providerTransactionReference: 'TX-P1-OLD-CANCELLED'
    });
    expect((await db.collection('paymentintents').findOne({ providerReference: qrOld.orderCode })).state).toBe('CANCELLED');
    const docAfterOld = await db.collection('groomingappointments').findOne({ _id: ctx1.doc._id });
    expect(docAfterOld.shopPayments ?? []).toHaveLength(0);
    expect(calculateGroomingPayable(docAfterOld).remainingDueVnd).toBe(bill1);

    // Refund & reconciliation receipt are exposed to Staff via both /refunds and /hand-back-summary.
    const staffRefunds = (await call('get', `/staff/appointments/${ctx1.id}/refunds`, 'STAFF').expect(200)).body.data;
    expect(staffRefunds.items).toHaveLength(1);
    expect(staffRefunds.items[0]).toMatchObject({
      sourceType: 'PAYOS_LATE_PAYMENT',
      kind: 'VIETQR_OVERPAYMENT',
      amountVnd: bill1,
      providerTransactionReference: 'TX-P1-OLD-CANCELLED'
    });
    const midSummary = (await call('get', `/staff/appointments/${ctx1.id}/hand-back-summary`, 'STAFF').expect(200)).body.data;
    expect(midSummary.reconciliationPayments).toHaveLength(1);
    expect(midSummary.reconciliationPayments[0]).toMatchObject({
      amountVnd: bill1,
      currency: 'VND',
      providerTransactionReference: 'TX-P1-OLD-CANCELLED'
    });

    // New QR still settles cleanly once.
    const validNewPayload = {
      data: {
        orderCode: Number(qrNew.orderCode),
        amount: bill1 + 20000,
        currency: 'VND',
        code: '00',
        reference: 'TX-P1-NEW-PAID',
        paymentLinkId: `plink-${qrNew.orderCode}`,
        transactionDateTime: '2026-12-03 10:18:00'
      }
    };
    expect(await activePayosWebhook.handleWebhook(validNewPayload)).toEqual({ status: 'PAYMENT_VERIFIED' });
    // Replaying the SAME bank reference on PAID intent -> DUPLICATE (no extra payment/refund).
    expect(await activePayosWebhook.handleWebhook({
      data: { ...validNewPayload.data, transactionDateTime: '2026-12-03 10:18:30' }
    })).toEqual({ status: 'DUPLICATE' });

    // --- B) DIFFERENT bank reference arriving on already-PAID intent -> reconciliation payment + outside-PWC refund, appointment unchanged ---
    const extraOnPaid = await activePayosWebhook.handleWebhook({
      data: {
        orderCode: Number(qrNew.orderCode),
        amount: bill1 + 20000,
        currency: 'VND',
        code: '00',
        reference: 'TX-P1-SECOND-ON-PAID',
        paymentLinkId: `plink-${qrNew.orderCode}`,
        transactionDateTime: '2026-12-03 10:19:00'
      }
    });
    expect(extraOnPaid).toEqual({ status: 'RECONCILIATION_REQUIRED', reason: 'INTENT_ALREADY_PAID' });
    // Repeating that second reference is idempotent.
    expect(await activePayosWebhook.handleWebhook({
      data: {
        orderCode: Number(qrNew.orderCode),
        amount: bill1 + 20000,
        currency: 'VND',
        code: '00',
        reference: 'TX-P1-SECOND-ON-PAID',
        paymentLinkId: `plink-${qrNew.orderCode}`,
        transactionDateTime: '2026-12-03 10:19:30'
      }
    })).toEqual({ status: 'DUPLICATE' });

    expect(await db.collection('payments').countDocuments({ groomingAppointmentId: ctx1.doc._id, state: 'RECONCILIATION_REQUIRED' })).toBe(2);
    expect(await db.collection('refunds').countDocuments({ appointmentId: ctx1.doc._id, sourceType: 'PAYOS_LATE_PAYMENT' })).toBe(2);
    const docAfterPaidExtra = await db.collection('groomingappointments').findOne({ _id: ctx1.doc._id });
    expect(docAfterPaidExtra.shopPayments).toHaveLength(1);
    expect(docAfterPaidExtra.tips).toHaveLength(1);

    // --- C) Cash payment taken + appointment closed HANDED_BACK_PAID -> late callback on cancelled QR -> 1 reconciliation payment + 1 refund ---
    const ctx2 = await seedCheckedInAppointment({ petRows: [row(pets.Bo, ['pet-bathing'])] });
    const bo2 = ctx2.doc.pets[0];
    const bo2Id = String(bo2._id);
    const bill2 = bo2.finalPriceVnd;
    await call('post', `/sitter/appointments/${ctx2.id}/pets/${bo2Id}/start`, ctx2.sitterActors[0]).send({ expectedVersion: 1 }).expect(200);
    await call('post', `/sitter/appointments/${ctx2.id}/pets/${bo2Id}/ready`, ctx2.sitterActors[0]).send({ expectedVersion: 2 }).expect(200);

    const qrBeforeCash = (await call('post', `/staff/appointments/${ctx2.id}/payments/vietqr`, 'STAFF')
      .set('Idempotency-Key', 'p1-cash-qr-old')
      .send({ expectedVersion: 3 })
      .expect(200)).body.data;

    await call('post', `/staff/appointments/${ctx2.id}/payments/cash`, 'STAFF')
      .send({ expectedVersion: qrBeforeCash.version, amountVnd: bill2, cashGivenVnd: bill2 }).expect(200);
    await call('post', `/staff/appointments/${ctx2.id}/pets/${bo2Id}/hand-back`, 'STAFF')
      .send({ handedBack: true, expectedVersion: qrBeforeCash.version + 1 }).expect(200);
    await call('post', `/staff/appointments/${ctx2.id}/hand-back-complete`, 'STAFF')
      .send({ expectedVersion: qrBeforeCash.version + 2 }).expect(200);

    const spendBeforeLateVietQr = await groomingTierSpend(3);
    expect(spendBeforeLateVietQr).toBe(bill1 + bill2);
    const latePayload = {
      data: {
        orderCode: Number(qrBeforeCash.orderCode),
        amount: bill2,
        currency: 'VND',
        code: '00',
        reference: 'TX-P1-AFTER-CASH',
        paymentLinkId: `plink-${qrBeforeCash.orderCode}`,
        transactionDateTime: '2026-12-03 10:25:00'
      }
    };
    const lateAfterCash = await activePayosWebhook.handleWebhook(latePayload);
    expect(lateAfterCash).toEqual({ status: 'RECONCILIATION_REQUIRED', reason: 'INTENT_CANCELLED_CASH_PAID' });
    expect(await activePayosWebhook.handleWebhook(latePayload)).toEqual({ status: 'DUPLICATE' });
    const doc2 = await db.collection('groomingappointments').findOne({ _id: ctx2.doc._id });
    expect(doc2.status).toBe('HANDED_BACK_PAID');
    expect(doc2.shopPayments).toHaveLength(1);
    expect(doc2.shopPayments[0].method).toBe('CASH');
    expect((await db.collection('paymentintents').findOne({ providerReference: qrBeforeCash.orderCode })).state).toBe('CANCELLED');
    expect(await db.collection('payments').countDocuments({ groomingAppointmentId: ctx2.doc._id, state: 'RECONCILIATION_REQUIRED' })).toBe(1);
    expect(await db.collection('refunds').countDocuments({ appointmentId: ctx2.doc._id, sourceType: 'PAYOS_LATE_PAYMENT' })).toBe(1);
    expect(await db.collection('refunds').findOne({ appointmentId: ctx2.doc._id, sourceType: 'PAYOS_LATE_PAYMENT' }))
      .toMatchObject({ state: 'RECORDED', amountVnd: bill2, currency: 'VND' });
    expect(await groomingTierSpend(4)).toBe(spendBeforeLateVietQr);
  });

  test('UC-60 PR696 [P1]: concurrent Staff cash payment and PayOS webhook serialize cleanly without double collection', async () => {
    const ctx = await seedCheckedInAppointment({ petRows: [row(pets.Milo, ['pet-bathing'])] });
    const miloSub = ctx.doc.pets[0];
    const miloId = String(miloSub._id);
    const bill = miloSub.finalPriceVnd;
    await call('post', `/sitter/appointments/${ctx.id}/pets/${miloId}/start`, ctx.sitterActors[0]).send({ expectedVersion: 1 }).expect(200);
    await call('post', `/sitter/appointments/${ctx.id}/pets/${miloId}/ready`, ctx.sitterActors[0]).send({ expectedVersion: 2 }).expect(200);

    const qr = (await call('post', `/staff/appointments/${ctx.id}/payments/vietqr`, 'STAFF')
      .set('Idempotency-Key', 'p1-race-qr-01')
      .send({ expectedVersion: 3 })
      .expect(200)).body.data;

    const [cashRes, webhookRes] = await Promise.all([
      call('post', `/staff/appointments/${ctx.id}/payments/cash`, 'STAFF')
        .send({ expectedVersion: qr.version, amountVnd: bill, cashGivenVnd: bill }),
      activePayosWebhook.handleWebhook({
        data: {
          orderCode: Number(qr.orderCode),
          amount: bill,
          currency: 'VND',
          code: '00',
          reference: 'TX-P1-RACE-01',
          paymentLinkId: `plink-${qr.orderCode}`,
          transactionDateTime: '2026-12-03 10:30:00'
        }
      })
    ]);

    const finalDoc = await db.collection('groomingappointments').findOne({ _id: ctx.doc._id });
    expect(finalDoc.shopPayments).toHaveLength(1);
    expect(calculateGroomingPayable(finalDoc).remainingDueVnd).toBe(0);

    if (cashRes.status === 200) {
      expect(finalDoc.shopPayments[0].method).toBe('CASH');
      expect(webhookRes.status).toBe('RECONCILIATION_REQUIRED');
      expect(await db.collection('payments').countDocuments({ groomingAppointmentId: ctx.doc._id, state: 'RECONCILIATION_REQUIRED' })).toBe(1);
      expect(await db.collection('refunds').countDocuments({ appointmentId: ctx.doc._id, sourceType: 'PAYOS_LATE_PAYMENT' })).toBe(1);
    } else {
      expect(cashRes.status).toBe(409);
      expect(webhookRes.status).toBe('PAYMENT_VERIFIED');
      expect(finalDoc.shopPayments[0].method).toBe('VIETQR');
      expect(await db.collection('refunds').countDocuments({ appointmentId: ctx.doc._id, sourceType: 'PAYOS_LATE_PAYMENT' })).toBe(0);
    }
  });

  test('IT-FE22-UC60-08: closes with zero payable amount (CLOSED_NO_CHARGE) when no pet is READY, even with online pickup', async () => {
    const ctx = await seedCheckedInAppointment({
      petRows: [row(pets.Milo, ['pet-bathing'])],
      pickupFeeVnd: 30000,
      counterPrepaid: false
    });
    const miloId = String(ctx.doc.pets[0]._id);

    await call('post', `/sitter/appointments/${ctx.id}/pets/${miloId}/stop`, ctx.sitterActors[0])
      .send({ reason: 'Bé có dấu hiệu hoảng loạn, dừng an toàn.', expectedVersion: 1 }).expect(200);

    const summary = (await call('get', `/staff/appointments/${ctx.id}/hand-back-summary`, 'STAFF').expect(200)).body.data;
    expect(summary.payable).toMatchObject({ valid: true, readyPetCount: 0, remainingDueVnd: 0 });
    expect(summary.canTakePayment).toBe(false);
    expect(summary.canTakeTipOnly).toBe(false);
    for (const method of ['cash', 'vietqr']) {
      const rejected = await call('post', `/staff/appointments/${ctx.id}/payments/${method}`, 'STAFF')
        .set('Idempotency-Key', `uc60-stopped-${method}`)
        .send({ expectedVersion: summary.version, tipVnd: 50000, ...(method === 'cash' ? { cashGivenVnd: 50000 } : {}) }).expect(422);
      expect(rejected.body.error).toMatchObject({ code: 'VALIDATION_FAILED', field: 'tipVnd' });
    }
    expect((await db.collection('groomingappointments').findOne({ _id: ctx.doc._id })).shopPayments ?? []).toHaveLength(0);
    expect(await db.collection('paymentintents').countDocuments()).toBe(0);

    const closed = (await call('post', `/staff/appointments/${ctx.id}/hand-back-complete`, 'STAFF')
      .send({ expectedVersion: summary.version, handedBackPetIds: [miloId] }).expect(200)).body.data;
    expect(closed).toMatchObject({ status: 'CLOSED_NO_CHARGE', messageCode: 'MSG140' });
    for (const method of ['cash', 'vietqr']) {
      await call('post', `/staff/appointments/${ctx.id}/payments/${method}`, 'STAFF')
        .set('Idempotency-Key', `uc60-closed-no-charge-${method}`)
        .send({ expectedVersion: closed.version, tipVnd: 50000, ...(method === 'cash' ? { cashGivenVnd: 50000 } : {}) }).expect(409);
    }

    // Home delivery confirmation -> MSG175 once, rejects duplicate.
    const delivered = (await call('post', `/staff/appointments/${ctx.id}/delivered`, 'STAFF')
      .send({ expectedVersion: closed.version }).expect(200)).body.data;
    expect(delivered).toMatchObject({ messageCode: 'MSG175', message: 'Milo đã được trả về nhà.' });
    await call('post', `/staff/appointments/${ctx.id}/delivered`, 'STAFF')
      .send({ expectedVersion: delivered.version }).expect(409);
  });

  test('IT-FE22-UC60-09/10: closes as NOT_PAID (MSG161, tip excluded from debt), blocks new bookings (MSG21), accepts additional payments from tab Chưa trả, and lifts block once fully paid', async () => {
    const ctx = await seedCheckedInAppointment({ petRows: [row(pets.Milo, ['pet-bathing'])] });
    const miloId = String(ctx.doc.pets[0]._id);
    const expectedBill = ctx.doc.pets[0].finalPriceVnd;

    await call('post', `/sitter/appointments/${ctx.id}/pets/${miloId}/start`, ctx.sitterActors[0]).send({ expectedVersion: 1 }).expect(200);
    await call('post', `/sitter/appointments/${ctx.id}/pets/${miloId}/ready`, ctx.sitterActors[0]).send({ expectedVersion: 2 }).expect(200);

    // Blank reason rejected with MSG01; un-handed-back pet rejected with 409.
    const blankReason = await call('post', `/staff/appointments/${ctx.id}/hand-back-unpaid`, 'STAFF')
      .send({ reason: '   ', expectedVersion: 3, handedBackPetIds: [miloId] }).expect(422);
    expect(blankReason.body.error.messageCode).toBe('MSG01');
    await call('post', `/staff/appointments/${ctx.id}/hand-back-unpaid`, 'STAFF')
      .send({ reason: 'Khách quên ví', expectedVersion: 3 }).expect(409);

    // IT-FE22-UC60-09: Close as NOT_PAID with all pets handed back.
    const unpaidRes = (await call('post', `/staff/appointments/${ctx.id}/hand-back-unpaid`, 'STAFF')
      .send({ reason: 'Khách quên ví, hẹn chuyển khoản chiều nay.', expectedVersion: 3, handedBackPetIds: [miloId] }).expect(200)).body.data;
    expect(unpaidRes).toMatchObject({
      status: 'NOT_PAID',
      outstandingAmountVnd: expectedBill,
      messageCode: 'MSG161'
    });

    // Appears in Staff tab Chưa trả and blocks Customer from creating another booking (MSG21).
    const unpaidTab = (await call('get', `/staff/appointments?tab=unpaid&date=${TODAY}`, 'STAFF').expect(200)).body.data;
    expect(unpaidTab.counts.unpaid).toBe(1);
    expect(unpaidTab.items[0]).toMatchObject({ code: ctx.code, displayStatus: 'NOT_PAID', remainingDueVnd: expectedBill });

    await sitter();
    const blockedBook = await bookFor([row(pets.Bo, ['pet-bathing'])], { startAt: startOf('14:00') }).expect(409);
    expect(blockedBook.body.error.code).toBe('GROOMING_PAYMENT_OUTSTANDING');

    // IT-FE22-UC60-10: Partial payment (50,000 VND + 10,000 VND tip) reduces debt to expectedBill - 50,000 (tip is NOT debt!).
    const partial = (await call('post', `/staff/appointments/${ctx.id}/payments/cash`, 'STAFF')
      .send({
        expectedVersion: unpaidRes.version,
        amountVnd: 50000,
        cashGivenVnd: 60000,
        tipVnd: 10000,
      }).expect(200)).body.data;
    expect(partial.status).toBe('NOT_PAID');
    expect(partial.messageCode).toBe('MSG209');
    expect(partial.message).not.toContain('Có thể trả thú');
    expect(partial.payable).toMatchObject({
      paidVnd: 50000,
      tipVnd: 10000,
      remainingDueVnd: expectedBill - 50000
    });

    // Remaining balance paid in full -> transitions NOT_PAID -> HANDED_BACK_PAID and lifts MSG21 booking hold!
    const settled = (await call('post', `/staff/appointments/${ctx.id}/payments/cash`, 'STAFF')
      .send({
        expectedVersion: partial.version,
        amountVnd: expectedBill - 50000,
        cashGivenVnd: expectedBill - 50000
      }).expect(200)).body.data;
    expect(settled.status).toBe('HANDED_BACK_PAID');
    expect(settled.messageCode).toBe('MSG209');
    expect(settled.message).not.toContain('Có thể trả thú');
    expect(settled.payable.remainingDueVnd).toBe(0);

    const unpaidTabAfter = (await call('get', `/staff/appointments?tab=unpaid&date=${TODAY}`, 'STAFF').expect(200)).body.data;
    expect(unpaidTabAfter.counts.unpaid).toBe(0);
    await bookFor([row(pets.Bo, ['pet-bathing'])], { startAt: startOf('14:00') }).expect(201);
  });

  test('UC-60 step 3.1 & GBR-51/GBR-53: counter-prepaid appointments record immediate refunds for customer >=2h cancel (with pickup fee) and safety stop (retaining pickup fee), and collect only agreed surcharge + tip at hand-back', async () => {
    // 1) Customer cancels exactly 2h before a counter-prepaid pickup slot and gets the pet and pickup refunds.
    await sitter();
    const bookedForCancel = (await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('10:00') }).expect(201)).body.data;
    const cancelRaw = await db.collection('groomingappointments').findOne({ _id: new mongoose.Types.ObjectId(bookedForCancel.id) });
    const pickupFee = 30000;
    const counterPaid = cancelRaw.pricing.totalVnd + pickupFee;
    await db.collection('groomingappointments').updateOne({ _id: cancelRaw._id }, {
      $set: {
        createdChannel: 'COUNTER',
        counterPaymentState: 'PAID',
        'pricing.pickupFeeVnd': pickupFee,
        'pricing.totalVnd': counterPaid,
        pickup: {
          addressId: oid(), addressText: '128 Kim Mã', distanceMeters: 2200,
          tier: { fromKm: 0, toKm: 5 }, feeVnd: pickupFee, policyVersion: 1
        },
        prepaid: {
          receiptId: 'rcpt-cust-cancel', amountVnd: counterPaid, method: 'COUNTER_CASH',
          receivedBy: new mongoose.Types.ObjectId(actors.STAFF.userId), paidAt: new Date(currentNow - HOUR)
        },
        payment: {
          method: 'CASH', amountVnd: counterPaid, paidAt: new Date(currentNow - HOUR),
          receivedBy: new mongoose.Types.ObjectId(actors.STAFF.userId)
        }
      }
    });
    const custCancelRes = (await call('post', `/appointments/${bookedForCancel.id}/cancel`).send({}).expect(200)).body.data;
    expect(custCancelRes.refundRecordedVnd).toBe(counterPaid);
    expect(custCancelRes.transferMethod).toBe('OUTSIDE_PWC');
    const custRefunds = await db.collection('refunds').find({ appointmentId: cancelRaw._id }).toArray();
    expect(custRefunds.map(r => r.kind).sort()).toEqual(['PET', 'PICKUP']);

    // 2) Counter-prepaid 2-pet pickup appointment: Milo READY (+15k surcharge), Bơ STOPPED -> immediate refund for Bơ ONLY (pickup fee retained), hand-back collects ONLY Milo's agreed surcharge!
    const ctx = await seedCheckedInAppointment({
      petRows: [row(pets.Milo, ['pet-bathing']), row(pets.Bo, ['pet-bathing'])],
      startTime: '09:00',
      surchargeRuleCode: 'tangled-coat',
      pickupFeeVnd: 30000,
      counterPrepaid: true
    });
    const [miloSub, boSub] = ctx.doc.pets;
    const miloId = String(miloSub._id);
    const boId = String(boSub._id);

    await call('post', `/sitter/appointments/${ctx.id}/pets/${miloId}/start`, ctx.sitterActors[0]).send({ expectedVersion: 1 }).expect(200);
    await call('post', `/sitter/appointments/${ctx.id}/pets/${miloId}/ready`, ctx.sitterActors[0]).send({ expectedVersion: 2 }).expect(200);
    const stopRes = (await call('post', `/sitter/appointments/${ctx.id}/pets/${boId}/stop`, ctx.sitterActors[1])
      .send({ reason: 'Bé hoảng loạn khi tắm, dừng để đảm bảo an toàn.', expectedVersion: 3 }).expect(200)).body.data;

    expect(stopRes.refundRecordedVnd).toBe(boSub.finalPriceVnd);
    const stopRefunds = (await call('get', `/staff/appointments/${ctx.id}/refunds`, 'STAFF').expect(200)).body.data.items;
    expect(stopRefunds).toHaveLength(1);
    expect(stopRefunds[0]).toMatchObject({ kind: 'PET', amountVnd: boSub.finalPriceVnd, sourceType: 'GROOMING_SAFETY_STOP', state: 'RECORDED' });

    // Hand-back payable for counter prepaid = ONLY Milo's agreed surcharge (15,000 VND); paidVnd starts at 0!
    const summary = (await call('get', `/staff/appointments/${ctx.id}/hand-back-summary`, 'STAFF').expect(200)).body.data;
    expect(summary.payable).toMatchObject({
      valid: true,
      readyPetCount: 1,
      serviceSubtotalVnd: miloSub.finalPriceVnd,
      surchargeVnd: miloSub.surchargeVnd,
      pickupFeeVnd: 30000,
      prepaidAppliedVnd: miloSub.finalPriceVnd + 30000,
      paidVnd: 0,
      remainingDueVnd: miloSub.surchargeVnd
    });
  });
});

describe('UC-59 & UC-91: pickup, per-pet check-in, approved surcharges, reassignment and Pet Sitter Grooming Work', () => {
  const registerSitterActor = sitterId => {
    const key = `SITTER_${String(sitterId)}`;
    dynamicActors.set(key, { userId: String(sitterId), roles: ['PET_SITTER'], state: 'ACTIVE' });
    return key;
  };
  let photoSeq = 1;
  async function seedCheckInPhoto(ownerUserId = actors.STAFF.userId) {
    const id = String(photoSeq++).padStart(64, 'a');
    const body = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await db.collection('privateimages').insertOne({
      _id: id,
      ownerId: new mongoose.Types.ObjectId(ownerUserId),
      inputDigest: 'synthetic-digest',
      storageRef: `private-images/${id}`,
      contentType: 'image/png',
      contentDigest: 'synthetic-content-digest',
      byteLength: body.length,
      state: 'READY'
    });
    photoBytesStore.set(id, { id, body, contentType: 'image/png' });
    return id;
  }

  test('UC-59 step 1.4 (GBR-53): Đã đón enforces 2-hour lead, writes once concurrently, returns MSG174, blocks no-show and rejects drop-off appointments', async () => {
    await sitter();
    const dropOff = (await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('11:00') }).expect(201)).body.data;
    const noPickup = await call('post', `/staff/appointments/${dropOff.id}/picked-up`, 'STAFF').send({ expectedVersion: 0 }).expect(409);
    expect(noPickup.body.error.code).toBe('GROOMING_PICKUP_NOT_APPLICABLE');

    const pickupApp = await seed({
      code: 'GR-7001', times: ['11:00'], status: 'BOOKED',
      more: {
        customerId: new mongoose.Types.ObjectId(actors.CUSTOMER.userId),
        pricing: { subtotalVnd: 110000, tierDiscountVnd: 0, pickupFeeVnd: 30000, totalVnd: 140000, currency: 'VND' },
        pickup: {
          addressId: oid(), addressText: '25 Láng Hạ, Đống Đa', distanceMeters: 3000,
          tier: { fromKm: 0, toKm: 5 }, feeVnd: 30000, policyVersion: 1
        }
      }
    });

    // 2h and 1ms before 11:00 -> rejected.
    currentNow = at(TODAY, '09:00').getTime() - 1;
    const tooEarly = await call('post', `/staff/appointments/${pickupApp._id}/picked-up`, 'STAFF')
      .send({ expectedVersion: 0 }).expect(409);
    expect(tooEarly.body.error.code).toBe('GROOMING_PICKUP_TOO_EARLY');

    // Role / CSRF checks.
    currentNow = at(TODAY, '09:00').getTime();
    await call('post', `/staff/appointments/${pickupApp._id}/picked-up`, 'CUSTOMER').send({}).expect(403);
    await call('post', `/staff/appointments/${pickupApp._id}/picked-up`, 'PET_SITTER').send({}).expect(403);
    await call('post', `/staff/appointments/${pickupApp._id}/picked-up`, 'STAFF', false).send({}).expect(403);

    // Concurrent double click at exact 2-hour boundary -> exactly one succeeds with MSG174.
    const [p1, p2] = await Promise.all([
      call('post', `/staff/appointments/${pickupApp._id}/picked-up`, 'STAFF').send({ expectedVersion: 0 }),
      call('post', `/staff/appointments/${pickupApp._id}/picked-up`, 'ADMIN').send({ expectedVersion: 0 })
    ]);
    expect([p1.status, p2.status].sort()).toEqual([200, 409]);
    const ok = [p1, p2].find(res => res.status === 200);
    expect(ok.body.data).toMatchObject({
      code: 'GR-7001',
      version: 1,
      petNames: ['Milo'],
      messageCode: 'MSG174',
      pickedUpAt: at(TODAY, '09:00').toISOString()
    });
    const after = await APPOINTMENTS().findById(pickupApp._id).lean();
    expect(after.pickup.pickedUpAt).toEqual(at(TODAY, '09:00'));

    // Once picked up, no-show is permanently rejected even after +30 minutes.
    currentNow = at(TODAY, '11:35').getTime();
    const deniedNoShow = await call('post', `/staff/appointments/${pickupApp._id}/no-show`, 'STAFF')
      .send({ expectedVersion: 1 }).expect(409);
    expect(deniedNoShow.body.error.code).toBe('GROOMING_NO_SHOW_NOT_ELIGIBLE');
  });

  test('IT-FE22-UC59-01/02/03/04: Staff views appointment details, stores check-in photos, free-text condition/difficulty (no scale, no price change), assigns eligible on-shift sitter and exposes Grooming Work', async () => {
    const sitterA = await sitter();
    const sitterB = await sitter();
    const booked = (await bookFor([row(pets.Milo, ['pet-bathing', 'nail-trimming'])], { startAt: startOf('10:00') }).expect(201)).body.data;
    const savedBefore = await APPOINTMENTS().findById(booked.id).lean();
    const petSubId = String(savedBefore.pets[0]._id);

    // IT-FE22-UC59-01: Staff sees appointment, customer, pets, answers, services and approved surcharge options.
    const detail = (await call('get', `/staff/appointments/${booked.id}`, 'STAFF').expect(200)).body.data;
    expect(detail).toMatchObject({
      code: booked.code,
      status: 'BOOKED',
      canCheckIn: true,
      pets: [expect.objectContaining({
        id: petSubId,
        name: 'Milo',
        answers: { biteOrScratch: 'NO', skinCondition: 'NO' },
        services: expect.arrayContaining([
          expect.objectContaining({ name: 'Tắm và vệ sinh thú cưng' }),
          expect.objectContaining({ name: 'Cắt móng' })
        ]),
        surchargeOptions: expect.arrayContaining([
          expect.objectContaining({ code: 'tangled-coat', amountVnd: expect.any(Number) })
        ])
      })]
    });

    // BOOKED candidates include reservedSitterId as well as other eligible sitters.
    const candidates = (await call('get', `/staff/appointments/${booked.id}/pets/${petSubId}/candidates`, 'STAFF').expect(200)).body.data.candidates;
    expect(candidates.map(c => c.sitterId)).toEqual(expect.arrayContaining([String(sitterA), String(sitterB)]));
    expect(candidates.find(c => c.sitterId === String(savedBefore.pets[0].reservedSitterId))?.isReserved).toBe(true);

    // Missing photo or blank condition rejected with 422 MSG01.
    const photo1 = await seedCheckInPhoto();
    const missingPhoto = await call('post', `/staff/appointments/${booked.id}/check-in`, 'STAFF').send({
      expectedVersion: 0,
      pets: [{ petId: petSubId, photoIds: [], condition: 'Lông hơi rối ở đuôi', sitterId: String(sitterA) }]
    }).expect(422);
    expect(missingPhoto.body.error.messageCode).toBe('MSG01');

    const missingCondition = await call('post', `/staff/appointments/${booked.id}/check-in`, 'STAFF').send({
      expectedVersion: 0,
      pets: [{ petId: petSubId, photoIds: [photo1], condition: '   ', sitterId: String(sitterA) }]
    }).expect(422);
    expect(missingCondition.body.error.messageCode).toBe('MSG01');

    // Ineligible sitter rejected with 409 GROOMING_SITTER_NOT_ELIGIBLE.
    const ineligibleSitter = await sitter({ codes: ['coat-brushing'] });
    const badSitter = await call('post', `/staff/appointments/${booked.id}/check-in`, 'STAFF').send({
      expectedVersion: 0,
      pets: [{ petId: petSubId, photoIds: [photo1], condition: 'Bé hợp tác tốt', sitterId: String(ineligibleSitter) }]
    }).expect(409);
    expect(badSitter.body.error.code).toBe('GROOMING_SITTER_NOT_ELIGIBLE');

    // IT-FE22-UC59-02/03/04: Valid check-in (concurrent double-submit writes only once, returns MSG143).
    const photo2 = await seedCheckInPhoto();
    const checkInBody = {
      expectedVersion: 0,
      pets: [{
        petId: petSubId,
        photoIds: [photo1, photo2],
        condition: 'Bé hơi sợ máy sấy, cần làm chậm nhẹ nhàng.',
        sitterId: String(sitterA)
      }]
    };
    const [ci1, ci2] = await Promise.all([
      call('post', `/staff/appointments/${booked.id}/check-in`, 'STAFF').send(checkInBody),
      call('post', `/staff/appointments/${booked.id}/check-in`, 'STAFF').send(checkInBody)
    ]);
    expect([ci1.status, ci2.status].sort()).toEqual([200, 409]);
    const ciOk = [ci1, ci2].find(res => res.status === 200);
    expect(ciOk.body.data).toMatchObject({ status: 'CHECKED_IN', version: 1, messageCode: 'MSG143' });

    const checked = await APPOINTMENTS().findById(booked.id).lean();
    expect(checked.status).toBe('CHECKED_IN');
    expect(checked.pets[0].checkInPhotos.map(p => p.storageRef)).toEqual([`private-image:${photo1}`, `private-image:${photo2}`]);
    expect(checked.pets[0].checkInCondition).toBe('Bé hơi sợ máy sấy, cần làm chậm nhẹ nhàng.');
    // GBR-43: no difficulty scale and no price change.
    expect(checked.pets[0].confirmedDifficulty).toBeUndefined();
    expect(checked.pets[0].finalPriceVnd).toBe(savedBefore.pets[0].finalPriceVnd);
    expect(String(checked.pets[0].assignedSitterId)).toBe(String(sitterA));
    expect(String(checked.pets[0].reservedSitterId)).toBe(String(sitterA));

    // Scoped check-in photo read: STAFF/ADMIN allowed, CUSTOMER/PET_SITTER denied.
    await call('get', `/staff/appointments/${booked.id}/photos/${photo1}`, 'ADMIN').expect(200);
    await call('get', `/staff/appointments/${booked.id}/photos/${photo1}`, 'CUSTOMER').expect(403);
    await call('get', `/staff/appointments/${booked.id}/photos/${photo1}`, 'PET_SITTER').expect(403);

    // Grooming Work lists the checked-in pet for sitterA and NOT for sitterB.
    const actorA = registerSitterActor(sitterA);
    const actorB = registerSitterActor(sitterB);
    const workA = (await call('get', `/sitter/work?date=${TODAY}`, actorA).expect(200)).body.data;
    expect(workA.shifts.length).toBeGreaterThan(0);
    expect(workA.totalAssignedPets).toBe(1);
    expect(workA.items[0]).toMatchObject({
      appointmentId: booked.id,
      petId: petSubId,
      petName: 'Milo',
      status: 'CHECKED_IN',
      checkInCondition: 'Bé hơi sợ máy sấy, cần làm chậm nhẹ nhàng.'
    });
    const workB = (await call('get', `/sitter/work?date=${TODAY}`, actorB).expect(200)).body.data;
    expect(workB.items).toHaveLength(0);

    // Reassign before IN_PROGRESS moves pet from sitterA to sitterB.
    const reassigned = (await call('post', `/staff/appointments/${booked.id}/pets/${petSubId}/assign`, 'STAFF')
      .send({ sitterId: String(sitterB), expectedVersion: 1 }).expect(200)).body.data;
    expect(reassigned).toMatchObject({ assignedSitterId: String(sitterB), version: 2 });
    expect((await call('get', `/sitter/work?date=${TODAY}`, actorA).expect(200)).body.data.items).toHaveLength(0);
    expect((await call('get', `/sitter/work?date=${TODAY}`, actorB).expect(200)).body.data.items).toHaveLength(1);

    // Once sitterB starts the pet (IN_PROGRESS), reassignment is rejected with 409 GROOMING_PET_ALREADY_STARTED.
    await call('post', `/sitter/appointments/${booked.id}/pets/${petSubId}/start`, actorB)
      .send({ expectedVersion: 2 }).expect(200);
    const lateReassign = await call('post', `/staff/appointments/${booked.id}/pets/${petSubId}/assign`, 'STAFF')
      .send({ sitterId: String(sitterA), expectedVersion: 3 }).expect(409);
    expect(lateReassign.body.error.code).toBe('GROOMING_PET_ALREADY_STARTED');
  });

  test('IT-FE22-UC59-05: allows late check-in within 30 minutes and lets Staff cancel a pet whose work cannot finish in shift', async () => {
    const shortMorning = [1, 2, 3, 4, 5, 6, 7].map(weekday => ({
      weekday, startLocalTime: '08:00', endLocalTime: '11:30', workLocation: 'SHOP'
    }));
    const sitterA = await sitter({ windows: shortMorning });
    const sitterB = await sitter({ windows: shortMorning });
    const booked = (await bookFor([
      row(pets.Milo, ['pet-bathing']),
      row(pets.Bo, ['hair-trimming'])
    ], { startAt: startOf('10:00') }).expect(201)).body.data;
    const doc = await APPOINTMENTS().findById(booked.id).lean();
    const miloSubId = String(doc.pets[0]._id);
    const boSubId = String(doc.pets[1]._id);

    // Customer arrives 20 minutes late (10:20): Milo (60m -> 11:20) fits, Bo (90m -> 11:50) does NOT fit shift ending 11:30.
    currentNow = at(TODAY, '10:20').getTime();
    await call('post', `/staff/appointments/${booked.id}/pets/${boSubId}/cancel`, 'STAFF').send({
      customerContacted: true, reason: 'Khách đến trễ 20 phút, không kịp cắt tỉa trong ca sáng', expectedVersion: 0
    }).expect(200);

    const photo = await seedCheckInPhoto();
    const ci = (await call('post', `/staff/appointments/${booked.id}/check-in`, 'STAFF').send({
      expectedVersion: 1,
      pets: [{ petId: miloSubId, photoIds: [photo], condition: 'Khách đến muộn 20 phút, bé ổn định', sitterId: String(sitterA) }]
    }).expect(200)).body.data;
    expect(ci).toMatchObject({ status: 'CHECKED_IN', messageCode: 'MSG143' });
    const updated = await APPOINTMENTS().findById(booked.id).lean();
    expect(updated.pets.map(p => p.status)).toEqual(['CHECKED_IN', 'CANCELLED_NO_CHARGE']);
    expect(sitterB).toBeTruthy();
  });

  test('IT-FE22-UC59-07: lets the shop cancel without no-show when no eligible sitter is available and notifies the customer', async () => {
    const sitterA = await sitter();
    const booked = (await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('10:00') }).expect(201)).body.data;
    const doc = await APPOINTMENTS().findById(booked.id).lean();
    const petSubId = String(doc.pets[0]._id);
    await db.collection('sitterstatuses').updateOne({ userId: sitterA }, { $set: { status: 'SUSPENDED' } });
    const cands = (await call('get', `/staff/appointments/${booked.id}/pets/${petSubId}/candidates`, 'STAFF').expect(200)).body.data.candidates;
    expect(cands).toEqual([]);

    const cancelled = (await call('post', `/staff/appointments/${booked.id}/pets/${petSubId}/cancel`, 'STAFF').send({
      customerContacted: true, reason: 'Không còn nhân viên spa đủ điều kiện trong ca', expectedVersion: 0
    }).expect(200)).body.data;
    expect(cancelled).toMatchObject({ appointmentCancelled: true, refundRecordedVnd: 0 });
    const after = await APPOINTMENTS().findById(booked.id).lean();
    expect(after.status).toBe('CANCELLED');
    expect(after.noShow).toBeUndefined();
    expect(await db.collection('notifications').countDocuments({
      recipientId: actors.CUSTOMER.userId, eventType: 'GroomingPetCancelledNoCharge'
    })).toBe(1);
  });

  test('IT-FE22-UC59-08/09: applies configured PricingPolicy surcharge (MAX per exclusiveGroup) only with consent, rejects off-table codes/free-form VND, and cancels only refused pet while others continue', async () => {
    const sitterA = await sitter();
    const sitterB = await sitter();
    const booked = (await bookFor([
      row(pets.Milo, ['pet-bathing']),
      row(pets.Bo, ['pet-bathing'])
    ], { startAt: startOf('10:00') }).expect(201)).body.data;
    const doc = await APPOINTMENTS().findById(booked.id).lean();
    const miloSubId = String(doc.pets[0]._id);
    const boSubId = String(doc.pets[1]._id);
    const photo = await seedCheckInPhoto();

    // Free-form surchargeVnd rejected (422).
    await call('post', `/staff/appointments/${booked.id}/check-in`, 'STAFF').send({
      expectedVersion: 0,
      pets: [
        { petId: miloSubId, photoIds: [photo], condition: 'Lông rối', sitterId: String(sitterA), surchargeVnd: 99999 },
        { petId: boSubId, photoIds: [photo], condition: 'Bình thường', sitterId: String(sitterB) }
      ]
    }).expect(422);

    // Off-table rule code or WEIGHT rule rejected (422).
    await call('post', `/staff/appointments/${booked.id}/check-in`, 'STAFF').send({
      expectedVersion: 0,
      pets: [
        { petId: miloSubId, photoIds: [photo], condition: 'Lông rối', sitterId: String(sitterA), surchargeRuleCode: 'invented-fee', surchargeConsent: true },
        { petId: boSubId, photoIds: [photo], condition: 'Bình thường', sitterId: String(sitterB) }
      ]
    }).expect(422);

    // Two rules in the SAME exclusiveGroup (COAT_SKIN: tangled-coat 15% + muddy-coat 40%): only MAX (40% of 100k = 40,000 VND) is charged!
    // Meanwhile customer refuses surcharge on Bo -> Bo is cancelled without charge while Milo is checked in!
    const res = (await call('post', `/staff/appointments/${booked.id}/check-in`, 'STAFF').send({
      expectedVersion: 0,
      pets: [
        {
          petId: miloSubId, photoIds: [photo], condition: 'Lông dính bùn và rối nhiều hơn khách khai',
          sitterId: String(sitterA), surchargeRuleCodes: ['tangled-coat', 'muddy-coat'], surchargeConsent: true
        },
        {
          petId: boSubId, surchargeRuleCode: 'fleas', surchargeConsent: false
        }
      ]
    }).expect(200)).body.data;
    expect(res).toMatchObject({
      status: 'CHECKED_IN',
      checkedInPetIds: [miloSubId],
      cancelledPetIds: [boSubId],
      messageCode: 'MSG143'
    });

    const saved = await APPOINTMENTS().findById(booked.id).lean();
    // Milo: finalPriceVnd is UNCHANGED (110k); surcharge stored separately (40k = MAX of 15% & 40% on 100k base).
    expect(saved.pets[0].finalPriceVnd).toBe(110000);
    expect(saved.pets[0].surchargeVnd).toBe(40000);
    expect(saved.pets[0].surchargeConsent).toBe(true);
    expect(saved.pets[0].surchargeRuleCode).toBe('muddy-coat');
    // Bo: cancelled without charge, customer notified.
    expect(saved.pets[1].status).toBe('CANCELLED_NO_CHARGE');
    expect(saved.pets[1].surchargeConsent).toBe(false);
    expect(await db.collection('notifications').countDocuments({
      recipientId: actors.CUSTOMER.userId, eventType: 'GroomingPetCancelledNoCharge'
    })).toBe(1);
  });

  test('IT-FE22-UC59-10 & IT-FE22-UC91-01..09: independent multi-pet check-in, Grooming Work lifecycle, safety stop profile note, future notes without mutating checkInCondition, role isolation and single pickup notification', async () => {
    const sitterA = await sitter();
    const sitterB = await sitter();
    const actorA = registerSitterActor(sitterA);
    const actorB = registerSitterActor(sitterB);

    const rows = [row(pets.Milo, ['pet-bathing']), row(pets.Bo, ['pet-bathing'])];
    const total = await totalOf(rows);
    const bookingPets = [{ ...rows[0], careNote: 'Sợ tiếng máy sấy' }, rows[1]];
    const booked = (await book(payload(bookingPets, total, startOf('10:00'))).expect(201)).body.data;
    const initial = await APPOINTMENTS().findById(booked.id).lean();
    const miloSubId = String(initial.pets[0]._id);
    const boSubId = String(initial.pets[1]._id);
    const photoMilo = await seedCheckInPhoto();
    const photoBo = await seedCheckInPhoto();

    // IT-FE22-UC59-10: independent photos, conditions and distinct sitters per pet.
    await call('post', `/staff/appointments/${booked.id}/check-in`, 'STAFF').send({
      expectedVersion: 0,
      pets: [
        { petId: miloSubId, photoIds: [photoMilo], condition: 'Milo ngoan, lông hơi khô', sitterId: String(sitterA) },
        { petId: boSubId, photoIds: [photoBo], condition: 'Bơ hơi nhát khi chạm chân', sitterId: String(sitterB) }
      ]
    }).expect(200);

    // IT-FE22-UC91-01: each sitter sees ONLY their own assigned pet.
    const listA = (await call('get', `/sitter/work?date=${TODAY}`, actorA).expect(200)).body.data;
    const listB = (await call('get', `/sitter/work?date=${TODAY}`, actorB).expect(200)).body.data;
    expect(listA.items.map(item => item.petId)).toEqual([miloSubId]);
    expect(listB.items.map(item => item.petId)).toEqual([boSubId]);

    expect(listA.items[0].careNote).toBe('Sợ tiếng máy sấy');
    expect(listB.items[0]).not.toHaveProperty('careNote');
    const detail = (await call('get', `/staff/appointments/${booked.id}`, 'STAFF').expect(200)).body.data;
    expect(detail.pets.find(p => p.id === miloSubId).careNote).toBe('Sợ tiếng máy sấy');

    // IT-FE22-UC91-08: sitterA cannot start/ready/stop/note sitterB's pet (403).
    await call('post', `/sitter/appointments/${booked.id}/pets/${boSubId}/start`, actorA).send({}).expect(403);
    await call('post', `/sitter/appointments/${booked.id}/pets/${boSubId}/stop`, actorA).send({ reason: 'Test' }).expect(403);
    await call('post', `/sitter/appointments/${booked.id}/pets/${boSubId}/notes`, actorA).send({ note: 'Test' }).expect(403);

    // IT-FE22-UC91-02 & 09: sitterA starts Milo -> only Milo moves to IN_PROGRESS.
    await call('post', `/sitter/appointments/${booked.id}/pets/${miloSubId}/start`, actorA).send({ expectedVersion: 1 }).expect(200);
    let current = await APPOINTMENTS().findById(booked.id).lean();
    expect(current.pets.map(p => p.status)).toEqual(['IN_PROGRESS', 'CHECKED_IN']);

    // IT-FE22-UC91-07: sitterA saves a note to Milo's Pet Profile (MSG51) without changing current checkInCondition.
    await call('post', `/sitter/appointments/${booked.id}/pets/${miloSubId}/notes`, actorA)
      .set('Idempotency-Key', 'uc91-07-blank-key')
      .send({ note: '   ' }).expect(422);
    const savedNote = (await call('post', `/sitter/appointments/${booked.id}/pets/${miloSubId}/notes`, actorA)
      .set('Idempotency-Key', 'uc91-07-milo-note-01')
      .send({ note: 'Milo nhạy cảm quanh tai trái, nên sấy mức nhẹ ở lần sau.' }).expect(200)).body.data;
    expect(savedNote.messageCode).toBe('MSG51');
    expect(savedNote.duplicate).toBe(false);

    // Note is stored on Pet.groomingNotes, hidden from default Pet queries / customer view, visible to Staff & assigned Sitter.
    const petDefault = await repository.models.Pet.findById(pets.Milo._id).lean();
    expect(petDefault.groomingNotes).toBeUndefined();
    const petWithNotes = await db.collection('pets').findOne({ _id: pets.Milo._id });
    expect(petWithNotes.groomingNotes).toHaveLength(1);
    expect(petWithNotes.groomingNotes[0].text).toBe('Milo nhạy cảm quanh tai trái, nên sấy mức nhẹ ở lần sau.');
    const staffDetail = (await call('get', `/staff/appointments/${booked.id}`, 'STAFF').expect(200)).body.data;
    expect(staffDetail.pets[0].checkInCondition).toBe('Milo ngoan, lông hơi khô');
    expect(staffDetail.pets[0].groomingNotes[0].text).toBe('Milo nhạy cảm quanh tai trái, nên sấy mức nhẹ ở lần sau.');
    const customerRead = (await call('get', `/appointments/${booked.id}`, 'CUSTOMER').expect(200)).body.data;
    expect(JSON.stringify(customerRead)).not.toContain('nhạy cảm quanh tai trái');

    // IT-FE22-UC91-03 & 04: sitterA marks Milo READY (MSG144); Bo is still CHECKED_IN -> NO pickup notification yet!
    const readyA = (await call('post', `/sitter/appointments/${booked.id}/pets/${miloSubId}/ready`, actorA)
      .send({ expectedVersion: 2 }).expect(200)).body.data;
    expect(readyA).toMatchObject({
      petName: 'Milo',
      status: 'READY',
      allPetsFinished: false,
      customerNotified: false,
      messageCode: 'MSG144',
      message: 'Milo đã sẵn sàng. Khách sẽ được báo khi mọi bé của lịch đã xong.'
    });
    expect(await db.collection('notifications').countDocuments({
      recipientId: actors.CUSTOMER.userId, eventType: 'GroomingReadyForPickup'
    })).toBe(0);

    // IT-FE22-UC91-06 & 05: sitterB starts Bo, blank stop reason rejected (422 MSG01), valid safety stop saves reason to Bo's profile,
    // excludes Bo from payable amount, sends NO separate stop notification, and sends EXACTLY ONE pickup notification!
    await call('post', `/sitter/appointments/${booked.id}/pets/${boSubId}/start`, actorB).send({ expectedVersion: 3 }).expect(200);
    const blankStop = await call('post', `/sitter/appointments/${booked.id}/pets/${boSubId}/stop`, actorB)
      .send({ reason: '  ', expectedVersion: 4 }).expect(422);
    expect(blankStop.body.error.messageCode).toBe('MSG01');

    const stoppedB = (await call('post', `/sitter/appointments/${booked.id}/pets/${boSubId}/stop`, actorB)
      .send({ reason: 'Bơ hoảng sợ và cắn khi mở máy sấy, dừng để đảm bảo an toàn.', expectedVersion: 4 }).expect(200)).body.data;
    expect(stoppedB).toMatchObject({
      petName: 'Bơ',
      status: 'STOPPED',
      allPetsFinished: true,
      customerNotified: true,
      messageCode: 'MSG145',
      message: 'Bơ đã được dừng. Lý do đã được ghi vào hồ sơ thú cưng.'
    });

    const boProfile = await db.collection('pets').findOne({ _id: pets.Bo._id });
    expect(boProfile.groomingNotes).toHaveLength(1);
    expect(boProfile.groomingNotes[0]).toMatchObject({
      kind: 'SAFETY_STOP',
      text: 'Bơ hoảng sợ và cắn khi mở máy sấy, dừng để đảm bảo an toàn.'
    });

    // Customer received ONLY the single GroomingReadyForPickup notification (no separate safety-stop notification).
    const customerNotifs = await db.collection('notifications').find({ recipientId: actors.CUSTOMER.userId }).toArray();
    expect(customerNotifs).toHaveLength(1);
    expect(customerNotifs[0].eventType).toBe('GroomingReadyForPickup');

    // Appointment is now READY_FOR_HANDBACK and payable excludes STOPPED Bo (only Milo's 110,000 VND).
    const finalDetail = (await call('get', `/staff/appointments/${booked.id}`, 'STAFF').expect(200)).body.data;
    expect(finalDetail.displayStatus).toBe('READY_FOR_HANDBACK');
    expect(finalDetail.payable).toMatchObject({
      readyPetCount: 1,
      serviceSubtotalVnd: 110000,
      remainingDueVnd: 110000
    });
  });

  test('UC-91 concurrent completion of the final two pets notifies the customer exactly once', async () => {
    const sitterA = await sitter();
    const sitterB = await sitter();
    const actorA = registerSitterActor(sitterA);
    const actorB = registerSitterActor(sitterB);
    const booked = (await bookFor([
      row(pets.Milo, ['pet-bathing']),
      row(pets.Bo, ['pet-bathing'])
    ], { startAt: startOf('10:00') }).expect(201)).body.data;
    const doc = await APPOINTMENTS().findById(booked.id).lean();
    const miloSubId = String(doc.pets[0]._id);
    const boSubId = String(doc.pets[1]._id);
    const photo = await seedCheckInPhoto();

    await call('post', `/staff/appointments/${booked.id}/check-in`, 'STAFF').send({
      expectedVersion: 0,
      pets: [
        { petId: miloSubId, photoIds: [photo], condition: 'Ổn định', sitterId: String(sitterA) },
        { petId: boSubId, photoIds: [photo], condition: 'Ổn định', sitterId: String(sitterB) }
      ]
    }).expect(200);
    await call('post', `/sitter/appointments/${booked.id}/pets/${miloSubId}/start`, actorA).send({}).expect(200);
    await call('post', `/sitter/appointments/${booked.id}/pets/${boSubId}/start`, actorB).send({}).expect(200);

    // Finish both pets concurrently (omit expectedVersion to race directly on MongoDB version guard/retries).
    const [r1, r2] = await Promise.all([
      call('post', `/sitter/appointments/${booked.id}/pets/${miloSubId}/ready`, actorA).send({}),
      call('post', `/sitter/appointments/${booked.id}/pets/${boSubId}/ready`, actorB).send({})
    ]);
    // Retry whichever got a version conflict so both finish.
    if (r1.status === 409) await call('post', `/sitter/appointments/${booked.id}/pets/${miloSubId}/ready`, actorA).send({}).expect(200);
    if (r2.status === 409) await call('post', `/sitter/appointments/${booked.id}/pets/${boSubId}/ready`, actorB).send({}).expect(200);

    expect(await db.collection('notifications').countDocuments({
      recipientId: actors.CUSTOMER.userId, eventType: 'GroomingReadyForPickup'
    })).toBe(1);
  });

  test('UC-91 PR690 [P2]: pet profile notes enforce open-appointment scope, 25x idempotent replay, max 5 per appointment, sitter authorization, 5-note hot slice and 20/page history', async () => {
    const sitterA = await sitter();
    const sitterB = await sitter();
    const actorA = registerSitterActor(sitterA);
    const actorB = registerSitterActor(sitterB);

    const booked = (await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('09:00') }).expect(201)).body.data;
    const initial = await APPOINTMENTS().findById(booked.id).lean();
    const miloSubId = String(initial.pets[0]._id);

    const photo = await seedCheckInPhoto();
    await call('post', `/staff/appointments/${booked.id}/check-in`, 'STAFF').send({
      expectedVersion: 0,
      pets: [{ petId: miloSubId, photoIds: [photo], condition: 'Milo bình thường', sitterId: String(sitterA) }]
    }).expect(200);

    // Missing retry key is rejected with 422; unassigned sitterB is rejected with 403 for both write and read.
    await call('post', `/sitter/appointments/${booked.id}/pets/${miloSubId}/notes`, actorA)
      .send({ note: 'Thiếu khoá chống lặp' }).expect(422);
    await call('post', `/sitter/appointments/${booked.id}/pets/${miloSubId}/notes`, actorB)
      .set('Idempotency-Key', 'note-unassigned-001')
      .send({ note: 'Không được giao bé' }).expect(403);
    await call('get', `/sitter/appointments/${booked.id}/pets/${miloSubId}/notes?page=1&limit=20`, actorB).expect(403);

    // Customer cannot read paginated notes via either sitter or staff endpoint.
    await call('get', `/sitter/appointments/${booked.id}/pets/${miloSubId}/notes?page=1&limit=20`, 'CUSTOMER').expect(403);
    await call('get', `/staff/appointments/${booked.id}/pets/${miloSubId}/notes?page=1&limit=20`, 'CUSTOMER').expect(403);

    // 25 repeated submissions with the SAME key and 1,000-char text create EXACTLY 1 note.
    const maxLenText = 'A'.repeat(1000);
    const first = (await call('post', `/sitter/appointments/${booked.id}/pets/${miloSubId}/notes`, actorA)
      .set('Idempotency-Key', 'note-replay-25x-key')
      .send({ note: maxLenText }).expect(200)).body.data;
    expect(first.duplicate).toBe(false);
    expect(first.messageCode).toBe('MSG51');

    const replays = await Promise.all(Array.from({ length: 24 }, () =>
      call('post', `/sitter/appointments/${booked.id}/pets/${miloSubId}/notes`, actorA)
        .set('Idempotency-Key', 'note-replay-25x-key')
        .send({ note: maxLenText })
    ));
    for (const res of replays) {
      expect(res.status).toBe(200);
      expect(res.body.data.duplicate).toBe(true);
      expect(res.body.data.note.text).toBe(maxLenText);
      expect(res.body.data.note.createdAt).toBe(first.note.createdAt);
    }
    let petDoc = await db.collection('pets').findOne({ _id: pets.Milo._id });
    expect(petDoc.groomingNotes).toHaveLength(1);

    // Reusing the same key with different text is rejected with 409 IDEMPOTENCY_CONFLICT.
    const conflict = await call('post', `/sitter/appointments/${booked.id}/pets/${miloSubId}/notes`, actorA)
      .set('Idempotency-Key', 'note-replay-25x-key')
      .send({ note: 'Nội dung khác dùng lại cùng khoá' }).expect(409);
    expect(conflict.body.error.code).toBe('IDEMPOTENCY_CONFLICT');

    // Add 4 more distinct keys (total 5 NOTE entries); a SAFETY_STOP does NOT count toward the 5-note cap.
    for (let i = 2; i <= 5; i += 1) {
      await call('post', `/sitter/appointments/${booked.id}/pets/${miloSubId}/notes`, actorA)
        .send({ note: `Ghi chú lần ${i}`, clientNoteId: `note-distinct-key-0${i}` }).expect(200);
    }
    await call('post', `/sitter/appointments/${booked.id}/pets/${miloSubId}/stop`, actorA)
      .send({ reason: 'Bé hoảng sợ khi mở máy sấy.', expectedVersion: 1 }).expect(200);

    // 6th distinct NOTE key in the same appointment is blocked with 409 and clear Vietnamese copy (no R3 code).
    const sixth = await call('post', `/sitter/appointments/${booked.id}/pets/${miloSubId}/notes`, actorA)
      .set('Idempotency-Key', 'note-distinct-key-06')
      .send({ note: 'Ghi chú thứ 6 vượt giới hạn' }).expect(409);
    expect(sixth.body.error.code).toBe('GROOMING_NOTE_LIMIT_REACHED');
    expect(sixth.body.error.message).toMatch(/tối đa 5 ghi chú/i);
    expect(sixth.body.error.message).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);

    petDoc = await db.collection('pets').findOne({ _id: pets.Milo._id });
    expect(petDoc.groomingNotes.filter(n => n.kind === 'NOTE')).toHaveLength(5);
    expect(petDoc.groomingNotes.filter(n => n.kind === 'SAFETY_STOP')).toHaveLength(1);

    // Reproducing the exact review scenario: once the appointment is HANDED_BACK_PAID, NOT_PAID or CLOSED_NO_CHARGE,
    // submitting notes is blocked with 409 and adds 0 elements.
    const countBeforeClose = petDoc.groomingNotes.length;
    for (const closedStatus of ['HANDED_BACK_PAID', 'NOT_PAID', 'CLOSED_NO_CHARGE']) {
      await db.collection('groomingappointments').updateOne(
        { _id: new mongoose.Types.ObjectId(booked.id) },
        { $set: { status: closedStatus, handedBackAt: new Date(NOW), closedAt: new Date(NOW) } }
      );
      const closedAttempt = await call('post', `/sitter/appointments/${booked.id}/pets/${miloSubId}/notes`, actorA)
        .set('Idempotency-Key', `note-after-${closedStatus.toLowerCase()}`)
        .send({ note: maxLenText }).expect(409);
      expect(closedAttempt.body.error.code).toBe('GROOMING_NOTE_NOT_ALLOWED');
      expect(closedAttempt.body.error.message).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);
    }
    await db.collection('groomingappointments').updateOne(
      { _id: new mongoose.Types.ObjectId(booked.id) },
      { $set: { status: 'HANDED_BACK_PAID', handedBackAt: new Date(NOW), closedAt: new Date(NOW) } }
    );
    expect((await db.collection('pets').findOne({ _id: pets.Milo._id })).groomingNotes).toHaveLength(countBeforeClose);
    await call('get', `/sitter/appointments/${booked.id}/pets/${miloSubId}/notes?page=1&limit=21`, actorA).expect(422);

    // Hot slice & paginated history: seed 30 historical notes on Milo (oldest #01 .. newest #30).
    const thirtyNotes = Array.from({ length: 30 }, (_, idx) => ({
      text: `Lịch sử ghi chú #${String(idx + 1).padStart(2, '0')}`,
      kind: 'NOTE',
      appointmentId: new mongoose.Types.ObjectId(),
      appointmentCode: `GR-70${String(idx + 1).padStart(2, '0')}`,
      clientNoteId: `seed-hist-note-${String(idx + 1).padStart(2, '0')}`,
      createdBy: sitterA,
      createdByName: 'Sitter A',
      createdAt: new Date(NOW - (30 - idx) * 60000)
    }));
    await db.collection('pets').updateOne({ _id: pets.Milo._id }, { $set: { groomingNotes: thirtyNotes } });

    // listWork returns ONLY the 5 newest notes + groomingNotesTotal = 30 + canAddNote = false (HANDED_BACK_PAID).
    const workData = (await call('get', `/sitter/work?date=${TODAY}`, actorA).expect(200)).body.data;
    expect(workData.items).toHaveLength(1);
    expect(workData.items[0].canAddNote).toBe(false);
    expect(workData.items[0].groomingNotesTotal).toBe(30);
    expect(workData.items[0].groomingNotes.map(n => n.text)).toEqual([
      'Lịch sử ghi chú #30', 'Lịch sử ghi chú #29', 'Lịch sử ghi chú #28', 'Lịch sử ghi chú #27', 'Lịch sử ghi chú #26'
    ]);

    // Staff detail & list also return ONLY the 5 newest notes + groomingNotesTotal = 30.
    const staffDetail = (await call('get', `/staff/appointments/${booked.id}`, 'STAFF').expect(200)).body.data;
    expect(staffDetail.pets[0].groomingNotesTotal).toBe(30);
    expect(staffDetail.pets[0].groomingNotes.map(n => n.text)).toEqual([
      'Lịch sử ghi chú #30', 'Lịch sử ghi chú #29', 'Lịch sử ghi chú #28', 'Lịch sử ghi chú #27', 'Lịch sử ghi chú #26'
    ]);

    // Paginated history (20/page, newest first) for assigned sitter and Staff:
    // page 1 -> #30..#11 (20 items, hasMore: true); page 2 -> #10..#01 (10 items, hasMore: false).
    const sitterPage1 = (await call('get', `/sitter/appointments/${booked.id}/pets/${miloSubId}/notes?page=1&limit=20`, actorA)
      .expect(200)).body.data;
    expect(sitterPage1.total).toBe(30);
    expect(sitterPage1.hasMore).toBe(true);
    expect(sitterPage1.items).toHaveLength(20);
    expect(sitterPage1.items[0].text).toBe('Lịch sử ghi chú #30');
    expect(sitterPage1.items[19].text).toBe('Lịch sử ghi chú #11');

    const sitterPage2 = (await call('get', `/sitter/appointments/${booked.id}/pets/${miloSubId}/notes?page=2&limit=20`, actorA)
      .expect(200)).body.data;
    expect(sitterPage2.total).toBe(30);
    expect(sitterPage2.hasMore).toBe(false);
    expect(sitterPage2.items).toHaveLength(10);
    expect(sitterPage2.items[0].text).toBe('Lịch sử ghi chú #10');
    expect(sitterPage2.items[9].text).toBe('Lịch sử ghi chú #01');

    const staffPage2 = (await call('get', `/staff/appointments/${booked.id}/pets/${miloSubId}/notes?page=2&limit=20`, 'STAFF')
      .expect(200)).body.data;
    expect(staffPage2.items.map(n => n.text)).toEqual(sitterPage2.items.map(n => n.text));

    // All 30 notes remain intact in Pet.groomingNotes (no truncation/deletion) and hidden from default Pet queries.
    expect((await db.collection('pets').findOne({ _id: pets.Milo._id })).groomingNotes).toHaveLength(30);
    expect((await repository.models.Pet.findById(pets.Milo._id).lean()).groomingNotes).toBeUndefined();
  });
});

describe('customer cancellation (ST-GRM-07, GBR-40)', () => {
  const HOTLINE = '024-7300-8899';
  const mine = more => ({ customerId: new mongoose.Types.ObjectId(actors.CUSTOMER.userId), ...more });
  const cancel = (id, role = 'CUSTOMER', csrf = true, body = {}) => call('post', `/appointments/${id}/cancel`, role, csrf).send(body);

  test('ST-GRM-07: cancels an appointment 3 hours away at no charge, frees the slot for others, and lets the same pet rebook the same hour', async () => {
    await startApp({ hotline: HOTLINE });
    await sitter();
    const booked = (await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('11:00') }).expect(201)).body.data;
    const otherPet = await petOf('CUSTOMER2', 'Lu');
    const slotsFor = async (role, ...petRows) => (await call('post', '/slots', role).send(slotBody(TODAY, ...petRows)).expect(200)).body.data.slots;
    expect((await slotsFor('CUSTOMER2', { petId: String(otherPet._id), serviceIds: [sid('pet-bathing')] }))
      .find(slot => slot.time === '11:00')?.state).toBe('FULL');

    const cancelled = (await cancel(booked.id).expect(200)).body.data;
    expect(cancelled).toMatchObject({
      id: booked.id, code: booked.code, status: 'CANCELLED', depositRequired: false,
      cancellation: { at: new Date(NOW).toISOString(), byRole: 'CUSTOMER' }
    });
    expect(cancelled.pets.every(pet => pet.status === 'CANCELLED_NO_CHARGE')).toBe(true);
    expect(JSON.stringify(cancelled)).not.toContain('byUserId');

    const saved = await APPOINTMENTS().findById(booked.id).select('+requestReceipt').lean();
    expect(saved).toMatchObject({
      status: 'CANCELLED', version: 1, closedAt: new Date(NOW),
      cancellation: { at: new Date(NOW), byRole: 'CUSTOMER', byUserId: new mongoose.Types.ObjectId(actors.CUSTOMER.userId) }
    });
    expect(saved.payment).toBeUndefined();
    expect(saved.pets.every(pet => pet.status === 'CANCELLED_NO_CHARGE')).toBe(true);
    expect(saved.requestReceipt.result.status).toBe('BOOKED');
    expect(await held('11:00')).toBeUndefined();

    // Slot opens again for another customer and the same pet can rebook the same hour.
    expect((await slotsFor('CUSTOMER2', { petId: String(otherPet._id), serviceIds: [sid('pet-bathing')] }))
      .find(slot => slot.time === '11:00')?.state).toBe('AVAILABLE');
    const rebooked = (await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('11:00') }).expect(201)).body.data;
    expect(rebooked.id).not.toBe(booked.id);
    expect(await held('11:00')).toBe(1);
  });

  test('IT-FE22-UC58-11 / ST-GRM-07: allows cancellation at the exact 2-hour boundary and frees multi-pet slots', async () => {
    await startApp({ hotline: HOTLINE });
    await sitter(); await sitter();
    const booked = (await bookFor([row(pets.Milo, ['pet-bathing']), row(pets.Bo, ['pet-bathing'])], { startAt: startOf('10:00') }).expect(201)).body.data;
    expect(await held('10:00')).toBe(2);

    const response = await cancel(booked.id).expect(200);
    expect(response.body.data.status).toBe('CANCELLED');
    expect(response.body.data.pets.map(pet => pet.status)).toEqual(['CANCELLED_NO_CHARGE', 'CANCELLED_NO_CHARGE']);
    expect(await held('10:00')).toBeUndefined();

    const otherPet = await petOf('CUSTOMER2', 'Lu');
    await bookFor([row(otherPet, ['pet-bathing'])], { startAt: startOf('10:00'), role: 'CUSTOMER2' }).expect(201);
  });

  test('ST-GRM-07: refuses cancellation less than 2 hours before start (1 hour and 1ms past boundary) with GROOMING_CANCEL_TOO_LATE and hotline (MSG159)', async () => {
    await startApp({ hotline: HOTLINE });
    await sitter();
    const booked = (await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('09:00') }).expect(201)).body.data;
    // 1 hour before 09:00 (NOW = 08:00).
    const oneHour = await cancel(booked.id).expect(409);
    expect(oneHour.body.error).toMatchObject({
      code: 'GROOMING_CANCEL_TOO_LATE',
      hotline: HOTLINE,
      startAt: startOf('09:00')
    });
    expect(oneHour.body.error.message).toContain(HOTLINE);
    expect((await APPOINTMENTS().findById(booked.id).lean()).status).toBe('BOOKED');
    expect(await held('09:00')).toBe(1);

    // 1ms inside the 2-hour cutoff for a 10:00 appointment.
    const bookedTen = (await bookFor([row(pets.Bo, ['pet-bathing'])], { startAt: startOf('10:00') }).expect(201)).body.data;
    currentNow = at(TODAY, '08:00').getTime() + 1;
    const justLate = await cancel(bookedTen.id).expect(409);
    expect(justLate.body.error.code).toBe('GROOMING_CANCEL_TOO_LATE');
    expect((await APPOINTMENTS().findById(bookedTen.id).lean()).status).toBe('BOOKED');
  });

  test('refuses cancellation without hotline configured cleanly (no null text)', async () => {
    await sitter();
    const booked = (await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('09:00') }).expect(201)).body.data;
    const response = await cancel(booked.id).expect(409);
    expect(response.body.error).toMatchObject({ code: 'GROOMING_CANCEL_TOO_LATE', hotline: null });
    expect(response.body.error.message).not.toContain('null');
  });

  test('enforces ownership, authentication, role, CSRF and strict body validation', async () => {
    await sitter();
    const booked = (await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('11:00') }).expect(201)).body.data;
    await cancel(booked.id, null).expect(401);
    await cancel(booked.id, 'CUSTOMER', false).expect(403);
    for (const role of ['STAFF', 'PET_SITTER', 'ADMIN']) await cancel(booked.id, role).expect(403);
    await cancel(booked.id, 'CUSTOMER2').expect(404);
    await cancel(String(oid())).expect(404);
    await cancel('not-an-id').expect(404);
    await cancel(booked.id, 'CUSTOMER', true, { unexpected: true }).expect(422);
    expect((await APPOINTMENTS().findById(booked.id).lean()).status).toBe('BOOKED');
  });

  test('refuses second cancellation, checked-in and closed appointments without modifying state', async () => {
    await sitter();
    const booked = (await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('11:00') }).expect(201)).body.data;
    await cancel(booked.id).expect(200);
    const afterFirst = await APPOINTMENTS().findById(booked.id).lean();
    const second = await cancel(booked.id).expect(409);
    expect(second.body.error.code).toBe('GROOMING_APPOINTMENT_NOT_CANCELLABLE');
    expect((await APPOINTMENTS().findById(booked.id).lean()).version).toBe(afterFirst.version);

    for (const status of ['CHECKED_IN', 'HANDED_BACK_PAID', 'NO_SHOW', 'CLOSED_NO_CHARGE']) {
      const seeded = await seed({ code: `GR-09${status.slice(0, 2)}`, status, times: ['11:00'], more: mine({ code: `GR-900${['CHECKED_IN', 'HANDED_BACK_PAID', 'NO_SHOW', 'CLOSED_NO_CHARGE'].indexOf(status)}` }) });
      const res = await cancel(String(seeded._id)).expect(409);
      expect(res.body.error.code).toBe('GROOMING_APPOINTMENT_NOT_CANCELLABLE');
      expect((await APPOINTMENTS().findById(seeded._id).lean()).status).toBe(status);
    }
  });

  test('still allows customer cancellation even if the reserved employee was suspended afterwards', async () => {
    const employeeId = await sitter();
    const booked = (await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('11:00') }).expect(201)).body.data;
    await db.collection('sitterstatuses').updateOne({ userId: employeeId }, { $set: { status: 'SUSPENDED' } });
    const response = await cancel(booked.id).expect(200);
    expect(response.body.data.status).toBe('CANCELLED');
  });

  test('serializes concurrent double-cancel and concurrent cancel + booking on the same slot without corrupting holds', async () => {
    await sitter();
    const first = (await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('11:00') }).expect(201)).body.data;
    const [c1, c2] = await Promise.all([cancel(first.id), cancel(first.id)]);
    expect([c1.status, c2.status].sort()).toEqual([200, 409]);
    expect((await APPOINTMENTS().findById(first.id).lean()).version).toBe(1);

    // Book again, then race Customer 1 cancelling with Customer 2 booking the exact same single-sitter slot.
    const second = (await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('11:00') }).expect(201)).body.data;
    const lu = await petOf('CUSTOMER2', 'Lu');
    const c2Rows = [row(lu, ['pet-bathing'])];
    const c2Body = payload(c2Rows, await totalOf(c2Rows, 'CUSTOMER2'), startOf('11:00'));
    const [cancelRes, bookRes] = await Promise.all([
      cancel(second.id),
      book(c2Body, 'synthetic-race-cancel-book', 'CUSTOMER2')
    ]);
    expect(cancelRes.status).toBe(200);
    expect([201, 409]).toContain(bookRes.status);
    if (bookRes.status === 201) {
      expect(await held('11:00')).toBe(1);
    } else {
      expect(bookRes.body.error.code).toBe('GROOMING_SLOT_TAKEN');
      expect(await held('11:00')).toBeUndefined();
      // Immediately afterwards, Customer 2 can book the freed slot cleanly.
      await book(c2Body, 'synthetic-after-cancel-book', 'CUSTOMER2').expect(201);
      expect(await held('11:00')).toBe(1);
    }
  });
});

describe('grooming no-show (GBR-40, GBR-51, GBR-53, UC-58, UC-59)', () => {
  const HOTLINE = '024-7300-8899';
  const mine = more => ({ customerId: new mongoose.Types.ObjectId(actors.CUSTOMER.userId), ...more });
  const markNoShow = (id, body = {}, role = 'STAFF', csrf = true) =>
    call('post', `/staff/appointments/${id}/no-show`, role, csrf).send(body);
  const staffBookings = async query => (await request(base).get('/api/v1/staff/bookings')
    .query({ workflow: 'GROOMING', ...query }).set('x-test-role', 'STAFF').expect(200)).body.data.items;
  const facilitySchedule = async () => (await call('get', `/staff/facility-schedule?date=${TODAY}&workflow=GROOMING`, 'STAFF')
    .expect(200)).body.data.items;

  beforeEach(async () => {
    await db.collection('notifications').deleteMany({});
    await db.collection('refunds').deleteMany({});
  });

  test('IT-FE22-UC59-06: rejects no-show before 30 minutes and records no-show at exact 30 minutes, releasing slots without charging or notifying the customer', async () => {
    await startApp({ hotline: HOTLINE });
    await sitter();
    const booked = (await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('09:00') }).expect(201)).body.data;
    const otherPet = await petOf('CUSTOMER2', 'Lu');

    // Before 30 minutes (09:29:59.999) -> rejected; staff list shows disabled no-show button.
    currentNow = at(TODAY, '09:00').getTime() + 30 * 60000 - 1;
    const listBefore = (await call('get', '/staff/appointments', 'STAFF').expect(200)).body.data;
    expect(listBefore.items.find(item => item.id === booked.id)).toMatchObject({
      code: booked.code, status: 'BOOKED', canShowNoShowAction: true, canMarkNoShow: false
    });
    const tooEarly = await markNoShow(booked.id, { expectedVersion: 0 }).expect(409);
    expect(tooEarly.body.error.code).toBe('GROOMING_NO_SHOW_TOO_EARLY');
    expect((await APPOINTMENTS().findById(booked.id).lean()).status).toBe('BOOKED');

    // At exact 30 minutes (09:30:00.000) -> allowed!
    currentNow = at(TODAY, '09:00').getTime() + 30 * 60000;
    const listAtBoundary = (await call('get', '/staff/appointments', 'STAFF').expect(200)).body.data;
    expect(listAtBoundary.items.find(item => item.id === booked.id)).toMatchObject({
      code: booked.code, status: 'BOOKED', canShowNoShowAction: true, canMarkNoShow: true
    });

    // Role / auth / CSRF / validation gates.
    await markNoShow(booked.id, {}, null).expect(401);
    await markNoShow(booked.id, {}, 'CUSTOMER').expect(403);
    await markNoShow(booked.id, {}, 'PET_SITTER').expect(403);
    await markNoShow(booked.id, {}, 'STAFF', false).expect(403);
    await markNoShow(booked.id, { unexpected: true }).expect(422);

    const recorded = (await markNoShow(booked.id, { expectedVersion: 0 }).expect(200)).body.data;
    expect(recorded).toMatchObject({
      appointmentId: booked.id,
      code: booked.code,
      status: 'NO_SHOW',
      version: 1,
      refundRecordedVnd: 0,
      retainedVnd: 0,
      pickupFeeRetainedVnd: 0,
      refundIds: [],
      messageCode: 'MSG142',
      noShow: { at: new Date(currentNow).toISOString(), byStaffId: actors.STAFF.userId }
    });

    const saved = await APPOINTMENTS().findById(booked.id).lean();
    expect(saved).toMatchObject({
      status: 'NO_SHOW',
      version: 1,
      closedAt: new Date(currentNow),
      noShow: { at: new Date(currentNow), byStaffId: new mongoose.Types.ObjectId(actors.STAFF.userId) }
    });
    expect(saved.pets.every(pet => pet.status === 'CANCELLED_NO_CHARGE')).toBe(true);
    // Online booking: never charged, no payment, no refunds, no customer notification.
    expect(saved.payment).toBeUndefined();
    expect(saved.prepaid).toBeUndefined();
    expect(await db.collection('refunds').countDocuments({ appointmentId: saved._id })).toBe(0);
    expect(await db.collection('notifications').countDocuments({ recipientId: actors.CUSTOMER.userId })).toBe(0);
    expect(await staffBookings()).toContainEqual(expect.objectContaining({
      id: booked.id, state: 'NO_SHOW', paymentStatus: 'NO_CHARGE', remainingDueVnd: 0
    }));
    expect(await facilitySchedule()).toContainEqual(expect.objectContaining({
      id: booked.id, displayStatus: 'NO_SHOW', paymentStatus: 'NO_CHARGE', remainingDueVnd: 0
    }));
    expect(await staffBookings({ paymentState: 'PAID' })).toEqual([]);
    const customerDetail = (await call('get', `/appointments/${booked.id}`).expect(200)).body.data;
    expect(customerDetail.billingStatus).toBe('NO_CHARGE');
    // Held slots are released immediately (both sitter and pet occupancy).
    expect(await held('09:00')).toBeUndefined();
    expect(await groomingOccupancy({
      connection, sitterIds: [String(saved.pets[0].reservedSitterId)],
      from: at(TODAY, '09:00'), to: at(TODAY, '10:00')
    })).toEqual([]);
    // Another customer's pet can book later hours without being blocked by the released slot.
    expect((await call('post', '/slots', 'CUSTOMER2').send(slotBody(TODAY, { petId: String(otherPet._id), serviceIds: [sid('pet-bathing')] })).expect(200))
      .body.data.slots.find(slot => slot.time === '11:00')?.state).toBe('AVAILABLE');

    // Staff list filters NO_SHOW and hides no-show action after recording.
    const noShowList = (await call('get', '/staff/appointments?status=NO_SHOW', 'STAFF').expect(200)).body.data;
    expect(noShowList.items.map(item => item.code)).toEqual([booked.code]);
    expect(noShowList.items[0]).toMatchObject({ status: 'NO_SHOW', canShowNoShowAction: false, canMarkNoShow: false });
  });

  test('rejects no-show when appointment is checked in or already marked picked up, and allows pickup appointment when nobody was home', async () => {
    await startApp({ hotline: HOTLINE });
    const checkedIn = await seed({
      code: 'GR-5001', times: ['09:00'], status: 'CHECKED_IN',
      more: mine({ checkIn: { at: at(TODAY, '09:05'), byStaffId: new mongoose.Types.ObjectId(actors.STAFF.userId) } })
    });
    const pickedUp = await seed({
      code: 'GR-5002', times: ['09:00'], status: 'BOOKED',
      more: mine({
        pricing: { subtotalVnd: 110000, tierDiscountVnd: 0, pickupFeeVnd: 30000, totalVnd: 140000, currency: 'VND' },
        pickup: {
          addressId: oid(), addressText: '25 Láng Hạ', distanceMeters: 2500,
          tier: { fromKm: 0, toKm: 5 }, feeVnd: 30000, policyVersion: 1,
          dispatchedAt: at(TODAY, '08:30'), pickedUpAt: at(TODAY, '08:50')
        }
      })
    });
    const nobodyHomeOnline = await seed({
      code: 'GR-5003', times: ['09:00'], status: 'BOOKED',
      more: mine({
        pricing: { subtotalVnd: 110000, tierDiscountVnd: 0, pickupFeeVnd: 30000, totalVnd: 140000, currency: 'VND' },
        pickup: {
          addressId: oid(), addressText: '25 Láng Hạ', distanceMeters: 2500,
          tier: { fromKm: 0, toKm: 5 }, feeVnd: 30000, policyVersion: 1,
          dispatchedAt: at(TODAY, '08:30')
        }
      })
    });

    currentNow = at(TODAY, '09:30').getTime();

    const checkedView = (await call('get', `/staff/appointments/${checkedIn._id}`, 'STAFF').expect(200)).body.data;
    expect(checkedView).toMatchObject({ canShowNoShowAction: false, canMarkNoShow: false });
    expect((await markNoShow(String(checkedIn._id)).expect(409)).body.error.code).toBe('GROOMING_NO_SHOW_NOT_ELIGIBLE');

    const pickedView = (await call('get', `/staff/appointments/${pickedUp._id}`, 'STAFF').expect(200)).body.data;
    expect(pickedView).toMatchObject({ canShowNoShowAction: false, canMarkNoShow: false });
    expect((await markNoShow(String(pickedUp._id)).expect(409)).body.error.code).toBe('GROOMING_NO_SHOW_NOT_ELIGIBLE');

    // Pickup dispatched, nobody at home (pickedUpAt absent) -> Staff can mark no-show; online collects nothing (not even pickup fee).
    const pickupView = (await call('get', `/staff/appointments/${nobodyHomeOnline._id}`, 'STAFF').expect(200)).body.data;
    expect(pickupView).toMatchObject({ canShowNoShowAction: true, canMarkNoShow: true });
    const marked = (await markNoShow(String(nobodyHomeOnline._id), { expectedVersion: 0 }).expect(200)).body.data;
    expect(marked).toMatchObject({ status: 'NO_SHOW', refundRecordedVnd: 0, pickupFeeRetainedVnd: 0, messageCode: 'MSG142' });
    const saved = await APPOINTMENTS().findById(nobodyHomeOnline._id).lean();
    expect(saved.status).toBe('NO_SHOW');
    expect(saved.payment).toBeUndefined();
    expect(await db.collection('refunds').countDocuments({ appointmentId: saved._id })).toBe(0);
  });

  test('IT-FE22-UC58-05: allows 2 no-shows, blocks online booking from the 3rd within 12 months (MSG160), and ignores older no-shows and shop/customer cancellations', async () => {
    await startApp({ hotline: HOTLINE });
    await sitter();

    // 2 recent no-shows + 1 older than 12 months + shop cancel + customer free cancel => count is 2 -> NOT blocked!
    const exactCutoffMs = new Date('2025-12-03T01:00:00.000Z').getTime(); // just check dynamic relative to NOW below
    const twelveMonthsAgo = new Date(NOW);
    twelveMonthsAgo.setUTCFullYear(twelveMonthsAgo.getUTCFullYear() - 1);
    const staffId = new mongoose.Types.ObjectId(actors.STAFF.userId);
    const customerOid = new mongoose.Types.ObjectId(actors.CUSTOMER.userId);

    await seed({ code: 'GR-6001', status: 'NO_SHOW', times: ['09:00'], more: mine({ noShow: { at: new Date(NOW - 10 * DAY), byStaffId: staffId } }) });
    await seed({ code: 'GR-6002', status: 'NO_SHOW', times: ['10:00'], more: mine({ noShow: { at: new Date(NOW - 5 * DAY), byStaffId: staffId } }) });
    // Older than 12 months (1ms before rolling cutoff) -> MUST NOT count.
    await seed({ code: 'GR-6003', status: 'NO_SHOW', times: ['11:00'], more: mine({ noShow: { at: new Date(twelveMonthsAgo.getTime() - 1), byStaffId: staffId } }) });
    // Shop cancellation & customer free cancellation -> MUST NOT count.
    await seed({ code: 'GR-6004', status: 'CANCELLED', times: ['14:00'], more: mine({ cancellation: { at: new Date(NOW - 2 * DAY), byRole: 'STAFF', byUserId: staffId, reason: 'Thiếu người' } }) });
    await seed({ code: 'GR-6005', status: 'CANCELLED', times: ['15:00'], more: mine({ cancellation: { at: new Date(NOW - DAY), byRole: 'CUSTOMER', byUserId: customerOid } }) });

    const optionsAtTwo = (await call('get', '/options').expect(200)).body.data;
    expect(optionsAtTwo).toMatchObject({
      noShowLimitExceeded: false, noShowCount: 2, noShowLimit: 2, noShowWindowMonths: 12
    });
    const rows = [row(pets.Milo, ['pet-bathing'])];
    const okBooking = await bookFor(rows, { startAt: startOf('10:00'), key: 'noshow-at-two-ok' }).expect(201);
    expect(okBooking.body.data.status).toBe('BOOKED');
    expect(exactCutoffMs).toBeGreaterThan(0);

    // Add 3rd no-show within 12 months -> GET /options flags blocked AND POST /appointments rejects with MSG160.
    await seed({ code: 'GR-6006', status: 'NO_SHOW', times: ['16:00'], more: mine({ noShow: { at: new Date(NOW - HOUR), byStaffId: staffId } }) });

    const optionsAtThree = (await call('get', '/options').expect(200)).body.data;
    expect(optionsAtThree).toMatchObject({
      noShowLimitExceeded: true, noShowCount: 3, noShowLimit: 2, noShowWindowMonths: 12
    });

    const beforeCount = await APPOINTMENTS().countDocuments();
    const denied = await bookFor([row(pets.Bo, ['pet-bathing'])], { startAt: startOf('11:00'), key: 'noshow-at-three-blocked' }).expect(409);
    expect(denied.body.error).toMatchObject({
      code: 'GROOMING_NO_SHOW_LIMIT_EXCEEDED',
      messageCode: 'MSG160',
      noShowCount: 3,
      noShowLimit: 2,
      windowMonths: 12,
      hotline: HOTLINE
    });
    expect(denied.body.error.message).toBe(
      `Bạn đã vắng mặt nhiều lần. Vui lòng gọi cửa hàng theo số ${HOTLINE} để đặt lịch tắm và cắt tỉa.`
    );
    expect(await APPOINTMENTS().countDocuments()).toBe(beforeCount);
  });

  test('counter-paid no-show with pickup retains the full payment including the pickup fee', async () => {
    await sitter(); await sitter();
    const booked = (await bookFor([row(pets.Milo, ['pet-bathing']), row(pets.Bo, ['pet-bathing'])],
      { startAt: startOf('09:00') }).expect(201)).body.data;
    const id = booked.id, _id = new mongoose.Types.ObjectId(id);
    const original = await APPOINTMENTS().findById(id).lean();
    const fee = 35000, paid = original.pricing.totalVnd + fee;
    await db.collection('groomingappointments').updateOne({ _id }, { $set: {
      createdChannel: 'COUNTER', counterPaymentState: 'PAID',
      'pricing.pickupFeeVnd': fee, 'pricing.totalVnd': paid,
      pickup: {
        addressId: oid(), addressText: '25 Láng Hạ', distanceMeters: 3200,
        tier: { fromKm: 0, toKm: 5 }, feeVnd: fee, policyVersion: 1,
        dispatchedAt: at(TODAY, '08:30')
      },
      prepaid: { receiptId: 'counter-r-01', amountVnd: paid, method: 'COUNTER_CASH', receivedBy: oid(), paidAt: new Date(NOW) },
      payment: { method: 'CASH', amountVnd: paid, paidAt: new Date(NOW), receivedBy: oid() }
    } });
    currentNow = at(TODAY, '09:30').getTime();
    const detail = (await call('get', `/staff/appointments/${id}`, 'STAFF').expect(200)).body.data;
    expect(detail).toMatchObject({ counterPaid: true, canMarkNoShow: true });
    const result = (await markNoShow(id, { expectedVersion: 0 }).expect(200)).body.data;
    expect(result).toMatchObject({
      status: 'NO_SHOW',
      refundRecordedVnd: 0,
      refundIds: [],
      retainedVnd: paid,
      pickupFeeRetainedVnd: fee,
      messageCode: 'MSG142'
    });
    expect(await db.collection('refunds').countDocuments({ appointmentId: _id })).toBe(0);
    expect(await db.collection('notifications').countDocuments({ recipientId: actors.CUSTOMER.userId })).toBe(0);
  });

  test('records and counts a counter-paid no-show without pickup once under concurrent requests', async () => {
    await sitter();
    const booked = (await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('09:00') }).expect(201)).body.data;
    const id = booked.id, _id = new mongoose.Types.ObjectId(id);
    const original = await APPOINTMENTS().findById(id).lean();
    const paid = original.pricing.totalVnd;
    await db.collection('groomingappointments').updateOne({ _id }, { $set: {
      createdChannel: 'COUNTER', counterPaymentState: 'PAID',
      prepaid: { receiptId: 'counter-race-01', amountVnd: paid, method: 'COUNTER_CASH', receivedBy: oid(), paidAt: new Date(NOW) },
      payment: { method: 'CASH', amountVnd: paid, paidAt: new Date(NOW), receivedBy: oid() }
    } });

    currentNow = at(TODAY, '09:30').getTime();
    const [r1, r2] = await Promise.all([
      markNoShow(id, { expectedVersion: 0 }, 'STAFF'),
      markNoShow(id, { expectedVersion: 0 }, 'ADMIN')
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
    const saved = await APPOINTMENTS().findById(id).lean();
    expect(saved.status).toBe('NO_SHOW');
    expect(saved.version).toBe(1);
    expect([r1, r2].find(response => response.status === 200).body.data).toMatchObject({
      status: 'NO_SHOW',
      refundRecordedVnd: 0,
      refundIds: [],
      retainedVnd: paid,
      pickupFeeRetainedVnd: 0
    });
    expect(await db.collection('refunds').countDocuments({ appointmentId: _id })).toBe(0);
    const options = (await call('get', '/options').expect(200)).body.data;
    expect(options).toMatchObject({ noShowCount: 1, noShowLimitExceeded: false });

    const paidBooking = expect.objectContaining({
      id, state: 'NO_SHOW', paymentStatus: 'PAID', remainingDueVnd: 0
    });
    expect(await staffBookings()).toContainEqual(paidBooking);
    expect(await staffBookings({ paymentState: 'PAID' })).toContainEqual(paidBooking);
    expect(await staffBookings({ paymentState: 'NO_CHARGE' })).toEqual([]);
    expect(await facilitySchedule()).toContainEqual(expect.objectContaining({
      id, displayStatus: 'NO_SHOW', paymentStatus: 'PAID', remainingDueVnd: 0
    }));
    const customerDetail = (await call('get', `/appointments/${id}`).expect(200)).body.data;
    expect(customerDetail.billingStatus).toBe('PAID');
  });

  test('subtracts the refund for one cancelled pet when the remaining pet is a counter-paid no-show', async () => {
    await sitter(); await sitter();
    const booked = (await bookFor([row(pets.Milo, ['pet-bathing']), row(pets.Bo, ['pet-bathing'])],
      { startAt: startOf('11:00') }).expect(201)).body.data;
    const appointmentId = new mongoose.Types.ObjectId(booked.id);
    const original = await APPOINTMENTS().findById(appointmentId).lean();
    const pickupFee = 35_000;
    const paid = original.pricing.totalVnd + pickupFee;
    await db.collection('groomingappointments').updateOne({ _id: appointmentId }, { $set: {
      createdChannel: 'COUNTER', counterPaymentState: 'PAID', 'prepaid.amountVnd': paid,
      'pricing.pickupFeeVnd': pickupFee, 'pricing.totalVnd': paid, pickup: { feeVnd: pickupFee }
    } });

    const petId = original.pets[0]._id;
    const cancellation = (await call('post', `/staff/appointments/${booked.id}/pets/${petId}/cancel`, 'STAFF')
      .send({ customerContacted: true, reason: 'Đã thống nhất huỷ lịch cho một thú', expectedVersion: 0 })
      .expect(200)).body.data;
    expect(cancellation).toMatchObject({ appointmentCancelled: false, version: 1 });
    const priorRefunds = await db.collection('refunds').find({ appointmentId }).toArray();
    expect(priorRefunds).toEqual([expect.objectContaining({
      petId, sourceType: 'GROOMING_CANCELLATION', state: 'RECORDED', amountVnd: cancellation.refundRecordedVnd
    })]);
    expect(priorRefunds[0].amountVnd).toBeGreaterThan(0);

    currentNow = at(TODAY, '11:30').getTime();
    const result = (await markNoShow(booked.id, { expectedVersion: cancellation.version }).expect(200)).body.data;
    expect(result).toMatchObject({
      status: 'NO_SHOW',
      refundRecordedVnd: 0,
      refundIds: [],
      retainedVnd: paid - priorRefunds[0].amountVnd,
      pickupFeeRetainedVnd: pickupFee
    });
    expect(await db.collection('refunds').find({ appointmentId }).toArray()).toEqual(priorRefunds);
  });

  test.each([
    ['exceeds the prepayment', paid => paid + 1],
    ['contains an invalid refund amount', () => -1]
  ])('blocks a counter-paid no-show when the refund total %s', async (_reason, refundAmount) => {
    const sitterId = await sitter();
    const booked = (await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('09:00') }).expect(201)).body.data;
    const appointmentId = new mongoose.Types.ObjectId(booked.id);
    const original = await APPOINTMENTS().findById(appointmentId).lean();
    const paid = original.pricing.totalVnd;
    const { customerId } = original;
    await db.collection('groomingappointments').updateOne({ _id: appointmentId }, { $set: {
      createdChannel: 'COUNTER', counterPaymentState: 'PAID', 'prepaid.amountVnd': paid
    } });
    const priorRefund = {
      _id: `grooming-no-show:${booked.id}:${original.pets[0]._id}`,
      appointmentId, customerId, sourceType: 'GROOMING_NO_SHOW',
      state: 'RECORDED', amountVnd: refundAmount(paid)
    };
    await db.collection('refunds').insertOne(priorRefund);

    const readGuards = () => Promise.all([
      db.collection('users').findOne({ _id: customerId }, { projection: { schedulingGuardVersion: 1 } }),
      db.collection('pets').findOne({ _id: pets.Milo._id }, { projection: { bookingGuard: 1 } }),
      payroll.PayrollMonthGuard.findById(`employee:${sitterId}`).select('version').lean()
    ]);
    const guardsBefore = await readGuards();
    expect(await held('09:00')).toBe(1);
    currentNow = at(TODAY, '09:30').getTime();
    const rejected = await markNoShow(booked.id, { expectedVersion: original.version }).expect(409);
    expect(rejected.body.error.code).toBe('GROOMING_PAYMENT_REVIEW_REQUIRED');

    const saved = await APPOINTMENTS().findById(appointmentId).lean();
    expect(saved).toMatchObject({
      status: 'BOOKED', version: original.version, slot: original.slot,
      pets: [{ status: 'BOOKED', reservedSitterId: sitterId, slotKeys: original.pets[0].slotKeys }]
    });
    expect(await held('09:00')).toBe(1);
    expect(await db.collection('refunds').find({ appointmentId }).toArray()).toEqual([priorRefund]);
    expect(await readGuards()).toEqual(guardsBefore);
  });

  test('allows a counter-paid no-show when the recorded refunds equal the prepayment', async () => {
    const appointment = await seed({ code: 'GR-8901', times: ['09:00'], more: mine() });
    await db.collection('groomingappointments').updateOne({ _id: appointment._id }, { $set: {
      createdChannel: 'COUNTER', counterPaymentState: 'PAID', 'prepaid.amountVnd': 110_000
    } });
    await db.collection('refunds').insertOne({
      _id: 'synthetic-fully-refunded-grooming', appointmentId: appointment._id, customerId: appointment.customerId,
      sourceType: 'GROOMING_NO_SHOW', state: 'PAID', amountVnd: 110_000
    });
    currentNow = at(TODAY, '09:30').getTime();
    const result = (await markNoShow(String(appointment._id), { expectedVersion: 0 }).expect(200)).body.data;
    expect(result).toMatchObject({ status: 'NO_SHOW', retainedVnd: 0, refundRecordedVnd: 0, refundIds: [] });
    expect(await db.collection('refunds').countDocuments({ appointmentId: appointment._id })).toBe(1);
  });

  test('shows a historical no-show refund and counts it toward the cap when cancelling', async () => {
    await sitter();
    const booked = (await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('11:00') }).expect(201)).body.data;
    const _id = new mongoose.Types.ObjectId(booked.id);
    const original = await APPOINTMENTS().findById(_id).lean();
    await db.collection('groomingappointments').updateOne({ _id }, { $set: {
      createdChannel: 'COUNTER', counterPaymentState: 'PAID', 'prepaid.amountVnd': original.pricing.totalVnd
    } });

    // Seed a legacy refund on a cancellable fixture to exercise the cap on a subsequent write.
    const legacyRefundId = `grooming-no-show:${booked.id}:${original.pets[0]._id}`;
    const legacyRefund = {
      _id: legacyRefundId, sourceType: 'GROOMING_NO_SHOW',
      sourceRef: { type: 'GROOMING_NO_SHOW', id: legacyRefundId },
      appointmentId: _id, customerId: original.customerId, petId: original.pets[0]._id,
      kind: 'PET', amountVnd: 1000, currency: 'VND', state: 'RECORDED',
      disposition: 'ACCOUNTING_REFUND', recordedAt: new Date(NOW)
    };
    await db.collection('refunds').insertOne(legacyRefund);
    const staffRefunds = (await call('get', `/staff/appointments/${booked.id}/refunds`, 'STAFF').expect(200)).body.data;
    expect(staffRefunds.items).toEqual([expect.objectContaining({
      id: legacyRefundId, sourceType: 'GROOMING_NO_SHOW', amountVnd: 1000
    })]);

    const rejected = await call('post', `/appointments/${booked.id}/cancel`).send({}).expect(409);
    expect(rejected.body.error.code).toBe('REFUND_CAP_EXCEEDED');
    expect(await APPOINTMENTS().findById(_id).lean()).toMatchObject({ status: 'BOOKED', version: 0 });
    expect(await db.collection('refunds').find({ appointmentId: _id }).toArray()).toEqual([legacyRefund]);
  });
});

describe('R3 22.2.1 Staff Grooming Appointments tabs, counts and multi-day unpaid view', () => {
  test('filters today/in_progress/ready by selected date while unpaid spans all dates with accurate counts', async () => {
    const sitterA = await sitter();
    const tomorrow = addDays(TODAY, 1);
    const twoDaysAgo = addDays(TODAY, -2);
    const bookedNotArrived = (await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('09:00') }).expect(201)).body.data;
    const bookedInProgress = (await bookFor([row(pets.Bo, ['pet-bathing'])], { startAt: startOf('10:00') }).expect(201)).body.data;
    const bookedReady = (await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('14:00') }).expect(201)).body.data;
    const bookedTomorrow = (await bookFor([row(pets.Bo, ['pet-bathing'])], { startAt: at(tomorrow, '09:00').toISOString() }).expect(201)).body.data;

    const inProgressId = new mongoose.Types.ObjectId(bookedInProgress.id);
    const readyId = new mongoose.Types.ObjectId(bookedReady.id);
    await db.collection('groomingappointments').updateOne({ _id: inProgressId }, {
      $set: {
        status: 'CHECKED_IN',
        checkIn: { at: at(TODAY, '10:05'), byStaffId: oid(actors.STAFF.userId) },
        'pets.0.status': 'IN_PROGRESS',
        'pets.0.assignedSitterId': sitterA
      }
    });
    await db.collection('groomingappointments').updateOne({ _id: readyId }, {
      $set: {
        status: 'CHECKED_IN',
        checkIn: { at: at(TODAY, '14:02'), byStaffId: oid(actors.STAFF.userId) },
        'pets.0.status': 'READY',
        'pets.0.assignedSitterId': sitterA
      }
    });

    // Seed two earlier-day appointments: one handed back unpaid (must appear in unpaid tab across all dates)
    // and one handed back paid (must NOT appear in unpaid tab).
    const baseDoc = await db.collection('groomingappointments').findOne({ _id: new mongoose.Types.ObjectId(bookedNotArrived.id) });
    const unpaidOlderId = oid(), paidOlderId = oid();
    await db.collection('groomingappointments').insertMany([
      {
        ...baseDoc,
        _id: unpaidOlderId,
        code: 'GR-9901',
        status: 'HANDED_BACK_PAID',
        slot: { startAt: at(twoDaysAgo, '11:00'), endAt: at(twoDaysAgo, '12:00'), localDate: twoDaysAgo, startLocalTime: '11:00' },
        handedBackAt: at(twoDaysAgo, '12:10'),
        pricing: { ...baseDoc.pricing, totalVnd: 320000 },
        payment: { method: 'CASH', amountVnd: 100000, paidAt: at(twoDaysAgo, '12:10'), receivedBy: oid(actors.STAFF.userId) },
        requestReceipt: { key: 'r3-unpaid-older', fingerprint: 'fp-u', result: {} }
      },
      {
        ...baseDoc,
        _id: paidOlderId,
        code: 'GR-9902',
        status: 'HANDED_BACK_PAID',
        slot: { startAt: at(twoDaysAgo, '13:00'), endAt: at(twoDaysAgo, '14:00'), localDate: twoDaysAgo, startLocalTime: '13:00' },
        handedBackAt: at(twoDaysAgo, '14:10'),
        pricing: { ...baseDoc.pricing, totalVnd: 200000 },
        payment: { method: 'CASH', amountVnd: 200000, paidAt: at(twoDaysAgo, '14:10'), receivedBy: oid(actors.STAFF.userId) },
        requestReceipt: { key: 'r3-paid-older', fingerprint: 'fp-p', result: {} }
      }
    ]);

    const todayList = (await call('get', '/staff/appointments', 'STAFF').expect(200)).body.data;
    expect(todayList.date).toBe(TODAY);
    expect(todayList.today).toBe(TODAY);
    expect(todayList.tab).toBe('today');
    expect(todayList.counts).toEqual({ today: 3, in_progress: 1, ready: 1, unpaid: 1 });
    expect(todayList.items.map(item => [item.code, item.displayStatus])).toEqual([
      [bookedNotArrived.code, 'NOT_ARRIVED'],
      [bookedInProgress.code, 'IN_PROGRESS'],
      [bookedReady.code, 'READY_FOR_HANDBACK']
    ]);
    expect(todayList.items[0]).toMatchObject({
      petCount: 1,
      pricingTotalVnd: expect.any(Number),
      bookedAt: expect.any(String),
      pets: [expect.objectContaining({
        name: 'Milo',
        species: 'DOG',
        answers: { biteOrScratch: 'NO', skinCondition: 'NO' }
      })]
    });

    const inProgressTab = (await call('get', `/staff/appointments?tab=in_progress&date=${TODAY}`, 'STAFF').expect(200)).body.data;
    expect(inProgressTab.items.map(item => item.code)).toEqual([bookedInProgress.code]);

    const readyTab = (await call('get', `/staff/appointments?tab=ready&date=${TODAY}`, 'STAFF').expect(200)).body.data;
    expect(readyTab.items.map(item => item.code)).toEqual([bookedReady.code]);

    // Selecting tomorrow updates date-scoped counts, while unpaid still includes the older unpaid appointment.
    const tomorrowList = (await call('get', `/staff/appointments?tab=today&date=${tomorrow}`, 'STAFF').expect(200)).body.data;
    expect(tomorrowList.date).toBe(tomorrow);
    expect(tomorrowList.counts).toEqual({ today: 1, in_progress: 0, ready: 0, unpaid: 1 });
    expect(tomorrowList.items.map(item => item.code)).toEqual([bookedTomorrow.code]);

    const unpaidTab = (await call('get', `/staff/appointments?tab=unpaid&date=${tomorrow}`, 'STAFF').expect(200)).body.data;
    expect(unpaidTab.counts).toEqual({ today: 1, in_progress: 0, ready: 0, unpaid: 1 });
    expect(unpaidTab.items).toHaveLength(1);
    expect(unpaidTab.items[0]).toMatchObject({
      code: 'GR-9901',
      localDate: twoDaysAgo,
      displayStatus: 'NOT_PAID',
      remainingDueVnd: 220000
    });

    await call('get', '/staff/appointments?tab=unknown', 'STAFF').expect(422);
    await call('get', '/staff/appointments?date=2026-13-40', 'STAFF').expect(422);
  });

  test('regression: keeps an older unpaid appointment visible when 201 newer handed-back appointments are fully paid', async () => {
    await sitter();
    const template = (await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('09:00') }).expect(201)).body.data;
    const baseDoc = await db.collection('groomingappointments').findOne({ _id: new mongoose.Types.ObjectId(template.id) });
    const oldDay = addDays(TODAY, -30);
    const newerDay = addDays(TODAY, -1);

    const oldUnpaid = {
      ...baseDoc,
      _id: oid(),
      code: 'GR-99000',
      status: 'HANDED_BACK_PAID',
      slot: { startAt: at(oldDay, '09:00'), endAt: at(oldDay, '10:00'), localDate: oldDay, startLocalTime: '09:00' },
      handedBackAt: at(oldDay, '10:15'),
      pricing: { ...baseDoc.pricing, totalVnd: 320000 },
      payment: { method: 'CASH', amountVnd: 100000, paidAt: at(oldDay, '10:15'), receivedBy: oid(actors.STAFF.userId) },
      requestReceipt: { key: 'regression-old-unpaid', fingerprint: 'fp-old-unpaid', result: {} }
    };

    const newerPaidDocs = Array.from({ length: 201 }, (_, index) => {
      const handedBackAt = new Date(at(newerDay, '09:00').getTime() + index * 60000);
      return {
        ...baseDoc,
        _id: oid(),
        code: `GR-${99100 + index}`,
        status: 'HANDED_BACK_PAID',
        slot: { startAt: at(newerDay, '08:00'), endAt: at(newerDay, '09:00'), localDate: newerDay, startLocalTime: '08:00' },
        handedBackAt,
        pricing: { ...baseDoc.pricing, totalVnd: 200000 },
        payment: { method: 'CASH', amountVnd: 200000, paidAt: handedBackAt, receivedBy: oid(actors.STAFF.userId) },
        requestReceipt: { key: `regression-paid-${index}`, fingerprint: `fp-paid-${index}`, result: {} }
      };
    });

    await db.collection('groomingappointments').insertMany([oldUnpaid, ...newerPaidDocs]);

    const unpaidTab = (await call('get', `/staff/appointments?tab=unpaid&date=${TODAY}`, 'STAFF').expect(200)).body.data;
    expect(unpaidTab.counts.unpaid).toBe(1);
    expect(unpaidTab.items).toHaveLength(1);
    expect(unpaidTab.items[0]).toMatchObject({
      code: 'GR-99000',
      localDate: oldDay,
      displayStatus: 'NOT_PAID',
      remainingDueVnd: 220000
    });

    const todayTab = (await call('get', `/staff/appointments?tab=today&date=${TODAY}`, 'STAFF').expect(200)).body.data;
    expect(todayTab.counts.unpaid).toBe(1);
  });

  test('parity: groomingUnpaidMongoFilter matches isGroomingAppointmentUnpaid across all payment and status cases', async () => {
    await sitter();
    const template = (await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('09:00') }).expect(201)).body.data;
    const baseDoc = await db.collection('groomingappointments').findOne({ _id: new mongoose.Types.ObjectId(template.id) });
    const day = addDays(TODAY, -3);
    const hb = at(day, '11:00');
    const staffOid = oid(actors.STAFF.userId);
    const petBase = baseDoc.pets[0];

    const makeCase = (suffix, overrides) => ({
      ...baseDoc,
      _id: oid(),
      code: `GR-98${suffix}`,
      status: 'HANDED_BACK_PAID',
      slot: { startAt: at(day, '10:00'), endAt: at(day, '11:00'), localDate: day, startLocalTime: '10:00' },
      handedBackAt: hb,
      pricing: { ...baseDoc.pricing, totalVnd: 300000 },
      pets: [{ ...petBase, _id: oid() }],
      requestReceipt: { key: `parity-${suffix}`, fingerprint: `fp-parity-${suffix}`, result: {} },
      ...overrides
    });

    const fixtures = [
      // 01: online handed back without payment -> UNPAID
      makeCase('01', { payment: undefined }),
      // 02: online handed back partially paid -> UNPAID
      makeCase('02', { payment: { method: 'CASH', amountVnd: 150000, paidAt: hb, receivedBy: staffOid } }),
      // 03: online handed back fully paid -> PAID
      makeCase('03', { payment: { method: 'CASH', amountVnd: 300000, paidAt: hb, receivedBy: staffOid } }),
      // 04: online handed back overpaid -> PAID
      makeCase('04', { payment: { method: 'CASH', amountVnd: 350000, paidAt: hb, receivedBy: staffOid } }),
      // 05: online handed back with invalid/negative total -> UNPAID (fail-closed)
      makeCase('05', { pricing: { ...baseDoc.pricing, totalVnd: -1 }, payment: { method: 'CASH', amountVnd: 300000, paidAt: hb, receivedBy: staffOid } }),
      // 06: online handed back with non-integer paid -> UNPAID (fail-closed)
      makeCase('06', { payment: { method: 'CASH', amountVnd: 300000.5, paidAt: hb, receivedBy: staffOid } }),
      // 07: online handed back with string total -> UNPAID (fail-closed, no $mod type error)
      makeCase('07', { pricing: { ...baseDoc.pricing, totalVnd: '300000' }, payment: { method: 'CASH', amountVnd: 300000, paidAt: hb, receivedBy: staffOid } }),
      // 08: not handed back yet (no handedBackAt) -> NOT unpaid
      makeCase('08', { status: 'CHECKED_IN', handedBackAt: undefined, payment: undefined }),
      // 09: handedBackAt is null -> NOT unpaid
      makeCase('09', { status: 'CHECKED_IN', handedBackAt: null, payment: undefined }),
      // 10: counter prepaid exact total, no surcharge, no extra payment -> PAID
      makeCase('10', {
        createdChannel: 'COUNTER',
        prepaid: { receiptId: 'r-10', amountVnd: 300000, method: 'COUNTER_CASH', receivedBy: staffOid, paidAt: hb },
        payment: undefined
      }),
      // 11: counter prepaid exact total, consented surcharge unpaid -> UNPAID
      makeCase('11', {
        createdChannel: 'COUNTER',
        prepaid: { receiptId: 'r-11', amountVnd: 300000, method: 'COUNTER_CASH', receivedBy: staffOid, paidAt: hb },
        payment: undefined,
        pets: [{ ...petBase, _id: oid(), surchargeVnd: 50000, surchargeConsent: true }]
      }),
      // 12: counter prepaid exact total, declined surcharge -> PAID
      makeCase('12', {
        createdChannel: 'COUNTER',
        prepaid: { receiptId: 'r-12', amountVnd: 300000, method: 'COUNTER_CASH', receivedBy: staffOid, paidAt: hb },
        payment: undefined,
        pets: [{ ...petBase, _id: oid(), surchargeVnd: 50000, surchargeConsent: false }]
      }),
      // 13: counter prepaid + consented surcharge fully covered by payment -> PAID
      makeCase('13', {
        createdChannel: 'COUNTER',
        prepaid: { receiptId: 'r-13', amountVnd: 300000, method: 'COUNTER_CASH', receivedBy: staffOid, paidAt: hb },
        payment: { method: 'CASH', amountVnd: 350000, paidAt: hb, receivedBy: staffOid },
        pets: [{ ...petBase, _id: oid(), surchargeVnd: 50000, surchargeConsent: true }]
      }),
      // 14: counter prepaid + consented surcharge only partially covered by payment -> UNPAID
      makeCase('14', {
        createdChannel: 'COUNTER',
        prepaid: { receiptId: 'r-14', amountVnd: 300000, method: 'COUNTER_CASH', receivedBy: staffOid, paidAt: hb },
        payment: { method: 'CASH', amountVnd: 320000, paidAt: hb, receivedBy: staffOid },
        pets: [{ ...petBase, _id: oid(), surchargeVnd: 50000, surchargeConsent: true }]
      }),
      // 15: counter prepaid + payment.amountVnd explicitly null -> applied = 0 < total -> UNPAID
      makeCase('15', {
        createdChannel: 'COUNTER',
        prepaid: { receiptId: 'r-15', amountVnd: 300000, method: 'COUNTER_CASH', receivedBy: staffOid, paidAt: hb },
        payment: { method: 'CASH', amountVnd: null, paidAt: hb, receivedBy: staffOid }
      }),
      // 16..18: terminal non-payable statuses with handedBackAt -> NOT unpaid
      makeCase('16', { status: 'CLOSED_NO_CHARGE', payment: undefined }),
      makeCase('17', { status: 'NO_SHOW', payment: undefined }),
      makeCase('18', { status: 'CANCELLED', payment: undefined }),
      // 19: online READY pet + agreed surcharge unpaid -> UNPAID
      makeCase('19', {
        pricing: { subtotalVnd: 200000, tierDiscountVnd: 0, totalVnd: 200000, currency: 'VND' },
        pets: [{ ...petBase, _id: oid(), status: 'READY', finalPriceVnd: 200000, surchargeVnd: 50000, surchargeConsent: true }],
        payment: { method: 'CASH', amountVnd: 200000, paidAt: hb, receivedBy: staffOid }
      }),
      // 20: online READY pet + agreed surcharge fully paid -> PAID
      makeCase('20', {
        pricing: { subtotalVnd: 200000, tierDiscountVnd: 0, totalVnd: 200000, currency: 'VND' },
        pets: [{ ...petBase, _id: oid(), status: 'READY', finalPriceVnd: 200000, surchargeVnd: 50000, surchargeConsent: true }],
        payment: { method: 'CASH', amountVnd: 250000, paidAt: hb, receivedBy: staffOid }
      }),
      // 21: online READY pet + refused surcharge, base paid -> PAID
      makeCase('21', {
        pricing: { subtotalVnd: 200000, tierDiscountVnd: 0, totalVnd: 200000, currency: 'VND' },
        pets: [{ ...petBase, _id: oid(), status: 'READY', finalPriceVnd: 200000, surchargeVnd: 50000, surchargeConsent: false }],
        payment: { method: 'CASH', amountVnd: 200000, paidAt: hb, receivedBy: staffOid }
      }),
      // 22: online READY + STOPPED (with surcharge) -> STOPPED excluded -> PAID
      makeCase('22', {
        pricing: { subtotalVnd: 350000, tierDiscountVnd: 0, totalVnd: 350000, currency: 'VND' },
        pets: [
          { ...petBase, _id: oid(), status: 'READY', finalPriceVnd: 200000 },
          { ...petBase, _id: oid(), status: 'STOPPED', finalPriceVnd: 150000, surchargeVnd: 40000, surchargeConsent: true }
        ],
        payment: { method: 'CASH', amountVnd: 200000, paidAt: hb, receivedBy: staffOid }
      }),
      // 23: online READY + CANCELLED_NO_CHARGE partially paid -> UNPAID
      makeCase('23', {
        pricing: { subtotalVnd: 350000, tierDiscountVnd: 0, totalVnd: 350000, currency: 'VND' },
        pets: [
          { ...petBase, _id: oid(), status: 'READY', finalPriceVnd: 200000 },
          { ...petBase, _id: oid(), status: 'CANCELLED_NO_CHARGE', finalPriceVnd: 150000 }
        ],
        payment: { method: 'CASH', amountVnd: 150000, paidAt: hb, receivedBy: staffOid }
      }),
      // 24: online all pets STOPPED / CANCELLED_NO_CHARGE (0 READY) -> 0 due -> NOT unpaid
      makeCase('24', {
        pricing: { subtotalVnd: 350000, tierDiscountVnd: 0, pickupFeeVnd: 30000, totalVnd: 380000, currency: 'VND' },
        pets: [
          { ...petBase, _id: oid(), status: 'STOPPED', finalPriceVnd: 200000, surchargeVnd: 30000, surchargeConsent: true },
          { ...petBase, _id: oid(), status: 'CANCELLED_NO_CHARGE', finalPriceVnd: 150000 }
        ],
        payment: undefined
      }),
      // 25: online READY + GOLD 10% + pickup + agreed surcharge (gross 240k; tip 20k is NOT debt!), short by 1 VND -> UNPAID
      makeCase('25', {
        tier: { code: 'GOLD', discountBps: 1000, discountBlockedReason: null },
        pricing: { subtotalVnd: 200000, tierDiscountVnd: 20000, pickupFeeVnd: 30000, totalVnd: 210000, currency: 'VND' },
        pets: [{ ...petBase, _id: oid(), status: 'READY', finalPriceVnd: 200000, surchargeVnd: 30000, surchargeConsent: true }],
        payment: { method: 'CASH', amountVnd: 239999, tipVnd: 20000, paidAt: hb, receivedBy: staffOid }
      }),
      // 26: same as 25, paid exact 240,000 VND (tip 20k does NOT make it unpaid!) -> PAID
      makeCase('26', {
        tier: { code: 'GOLD', discountBps: 1000, discountBlockedReason: null },
        pricing: { subtotalVnd: 200000, tierDiscountVnd: 20000, pickupFeeVnd: 30000, totalVnd: 210000, currency: 'VND' },
        pets: [{ ...petBase, _id: oid(), status: 'READY', finalPriceVnd: 200000, surchargeVnd: 30000, surchargeConsent: true }],
        payment: { method: 'CASH', amountVnd: 240000, tipVnd: 20000, paidAt: hb, receivedBy: staffOid }
      }),
      // 27: online READY + tier.discountBlockedReason suppresses discount -> 20,000 VND still due -> UNPAID
      makeCase('27', {
        tier: { code: 'GOLD', discountBps: 1000, discountBlockedReason: 'OVERDUE' },
        pricing: { subtotalVnd: 200000, tierDiscountVnd: 0, totalVnd: 200000, currency: 'VND' },
        pets: [{ ...petBase, _id: oid(), status: 'READY', finalPriceVnd: 200000 }],
        payment: { method: 'CASH', amountVnd: 180000, paidAt: hb, receivedBy: staffOid }
      }),
      // 28: counter prepaid 345k (2 pets), 1 STOPPED + 1 READY with 45k agreed surcharge unpaid -> UNPAID
      makeCase('28', {
        createdChannel: 'COUNTER',
        tier: { code: 'GOLD', discountBps: 1000, discountBlockedReason: null },
        pricing: { subtotalVnd: 350000, tierDiscountVnd: 35000, pickupFeeVnd: 30000, totalVnd: 345000, currency: 'VND' },
        prepaid: { receiptId: 'r-28', amountVnd: 345000, method: 'COUNTER_CASH', receivedBy: staffOid, paidAt: hb },
        pets: [
          { ...petBase, _id: oid(), status: 'READY', finalPriceVnd: 200000, surchargeVnd: 45000, surchargeConsent: true },
          { ...petBase, _id: oid(), status: 'STOPPED', finalPriceVnd: 150000 }
        ],
        payment: undefined
      }),
      // 29: same as 28, surcharge 45k covered by additional payment -> PAID
      makeCase('29', {
        createdChannel: 'COUNTER',
        tier: { code: 'GOLD', discountBps: 1000, discountBlockedReason: null },
        pricing: { subtotalVnd: 350000, tierDiscountVnd: 35000, pickupFeeVnd: 30000, totalVnd: 345000, currency: 'VND' },
        prepaid: { receiptId: 'r-29', amountVnd: 345000, method: 'COUNTER_CASH', receivedBy: staffOid, paidAt: hb },
        pets: [
          { ...petBase, _id: oid(), status: 'READY', finalPriceVnd: 200000, surchargeVnd: 45000, surchargeConsent: true },
          { ...petBase, _id: oid(), status: 'STOPPED', finalPriceVnd: 150000 }
        ],
        payment: { method: 'CASH', amountVnd: 390000, tipVnd: 0, paidAt: hb, receivedBy: staffOid }
      }),
      // 30: online READY pet with malformed negative finalPriceVnd -> UNPAID (fail-closed)
      makeCase('30', {
        pricing: { subtotalVnd: 200000, tierDiscountVnd: 0, totalVnd: 200000, currency: 'VND' },
        pets: [{ ...petBase, _id: oid(), status: 'READY', finalPriceVnd: -10 }],
        payment: { method: 'CASH', amountVnd: 200000, paidAt: hb, receivedBy: staffOid }
      }),
      // 31: NOT_PAID appointment with partial shopPayments[] + tip -> UNPAID
      makeCase('31', {
        status: 'NOT_PAID',
        pricing: { subtotalVnd: 200000, tierDiscountVnd: 0, totalVnd: 200000, currency: 'VND' },
        pets: [{ ...petBase, _id: oid(), status: 'READY', finalPriceVnd: 200000 }],
        shopPayments: [{ paymentId: 'p-31', method: 'CASH', amountVnd: 120000, tipVnd: 25000, paidAt: hb }],
        tips: [{ tipId: 't-31', sitterId: staffOid, amountVnd: 25000, method: 'CASH', paidAt: hb }]
      }),
      // 32: multi-payment debt settlement via shopPayments[] + tip covering exact bill -> PAID
      makeCase('32', {
        status: 'HANDED_BACK_PAID',
        pricing: { subtotalVnd: 200000, tierDiscountVnd: 0, totalVnd: 200000, currency: 'VND' },
        pets: [{ ...petBase, _id: oid(), status: 'READY', finalPriceVnd: 200000, surchargeVnd: 30000, surchargeConsent: true }],
        shopPayments: [
          { paymentId: 'p-32a', method: 'CASH', amountVnd: 100000, tipVnd: 20000, paidAt: hb },
          { paymentId: 'p-32b', method: 'VIETQR', amountVnd: 130000, tipVnd: 0, paidAt: hb }
        ],
        tips: [{ tipId: 't-32', sitterId: staffOid, amountVnd: 20000, method: 'CASH', paidAt: hb }]
      }),
      // 33: counter prepaid + shopPayments[] paying exact agreed surcharge + tip -> PAID
      makeCase('33', {
        createdChannel: 'COUNTER',
        pricing: { subtotalVnd: 200000, tierDiscountVnd: 0, totalVnd: 200000, currency: 'VND' },
        prepaid: { receiptId: 'r-33', amountVnd: 200000, method: 'COUNTER_CASH', receivedBy: staffOid, paidAt: hb },
        pets: [{ ...petBase, _id: oid(), status: 'READY', finalPriceVnd: 200000, surchargeVnd: 45000, surchargeConsent: true }],
        shopPayments: [{ paymentId: 'p-33', method: 'CASH', amountVnd: 45000, tipVnd: 30000, paidAt: hb }],
        tips: [{ tipId: 't-33', sitterId: staffOid, amountVnd: 30000, method: 'CASH', paidAt: hb }]
      }),
      // 34: counter prepaid + shopPayments[] empty with agreed surcharge unpaid -> UNPAID
      makeCase('34', {
        status: 'NOT_PAID',
        createdChannel: 'COUNTER',
        pricing: { subtotalVnd: 200000, tierDiscountVnd: 0, totalVnd: 200000, currency: 'VND' },
        prepaid: { receiptId: 'r-34', amountVnd: 200000, method: 'COUNTER_CASH', receivedBy: staffOid, paidAt: hb },
        pets: [{ ...petBase, _id: oid(), status: 'READY', finalPriceVnd: 200000, surchargeVnd: 45000, surchargeConsent: true }],
        shopPayments: []
      }),
      // 35: malformed shopPayments[].amountVnd -> UNPAID (fail-closed)
      makeCase('35', {
        pricing: { subtotalVnd: 200000, tierDiscountVnd: 0, totalVnd: 200000, currency: 'VND' },
        pets: [{ ...petBase, _id: oid(), status: 'READY', finalPriceVnd: 200000 }],
        shopPayments: [{ paymentId: 'p-35', method: 'CASH', amountVnd: '200000', paidAt: hb }]
      }),
      // 36: NOT_PAID appointment that has a late-VietQR RECONCILIATION_REQUIRED payment + refund in payments/refunds -> STILL UNPAID
      makeCase('36', {
        status: 'NOT_PAID',
        pricing: { subtotalVnd: 200000, tierDiscountVnd: 0, totalVnd: 200000, currency: 'VND' },
        pets: [{ ...petBase, _id: oid(), status: 'READY', finalPriceVnd: 200000 }],
        shopPayments: []
      }),
      // 37: BSON Decimal128 in shopPayments[].amountVnd (PR #698 strict int/long/double check) -> UNPAID (fail-closed)
      makeCase('37', {
        pricing: { subtotalVnd: 200000, tierDiscountVnd: 0, totalVnd: 200000, currency: 'VND' },
        pets: [{ ...petBase, _id: oid(), status: 'READY', finalPriceVnd: 200000 }],
        shopPayments: [{ paymentId: 'p-37', method: 'CASH', amountVnd: mongoose.Types.Decimal128.fromString('200000'), paidAt: hb }]
      })
    ];

    await db.collection('groomingappointments').insertMany(fixtures);
    const case36 = fixtures.find(doc => doc.code === 'GR-9836');
    await db.collection('payments').insertOne({
      _id: oid(),
      bookingId: null,
      groomingAppointmentId: case36._id,
      appointmentCode: case36.code,
      intentId: oid(),
      provider: 'PAYOS',
      providerEventId: 'evt-gr-9836-reconcile',
      providerTransactionReference: 'TX-GR-9836-RECON',
      state: 'RECONCILIATION_REQUIRED',
      reconcileReason: 'INTENT_CANCELLED_REPLACED',
      receiptMoney: { amountVnd: 200000, currency: 'VND' },
      receivedAt: hb,
      verifiedAt: hb,
      version: 0,
      storageContractVersion: 1
    });
    const ids = fixtures.map(doc => doc._id);
    const loaded = await db.collection('groomingappointments').find({ _id: { $in: ids } }).toArray();

    const fromJs = loaded.filter(doc => isGroomingAppointmentUnpaid(doc)).map(doc => doc.code).sort();
    const fromMongo = (await db.collection('groomingappointments')
      .find({ _id: { $in: ids }, ...groomingUnpaidMongoFilter() }, { projection: { code: 1 } })
      .toArray()).map(doc => doc.code).sort();

    expect(fromMongo).toEqual(fromJs);
    expect(fromMongo).toEqual([
      'GR-9801', 'GR-9802', 'GR-9805', 'GR-9806', 'GR-9807', 'GR-9811', 'GR-9814', 'GR-9815',
      'GR-9819', 'GR-9823', 'GR-9825', 'GR-9827', 'GR-9828', 'GR-9830', 'GR-9831', 'GR-9834', 'GR-9835', 'GR-9836', 'GR-9837'
    ]);
  });
});

test('late check-in rejects the same pet home visit in the effective service window', async () => {
  const groomer = await sitter();
  const booked = (await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('09:00') }).expect(201)).body.data;
  const appointment = await db.collection('groomingappointments').findOne({ _id: new mongoose.Types.ObjectId(booked.id) });
  currentNow = at(TODAY, '10:00').getTime();
  await db.collection('visits').insertOne({ _id: oid(), bookingId: oid(), petIds: [pets.Milo._id], sitterId: oid(),
    state: 'ASSIGNED', startAt: at(TODAY, '10:00'), endAt: at(TODAY, '11:00'), version: 0 });
  const photo = 'f'.repeat(64);
  await db.collection('privateimages').insertOne({ _id: photo,
    ownerId: new mongoose.Types.ObjectId(actors.STAFF.userId), state: 'READY' });
  const result = await call('post', `/staff/appointments/${booked.id}/check-in`, 'STAFF').send({ expectedVersion: 0,
    pets: [{ petId: String(appointment.pets[0]._id), photoIds: [photo], condition: 'Bé khỏe', sitterId: String(groomer) }] });
  expect(result.status).toBe(409);
  expect(result.body.error.code).toBe('VISIT_SCHEDULE_OVERLAP');
  expect((await db.collection('groomingappointments').findOne({ _id: appointment._id })).status).toBe('BOOKED');
});

test('IT-N13 (IT-PSD-03): part-time pet sitter receives empty shop shifts even when a legacy SHOP window exists', async () => {
  const partTimer = await sitter();
  await payroll.EmploymentContract.updateMany(
    { employeeId: partTimer },
    { $set: { employmentType: 'PART_TIME' } }
  );
  const actorKey = `SITTER_${String(partTimer)}`;
  dynamicActors.set(actorKey, { userId: String(partTimer), roles: ['PET_SITTER'], state: 'ACTIVE' });
  const work = (await call('get', `/sitter/work?date=${TODAY}`, actorKey).expect(200)).body.data;
  expect(work.shifts).toEqual([]);
  expect(work.totalAssignedPets).toBe(0);
});

test('ST-GRM-12: shop cancels an entire two-pet future appointment at no charge, with 0 no-show, 1 customer notification, and releases slots', async () => {
  await sitter();
  await sitter();
  const tomorrow = addDays(TODAY, 1);
  const startAt = at(tomorrow, '10:00').toISOString();
  const booked = (await bookFor([
    row(pets.Milo, ['pet-bathing']),
    row(pets.Bo, ['hair-trimming'])
  ], { startAt }).expect(201)).body.data;

  // Empty reason must be rejected with 422.
  const missingReason = await call('post', `/staff/appointments/${booked.id}/cancel`, 'STAFF')
    .send({ reason: '   ', expectedVersion: 0 });
  expect(missingReason.status).toBe(422);

  // Cancel entire appointment without requiring customerContacted checkbox.
  const cancelled = (await call('post', `/staff/appointments/${booked.id}/cancel`, 'STAFF')
    .send({ reason: 'Cửa hàng thiếu nhân viên grooming ca sáng', expectedVersion: 0 })
    .expect(200)).body.data;
  expect(cancelled).toMatchObject({
    appointmentId: booked.id,
    appointmentCancelled: true,
    refundRecordedVnd: 0
  });
  expect(cancelled.cancelledPetIds).toHaveLength(2);

  const stored = await db.collection('groomingappointments').findOne({ _id: new mongoose.Types.ObjectId(booked.id) });
  expect(stored.status).toBe('CANCELLED');
  expect(stored.noShow).toBeUndefined();
  expect(stored.cancellation).toMatchObject({
    byRole: 'STAFF',
    reason: 'Cửa hàng thiếu nhân viên grooming ca sáng'
  });
  expect(stored.pets).toHaveLength(2);
  for (const pet of stored.pets) {
    expect(pet.status).toBe('CANCELLED_NO_CHARGE');
    expect(pet.cancellation).toMatchObject({ reason: 'Cửa hàng thiếu nhân viên grooming ca sáng' });
  }
  const notifs = await db.collection('notifications').find({
    recipientId: actors.CUSTOMER.userId,
    eventType: 'GroomingAppointmentCancelledByShop',
    'metadata.appointmentId': booked.id
  }).toArray();
  expect(notifs).toHaveLength(1);
  expect(await db.collection('refunds').countDocuments({ appointmentId: stored._id })).toBe(0);

  // Both pet slots and sitter slots are released: rebooking the same slot succeeds.
  await bookFor([
    row(pets.Milo, ['pet-bathing']),
    row(pets.Bo, ['hair-trimming'])
  ], { startAt, key: 'rebook-after-shop-cancel' }).expect(201);
});

test('ST-GRM-12: shop cancels a prepaid two-pet appointment with pickup before departure and refunds every pet plus pickup fee; rejects checked-in appointment', async () => {
  const s1 = await sitter();
  await sitter();
  const tomorrow = addDays(TODAY, 1);
  const startAt = at(tomorrow, '14:00').toISOString();
  const booked = (await bookFor([
    row(pets.Milo, ['pet-bathing']),
    row(pets.Bo, ['hair-trimming'])
  ], { startAt, key: 'shop-cancel-prepaid-two-pets' }).expect(201)).body.data;
  const apptId = new mongoose.Types.ObjectId(booked.id);
  const before = await db.collection('groomingappointments').findOne({ _id: apptId });
  const pickupFee = 35_000;
  const totalWithPickup = before.pricing.totalVnd + pickupFee;
  await db.collection('groomingappointments').updateOne({ _id: apptId }, {
    $set: {
      createdChannel: 'COUNTER',
      counterPaymentState: 'PAID',
      'pricing.pickupFeeVnd': pickupFee,
      'pricing.totalVnd': totalWithPickup,
      pickup: {
        addressId: oid(), addressText: '12 Kim Mã, Ba Đình', distanceMeters: 3000,
        tier: { fromKm: 0, toKm: 5 }, feeVnd: pickupFee, policyVersion: 1
      },
      prepaid: {
        receiptId: 'synthetic-prepaid-receipt', amountVnd: totalWithPickup,
        method: 'COUNTER_CASH', receivedBy: oid(), paidAt: new Date(currentNow)
      }
    }
  });

  // Missing pickupTransportState when appointment has pickup -> 422.
  await call('post', `/staff/appointments/${booked.id}/cancel`, 'STAFF')
    .send({ reason: 'Thiếu nhân viên', expectedVersion: 0 }).expect(422);

  const cancelled = (await call('post', `/staff/appointments/${booked.id}/cancel`, 'STAFF')
    .send({ reason: 'Thiếu nhân viên', expectedVersion: 0, pickupTransportState: 'NOT_DEPARTED' })
    .expect(200)).body.data;
  expect(cancelled.appointmentCancelled).toBe(true);
  expect(cancelled.refundRecordedVnd).toBe(totalWithPickup);
  expect(cancelled.refundIds).toHaveLength(3);
  const refunds = await db.collection('refunds').find({ appointmentId: apptId }).toArray();
  expect(refunds).toHaveLength(3);
  expect(refunds.reduce((sum, item) => sum + item.amountVnd, 0)).toBe(totalWithPickup);
  expect(refunds.filter(item => item.kind === 'PET')).toHaveLength(2);
  expect(refunds.filter(item => item.kind === 'PICKUP')).toHaveLength(1);

  // Single-pet appointment checked in -> whole-appointment shop cancel is rejected (canShopCancel = false).
  const onePet = (await bookFor([row(pets.Milo, ['pet-bathing'])], { startAt: startOf('09:00'), key: 'shop-cancel-checked-in' }).expect(201)).body.data;
  const oneDoc = await db.collection('groomingappointments').findOne({ _id: new mongoose.Types.ObjectId(onePet.id) });
  const photo = 'e'.repeat(64);
  await db.collection('privateimages').insertOne({ _id: photo, ownerId: new mongoose.Types.ObjectId(actors.STAFF.userId), state: 'READY' });
  await call('post', `/staff/appointments/${onePet.id}/check-in`, 'STAFF').send({
    expectedVersion: 0,
    pets: [{ petId: String(oneDoc.pets[0]._id), photoIds: [photo], condition: 'Ổn định', sitterId: String(s1) }]
  }).expect(200);
  const detail = (await call('get', `/staff/appointments/${onePet.id}`, 'STAFF').expect(200)).body.data;
  expect(detail.canShopCancel).toBe(false);
  const rejected = await call('post', `/staff/appointments/${onePet.id}/cancel`, 'STAFF')
    .send({ reason: 'Thiếu nhân viên', expectedVersion: 1 });
  expect(rejected.status).toBe(409);
  expect(rejected.body.error.code).toBe('GROOMING_NOT_CANCELLABLE');
});
