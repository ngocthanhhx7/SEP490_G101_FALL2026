import { beforeAll, afterAll, test, expect } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/environment.js';
import { createSessionService } from '../../src/services/session.service.js';
import { userModel } from '../../src/models/user.model.js';
import { createMongoNotificationRepository } from '../../src/services/notifications/mongo-notification.repository.js';
import { createCounterPickupService } from '../../src/services/counter-booking/counter-pickup.service.js';
import { createCounterDirectoryService } from '../../src/services/counter-booking/counter-directory.service.js';
import { createPetCareManagement } from '../../src/services/pet-care-management.service.js';
import { createNotificationService } from '../../src/services/notifications/notification.service.js';
import { financeSourceIndexes } from '../../src/services/settlements/source-provisioning.js';
import { schedulingSourceIndexes } from '../../src/services/employee-scheduling/scheduling-storage.service.js';
import { groomingModels } from '../../src/models/grooming-appointment.model.js';

let replica, connection, app, owner, other, staff, admin, config, petId, addressId;
const base = { Host: '127.0.0.1', Origin: 'http://127.0.0.1' };
const env = { NODE_ENV: 'test', AUTH_ENABLED: 'true', SESSION_TOKEN_SECRET: 'a'.repeat(48), SESSION_CSRF_SECRET: 'b'.repeat(48),
  OTP_HMAC_SECRET: 'c'.repeat(48), CONTACT_LOOKUP_SECRET: 'd'.repeat(48), CONTACT_ENCRYPTION_KEY: 'e'.repeat(32),
  BOOKING_CHECKOUT_ENABLED: 'true', EMPLOYEE_SCHEDULING_ENABLED: 'true', RATE_LIMIT_MAX: '500' };
const pet = { name: 'Synthetic dog', species: 'DOG', breedCode: 'test-dog', weightKg: 4.2, traits: [], careNeedsConfirmed: true,
  ageMonths: 12, sex: 'UNKNOWN', careProfile: { allergies: { status: 'UNKNOWN' }, feeding: { status: 'KNOWN', value: 'Synthetic meal instructions' } } };
const address = { label: 'Synthetic home', location: 'Synthetic street, Hanoi', areaCode: 'DISTRICT_HAI_BA_TRUNG',
  coordinates: [105.85, 21.03], pointConfirmed: true, privateAccessNotes: 'Synthetic owner-only access note', contactPhone: '0912345678', contactName: 'Synthetic contact' };
const headers = (session, key) => ({ ...base, Cookie: `pwc_session=${session.token}`, 'X-CSRF-Token': session.csrfToken, ...(key ? { 'Idempotency-Key': key } : {}) });

test('address contacts persist in the existing address collection and remain owner-only', async () => {
  const collectionsBefore = (await connection.db.listCollections({}, { nameOnly: true }).toArray()).map(row => row.name).sort();
  const path = '/api/v1/pet-care/addresses';
  const withoutPhone = { ...address };
  delete withoutPhone.contactPhone;
  await request(app).post(path).set(headers(owner, 'synthetic-contact-missing')).send(withoutPhone).expect(422);
  const withoutName = { ...address };
  delete withoutName.contactName;
  await request(app).post(path).set(headers(owner, 'synthetic-contact-no-name')).send(withoutName).expect(422);
  for (const invalid of [{ contactPhone: 'abc' }, { contactPhone: 912345678 }, { contactPhone: '0212345678' }, { contactPhone: '+840912345678' }, { contactName: '' }, { contactName: '   ' }, { contactName: 'x'.repeat(101) }]) {
    await request(app).post(path).set(headers(owner, 'synthetic-contact-invalid')).send({ ...address, ...invalid }).expect(422);
  }
  const result = await request(app).post(path).set(headers(owner, 'synthetic-contact-create'))
    .send({ ...address, contactName: ' Nguyễn An ', contactPhone: '0912345678' }).expect(201);
  const createdId = result.body.data.id;
  const stored = await connection.models.CustomerAddress.findById(createdId).select('+contactName +contactPhone').lean();
  expect(stored).toMatchObject({ contactName: 'Nguyễn An', contactPhone: '0912345678' });
  const managed = await request(app).get(path + '/manage').set(headers(owner)).expect(200);
  expect(managed.body.data.find(row => row.id === createdId)).toMatchObject({ contactName: 'Nguyễn An', contactPhone: '0912345678' });
  const safe = await request(app).get(path).set(headers(owner)).expect(200);
  expect(safe.body.data.find(row => String(row._id) === createdId)).not.toHaveProperty('contactPhone');
  expect(JSON.stringify(safe.body)).not.toContain('Nguyễn An');
  const otherList = await request(app).get(path + '/manage').set(headers(other)).expect(200);
  expect(otherList.body.data.some(row => row.id === createdId)).toBe(false);
  await request(app).patch(path + '/' + createdId).set(headers(owner, 'synthetic-contact-update'))
    .send({ ...address, contactName: 'Trần Bình', contactPhone: '+84987654321', expectedVersion: 0 }).expect(200);
  expect(await connection.models.CustomerAddress.findById(createdId).select('+contactName +contactPhone').lean())
    .toMatchObject({ contactName: 'Trần Bình', contactPhone: '+84987654321', version: 1 });
  await request(app).patch(path + '/' + createdId).set(headers(owner, 'synthetic-contact-clear'))
    .send({ ...address, contactName: '', contactPhone: '', expectedVersion: 1 }).expect(422);
  expect(await connection.models.CustomerAddress.findById(createdId).select('+contactName +contactPhone').lean())
    .toMatchObject({ contactName: 'Trần Bình', contactPhone: '+84987654321', version: 1 });
  await connection.models.CustomerAddress.deleteOne({ _id: createdId });
  expect((await connection.db.listCollections({}, { nameOnly: true }).toArray()).map(row => row.name).sort()).toEqual(collectionsBefore);
});
beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  env.MONGO_URI = replica.getUri(); env.MONGO_DB = 'synthetic_customer_care'; config = loadConfig(env);
  connection = await mongoose.createConnection(replica.getUri(), { dbName: env.MONGO_DB }).asPromise();
  app = createApp({ config, connection, env, lifecycle: { draining: false } });
  for (const model of Object.values(connection.models)) { await model.createCollection(); await model.createIndexes(); }
  await connection.db.createCollection('bookings'); await connection.db.createCollection('visits');
  const sessions = createSessionService({ connection, tokenSecret: config.auth.tokenSecret, csrfSecret: config.auth.csrfSecret });
  const create = async role => {
    const user = await userModel(connection).create({ displayName: 'Synthetic fixture', roles: [role], state: 'ACTIVE' });
    return connection.transaction(session => sessions.issueInTransaction(user, session));
  };
  owner = await create('CUSTOMER'); other = await create('CUSTOMER'); staff = await create('STAFF'); admin = await create('ADMIN');
  await connection.models.PetBreed.create({ code: 'test-dog', name: 'Synthetic dog breed', species: 'DOG', active: true, source: 'Synthetic test fixture' });
}, 180000);
afterAll(async () => { await connection?.close(); await replica?.stop(); });

