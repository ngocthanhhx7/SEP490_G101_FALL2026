import { employmentTerms } from '../fixtures/employment-terms.js';
import { assessmentInput, completeChecklist } from '../fixtures/application-assessment.js';
import { afterAll, beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/environment.js';
import { connectDatabase } from '../../src/config/database.js';
import { identityModels } from '../../src/models/identity.model.js';
import { userModel } from '../../src/models/user.model.js';
import { sitterApplicationModels } from '../../src/models/sitter-application.model.js';
import { createContactCrypto } from '../../src/services/contact-crypto.service.js';
import { createSessionService } from '../../src/services/session.service.js';
import { createSitterApplicationService } from '../../src/services/sitter-application.service.js';
import { sitterApplicationModule } from '../../src/routes/sitter-application.routes.js';

const SECRETS = {
  OTP_HMAC_SECRET: 'synthetic-otp-hmac-secret-for-sitter-app-tests',
  SESSION_TOKEN_SECRET: 'synthetic-session-token-secret-for-sitter-tests',
  SESSION_CSRF_SECRET: 'synthetic-session-csrf-secret-for-sitter-tests',
  CONTACT_LOOKUP_SECRET: 'synthetic-contact-lookup-secret-for-sitter-tests',
  CONTACT_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef'
};
const ADMIN_ID = '111111111111111111111111';
const CUSTOMER_ID = '222222222222222222222222';
const IDENTITY_REF = 'document-ref-identity-001';
let replica;
let connection;
let User;
let Contact;
let models;
let contactCrypto;
let clockNow;
let mediaPort;
let config;

function applicationBody(overrides = {}) {
  return {
    displayName: 'Nguyễn Văn A', contactChannel: 'EMAIL', contactValue: 'sitter@example.test',
    dateOfBirth: '1990-04-12', gender: 'Nam', residence: 'Cầu Giấy, Hà Nội', identityNumber: '012345678901',
    identityIssuedOn: '2020-04-12', identityIssuedBy: 'Cơ quan kiểm thử',
    experience: 'Có ba năm chăm sóc chó mèo tại nhà.',
    requestedServices: ['Cho mèo ăn', 'Dắt chó đi dạo'], workAreas: ['Quận 1', 'Quận 3'],
    documents: [{ documentId: 'identity-document', documentType: 'IDENTITY_FRONT', storageRef: IDENTITY_REF },
      {documentId:'back-document', documentType:'IDENTITY_BACK', storageRef:'document-ref-back-0001'},
      {documentId:'portrait-document', documentType:'PORTRAIT', storageRef:'document-ref-portrait-0001'}],
    ...overrides
  };
}

function app({ privateMedia = mediaPort, clock = () => clockNow, contactDelivery } = {}) {
  return createApp({ config, connection, lifecycle: { draining: false }, portOverrides: { privateMedia, ...(contactDelivery ? { contactDelivery } : {}) }, clock,
    moduleFactories: [context => sitterApplicationModule({ ...context, clock })] });
}

async function login(role = 'ADMIN') {
  const user = await User.create({ _id: role === 'ADMIN' ? ADMIN_ID : CUSTOMER_ID,
    displayName: `${role} Test`, roles: [role], state: 'ACTIVE', authEpoch: 0, version: 0, synthetic: false });
  const sessionService = createSessionService({ connection, User, models,
    tokenSecret: SECRETS.SESSION_TOKEN_SECRET, csrfSecret: SECRETS.SESSION_CSRF_SECRET, clock: () => clockNow });
  let issued;
  await connection.transaction(async session => { issued = await sessionService.issueInTransaction(user, session); });
  return { cookie: `pwc_session=${issued.token}`, csrf: issued.csrfToken };
}

function submit(appInstance, body, key = 'submit-key-0001') {
  return request(appInstance).post('/api/v1/applications').set('Origin', 'http://127.0.0.1')
    .set('Host', '127.0.0.1')
    .set('Idempotency-Key', key).send(body);
}

async function advanceToInterview(instance, admin, applicationId) {
  for (const [path, expectedVersion] of [['review', 0], ['interview', 1]]) {
    if (path === 'interview') await saveAssessment(instance, admin, applicationId, assessmentInput(1, 0));
    await request(instance).post(`/api/v1/applications/${applicationId}/${path}`)
      .set('Cookie', admin.cookie).set('X-CSRF-Token', admin.csrf).set('Origin', 'http://127.0.0.1').set('Host', '127.0.0.1')
      .set('Idempotency-Key', `stage-${path}-${applicationId}`).send({ expectedVersion }).expect(200);
  }
  await saveAssessment(instance, admin, applicationId, assessmentInput(2, 1, {
    callAt: new Date(clockNow).toISOString(), outcome: 'PASSED'
  }));
}

function saveAssessment(instance, admin, applicationId, input) {
  return request(instance).patch(`/api/v1/applications/${applicationId}/assessment`)
    .set('Cookie', admin.cookie).set('X-CSRF-Token', admin.csrf).set('Origin', 'http://127.0.0.1').set('Host', '127.0.0.1')
    .set('Idempotency-Key', `assessment-${applicationId}-${input.expectedAssessmentVersion}`).send(input).expect(200);
}

async function signedContract(instance, admin, applicationId) {
  const root = `/api/v1/applications/${applicationId}/employment-contract`;
  const post = path => request(instance).post(path).set('Cookie',admin.cookie).set('X-CSRF-Token',admin.csrf).set('Origin','http://127.0.0.1').set('Host','127.0.0.1');
  const draft=(await post(root).set('Idempotency-Key','synthetic-contract-save').send({applicationVersion:2,expectedRevision:0,terms:employmentTerms()}).expect(201)).body.data;
  await post(`${root}/${draft.id}/decisions`).set('Idempotency-Key','synthetic-contract-issue').send({action:'ISSUE',termsHash:draft.termsHash}).expect(200);
  await post(`${root}/${draft.id}/decisions`).set('Idempotency-Key','synthetic-contract-sign').send({action:'SIGN',termsHash:draft.termsHash,signedOn:'2026-10-14',archiveReference:'Synthetic signed physical archive',bothPartiesSigned:true}).expect(200);
}

test('UC-18: saved checks and a passed interview gate approval without invalidating a signed contract', async () => {
  const instance = app();
  const { id } = (await submit(instance, applicationBody()).expect(201)).body.data;
  const admin = await login('ADMIN'), customer = await login('CUSTOMER');
  const root = `/api/v1/applications/${id}`;
  const command = (method, path, key, session = admin) => request(instance)[method](root + path)
    .set('Cookie', session.cookie).set('X-CSRF-Token', session.csrf).set('Origin', 'http://127.0.0.1').set('Host', '127.0.0.1')
    .set('Idempotency-Key', key);
  const save = (key, payload) => command('patch', '/assessment', key).send(payload);
  const interview = () => command('post', '/interview', 'assessment-start-interview').send({ expectedVersion: 1 });
  const approve = () => command('post', '/decisions', 'assessment-approve')
    .send({ expectedVersion: 2, action: 'APPROVE', reason: 'Synthetic assessment passed' });

  await command('post', '/review', 'assessment-start-review').send({ expectedVersion: 0 }).expect(200);
  await interview().expect(409).expect(res => expect(res.body.error.code).toBe('APPLICATION_CHECKLIST_REQUIRED'));
  await command('patch', '/assessment', 'assessment-forbidden', customer).send(assessmentInput(1, 0)).expect(403);
  await save('assessment-malformed', assessmentInput(1, 0, { checklist: { ...completeChecklist, adult: 'true' } })).expect(422);
  await save('assessment-invalid-stage', assessmentInput(1, 0, { outcome: 'PASSED' })).expect(409);
  const partial = assessmentInput(1, 0, { checklist: { ...completeChecklist, portrait: false } });
  await save('assessment-partial', partial).expect(200);
  await save('assessment-partial', partial).expect(200).expect(res => expect(res.body.data.replayed).toBe(true));
  await save('assessment-stale', assessmentInput(1, 0)).expect(409);
  await interview().expect(409);
  await save('assessment-checks', assessmentInput(1, 1)).expect(200);
  await interview().expect(200);

  await signedContract(instance, admin, id);
  await approve().expect(409).expect(res => expect(res.body.error.code).toBe('APPLICATION_INTERVIEW_REQUIRED'));
  const callAt = new Date(clockNow).toISOString();
  await save('assessment-missing-call', assessmentInput(2, 2, { callAt: null, outcome: 'PASSED' })).expect(422);
  await save('assessment-future-call', assessmentInput(2, 2, { callAt: new Date(clockNow + 1).toISOString(), outcome: 'PASSED' })).expect(422);
  await save('assessment-invalid-time', assessmentInput(2, 2, { callAt: '2026-02-30T09:00:00+07:00', outcome: 'PASSED' })).expect(422);
  await save('assessment-not-passed', assessmentInput(2, 2, { callAt, outcome: 'NOT_PASSED' })).expect(200);
  await approve().expect(409).expect(res => expect(res.body.error.code).toBe('APPLICATION_INTERVIEW_REQUIRED'));
  await save('assessment-passed', assessmentInput(2, 3, { callAt, outcome: 'PASSED' })).expect(200);
  await request(instance).get(root).set('Cookie', admin.cookie).expect(200).expect(res => {
    expect(res.body.data.version).toBe(2);
    expect(res.body.data.assessment).toEqual({ checklist: completeChecklist, callAt, outcome: 'PASSED', version: 4 });
  });
  await request(instance).get(root).set('Cookie', customer.cookie).expect(403);
  // Older assessments could contain a result for a call that has not happened yet.
  const { SitterApplication } = sitterApplicationModels(connection);
  await SitterApplication.updateOne({ _id: id }, { $set: { 'assessment.callAt': new Date(clockNow + 1) } });
  await approve().expect(409).expect(res => expect(res.body.error.code).toBe('APPLICATION_INTERVIEW_REQUIRED'));
  await SitterApplication.updateOne({ _id: id }, { $set: { 'assessment.callAt': new Date(clockNow) } });
  await approve().expect(200).expect(res => expect(res.body.data.state).toBe('APPROVED'));
});

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' },
    replSet: { count: 1, storageEngine: 'wiredTiger' } });
  connection = await connectDatabase({ mongoUri: replica.getUri(), database: 'pwc_sitter_applications_test', connectTimeoutMs: 3000 });
  User = userModel(connection);
  models = identityModels(connection);
  Contact = models.Contact;
  const applicationModels = sitterApplicationModels(connection);
  await Promise.all([...Object.values(models), ...Object.values(applicationModels)].map(model => model.syncIndexes()));
  await User.syncIndexes();
  contactCrypto = createContactCrypto({ lookupSecret: SECRETS.CONTACT_LOOKUP_SECRET,
    encryptionKey: SECRETS.CONTACT_ENCRYPTION_KEY });
  config = loadConfig({ NODE_ENV: 'test', MONGO_URI: replica.getUri(), MONGO_DB: 'pwc_sitter_applications_test',
    AUTH_ENABLED: 'true', ...SECRETS });
}, 600000);

