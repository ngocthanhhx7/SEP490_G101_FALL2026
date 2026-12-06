import { afterAll, beforeAll, expect, test } from '@jest/globals';
import express from 'express';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import request from 'supertest';
import { errorHandler, requestId } from '../../src/middlewares/http.js';
import { publicPolicyVersionModel } from '../../src/models/public-policy-version.model.js';
import { publicPolicyModule } from '../../src/routes/public-policy.routes.js';
import { createPublicPolicyCatalog } from '../../src/services/public-policy-catalog.service.js';
import { createRegistrationPolicyService } from '../../src/services/registration-policy.service.js';
import { systemSettingVersionModel } from '../../src/models/system-setting-version.model.js';
import { createSystemSettingsService } from '../../src/services/system-settings.service.js';

let replica, connection, Policy;
const now = Date.parse('2026-10-29T00:00:00Z');
beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({
    binary: { version: '8.0.34' },
    replSet: { count: 1 }
  });
  connection = await mongoose
    .createConnection(replica.getUri(), { dbName: 'policy_history_isolated' })
    .asPromise();
  Policy = publicPolicyVersionModel(connection);
  await Policy.createIndexes();
});
afterAll(async () => {
  await connection?.close();
  await replica?.stop();
});

const row = (slug, version, effectiveAt, extra = {}) => ({
  slug,
  versionId: 'v' + version,
  status: 'APPROVED',
  title: 'Synthetic policy',
  purpose: 'History regression fixture',
  effectiveAt: new Date(effectiveAt),
  approvedAt: new Date(now - 86400000),
  approvedBy: 'synthetic-reviewer',
  sourceRef: 'synthetic-only',
  contentHash: 'synthetic-hash-' + version,
  sections: [{ heading: 'Fixture', paragraphs: ['Synthetic text'] }],
  ...extra
});

test('bounds returned history without losing latest-time ambiguity and approval gates', async () => {
  await Policy.insertMany(
    Array.from({ length: 120 }, (_, index) =>
      row('terms', index + 1, now - (120 - index) * 1000)
    )
  );
  await Policy.create([
    row('privacy', 1, now - 3000),
    row('privacy', 2, now - 1000),
    row('privacy', 3, now - 1000),
    row('booking', 1, now - 5000),
    row('booking', 2, now - 1000, { status: 'DRAFT' }),
    row('payments', 1, now - 1000, { expiresAt: new Date(now - 1) }),
    row('pwa', 1, now - 1000, { approvedBy: null })
  ]);
  const result = await createPublicPolicyCatalog({
    PolicyVersion: Policy,
    clock: () => now
  }).list();
  expect(result.map((item) => [item.slug, item.versionId])).toEqual([
    ['booking', 'v1'],
    ['terms', 'v120']
  ]);
  // Equal newest effective times stay hidden instead of selecting one arbitrarily.
  expect(result.some((item) => item.slug === 'privacy')).toBe(false);
});

test('exact read exposes previously published content without admitting draft, future or unaudited records', async () => {
  await Policy.create(row('terms', 121, now - 150000, { status: 'RETIRED', title: 'Archived synthetic terms' }));
  await Policy.create(row('terms', 122, now + 1000));
  const catalog = createPublicPolicyCatalog({ PolicyVersion: Policy, clock: () => now });
  await expect(catalog.readVersion('terms', 'v121')).resolves.toMatchObject({ title: 'Archived synthetic terms',
    versionId: 'v121', archived: true, currentVersionId: 'v120' });
  await expect(catalog.readVersion('payments', 'v1')).resolves.toMatchObject({ archived: true, currentVersionId: null });
  await expect(catalog.readVersion('booking', 'v2')).rejects.toMatchObject({ status: 404 });
  await expect(catalog.readVersion('terms', 'v122')).rejects.toMatchObject({ status: 404 });
  await expect(catalog.readVersion('pwa', 'v1')).rejects.toMatchObject({ status: 404 });

  const app = express();
  const { mount, router } = publicPolicyModule({ connection, clock: () => now });
  app.use(requestId);
  app.use(mount, router);
  app.use(errorHandler(() => {}));
  const { body } = await request(app).get('/api/v1/public/public-policies/terms/v121').expect(200);
  expect(body).toMatchObject({ data: { archived: true, currentVersionId: 'v120' }, meta: { schemaVersion: 1 } });
  const draft = await request(app).get('/api/v1/public/public-policies/booking/v2').expect(404);
  expect(draft.body.error.code).toBe('POLICY_VERSION_NOT_FOUND');
});

test('registration consents must use the unambiguous current versions, not historic approved versions', async () => {
  const service = createRegistrationPolicyService({ connection, PolicyVersion: Policy, clock: () => now });
  const consent = (terms, privacy) => service.validateAndBuildReceipt({ policyVersions: { terms, privacy } });
  await expect(consent('v119', 'v2')).rejects.toMatchObject({ code: 'POLICY_NOT_AVAILABLE' });
  await expect(consent('v120', 'v2')).rejects.toMatchObject({ code: 'POLICY_NOT_AVAILABLE' });
  await Policy.updateOne({ slug: 'privacy', versionId: 'v3' }, { $set: { status: 'RETIRED' } });
  try {
    await expect(consent('v120', 'v2')).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({ slug: 'terms', versionId: 'v120' }),
      expect.objectContaining({ slug: 'privacy', versionId: 'v2' })
    ]));
    await expect(consent('v119', 'v2')).rejects.toMatchObject({ code: 'POLICY_NOT_AVAILABLE' });
  } finally {
    await Policy.updateOne({ slug: 'privacy', versionId: 'v3' }, { $set: { status: 'APPROVED' } });
  }
});