test('real session/CSRF runtime creates one shared pet across concurrent retries, validates care and isolates owners', async () => {
  await request(app).get('/api/v1/pet-care/pets').expect(401);
  await request(app).get('/api/v1/pet-care/pets').set(headers(staff)).expect(403);
  await request(app).post('/api/v1/pet-care/pets').set({ ...base, Cookie: `pwc_session=${owner.token}` }).send(pet).expect(403);
  await request(app).post('/api/v1/pet-care/pets').set(headers(owner, 'synthetic-pet-unconfirmed')).send({ ...pet, careNeedsConfirmed: false }).expect(422);
  const responses = await Promise.all([1, 2].map(() => request(app).post('/api/v1/pet-care/pets').set(headers(owner, 'synthetic-pet-create-01')).send(pet)));
  expect(responses.map(row => ({ status: row.status, body: row.body })) ).toEqual([expect.objectContaining({ status: 201 }), expect.objectContaining({ status: 201 })]);
  expect(responses[0].body.data).toEqual(responses[1].body.data); petId = responses[0].body.data.id;
  expect(await connection.models.Pet.countDocuments()).toBe(1);
  await connection.models.PetBreed.updateOne({ code: pet.breedCode }, { $set: { active: false } });
  try {
    const replay = await request(app).post('/api/v1/pet-care/pets').set(headers(owner, 'synthetic-pet-create-01')).send(pet).expect(201);
    expect(replay.body.data).toEqual(responses[0].body.data);
  } finally {
    await connection.models.PetBreed.updateOne({ code: pet.breedCode }, { $set: { active: true } });
  }
  const list = await request(app).get('/api/v1/pet-care/pets').set(headers(owner)).expect(200);
  expect(list.body.data[0]).toMatchObject({ id: petId, careProfile: pet.careProfile, weightKg: 4.2 });
  expect((await request(app).get('/api/v1/pet-care/pets').set(headers(other)).expect(200)).body.data).toEqual([]);
  await request(app).post('/api/v1/pet-care/pets').set(headers(owner, 'synthetic-pet-create-01')).send({ ...pet, name: 'Changed' }).expect(409);
  await request(app).post('/api/v1/pet-care/pets').set(headers(owner, 'synthetic-pet-invalid-01')).send({ ...pet, careProfile: { allergies: { status: 'UNKNOWN', value: 'Not safe' } } }).expect(422);
  const otherPetEdit = await request(app).patch(`/api/v1/pet-care/pets/${petId}`).set(headers(other, 'synthetic-pet-other-01')).send({ ...pet, expectedVersion: 0 }).expect(403);
  expect(otherPetEdit.body.error).toMatchObject({ code: 'FORBIDDEN', message: 'You do not have permission to open this page.' });
  expect(JSON.stringify(otherPetEdit.body)).not.toContain(pet.name);
  await request(app).patch(`/api/v1/pet-care/pets/${petId}`).set(headers(other, 'synthetic-pet-other-stale')).send({ ...pet, expectedVersion: 99 }).expect(403);
  await request(app).patch(`/api/v1/pet-care/pets/${petId}`).set(headers(staff, 'synthetic-pet-staff-01')).send({ ...pet, expectedVersion: 0 }).expect(403);
  await request(app).patch(`/api/v1/pet-care/pets/${petId}`).set(headers(admin, 'synthetic-pet-admin-01')).send({ ...pet, expectedVersion: 0 }).expect(403);
  await request(app).post('/api/v1/pet-care/pets').set(headers(owner, 'synthetic-pet-create-zero')).send({ ...pet, ageMonths: 0 }).expect(422);
  await request(app).patch(`/api/v1/pet-care/pets/${petId}`).set(headers(owner, 'synthetic-pet-new-zero')).send({ ...pet, ageMonths: 0, expectedVersion: 0 }).expect(422);
  await connection.models.Pet.updateOne({ _id: petId }, { $set: { ageMonths: 0 } });
  await request(app).patch(`/api/v1/pet-care/pets/${petId}`).set(headers(owner, 'synthetic-pet-update-01')).send({ ...pet, ageMonths: 0, name: 'Updated fixture', expectedVersion: 0 }).expect(200);
  await request(app).patch(`/api/v1/pet-care/pets/${petId}`).set(headers(owner, 'synthetic-pet-stale-01')).send({ ...pet, expectedVersion: 0 }).expect(409);
  const withoutAge = { ...pet, expectedVersion: 1 };
  delete withoutAge.ageMonths;
  await request(app).patch(`/api/v1/pet-care/pets/${petId}`).set(headers(owner, 'synthetic-pet-clear-age')).send(withoutAge).expect(200);
  const cleared = await request(app).get('/api/v1/pet-care/pets').set(headers(owner)).expect(200);
  expect(cleared.body.data[0].ageMonths).toBeUndefined();
});

test('confirmed map address is shared with care setup, owner notes remain scoped and archive replays safely', async () => {
  await request(app).post('/api/v1/pet-care/addresses').set(headers(owner, 'synthetic-address-invalid')).send({ ...address, pointConfirmed: false }).expect(422);
  const result = await request(app).post('/api/v1/pet-care/addresses').set(headers(owner, 'synthetic-address-create')).send(address).expect(201);
  addressId = result.body.data.id;
  const list = await request(app).get('/api/v1/pet-care/addresses/manage').set(headers(owner)).expect(200);
  expect(list.body.data[0]).toMatchObject({ id: addressId, location: address.location, coordinates: address.coordinates, privateAccessNotes: address.privateAccessNotes });
  expect((await request(app).get('/api/v1/pet-care/addresses/manage').set(headers(other)).expect(200)).body.data).toEqual([]);
  const safeList = await request(app).get('/api/v1/pet-care/addresses').set(headers(owner)).expect(200);
  expect(JSON.stringify(safeList.body)).not.toContain(address.privateAccessNotes);
  expect(JSON.stringify(safeList.body)).not.toContain('coordinates');
  const update = { ...address, location: 'Updated synthetic street', expectedVersion: 0 };
  const otherAddrEdit = await request(app).patch(`/api/v1/pet-care/addresses/${addressId}`).set(headers(other, 'synthetic-address-other-01')).send(update).expect(403);
  expect(otherAddrEdit.body.error).toMatchObject({ code: 'FORBIDDEN', message: 'You do not have permission to open this page.' });
  expect(JSON.stringify(otherAddrEdit.body)).not.toContain(address.location);
  expect(JSON.stringify(otherAddrEdit.body)).not.toContain(address.privateAccessNotes);
  await request(app).patch(`/api/v1/pet-care/addresses/${addressId}`).set(headers(other, 'synthetic-address-other-stale')).send({ ...update, expectedVersion: 99 }).expect(403);
  await request(app).patch(`/api/v1/pet-care/addresses/${addressId}`).set(headers(staff, 'synthetic-address-staff-01')).send(update).expect(403);
  await request(app).patch(`/api/v1/pet-care/addresses/${addressId}`).set(headers(admin, 'synthetic-address-admin-01')).send(update).expect(403);
  await request(app).patch(`/api/v1/pet-care/addresses/${addressId}`).set(headers(owner, 'synthetic-address-update')).send(update).expect(200);
  await request(app).patch(`/api/v1/pet-care/addresses/${addressId}`).set(headers(owner, 'synthetic-address-stale')).send(update).expect(409);
  const url = `/api/v1/pet-care/addresses/${addressId}/archives`;
  const visit = { customerId: new mongoose.Types.ObjectId(owner.user.id), addressId: new mongoose.Types.ObjectId(addressId),
    petIds: [new mongoose.Types.ObjectId(petId)], state: 'SCHEDULED' };
  const reservation = await connection.collection('visits').insertOne(visit);
  for (const [path, version, key] of [[url, 1, 'archive-active-address'], [`/api/v1/pet-care/pets/${petId}/archives`, 2, 'archive-active-pet']]) {
    const denied = await request(app).post(path).set(headers(owner, key)).send({ expectedVersion: version }).expect(409);
    expect(denied.body.error.code).toBe('ACTIVE_BOOKING_CONFLICT');
  }
  expect((await connection.models.CustomerAddress.findById(addressId).lean()).state).toBe('ACTIVE');
  expect((await connection.models.Pet.findById(petId).lean()).state).toBe('ACTIVE');
  await connection.collection('visits').updateOne({ _id: reservation.insertedId }, { $set: { state: 'COMPLETED' } });
  for (let i = 0; i < 2; i++) await request(app).post(url).set(headers(owner, 'synthetic-address-archive')).send({ expectedVersion: 1 }).expect(200);
  expect((await request(app).get('/api/v1/pet-care/addresses').set(headers(owner)).expect(200)).body.data).toEqual([]);
});
test('counter-only address is retained for booking and excluded from both customer address lists', async () => {
  const petCare = createPetCareManagement({
    repository: { models: connection.models, connection }
  });
  const created = await petCare.createCounterAddress(owner.user.id, {
    ...address, label: 'Counter visit location'
  }, 'counter-only-address-001', staff.user.id);
  const stored = await connection.models.CustomerAddress.findById(created.id).lean();
  expect(stored).toMatchObject({ createdChannel: 'COUNTER', profileHidden: true,
    pointConfirmedAt: expect.any(Date), areaCode: address.areaCode });
  expect(String(stored.createdBy)).toBe(staff.user.id);
  expect((await request(app).get('/api/v1/pet-care/addresses').set(headers(owner)).expect(200))
    .body.data.some(row => String(row._id ?? row.id) === created.id)).toBe(false);
  expect((await request(app).get('/api/v1/pet-care/addresses/manage').set(headers(owner)).expect(200))
    .body.data.some(row => row.id === created.id)).toBe(false);
  expect((await petCare.listAddresses(owner.user.id, true, true)).some(row => row.id === created.id)).toBe(true);
  const pickup = createCounterPickupService({
    connection, facilityCoordinates: [105.85, 21.02], routeDistance: async () => 1000,
    settings: { current: async () => ({ version: 1, maxKm: 3, tiers: [{ fromKm: 0, toKm: 3, feeVnd: 20000 }] }) }
  });
  await expect(pickup.quoteForCustomer(owner.user.id, created.id))
    .rejects.toMatchObject({ code: 'ADDRESS_CONFIRMATION_REQUIRED' });
  await expect(pickup.quote({ state: 'ACTIVE', roles: ['SALE_STAFF'] }, { customerId: owner.user.id, addressId: created.id }))
    .resolves.toMatchObject({ feeVnd: 20000, snapshot: { addressId: created.id } });
  await request(app).patch('/api/v1/pet-care/addresses/' + created.id).set(headers(owner, 'counter-hidden-update'))
    .send({ ...address, expectedVersion: 0 }).expect(409);
});