beforeEach(async () => {
  clockNow = Date.parse('2026-10-14T03:00:00.000Z');
  await Promise.all([...Object.values(models), ...Object.values(sitterApplicationModels(connection))].map(model => model.deleteMany({})));
  await User.deleteMany({});
  mediaPort = {
    verifyApplicantDocuments: async ({ documents }) => documents,
    readDocument: async () => ({ body: Buffer.from('synthetic-private-image'), contentType: 'image/png' })
  };
});

afterAll(async () => { await connection?.close(); await replica?.stop(); }, 30000);

describe('P16 public sitter application submission', () => {
  test('accepts all 14 services, persists work preference and returns field-specific limits', async () => {
    const instance = app();
    const services = Array.from({ length: 14 }, (_, i) => `Synthetic service ${i}`);
    const created = await submit(instance, applicationBody({ requestedServices: services, employmentType: 'PART_TIME' })).expect(201);
    const record = await sitterApplicationModels(connection).SitterApplication.findById(created.body.data.id).lean();
    expect(record.employmentType).toBe('PART_TIME'); expect(record.requestedServices).toHaveLength(14);
    const bad = await submit(instance, applicationBody({ employmentType: 'INVALID' }), 'bad-preference-001').expect(422);
    expect(bad.body.error.fieldErrors.employmentType).toBeTruthy();
    const tooMany = await submit(instance, applicationBody({ requestedServices: Array.from({ length: 31 }, (_, i) => `Service ${i}`) }), 'bad-services-0001').expect(422);
    expect(tooMany.body.error.fieldErrors.requestedServices).toBeTruthy();
  });
  test('accepts a Guest application without creating a User, Contact or session; encrypts contact and omits raw ID/date of birth', async () => {
    const response = await submit(app(), applicationBody()).expect(201);
    expect(response.body.data).toMatchObject({ state: 'PENDING', replayed: false });
    expect(response.body.data).not.toHaveProperty('contact');
    expect(await User.countDocuments({})).toBe(0);
    expect(await Contact.countDocuments({})).toBe(0);
    expect(await models.AuthSession.countDocuments({})).toBe(0);

    const stored = await sitterApplicationModels(connection).SitterApplication.findById(response.body.data.id)
      .select('+contactCiphertext +contactLookupKey +identityLookupKey +activePendingIdentityKey +applicantParticularsCiphertext').lean();
    expect(stored.contactCiphertext).not.toContain('sitter@example.test');
    expect(contactCrypto.decrypt(stored.contactCiphertext)).toBe('sitter@example.test');
    expect(stored.identityLookupKey).not.toContain('012345678901');
    expect(stored).not.toHaveProperty('identityNumber');
    expect(stored).not.toHaveProperty('dateOfBirth');
    expect(stored).not.toHaveProperty('residence');
    expect(JSON.stringify(stored)).not.toContain('Cầu Giấy, Hà Nội');
    expect(contactCrypto.decrypt(stored.applicantParticularsCiphertext)).toContain('Cầu Giấy, Hà Nội');
    expect(await sitterApplicationModels(connection).SitterApplicationAudit.countDocuments({ action: 'APPLICATION_SUBMITTED' })).toBe(1);
  });

  test('rejects underage and malformed submissions without persisting identity values', async () => {
    await submit(app(), applicationBody({ dateOfBirth: '2012-10-15' })).expect(422);
    await submit(app(), applicationBody({ workAreas: [] }), 'submit-key-0002').expect(422);
    await submit(app(), { ...applicationBody(), accountRole: 'ADMIN' }, 'submit-key-0003').expect(422);
    await submit(app(), applicationBody({ gender: 'Không rõ' }), 'submit-key-0004').expect(422)
      .expect(res => expect(res.body.error.fieldErrors.gender).toBeTruthy());
    await submit(app(), applicationBody({ residence: 'Hà\nNội' }), 'submit-key-0005').expect(422)
      .expect(res => expect(res.body.error.fieldErrors.residence).toBeTruthy());
    await submit(app(), applicationBody({ identityIssuedOn: '2030-01-01' }), 'submit-key-0006').expect(422)
      .expect(res => expect(res.body.error.fieldErrors.identityIssuedOn).toBeTruthy());
    await submit(app(), applicationBody({ identityIssuedBy: '' }), 'submit-key-0007').expect(422)
      .expect(res => expect(res.body.error.fieldErrors.identityIssuedBy).toBeTruthy());
    expect(await sitterApplicationModels(connection).SitterApplication.countDocuments({})).toBe(0);
    expect(await User.countDocuments({})).toBe(0);
  });

  test('requires provider verification for private document references', async () => {
    await submit(app({ privateMedia: { readDocument: mediaPort.readDocument } }), applicationBody()).expect(503);
    expect(await sitterApplicationModels(connection).SitterApplication.countDocuments({})).toBe(0);
  });

  test('same idempotency key replays without duplicate records; changed payload conflicts', async () => {
    const application = app();
    const first = await submit(application, applicationBody(), 'submit-key-replay-1').expect(201);
    const replay = await submit(application, applicationBody(), 'submit-key-replay-1').expect(200);
    expect(replay.body.data).toMatchObject({ id: first.body.data.id, replayed: true });
    await submit(application, applicationBody({ displayName: 'Nguyễn Văn B' }), 'submit-key-replay-1').expect(409);
    await submit(application, applicationBody({ residence: 'Ba Đình, Hà Nội' }), 'submit-key-replay-1').expect(409);
    expect(await sitterApplicationModels(connection).SitterApplication.countDocuments({})).toBe(1);
    expect(await sitterApplicationModels(connection).SitterApplicationAudit.countDocuments({ action: 'APPLICATION_SUBMITTED' })).toBe(1);
  });

  test('ST-ONB-01 creates an in-app notification for active Admins with the application code and detail link', async () => {
    await User.create({
      _id: ADMIN_ID, displayName: 'Admin One', roles: ['ADMIN'],
      state: 'ACTIVE', authEpoch: 0, version: 0, synthetic: false
    });
    const instance = app();
    const first = await submit(instance, applicationBody(), 'submit-notify-admin-01').expect(201);
    await submit(instance, applicationBody(), 'submit-notify-admin-01').expect(200);
    const notices = await connection.db.collection('notifications').find({
      recipientId: ADMIN_ID, eventType: 'ApplicationSubmitted'
    }).toArray();
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      recipientId: ADMIN_ID,
      role: 'ADMIN',
      channel: 'IN_APP',
      deepLink: `/admin/sitter-applications/${first.body.data.id}`
    });
    expect(notices[0].message).toContain(first.body.data.applicationCode);
  });

  test('ST-ONB-09 blocks duplicate pending phone, email and identity with the same unverified response', async () => {
    const application = app();
    await submit(application, applicationBody({ email: 'sitter@example.test', phone: '0912345678' })).expect(201);
    const samePhone = await submit(application, applicationBody({
      email: 'other1@example.test', phone: '0912345678', identityNumber: '987654321098'
    }), 'submit-key-phone').expect(409);
    expect(samePhone.body.error).toEqual({ code: 'APPLICATION_SUBMISSION_UNAVAILABLE', message: 'An application cannot be submitted at this time' });
    const sameEmail = await submit(application, applicationBody({
      email: 'sitter@example.test', phone: '0987654321', identityNumber: '987654321098'
    }), 'submit-key-email').expect(409);
    expect(sameEmail.body.error).toEqual(samePhone.body.error);
    const sameIdentity = await submit(application, applicationBody({
      email: 'other2@example.test', phone: '0987654321', identityNumber: '012345678901'
    }), 'submit-key-id').expect(409);
    expect(sameIdentity.body.error).toEqual(samePhone.body.error);
    expect(JSON.stringify(sameEmail.body)).not.toMatch(/sitter@example|0912345678|012345678901|987654321098/i);
    expect(await User.countDocuments({})).toBe(0);
  });

  test('serializes concurrent duplicate submissions with the unique pending-key indexes', async () => {
    const application = app();
    const bodies = [applicationBody(), applicationBody({ contactValue: 'second@example.test' })];
    const responses = await Promise.all(bodies.map((body, index) => submit(application, body, `race-key-000${index + 1}`)));
    expect(responses.filter(response => response.status === 201)).toHaveLength(1);
    expect(responses.filter(response => response.status === 409)).toHaveLength(1);
    expect(await sitterApplicationModels(connection).SitterApplication.countDocuments({ state: 'PENDING' })).toBe(1);
  });

  test('ST-ONB-13 enforces the rejection waiting period without exposing dates to an unverified caller', async () => {
    const application = app();
    const submitted = await submit(application, applicationBody()).expect(201);
    const admin = await login('ADMIN');
    await advanceToInterview(application, admin, submitted.body.data.id);
    await request(application).post(`/api/v1/applications/${submitted.body.data.id}/decisions`)
      .set('Cookie', admin.cookie).set('X-CSRF-Token', admin.csrf).set('Origin', 'http://127.0.0.1').set('Host', '127.0.0.1')
      .set('Idempotency-Key', 'decision-reject-0001')
      .send({ action: 'REJECT', reason: 'Cần bổ sung hồ sơ kinh nghiệm.', expectedVersion: 2 }).expect(200);
    const eligibleAt = clockNow + 30 * 24 * 60 * 60 * 1000;
    const tooEarly = await submit(application, applicationBody(), 'submit-key-after-reject').expect(409);
    expect(tooEarly.body.error).toEqual({
      code: 'APPLICATION_SUBMISSION_UNAVAILABLE', message: 'An application cannot be submitted at this time'
    });
    clockNow = eligibleAt;
    const newApplication = await submit(application, applicationBody(), 'submit-key-after-wait').expect(201);
    expect(newApplication.body.data.id).not.toBe(submitted.body.data.id);
  });

  test('ST-ONB-08 blocks guest email or phone conflicts with a generic response', async () => {
    const application = app();
    const existingUser = await User.create({
      _id: CUSTOMER_ID, displayName: 'Existing Account', roles: ['CUSTOMER'],
      state: 'ACTIVE', authEpoch: 0, version: 0, synthetic: false
    });
    const emailLookup = contactCrypto.lookup('EMAIL', 'taken@example.test');
    const phoneLookup = contactCrypto.lookup('PHONE', '+84912345678');
    await Contact.create([
      {
        userId: existingUser._id, channel: 'EMAIL', state: 'VERIFIED', verifiedAt: new Date(clockNow),
        lookupKey: emailLookup.lookupKey, canonicalCiphertext: contactCrypto.encrypt(emailLookup.canonicalValue)
      },
      {
        userId: existingUser._id, channel: 'PHONE', state: 'VERIFIED', verifiedAt: new Date(clockNow),
        lookupKey: phoneLookup.lookupKey, canonicalCiphertext: contactCrypto.encrypt(phoneLookup.canonicalValue)
      }
    ]);

    const emailConflict = await submit(application, applicationBody({
      email: 'taken@example.test', phone: '0987654321'
    }), 'submit-key-taken-email').expect(409);
    const genericConflict = {
      code: 'APPLICATION_SUBMISSION_UNAVAILABLE',
      message: 'An application cannot be submitted at this time'
    };
    expect(emailConflict.body.error).toEqual(genericConflict);

    const phoneConflict = await submit(application, applicationBody({
      email: 'fresh@example.test', phone: '0912345678'
    }), 'submit-key-taken-phone').expect(409);
    expect(phoneConflict.body.error).toEqual(genericConflict);

    expect(await sitterApplicationModels(connection).SitterApplication.countDocuments({})).toBe(0);
  });
});

