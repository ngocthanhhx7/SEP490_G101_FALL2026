import { afterAll, beforeAll, expect, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/environment.js';
import { provisionInitialCatalog } from '../../src/services/initial-catalog-provisioning.service.js';
import { provisionServiceDetails } from '../../src/services/service-details-provisioning.service.js';
import { workflowHash } from '../../src/services/care/workflow-snapshot.service.js';
import { demoPricingPolicy } from '../../src/constants/demo-service-catalog.js';
let replica, connection, app;
beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_catalog_runtime' }).asPromise();
  app = createApp({ config: loadConfig({ NODE_ENV: 'test', MONGO_URI: replica.getUri(), MONGO_DB: 'synthetic_catalog_runtime' }), connection, env: {} });
}, 600000);
afterAll(async () => { await connection?.close(); await replica?.stop(); }, 30000);
test('default runtime serves the real catalog with visibility, effective policy and price gates', async () => {
  await request(app).get('/api/v1/services').expect(200).expect(({ body }) => expect(body.data).toEqual({ available: false, services: [] }));
  const question = { message: 'bên bạn có những dịch vụ gì' };
  await request(app).post('/api/v1/support/chat').send(question).expect(200)
    .expect(({ body }) => expect(body.data.text).toMatch(/chưa có danh sách/));
  const actor = new mongoose.Types.ObjectId();
  const effectiveAt = new Date(Date.now() - 60000);
  await connection.models.SystemSettingVersion.create({ key: 'SERVICE_CATALOG_VISIBLE', version: 1, enabled: true,
    effectiveAt, changedBy: actor, reason: 'Synthetic test setting', recordedAt: effectiveAt });
  const visibleStep = { phase: 'EXECUTION', title: 'Check the leash', instructions: 'Use a fitted leash.',
    species: ['DOG'], locations: ['OUTDOOR'] };
  const definition = { steps: [
    { ...visibleStep, customerVisible: true, photoSlots: [{ title: 'Internal evidence' }] },
    { ...visibleStep, title: 'Internal handover', customerVisible: false }
  ] };
  const service = await connection.models.Service.create({ code: 'synthetic-walk', createdBy: actor, createdAt: effectiveAt,
    workflowDraft: { steps: [{ title: 'Unpublished draft' }] },
    workflowPublished: { definition, hash: workflowHash(definition), actorId: actor } });
  await connection.models.ServiceVersion.create({ serviceId: service._id, version: 1, name: 'Synthetic dog walk',
    description: 'Synthetic care description', scope: 'Synthetic scope', species: ['DOG'], state: 'ACTIVE',
    effectiveAt, changedBy: actor, reason: 'Synthetic publish', recordedAt: effectiveAt });
  await request(app).get('/api/v1/services').query({ workflowFor: String(service._id) }).expect(200)
    .expect(({ body }) => expect(body.data.services).toEqual([]));
  await request(app).post('/api/v1/support/chat').send(question).expect(200)
    .expect(({ body }) => expect(body.data.serviceGroups).toBeUndefined());
  await connection.models.ServicePolicyVersion.create({ serviceId: service._id, version: 1, state: 'PUBLISHED',
    title: 'Synthetic policy', body: 'Synthetic policy content', effectiveAt, changedBy: actor, reason: 'Synthetic policy', recordedAt: effectiveAt });
  await connection.models.ServicePriceVersion.create({ serviceId: service._id, version: 1, amountVnd: 50000,
    currency: 'VND', unitLabel: 'synthetic visit', effectiveAt, changedBy: actor, reason: 'Synthetic price', recordedAt: effectiveAt });
  await request(app).get('/api/v1/services').expect(200).expect(({ body }) => {
    expect(body.data.available).toBe(true); expect(body.data.services).toHaveLength(1);
    expect(body.data.services[0]).toMatchObject({ id: service._id.toString(), name: 'Synthetic dog walk', price: { amountVnd: 50000 } });
    expect(body.data.services[0]).not.toHaveProperty('careWorkflow');
  });
  await request(app).get('/api/v1/services').query({ workflowFor: String(service._id) }).expect(200)
    .expect(({ body }) => expect(body.data.services[0].careWorkflow).toEqual({ steps: [visibleStep] }));
  await request(app).post('/api/v1/support/chat').send(question).expect(200)
    .expect(({ body }) => expect(body.data).toMatchObject({
      topic: 'services', serviceGroups: [{ label: 'Dịch vụ khác', names: ['Synthetic dog walk'] }]
    }));
  await request(app).post('/api/v1/support/chat').send({ message: 'Còn mèo thì sao?', previousTopic: 'services' })
    .expect(200).expect(({ body }) => expect(body.data.text).toMatch(/chưa thấy dịch vụ/));
  await request(app).get('/api/v1/services/admin').expect(404);
});
test('provisions the three real offerings once with migration provenance and preserves later price edits', async () => {
  const config = { auth: { enabled: false } };
  const result = await provisionInitialCatalog({ config, connection });
  expect(result.state).toBe('APPLIED'); expect(result.created).toHaveLength(3);
  expect((await provisionServiceDetails(connection)).state).toBe('APPLIED');
  expect((await provisionServiceDetails(connection)).state).toBe('ALREADY_APPLIED');
  const run = await connection.collection('catalogprovisioningruns').findOne({ key: 'pawworld-initial-three-services-v1' });
  expect(run.actorKind).toBe('SYSTEM_MIGRATION');
  expect(await connection.collection('users').countDocuments()).toBe(0);
  const walk = result.created.find(item => item.code === 'dog-walking');
  await connection.models.ServicePriceVersion.create({ serviceId: walk.id, version: 2, amountVnd: 90000,
    currency: 'VND', unitLabel: '30 phút', effectiveAt: new Date(), changedBy: new mongoose.Types.ObjectId(),
    reason: 'Synthetic admin price edit', recordedAt: new Date() });
  const repeated = await provisionInitialCatalog({ config, connection });
  expect(repeated).toEqual({ state: 'ALREADY_APPLIED', created: [] });
  await request(app).get('/api/v1/services').expect(200).expect(({ body }) => {
    const actual = body.data.services.filter(item => ['home-visit', 'dog-walking', 'vet-escort'].includes(item.code));
    expect(actual).toHaveLength(3);
    expect(actual.find(item => item.code === 'dog-walking').price.amountVnd).toBe(90000);
    expect(actual.find(item => item.code === 'vet-escort').species).toEqual(['DOG', 'CAT']);
    expect(actual.find(item => item.code === 'vet-escort').details.exclusions.join(' ')).toContain('điều trị');
    expect(actual.find(item => item.code === 'home-visit').details.faq).toHaveLength(2);
  });
});