test('replays a counter address creation even when the address is outside the first page', async () => {
  const { CustomerAddress } = connection.models;
  await CustomerAddress.insertMany(Array.from({ length: 100 }, (_, index) => ({
    ownerId: other.user.id,
    label: `Synthetic saved address ${index}`,
    location: address.location,
    areaCode: address.areaCode,
    point: { type: 'Point', coordinates: address.coordinates },
    pointConfirmedAt: new Date(),
    version: 0
  })));
  const petCare = createPetCareManagement({ repository: { models: connection.models, connection } });
  const directory = createCounterDirectoryService({
    connection, petCare, customers: { listPets: async () => [] }
  });
  const actor = { userId: staff.user.id };
  const body = { ...address, label: 'Synthetic counter address outside page' };
  const created = await directory.addAddress(actor, other.user.id, body, 'counter-outside-page');
  expect(created).toMatchObject({ label: body.label, areaCode: body.areaCode, pointConfirmedAt: expect.any(Date) });
  expect(await directory.addAddress(actor, other.user.id, body, 'counter-outside-page')).toEqual(created);
  expect(await CustomerAddress.countDocuments({ ownerId: other.user.id, profileHidden: true })).toBe(1);
  expect(await petCare.listAddresses(other.user.id, true, true)).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: created.id })]));
});

test('booking history lists every state with owner-bound pagination, dashboard reads current sources', async () => {
  const customerId = new mongoose.Types.ObjectId(owner.user.id);
  await connection.db.collection('bookings').insertMany(['CANCELLED', 'AWAITING_PAYMENT', 'COMPLETED'].map(state => ({ customerId,
    state, paymentState: 'UNPAID', paymentDeadlineAt: new Date(Date.now() + 60000), checkoutSnapshot: { customerVisits: [{ snapshots: { serviceName: 'Synthetic service' } }] } })));
  const first = await request(app).get('/api/v1/bookings?limit=1').set(headers(owner)).expect(200);
  expect(first.body.data.items).toHaveLength(1); expect(first.body.data.nextCursor).toBeTruthy();
  await request(app).get(`/api/v1/bookings?limit=1&cursor=${first.body.data.nextCursor}`).set(headers(other)).expect(422);
  const all = await request(app).get('/api/v1/bookings?limit=20').set(headers(owner)).expect(200);
  expect(all.body.data.items.map(row => row.state).sort()).toEqual(['AWAITING_PAYMENT', 'CANCELLED', 'COMPLETED']);
  expect(JSON.stringify(all.body)).not.toContain('customerId');
  const dashboard = await request(app).get('/api/v1/dashboards/customer').set(headers(owner)).expect(200);
  expect(dashboard.body.data.metrics.find(row => row.key === 'awaitingPaymentBookings').value).toBe(1);
});

test('notifications persist, preserve owner/role scope and support replayable read receipts', async () => {
  const repository = createMongoNotificationRepository({ connection, cursorSecret: config.auth.tokenSecret });
  const service = createNotificationService({ repository });
  const event = { eventId: 'synthetic-booking-event', eventType: 'BOOKING_CREATED', title: 'Synthetic booking', message: 'Synthetic notification',
    recipients: [{ recipientId: owner.user.id, role: 'CUSTOMER' }], deepLink: '/account/bookings' };
  const first = await service.publish(event); await service.publish(event);
  const list = await request(app).get('/api/v1/notifications').set(headers(owner)).expect(200);
  expect(list.body.data.unreadCount).toBe(1); expect(list.body.data.items).toHaveLength(1);
  const notificationId = first.notificationIds[0];
  await request(app).post(`/api/v1/notifications/${notificationId}/read-receipts`).set(headers(other)).expect(404);
  for (let i = 0; i < 2; i++) await request(app).post(`/api/v1/notifications/${notificationId}/read-receipts`).set(headers(owner)).expect(200);
  expect((await request(app).get('/api/v1/notifications').set(headers(owner)).expect(200)).body.data.unreadCount).toBe(0);
});

test('booking history does not report payment expiry without verified provider status or mutate storage', async () => {
  const row = { customerId: new mongoose.Types.ObjectId(owner.user.id), state: 'AWAITING_PAYMENT', paymentState: 'UNPAID',
    paymentDeadlineAt: new Date(Date.now() - 60000) };
  const inserted = await connection.db.collection('bookings').insertOne(row);
  const result = await request(app).get('/api/v1/bookings').set(headers(owner)).expect(200);
  expect(result.body.data.items.find(item => item.id === String(inserted.insertedId)).state).toBe('AWAITING_PAYMENT');
  expect((await connection.db.collection('bookings').findOne({ _id: inserted.insertedId })).state).toBe('AWAITING_PAYMENT');
});

test('duplicate addresses reject the same location and normalized phone regardless of contact name without writing', async () => {
  const path = '/api/v1/pet-care/addresses';
  const body = { ...address, location: 'Synthetic duplicate street', contactName: 'Nguyễn An' };
  const first = await request(app).post(path).set(headers(owner, 'duplicate-address-first')).send(body).expect(201);
  const count = await connection.models.CustomerAddress.countDocuments();
  const commands = await connection.models.PetCareCommand.countDocuments();
  const duplicate = await request(app).post(path).set(headers(owner, 'duplicate-address-again'))
    .send({ ...body, label: 'Different label', location: '  SYNTHETIC   DUPLICATE STREET ', contactName: 'Trần Bình', contactPhone: '+84912345678' }).expect(409);
  expect(duplicate.body.error).toMatchObject({ code: 'ADDRESS_ALREADY_SAVED', message: 'Địa chỉ này đã được lưu' });
  expect(await connection.models.CustomerAddress.countDocuments()).toBe(count);
  expect(await connection.models.PetCareCommand.countDocuments()).toBe(commands);
  const replay = await request(app).post(path).set(headers(owner, 'duplicate-address-first')).send(body).expect(201);
  expect(replay.body.data).toEqual(first.body.data);
  for (const [index, changes] of [{ location: 'Another synthetic street' }, { contactPhone: '0987654321' }].entries()) {
    await request(app).post(path).set(headers(owner, 'duplicate-address-distinct-' + index)).send({ ...body, ...changes }).expect(201);
  }
  await request(app).post(path).set(headers(other, 'duplicate-address-other-owner')).send(body).expect(201);
  await connection.models.CustomerAddress.updateOne({ _id: first.body.data.id }, { $set: { state: 'ARCHIVED' } });
  await request(app).post(path).set(headers(owner, 'duplicate-address-after-archive')).send(body).expect(201);
});