describe('P16 Admin application review and private documents', () => {
  test('GBR-02 denies Customer and unauthenticated reads; Admin receives no raw identity number', async () => {
    const events = [];
    const application = app({ logger: event => events.push(event) });
    const submitted = await submit(application, applicationBody()).expect(201);
    await request(application).get('/api/v1/applications').expect(401);
    const customer = await login('CUSTOMER');
    await request(application).get('/api/v1/applications').set('Cookie', customer.cookie).expect(403);

    const admin = await login('ADMIN');
    const list = await request(application).get('/api/v1/applications?state=PENDING')
      .set('Cookie', admin.cookie).expect(200);
    expect(list.body.data.applications[0]).toMatchObject({ displayName: 'Nguyễn Văn A', state: 'PENDING' });
    expect(list.body.data.applications[0].contact.maskedValue).toBe('s•••@example.test');
    expect(JSON.stringify(list.body)).not.toContain('012345678901');

    const detail = await request(application).get(`/api/v1/applications/${submitted.body.data.id}`)
      .set('Cookie', admin.cookie);
    expect(detail.status).toBe(200);
    expect(detail.body.data.contact.value).toBe('sitter@example.test');
    expect(detail.headers['cache-control']).toBe('private, no-store');
    expect(detail.body.data).toMatchObject({
      identityNumber: '012345678901', dateOfBirth: '1990-04-12', age: 36,
      applicationCode: submitted.body.data.applicationCode
    });
    expect(JSON.stringify(detail.body)).not.toMatch(/Ciphertext|storageRef|submissionKeyDigest|identityIssuedBy|residence/);
    expect(await sitterApplicationModels(connection).SitterApplicationAudit.countDocuments({
      resourceId: submitted.body.data.id, action: 'APPLICATION_VIEWED'
    })).toBe(1);
  });

  test('approves atomically, creates one Sitter User without an unverified Contact/session, and replays one decision audit', async () => {
    const application = app();
    const submitted = await submit(application, applicationBody()).expect(201);
    const admin = await login('ADMIN');
    await advanceToInterview(application, admin, submitted.body.data.id);
    await signedContract(application, admin, submitted.body.data.id);
    const path = `/api/v1/applications/${submitted.body.data.id}/decisions`;
    const sendDecision = body => request(application).post(path).set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrf).set('Origin', 'http://127.0.0.1').set('Host', '127.0.0.1')
      .set('Idempotency-Key', 'decision-approve-001').send(body);
    const decision = { action: 'APPROVE', reason: 'Phỏng vấn và hồ sơ đạt yêu cầu.', expectedVersion: 2 };
    const first = await sendDecision(decision).expect(200);
    expect(first.body.data).toMatchObject({ state: 'APPROVED', replayed: false, onboarding: 'CONTACT_VERIFICATION_PENDING' });
    const sitter = await User.findOne({ roles: ['PET_SITTER'], state: 'ACTIVE' });
    expect(sitter).not.toBeNull();
    expect(await sitterApplicationModels(connection).SitterStatus.findOne({ userId: sitter._id }).lean())
      .toMatchObject({ status: 'ACTIVE', version: 0 });
    expect(await Contact.countDocuments({})).toBe(0);
    expect(await models.AuthSession.countDocuments({ userId: sitter._id })).toBe(0);
    const replay = await sendDecision(decision).expect(200);
    expect(replay.body.data).toMatchObject({ id: first.body.data.id, state: 'APPROVED', replayed: true });
    expect(await User.countDocuments({ roles: ['PET_SITTER'] })).toBe(1);
    expect(await sitterApplicationModels(connection).SitterApplicationAudit.countDocuments({ action: 'APPLICATION_DECIDED' })).toBe(1);
    expect(await sitterApplicationModels(connection).SitterApplicationAudit.countDocuments({
      resourceId: submitted.body.data.id, action: 'APPLICATION_DECIDED', reasonDigest: { $exists: true }
    })).toBe(1);
  });

  test('approves a Guest without claiming another account’s verified secondary phone', async () => {
    const instance = app();
    const submitted = await submit(instance, applicationBody({ email: 'sitter@example.test', phone: '0912345678' })).expect(201);
    const admin = await login('ADMIN');
    const phone = contactCrypto.lookup('PHONE', '+84912345678');
    await Contact.create({ userId: ADMIN_ID, channel: 'PHONE', state: 'VERIFIED', verifiedAt: new Date(clockNow),
      lookupKey: phone.lookupKey, canonicalCiphertext: contactCrypto.encrypt(phone.canonicalValue) });
    await advanceToInterview(instance, admin, submitted.body.data.id);
    await signedContract(instance, admin, submitted.body.data.id);
    const result = await request(instance).post(`/api/v1/applications/${submitted.body.data.id}/decisions`)
      .set('Cookie', admin.cookie).set('X-CSRF-Token', admin.csrf).set('Origin', 'http://127.0.0.1').set('Host', '127.0.0.1')
      .set('Idempotency-Key', 'decision-secondary-phone').send({ action: 'APPROVE', reason: 'Hồ sơ đạt yêu cầu.', expectedVersion: 2 }).expect(200);
    expect(result.body.data).toMatchObject({ state: 'APPROVED', onboarding: 'CONTACT_VERIFICATION_PENDING' });
    expect(String((await Contact.findOne({ lookupKey: phone.lookupKey })).userId)).toBe(ADMIN_ID);
    expect(result.body.data.userId).not.toBe(ADMIN_ID);
  });

  test('suspends and reinstates an approved Sitter without locking the account or revoking its session', async () => {
    const application = app();
    const submitted = await submit(application, applicationBody()).expect(201);
    const admin = await login('ADMIN');
    await advanceToInterview(application, admin, submitted.body.data.id);
    await signedContract(application, admin, submitted.body.data.id);
    await request(application).post(`/api/v1/applications/${submitted.body.data.id}/decisions`)
      .set('Cookie', admin.cookie).set('X-CSRF-Token', admin.csrf).set('Origin', 'http://127.0.0.1').set('Host', '127.0.0.1')
      .set('Idempotency-Key', 'decision-approve-status')
      .send({ action: 'APPROVE', reason: 'Hồ sơ đạt yêu cầu.', expectedVersion: 2 }).expect(200);

    const sitter = await User.findOne({ roles: ['PET_SITTER'] });
    const sessionService = createSessionService({ connection, User, models,
      tokenSecret: SECRETS.SESSION_TOKEN_SECRET, csrfSecret: SECRETS.SESSION_CSRF_SECRET, clock: () => clockNow });
    let issued;
    await connection.transaction(async session => { issued = await sessionService.issueInTransaction(sitter, session); });
    const statusPath = `/api/v1/applications/${submitted.body.data.id}/sitter-status`;
    const changeStatus = (key, body) => request(application).post(statusPath)
      .set('Cookie', admin.cookie).set('X-CSRF-Token', admin.csrf).set('Origin', 'http://127.0.0.1').set('Host', '127.0.0.1')
      .set('Idempotency-Key', key).send(body);

    const suspension = { action: 'SUSPEND', reason: 'Đang rà soát hồ sơ cập nhật.', expectedVersion: 0 };
    const suspended = await changeStatus('sitter-suspend-0001', suspension).expect(200);
    expect(suspended.body.data).toMatchObject({ status: 'SUSPENDED', version: 1, replayed: false });
    const replay = await changeStatus('sitter-suspend-0001', suspension).expect(200);
    expect(replay.body.data).toMatchObject({ status: 'SUSPENDED', version: 1, replayed: true });
    expect(await User.findById(sitter._id).lean()).toMatchObject({ state: 'ACTIVE', authEpoch: 0 });
    expect(await models.AuthSession.countDocuments({ userId: sitter._id, revokedAt: null })).toBe(1);
    await request(application).get('/api/v1/applications').set('Cookie', `pwc_session=${issued.token}`).expect(403);

    const detail = await request(application).get(`/api/v1/applications/${submitted.body.data.id}`)
      .set('Cookie', admin.cookie).expect(200);
    expect(detail.body.data.sitterStatus).toMatchObject({ status: 'SUSPENDED', reason: suspension.reason, version: 1 });
    const reinstated = await changeStatus('sitter-reinstate-0001', {
      action: 'REINSTATE', reason: 'Rà soát hoàn tất.', expectedVersion: 1
    }).expect(200);
    expect(reinstated.body.data).toMatchObject({ status: 'ACTIVE', version: 2, replayed: false });
    expect(await models.AuthSession.countDocuments({ userId: sitter._id, revokedAt: null })).toBe(1);
    expect(await sitterApplicationModels(connection).SitterApplicationAudit.countDocuments({
      resourceId: submitted.body.data.id, action: { $in: ['SITTER_SUSPENDED', 'SITTER_REINSTATED'] }
    })).toBe(2);
  });

  test('rejects stale/concurrent decisions and never creates an account for rejection', async () => {
    const application = app();
    const submitted = await submit(application, applicationBody()).expect(201);
    const admin = await login('ADMIN');
    await advanceToInterview(application, admin, submitted.body.data.id);
    await signedContract(application, admin, submitted.body.data.id);
    const path = `/api/v1/applications/${submitted.body.data.id}/decisions`;
    const decide = (key, action) => request(application).post(path).set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrf).set('Origin', 'http://127.0.0.1').set('Host', '127.0.0.1').set('Idempotency-Key', key)
      .send({ action, reason: 'Không phù hợp tiêu chí hiện tại.', expectedVersion: 2 });
    const responses = await Promise.all([decide('decision-race-0001', 'REJECT'), decide('decision-race-0002', 'APPROVE')]);
    expect(responses.map(response => response.status)).toEqual(expect.arrayContaining([200, 409]));
    const saved = await sitterApplicationModels(connection).SitterApplication.findById(submitted.body.data.id).lean();
    if (saved.state === 'REJECTED') expect(await User.countDocuments({ roles: ['PET_SITTER'] })).toBe(0);
    expect(saved.state === 'APPROVED' || saved.state === 'REJECTED').toBe(true);
  });

  test('requires Admin for private documents, audits every access, and allows more than 20 views', async () => {
    const mediaSpy = jest.spyOn(mediaPort, 'readDocument');
    const application = app();
    const submitted = await submit(application, applicationBody()).expect(201);
    const admin = await login('ADMIN');
    const customer = await login('CUSTOMER');
    const path = `/api/v1/applications/${submitted.body.data.id}/documents/identity-document`;
    await request(application).get(path).set('Cookie', customer.cookie).expect(403);
    expect(mediaSpy).not.toHaveBeenCalled();

    const first = await request(application).get(path).set('Cookie', admin.cookie);
    expect(first.status).toBe(200);
    expect(first.headers.location).toBeUndefined();
    expect(first.headers['content-type']).toContain('image/png');
    expect(first.body.equals(Buffer.from('synthetic-private-image'))).toBe(true);
    expect(first.headers['cache-control']).toMatch(/no-store/);
    expect(first.headers['referrer-policy']).toBe('no-referrer');
    expect(mediaSpy).toHaveBeenCalledTimes(1);
    expect(await sitterApplicationModels(connection).SitterApplicationAudit.countDocuments({
      resourceId: submitted.body.data.id, action: 'APPLICATION_DOCUMENT_REQUESTED'
    })).toBe(1);
    for (let index = 1; index < 21; index += 1) await request(application).get(path).set('Cookie', admin.cookie).expect(200);
    expect(mediaSpy).toHaveBeenCalledTimes(21);
    expect(await sitterApplicationModels(connection).SitterApplicationAudit.countDocuments({
      resourceId: submitted.body.data.id, action: 'APPLICATION_DOCUMENT_REQUESTED'
    })).toBe(21);
  });
});