test('detail-only pricing is effective, approved, bounded and contains no private audit fields', async () => {
  const service = await connection.models.Service.findOne({ code: 'synthetic-walk' });
  const serviceId = service._id;
  const now = Date.now(), past = new Date(now - 60000), future = new Date(now + 86400000);
  const policy = demoPricingPolicy({ billingMode: 'PER_VISIT', durationMinutes: 60 });
  const base = { ...policy, serviceId, reason: 'Private audit', approvedBy: new mongoose.Types.ObjectId(), approvedAt: past };
  await connection.models.PricingPolicy.create([
    { ...base, version: 1, effectiveAt: past, status: 'APPROVED' },
    { ...base, version: 2, effectiveAt: future, status: 'APPROVED', comboPerVisitBps: 200 },
    { ...base, version: 3, effectiveAt: past, status: 'DRAFT', comboPerVisitBps: 300 }
  ]);
  const list = await request(app).get('/api/v1/services').expect(200);
  expect(list.body.data.services.find(row => row.id === String(serviceId))).not.toHaveProperty('pricingDetails');
  const detail = await request(app).get('/api/v1/services').query({ workflowFor: String(serviceId) }).expect(200);
  const data = detail.body.data.services.find(row => row.id === String(serviceId)).pricingDetails;
  expect(data.approvedPricing).toMatchObject({ comboPerVisitBps: 100, comboMaxBps: 1000 });
  expect(data.approvedPricing.rules.some(rule => rule.when.species === 'DOG' && rule.bps === 1000)).toBe(true);
  expect(data.approvedPricing.rules.some(rule => rule.when.species === 'CAT')).toBe(false);
  expect(JSON.stringify(data)).not.toMatch(/Private audit|approvedBy|approvalSource|reason/);
  expect(data.tierRates).toBeNull();
  expect(data.pickupConfigured).toBe(false);
  await connection.models.PricingPolicy.deleteMany({ serviceId });
  const unapproved = await request(app).get('/api/v1/services').query({ workflowFor: String(serviceId) }).expect(200);
  expect(unapproved.body.data.services.find(row => row.id === String(serviceId)).pricingDetails.approvedPricing).toBeNull();
});
