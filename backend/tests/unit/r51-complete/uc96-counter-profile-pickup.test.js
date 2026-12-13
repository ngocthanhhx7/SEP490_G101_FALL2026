import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Types } from 'mongoose';
import { knownDefect } from './support/known-defect.js';
import { startMemoryMongo } from './support/memory-mongo.js';
import { provisionFinanceSources } from '../../../src/services/settlements/source-provisioning.js';
import { createCounterCustomerService } from '../../../src/services/counter-booking/counter-customer.service.js';
import { createCounterPickupService, createPickupDrivingRoute } from '../../../src/services/counter-booking/counter-pickup.service.js';
import { createCounterProfileCorrection } from '../../../src/services/counter-booking/counter-profile-correction.service.js';
import { createServiceLocationManagement } from '../../../src/services/counter-booking/service-location-management.service.js';
import { createPickupFeeSettings, validatePickupFeePolicy } from '../../../src/services/pickup/pickup-fee-settings.service.js';
import { createVisitPickupService } from '../../../src/services/pickup/visit-pickup.service.js';
import { counterBookingInput } from '../../../src/validators/counter-booking.validator.js';

// R51 · Report 5.1 · UC-96 Book Service at Counter, UC-22, UC-24. Expected results: Report 3 GBR-51/52/53, MSG77/MSG172.
// The map service, the contact store and encryption are test doubles.
const NOW = Date.parse('2026-12-14T03:00:00Z'), HOUR = 3600000;
const oid = () => new Types.ObjectId();
const actor = role => ({ userId: String(oid()), state: 'ACTIVE', roles: [role] });
const sale = actor('SALE_STAFF'), staff = actor('STAFF'), admin = actor('ADMIN'), customerId = oid();
const BANDS = { maxKm: 10, tiers: [{ fromKm: 0, toKm: 5, feeVnd: 40000 }, { fromKm: 5, toKm: 10, feeVnd: 70000 }] };
let db, customers, correction, locations, settings, pickups, visitPickup, distance, accounts;

beforeAll(async () => {
  db = await startMemoryMongo('synthetic_r51_counter_profile');
  const { connection } = db, clock = () => NOW;
  await provisionFinanceSources(connection);
  customers = createCounterCustomerService({ connection, petCare: {}, contacts: { userIdsByPhone: async () => accounts }, contactCrypto: { lookup: (_channel, phone) => ({ lookupKey: `khoa-${phone}` }), encrypt: () => 'noi-dung-ma-hoa-gia-lap' } });
  correction = createCounterProfileCorrection({ connection, clock });
  locations = createServiceLocationManagement({ connection, clock });
  settings = createPickupFeeSettings({ connection, clock });
  pickups = createCounterPickupService({ connection, settings, facilityCoordinates: [105.52, 21.01], routeDistance: async () => distance });
  visitPickup = createVisitPickupService({ connection, clock });
  for (const name of ['notifications', 'refunds', 'cases', 'groomingappointments', 'employeevisitoffers', 'bookingchangerequests', 'employeescheduleevents', 'employeescheduleproposals']) await connection.db.createCollection(name).catch(() => {});
  await db.ready();
}, 600000);
afterAll(async () => { await db?.stop(); }, 30000);
beforeEach(async () => {
  await db.clear(); accounts = []; distance = 3000;
  await db.col('users').insertMany([[sale, 'SALE_STAFF'], [staff, 'STAFF'], [admin, 'ADMIN']].map(([who, role]) => ({ _id: new Types.ObjectId(who.userId), displayName: 'Nhân viên giả lập', roles: [role], state: 'ACTIVE' })));
});
const models = () => db.connection.models;