describe('P46 composed applicant status runtime', () => {
  async function setup({ failed = false, body = applicationBody() } = {}) {
    const sent = [];
    const instance = app({ contactDelivery: { send: async command => {
      sent.push(command); return { status: failed ? 'FAILED' : 'ACCEPTED' };
    } } });
    const receipt = (await submit(instance, body).expect(201)).body.data;
    const begin = code => request(instance).post('/api/v1/application-status/challenges')
      .send({ applicationCode: code ?? receipt.applicationCode });
    const verify = (challenge, overrides = {}) => request(instance).post('/api/v1/application-status/verify')
      .send({ applicationCode: receipt.applicationCode, challengeId: challenge.challengeId,
        code: sent.at(-1)?.code, ...overrides });
    return { instance, receipt, sent, begin, verify };
  }

  test('issues secret receipt, delivers bound OTP, returns status only and consumes once without account/session', async () => {
    const f = await setup();
    expect(f.receipt.applicationCode).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const stored = await sitterApplicationModels(connection).SitterApplication.findById(f.receipt.id)
      .select('+trackingCodeDigest').lean();
    expect(stored.trackingCodeDigest).not.toBe(f.receipt.applicationCode);
    const challenge = (await f.begin().expect(202)).body.data;
    expect(f.sent[0]).toMatchObject({ to: 'sitter@example.test', purpose: 'APPLICATION_STATUS' });
    const result = await f.verify(challenge).expect(200);
    expect(Object.keys(result.body.data).sort()).toEqual(['canReapply', 'reapplyEligibleAt', 'rejectionReason', 'state', 'submittedAt']);
    expect(result.headers['cache-control']).toBe('no-store');
    expect(result.headers['set-cookie']).toBeUndefined();
    await f.verify(challenge).expect(401);
    expect(await User.countDocuments()).toBe(0);
    expect(await models.AuthSession.countDocuments()).toBe(0);
  });

  test('unknown code has identical challenge shape and cooldown without delivery or status disclosure', async () => {
    const f = await setup();
    const known = (await f.begin().expect(202)).body.data;
    const unknown = (await f.begin('x'.repeat(43)).expect(202)).body.data;
    expect(Object.keys(unknown)).toEqual(Object.keys(known));
    expect(unknown.expiresInSeconds).toBe(known.expiresInSeconds);
    expect(f.sent).toHaveLength(1);
    await f.begin('x'.repeat(43)).expect(429);
    await f.verify(known, { applicationCode: 'x'.repeat(43) }).expect(401);
    await f.verify(known).expect(200);
  });

  test('rejects cross-application OTP even for the same submitted contact', async () => {
    const f = await setup();
    const challenge = (await f.begin().expect(202)).body.data;
    const Applicant = sitterApplicationModels(connection).SitterApplication;
    const source = await Applicant.findById(f.receipt.id).select('+contactCiphertext +contactLookupKey +identityLookupKey +submissionKeyDigest +submissionPayloadDigest +privateDocuments.storageRef').lean();
    const copy = { ...source };
    delete copy._id;
    const secondCode = 'z'.repeat(43);
    const { createHmac } = await import('node:crypto');
    await Applicant.create({ ...copy, activePendingContactKey: undefined, activePendingIdentityKey: undefined,
      submissionKeyDigest: 'synthetic-second-submission', trackingCodeDigest: createHmac('sha256', SECRETS.CONTACT_LOOKUP_SECRET)
        .update(`application-tracking\0${secondCode}`).digest('hex') });
    await f.verify(challenge, { applicationCode: secondCode }).expect(401);
    await f.verify(challenge).expect(200);
  });

  test('exact expiry and five wrong attempts fail closed; lockout blocks resend', async () => {
    const f = await setup();
    const first = (await f.begin().expect(202)).body.data;
    clockNow += 300000;
    await f.verify(first).expect(401);
    const second = (await f.begin().expect(202)).body.data;
    const wrong = f.sent.at(-1).code === '000000' ? '999999' : '000000';
    for (let i = 0; i < 4; i++) await f.verify(second, { code: wrong }).expect(401);
    const locked = await f.verify(second, { code: wrong }).expect(429);
    expect(locked.body.error).toMatchObject({
      code: 'RATE_LIMITED',
      reason: 'TOO_MANY_WRONG_CODES',
      retryAfterSeconds: 900,
      retryAfterAt: new Date(clockNow + 900000).toISOString()
    });
    await f.verify(second).expect(429);
    await f.begin().expect(429);
    clockNow += 900000;
    const third = (await f.begin().expect(202)).body.data;
    await f.verify(third).expect(200);
  });

  test('resend invalidates old code and rolling hour permits at most five sends', async () => {
    const f = await setup();
    const first = (await f.begin().expect(202)).body.data;
    await f.begin().expect(429);
    clockNow += 60000;
    const second = (await f.begin().expect(202)).body.data;
    await f.verify(first).expect(401);
    for (let i = 0; i < 3; i++) { clockNow += 60000; await f.begin().expect(202); }
    clockNow += 60000;
    await f.begin().expect(429);
    await f.verify(second).expect(401);
  });

  test('concurrent sends reserve only one challenge and concurrent verification grants only once', async () => {
    const f = await setup();
    const started = await Promise.all([f.begin(), f.begin()]);
    expect(started.map(value => value.status).sort()).toEqual([202, 429]);
    expect(f.sent).toHaveLength(1);
    const challenge = started.find(value => value.status === 202).body.data;
    const verified = await Promise.all([f.verify(challenge), f.verify(challenge)]);
    expect(verified.map(value => value.status).sort()).toEqual([200, 401]);
  });

  test('provider failure keeps generic response but invalidates the undelivered challenge', async () => {
    const f = await setup({ failed: true });
    const challenge = (await f.begin().expect(202)).body.data;
    await f.verify(challenge).expect(401);
    expect(await models.OtpChallenge.countDocuments({ invalidationReason: 'DELIVERY_FAILED' })).toBe(1);
  });

  test('rejects cross-origin requests and never accepts scope through general OTP API', async () => {
    const f = await setup();
    await request(f.instance).post('/api/v1/application-status/challenges').set('Origin', 'https://attacker.example')
      .send({ applicationCode: f.receipt.applicationCode }).expect(403);
    await request(f.instance).post('/api/v1/otp-challenges').send({ channel: 'EMAIL',
      contact: 'sitter@example.test', purpose: 'APPLICATION_STATUS' }).expect(422);
  });

  test('Admin can advance interview once with version and audit; applicant sees INTERVIEW', async () => {
    const f = await setup();
    const admin = await login();
    const transition = (path, version, key) => request(f.instance).post(`/api/v1/applications/${f.receipt.id}/${path}`)
      .set('Cookie', admin.cookie).set('X-CSRF-Token', admin.csrf).set('Idempotency-Key', key)
      .set('Origin', 'http://127.0.0.1').set('Host', '127.0.0.1')
      .send({ expectedVersion: version });
    await transition('review', 0, 'review-interview-1').expect(200);
    await saveAssessment(f.instance, admin, f.receipt.id, assessmentInput(1, 0));
    await transition('interview', 1, 'interview-step-1').expect(200);
    await transition('interview', 1, 'interview-step-1').expect(200);
    await transition('interview', 1, 'interview-step-2').expect(409);
    const challenge = (await f.begin().expect(202)).body.data;
    expect((await f.verify(challenge).expect(200)).body.data.state).toBe('INTERVIEW');
  });
});


