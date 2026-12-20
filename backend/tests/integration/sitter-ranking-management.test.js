import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import { createServer } from 'node:http';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { rolloutM2 } from '../../src/services/sitter-matching/m2-rollout.js';
import { createAiRepository } from '../../src/services/sitter-matching/matching.repository.js';
import { M2_WEIGHTS } from '../../src/services/sitter-matching/m2-policy.js';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import { aiRuntimeModule } from '../../src/routes/sitter-recommendations.routes.js';
import { matchingModels } from '../../src/models/sitter-matching.model.js';
import { userModel } from '../../src/models/user.model.js';
import { registerModules } from '../../src/routes/module-registry.js';
import { errorHandler, requestId } from '../../src/middlewares/http.js';

const oid = () => new mongoose.Types.ObjectId();
const DAY_MS = 86_400_000;
const BASE_NOW = Date.parse('2026-12-01T10:00:00.000Z');

const actors = {
  admin: { userId: String(oid()), roles: ['ADMIN'], state: 'ACTIVE', expiresAt: BASE_NOW + DAY_MS },
  staff: { userId: String(oid()), roles: ['STAFF'], state: 'ACTIVE', expiresAt: BASE_NOW + DAY_MS },
  customer: { userId: String(oid()), roles: ['CUSTOMER'], state: 'ACTIVE', expiresAt: BASE_NOW + DAY_MS }
};

let replica, connection, server, base, models, User;
let sitter1Id, sitter2Id, serviceId;

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'pwc_ranking_mgmt_test' }).asPromise();
  models = matchingModels(connection);
  User = userModel(connection);
  await Promise.all([
    models.SitterRankingPolicy.syncIndexes(),
    models.SitterMatchingProfile.syncIndexes(),
    models.SitterVisitOutcome.syncIndexes(),
    User.syncIndexes()
  ]);

  const app = express();
  app.use(express.json(), requestId);
  const mod = aiRuntimeModule({
    config: {
      ai: { enabled: true },
      auth: { enabled: true, tokenSecret: 'a'.repeat(32), csrfSecret: 'b'.repeat(32) }
    },
    connection,
    clock: () => BASE_NOW,
    env: { EMPLOYEE_SCHEDULING_ENABLED: 'false' },
    routingProvider: { source: 'SYNTHETIC', matrix: async () => [] }
  });
  registerModules(app, [mod]);
  app.use(errorHandler(() => {}));
  server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
}, 60000);

afterAll(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (connection) await connection.close();
  if (replica) await replica.stop();
});

async function authHeadersFor(actorKey) {
  const a = actors[actorKey];
  const userOid = new mongoose.Types.ObjectId(a.userId);
  const user = await User.findOneAndUpdate(
    { _id: userOid },
    { $set: { displayName: actorKey, roles: a.roles, state: 'ACTIVE', authEpoch: 1, synthetic: false }, $setOnInsert: { version: 0 } },
    { upsert: true, returnDocument: 'after' }
  );
  const { createSessionService } = await import('../../src/services/session.service.js');
  const svc = createSessionService({ connection, clock: () => BASE_NOW, tokenSecret: 'a'.repeat(32), csrfSecret: 'b'.repeat(32) });
  let issued;
  await connection.transaction(async (mongoSession) => {
    issued = await svc.issueInTransaction(user, mongoSession);
  });
  return {
    Cookie: `pwc_session=${issued.token}`,
    Origin: base,
    'X-CSRF-Token': issued.csrfToken
  };
}

