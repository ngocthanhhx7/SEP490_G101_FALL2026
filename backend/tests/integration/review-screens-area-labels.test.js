import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import { userModel } from '../../src/models/user.model.js';
import { sitterApplicationModels } from '../../src/models/sitter-application.model.js';
import { sitterPublicProfileModels } from '../../src/models/sitter-public-profile.model.js';
import { createSitterPublicProfileService } from '../../src/services/sitter-public-profile.service.js';
import { createSitterApplicationService } from '../../src/services/sitter-application.service.js';
import { createContactCrypto } from '../../src/services/contact-crypto.service.js';

let replica;
let connection;
let User;
let SitterPublicProfile;
let SitterApplication;
let SitterApplicationAudit;
let SitterStatus;
let contactCrypto;

const NOW = new Date('2026-12-13T12:00:00.000Z');
const ADMIN_ID = '111111111111111111111111';
const STAFF_ID = '222222222222222222222222';
const SITTER_ID = '333333333333333333333333';

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({
    binary: { version: '8.0.34' },
    replSet: { count: 1, storageEngine: 'wiredTiger' }
  });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'pwc_review_area_labels_test' }).asPromise();
  User = userModel(connection);
  ({ SitterPublicProfile } = sitterPublicProfileModels(connection));
  ({ SitterApplication, SitterApplicationAudit, SitterStatus } = sitterApplicationModels(connection));
  contactCrypto = createContactCrypto({
    lookupSecret: 'area-labels-lookup-secret-more-than-32-bytes',
    encryptionKey: '0123456789abcdef0123456789abcdef'
  });
  await Promise.all([
    User.createCollection(),
    SitterPublicProfile.createCollection(),
    SitterApplication.createCollection(),
    SitterApplicationAudit.createCollection(),
    SitterStatus.createCollection(),
    connection.db.createCollection('serviceareas')
  ]);
  await connection.db.collection('serviceareas').insertMany([
    { _id: 'coverage-policy', level: 'POLICY', label: 'Coverage policy', enabled: true, guardVersion: 0 },
    { _id: 'COMMUNE_00256', label: 'Phường Hai Bà Trưng', level: 'COMMUNE', enabled: true }
  ]);
}, 120000);

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    SitterPublicProfile.deleteMany({}),
    SitterApplication.deleteMany({}),
    SitterApplicationAudit.deleteMany({}),
    SitterStatus.deleteMany({})
  ]);
});

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
}, 30000);

describe('Review screens area label resolution', () => {
  test('sitter public profile review queue resolves known area codes and keeps unknown codes as raw codes', async () => {
    await User.create({
      _id: new mongoose.Types.ObjectId(SITTER_ID),
      displayName: 'Nguyễn Minh An',
      roles: ['PET_SITTER'],
      state: 'ACTIVE'
    });
    await SitterPublicProfile.create({
      userId: new mongoose.Types.ObjectId(SITTER_ID),
      bio: 'Chăm sóc thú cưng tại nhà.',
      areas: ['COMMUNE_00256', 'COMMUNE_UNKNOWN_999'],
      state: 'SUBMITTED',
      version: 1,
      updatedAt: NOW
    });

    const service = createSitterPublicProfileService({
      connection,
      cursorSecret: 'public-profile-cursor-secret-more-than-32-bytes',
      clock: () => NOW.getTime()
    });
    const result = await service.listPending({
      actor: { userId: STAFF_ID, roles: ['STAFF'], state: 'ACTIVE', expiresAt: Date.now() + 60_000 },
      state: 'SUBMITTED'
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0].areas).toEqual(['COMMUNE_00256', 'COMMUNE_UNKNOWN_999']);
    expect(result.items[0].areaLabels).toEqual(['Phường Hai Bà Trưng', 'COMMUNE_UNKNOWN_999']);
  });

  test('sitter application list and detail resolve known area codes and preserve raw workAreas', async () => {
    const email = contactCrypto.lookup('EMAIL', 'applicant@example.test');
    const created = await SitterApplication.create({
      displayName: 'Lê Bảo Châu',
      contactChannel: 'EMAIL',
      contactLookupKey: email.lookupKey,
      contactCiphertext: contactCrypto.encrypt(email.canonicalValue),
      ageEligible: true,
      ageCheckedAt: NOW,
      experience: 'Có kinh nghiệm chăm sóc thú cưng tại nhà.',
      requestedServices: ['HOME_CARE'],
      workAreas: ['COMMUNE_00256', 'COMMUNE_UNKNOWN_999'],
      employmentType: 'FULL_TIME',
      identityLookupKey: 'a'.repeat(64),
      submissionKeyDigest: 'b'.repeat(64),
      submissionPayloadDigest: 'c'.repeat(64),
      privateDocuments: [{ documentId: 'doc-1', documentType: 'IDENTITY_FRONT', storageRef: 'ref-1' }],
      state: 'PENDING',
      version: 0
    });

    const service = createSitterApplicationService({
      connection,
      Applicant: SitterApplication,
      User,
      Audit: SitterApplicationAudit,
      SitterStatus,
      contactCrypto,
      lookupSecret: 'sitter-app-lookup-secret-more-than-32-bytes',
      cursorSecret: 'sitter-app-cursor-secret-more-than-32-bytes',
      privateMedia: { put: async () => {}, get: async () => null },
      employmentDocuments: { activate: async () => {} },
      clock: () => NOW.getTime()
    });
    const adminActor = { userId: ADMIN_ID, roles: ['ADMIN'], state: 'ACTIVE', expiresAt: Date.now() + 60_000 };

    const listed = await service.list({ query: { state: 'PENDING' }, actor: adminActor });
    expect(listed.applications).toHaveLength(1);
    expect(listed.applications[0].workAreas).toEqual(['COMMUNE_00256', 'COMMUNE_UNKNOWN_999']);
    expect(listed.applications[0].workAreaLabels).toEqual(['Phường Hai Bà Trưng', 'COMMUNE_UNKNOWN_999']);

    const detail = await service.get({ applicationId: String(created._id), actor: adminActor });
    expect(detail.workAreas).toEqual(['COMMUNE_00256', 'COMMUNE_UNKNOWN_999']);
    expect(detail.workAreaLabels).toEqual(['Phường Hai Bà Trưng', 'COMMUNE_UNKNOWN_999']);
  });
});