test('P46 rejected applicant receives reason and exact 30-day server deadline, never internal interview notes', async () => {
  const sent = [];
  const instance = app({ contactDelivery: { send: async value => { sent.push(value); return { status: 'ACCEPTED' }; } } });
  const receipt = (await submit(instance, applicationBody()).expect(201)).body.data;
  const rejection = new Date(clockNow - 30 * 86400000);
  await sitterApplicationModels(connection).SitterApplication.updateOne({ _id: receipt.id }, { $set: {
    state: 'REJECTED', decisionReason: 'Thiếu kinh nghiệm', rejectedAt: rejection,
    reapplyAt: new Date(clockNow), interviewNote: 'Private internal note'
  } });
  const challenge = (await request(instance).post('/api/v1/application-status/challenges')
    .send({ applicationCode: receipt.applicationCode }).expect(202)).body.data;
  const status = await request(instance).post('/api/v1/application-status/verify')
    .send({ applicationCode: receipt.applicationCode, challengeId: challenge.challengeId, code: sent[0].code }).expect(200);
  expect(status.body.data).toMatchObject({ state: 'REJECTED', rejectionReason: 'Thiếu kinh nghiệm',
    canReapply: true, reapplyEligibleAt: new Date(clockNow).toISOString() });
  expect(JSON.stringify(status.body)).not.toContain('Private internal note');
});

test('Admin overview counts all applications while filters and cursor pagination remain scoped', async () => {
  const application = app();
  for (let i = 0; i < 3; i++) await submit(application, applicationBody({ displayName: `Ứng viên ${i}`,
    contactValue: `sitter${i}@example.test`, identityNumber: `01234567890${i}`, employmentType: i === 2 ? 'PART_TIME' : 'FULL_TIME' }), `summary-command-${i}`).expect(201);
  const admin = await login('ADMIN');
  const read = query => request(application).get('/api/v1/applications' + query).set('Cookie', admin.cookie).expect(200);
  const first = (await read('?employmentType=FULL_TIME&limit=1')).body.data;
  expect(first.summary).toMatchObject({ total: 3, byState: { PENDING: 3, APPROVED: 0 } });
  expect(first.totalMatching).toBe(2);
  expect(first.applications).toHaveLength(1);
  expect(first.applications[0].employmentType).toBe('FULL_TIME');
  const second = (await read('?employmentType=FULL_TIME&limit=1&cursor=' + encodeURIComponent(first.nextCursor))).body.data;
  expect(second.totalMatching).toBe(2);
  expect(second.nextCursor).toBeNull();
  expect(second.applications[0].id).not.toBe(first.applications[0].id);
  const empty = (await read('?state=REJECTED')).body.data;
  expect(empty.summary.total).toBe(3);
  expect(empty.totalMatching).toBe(0);
  await request(application).get('/api/v1/applications?employmentType=INVALID').set('Cookie', admin.cookie).expect(422);
  await request(application).get('/api/v1/applications?employmentType=PART_TIME&limit=1&cursor=' + encodeURIComponent(first.nextCursor))
    .set('Cookie', admin.cookie).expect(422);
});

test('UC-17 keeps legacy API defaults and pages by submission date and ID in both directions', async () => {
  const application = app();
  const admin = await login();
  const Applicant = sitterApplicationModels(connection).SitterApplication;
  const ids = [];
  for (let index = 0; index < 22; index++) {
    const submitted = await submit(application, applicationBody({
      contactValue: `candidate${index}@example.test`,
      identityNumber: String(100000000000 + index)
    }), `application-list-${index}`).expect(201);
    ids.push(submitted.body.data.id);
  }
  // Make the order deterministic even when the page boundary has the same submitted timestamp.
  await Applicant.collection.updateMany({}, { $set: { createdAt: new Date('2026-10-14T00:00:00Z') } });
  ids.sort();
  await Applicant.findByIdAndUpdate(ids[0], { state: 'REJECTED' });
  const read = query => request(application).get('/api/v1/applications').query(query).set('Cookie', admin.cookie);
  const legacy = (await read({}).expect(200)).body.data;
  expect(legacy.totalMatching).toBe(22);
  expect(legacy.applications[0].id).toBe(ids.at(-1));
  for (const sortOrder of ['asc', 'desc']) {
    const ordered = sortOrder === 'asc' ? ids.slice(1) : ids.slice(1).reverse();
    const first = (await read({ state: 'PENDING', sortOrder }).expect(200)).body.data;
    expect(first.applications.map(row => row.id)).toEqual(ordered.slice(0, 20));
    const second = (await read({ state: 'PENDING', sortOrder, cursor: first.nextCursor }).expect(200)).body.data;
    expect(second.applications.map(row => row.id)).toEqual(ordered.slice(20));
    expect(second.nextCursor).toBeNull();
    await read({ state: 'PENDING', sortOrder: sortOrder === 'asc' ? 'desc' : 'asc', cursor: first.nextCursor }).expect(422);
  }
});

test('UC-17 keeps approved rows and phone search available when legacy contacts cannot decrypt', async () => {
  const application = app();
  const admin = await login();
  const good = (await submit(application, applicationBody({
    contactChannel: 'PHONE', contactValue: '+84912001234'
  })).expect(201)).body.data;
  const legacy = (await submit(application, applicationBody({
    displayName: 'Legacy', contactValue: 'legacy@example.test', identityNumber: '012345678902'
  }), 'legacy-application').expect(201)).body.data;
  const { SitterApplication } = sitterApplicationModels(connection);
  await SitterApplication.findByIdAndUpdate(legacy.id, {
    state: 'APPROVED', contactCiphertext: 'invalid-contact', phoneCiphertext: 'invalid-phone'
  });
  const read = query => request(application).get('/api/v1/applications').query(query).set('Cookie', admin.cookie);
  for (const state of ['ALL', 'APPROVED']) {
    const { body } = await read({ state, sortOrder: 'asc' }).expect(200);
    expect(body.data.summary.byState.APPROVED).toBe(1);
    expect(body.data.applications.find(row => row.id === legacy.id)).toMatchObject({
      phoneNumber: null, contact: { maskedValue: '••••' }
    });
    expect(JSON.stringify(body)).not.toContain('invalid-');
  }
  await SitterApplication.updateOne({ _id: legacy.id }, {
    $unset: { privateDocuments: '', contactCiphertext: '' }
  });
  const detail = await request(application).get('/api/v1/applications/' + legacy.id).set('Cookie', admin.cookie).expect(200);
  expect(detail.body.data).toMatchObject({ contact: { value: null }, phoneNumber: null, documents: [] });
  const { body } = await read({ search: '0912001234' }).expect(200);
  expect(body.data.applications.map(row => row.id)).toEqual([good.id]);
});