beforeEach(async () => {
  await Promise.all([
    connection.collection('users').deleteMany({}),
    connection.collection('authsessions').deleteMany({}),
    connection.collection('airankingpolicies').deleteMany({}),
    connection.collection('aisitterprofiles').deleteMany({}),
    connection.collection('aivisitoutcomes').deleteMany({})
  ]);

  sitter1Id = oid();
  sitter2Id = oid();
  serviceId = oid();

  await User.insertMany([
    { _id: sitter1Id, displayName: 'Sitter Kinh Nghiệm', roles: ['PET_SITTER'], state: 'ACTIVE' },
    { _id: sitter2Id, displayName: 'Sitter Điểm Cao', roles: ['PET_SITTER'], state: 'ACTIVE' }
  ]);

  await models.SitterRankingPolicy.create({
    version: 1,
    status: 'APPROVED',
    effectiveAt: new Date(BASE_NOW - 5 * DAY_MS),
    approvedBy: new mongoose.Types.ObjectId(actors.admin.userId),
    approvedAt: new Date(BASE_NOW - 5 * DAY_MS),
    weights: { fit: 30, travel: 25, quality: 20, reliability: 15, workload: 10 },
    reason: 'Baseline policy'
  });

  await models.SitterMatchingProfile.insertMany([
    {
      userId: sitter1Id, serviceIds: [serviceId], species: ['DOG'], areaCodes: ['HN-CG'],
      maxWeightKg: 30, maxPets: 2, active: true, windows: [{ weekday: 1, startMinute: 480, endMinute: 1080 }]
    },
    {
      userId: sitter2Id, serviceIds: [serviceId], species: ['DOG'], areaCodes: ['HN-CG'],
      maxWeightKg: 30, maxPets: 2, active: true, windows: [{ weekday: 1, startMinute: 480, endMinute: 1080 }]
    }
  ]);

  const outcomes = [];
  // Sitter 1: 18 completed (3.0 rating avg), 2 onTime, 1 late -> higher fit, lower quality
  for (let i = 0; i < 18; i++) {
    outcomes.push({
      visitId: oid(), sitterId: sitter1Id, serviceId, petIds: [oid()], species: ['DOG'],
      occurredAt: new Date(BASE_NOW - (i + 1) * DAY_MS), resolution: 'COMPLETED',
      rating: 3, onTime: i < 12, verifiedBy: new mongoose.Types.ObjectId(actors.admin.userId),
      sourceRef: `seed-s1-${i}`, provenance: { trainingEligible: false }
    });
  }
  // Sitter 2: 4 completed (5.0 rating avg), all onTime, plus 1 EXCUSED
  for (let i = 0; i < 4; i++) {
    outcomes.push({
      visitId: oid(), sitterId: sitter2Id, serviceId, petIds: [oid()], species: ['DOG'],
      occurredAt: new Date(BASE_NOW - (i + 1) * DAY_MS), resolution: 'COMPLETED',
      rating: 5, onTime: true, verifiedBy: new mongoose.Types.ObjectId(actors.admin.userId),
      sourceRef: `seed-s2-${i}`, provenance: { trainingEligible: false }
    });
  }
  outcomes.push({
    visitId: oid(), sitterId: sitter2Id, serviceId, petIds: [oid()], species: ['DOG'],
    occurredAt: new Date(BASE_NOW - 2 * DAY_MS), resolution: 'EXCUSED',
    verifiedBy: new mongoose.Types.ObjectId(actors.admin.userId), sourceRef: 'seed-s2-excused'
  });
  await models.SitterVisitOutcome.insertMany(outcomes);
});