test('concurrent creates with different command keys cannot save the same address twice', async () => {
  const body = { ...address, location: 'Synthetic concurrent duplicate street' };
  const results = await Promise.all(['one', 'two'].map(key => request(app).post('/api/v1/pet-care/addresses')
    .set(headers(owner, 'concurrent-duplicate-' + key)).send(body)));
  expect(results.map(result => result.status).sort()).toEqual([201, 409]);
  expect(results.find(result => result.status === 409).body.error.code).toBe('ADDRESS_ALREADY_SAVED');
  expect(await connection.models.CustomerAddress.countDocuments({ location: body.location })).toBe(1);
  await request(app).post('/api/v1/pet-care/addresses').set(headers(owner)).send(body).expect(409);
});

test('missing notification storage is unavailable rather than an empty inbox', async () => {
  await connection.models.Notification.collection.drop();
  try {
    const result = await request(app).get('/api/v1/notifications').set(headers(owner)).expect(503);
    expect(result.body.error.code).toBe('NOTIFICATION_STORAGE_NOT_READY');
  } finally {
    await connection.models.Notification.createCollection();
    await connection.models.Notification.createIndexes();
  }
});

test('GBR-10 saved address management shares live service-area served status with booking addresses when an area is paused', async () => {
  const { ServiceArea } = connection.models;
  const created = await request(app).post('/api/v1/pet-care/addresses').set(headers(owner, 'paused-area-address-01'))
    .send({ ...address, label: 'Paused area home', location: 'Synthetic paused area street' }).expect(201);
  const createdId = created.body.data.id;
  try {
    await ServiceArea.deleteMany({});
    await ServiceArea.insertMany([
      { _id: 'coverage-policy', level: 'CONTROL', label: 'Policy', enabled: true, sourceVersion: 'test', guardVersion: 0 },
      { _id: address.areaCode, level: 'DISTRICT', label: 'Quận Hai Bà Trưng', enabled: true, sourceVersion: 'test' }
    ]);

    const openManage = await request(app).get('/api/v1/pet-care/addresses/manage').set(headers(owner)).expect(200);
    const openBooking = await request(app).get('/api/v1/pet-care/addresses').set(headers(owner)).expect(200);
    expect(openManage.body.data.find(row => row.id === createdId)).toMatchObject({ served: true, areaLabel: 'Quận Hai Bà Trưng' });
    expect(openBooking.body.data.find(row => String(row._id) === createdId)).toMatchObject({ served: true, areaLabel: 'Quận Hai Bà Trưng' });

    await ServiceArea.updateOne({ _id: address.areaCode }, { $set: { enabled: false } });
    const pausedManage = await request(app).get('/api/v1/pet-care/addresses/manage').set(headers(owner)).expect(200);
    const pausedBooking = await request(app).get('/api/v1/pet-care/addresses').set(headers(owner)).expect(200);
    expect(pausedManage.body.data.find(row => row.id === createdId)).toMatchObject({ served: false, areaLabel: null });
    expect(pausedBooking.body.data.find(row => String(row._id) === createdId)).toMatchObject({ served: false, areaLabel: null });
  } finally {
    await ServiceArea.deleteMany({});
    await connection.models.CustomerAddress.deleteOne({ _id: createdId });
  }
});

test('UC-12/UC-13 lists active booking and grooming references and blocks archiving until finished', async () => {
  const createdPet = await request(app).post('/api/v1/pet-care/pets').set(headers(owner, 'active-guard-pet-01'))
    .send({ ...pet, name: 'Active Guard Pet' }).expect(201);
  const createdAddr = await request(app).post('/api/v1/pet-care/addresses').set(headers(owner, 'active-guard-addr-01'))
    .send({ ...address, label: 'Active Guard Home', location: 'Synthetic active guard street' }).expect(201);
  const guardPetId = createdPet.body.data.id;
  const guardAddrId = createdAddr.body.data.id;
  const bookingObjectId = new mongoose.Types.ObjectId();
  const visitObjectId = new mongoose.Types.ObjectId();
  const groomingObjectId = new mongoose.Types.ObjectId();

  try {
    await connection.db.collection('bookings').insertOne({
      _id: bookingObjectId,
      customerId: new mongoose.Types.ObjectId(owner.user.id),
      state: 'ASSIGNED',
      paymentState: 'PAID'
    });
    await connection.db.collection('visits').insertOne({
      _id: visitObjectId,
      bookingId: bookingObjectId,
      customerId: new mongoose.Types.ObjectId(owner.user.id),
      addressId: new mongoose.Types.ObjectId(guardAddrId),
      petIds: [new mongoose.Types.ObjectId(guardPetId)],
      state: 'ASSIGNED'
    });

    const petsWithVisit = await request(app).get('/api/v1/pet-care/pets').set(headers(owner)).expect(200);
    expect(petsWithVisit.body.data.find(row => row.id === guardPetId)).toMatchObject({
      hasActiveBooking: true,
      activeBookings: [{ id: String(bookingObjectId), code: null }]
    });
    const addrsWithVisit = await request(app).get('/api/v1/pet-care/addresses/manage').set(headers(owner)).expect(200);
    expect(addrsWithVisit.body.data.find(row => row.id === guardAddrId)).toMatchObject({
      hasActiveBooking: true,
      activeBookings: [{ id: String(bookingObjectId), code: null }]
    });
    await request(app).post(`/api/v1/pet-care/pets/${guardPetId}/archives`).set(headers(owner, 'archive-visit-pet'))
      .send({ expectedVersion: 0 }).expect(409);
    await request(app).post(`/api/v1/pet-care/addresses/${guardAddrId}/archives`).set(headers(owner, 'archive-visit-addr'))
      .send({ expectedVersion: 0 }).expect(409);

    await connection.db.collection('visits').updateOne({ _id: visitObjectId }, { $set: { state: 'COMPLETED' } });
    await connection.db.collection('bookings').updateOne({ _id: bookingObjectId }, { $set: { state: 'COMPLETED' } });

    await connection.db.collection('groomingappointments').insertOne({
      _id: groomingObjectId,
      code: 'GR-1001',
      customerId: new mongoose.Types.ObjectId(owner.user.id),
      status: 'BOOKED',
      pets: [{ petId: new mongoose.Types.ObjectId(guardPetId), status: 'BOOKED' }],
      pickup: { addressId: new mongoose.Types.ObjectId(guardAddrId) }
    });

    const petsWithGrooming = await request(app).get('/api/v1/pet-care/pets').set(headers(owner)).expect(200);
    expect(petsWithGrooming.body.data.find(row => row.id === guardPetId)).toMatchObject({
      hasActiveBooking: true,
      activeBookings: [{ id: String(groomingObjectId), code: 'GR-1001' }]
    });
    const addrsWithGrooming = await request(app).get('/api/v1/pet-care/addresses/manage').set(headers(owner)).expect(200);
    expect(addrsWithGrooming.body.data.find(row => row.id === guardAddrId)).toMatchObject({
      hasActiveBooking: true,
      activeBookings: [{ id: String(groomingObjectId), code: 'GR-1001' }]
    });
    await request(app).post(`/api/v1/pet-care/pets/${guardPetId}/archives`).set(headers(owner, 'archive-groom-pet'))
      .send({ expectedVersion: 0 }).expect(409);
    await request(app).post(`/api/v1/pet-care/addresses/${guardAddrId}/archives`).set(headers(owner, 'archive-groom-addr'))
      .send({ expectedVersion: 0 }).expect(409);

    await connection.db.collection('groomingappointments').updateOne({ _id: groomingObjectId }, { $set: { status: 'HANDED_BACK_PAID' } });
    await request(app).post(`/api/v1/pet-care/pets/${guardPetId}/archives`).set(headers(owner, 'archive-free-pet'))
      .send({ expectedVersion: 0 }).expect(200);
    await request(app).post(`/api/v1/pet-care/addresses/${guardAddrId}/archives`).set(headers(owner, 'archive-free-addr'))
      .send({ expectedVersion: 0 }).expect(200);
  } finally {
    await connection.db.collection('visits').deleteOne({ _id: visitObjectId });
    await connection.db.collection('bookings').deleteOne({ _id: bookingObjectId });
    await connection.db.collection('groomingappointments').deleteOne({ _id: groomingObjectId });
    await connection.models.Pet.deleteOne({ _id: guardPetId });
    await connection.models.CustomerAddress.deleteOne({ _id: guardAddrId });
  }
});