test('UC-17 searches literal name, original code and phone; area and state compose without changing tab totals', async () => {
  const application = app();
  const admin = await login();
  const phone = (await submit(application, applicationBody({
    displayName: 'Nguyễn [A]', contactChannel: 'PHONE', contactValue: '+84912001234',
    workAreas: ['Cầu Giấy', 'Đống Đa']
  })).expect(201)).body.data;
  const email = (await submit(application, applicationBody({
    displayName: 'Nguyễn B', contactValue: 'another@example.test', identityNumber: '012345678902',
    workAreas: ['DISTRICT_CAU_GIAY']
  }), 'second-application').expect(201)).body.data;
  const deadline = '2026-11-13T03:00:00.000Z';
  await sitterApplicationModels(connection).SitterApplication.findByIdAndUpdate(email.id, {
    state: 'REJECTED', reapplyAt: new Date(deadline)
  });
  const read = query => request(application).get('/api/v1/applications').query(query).set('Cookie', admin.cookie);
  const all = (await read({}).expect(200)).body.data;
  expect(all.serviceAreas).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'DISTRICT_CAU_GIAY', name: 'Khu vực Cầu Giấy' })
  ]));
  for (const search of ['[a]', phone.applicationCode.slice(3, 18), '0912 001 234', '+84912001234', '1234']) {
    const response = await read({ search }).expect(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.body.data.summary).toEqual(all.summary);
    expect(response.body.data.totalMatching).toBe(1);
    expect(response.body.data.applications).toEqual([expect.objectContaining({
      id: phone.id, phoneNumber: '+84912001234', applicationCode: phone.applicationCode
    })]);
  }
  const area = (await read({ serviceArea: 'DISTRICT_CAU_GIAY' }).expect(200)).body.data;
  expect(area.applications.map(row => row.id)).toEqual(expect.arrayContaining([phone.id, email.id]));
  const combined = (await read({ state: 'REJECTED', search: 'Nguyễn', serviceArea: 'DISTRICT_CAU_GIAY' }).expect(200)).body.data;
  // GBR-25 uses the persisted deadline. Email-only applications have no submitted phone.
  expect(combined.applications).toEqual([expect.objectContaining({ id: email.id, reapplyAt: deadline, phoneNumber: null })]);
  const empty = (await read({ state: 'REJECTED', search: 'Nguyễn', serviceArea: 'DISTRICT_DONG_DA' }).expect(200)).body.data;
  expect(empty.applications).toEqual([]);
  expect(empty.totalMatching).toBe(0);
  expect(empty.summary).toEqual(all.summary);
  await read({ search: 'a'.repeat(51) }).expect(422);
  await read({ serviceArea: 'unknown' }).expect(422);
  await read({ sortOrder: 'newest' }).expect(422);
});

test('private document provider errors return a controlled JSON error instead of redirecting to XML', async () => {
  const application = app({ privateMedia: { ...mediaPort, readDocument: async () => { throw Error('<Error>AccessDenied</Error>'); } } });
  const submitted = await submit(application, applicationBody()).expect(201);
  const admin = await login('ADMIN');
  const path = `/api/v1/applications/${submitted.body.data.id}/documents/identity-document`;
  const failed = await request(application).get(path).set('Cookie', admin.cookie).expect(503);
  expect(failed.headers.location).toBeUndefined();
  expect(failed.body.error.code).toBe('PROVIDER_UNAVAILABLE');
  expect(JSON.stringify(failed.body)).not.toMatch(/AccessDenied|document-ref|cloudflarestorage/);
});

test('final approval fails closed until both parties signed the exact contract; rejected approval creates no employee', async () => {
  const instance=app(), submitted=await submit(instance,applicationBody()).expect(201), admin=await login('ADMIN');
  await advanceToInterview(instance,admin,submitted.body.data.id);
  await request(instance).post(`/api/v1/applications/${submitted.body.data.id}/employment-contract`)
    .set('Cookie',admin.cookie).set('X-CSRF-Token',admin.csrf).set('Origin','http://127.0.0.1').set('Host','127.0.0.1')
    .set('Idempotency-Key','synthetic-wrong-person-contract').send({applicationVersion:2,expectedRevision:0,terms:employmentTerms({identityNumber:'987654321098'})}).expect(409)
    .expect(response=>expect(response.body.error.code).toBe('CONTRACT_IDENTITY_MISMATCH'));
  const result=await request(instance).post(`/api/v1/applications/${submitted.body.data.id}/decisions`)
    .set('Cookie',admin.cookie).set('X-CSRF-Token',admin.csrf).set('Origin','http://127.0.0.1').set('Host','127.0.0.1')
    .set('Idempotency-Key','synthetic-no-contract-approval').send({action:'APPROVE',reason:'Synthetic verified interview',expectedVersion:2}).expect(409);
  expect(result.body.error.code).toBe('SIGNED_CONTRACT_REQUIRED');
  expect(await User.countDocuments({roles:['PET_SITTER']})).toBe(0);
  expect((await sitterApplicationModels(connection).SitterApplication.findById(submitted.body.data.id).lean()).state).toBe('INTERVIEW');
});


test('UC-16 rejects incomplete card sets, duplicate slots and legacy identity on new applications', async () => {
  for (const type of ['IDENTITY_FRONT','IDENTITY_BACK','PORTRAIT']) {
    const body=applicationBody();body.documents=body.documents.filter(d=>d.documentType!==type);
    await submit(app(),body,'missing-slot-'+type).expect(422);
  }
  const body=applicationBody();body.documents.push({...body.documents[0],documentId:'another-front',storageRef:'another-front-storage-ref'});
  await submit(app(),body,'duplicate-slot-command').expect(422);
  await submit(app(),applicationBody({documents:[{documentId:'legacy',documentType:'IDENTITY',storageRef:IDENTITY_REF}]}),'legacy-new-command').expect(422);
  expect(await sitterApplicationModels(connection).SitterApplication.countDocuments()).toBe(0);
});

test('UC-16 passport excludes card sides, requires a portrait and allows at most five supporting files', async () => {
  const application = app();
  const [front, back, portrait] = applicationBody().documents;
  const passport = { documentId: 'passport', storageRef: 'passport-document-01', documentType: 'PASSPORT' };
  const extra = Array.from({ length: 6 }, (_, i) => ({
    documentId: 'extra-' + i, storageRef: 'additional-file-0' + i, documentType: 'CERTIFICATE'
  }));
  const bad = [[passport], [passport, portrait, front], [passport, portrait, back],
    [passport, portrait, front, back], [passport, portrait, ...extra],
    [passport, portrait, { ...front, documentType: 'PASSPORT' }], [passport, { ...portrait, storageRef: passport.storageRef }]];
  for (const [i, documents] of bad.entries()) {
    await submit(application, applicationBody({ documents }), 'bad-passport-' + i).expect(422);
  }
  const body = applicationBody({ documents: [passport, portrait, ...extra.slice(1)], identityNumber: 'P1234567',
    dateOfBirth: '1998-10-15', contactChannel: 'PHONE', contactValue: '+84912001234' });
  const created = await submit(application, body).expect(201);
  await submit(application, body).expect(200);
  expect(JSON.stringify(created.body)).not.toMatch(/P1234567|1998-10-15/);
  const path = '/api/v1/applications/' + created.body.data.id;
  await request(application).get(path).expect(401);
  await request(application).get(path).set('Cookie', (await login('CUSTOMER')).cookie).expect(403);
  const admin = await login();
  const read = () => request(application).get(path).set('Cookie', admin.cookie).expect(200);
  const detail = (await read()).body.data;
  expect(detail).toMatchObject({ identityNumber: 'P1234567', age: 27, phoneNumber: '+84912001234' });
  expect(detail.documents[0]).toEqual({ documentId: 'passport', documentType: 'PASSPORT' });
  await sitterApplicationModels(connection).SitterApplication.findByIdAndUpdate(created.body.data.id, {
    applicantParticularsCiphertext: contactCrypto.encrypt('invalid-json')
  });
  expect((await read()).body.data).toMatchObject({ age: null, dateOfBirth: null, identityNumber: null });
});


test('application ownership rechecks the persisted role after an in-flight account role change', async () => {
  await login('CUSTOMER');
  const applicationModels = sitterApplicationModels(connection);
  const service = createSitterApplicationService({ connection, User,
    Applicant: applicationModels.SitterApplication, Audit: applicationModels.SitterApplicationAudit,
    DownloadQuota: applicationModels.SitterApplicationDownloadQuota, SitterStatus: applicationModels.SitterStatus,
    contactCrypto, privateMedia: mediaPort, lookupSecret: SECRETS.CONTACT_LOOKUP_SECRET,
    cursorSecret: SECRETS.SESSION_TOKEN_SECRET, employmentDocuments: { activate: async () => {} }, clock: () => clockNow });
  // Represents a request authenticated before the administrator changed the role.
  const actor = { userId: CUSTOMER_ID, state: 'ACTIVE', roles: ['CUSTOMER'] };
  await expect(service.getMine({ actor })).resolves.toEqual({ application: null });
  await User.updateOne({ _id: CUSTOMER_ID }, { $set: { roles: ['STAFF'] }, $inc: { authEpoch: 1, version: 1 } });
  await expect(service.getMine({ actor })).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
  await expect(service.updateMine({ actor, body: {} })).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
  await User.updateOne({ _id: CUSTOMER_ID }, { $set: { roles: ['PET_SITTER'] } });
  await expect(service.getMine({ actor: { ...actor, roles: ['PET_SITTER'] } })).resolves.toEqual({ application: null });
});