test('public legal HTML contains approved policy text without scripts and rejects unavailable policies', async () => {
  const app = express();
  const { mount, router } = publicPolicyModule({ connection, clock: () => now + 86400000 });
  app.use(requestId);
  app.use(mount, router);
  app.use(errorHandler(() => {}));

  const legalPath = '/api/v1/public/legal/';
  await request(app).get(legalPath + 'privacy').expect(404);
  await request(app).get(legalPath + 'booking').expect(404);

  const published = await Policy.create(row('privacy', 4, '2026-10-30T00:00:00+07:00', {
    title: 'Bảo mật & quyền riêng tư',
    sections: [{ heading: 'Dữ liệu', paragraphs: ['<script>alert(1)</script>'], items: ['Số điện thoại'] }]
  }));
  try {
    const privacy = await request(app).get(legalPath + 'privacy')
      .expect('Content-Type', /text\/html/).expect('Cache-Control', 'no-store').expect(200);
    expect(privacy.headers['content-security-policy']).toContain("default-src 'none'");
    expect(privacy.text).toContain('<h1>Bảo mật &amp; quyền riêng tư</h1>');
    expect(privacy.text).toContain('<time datetime="2026-10-29T17:00:00.000Z">30/10/2026</time>');
    expect(privacy.text).toContain('<li>Số điện thoại</li>');
    expect(privacy.text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(privacy.text).not.toContain('<script');

    const terms = await request(app).get(legalPath + 'terms').expect(200);
    expect(terms.text).toContain('<h1>Synthetic policy</h1>');
    expect(terms.text).not.toContain('Archived synthetic terms');
  } finally {
    await Policy.deleteOne({ _id: published._id });
  }
});

test('public purchase policy reads only current operational values without authentication or Admin metadata', async () => {
  const settings = systemSettingVersionModel(connection);
  const changedBy = new mongoose.Types.ObjectId();
  await settings.collection.insertMany([
    { key: 'FAULTY_PRODUCT_REPORT_DAYS', version: 1, valueDays: 9, effectiveAt: new Date(now - 1000), changedBy, reason: 'Synthetic current policy', recordedAt: new Date(now - 1000) },
    { key: 'FAULTY_PRODUCT_REPORT_DAYS', version: 2, valueDays: 12, effectiveAt: new Date(now + 1000), changedBy, reason: 'Synthetic future policy', recordedAt: new Date(now - 1000) }
  ]);
  try {
    const app = express();
    const { mount, router } = publicPolicyModule({ connection, clock: () => now,
      config: { paymentDeadlineHours: 2, pickupDeadlineHours: 48 }, env: { PRODUCT_REFUSAL_LIMIT: '3' } });
    app.use(requestId);
    app.use(mount, router);
    app.use(errorHandler(() => {}));
    const result = await request(app).get('/api/v1/public/purchase-policy').expect(200);
    expect(result.headers['cache-control']).toBe('no-store');
    expect(result.body.data).toEqual({
      deliveryFeeVnd: 25000, paymentDeadlineHours: 2, pickupDeadlineHours: 48,
      refusalLimit: 3, faultyProductReportDays: 9, ratingWindowDays: 30
    });
  } finally {
    await settings.collection.deleteMany({ key: 'FAULTY_PRODUCT_REPORT_DAYS' });
  }
});

test('public purchase policy follows an Admin report-window update on the next request', async () => {
  const SettingVersion = systemSettingVersionModel(connection);
  await SettingVersion.init();
  const settings = createSystemSettingsService({ connection, SettingVersion });
  const actor = { userId: String(new mongoose.Types.ObjectId()) };
  const app = express();
  const { mount, router } = publicPolicyModule({ connection, config: {} });
  app.use(requestId);
  app.use(mount, router);
  app.use(errorHandler(() => {}));
  const read = () => request(app).get('/api/v1/public/purchase-policy').expect(200);
  try {
    expect((await read()).body.data.faultyProductReportDays).toBe(7);
    await settings.updateFaultyProductReportDays({ actor, body: { expectedVersion: 0, days: 10, reason: 'Synthetic window update' } });
    const updated = await read();
    expect(updated.headers['cache-control']).toBe('no-store');
    expect(updated.body.data.faultyProductReportDays).toBe(10);
    await settings.updateFaultyProductReportDays({ actor, body: { expectedVersion: 1, days: 7, reason: 'Restore synthetic window' } });
    expect((await read()).body.data.faultyProductReportDays).toBe(7);
  } finally {
    await SettingVersion.collection.deleteMany({ key: 'FAULTY_PRODUCT_REPORT_DAYS' });
  }
});