test('UC-14/UC-15 persists optional careRequirements on pet create and update', async () => {
  const created = await request(app).post('/api/v1/pet-care/pets').set(headers(owner, 'care-req-create-01'))
    .send({
      ...pet,
      name: 'Care Req Pet',
      careProfile: {
        ...pet.careProfile,
        careRequirements: { status: 'KNOWN', value: 'Chải lông nhẹ sau bữa ăn.' }
      }
    }).expect(201);
  const createdId = created.body.data.id;
  try {
    const listed = await request(app).get('/api/v1/pet-care/pets').set(headers(owner)).expect(200);
    expect(listed.body.data.find(row => row.id === createdId)?.careProfile?.careRequirements).toEqual({
      status: 'KNOWN',
      value: 'Chải lông nhẹ sau bữa ăn.'
    });

    await request(app).patch(`/api/v1/pet-care/pets/${createdId}`).set(headers(owner, 'care-req-update-01'))
      .send({
        ...pet,
        name: 'Care Req Pet',
        expectedVersion: 0,
        careProfile: {
          ...pet.careProfile,
          careRequirements: { status: 'KNOWN', value: 'Lau chân sau khi đi dạo.' }
        }
      }).expect(200);
    const updated = await request(app).get('/api/v1/pet-care/pets').set(headers(owner)).expect(200);
    expect(updated.body.data.find(row => row.id === createdId)?.careProfile?.careRequirements).toEqual({
      status: 'KNOWN',
      value: 'Lau chân sau khi đi dạo.'
    });
  } finally {
    await connection.models.Pet.deleteOne({ _id: createdId });
  }
});

test('UC-14/UC-15 defaults vaccinationStatus to UNKNOWN for new and legacy pets and preserves existing vaccine notes', async () => {
  const legacyId = new mongoose.Types.ObjectId();
  await connection.db.collection('pets').insertOne({
    _id: legacyId,
    ownerId: new mongoose.Types.ObjectId(owner.user.id),
    name: 'Legacy Pet',
    species: 'DOG',
    breedCode: 'test-dog',
    weightKg: 5,
    traits: [],
    careNeedsConfirmed: true,
    careProfile: { vaccination: { status: 'KNOWN', value: '5in1 — 2025-10-01' } },
    state: 'ACTIVE',
    version: 0
  });
  const created = await request(app).post('/api/v1/pet-care/pets').set(headers(owner, 'vacc-status-create-01'))
    .send({ ...pet, name: 'Vacc Status Pet' }).expect(201);
  const createdId = created.body.data.id;
  try {
    const listed = await request(app).get('/api/v1/pet-care/pets').set(headers(owner)).expect(200);
    expect(listed.body.data.find(row => row.id === String(legacyId))).toMatchObject({
      vaccinationStatus: 'UNKNOWN',
      lastVaccinationDate: null,
      careProfile: { vaccination: { status: 'KNOWN', value: '5in1 — 2025-10-01' } }
    });
    expect(listed.body.data.find(row => row.id === createdId)).toMatchObject({
      vaccinationStatus: 'UNKNOWN',
      lastVaccinationDate: null
    });

    await request(app).patch(`/api/v1/pet-care/pets/${createdId}`).set(headers(owner, 'vacc-status-invalid'))
      .send({ ...pet, name: 'Vacc Status Pet', expectedVersion: 0, vaccinationStatus: 'INVALID_STATUS' }).expect(422);

    await request(app).patch(`/api/v1/pet-care/pets/${createdId}`).set(headers(owner, 'vacc-status-complete'))
      .send({
        ...pet,
        name: 'Vacc Status Pet',
        expectedVersion: 0,
        vaccinationStatus: 'COMPLETE',
        lastVaccinationDate: '2026-10-15',
        careProfile: { ...pet.careProfile, vaccination: { status: 'KNOWN', value: 'Rabies — 2026-10-15' } }
      }).expect(200);

    const afterComplete = await request(app).get('/api/v1/pet-care/pets').set(headers(owner)).expect(200);
    expect(afterComplete.body.data.find(row => row.id === createdId)).toMatchObject({
      vaccinationStatus: 'COMPLETE',
      lastVaccinationDate: '2026-10-15',
      careProfile: { vaccination: { status: 'KNOWN', value: 'Rabies — 2026-10-15' } }
    });

    await request(app).patch(`/api/v1/pet-care/pets/${createdId}`).set(headers(owner, 'vacc-status-not-complete'))
      .send({ ...pet, name: 'Vacc Status Pet', expectedVersion: 1, vaccinationStatus: 'NOT_COMPLETE', lastVaccinationDate: null }).expect(200);
    const afterNotComplete = await request(app).get('/api/v1/pet-care/pets').set(headers(owner)).expect(200);
    expect(afterNotComplete.body.data.find(row => row.id === createdId)).toMatchObject({
      vaccinationStatus: 'NOT_COMPLETE',
      lastVaccinationDate: null
    });
  } finally {
    await connection.models.Pet.deleteMany({ _id: { $in: [legacyId, createdId] } });
  }
});

test('UC-14/UC-15 rejects future vaccination dates on create and update without overwriting saved date', async () => {
  const created = await request(app).post('/api/v1/pet-care/pets').set(headers(owner, 'vacc-date-create-01'))
    .send({
      ...pet,
      name: 'Vacc Date Pet',
      vaccinationStatus: 'COMPLETE',
      lastVaccinationDate: '2026-11-01',
      careProfile: { ...pet.careProfile, vaccination: { status: 'KNOWN', value: 'Rabies — 2026-11-01' } }
    }).expect(201);
  const createdId = created.body.data.id;
  try {
    await request(app).post('/api/v1/pet-care/pets').set(headers(owner, 'vacc-date-future-create'))
      .send({ ...pet, name: 'Future Pet', lastVaccinationDate: '2099-01-01' }).expect(422);

    const badLast = await request(app).patch(`/api/v1/pet-care/pets/${createdId}`).set(headers(owner, 'vacc-date-future-update-1'))
      .send({ ...pet, name: 'Vacc Date Pet', expectedVersion: 0, lastVaccinationDate: '2099-01-01' }).expect(422);
    expect(badLast.body.error.fieldErrors).toEqual({ lastVaccinationDate: 'VACCINATION_DATE_IN_FUTURE' });

    const badRow = await request(app).patch(`/api/v1/pet-care/pets/${createdId}`).set(headers(owner, 'vacc-date-future-update-2'))
      .send({
        ...pet,
        name: 'Vacc Date Pet',
        expectedVersion: 0,
        lastVaccinationDate: '2026-11-01',
        careProfile: { ...pet.careProfile, vaccination: { status: 'KNOWN', value: 'Rabies — 2099-01-01' } }
      }).expect(422);
    expect(badRow.body.error.fieldErrors).toEqual({ vaccination: 'VACCINATION_DATE_IN_FUTURE' });

    const persisted = await request(app).get('/api/v1/pet-care/pets').set(headers(owner)).expect(200);
    expect(persisted.body.data.find(row => row.id === createdId)).toMatchObject({
      lastVaccinationDate: '2026-11-01',
      version: 0,
      careProfile: { vaccination: { status: 'KNOWN', value: 'Rabies — 2026-11-01' } }
    });
  } finally {
    await connection.models.Pet.deleteOne({ _id: createdId });
  }
});