test('partial phone search bounds decrypted candidates and continues past an empty candidate window', async () => {
  const instance = app();
  const submitted = (await submit(instance, applicationBody({ contactChannel: 'PHONE', contactValue: '+84912001234' })).expect(201)).body.data;
  const applicationModels = sitterApplicationModels(connection), Applicant = applicationModels.SitterApplication;
  const template = await Applicant.collection.findOne({ _id: new connection.base.Types.ObjectId(submitted.id) });
  await Applicant.deleteMany({});
  const documents = Array.from({ length: 701 }, (_, index) => {
    const value = { ...template, _id: new connection.base.Types.ObjectId(), submissionKeyDigest: `bounded-search-${index}`,
      createdAt: new Date(clockNow + index * 1000), updatedAt: new Date(clockNow + index * 1000),
      contactCiphertext: contactCrypto.encrypt(index === 700 ? '+84919999999' : '+84912001234') };
    for (const key of ['trackingCodeDigest', 'activePendingOwnerUserId', 'activePendingContactKey', 'activePendingIdentityKey']) delete value[key];
    return value;
  });
  await Applicant.collection.insertMany(documents);
  const decrypt = jest.fn(contactCrypto.decrypt);
  const service = createSitterApplicationService({ connection, User, Applicant,
    Audit: applicationModels.SitterApplicationAudit, DownloadQuota: applicationModels.SitterApplicationDownloadQuota,
    SitterStatus: applicationModels.SitterStatus, contactCrypto: { ...contactCrypto, decrypt }, privateMedia: mediaPort,
    lookupSecret: SECRETS.CONTACT_LOOKUP_SECRET, cursorSecret: SECRETS.SESSION_TOKEN_SECRET,
    employmentDocuments: { activate: async () => {} }, clock: () => clockNow });
  const actor = { userId: ADMIN_ID, state: 'ACTIVE', roles: ['ADMIN'] };
  const query = { state: 'ALL', search: '999999', sortOrder: 'asc' };
  const first = await service.list({ actor, query });
  expect(decrypt.mock.calls.length).toBeLessThanOrEqual(500);
  const plan = await Applicant.collection.find({ state: { $in: ['PENDING', 'UNDER_REVIEW', 'INTERVIEW', 'APPROVED', 'REJECTED'] } })
    .sort({ createdAt: 1, _id: 1 }).limit(501).explain('executionStats');
  expect(plan.executionStats.totalDocsExamined).toBeLessThanOrEqual(501);
  expect(first.applications).toEqual([]);
  expect(first.searchIncomplete).toBe(true);
  expect(first.totalMatching).toBeNull();
  expect(first.nextCursor).toEqual(expect.any(String));
  decrypt.mockClear();
  const last = await service.list({ actor, query: { ...query, cursor: first.nextCursor } });
  expect(last.applications.map(row => row.id)).toEqual([String(documents[700]._id)]);
  expect(last.nextCursor).toBeNull();
  expect(decrypt.mock.calls.length).toBeLessThanOrEqual(500);
});

test('application area filters include the persisted commune registry alongside legacy names', async () => {
  const instance = app();
  const submitted = (await submit(instance, applicationBody()).expect(201)).body.data;
  const code = 'COMMUNE_SYNTHETIC_FILTER';
  await connection.db.collection('serviceareas').insertMany([
    { _id: 'coverage-policy', level: 'CONTROL', version: 0 },
    { _id: code, level: 'COMMUNE', label: 'Phường thử nghiệm', enabled: false }
  ]);
  try {
    await sitterApplicationModels(connection).SitterApplication.updateOne({ _id: submitted.id }, { $set: { workAreas: [code] } });
    const admin = await login();
    const response = await request(instance).get('/api/v1/applications').query({ serviceArea: code }).set('Cookie', admin.cookie).expect(200);
    expect(response.body.data.applications.map(row => row.id)).toEqual([submitted.id]);
    expect(response.body.data.serviceAreas).toContainEqual({ id: code, name: 'Phường thử nghiệm' });
  } finally { await connection.db.collection('serviceareas').deleteMany({}); }
});

test('stores split familyAndMiddleName and givenName on application submit and copies them on approval', async () => {
  const instance = app();
  const body = applicationBody({
    contactValue: 'split-sitter@example.test',
    familyAndMiddleName: '  Trần   Minh ',
    givenName: ' Quân ',
  });
  delete body.displayName;
  const submitted = await submit(instance, body, 'submit-split-key-01').expect(201);
  const id = submitted.body.data.id;
  const admin = await login('ADMIN');
  const detail = await request(instance).get(`/api/v1/applications/${id}`).set('Cookie', admin.cookie).expect(200);
  expect(detail.body.data).toMatchObject({
    displayName: 'Trần Minh Quân',
    familyAndMiddleName: 'Trần Minh',
    givenName: 'Quân',
  });
  await advanceToInterview(instance, admin, id);
  await signedContract(instance, admin, id);
  const decided = await request(instance).post(`/api/v1/applications/${id}/decisions`)
    .set('Cookie', admin.cookie).set('X-CSRF-Token', admin.csrf).set('Origin', 'http://127.0.0.1').set('Host', '127.0.0.1')
    .set('Idempotency-Key', 'split-sitter-approve').send({ expectedVersion: 2, action: 'APPROVE', reason: 'Approved split name check' }).expect(200);
  const provisioned = await User.findById(decided.body.data.userId).select('displayName +familyAndMiddleName +givenName').lean();
  expect(provisioned).toMatchObject({
    displayName: 'Trần Minh Quân',
    familyAndMiddleName: 'Trần Minh',
    givenName: 'Quân',
  });
});

test('IT-N44: Admin saves interview note at INTERVIEW without callAt or outcome; state stays INTERVIEW and approval remains gated', async () => {
  const instance = app();
  const submitted = await submit(instance, applicationBody({ contactValue: 'itn44-note@example.test' }), 'itn44-submit-01').expect(201);
  const id = submitted.body.data.id;
  const admin = await login('ADMIN');
  const headers = key => ({
    Cookie: admin.cookie, 'X-CSRF-Token': admin.csrf, Origin: 'http://127.0.0.1', Host: '127.0.0.1', 'Idempotency-Key': key
  });

  // Start review (version 0 -> 1)
  await request(instance).post(`/api/v1/applications/${id}/review`).set(headers('itn44-review')).send({ expectedVersion: 0 }).expect(200);

  // Saving interviewNote while still UNDER_REVIEW is rejected
  await request(instance).patch(`/api/v1/applications/${id}/assessment`).set(headers('itn44-note-early'))
    .send({ ...assessmentInput(1, 0), interviewNote: 'Ghi chú sớm' }).expect(409);

  // Save checklist and move to INTERVIEW (version 1 -> 2, assessmentVersion = 1)
  await saveAssessment(instance, admin, id, assessmentInput(1, 0));
  await request(instance).post(`/api/v1/applications/${id}/interview`).set(headers('itn44-interview')).send({ expectedVersion: 1 }).expect(200);

  // Exceeding 2000 chars is rejected with 422
  await request(instance).patch(`/api/v1/applications/${id}/assessment`).set(headers('itn44-note-long'))
    .send({ ...assessmentInput(2, 1), interviewNote: 'a'.repeat(2001) }).expect(422);

  // Save only interviewNote at INTERVIEW (callAt = null, outcome = null) -> succeeds and stays INTERVIEW
  const saved = await request(instance).patch(`/api/v1/applications/${id}/assessment`).set(headers('itn44-note-save'))
    .send({ ...assessmentInput(2, 1), callAt: null, outcome: null, interviewNote: '  Ứng viên hẹn gọi lại chiều mai.  ' }).expect(200);
  expect(saved.body.data).toMatchObject({ id, state: 'INTERVIEW', version: 2, assessmentVersion: 2 });

  const detail = await request(instance).get(`/api/v1/applications/${id}`).set('Cookie', admin.cookie).expect(200);
  expect(detail.body.data).toMatchObject({
    state: 'INTERVIEW',
    version: 2,
    interviewNote: 'Ứng viên hẹn gọi lại chiều mai.',
    assessment: expect.objectContaining({ callAt: null, outcome: null, version: 2 })
  });

  // Approval is still blocked because callAt and PASSED outcome are not yet saved
  const blocked = await request(instance).post(`/api/v1/applications/${id}/decisions`).set(headers('itn44-approve-early'))
    .send({ expectedVersion: 2, action: 'APPROVE', reason: 'Thử duyệt sớm' }).expect(409);
  expect(blocked.body.error.code).toBe('APPLICATION_INTERVIEW_REQUIRED');

  // Complete interview & signed contract, then approve without sending interviewNote -> saved note is preserved
  await saveAssessment(instance, admin, id, assessmentInput(2, 2, {
    callAt: new Date(clockNow).toISOString(), outcome: 'PASSED'
  }));
  await signedContract(instance, admin, id);
  await request(instance).post(`/api/v1/applications/${id}/decisions`).set(headers('itn44-approve-final'))
    .send({ expectedVersion: 2, action: 'APPROVE', reason: 'Đủ điều kiện duyệt' }).expect(200);
  const afterApprove = await request(instance).get(`/api/v1/applications/${id}`).set('Cookie', admin.cookie).expect(200);
  expect(afterApprove.body.data).toMatchObject({
    state: 'APPROVED',
    interviewNote: 'Ứng viên hẹn gọi lại chiều mai.'
  });
});