describe('Phase 3 Sitter Ranking Analytics, Simulation & Policy Lifecycle', () => {
  test('GET /ranking-analytics computes real KPIs, excludes EXCUSED from faults, and blocks non-Admin', async () => {
    const adminHeaders = await authHeadersFor('admin');
    const staffHeaders = await authHeadersFor('staff');

    await request(base).get('/api/v1/ai/admin/ranking-analytics').set(staffHeaders).expect(403);

    const res = await request(base).get('/api/v1/ai/admin/ranking-analytics?days=30').set(adminHeaders).expect(200);
    const data = res.body.data;
    expect(data.dataQuality).toMatchObject({
      totalOutcomes: 23,
      completed: 22,
      faults: 0,
      excused: 1,
      trainingEligibleFalseCount: 22
    });
    const completionKpi = data.kpis.find((k) => k.id === 'completionRate');
    expect(completionKpi).toMatchObject({ numerator: 22, denominator: 22, value: 100 });
    const onTimeKpi = data.kpis.find((k) => k.id === 'onTimeRate');
    expect(onTimeKpi).toMatchObject({ numerator: 16, denominator: 22 });
  });

  test('M2 cutover, read-only controls, rollback, retry and exact version validation', async () => {
    const admin = await authHeadersFor('admin');
    const clock = () => BASE_NOW;
    const repository = createAiRepository(connection, clock);
    const run = (action, expectedVersion = 1) => rolloutM2(connection, { action, expectedVersion, clock });
    expect(await run('check')).toMatchObject({ state: 'DRY_RUN', version: 2 });
    expect((await repository.ranking()).policy.version).toBe(1);
    await expect(run('activate', 3)).rejects.toThrow('POLICY_CHANGED');
    expect(await run('activate')).toMatchObject({ state: 'ACTIVATED', version: 2 });
    expect(await run('activate')).toMatchObject({ state: 'ACTIVE', version: 2 });
    expect((await repository.ranking()).policy.weights).toEqual(M2_WEIGHTS);
    const history = await request(base).get('/api/v1/ai/admin/ranking-policies').set(admin).expect(200);
    expect(history.body.data.items.every(item => !item.canRollback)).toBe(true);
    await request(base).post('/api/v1/ai/admin/ranking-policies/simulate').set(admin)
      .send({ weights: M2_WEIGHTS }).expect(409);
    expect(await run('retire')).toMatchObject({ state: 'RETIRED' });
    expect((await repository.ranking()).policy.version).toBe(1);
    expect(await run('activate', 2)).toMatchObject({ state: 'ACTIVATED', version: 3 });
    // A legacy approval racing the cutover cannot displace M2 or create a second active M2.
    const { weights } = await models.SitterRankingPolicy.findOne({ version: 1 }).lean();
    await models.SitterRankingPolicy.create({ version: 4, status: 'APPROVED', weights,
      approvedAt: new Date(clock()), effectiveAt: new Date(clock()), approvalSource: 'TEST', reason: 'Late legacy request' });
    expect((await repository.ranking()).policy.version).toBe(3);
    await expect(run('activate', 4)).rejects.toThrow('POLICY_CHANGED');
    await models.SitterRankingPolicy.updateOne({ version: 3 }, { $set: { 'weights.fit': 30 } });
    await expect(repository.ranking()).rejects.toThrow('Invalid fixed ranking policy');
  });

  test('POST /ranking-policies/simulate is strictly read-only and returns real rank deltas', async () => {
    const adminHeaders = await authHeadersFor('admin');
    const beforePolicies = await models.SitterRankingPolicy.countDocuments({});
    const beforeOutcomes = await models.SitterVisitOutcome.countDocuments({});

    const res = await request(base)
      .post('/api/v1/ai/admin/ranking-policies/simulate')
      .set(adminHeaders)
      .send({ weights: { fit: 5, travel: 5, quality: 70, reliability: 15, workload: 5 } })
      .expect(200);

    expect(res.body.data.readOnly).toBe(true);
    expect(res.body.data.baselinePolicy.version).toBe(1);
    expect(res.body.data.candidates).toHaveLength(2);
    expect(res.body.data.disclaimer).toMatch(/không thay đổi/i);

    // Rejects weights not summing to 100
    await request(base)
      .post('/api/v1/ai/admin/ranking-policies/simulate')
      .set(adminHeaders)
      .send({ weights: { fit: 50, travel: 20, quality: 20, reliability: 20, workload: 10 } })
      .expect(422);

    expect(await models.SitterRankingPolicy.countDocuments({})).toBe(beforePolicies);
    expect(await models.SitterVisitOutcome.countDocuments({})).toBe(beforeOutcomes);
  });

  test('Policy lifecycle: create DRAFT -> approve -> rollback creates new version while preserving history', async () => {
    const adminHeaders = await authHeadersFor('admin');

    await request(base)
      .post('/api/v1/ai/admin/ranking-policies')
      .set(adminHeaders)
      .send({
        version: 2,
        status: 'DRAFT',
        effectiveAt: new Date(BASE_NOW).toISOString(),
        reason: 'Ưu tiên chất lượng hơn',
        weights: { fit: 25, travel: 20, quality: 30, reliability: 15, workload: 10 }
      })
      .expect(201);

    // Active is still v1 until approved
    const list1 = await request(base).get('/api/v1/ai/admin/ranking-policies').set(adminHeaders).expect(200);
    expect(list1.body.data.activeVersion).toBe(1);
    expect(list1.body.data.items.map((i) => i.version)).toEqual([2, 1]);

    // Approve v2
    await request(base)
      .post('/api/v1/ai/admin/ranking-policies/2/approve')
      .set(adminHeaders)
      .send({})
      .expect(200);

    // Approving v2 again conflicts
    await request(base)
      .post('/api/v1/ai/admin/ranking-policies/2/approve')
      .set(adminHeaders)
      .send({})
      .expect(409);

    // Rollback to v1 creates v3 (immutable history preserved)
    await models.SitterRankingPolicy.create({
      version: 10, reason: 'fixture draft', status: 'DRAFT', effectiveAt: new Date(BASE_NOW),
      weights: { fit: 20, travel: 20, quality: 20, reliability: 20, workload: 20 }
    });
    await models.SitterRankingPolicy.create({
      version: 11, reason: 'fixture future approval', status: 'APPROVED', effectiveAt: new Date(BASE_NOW + 86400000),
      approvedAt: new Date(BASE_NOW),
      weights: { fit: 20, travel: 20, quality: 20, reliability: 20, workload: 20 }
    });
    await models.SitterRankingPolicy.create({
      version: 12, reason: 'fixture missing approval provenance', status: 'APPROVED',
      effectiveAt: new Date(BASE_NOW), approvedAt: new Date(BASE_NOW),
      weights: { fit: 20, travel: 20, quality: 20, reliability: 20, workload: 20 }
    });
    for (const version of [10, 11, 12]) {
      await request(base).post(`/api/v1/ai/admin/ranking-policies/${version}/rollback`)
        .set(adminHeaders).send({ reason: 'Invalid history source' }).expect(409);
    }
    await models.SitterRankingPolicy.deleteMany({ version: { $in: [10, 11, 12] } });
    const rollbackRes = await request(base)
      .post('/api/v1/ai/admin/ranking-policies/1/rollback')
      .set(adminHeaders)
      .send({ reason: 'Quay lại bộ mặc định v1' })
      .expect(201);
    expect(rollbackRes.body.data.version).toBe(3);

    const list2 = await request(base).get('/api/v1/ai/admin/ranking-policies').set(adminHeaders).expect(200);
    expect(list2.body.data.activeVersion).toBe(3);
    expect(list2.body.data.items).toHaveLength(3);
  });
});