test('UC-12/UC-13 active-booking pipelines filter by customerId, isolate customers on list/archive, and use IXSCAN on visits and groomingappointments', async () => {
  const collectStages = node => {
    if (!node || typeof node !== 'object') return [];
    const own = node.stage ? [{ stage: node.stage, indexName: node.indexName ?? null }] : [];
    return [
      ...own,
      ...collectStages(node.inputStage),
      ...(Array.isArray(node.inputStages) ? node.inputStages.flatMap(collectStages) : [])
    ];
  };
  for (const [name, keys, options] of financeSourceIndexes.filter(([name]) => name === 'visits')) {
    await connection.db.collection(name).createIndex(keys, options);
  }
  for (const [name, keys] of schedulingSourceIndexes.filter(([name]) => name === 'visits')) {
    await connection.db.collection(name).createIndex(keys);
  }
  const { GroomingAppointment } = groomingModels(connection);
  await GroomingAppointment.createCollection();
  await GroomingAppointment.createIndexes();

  const createdPetA = await request(app).post('/api/v1/pet-care/pets').set(headers(owner, 'iso-pet-a-01'))
    .send({ ...pet, name: 'Customer A Pet' }).expect(201);
  const createdAddrA = await request(app).post('/api/v1/pet-care/addresses').set(headers(owner, 'iso-addr-a-01'))
    .send({ ...address, label: 'Customer A Home', location: '10 Isolation Street, Hanoi', contactPhone: '0912000001' }).expect(201);
  const createdPetADeletable = await request(app).post('/api/v1/pet-care/pets').set(headers(owner, 'iso-pet-a-02'))
    .send({ ...pet, name: 'Customer A Free Pet' }).expect(201);
  const createdAddrADeletable = await request(app).post('/api/v1/pet-care/addresses').set(headers(owner, 'iso-addr-a-02'))
    .send({ ...address, label: 'Customer A Free Home', location: '11 Isolation Street, Hanoi', contactPhone: '0912000002' }).expect(201);
  const createdPetB = await request(app).post('/api/v1/pet-care/pets').set(headers(other, 'iso-pet-b-01'))
    .send({ ...pet, name: 'Customer B Pet' }).expect(201);
  const createdAddrB = await request(app).post('/api/v1/pet-care/addresses').set(headers(other, 'iso-addr-b-01'))
    .send({ ...address, label: 'Customer B Home', location: '20 Isolation Street, Hanoi', contactPhone: '0912000003' }).expect(201);

  const petAId = createdPetA.body.data.id;
  const addrAId = createdAddrA.body.data.id;
  const petAFreeId = createdPetADeletable.body.data.id;
  const addrAFreeId = createdAddrADeletable.body.data.id;
  const ownerOid = new mongoose.Types.ObjectId(owner.user.id);
  const otherOid = new mongoose.Types.ObjectId(other.user.id);
  const petAOid = new mongoose.Types.ObjectId(petAId);
  const addrAOid = new mongoose.Types.ObjectId(addrAId);
  const petAFreeOid = new mongoose.Types.ObjectId(petAFreeId);
  const addrAFreeOid = new mongoose.Types.ObjectId(addrAFreeId);
  const petBOid = new mongoose.Types.ObjectId(createdPetB.body.data.id);
  const addrBOid = new mongoose.Types.ObjectId(createdAddrB.body.data.id);
  const insertedVisitIds = [];
  const insertedBookingIds = [];
  const insertedGroomingIds = [];

  try {
    // Customer B has active visits & grooming for B's pet/address AND even cross-customer rows referencing A's pet/address
    const bookingBId = new mongoose.Types.ObjectId();
    insertedBookingIds.push(bookingBId);
    await connection.db.collection('bookings').insertOne({
      _id: bookingBId,
      customerId: otherOid,
      state: 'ASSIGNED',
      bookingCode: 'BK-OTHER-B',
      paymentState: 'PAID'
    });
    const otherVisits = [
      { _id: new mongoose.Types.ObjectId(), bookingId: bookingBId, customerId: otherOid, petIds: [petBOid], addressId: addrBOid, state: 'ASSIGNED' },
      { _id: new mongoose.Types.ObjectId(), bookingId: bookingBId, customerId: otherOid, petIds: [petAFreeOid], addressId: addrAFreeOid, state: 'ASSIGNED' },
      ...Array.from({ length: 30 }, () => ({
        _id: new mongoose.Types.ObjectId(),
        bookingId: bookingBId,
        customerId: otherOid,
        petIds: [petBOid],
        addressId: addrBOid,
        state: 'ASSIGNED'
      }))
    ];
    insertedVisitIds.push(...otherVisits.map(v => v._id));
    await connection.db.collection('visits').insertMany(otherVisits);

    const otherGroomings = [
      { _id: new mongoose.Types.ObjectId(), code: 'GR-ISO-B-1', requestReceipt: { key: 'iso-g-b-1' }, customerId: otherOid, status: 'BOOKED', pickup: { addressId: addrBOid }, pets: [{ petId: petBOid, status: 'BOOKED' }] },
      { _id: new mongoose.Types.ObjectId(), code: 'GR-ISO-B-2', requestReceipt: { key: 'iso-g-b-2' }, customerId: otherOid, status: 'BOOKED', pickup: { addressId: addrAFreeOid }, pets: [{ petId: petAFreeOid, status: 'BOOKED' }] }
    ];
    insertedGroomingIds.push(...otherGroomings.map(g => g._id));
    await connection.db.collection('groomingappointments').insertMany(otherGroomings);

    // Customer A must NOT see B's bookings on A's pets or addresses, and CAN archive A's free pet & address
    const petListA = await request(app).get('/api/v1/pet-care/pets').set(headers(owner)).expect(200);
    expect(petListA.body.data.find(row => row.id === petAFreeId)).toMatchObject({ hasActiveBooking: false, activeBookings: [] });
    const addrListA = await request(app).get('/api/v1/pet-care/addresses/manage').set(headers(owner)).expect(200);
    expect(addrListA.body.data.find(row => row.id === addrAFreeId)).toMatchObject({ hasActiveBooking: false, activeBookings: [] });

    await request(app).post(`/api/v1/pet-care/pets/${petAFreeId}/archives`).set(headers(owner, 'iso-archive-pet-a-free'))
      .send({ expectedVersion: 0 }).expect(200);
    await request(app).post(`/api/v1/pet-care/addresses/${addrAFreeId}/archives`).set(headers(owner, 'iso-archive-addr-a-free'))
      .send({ expectedVersion: 0 }).expect(200);

    // Now seed Customer A's own active visit, completed historical visits, and active grooming appointment
    const bookingAId = new mongoose.Types.ObjectId();
    const bookingADoneId = new mongoose.Types.ObjectId();
    insertedBookingIds.push(bookingAId, bookingADoneId);
    await connection.db.collection('bookings').insertMany([
      { _id: bookingAId, customerId: ownerOid, state: 'ASSIGNED', bookingCode: 'BK-OWN-A', paymentState: 'PAID' },
      { _id: bookingADoneId, customerId: ownerOid, state: 'COMPLETED', bookingCode: 'BK-OWN-DONE', paymentState: 'PAID' }
    ]);
    const ownerVisits = [
      { _id: new mongoose.Types.ObjectId(), bookingId: bookingAId, customerId: ownerOid, petIds: [petAOid], addressId: addrAOid, state: 'SCHEDULED' },
      ...Array.from({ length: 40 }, () => ({
        _id: new mongoose.Types.ObjectId(),
        bookingId: bookingADoneId,
        customerId: ownerOid,
        petIds: [petAOid],
        addressId: addrAOid,
        state: 'COMPLETED'
      }))
    ];
    insertedVisitIds.push(...ownerVisits.map(v => v._id));
    await connection.db.collection('visits').insertMany(ownerVisits);

    const ownerGroomingId = new mongoose.Types.ObjectId();
    insertedGroomingIds.push(ownerGroomingId);
    await connection.db.collection('groomingappointments').insertOne({
      _id: ownerGroomingId,
      code: 'GR-ISO-A-1',
      requestReceipt: { key: 'iso-g-a-1' },
      customerId: ownerOid,
      status: 'BOOKED',
      pickup: { addressId: addrAOid },
      pets: [{ petId: petAOid, status: 'BOOKED' }]
    });

    // Reverse direction: A's pet & address with A's own active booking are flagged AND blocked from archive (409)
    const petListAActive = await request(app).get('/api/v1/pet-care/pets').set(headers(owner)).expect(200);
    expect(petListAActive.body.data.find(row => row.id === petAId)).toMatchObject({ hasActiveBooking: true });
    const addrListAActive = await request(app).get('/api/v1/pet-care/addresses/manage').set(headers(owner)).expect(200);
    expect(addrListAActive.body.data.find(row => row.id === addrAId)).toMatchObject({ hasActiveBooking: true });
    await request(app).post(`/api/v1/pet-care/pets/${petAId}/archives`).set(headers(owner, 'iso-archive-pet-a-blocked'))
      .send({ expectedVersion: 0 }).expect(409);
    await request(app).post(`/api/v1/pet-care/addresses/${addrAId}/archives`).set(headers(owner, 'iso-archive-addr-a-blocked'))
      .send({ expectedVersion: 0 }).expect(409);

    // Explain the 3 ACTUAL new queries/pipelines: (1) pet visits aggregation, (2) address visits aggregation, (3) grooming list find (pet & address)
    const finishedVisits = ['COMPLETED', 'CANCELLED', 'STAFF_CLOSED', 'SUPERSEDED'];
    const finishedBookings = ['COMPLETED', 'CANCELLED', 'CLOSED', 'PAYMENT_EXPIRED'];
    const ownerVariants = [ownerOid, owner.user.id];
    const petVariants = [petAOid, petAId];
    const addrVariants = [addrAOid, addrAId];

    const petVisitsExplain = await connection.db.collection('visits').aggregate([
      { $match: { customerId: { $in: ownerVariants }, petIds: { $in: petVariants }, state: { $nin: finishedVisits } } },
      { $project: { bookingKey: { $ifNull: ['$bookingId', '$_id'] }, bookingId: 1, resourceIds: '$petIds' } },
      { $unwind: '$resourceIds' },
      { $match: { resourceIds: { $in: petVariants } } },
      { $group: { _id: { resourceId: '$resourceIds', bookingKey: '$bookingKey' }, bookingId: { $first: '$bookingId' } } },
      { $lookup: { from: 'bookings', localField: 'bookingId', foreignField: '_id', pipeline: [{ $project: { state: 1, bookingCode: 1, code: 1 } }], as: 'booking' } },
      { $match: { 'booking.state': { $nin: finishedBookings } } },
      { $project: { _id: 0, resourceId: '$_id.resourceId', bookingKey: '$_id.bookingKey', booking: { $arrayElemAt: ['$booking', 0] } } }
    ], { maxTimeMS: 2000 }).explain('executionStats');
    const petCursorStages = collectStages(petVisitsExplain.stages[0].$cursor.queryPlanner.winningPlan);
    expect(petCursorStages.some(s => s.stage === 'COLLSCAN')).toBe(false);
    expect(petCursorStages.some(s => s.stage === 'IXSCAN' && s.indexName === 'visit_customer_state')).toBe(true);
    expect(petVisitsExplain.stages[0].$cursor.executionStats.totalDocsExamined).toBe(1);
    const petLookupStage = petVisitsExplain.stages.find(s => s.$lookup);
    expect(petLookupStage.collectionScans).toBe(0);
    expect(petLookupStage.indexesUsed).toContain('_id_');

    const addrVisitsExplain = await connection.db.collection('visits').aggregate([
      { $match: { customerId: { $in: ownerVariants }, $or: [{ addressId: { $in: addrVariants } }, { 'snapshots.pickup.addressId': { $in: addrVariants } }], state: { $nin: finishedVisits } } },
      { $project: { bookingKey: { $ifNull: ['$bookingId', '$_id'] }, bookingId: 1, resourceIds: ['$addressId', '$snapshots.pickup.addressId'] } },
      { $unwind: '$resourceIds' },
      { $match: { resourceIds: { $in: addrVariants } } },
      { $group: { _id: { resourceId: '$resourceIds', bookingKey: '$bookingKey' }, bookingId: { $first: '$bookingId' } } },
      { $lookup: { from: 'bookings', localField: 'bookingId', foreignField: '_id', pipeline: [{ $project: { state: 1, bookingCode: 1, code: 1 } }], as: 'booking' } },
      { $match: { 'booking.state': { $nin: finishedBookings } } },
      { $project: { _id: 0, resourceId: '$_id.resourceId', bookingKey: '$_id.bookingKey', booking: { $arrayElemAt: ['$booking', 0] } } }
    ], { maxTimeMS: 2000 }).explain('executionStats');
    const addrCursorStages = collectStages(addrVisitsExplain.stages[0].$cursor.queryPlanner.winningPlan);
    expect(addrCursorStages.some(s => s.stage === 'COLLSCAN')).toBe(false);
    expect(addrCursorStages.some(s => s.stage === 'IXSCAN' && s.indexName === 'visit_customer_state')).toBe(true);
    expect(addrVisitsExplain.stages[0].$cursor.executionStats.totalDocsExamined).toBe(1);
    const addrLookupStage = addrVisitsExplain.stages.find(s => s.$lookup);
    expect(addrLookupStage.collectionScans).toBe(0);
    expect(addrLookupStage.indexesUsed).toContain('_id_');

    const groomingPetExplain = await connection.db.collection('groomingappointments').find(
      {
        customerId: { $in: ownerVariants },
        status: { $in: ['BOOKED', 'CHECKED_IN'] },
        pets: { $elemMatch: { petId: { $in: petVariants }, status: { $ne: 'CANCELLED_NO_CHARGE' } } }
      },
      { projection: { code: 1, 'pets.petId': 1, 'pets.status': 1 }, maxTimeMS: 2000 }
    ).explain('executionStats');
    const groomingPetStages = collectStages(groomingPetExplain.queryPlanner.winningPlan);
    expect(groomingPetStages.some(s => s.stage === 'COLLSCAN')).toBe(false);
    expect(groomingPetStages.some(s => s.stage === 'IXSCAN' && s.indexName === 'customerId_1_status_1_noShow.at_-1')).toBe(true);
    expect(groomingPetExplain.executionStats.totalDocsExamined).toBe(1);
    expect(groomingPetExplain.executionStats.nReturned).toBe(1);

    const groomingAddrExplain = await connection.db.collection('groomingappointments').find(
      {
        customerId: { $in: ownerVariants },
        status: { $in: ['BOOKED', 'CHECKED_IN'] },
        'pickup.addressId': { $in: addrVariants }
      },
      { projection: { code: 1, 'pickup.addressId': 1 }, maxTimeMS: 2000 }
    ).explain('executionStats');
    const groomingAddrStages = collectStages(groomingAddrExplain.queryPlanner.winningPlan);
    expect(groomingAddrStages.some(s => s.stage === 'COLLSCAN')).toBe(false);
    expect(groomingAddrStages.some(s => s.stage === 'IXSCAN' && s.indexName === 'customerId_1_status_1_noShow.at_-1')).toBe(true);
    expect(groomingAddrExplain.executionStats.totalDocsExamined).toBe(1);
    expect(groomingAddrExplain.executionStats.nReturned).toBe(1);
  } finally {
    await connection.db.collection('visits').deleteMany({ _id: { $in: insertedVisitIds } });
    await connection.db.collection('bookings').deleteMany({ _id: { $in: insertedBookingIds } });
    await connection.db.collection('groomingappointments').deleteMany({ _id: { $in: insertedGroomingIds } });
    await connection.models.Pet.deleteMany({ _id: { $in: [petAOid, petAFreeOid, petBOid] } });
    await connection.models.CustomerAddress.deleteMany({ _id: { $in: [addrAOid, addrAFreeOid, addrBOid] } });
  }
});