test('POST /decisions normalizes null and whitespace-only interviewNote to null without 422', async () => {
  const instance = app();
  const admin = await login('ADMIN');
  const headers = key => ({
    Cookie: admin.cookie, 'X-CSRF-Token': admin.csrf, Origin: 'http://127.0.0.1', Host: '127.0.0.1', 'Idempotency-Key': key
  });

  // Case 1: interviewNote: null clears previously saved note instead of returning 422
  const first = await submit(instance, applicationBody({ email: 'decide-null@example.test', phone: '0912345601', identityNumber: '012345678911' }), 'decide-null-sub').expect(201);
  const firstId = first.body.data.id;
  await advanceToInterview(instance, admin, firstId);
  await saveAssessment(instance, admin, firstId, { ...assessmentInput(2, 2, { callAt: new Date(clockNow).toISOString(), outcome: 'PASSED' }), interviewNote: 'Ghi chú tạm' });
  await request(instance).post(`/api/v1/applications/${firstId}/decisions`).set(headers('decide-too-long'))
    .send({ expectedVersion: 2, action: 'REJECT', reason: 'Không phù hợp khung giờ', interviewNote: 'x'.repeat(2001) }).expect(422);
  await request(instance).post(`/api/v1/applications/${firstId}/decisions`).set(headers('decide-null-note'))
    .send({ expectedVersion: 2, action: 'REJECT', reason: 'Không phù hợp khung giờ', interviewNote: null }).expect(200);
  const firstDetail = await request(instance).get(`/api/v1/applications/${firstId}`).set('Cookie', admin.cookie).expect(200);
  expect(firstDetail.body.data).toMatchObject({ state: 'REJECTED', interviewNote: null });

  // Case 2: whitespace-only interviewNote normalizes to null instead of returning 422
  const second = await submit(instance, applicationBody({ email: 'decide-ws@example.test', phone: '0912345602', identityNumber: '012345678912' }), 'decide-ws-sub').expect(201);
  const secondId = second.body.data.id;
  await advanceToInterview(instance, admin, secondId);
  await saveAssessment(instance, admin, secondId, { ...assessmentInput(2, 2, { callAt: new Date(clockNow).toISOString(), outcome: 'PASSED' }), interviewNote: 'Ghi chú cũ' });
  await request(instance).post(`/api/v1/applications/${secondId}/decisions`).set(headers('decide-ws-note'))
    .send({ expectedVersion: 2, action: 'REJECT', reason: 'Chưa đáp ứng khu vực', interviewNote: '   \t\n  ' }).expect(200);
  const secondDetail = await request(instance).get(`/api/v1/applications/${secondId}`).set('Cookie', admin.cookie).expect(200);
  expect(secondDetail.body.data).toMatchObject({ state: 'REJECTED', interviewNote: null });
});

test('POST /decisions idempotency fingerprint distinguishes KEEP (omitted), CLEAR (null/blank), and SET interviewNote', async () => {
  const instance = app();
  const admin = await login('ADMIN');
  const headers = key => ({
    Cookie: admin.cookie, 'X-CSRF-Token': admin.csrf, Origin: 'http://127.0.0.1', Host: '127.0.0.1', 'Idempotency-Key': key
  });

  // 1. KEEP -> retry same payload (200 replayed) vs CLEAR null/blank (409) vs SET (409)
  const keepApp = await submit(instance, applicationBody({ email: 'decide-fp-keep@example.test', phone: '0912345611', identityNumber: '012345678921' }), 'decide-fp-keep-sub').expect(201);
  const keepId = keepApp.body.data.id;
  await advanceToInterview(instance, admin, keepId);
  await saveAssessment(instance, admin, keepId, { ...assessmentInput(2, 2, { callAt: new Date(clockNow).toISOString(), outcome: 'PASSED' }), interviewNote: 'Ghi chú giữ nguyên' });

  const keepPayload = { expectedVersion: 2, action: 'REJECT', reason: 'Không đạt tiêu chí khu vực' };
  const keepFirst = await request(instance).post(`/api/v1/applications/${keepId}/decisions`).set(headers('decide-fp-keep-key'))
    .send(keepPayload).expect(200);
  expect(keepFirst.body.data).toMatchObject({ state: 'REJECTED', replayed: false });

  const keepReplay = await request(instance).post(`/api/v1/applications/${keepId}/decisions`).set(headers('decide-fp-keep-key'))
    .send(keepPayload).expect(200);
  expect(keepReplay.body.data).toMatchObject({ state: 'REJECTED', version: keepFirst.body.data.version, replayed: true });

  const keepToClear = await request(instance).post(`/api/v1/applications/${keepId}/decisions`).set(headers('decide-fp-keep-key'))
    .send({ ...keepPayload, interviewNote: null }).expect(409);
  expect(keepToClear.body.error.code).toBe('IDEMPOTENCY_CONFLICT');

  const keepToBlank = await request(instance).post(`/api/v1/applications/${keepId}/decisions`).set(headers('decide-fp-keep-key'))
    .send({ ...keepPayload, interviewNote: '   ' }).expect(409);
  expect(keepToBlank.body.error.code).toBe('IDEMPOTENCY_CONFLICT');

  const keepToSet = await request(instance).post(`/api/v1/applications/${keepId}/decisions`).set(headers('decide-fp-keep-key'))
    .send({ ...keepPayload, interviewNote: 'Ghi chú giữ nguyên' }).expect(409);
  expect(keepToSet.body.error.code).toBe('IDEMPOTENCY_CONFLICT');

  const keepDetail = await request(instance).get(`/api/v1/applications/${keepId}`).set('Cookie', admin.cookie).expect(200);
  expect(keepDetail.body.data).toMatchObject({ state: 'REJECTED', interviewNote: 'Ghi chú giữ nguyên' });

  // 2. CLEAR (null) -> retry same payload (200 replayed) vs KEEP omitted (409)
  const clearApp = await submit(instance, applicationBody({ email: 'decide-fp-clear@example.test', phone: '0912345612', identityNumber: '012345678922' }), 'decide-fp-clear-sub').expect(201);
  const clearId = clearApp.body.data.id;
  await advanceToInterview(instance, admin, clearId);
  await saveAssessment(instance, admin, clearId, { ...assessmentInput(2, 2, { callAt: new Date(clockNow).toISOString(), outcome: 'PASSED' }), interviewNote: 'Ghi chú sẽ xoá' });

  const clearPayload = { expectedVersion: 2, action: 'REJECT', reason: 'Không đạt tiêu chí khu vực', interviewNote: null };
  const clearFirst = await request(instance).post(`/api/v1/applications/${clearId}/decisions`).set(headers('decide-fp-clear-key'))
    .send(clearPayload).expect(200);
  expect(clearFirst.body.data).toMatchObject({ state: 'REJECTED', replayed: false });

  const clearReplay = await request(instance).post(`/api/v1/applications/${clearId}/decisions`).set(headers('decide-fp-clear-key'))
    .send(clearPayload).expect(200);
  expect(clearReplay.body.data).toMatchObject({ state: 'REJECTED', version: clearFirst.body.data.version, replayed: true });

  const clearToKeep = await request(instance).post(`/api/v1/applications/${clearId}/decisions`).set(headers('decide-fp-clear-key'))
    .send({ expectedVersion: 2, action: 'REJECT', reason: 'Không đạt tiêu chí khu vực' }).expect(409);
  expect(clearToKeep.body.error.code).toBe('IDEMPOTENCY_CONFLICT');

  const clearDetail = await request(instance).get(`/api/v1/applications/${clearId}`).set('Cookie', admin.cookie).expect(200);
  expect(clearDetail.body.data).toMatchObject({ state: 'REJECTED', interviewNote: null });

  // 3. SET -> retry same text (200 replayed) vs different text (409) vs KEEP/CLEAR (409)
  const setApp = await submit(instance, applicationBody({ email: 'decide-fp-set@example.test', phone: '0912345613', identityNumber: '012345678923' }), 'decide-fp-set-sub').expect(201);
  const setId = setApp.body.data.id;
  await advanceToInterview(instance, admin, setId);

  const setPayload = { expectedVersion: 2, action: 'REJECT', reason: 'Cần bổ sung kinh nghiệm', interviewNote: 'Ghi chú quyết định A' };
  const setFirst = await request(instance).post(`/api/v1/applications/${setId}/decisions`).set(headers('decide-fp-set-key'))
    .send(setPayload).expect(200);
  expect(setFirst.body.data).toMatchObject({ state: 'REJECTED', replayed: false });

  const setReplay = await request(instance).post(`/api/v1/applications/${setId}/decisions`).set(headers('decide-fp-set-key'))
    .send({ ...setPayload, interviewNote: '  Ghi chú quyết định A  ' }).expect(200);
  expect(setReplay.body.data).toMatchObject({ state: 'REJECTED', version: setFirst.body.data.version, replayed: true });

  const setDifferent = await request(instance).post(`/api/v1/applications/${setId}/decisions`).set(headers('decide-fp-set-key'))
    .send({ ...setPayload, interviewNote: 'Ghi chú quyết định B' }).expect(409);
  expect(setDifferent.body.error.code).toBe('IDEMPOTENCY_CONFLICT');

  const setToKeep = await request(instance).post(`/api/v1/applications/${setId}/decisions`).set(headers('decide-fp-set-key'))
    .send({ expectedVersion: 2, action: 'REJECT', reason: 'Cần bổ sung kinh nghiệm' }).expect(409);
  expect(setToKeep.body.error.code).toBe('IDEMPOTENCY_CONFLICT');

  const setToClear = await request(instance).post(`/api/v1/applications/${setId}/decisions`).set(headers('decide-fp-set-key'))
    .send({ ...setPayload, interviewNote: null }).expect(409);
  expect(setToClear.body.error.code).toBe('IDEMPOTENCY_CONFLICT');

  const setDetail = await request(instance).get(`/api/v1/applications/${setId}`).set('Cookie', admin.cookie).expect(200);
  expect(setDetail.body.data).toMatchObject({ state: 'REJECTED', interviewNote: 'Ghi chú quyết định A' });
});
