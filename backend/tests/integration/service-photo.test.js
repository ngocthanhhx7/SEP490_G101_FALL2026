import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import sharp from 'sharp';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/environment.js';
import { serviceCatalogModule } from '../../src/routes/service-catalog.routes.js';
import { servicePhotoModels } from '../../src/models/service-photo.model.js';
import { provisionServicePhotos } from '../../src/services/service-photo-provision.service.js';

let replica;
let connection;
let app;
let serviceId;
let serviceCode = 'ear-eye-cleaning';
let tempAssetDir;
const priceVersions = new Map();

const actors = {
  ADMIN: '507f1f77bcf86cd799439001',
  STAFF: '507f1f77bcf86cd799439002',
  CUSTOMER: '507f1f77bcf86cd799439003'
};

const headers = (role, extra = {}) => ({
  'x-test-role': role,
  Host: '127.0.0.1',
  Origin: 'http://127.0.0.1',
  'X-CSRF-Token': 'valid-csrf',
  ...extra
});

const makePng = (background, width = 120, height = 90) =>
  sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({
    binary: { version: '8.0.34' },
    replSet: { count: 1, storageEngine: 'wiredTiger' }
  });
  connection = await mongoose
    .createConnection(replica.getUri(), { dbName: 'pwc_service_photo_test' })
    .asPromise();
  const config = loadConfig({
    NODE_ENV: 'test',
    MONGO_URI: replica.getUri(),
    MONGO_DB: 'pwc_service_photo_test',
    AUTH_ENABLED: 'true',
    OTP_HMAC_SECRET: 'service-photo-otp-secret-more-than-32-bytes',
    SESSION_TOKEN_SECRET: 'service-photo-token-secret-more-than-32-bytes',
    SESSION_CSRF_SECRET: 'service-photo-csrf-secret-more-than-32-bytes',
    CONTACT_LOOKUP_SECRET: 'service-photo-lookup-secret-more-than-32-bytes',
    CONTACT_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef'
  });
  const sessionService = {
    authenticate: async (req) => {
      const role = req.get('x-test-role');
      if (!actors[role]) return null;
      return {
        userId: actors[role],
        roles: [role],
        state: 'ACTIVE',
        expiresAt: Date.now() + 60_000
      };
    },
    verifyCsrf: async (_auth, token) => token === 'valid-csrf'
  };
  const priceProvider = {
    getActivePrice: async (id) => priceVersions.get(id) ?? null
  };
  const module = serviceCatalogModule({
    config,
    connection,
    sessionService,
    priceProvider,
    catalogSettings: { isEnabledAt: async () => true }
  });
  app = createApp({
    config,
    connection,
    lifecycle: { draining: false },
    moduleFactories: [() => module]
  });
  await Promise.all([
    connection.model('Service').init(),
    connection.model('ServiceVersion').init(),
    connection.model('ServicePolicyVersion').init(),
    connection.model('ServicePhoto').init()
  ]);

  const created = await request(app)
    .post('/api/v1/services/admin')
    .set(headers('ADMIN'))
    .send({
      code: serviceCode,
      name: 'Vệ sinh tai/mắt',
      description: 'Làm sạch dịu nhẹ.',
      scope: 'Lau tai và vùng mắt ngoài.',
      species: ['DOG', 'CAT'],
      locations: ['FACILITY'],
      state: 'INACTIVE',
      effectiveAt: '2026-10-01T00:00:00Z',
      reason: 'Khởi tạo kiểm thử ảnh'
    })
    .expect(201);
  serviceId = created.body.data.serviceId;

  await request(app)
    .post(`/api/v1/services/admin/${serviceId}/policies`)
    .set(headers('ADMIN'))
    .send({
      expectedVersion: 0,
      state: 'PUBLISHED',
      title: 'Chính sách vệ sinh',
      body: 'Áp dụng tại cửa hàng.',
      effectiveAt: '2026-10-01T00:00:00Z',
      reason: 'Xuất bản chính sách kiểm thử'
    })
    .expect(201);

  priceVersions.set(serviceId, {
    amountVnd: 50000,
    currency: 'VND',
    unitLabel: 'lần',
    version: 1,
    effectiveAt: '2026-10-01T00:00:00Z'
  });

  tempAssetDir = mkdtempSync(join(tmpdir(), 'pwc-service-photos-'));
}, 600000);