test('UC-12/UC-13 per-resource active booking lookup is not truncated after 200 visits of another pet or address and archive ignores leading finished-booking visits', async () => {
  const ownerOid = new mongoose.Types.ObjectId(owner.user.id);
  const petARes = await request(app).post('/api/v1/pet-care/pets').set(headers(owner, 'reg-200-pet-a'))
    .send({ ...pet, name: 'Pet A Heavy' }).expect(201);
  const petBRes = await request(app).post('/api/v1/pet-care/pets').set(headers(owner, 'reg-200-pet-b'))
    .send({ ...pet, name: 'Pet B Trailing' }).expect(201);
  const addrARes = await request(app).post('/api/v1/pet-care/addresses').set(headers(owner, 'reg-200-addr-a'))
    .send({ ...address, label: 'Addr A Heavy', location: '101 Heavy Street, Hanoi', contactPhone: '0911111101' }).expect(201);
  const addrBRes = await request(app).post('/api/v1/pet-care/addresses').set(headers(owner, 'reg-200-addr-b'))
    .send({ ...address, label: 'Addr B Trailing', location: '202 Trailing Street, Hanoi', contactPhone: '0911111102' }).expect(201);
  const addrFreeRes = await request(app).post('/api/v1/pet-care/addresses').set(headers(owner, 'reg-200-addr-free'))
    .send({ ...address, label: 'Addr Free', location: '303 Free Street, Hanoi', contactPhone: '0911111103' }).expect(201);

  const petAOid = new mongoose.Types.ObjectId(petARes.body.data.id);
  const petBOid = new mongoose.Types.ObjectId(petBRes.body.data.id);
  const addrAOid = new mongoose.Types.ObjectId(addrARes.body.data.id);
  const addrBOid = new mongoose.Types.ObjectId(addrBRes.body.data.id);
  const addrFreeOid = new mongoose.Types.ObjectId(addrFreeRes.body.data.id);
  const bookingDoneId = new mongoose.Types.ObjectId();
  const bookingAId = new mongoose.Types.ObjectId();
  const bookingBId = new mongoose.Types.ObjectId();
  const visitIds = [];

  try {
    await connection.db.collection('bookings').insertMany([
      { _id: bookingDoneId, customerId: ownerOid, state: 'COMPLETED', bookingCode: 'BK-STALE-DONE' },
      { _id: bookingAId, customerId: ownerOid, state: 'ASSIGNED', bookingCode: 'BK-HEAVY-A' },
      { _id: bookingBId, customerId: ownerOid, state: 'ASSIGNED', bookingCode: 'BK-TRAIL-B' }
    ]);

    const visitDocs = [];
    // Leading stale visit for pet B / addr B whose parent booking is already COMPLETED (must not mask the active visit below)
    const staleVisitId = new mongoose.Types.ObjectId();
    visitIds.push(staleVisitId);
    visitDocs.push({
      _id: staleVisitId,
      bookingId: bookingDoneId,
      customerId: ownerOid,
      petIds: [petBOid],
      addressId: addrBOid,
      state: 'ASSIGNED'
    });
    // 200 ASSIGNED visits for pet A and address A
    for (let i = 0; i < 200; i++) {
      const id = new mongoose.Types.ObjectId();
      visitIds.push(id);
      visitDocs.push({
        _id: id,
        bookingId: bookingAId,
        customerId: ownerOid,
        petIds: [petAOid],
        addressId: addrAOid,
        state: 'ASSIGNED'
      });
    }
    // 1 ASSIGNED visit for pet B and address B inserted AFTER the 200 visits of A
    const trailingVisitId = new mongoose.Types.ObjectId();
    visitIds.push(trailingVisitId);
    visitDocs.push({
      _id: trailingVisitId,
      bookingId: bookingBId,
      customerId: ownerOid,
      petIds: [petBOid],
      addressId: addrBOid,
      state: 'ASSIGNED'
    });
    await connection.db.collection('visits').insertMany(visitDocs);

    // (a) Pet B after 200 ASSIGNED visits of Pet A still reports hasActiveBooking = true
    const petList = await request(app).get('/api/v1/pet-care/pets').set(headers(owner)).expect(200);
    expect(petList.body.data.find(row => row.id === petARes.body.data.id)).toMatchObject({
      hasActiveBooking: true,
      activeBookings: [{ id: String(bookingAId), code: 'BK-HEAVY-A' }]
    });
    expect(petList.body.data.find(row => row.id === petBRes.body.data.id)).toMatchObject({
      hasActiveBooking: true,
      activeBookings: [{ id: String(bookingBId), code: 'BK-TRAIL-B' }]
    });

    // (b) Address B after 200 ASSIGNED visits of Address A still reports hasActiveBooking = true with its code
    const addrList = await request(app).get('/api/v1/pet-care/addresses/manage').set(headers(owner)).expect(200);
    expect(addrList.body.data.find(row => row.id === addrARes.body.data.id)).toMatchObject({
      hasActiveBooking: true,
      activeBookings: [{ id: String(bookingAId), code: 'BK-HEAVY-A' }]
    });
    expect(addrList.body.data.find(row => row.id === addrBRes.body.data.id)).toMatchObject({
      hasActiveBooking: true,
      activeBookings: [{ id: String(bookingBId), code: 'BK-TRAIL-B' }]
    });
    expect(addrList.body.data.find(row => row.id === addrFreeRes.body.data.id)).toMatchObject({
      hasActiveBooking: false,
      activeBookings: []
    });

    // (c) Archive rejects both pet B and address B even though their first visit belongs to COMPLETED bookingDoneId
    const petArchiveDenied = await request(app).post(`/api/v1/pet-care/pets/${petBRes.body.data.id}/archives`)
      .set(headers(owner, 'reg-archive-pet-b-denied')).send({ expectedVersion: 0 }).expect(409);
    expect(petArchiveDenied.body.error.code).toBe('ACTIVE_BOOKING_CONFLICT');
    const addrArchiveDenied = await request(app).post(`/api/v1/pet-care/addresses/${addrBRes.body.data.id}/archives`)
      .set(headers(owner, 'reg-archive-addr-b-denied')).send({ expectedVersion: 0 }).expect(409);
    expect(addrArchiveDenied.body.error.code).toBe('ACTIVE_BOOKING_CONFLICT');

    // (d) Archive succeeds when no active visit remains (and when only a finished-booking visit remains)
    await request(app).post(`/api/v1/pet-care/addresses/${addrFreeRes.body.data.id}/archives`)
      .set(headers(owner, 'reg-archive-addr-free-ok')).send({ expectedVersion: 0 }).expect(200);
    await connection.db.collection('bookings').updateOne({ _id: bookingBId }, { $set: { state: 'COMPLETED' } });
    await request(app).post(`/api/v1/pet-care/pets/${petBRes.body.data.id}/archives`)
      .set(headers(owner, 'reg-archive-pet-b-ok')).send({ expectedVersion: 0 }).expect(200);
    await request(app).post(`/api/v1/pet-care/addresses/${addrBRes.body.data.id}/archives`)
      .set(headers(owner, 'reg-archive-addr-b-ok')).send({ expectedVersion: 0 }).expect(200);
  } finally {
    await connection.db.collection('visits').deleteMany({ _id: { $in: visitIds } });
    await connection.db.collection('bookings').deleteMany({ _id: { $in: [bookingDoneId, bookingAId, bookingBId] } });
    await connection.models.Pet.deleteMany({ _id: { $in: [petAOid, petBOid] } });
    await connection.models.CustomerAddress.deleteMany({ _id: { $in: [addrAOid, addrBOid, addrFreeOid] } });
  }
});

