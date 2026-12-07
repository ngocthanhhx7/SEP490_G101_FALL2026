import { beforeAll, afterAll, test, expect } from '@jest/globals';
import mongoose from 'mongoose';
import request from 'supertest';
import { createServiceLocationFixture } from '../fixtures/service-location-fixture.js';
import { servicePresentationModel } from '../../src/models/service-presentation.model.js';
let fixture;
beforeAll(async () => { fixture = await createServiceLocationFixture(); }, 600000);
afterAll(async () => { await fixture?.close(); }, 30000);
const headers = (role = 'ADMIN', token = 'fixture-csrf') => ({ 'x-test-role': role, Origin: 'http://127.0.0.1', Host: '127.0.0.1', 'X-CSRF-Token': token });
const body = { expectedVersion: 1, locations: ['HOME', 'FACILITY'], reason: 'Mở nơi thực hiện tại trung tâm' };
const save = (id, value = body) => request(fixture.app).put('/api/v1/services/admin/' + id + '/locations').set(headers()).send(value);

test('new Admin-created service saves locations without fabricated provisioning and public/admin reads agree', async () => {
  const id = await fixture.createService();
  const { Service, ServiceVersion } = fixture.connection.models;
  expect((await Service.findById(id).lean()).presentation).toBeUndefined();
  const count = await fixture.connection.db.listCollections().toArray();
  await save(id).expect(422);
  expect((await Service.findById(id).lean()).presentation).toBeUndefined();
  const response = await save(id, { ...body, durationMinutes: 60 }).expect(200);
  expect(response.body.data).toMatchObject({ serviceId: id, version: 2, locations: body.locations, durationMinutes: 60 });
  const stored = await Service.findById(id);
  await expect(stored.validate()).resolves.toBeUndefined();
  expect(stored.presentation.provisioningRunId).toBeUndefined();
  expect(stored.presentation.category).toBeUndefined();
  expect(stored.presentation.durationMinutes).toBe(60);
  expect(stored.presentation.faq).toHaveLength(0);
  const audit = await ServiceVersion.findOne({ serviceId: id, version: 2 }).lean();
  expect(audit.reason).toBe(body.reason);
  expect(audit.changedBy.toString()).toBe('507f1f77bcf86cd799439001');
  expect((await fixture.catalog.listAdmin()).find(row => row.id === id)).toMatchObject({ locations: body.locations, version: 2 });
  expect((await fixture.catalog.publicList()).services.find(row => row.id === id).details.locations).toEqual(body.locations);
  expect((await fixture.connection.db.listCollections().toArray()).map(c => c.name).sort()).toEqual(count.map(c => c.name).sort());
  // Retired provisioning tooling retains its existing source requirement.
  const legacyConnection = mongoose.createConnection();
  const Legacy = servicePresentationModel(legacyConnection);
  await expect(new Legacy({ serviceId: id, updatedAt: new Date() }).validate()).rejects.toMatchObject({ errors: { provisioningRunId: expect.anything() } });
  await legacyConnection.close();
});

test('existing presentation provenance and unrelated metadata survive; stale and concurrent saves cannot overwrite', async () => {
  const id = await fixture.createService();
  const { Service, ServiceVersion } = fixture.connection.models;
  const runId = new mongoose.Types.ObjectId();
  await Service.updateOne({ _id: id }, { $set: { presentation: { category: 'Grooming', durationMinutes: 60, locations: ['HOME'],
    preparation: ['Hướng dẫn cũ'], exclusions: [], faq: [], provisioningRunId: runId, updatedAt: new Date(0) } } });
  const responses = await Promise.all([save(id), save(id, { ...body, locations: ['OUTDOOR'] })]);
  expect(responses.map(r => r.status).sort()).toEqual([200, 409]);
  expect(await ServiceVersion.countDocuments({ serviceId: id })).toBe(2);
  await save(id).expect(409);
  const stored = await Service.findById(id).lean();
  expect(stored.presentation).toMatchObject({ category: 'Grooming', durationMinutes: 60, preparation: ['Hướng dẫn cũ'], provisioningRunId: runId });
});

test('location command cannot activate future catalog changes early', async () => {
  const id = await fixture.createService();
  const Version = fixture.connection.models.ServiceVersion;
  const current = await Version.findOne({ serviceId: id }).lean();
  delete current._id;
  await Version.create({ ...current, version: 2, name: 'Tên tương lai', effectiveAt: new Date(Date.now() + 3600000) });
  const response = await save(id, { ...body, expectedVersion: 2 }).expect(409);
  expect(response.body.error.code).toBe('SERVICE_CHANGE_SCHEDULED');
  expect((await fixture.connection.models.Service.findById(id).lean()).presentation).toBeUndefined();
  expect(await Version.countDocuments({ serviceId: id })).toBe(2);
});

test('HTTP authentication, role, CSRF and validation failures make no location/version writes', async () => {
  const id = await fixture.createService();
  const path = '/api/v1/services/admin/' + id + '/locations';
  await request(fixture.app).put(path).send(body).expect(401);
  await request(fixture.app).put(path).set(headers('STAFF')).send(body).expect(403);
  await request(fixture.app).put(path).set(headers('CUSTOMER')).send(body).expect(403);
  await request(fixture.app).put(path).set(headers('ADMIN', 'wrong')).send(body).expect(403);
  await save(id, { ...body, locations: [] }).expect(422);
  await save('507f1f77bcf86cd799439099').expect(404);
  expect(await fixture.connection.models.ServiceVersion.countDocuments({ serviceId: id })).toBe(1);
  expect((await fixture.connection.models.Service.findById(id).lean()).presentation).toBeUndefined();
});