afterAll(async () => {
  if (tempAssetDir) rmSync(tempAssetDir, { recursive: true, force: true });
  await connection?.close();
  await replica?.stop();
}, 30000);

describe('service photos DB storage and API', () => {
  test('Admin uploads, replaces, reads and deletes service photos with CAS & ACTIVE/PUBLISHED guard', async () => {
    const heroPng = await makePng('#35104f');
    const galleryPng = await makePng('#ffd23f');
    const stepPng = await makePng('#72c99f');

    // Non-admin rejected
    await request(app)
      .post(`/api/v1/services/admin/${serviceId}/photos`)
      .set(headers('STAFF', { 'Content-Type': 'image/png', 'X-Service-Photos-Version': '0' }))
      .send(heroPng)
      .expect(403);

    // Upload HERO on INACTIVE service
    const up1 = await request(app)
      .post(`/api/v1/services/admin/${serviceId}/photos`)
      .set(headers('ADMIN', {
        'Content-Type': 'image/png',
        'X-Service-Photos-Version': '0',
        'X-Service-Photo-Role': 'HERO',
        'X-Service-Photo-Alt': encodeURIComponent('Nhân viên PawWorldCare vệ sinh tai'),
        'X-Service-Photo-Position': '50% 30%'
      }))
      .send(heroPng)
      .expect(200);

    expect(up1.body.data.photosVersion).toBe(1);
    expect(up1.body.data.photos).toHaveLength(1);
    expect(up1.body.data.photos[0]).toMatchObject({
      role: 'HERO',
      alt: 'Nhân viên PawWorldCare vệ sinh tai',
      position: '50% 30%'
    });
    const url1 = up1.body.data.photos[0].url;

    // Public read returns 404 while service is INACTIVE, Staff admin read returns 200
    await request(app).get(url1).expect(404);
    const adminUrl1 = url1.replace(`/services/${serviceId}/photos/`, `/services/admin/${serviceId}/photos/`);
    await request(app)
      .get(adminUrl1)
      .set(headers('STAFF'))
      .expect(200)
      .expect('Content-Type', /image\/webp/)
      .expect('Cache-Control', 'private, no-store');

    // Stale CAS rejected with 409
    await request(app)
      .post(`/api/v1/services/admin/${serviceId}/photos`)
      .set(headers('ADMIN', { 'Content-Type': 'image/png', 'X-Service-Photos-Version': '0' }))
      .send(galleryPng)
      .expect(409);

    // Activate service
    await request(app)
      .put(`/api/v1/services/admin/${serviceId}`)
      .set(headers('ADMIN'))
      .send({
        expectedVersion: 1,
        name: 'Vệ sinh tai/mắt',
        description: 'Làm sạch dịu nhẹ.',
        scope: 'Lau tai và vùng mắt ngoài.',
        species: ['DOG', 'CAT'],
        locations: ['FACILITY'],
        state: 'ACTIVE',
        effectiveAt: '2026-10-01T01:00:00Z',
        reason: 'Kích hoạt dịch vụ kiểm thử'
      })
      .expect(200);

    // Now public read returns WebP with nosniff
    await request(app)
      .get(url1)
      .expect(200)
      .expect('Content-Type', /image\/webp/)
      .expect('X-Content-Type-Options', 'nosniff');

    // Public catalog includes details.photos alongside default array fields even without presentation
    const pub = await request(app).get('/api/v1/services').expect(200);
    expect(pub.body.data.services[0].details).toMatchObject({
      preparation: [],
      exclusions: [],
      faq: [],
      photos: [
        {
          url: url1,
          alt: 'Nhân viên PawWorldCare vệ sinh tai',
          role: 'HERO',
          position: '50% 30%'
        }
      ]
    });

    // Upload second HERO demotes first HERO to GALLERY
    const up2 = await request(app)
      .post(`/api/v1/services/admin/${serviceId}/photos`)
      .set(headers('ADMIN', {
        'Content-Type': 'image/png',
        'X-Service-Photos-Version': '1',
        'X-Service-Photo-Role': 'HERO',
        'X-Service-Photo-Alt': encodeURIComponent('Ảnh chính mới')
      }))
      .send(galleryPng)
      .expect(200);
    expect(up2.body.data.photos.map((p) => p.role)).toEqual(['GALLERY', 'HERO']);

    // Replace index 0 with stepPng; old digest should be orphaned & deleted
    const up3 = await request(app)
      .put(`/api/v1/services/admin/${serviceId}/photos/0`)
      .set(headers('ADMIN', {
        'Content-Type': 'image/png',
        'X-Service-Photos-Version': '2',
        'X-Service-Photo-Role': 'STEP_CHECK_IN'
      }))
      .send(stepPng)
      .expect(200);
    expect(up3.body.data.photos[0].role).toBe('STEP_CHECK_IN');
    await request(app).get(url1).expect(404);
    const { ServicePhoto } = servicePhotoModels(connection);
    expect(await ServicePhoto.countDocuments({ serviceId })).toBe(2);

    // Delete index 1 and verify orphan blob cleanup
    const del = await request(app)
      .delete(`/api/v1/services/admin/${serviceId}/photos/1`)
      .set(headers('ADMIN', { 'X-Service-Photos-Version': '3' }))
      .expect(200);
    expect(del.body.data.photos).toHaveLength(1);
    expect(await ServicePhoto.countDocuments({ serviceId })).toBe(1);
  });

  test('enforces max 6 photos limit and rejects spoofed image payload', async () => {
    const svc = await connection.model('Service').findById(serviceId).lean();
    let version = svc.photosVersion ?? 0;

    await request(app)
      .post(`/api/v1/services/admin/${serviceId}/photos`)
      .set(headers('ADMIN', {
        'Content-Type': 'image/png',
        'X-Service-Photos-Version': String(version)
      }))
      .send(Buffer.from('<svg></svg>'))
      .expect(422);

    for (let idx = svc.photos.length; idx < 6; idx += 1) {
      const png = await makePng({ r: 20 + idx * 30, g: 80, b: 140 });
      const res = await request(app)
        .post(`/api/v1/services/admin/${serviceId}/photos`)
        .set(headers('ADMIN', {
          'Content-Type': 'image/png',
          'X-Service-Photos-Version': String(version),
          'X-Service-Photo-Role': 'GALLERY'
        }))
        .send(png)
        .expect(200);
      version = res.body.data.photosVersion;
    }

    const extraPng = await makePng('#112233');
    await request(app)
      .post(`/api/v1/services/admin/${serviceId}/photos`)
      .set(headers('ADMIN', {
        'Content-Type': 'image/png',
        'X-Service-Photos-Version': String(version),
        'X-Service-Photo-Role': 'GALLERY'
      }))
      .send(extraPng)
      .expect(422);
  });

  test('provisionServicePhotos is idempotent across repeated runs', async () => {
    const f1 = await makePng('#35104f', 160, 120);
    const f2 = await makePng('#ff9600', 160, 120);
    writeFileSync(join(tempAssetDir, 'hero.png'), f1);
    writeFileSync(join(tempAssetDir, 'step1.png'), f2);
    const manifest = {
      services: {
        [serviceCode]: [
          { file: 'hero.png', role: 'HERO', alt: 'Ảnh chính dịch vụ', position: '50% 35%' },
          { file: 'step1.png', role: 'STEP_CHECK_IN', alt: 'Tiếp nhận thú cưng' }
        ]
      }
    };

    const run1 = await provisionServicePhotos({ connection, assetDir: tempAssetDir, manifest });
    expect(run1).toMatchObject({
      state: 'PROVISIONED',
      matchedServices: 1,
      updatedServices: 1,
      totalPhotoBlobs: 2
    });

    const run2 = await provisionServicePhotos({ connection, assetDir: tempAssetDir, manifest });
    expect(run2).toMatchObject({
      state: 'PROVISIONED',
      matchedServices: 1,
      updatedServices: 0,
      unchangedServices: 1,
      totalPhotoBlobs: 2
    });
  });
});