test('GBR-10: Hanoi open-ward addresses named "12 phố Huế, Hai Bà Trưng" and "12 phố Hải Phòng" without "Hà Nội" save and report served=true', async () => {
  const createdIds = [];
  try {
    const cases = [
      { key: 'gbr10-pho-hue', label: 'Nhà phố Huế', location: '12 phố Huế, Hai Bà Trưng', contactPhone: '0911223344' },
      { key: 'gbr10-pho-hai-phong', label: 'Nhà phố Hải Phòng', location: '12 phố Hải Phòng', contactPhone: '0911223355' }
    ];
    for (const item of cases) {
      const res = await request(app).post('/api/v1/pet-care/addresses').set(headers(owner, item.key)).send({
        label: item.label,
        location: item.location,
        areaCode: 'DISTRICT_HAI_BA_TRUNG',
        coordinates: [105.852, 21.015],
        pointConfirmed: true,
        contactName: 'Nguyễn Minh',
        contactPhone: item.contactPhone
      }).expect(201);
      createdIds.push(res.body.data.id);
    }

    const publicList = await request(app).get('/api/v1/pet-care/addresses').set(headers(owner)).expect(200);
    const manageList = await request(app).get('/api/v1/pet-care/addresses/manage').set(headers(owner)).expect(200);
    for (const id of createdIds) {
      expect(publicList.body.data.find(row => String(row._id ?? row.id) === id)).toMatchObject({
        served: true,
        outOfServiceBounds: false
      });
      expect(manageList.body.data.find(row => row.id === id)).toMatchObject({
        served: true,
        outOfServiceBounds: false
      });
    }
  } finally {
    if (createdIds.length) {
      await connection.models.CustomerAddress.deleteMany({ _id: { $in: createdIds.map(id => new mongoose.Types.ObjectId(id)) } });
    }
  }
});
