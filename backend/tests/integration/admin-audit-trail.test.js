import { performance } from 'node:perf_hooks';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { adminAuditRuntimeModule } from '../../src/routes/admin-audit.routes.js';
import { createContactCrypto } from '../../src/services/contact-crypto.service.js';
import { createAdminAuditService } from '../../src/services/audit/admin-audit.service.js';
import { createSystemSettingsService } from '../../src/services/system-settings.service.js';
import { identityModels } from '../../src/models/identity.model.js';
import { systemSettingVersionModel } from '../../src/models/system-setting-version.model.js';
import { errorHandler, requestId } from '../../src/middlewares/http.js';

const oid = () => new mongoose.Types.ObjectId();

const TEST_CONFIG = {
  auth: {
    enabled: true,
    tokenSecret: 'test-session-token-secret-at-least-32-bytes',
    csrfSecret: 'test-session-csrf-secret-at-least-32-bytes',
    contactLookupSecret: 'test-contact-lookup-secret-32-bytes',
    contactEncryptionKey: '0123456789abcdef0123456789abcdef'
  }
};

describe('Centralized Admin Audit Trail Integration', () => {
  let replica;
  let connection;
  let app;
  let contactCrypto;
  let baseMs = Date.parse('2026-12-09T10:00:00.000Z');
  const clock = () => baseMs;

  let adminUser;
  let staffUser;
  let saleUser;
  let sitterUser;
  let customerUser;
  let syntheticAdmin;
  let lockedAdmin;

  async function createUserWithEmail({ displayName, role, state = 'ACTIVE', synthetic = false, email, emailState = 'VERIFIED' }) {
    const _id = oid();
    await connection.collection('users').insertOne({
      _id,
      displayName,
      roles: [role],
      state,
      synthetic,
      authEpoch: 0,
      version: 0,
      createdAt: new Date(baseMs),
      updatedAt: new Date(baseMs)
    });
    if (email) {
      const { canonicalValue, lookupKey } = contactCrypto.lookup('EMAIL', email);
      await connection.collection('contacts').insertOne({
        _id: oid(),
        userId: _id,
        channel: 'EMAIL',
        lookupKey,
        canonicalCiphertext: contactCrypto.encrypt(canonicalValue),
        state: emailState,
        ...(emailState === 'VERIFIED' ? { verifiedAt: new Date(baseMs) } : {}),
        createdAt: new Date(baseMs),
        updatedAt: new Date(baseMs)
      });
    }
    return { _id, userId: String(_id), displayName, email };
  }

  beforeAll(async () => {
    replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
    connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_admin_audit_trail' }).asPromise();
    identityModels(connection);
    systemSettingVersionModel(connection);
    for (const model of Object.values(connection.models)) {
      await model.createCollection();
      await model.createIndexes();
    }

    contactCrypto = createContactCrypto({
      lookupSecret: TEST_CONFIG.auth.contactLookupSecret,
      encryptionKey: TEST_CONFIG.auth.contactEncryptionKey
    });

    const sessionService = {
      authenticate: async req => {
        const userId = req.get('x-test-actor');
        if (!userId) return null;
        const user = await connection.collection('users').findOne({ _id: new mongoose.Types.ObjectId(userId) });
        if (!user) return null;
        return {
          userId: String(user._id),
          sessionId: 'test-session',
          state: user.state,
          synthetic: user.synthetic,
          roles: user.roles,
          expiresAt: clock() + 60000
        };
      }
    };

    const runtime = adminAuditRuntimeModule({
      config: TEST_CONFIG,
      connection,
      clock,
      sessionService
    });

    app = express();
    app.use(express.json(), requestId);
    app.use(runtime.mount, runtime.router);
    app.use(errorHandler(() => {}));

    adminUser = await createUserWithEmail({ displayName: 'Nguyễn Ngọc Thành', role: 'ADMIN', email: 'thanh.admin@example.com' });
    staffUser = await createUserWithEmail({ displayName: 'Nhân viên Điều phối', role: 'STAFF', email: 'staff@example.com' });
    saleUser = await createUserWithEmail({ displayName: 'Nhân viên Bán hàng', role: 'SALE_STAFF', email: 'sale@example.com' });
    sitterUser = await createUserWithEmail({ displayName: 'Người chăm sóc A', role: 'PET_SITTER', email: 'sitter@example.com' });
    customerUser = await createUserWithEmail({ displayName: 'Khách hàng B', role: 'CUSTOMER', email: 'customer@example.com' });
    syntheticAdmin = await createUserWithEmail({ displayName: 'Synthetic Admin', role: 'ADMIN', synthetic: true, email: 'syn@example.com' });
    lockedAdmin = await createUserWithEmail({ displayName: 'Locked Admin', role: 'ADMIN', state: 'LOCKED', email: 'locked.admin@example.com' });
  }, 600000);

  afterAll(async () => {
    await connection?.close();
    await replica?.stop();
  }, 30000);

  beforeEach(async () => {
    baseMs = Date.parse('2026-12-09T10:00:00.000Z');
    for (const colName of [
      'systemsettingversions',
      'useradminaudits',
      'account_contact_audit_events',
      'serviceversions',
      'servicepolicyversions',
      'servicepriceversions',
      'serviceworkflowversions',
      'services',
      'employeescheduleevents',
      'visits',
      'bookings',
      'stockadjustments',
      'goodsreceipts',
      'sitterapplicationaudits',
      'sitterapplications',
      'financesourceevents',
      'refunds',
      'payrollevents',
      'settlementevents'
    ]) {
      await connection.collection(colName).deleteMany({});
    }
  });

  test('enforces strict ADMIN RBAC on list, facets, detail and disallows edits/deletes', async () => {
    await request(app).get('/api/v1/admin/audit-events').expect(401);
    await request(app).get('/api/v1/admin/audit-events/facets').expect(401);
    await request(app).get('/api/v1/admin/audit-events/sys_setting:507f1f77bcf86cd799439011').expect(401);

    for (const denied of [staffUser, saleUser, sitterUser, customerUser, syntheticAdmin, lockedAdmin]) {
      const expectedStatus = denied === syntheticAdmin || denied === lockedAdmin ? 401 : 403;
      await request(app).get('/api/v1/admin/audit-events').set('x-test-actor', denied.userId).expect(expectedStatus);
      await request(app).get('/api/v1/admin/audit-events/facets').set('x-test-actor', denied.userId).expect(expectedStatus);
    }

    const facets = await request(app)
      .get('/api/v1/admin/audit-events/facets')
      .set('x-test-actor', adminUser.userId)
      .expect(200);
    expect(facets.body.data.modules.map(m => m.code)).toContain('SYSTEM');
    expect(facets.body.data.resources.map(r => r.code)).toContain('faulty-product-report-days');

    await request(app).put('/api/v1/admin/audit-events/sys_setting:507f1f77bcf86cd799439011').set('x-test-actor', adminUser.userId).expect(404);
    await request(app).patch('/api/v1/admin/audit-events/sys_setting:507f1f77bcf86cd799439011').set('x-test-actor', adminUser.userId).expect(404);
    await request(app).delete('/api/v1/admin/audit-events/sys_setting:507f1f77bcf86cd799439011').set('x-test-actor', adminUser.userId).expect(404);
  });

  test('resolves duplicate names via email, locked/unverified/changed/deleted users, system & migration actors, and never invents PET_SITTER role', async () => {
    const dupA = await createUserWithEmail({ displayName: 'Trần Minh Anh', role: 'STAFF', email: 'minhanh.one@example.com', emailState: 'VERIFIED' });
    const dupB = await createUserWithEmail({ displayName: 'Trần Minh Anh', role: 'ADMIN', state: 'LOCKED', email: 'minhanh.two@example.com', emailState: 'UNVERIFIED' });
    const deletedUserId = oid();
    const migrationActorId = oid();

    await connection.collection('account_contact_audit_events').insertOne({
      _id: 'contact-evt-1',
      type: 'CONTACT_REPLACED',
      aggregateId: oid(),
      actorRef: { userId: dupA._id },
      payload: { channel: 'EMAIL' },
      occurredAt: new Date('2026-12-09T09:30:00.000Z')
    });

    await connection.collection('employeescheduleevents').insertMany([
      {
        _id: oid(),
        type: 'VisitCancelled',
        actorId: dupA.userId,
        // Intentionally NO actorRole -> must stay null, never PET_SITTER!
        visitId: String(oid()),
        at: new Date('2026-12-09T09:00:00.000Z')
      },
      {
        _id: oid(),
        type: 'VisitWithdrawalRejected',
        actorId: 'SYSTEM',
        visitId: String(oid()),
        at: new Date('2026-12-09T09:10:00.000Z')
      },
      {
        _id: oid(),
        type: 'VisitStaffClosed',
        actorId: String(deletedUserId),
        actorRole: 'STAFF',
        visitId: String(oid()),
        at: new Date('2026-12-09T09:20:00.000Z')
      }
    ]);

    await connection.collection('useradminaudits').insertOne({
      _id: oid(),
      actorId: dupB._id,
      action: 'USER_UNLOCKED',
      resourceType: 'user',
      resourceId: dupA._id,
      reason: 'Mở khóa kiểm tra',
      occurredAt: new Date('2026-12-09T09:25:00.000Z')
    });

    await connection.collection('systemsettingversions').insertOne({
      _id: oid(),
      key: 'SERVICE_CATALOG_VISIBLE',
      version: 1,
      enabled: true,
      effectiveAt: new Date('2026-10-30T01:22:00.000Z'),
      recordedAt: new Date('2026-10-30T01:22:00.000Z'),
      changedBy: migrationActorId,
      reason: 'Owner-authorized initial catalog provisioning; actorId identifies the system migration run, not a user account'
    });

    await connection.collection('financesourceevents').insertOne({
      _id: 'pay-evt-1',
      type: 'PaymentVerified',
      bookingId: String(oid()),
      actorId: null,
      at: new Date('2026-12-09T09:40:00.000Z')
    });

    const allRes = await request(app)
      .get('/api/v1/admin/audit-events')
      .query({ from: '2026-10-01', to: '2026-12-10' })
      .set('x-test-actor', adminUser.userId)
      .expect(200);

    const byAction = new Map(allRes.body.data.items.map(i => [i.action, i]));

    // Duplicate name A: email changed after 09:00 event (at 09:30), roleAtEvent must remain null!
    const visitCancel = byAction.get('VisitCancelled');
    expect(visitCancel.actor.displayName).toBe('Trần Minh Anh');
    expect(visitCancel.actor.email).toBe('minhanh.one@example.com');
    expect(visitCancel.actor.emailChangedSinceEvent).toBe(true);
    expect(visitCancel.actor.roleAtEvent).toBeNull();

    // Duplicate name B: locked & unverified email
    const unlockEvt = byAction.get('USER_UNLOCKED');
    expect(unlockEvt.actor.displayName).toBe('Trần Minh Anh');
    expect(unlockEvt.actor.email).toBe('minhanh.two@example.com');
    expect(unlockEvt.actor.accountState).toBe('LOCKED');
    expect(unlockEvt.actor.emailVerified).toBe(false);

    // Deleted user
    const closedEvt = byAction.get('VisitStaffClosed');
    expect(closedEvt.actor.type).toBe('UNKNOWN');
    expect(closedEvt.actor.identitySource).toBe('UNRESOLVED');
    expect(closedEvt.actor.roleAtEvent).toBe('STAFF');

    // System actor
    const sysEvt = byAction.get('VisitWithdrawalRejected');
    expect(sysEvt.actor.type).toBe('SYSTEM');
    expect(sysEvt.actor.email).toBeNull();

    // Integration actor
    const payEvt = byAction.get('PaymentVerified');
    expect(payEvt.actor.type).toBe('INTEGRATION');

    // Migration actor
    const migEvt = byAction.get('SERVICE_CATALOG_VISIBILITY_CHANGED');
    expect(migEvt.actor.type).toBe('SYSTEM');
    expect(migEvt.actor.subtype).toBe('MIGRATION');
    expect(migEvt.actor.email).toBeNull();
  });

  test('searches exact email via lookupKey index (IXSCAN) without decrypting the contacts collection', async () => {
    const bulkUsers = [];
    for (let i = 0; i < 45; i += 1) {
      bulkUsers.push(createUserWithEmail({
        displayName: `Người dùng mẫu ${i}`,
        role: 'STAFF',
        email: `sample.user.${i}@example.com`
      }));
    }
    const created = await Promise.all(bulkUsers);
    const target = created[17];

    await connection.collection('useradminaudits').insertMany(
      created.map((u, idx) => ({
        _id: oid(),
        actorId: u._id,
        action: 'USER_LOCKED',
        resourceType: 'user',
        resourceId: adminUser._id,
        reason: `Khóa thử nghiệm ${idx}`,
        occurredAt: new Date(baseMs - idx * 1000)
      }))
    );

    let decryptCalls = 0;
    const spiedCrypto = {
      ...contactCrypto,
      decrypt(ciphertext) {
        decryptCalls += 1;
        return contactCrypto.decrypt(ciphertext);
      }
    };
    const service = createAdminAuditService({
      connection,
      contactCrypto: spiedCrypto,
      cursorSecret: TEST_CONFIG.auth.tokenSecret
    });

    const result = await service.list(
      { userId: adminUser.userId, state: 'ACTIVE', roles: ['ADMIN'], synthetic: false },
      { search: '  SAMPLE.USER.17@EXAMPLE.COM ' }
    );

    expect(result.items).toHaveLength(1);
    expect(result.items[0].actor.email).toBe('sample.user.17@example.com');
    // Only the matched page actor's contact was decrypted (1 call, NOT 50+!)
    expect(decryptCalls).toBe(1);

    const { lookupKey } = contactCrypto.lookup('EMAIL', target.email);
    const explain = await connection.collection('contacts')
      .find({ channel: 'EMAIL', lookupKey, state: { $in: ['VERIFIED', 'UNVERIFIED'] } })
      .explain('executionStats');
    const winningStage = JSON.stringify(explain.queryPlanner?.winningPlan ?? {});
    expect(winningStage).toContain('IXSCAN');
    expect(winningStage).not.toContain('COLLSCAN');
  });

  test('computes before/after diffs, preserves recordedAt vs effectiveAt, deduplicates catalog versions, and ignores rolled-back writes', async () => {
    const settingsService = createSystemSettingsService({
      connection,
      SettingVersion: connection.models.SystemSettingVersion,
      clock
    });

    await settingsService.updateFaultyProductReportDays({
      body: { expectedVersion: 0, days: 6, reason: 'Thiết lập ban đầu' },
      actor: adminUser
    });
    baseMs += 60000;
    await settingsService.updateFaultyProductReportDays({
      body: { expectedVersion: 1, days: 7, reason: 'Cập nhật thời hạn báo sản phẩm lỗi' },
      actor: adminUser
    });

    // Future-scheduled catalog toggle (effectiveAt > recordedAt)
    baseMs += 60000;
    await settingsService.updateCatalogVisibility({
      body: {
        expectedVersion: 0,
        enabled: true,
        effectiveAt: '2026-12-20T00:00:00.000Z',
        reason: 'Lên lịch mở danh mục'
      },
      actor: adminUser
    });

    // Rolled-back stale version conflict must NOT add an audit record
    await expect(settingsService.updateFaultyProductReportDays({
      body: { expectedVersion: 1, days: 99, reason: 'Ghi xung đột' },
      actor: adminUser
    })).rejects.toMatchObject({ status: 409 });

    // Booking policy + stock adjustment + goods receipt + service price
    const svcId = oid();
    await connection.collection('services').insertOne({ _id: svcId, code: 'home-care', name: 'Chăm sóc tại nhà' });
    await connection.collection('servicepriceversions').insertMany([
      { _id: oid(), serviceId: svcId, version: 1, amountVnd: 150000, currency: 'VND', unitLabel: 'buổi', effectiveAt: new Date(baseMs - 10000), recordedAt: new Date(baseMs - 10000), changedBy: adminUser._id, reason: 'Giá cũ' },
      { _id: oid(), serviceId: svcId, version: 2, amountVnd: 180000, currency: 'VND', unitLabel: 'buổi', effectiveAt: new Date(baseMs), recordedAt: new Date(baseMs), changedBy: adminUser._id, reason: 'Điều chỉnh giá' }
    ]);
    await connection.collection('stockadjustments').insertOne({
      _id: oid(),
      code: 'DC-0010',
      number: 10,
      productId: oid(),
      productCode: 'SP-0012',
      productName: 'Thức ăn hạt',
      type: 'DECREASE',
      quantity: 2,
      reason: 'DAMAGED',
      stockOnHandBefore: 20,
      stockOnHandAfter: 18,
      quantityHeldSnapshot: 1,
      note: 'Hỏng bao bì',
      recorderId: saleUser._id,
      recorderName: saleUser.displayName,
      idempotencyKey: 'k1',
      requestFingerprint: 'f1',
      createdAt: new Date(baseMs)
    });

    const filteredRes = await request(app)
      .get('/api/v1/admin/audit-events')
      .query({ module: 'SYSTEM', resource: 'faulty-product-report-days' })
      .set('x-test-actor', adminUser.userId)
      .expect(200);
    expect(filteredRes.body.data.items).toHaveLength(2);
    expect(filteredRes.body.data.items[0].changes).toEqual([
      { field: 'valueDays', before: 6, after: 7 }
    ]);
    expect(filteredRes.body.data.items[1].changes).toEqual([
      { field: 'valueDays', before: null, after: 6 }
    ]);

    const futureRes = await request(app)
      .get('/api/v1/admin/audit-events')
      .query({ module: 'SYSTEM', resource: 'service-catalog-visibility' })
      .set('x-test-actor', adminUser.userId)
      .expect(200);
    expect(futureRes.body.data.items[0].scheduledFuture).toBe(true);
    expect(futureRes.body.data.items[0].recordedAt).not.toBe(futureRes.body.data.items[0].effectiveAt);

    const priceRes = await request(app)
      .get('/api/v1/admin/audit-events')
      .query({ module: 'SERVICES' })
      .set('x-test-actor', adminUser.userId)
      .expect(200);
    expect(priceRes.body.data.items[0].changes).toEqual([
      { field: 'amountVnd', before: 150000, after: 180000 }
    ]);

    const invRes = await request(app)
      .get('/api/v1/admin/audit-events')
      .query({ module: 'INVENTORY' })
      .set('x-test-actor', adminUser.userId)
      .expect(200);
    expect(invRes.body.data.items[0].changes).toEqual([
      { field: 'stockOnHand', before: 20, after: 18 }
    ]);

    // Detail endpoint returns full DTO
    const detail = await request(app)
      .get(`/api/v1/admin/audit-events/${encodeURIComponent(filteredRes.body.data.items[0].eventId)}`)
      .set('x-test-actor', adminUser.userId)
      .expect(200);
    expect(detail.body.data.event.actor.email).toBe('thanh.admin@example.com');
  });

  test('paginates deterministically across 5 sources sharing identical timestamps without duplicates or gaps and isolates partial adapter failure', async () => {
    const sameAt = new Date('2026-12-09T08:00:00.000Z');
    const docsPerSource = 3;
    for (let i = 0; i < docsPerSource; i += 1) {
      await connection.collection('useradminaudits').insertOne({
        _id: oid(), actorId: adminUser._id, action: 'USER_LOCKED', resourceType: 'user',
        resourceId: customerUser._id, reason: `User tie ${i}`, occurredAt: sameAt
      });
      await connection.collection('employeescheduleevents').insertOne({
        _id: oid(), type: 'VisitAccessNotesViewed', actorId: sitterUser.userId,
        actorRole: 'PET_SITTER', visitId: String(oid()), at: sameAt
      });
      await connection.collection('stockadjustments').insertOne({
        _id: oid(), code: `DC-10${i}`, number: 100 + i, productId: oid(), productCode: 'SP-01',
        productName: 'P', type: 'DECREASE', quantity: 1, reason: 'LOST',
        recorderId: saleUser._id, recorderName: saleUser.displayName,
        idempotencyKey: `k-${i}`, requestFingerprint: `f-${i}`, createdAt: sameAt
      });
      await connection.collection('sitterapplicationaudits').insertOne({
        _id: oid(), actorId: adminUser._id, actorRoles: ['ADMIN'], action: 'APPLICATION_VIEWED',
        resourceId: oid(), occurredAt: sameAt
      });
      await connection.collection('payrollevents').insertOne({
        _id: oid(), actorId: adminUser._id, employeeId: sitterUser._id, resourceId: oid(),
        type: 'CONTRACT_READ', at: sameAt
      });
    }

    const collected = [];
    let cursor = '';
    for (let pageIdx = 0; pageIdx < 6; pageIdx += 1) {
      const res = await request(app)
        .get('/api/v1/admin/audit-events')
        .query({ limit: '4', ...(cursor ? { cursor } : {}) })
        .set('x-test-actor', adminUser.userId)
        .expect(200);
      collected.push(...res.body.data.items);
      cursor = res.body.data.nextCursor;
      if (!cursor) break;
    }

    expect(cursor).toBeNull();
    expect(collected).toHaveLength(15);
    expect(new Set(collected.map(e => e.eventId)).size).toBe(15);

    // Cursor bound to different filters must reject with 422
    const firstPage = await request(app)
      .get('/api/v1/admin/audit-events')
      .query({ limit: '4' })
      .set('x-test-actor', adminUser.userId)
      .expect(200);
    await request(app)
      .get('/api/v1/admin/audit-events')
      .query({ limit: '4', module: 'ACCOUNTS', cursor: firstPage.body.data.nextCursor })
      .set('x-test-actor', adminUser.userId)
      .expect(422);

    // Partial failure isolation
    const faultyService = createAdminAuditService({
      connection,
      contactCrypto,
      cursorSecret: TEST_CONFIG.auth.tokenSecret,
      adapters: [
        {
          key: 'broken_src',
          label: 'Nguồn giả lập lỗi',
          defaultModule: 'FINANCE',
          supports: () => true,
          fetchPage: async () => { throw new Error('Simulated source timeout'); },
          fetchById: async () => null
        },
        {
          key: 'user_audit',
          label: 'Nhật ký tài khoản',
          defaultModule: 'ACCOUNTS',
          supports: () => true,
          fetchPage: async () => [{
            eventId: 'user_audit:1',
            module: 'ACCOUNTS',
            action: 'USER_LOCKED',
            actionLabel: 'Khóa tài khoản',
            category: 'SECURITY',
            occurredAt: sameAt.toISOString(),
            actorRequest: { rawActorId: adminUser.userId },
            target: { type: 'USER', id: customerUser.userId, displayName: customerUser.displayName },
            changes: [],
            outcome: 'SUCCESS',
            source: { type: 'useradminaudits', sourceKey: 'user_audit', recordId: '1' }
          }],
          fetchById: async () => null
        }
      ]
    });
    const partialRes = await faultyService.list({ userId: adminUser.userId, state: 'ACTIVE', roles: ['ADMIN'], synthetic: false }, {});
    expect(partialRes.items).toHaveLength(1);
    expect(partialRes.partialFailures).toHaveLength(1);
    expect(partialRes.partialFailures[0].source).toBe('broken_src');
  });

  test('never exposes Home Access Notes, OTP, token, or ciphertext and performs within budget on 3,000+ events', async () => {
    const secretHomeNote = 'MAT-KHAU-NHA-RIENG-998877';
    const bookingId = oid();
    const visitId = oid();
    await connection.collection('bookings').insertOne({
      _id: bookingId, customerId: customerUser._id, bookingCode: 'PWC-SEC-99', state: 'ASSIGNED', createdAt: new Date(baseMs)
    });
    await connection.collection('visits').insertOne({
      _id: visitId,
      bookingId,
      sitterId: sitterUser._id,
      state: 'ASSIGNED',
      snapshots: {
        serviceName: 'Chăm sóc tại nhà',
        pets: [{ name: 'Milo' }],
        care: { privateAccessNotes: secretHomeNote }
      }
    });

    // Seed 3,000+ synthetic events across collections
    const schedDocs = [];
    const userAuditDocs = [];
    for (let i = 0; i < 2000; i += 1) {
      schedDocs.push({
        _id: oid(),
        type: i % 5 === 0 ? 'VisitAccessNotesViewed' : 'VisitCancelled',
        actorId: i % 2 === 0 ? sitterUser.userId : staffUser.userId,
        actorRole: i % 2 === 0 ? 'PET_SITTER' : 'STAFF',
        visitId: String(visitId),
        at: new Date(baseMs - i * 1000)
      });
    }
    for (let i = 0; i < 1100; i += 1) {
      userAuditDocs.push({
        _id: oid(),
        actorId: adminUser._id,
        action: 'USER_LOCKED',
        resourceType: 'user',
        resourceId: customerUser._id,
        reason: `Benchmark audit ${i}`,
        occurredAt: new Date(baseMs - i * 1500)
      });
    }
    await connection.collection('employeescheduleevents').insertMany(schedDocs);
    await connection.collection('useradminaudits').insertMany(userAuditDocs);

    const t0 = performance.now();
    const listRes = await request(app)
      .get('/api/v1/admin/audit-events')
      .query({ limit: '25' })
      .set('x-test-actor', adminUser.userId)
      .expect(200);
    const listMs = Math.round(performance.now() - t0);

    const t1 = performance.now();
    const emailSearchRes = await request(app)
      .get('/api/v1/admin/audit-events')
      .query({ search: 'thanh.admin@example.com', limit: '25' })
      .set('x-test-actor', adminUser.userId)
      .expect(200);
    const emailSearchMs = Math.round(performance.now() - t1);

    console.info(`[AUDIT BENCHMARK 3100+ EVENTS] list=${listMs}ms emailSearch=${emailSearchMs}ms`);

    expect(listRes.body.data.items).toHaveLength(25);
    expect(emailSearchRes.body.data.items).toHaveLength(25);
    expect(listMs).toBeLessThan(2000);
    expect(emailSearchMs).toBeLessThan(2000);
    expect(JSON.stringify(listRes.body)).not.toContain(secretHomeNote);
    expect(JSON.stringify(listRes.body)).not.toContain('canonicalCiphertext');
  });

  test('pushes fin_evt type filter for outcome=FAILED and module=DISPATCH_CARE past 30+ newer BookingCreated rows and only decrypts paginated page actors', async () => {
    const actors = await Promise.all(
      Array.from({ length: 40 }, (_, idx) => createUserWithEmail({
        displayName: `Phân giải trang ${idx}`,
        role: idx % 2 === 0 ? 'STAFF' : 'ADMIN',
        email: `paged.actor.${idx}@example.com`
      }))
    );

    const finDocs = [];
    for (let i = 0; i < 35; i += 1) {
      finDocs.push({
        _id: `bk-create-${i}`,
        type: 'BookingCreated',
        bookingId: String(oid()),
        actorId: String(actors[i % 20]._id),
        at: new Date(baseMs - i * 1000)
      });
    }
    finDocs.push(
      {
        _id: 'pay-fail-old',
        type: 'PaymentAttemptFailed',
        bookingId: String(oid()),
        actorId: null,
        at: new Date(baseMs - 60_000)
      },
      {
        _id: 'care-plan-old',
        type: 'CarePlanFinalized',
        bookingId: String(oid()),
        actorId: String(actors[35]._id),
        at: new Date(baseMs - 90_000)
      }
    );
    await connection.collection('financesourceevents').insertMany(finDocs);

    await connection.collection('useradminaudits').insertMany(
      actors.map((u, idx) => ({
        _id: oid(),
        actorId: u._id,
        action: 'USER_LOCKED',
        resourceType: 'user',
        resourceId: customerUser._id,
        reason: `Giới hạn giải mã trang ${idx}`,
        occurredAt: new Date(baseMs - (idx + 1) * 2000)
      }))
    );

    const failedRes = await request(app)
      .get('/api/v1/admin/audit-events')
      .query({ outcome: 'FAILED', limit: '25' })
      .set('x-test-actor', adminUser.userId)
      .expect(200);
    expect(failedRes.body.data.items.map(i => i.action)).toEqual(['PaymentAttemptFailed']);

    const dispatchRes = await request(app)
      .get('/api/v1/admin/audit-events')
      .query({ module: 'DISPATCH_CARE', limit: '25' })
      .set('x-test-actor', adminUser.userId)
      .expect(200);
    expect(dispatchRes.body.data.items.map(i => i.action)).toEqual(['CarePlanFinalized']);

    let decryptCalls = 0;
    const spiedCrypto = {
      ...contactCrypto,
      decrypt(ciphertext) {
        decryptCalls += 1;
        return contactCrypto.decrypt(ciphertext);
      }
    };
    const pagedService = createAdminAuditService({
      connection,
      contactCrypto: spiedCrypto,
      cursorSecret: TEST_CONFIG.auth.tokenSecret
    });
    const paged = await pagedService.list(
      { userId: adminUser.userId, state: 'ACTIVE', roles: ['ADMIN'], synthetic: false },
      { limit: '5' }
    );
    expect(paged.items).toHaveLength(5);
    expect(decryptCalls).toBeLessThanOrEqual(5);
  });

  test('returns settlementevents when filtering module=FINANCE and outcome=SUCCESS under LEGACY_PARTNER', async () => {
    await connection.collection('settlementevents').insertOne({
      _id: oid(),
      type: 'SETTLEMENT_APPROVED',
      requestId: 'STL-LEGACY-01',
      amountVnd: 450000,
      fromBucket: 'PENDING',
      toBucket: 'AVAILABLE',
      actorId: String(adminUser._id),
      reason: 'Duyệt đối soát hợp tác cũ',
      occurredAt: new Date(baseMs)
    });

    const legacyService = createAdminAuditService({
      connection,
      contactCrypto,
      cursorSecret: TEST_CONFIG.auth.tokenSecret,
      compensationProfile: 'LEGACY_PARTNER'
    });

    const res = await legacyService.list(
      { userId: adminUser.userId, state: 'ACTIVE', roles: ['ADMIN'], synthetic: false },
      { module: 'FINANCE', outcome: 'SUCCESS' }
    );
    expect(res.items.map(i => i.action)).toContain('SETTLEMENT_APPROVED');

    const integrationOnly = await legacyService.list(
      { userId: adminUser.userId, state: 'ACTIVE', roles: ['ADMIN'], synthetic: false },
      { actorType: 'INTEGRATION' }
    );
    expect(integrationOnly.items).toHaveLength(0);
  });

  test('finds older SYSTEM event in sched_evt past 220 newer Admin events on the same day (PR #845 regression)', async () => {
    const adminDocs = Array.from({ length: 220 }, (_, idx) => ({
      _id: oid(),
      type: 'VisitCancelledByStaff',
      actorId: adminUser.userId,
      actorRole: 'ADMIN',
      visitId: String(oid()),
      at: new Date(baseMs - idx * 1000)
    }));
    const systemDoc = {
      _id: oid(),
      type: 'VisitWithdrawalRejected',
      actorId: 'SYSTEM',
      visitId: String(oid()),
      at: new Date(baseMs - 300_000)
    };
    await connection.collection('employeescheduleevents').insertMany([...adminDocs, systemDoc]);

    const res = await request(app)
      .get('/api/v1/admin/audit-events')
      .query({ actorType: 'SYSTEM', limit: '25' })
      .set('x-test-actor', adminUser.userId)
      .expect(200);

    expect(res.body.data.items.map(i => i.eventId)).toEqual([`sched_evt:${systemDoc._id}`]);
    const detail = await request(app)
      .get(`/api/v1/admin/audit-events/sched_evt:${systemDoc._id}`)
      .set('x-test-actor', adminUser.userId)
      .expect(200);
    expect(detail.body.data.event.actor.type).toBe('SYSTEM');
  });

  test('scans across multiple batches when earlier sys_setting Admin rows match migration hint regex', async () => {
    const adminSettingDocs = Array.from({ length: 220 }, (_, idx) => ({
      _id: oid(),
      key: 'FAULTY_PRODUCT_REPORT_DAYS',
      version: idx + 1,
      valueDays: 7,
      effectiveAt: new Date(baseMs - idx * 1000),
      recordedAt: new Date(baseMs - idx * 1000),
      changedBy: adminUser._id,
      reason: `Điều chỉnh sau đợt migration số ${idx}`
    }));
    const migrationActorId = oid();
    const realMigrationDoc = {
      _id: oid(),
      key: 'SERVICE_CATALOG_VISIBLE',
      version: 1,
      enabled: true,
      effectiveAt: new Date(baseMs - 300_000),
      recordedAt: new Date(baseMs - 300_000),
      changedBy: migrationActorId,
      reason: 'Owner-authorized initial catalog provisioning; actorId identifies the system migration run, not a user account'
    };
    await connection.collection('systemsettingversions').insertMany([...adminSettingDocs, realMigrationDoc]);

    const res = await request(app)
      .get('/api/v1/admin/audit-events')
      .query({ actorType: 'SYSTEM', module: 'SYSTEM', limit: '25' })
      .set('x-test-actor', adminUser.userId)
      .expect(200);

    expect(res.body.data.items.map(i => i.eventId)).toEqual([`sys_setting:${realMigrationDoc._id}`]);
    expect(res.body.data.items[0].actor.subtype).toBe('MIGRATION');
  });

  test('finds older SYSTEM and INTEGRATION events in fin_evt past 220 newer USER BookingCreated rows', async () => {
    const userBookings = Array.from({ length: 220 }, (_, idx) => ({
      _id: `fin-user-${idx}`,
      type: 'BookingCreated',
      bookingId: String(oid()),
      actorId: customerUser.userId,
      at: new Date(baseMs - idx * 1000)
    }));
    await connection.collection('financesourceevents').insertMany([
      ...userBookings,
      {
        _id: 'fin-sys-expired',
        type: 'BookingPaymentExpired',
        bookingId: String(oid()),
        actorId: null,
        at: new Date(baseMs - 300_000)
      },
      {
        _id: 'fin-int-verified',
        type: 'PaymentVerified',
        bookingId: String(oid()),
        actorId: null,
        at: new Date(baseMs - 310_000)
      }
    ]);

    const sysRes = await request(app)
      .get('/api/v1/admin/audit-events')
      .query({ actorType: 'SYSTEM', module: 'FINANCE' })
      .set('x-test-actor', adminUser.userId)
      .expect(200);
    expect(sysRes.body.data.items.map(i => i.eventId)).toEqual(['fin_evt:fin-sys-expired']);

    const intRes = await request(app)
      .get('/api/v1/admin/audit-events')
      .query({ actorType: 'INTEGRATION' })
      .set('x-test-actor', adminUser.userId)
      .expect(200);
    expect(intRes.body.data.items.map(i => i.eventId)).toEqual(['fin_evt:fin-int-verified']);
  });

  test('paginates actorType=UNKNOWN past 220 newer active-user rows with zero decryptCalls and deterministic cursor', async () => {
    const deletedA = oid();
    const deletedB = oid();
    const activeRows = Array.from({ length: 220 }, (_, idx) => ({
      _id: oid(),
      actorId: adminUser._id,
      action: 'USER_LOCKED',
      resourceType: 'user',
      resourceId: customerUser._id,
      reason: `Active admin row ${idx}`,
      occurredAt: new Date(baseMs - idx * 1000)
    }));
    const unknownOlderRows = [
      {
        _id: oid(),
        actorId: deletedA,
        action: 'USER_UNLOCKED',
        resourceType: 'user',
        resourceId: customerUser._id,
        reason: 'Deleted actor 1',
        occurredAt: new Date(baseMs - 300_000)
      },
      {
        _id: oid(),
        actorId: deletedB,
        action: 'USER_LOCKED',
        resourceType: 'user',
        resourceId: customerUser._id,
        reason: 'Deleted actor 2',
        occurredAt: new Date(baseMs - 305_000)
      }
    ];
    await connection.collection('useradminaudits').insertMany([...activeRows, ...unknownOlderRows]);

    let decryptCalls = 0;
    const spiedCrypto = {
      ...contactCrypto,
      decrypt(ciphertext) {
        decryptCalls += 1;
        return contactCrypto.decrypt(ciphertext);
      }
    };
    const unknownService = createAdminAuditService({
      connection,
      contactCrypto: spiedCrypto,
      cursorSecret: TEST_CONFIG.auth.tokenSecret
    });

    const page1 = await unknownService.list(
      { userId: adminUser.userId, state: 'ACTIVE', roles: ['ADMIN'], synthetic: false },
      { actorType: 'UNKNOWN', limit: '1' }
    );
    expect(page1.items).toHaveLength(1);
    expect(page1.items[0].source.recordId).toBe(String(unknownOlderRows[0]._id));
    expect(page1.nextCursor).toBeTruthy();

    const page2 = await unknownService.list(
      { userId: adminUser.userId, state: 'ACTIVE', roles: ['ADMIN'], synthetic: false },
      { actorType: 'UNKNOWN', limit: '1', cursor: page1.nextCursor }
    );
    expect(page2.items).toHaveLength(1);
    expect(page2.items[0].source.recordId).toBe(String(unknownOlderRows[1]._id));
    expect(page2.nextCursor).toBeNull();
    expect(decryptCalls).toBe(0);
  });

  test('reports SOURCE_SCAN_LIMIT warning when scan ceiling is reached before exhaustion', async () => {
    const adminSettingDocs = Array.from({ length: 120 }, (_, idx) => ({
      _id: oid(),
      key: 'FAULTY_PRODUCT_REPORT_DAYS',
      version: idx + 1,
      valueDays: 7,
      effectiveAt: new Date(baseMs - idx * 1000),
      recordedAt: new Date(baseMs - idx * 1000),
      changedBy: adminUser._id,
      reason: `Batch limit migration hint ${idx}`
    }));
    await connection.collection('systemsettingversions').insertMany(adminSettingDocs);

    const boundedService = createAdminAuditService({
      connection,
      contactCrypto,
      cursorSecret: TEST_CONFIG.auth.tokenSecret,
      scanOptions: { maxScanBatches: 1 }
    });
    const res = await boundedService.list(
      { userId: adminUser.userId, state: 'ACTIVE', roles: ['ADMIN'], synthetic: false },
      { actorType: 'SYSTEM', module: 'SYSTEM', limit: '25' }
    );
    expect(res.items).toHaveLength(0);
    expect(res.partialFailures.some(f => f.source === 'sys_setting' && f.code === 'SOURCE_SCAN_LIMIT')).toBe(true);
  });
});