describe('COUNTER-CUST-01 createCustomer', () => {
  const create = (over = {}, who = sale) => customers.createCustomer(who, { familyAndMiddleName: 'Nguyễn Văn', givenName: 'An', phone: '0912345678', ...over });
  it('COUNTER-CUST-01-UTCID01 creates counter customer profile from name and new phone with UNVERIFIED contact', async () => {
    await expect(create()).resolves.toMatchObject({ customer: { displayName: 'Nguyễn Văn An' } });
    expect(await models().User.findOne({ roles: 'CUSTOMER' }).lean()).toMatchObject({ createdChannel: 'COUNTER', state: 'ACTIVE' });
    expect(await models().Contact.findOne({ channel: 'PHONE' }).lean()).toMatchObject({ state: 'UNVERIFIED' });
  });
  it('COUNTER-CUST-01-UTCID02 rejects creation when phone is already linked to an account', async () => {
    accounts = [String(oid())];
    await expect(create()).rejects.toMatchObject({ status: 409, code: 'CONTACT_ALREADY_LINKED' });
    expect(await models().User.countDocuments({ roles: 'CUSTOMER' })).toBe(0);
  });
  it('COUNTER-CUST-01-UTCID03 rejects 9-digit or 11-digit phone number', async () => {
    for (const phone of ['091234567', '09123456789']) await expect(create({ phone })).rejects.toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });
  });
  it('COUNTER-CUST-01-UTCID04 concurrent creation for same phone creates only one profile', async () => {
    const results = await Promise.allSettled([create(), create()]);
    expect(results.map(row => row.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await models().User.countDocuments({ roles: 'CUSTOMER' })).toBe(1);
  });
  // Report 3 Counter Booking, MSG03: 10 digits starting with 0.
  it('COUNTER-CUST-01-UTCID05 accepts 10-digit phone starting with 02', knownDefect({
    report3: async () => { await expect(create({ phone: '0212345678' })).resolves.toMatchObject({ customer: { displayName: 'Nguyễn Văn An' } }); },
    current: async () => {
      await expect(create({ phone: '0212345678' })).rejects.toMatchObject({ status: 422, code: 'VALIDATION_FAILED', message: 'Invalid counter customer details' });
      expect(await models().User.countDocuments({ roles: 'CUSTOMER' })).toBe(0);
      // Control: the same request with a mobile number is accepted, so only the number is refused.
      await expect(create()).resolves.toMatchObject({ customer: { displayName: 'Nguyễn Văn An' } });
    }
  }));
});
describe('COUNTER-PICK-01 createPickupDrivingRoute', () => {
  const route = response => createPickupDrivingRoute({ baseUrl: 'http://localhost:5000', fetchImpl: jest.fn(async () => response) });
  const answer = (code, routes) => ({ ok: true, json: async () => ({ code, routes }) });
  it('COUNTER-PICK-01-UTCID01 returns road driving distance in meters from map provider', async () => {
    await expect(route(answer('Ok', [{ distance: 3000 }]))([105.52, 21.01], [105.53, 21.02])).resolves.toBe(3000);
  });
  it('COUNTER-PICK-01-UTCID02 reports PICKUP_DISTANCE_UNAVAILABLE when map is disabled, errors, or returns no route', async () => {
    for (const find of [createPickupDrivingRoute(), route({ ok: false }), route(answer('NoRoute', []))])
      await expect(find([105.52, 21.01], [105.53, 21.02])).rejects.toMatchObject({ status: 503, code: 'PICKUP_DISTANCE_UNAVAILABLE' });
  });
  it('COUNTER-PICK-01-UTCID03 rejects out-of-range coordinates and accepts 0-meter distance', async () => {
    await expect(route(answer('Ok', [{ distance: 0 }]))([180, 90], [180, 90])).resolves.toBe(0);
    await expect(route(answer('Ok', [{ distance: 0 }]))([180.1, 90], [180, 90])).rejects.toMatchObject({ code: 'PICKUP_DISTANCE_UNAVAILABLE' });
  });
});
describe('COUNTER-PICK-02 quoteForCustomer', () => {
  const addressId = oid();
  beforeEach(async () => {
    await settings.update(admin, { expectedVersion: 0, effectiveAt: new Date(NOW).toISOString(), reason: 'Đặt phí đón', ...BANDS });
    await models().CustomerAddress.collection.insertOne({ _id: addressId, ownerId: customerId, label: 'Nhà', location: '1 Đường Giả Lập', state: 'ACTIVE', version: 0, pointConfirmedAt: new Date(NOW), point: { type: 'Point', coordinates: [105.53, 21.02] } });
  });
  const quote = () => pickups.quoteForCustomer(String(customerId), String(addressId));
  it('COUNTER-PICK-02-UTCID01 3 km distance quotes 40,000 VND from 0-5 km tier', async () => {
    await expect(quote()).resolves.toMatchObject({ allowed: true, feeVnd: 40000, distanceKm: 3, snapshot: { feeVnd: 40000, addressLabel: 'Nhà' } });
  });
  it('COUNTER-PICK-02-UTCID02 exact 10 km is allowed at 70,000 VND; 1 meter further is disallowed', async () => {
    distance = 10000; await expect(quote()).resolves.toMatchObject({ allowed: true, feeVnd: 70000 });
    distance = 10001; await expect(quote()).resolves.toMatchObject({ allowed: false, maxKm: 10 });
  });
  it('COUNTER-PICK-02-UTCID03 rejects address belonging to another customer', async () => {
    await expect(pickups.quoteForCustomer(String(oid()), String(addressId))).rejects.toMatchObject({ status: 422, code: 'ADDRESS_CONFIRMATION_REQUIRED' });
  });
  it('COUNTER-PICK-02-UTCID04 reports pickup unavailable when no distance tiers are configured', async () => {
    await models().SystemSettingVersion.collection.deleteMany({});
    await expect(quote()).rejects.toMatchObject({ status: 503, code: 'PICKUP_DISTANCE_UNAVAILABLE' });
  });
});
describe('PICKUP-FEE-01 validatePickupFeePolicy', () => {
  const rejected = over => expect(() => validatePickupFeePolicy({ ...BANDS, ...over })).toThrow(expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' }));
  it('PICKUP-FEE-01-UTCID01 accepts contiguous distance tiers starting at 0 km', () => { expect(validatePickupFeePolicy(BANDS)).toEqual(BANDS); });
  it('PICKUP-FEE-01-UTCID02 rejects gapped tiers, overlapping tiers, non-zero start, and fractional fee', () => {
    const [first, second] = BANDS.tiers;
    for (const tiers of [[first, { ...second, fromKm: 6 }], [first, { ...second, fromKm: 4 }], [{ ...first, fromKm: 1 }, second], [{ ...first, feeVnd: 0.5 }, second]]) rejected({ tiers });
  });
  it('PICKUP-FEE-01-UTCID03 accepts 0 VND fee and 100 tiers; rejects 0 tiers and 101 tiers', () => {
    const bands = count => ({ maxKm: count, tiers: Array.from({ length: count }, (_, index) => ({ fromKm: index, toKm: index + 1, feeVnd: 0 })) });
    expect(validatePickupFeePolicy(bands(100)).tiers).toHaveLength(100);
    rejected(bands(101)); rejected({ tiers: [] });
  });
});
describe('PICKUP-FEE-02 update', () => {
  const body = { expectedVersion: 0, effectiveAt: new Date(NOW).toISOString(), reason: 'Đặt phí đón', ...BANDS };
  it('PICKUP-FEE-02-UTCID01 Admin saves new pickup fee version with reason and actor ID', async () => {
    await expect(settings.update(admin, body)).resolves.toMatchObject({ version: 1, maxKm: 10, reason: 'Đặt phí đón', changedBy: admin.userId });
    await expect(settings.current()).resolves.toMatchObject({ version: 1, tiers: BANDS.tiers });
  });
  it('PICKUP-FEE-02-UTCID02 Staff cannot update pickup fee settings', async () => {
    await expect(settings.update(staff, body)).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
  });
  it('PICKUP-FEE-02-UTCID03 rejects stale expectedVersion with version conflict', async () => {
    await settings.update(admin, body);
    await expect(settings.update(admin, { ...body, effectiveAt: new Date(NOW + 1000).toISOString() })).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
  });
  it('PICKUP-FEE-02-UTCID04 accepts 3 and 500 character reasons and rejects 2 and 501 characters', async () => {
    for (const length of [2, 501]) await expect(settings.update(admin, { ...body, reason: 'a'.repeat(length) })).rejects.toMatchObject({ status: 422 });
    await settings.update(admin, { ...body, reason: 'a'.repeat(3) });
    await expect(settings.update(admin, { ...body, expectedVersion: 1, effectiveAt: new Date(NOW + 1000).toISOString(), reason: 'a'.repeat(500) })).resolves.toMatchObject({ version: 2 });
  });
});
describe('PICKUP-VISIT-01 record', () => {
  async function visit(over = {}) {
    const _id = oid(), bookingId = oid();
    await db.col('bookings').insertOne({ _id: bookingId, customerId });
    await db.col('visits').insertOne({ _id, bookingId, customerId, location: 'FACILITY', state: 'ASSIGNED', version: 0, startAt: new Date(NOW + HOUR), endAt: new Date(NOW + 2 * HOUR), snapshots: { pickup: { feeVnd: 40000 }, pets: [{ name: 'Mèo Mun' }] }, ...over });
    return [String(bookingId), String(_id)];
  }
  it('PICKUP-VISIT-01-UTCID01 records pick-up once and makes repeated call idempotent', async () => {
    const ids = await visit();
    await expect(visitPickup.record(staff, ...ids, 'pick-up')).resolves.toMatchObject({ pickedUpAt: new Date(NOW), petNames: ['Mèo Mun'] });
    await visitPickup.record(staff, ...ids, 'pick-up');
    expect(await db.col('visits').findOne()).toMatchObject({ version: 1, pickedUpAt: new Date(NOW) });
  });
  it('PICKUP-VISIT-01-UTCID02 records return timestamp after visit completes', async () => {
    const ids = await visit({ state: 'COMPLETED', startAt: new Date(NOW - 2 * HOUR), endAt: new Date(NOW - HOUR), pickedUpAt: new Date(NOW - 3 * HOUR), checkOutAt: new Date(NOW - HOUR) });
    await expect(visitPickup.record(staff, ...ids, 'return')).resolves.toMatchObject({ returnedAt: new Date(NOW) });
  });
  it('PICKUP-VISIT-01-UTCID03 rejects recording return before visit is completed', async () => {
    const ids = await visit({ state: 'IN_PROGRESS', pickedUpAt: new Date(NOW - HOUR) });
    await expect(visitPickup.record(staff, ...ids, 'return')).rejects.toMatchObject({ status: 409, code: 'INVALID_STATE' });
  });
  it('PICKUP-VISIT-01-UTCID04 allows pick-up at exact 2 hours before start and rejects 1 ms earlier', async () => {
    await expect(visitPickup.record(staff, ...await visit({ startAt: new Date(NOW + 2 * HOUR), endAt: new Date(NOW + 3 * HOUR) }), 'pick-up')).resolves.toMatchObject({ pickedUpAt: new Date(NOW) });
    await expect(visitPickup.record(staff, ...await visit({ startAt: new Date(NOW + 2 * HOUR + 1), endAt: new Date(NOW + 3 * HOUR) }), 'pick-up')).rejects.toMatchObject({ status: 409 });
  });
  it('PICKUP-VISIT-01-UTCID05 Sale Staff cannot record visit pick-up or return', async () => {
    await expect(visitPickup.record(sale, ...await visit(), 'pick-up')).rejects.toMatchObject({ status: 403 });
  });
});
describe('SERVICE-PLACE-01 update', () => {
  async function service(locationsNow = ['FACILITY']) {
    const _id = oid(), at = new Date(NOW - HOUR);
    await models().Service.collection.insertOne({ _id, code: 'dich-vu-gia-lap', name: 'Dịch vụ giả lập', presentation: { locations: locationsNow, durationMinutes: 60, updatedAt: at } });
    await models().ServiceVersion.collection.insertOne({ serviceId: _id, version: 1, name: 'Dịch vụ giả lập', description: 'Mô tả giả lập', scope: 'Phạm vi giả lập', species: ['DOG'], state: 'ACTIVE', effectiveAt: at, reason: 'Tạo dịch vụ', recordedAt: at });
    return String(_id);
  }
  const body = { expectedVersion: 1, locations: ['HOME', 'FACILITY'], durationMinutes: 90, reason: 'Thêm làm tại nhà' };
  it('SERVICE-PLACE-01-UTCID01 adds HOME service location with visit duration', async () => {
    await expect(locations.update(admin, await service(), body)).resolves.toMatchObject({ version: 2, locations: ['HOME', 'FACILITY'], durationMinutes: 90 });
  });
  it('SERVICE-PLACE-01-UTCID02 rejects empty locations list', async () => {
    await expect(locations.update(admin, await service(), { ...body, locations: [] })).rejects.toMatchObject({ status: 422 });
  });
  it('SERVICE-PLACE-01-UTCID03 rejects adding HOME location without durationMinutes', async () => {
    const missing = { ...body }; delete missing.durationMinutes;
    await expect(locations.update(admin, await service(), missing)).rejects.toMatchObject({ status: 422 });
  });
  it('SERVICE-PLACE-01-UTCID04 rejects stale expectedVersion with version conflict', async () => {
    await expect(locations.update(admin, await service(), { ...body, expectedVersion: 0 })).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
  });
  it('SERVICE-PLACE-01-UTCID05 accepts all 3 distinct locations and rejects duplicates', async () => {
    const id = await service();
    await expect(locations.update(admin, id, { ...body, locations: ['HOME', 'HOME'] })).rejects.toMatchObject({ status: 422 });
    await expect(locations.update(admin, id, { ...body, locations: ['HOME', 'FACILITY', 'OUTDOOR'] })).resolves.toMatchObject({ locations: ['HOME', 'FACILITY', 'OUTDOOR'] });
  });
});
describe('COUNTER-FIX-01 correct', () => {
  const receiptId = 'b'.repeat(64);
  // GBR-51 example: bathing 100,000 + pick-up 40,000, home care 3 visits 349,200, one payment of 489,200 VND.
  async function basket({ started = false } = {}) {
    const bookingId = oid(), shopId = oid(), paymentId = oid(), petId = oid(), visits = [1, 2, 3].map(sequence => ({ _id: oid(), bookingId, customerId, sequence, state: 'SCHEDULED', version: 0, snapshots: { employeeServiceNetVnd: 116400 } }));
    if (started) Object.assign(visits[0], { state: 'IN_PROGRESS', checkInAt: new Date(NOW - HOUR) });
    const common = { customerId, createdChannel: 'COUNTER', counterCheckoutId: receiptId, version: 0 };
    await db.col('bookings').insertOne({ _id: bookingId, ...common, financeGuardVersion: 0, state: 'DISPATCH_PENDING', paymentState: 'PAID', paymentSnapshot: { amountVnd: 349200 }, visitIds: visits.map(row => row._id) });
    await db.col('visits').insertMany(visits);
    await db.col('groomingappointments').insertOne({ _id: shopId, ...common, status: 'BOOKED', counterPaymentState: 'PAID', prepaid: { amountVnd: 140000 }, pricing: { totalVnd: 140000, pickupFeeVnd: 40000, tierDiscountVnd: 0 }, pickup: { feeVnd: 40000 }, pets: [{ _id: oid(), petId, status: 'BOOKED', finalPriceVnd: 100000, petSnapshot: { name: 'Cún Vàng' } }] });
    await db.col('payments').insertOne({ _id: paymentId, bookingId, state: 'VERIFIED', counterReceiptId: receiptId, counterTotalVnd: 489200, receiptMoney: { amountVnd: 349200, currency: 'VND' }, version: 0, storageContractVersion: 1 });
    await models().FinanceSourceCommand.collection.insertOne({ _id: receiptId, fingerprint: 'r51', createdAt: new Date(NOW - HOUR), result: { receiptId, status: 'PAID', paid: true, totalVnd: 489200, bookingIds: [String(bookingId)], appointmentId: String(shopId), groomingAmountVnd: 140000 } });
  }
  const refunded = async () => (await db.col('refunds').find().toArray()).reduce((sum, row) => sum + row.amountVnd, 0);
  it('COUNTER-FIX-01-UTCID01 wrong profile before any service starts cancels all without fee, refunds 489,200 VND, and hides from customer', async () => {
    await basket();
    await expect(correction.correct(staff, receiptId, { reason: 'Nhầm hồ sơ khách' })).resolves.toMatchObject({ status: 'CORRECTED', refundVnd: 489200, cancelledCount: 4, started: [] });
    expect(await refunded()).toBe(489200);
    expect(await db.col('visits').distinct('state')).toEqual(['CANCELLED']);
    expect([await db.col('bookings').findOne(), await db.col('groomingappointments').findOne()]).toEqual([expect.objectContaining({ counterProfileHidden: true }), expect.objectContaining({ counterProfileHidden: true, status: 'CANCELLED' })]);
  });
  it('COUNTER-FIX-01-UTCID02 preserves already started visit and excludes it from refund', async () => {
    await basket({ started: true });
    await expect(correction.correct(staff, receiptId, { reason: 'Nhầm hồ sơ khách' })).resolves.toMatchObject({ refundVnd: 489200 - 116400, cancelledCount: 3, started: [{ kind: 'VISIT', limitVnd: 116400 }] });
    expect(await db.col('visits').countDocuments({ state: 'IN_PROGRESS' })).toBe(1);
  });
  it('COUNTER-FIX-01-UTCID03 rejects blank reason or non-Staff caller without changes', async () => {
    await basket();
    await expect(correction.correct(staff, receiptId, { reason: '  ' })).rejects.toMatchObject({ status: 422 });
    await expect(correction.correct(sale, receiptId, { reason: 'Nhầm hồ sơ khách' })).rejects.toMatchObject({ status: 403 });
    expect(await db.col('refunds').countDocuments()).toBe(0);
  });
  it('COUNTER-FIX-01-UTCID04 repeated correction call refunds only once', async () => {
    await basket(); await correction.correct(staff, receiptId, { reason: 'Nhầm hồ sơ khách' });
    await expect(correction.correct(staff, receiptId, { reason: 'Nhầm hồ sơ khách' })).resolves.toMatchObject({ refundVnd: 489200 });
    expect(await refunded()).toBe(489200);
  });
});
describe('COUNTER-IN-01 counterBookingInput', () => {
  const petId = String(oid()), serviceId = String(oid()), addressId = String(oid());
  const start = '2026-12-16T02:00:00.000Z';
  const valid = (over = {}, line = {}) => ({ customerId: String(customerId), date: '2026-12-15', slot: '10:00', paymentMethod: 'COUNTER_CASH', pickup: { enabled: false }, lines: [{ serviceId, petIds: [petId], location: 'HOME', addressId, visitCount: 1, starts: [start], ...line }], ...over });
  const rejected = body => expect(() => counterBookingInput(body)).toThrow(expect.objectContaining({ status: 422 }));
  it('COUNTER-IN-01-UTCID01 accepts valid basket with customer, pet, service, location, slot, and payment method', () => {
    expect(counterBookingInput(valid())).toEqual({ ...valid(), answers: [] });
  });
  it('COUNTER-IN-01-UTCID02 rejects invalid payment method, missing home address, or non-hourly facility slot', () => {
    rejected(valid({ paymentMethod: 'CARD' })); rejected(valid({}, { addressId: undefined })); rejected(valid({ slot: '10:30' }));
  });
  it('COUNTER-IN-01-UTCID03 rejects visitCount mismatching number of selected start times', () => {
    rejected(valid({}, { visitCount: 2 }));
  });
  it('COUNTER-IN-01-UTCID04 accepts 60 visits and rejects 61 visits', () => {
    const visits = count => ({ visitCount: count, starts: Array.from({ length: count }, (_, index) => new Date(Date.parse(start) + index * HOUR).toISOString()) });
    expect(counterBookingInput(valid({}, visits(60))).lines[0].starts).toHaveLength(60); rejected(valid({}, visits(61)));
  });
});
