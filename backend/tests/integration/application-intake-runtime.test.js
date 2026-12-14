import { createHmac } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { employmentTerms } from '../fixtures/employment-terms.js';
import { assessmentInput } from '../fixtures/application-assessment.js';
import { afterAll, beforeAll, beforeEach, expect, jest, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import request from 'supertest';
import sharp from 'sharp';
import mongoose from 'mongoose';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/environment.js';
import { connectDatabase } from '../../src/config/database.js';
import { userModel } from '../../src/models/user.model.js';
import { publicPolicyVersionModel } from '../../src/models/public-policy-version.model.js';
import { sitterApplicationModels } from '../../src/models/sitter-application.model.js';
import { createContactCrypto } from '../../src/services/contact-crypto.service.js';
import { identityModels } from '../../src/models/identity.model.js';
import { privateImageModels, applicantDocumentModels } from '../../src/models/private-image.model.js';
import { createSessionService } from '../../src/services/session.service.js';
import { createEmailDelivery } from '../../src/services/email-delivery.service.js';
import { sitterApplicationModule } from '../../src/routes/sitter-application.routes.js';

const env = { NODE_ENV: 'test', AUTH_ENABLED: 'true', RATE_LIMIT_MAX: '1000',
  OTP_HMAC_SECRET: 'a'.repeat(32), SESSION_TOKEN_SECRET: 'b'.repeat(32), SESSION_CSRF_SECRET: 'c'.repeat(32),
  CONTACT_LOOKUP_SECRET: 'd'.repeat(32), CONTACT_ENCRYPTION_KEY: 'e'.repeat(32), R2_ENABLED: 'true',
  R2_ACCOUNT_ID: 'a'.repeat(32), R2_BUCKET: 'synthetic-private', R2_ACCESS_KEY_ID: 'b'.repeat(32), R2_SECRET_ACCESS_KEY: 'c'.repeat(64), SITTER_DOCUMENTS_ENABLED: 'true' };
const base = { Host: '127.0.0.1', Origin: 'http://127.0.0.1' };
const policyVersions = { terms: 'synthetic-v1', privacy: 'synthetic-v1' };
let replica, connection, app, sent, mailSent, png, writes, unavailable;
const documentSets = new Map();
let clockNow = Date.now() + 86400000;

async function register(email = 'applicant@example.test') {
  const agent = request.agent(app);
  const challenge = await agent.post('/api/v1/otp-challenges').set(base).send({ channel: 'EMAIL', contact: email, purpose: 'REGISTER' }).expect(202);
  const result = await agent.post('/api/v1/otp-verifications').set(base).send({
    channel: 'EMAIL', contact: email, purpose: 'REGISTER', challengeId: challenge.body.data.challengeId,
    code: sent.at(-1).code, displayName: 'Ứng viên kiểm thử', policyVersions,
    birthDate: '1996-04-12', gender: 'MALE', secondaryContact: { channel: 'PHONE', contact: '0987000001' }
  }).expect(200);
  return { agent, csrf: result.body.data.csrfToken, id: result.body.data.user.id, email, cookie: result.headers['set-cookie'][0].split(';')[0] };
}
async function upload(owner, key = 'synthetic-image-key-0001', status = 201) {
  const response = await owner.agent.post('/api/v1/applicant-documents').set({ ...base, 'X-CSRF-Token': owner.csrf,
    'Idempotency-Key': key, 'Content-Type': 'image/png' }).send(png).expect(status);
  const id = response.body.data.id;
  if (!documentSets.has(id)) {
    const ids = [id];
    for (const suffix of ['back','portrait']) {
      const result = await owner.agent.post('/api/v1/applicant-documents').set({ ...base, 'X-CSRF-Token': owner.csrf,
        'Idempotency-Key': key + '-' + suffix, 'Content-Type': 'image/png' }).send(png).expect(201);
      ids.push(result.body.data.id);
    }
    documentSets.set(id, ids);
  }
  return id;
}
function application(owner, documentId) {
  return { displayName: 'Ứng viên kiểm thử', contactChannel: 'EMAIL', contactValue: owner.email,
    dateOfBirth: '1998-04-12', gender: 'Nữ', residence: 'Cầu Giấy, Hà Nội', identityNumber: 'TEST12345678',
    identityIssuedOn: '2020-04-12', identityIssuedBy: 'Cơ quan kiểm thử', experience: 'Kinh nghiệm chăm sóc chó mèo tại nhà.',
    policyVersions, requestedServices: ['Dắt chó đi dạo'], workAreas: ['Khu vực kiểm thử, Hà Nội'],
    documents: (documentSets.get(documentId) ?? [documentId, 'b'.repeat(64), 'c'.repeat(64)]).map((id,index)=>({documentId:id,storageRef:id,documentType:['IDENTITY_FRONT','IDENTITY_BACK','PORTRAIT'][index]})) };
}
function submit(owner, body, key = 'synthetic-application-command-01') {
  return owner.agent.post('/api/v1/applications').set({ ...base, 'X-CSRF-Token': owner.csrf, 'Idempotency-Key': key }).send(body);
}
beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  env.MONGO_URI = replica.getUri(); env.MONGO_DB = 'pwc_intake_runtime_test';
  connection = await connectDatabase(loadConfig(env));
  const objects = new Map();
  const email = createEmailDelivery({ from: 'noreply@example.test', clock: () => clockNow,
    createAttempt: () => ({ sendMail: async mail => { mailSent.push(mail); return { accepted: [mail.to], rejected: [] }; }, close() {} }) });
  // Retain regression coverage for already-owned historical applications. The
  // default Guest runtime is exercised separately in application-guest-runtime.
  app = createApp({ config: loadConfig(env), connection, lifecycle: { draining: false }, env, clock: () => clockNow,
    moduleFactories: [context => sitterApplicationModule({ ...context, authenticatedSubmission: true, uploadsAvailable: true })], portOverrides: {
    contactDelivery: { send: async command => { const result = await email.send(command); if (result.status === 'ACCEPTED') sent.push(command); return result; } },
    applicantDocuments: {
      upload: async ({ storageRef, body, contentType }) => { if (unavailable) throw new Error('synthetic unavailable'); writes++; objects.set(storageRef, { body, contentType }); },
      read: async ({ storageRef }) => objects.get(storageRef),
      createReadCapability: async () => ({ url: 'https://private.example.test/short-lived', expiresAt: new Date(Date.now() + 60000).toISOString() })
    }
  } });
  await Promise.all(Object.values(connection.models).map(model => model.syncIndexes()));
  png = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#dcf2e8' } }).png().toBuffer();
}, 600000);
beforeEach(async () => {
  await Promise.all(Object.values(connection.models).map(model => model.deleteMany({})));
  documentSets.clear();
  sent = []; mailSent = []; writes = 0; unavailable = false; clockNow = Date.now() + 86400000;
  await publicPolicyVersionModel(connection).create(['terms', 'privacy'].map(slug => ({
    slug, versionId: 'synthetic-v1', title: 'Synthetic policy', purpose: 'Test fixture only', sourceRef: 'synthetic-test',
    contentHash: 'synthetic-content-hash', sections: [{ heading: 'Synthetic', paragraphs: ['Test only'] }], status: 'APPROVED',
    approvedBy: 'Synthetic fixture', approvedAt: new Date('2020-01-01'), effectiveAt: new Date('2020-01-01')
  })));
});
afterAll(async () => { await connection?.close(); await replica?.stop(); }, 30000);


test('public phone tracking uses eOTP with a bounded deadline and the same response window for unknown codes', async () => {
  const phone = '+84901888484';
  const applicationCode = 'synthetic-phone-tracking-code';
  const unknownCode = 'synthetic-unknown-tracking-code';
  const config = loadConfig(env);
  const crypto = createContactCrypto({ lookupSecret: env.CONTACT_LOOKUP_SECRET,
    encryptionKey: env.CONTACT_ENCRYPTION_KEY });
  const { SitterApplication } = sitterApplicationModels(connection);
  // Historical PHONE applications can already exist in the catalogue.
  await SitterApplication.collection.insertOne({ contactChannel: 'PHONE', contactCiphertext: crypto.encrypt(phone),
    trackingCodeDigest: createHmac('sha256', env.CONTACT_LOOKUP_SECRET).update('application-tracking\0' + applicationCode).digest('hex'),
    state: 'PENDING', createdAt: new Date() });
  const upstreamId = 'a3'.repeat(16);
  const phoneOtp = {
    send: jest.fn(async () => ({ status: 'ACCEPTED', requestId: upstreamId, expiresInSeconds: 60 })),
    verify: jest.fn(async () => 'VERIFIED'),
  };
  const candidate = createApp({ config, connection, lifecycle: { draining: false }, env, clock: () => clockNow,
    portOverrides: { contactDelivery: { phoneOtp, send: jest.fn() } } });
  const measure = async operation => {
    const start = performance.now();
    const result = await operation;
    expect(performance.now() - start).toBeGreaterThanOrEqual(4250);
    return result;
  };
  const begin = code => measure(request(candidate).post('/api/v1/application-status/challenges')
    .set(base).send({ applicationCode: code }).expect(202));
  const [known, unknown] = await Promise.all([begin(applicationCode), begin(unknownCode)]);
  expect(known.body.data).toMatchObject({ expiresInSeconds: 300, resendAfterSeconds: 60 });
  expect(unknown.body.data).toMatchObject({ expiresInSeconds: 300, resendAfterSeconds: 60 });
  expect(phoneOtp.send).toHaveBeenCalledTimes(1);
  expect(phoneOtp.send).toHaveBeenCalledWith({ phone, deadline: expect.objectContaining({ aborted: true }) });
  const verify = (code, challenge, httpStatus) => measure(request(candidate).post('/api/v1/application-status/verify')
    .set(base).send({ applicationCode: code, challengeId: challenge.body.data.challengeId, code: '456789' }).expect(httpStatus));
  const [verified] = await Promise.all([verify(applicationCode, known, 200), verify(unknownCode, unknown, 401)]);
  expect(verified.body.data.state).toBe('PENDING');
  expect(phoneOtp.verify).toHaveBeenCalledTimes(1);
  expect(phoneOtp.verify).toHaveBeenCalledWith({ code: '456789', requestId: upstreamId, phone,
    deadline: expect.objectContaining({ aborted: true }) });
}, 20000);

test('registration → private upload → application → scoped OTP status → approval → same-account sitter login', async () => {
  const owner = await register();
  const intake = await owner.agent.get('/api/v1/applications/intake').set(base).expect(200);
  expect(intake.body.data).toMatchObject({ contactValue: owner.email, uploadsAvailable: true, application: null });
  const documentId = await upload(owner);
  await upload(owner, 'synthetic-image-key-0001', 200);
  expect(writes).toBe(3);
  const body = application(owner, documentId);
  body.employmentType = 'FULL_TIME';
  const created = await submit(owner, body).expect(201);
  expect(created.body.data.state).toBe('PENDING');
  expect(JSON.stringify(created.body)).not.toMatch(/TEST12345678|1998-04-12|Cầu Giấy|Cơ quan kiểm thử|private-images/);
  await submit(owner, body).expect(200);
  const { SitterApplication } = sitterApplicationModels(connection);
  expect(await SitterApplication.countDocuments()).toBe(1);
  const stored = await SitterApplication.findById(created.body.data.id).lean();
  expect(stored.applicantParticularsCiphertext).toBeUndefined();
  const privateStored=await SitterApplication.findById(stored._id).select('+applicantParticularsCiphertext').lean();
  expect(privateStored.applicantParticularsCiphertext).toBeTruthy();
  expect(JSON.stringify(privateStored)).not.toMatch(/TEST12345678|1998-04-12|Cầu Giấy|Cơ quan kiểm thử/);
  // Original authenticated replay can restore only a matching omitted snapshot.
  await SitterApplication.updateOne({_id:stored._id},{$unset:{applicantParticularsCiphertext:''}});
  await submit(owner,{...body,dateOfBirth:'1997-04-12'}).expect(409);
  expect((await SitterApplication.findById(stored._id).select('+applicantParticularsCiphertext').lean()).applicantParticularsCiphertext).toBeUndefined();
  await submit(owner,body).expect(200);
  expect((await SitterApplication.findById(stored._id).select('+applicantParticularsCiphertext').lean()).applicantParticularsCiphertext).toBeTruthy();
  expect(stored.policyConsents.map(receipt => receipt.slug).sort()).toEqual(['privacy', 'terms']);
  expect(stored.policyConsents.every(receipt => receipt.versionId === 'synthetic-v1')).toBe(true);
  expect((await userModel(connection).findById(owner.id)).roles).toEqual(['CUSTOMER']);
  const reopened = await owner.agent.get('/api/v1/applications/intake').expect(200);
  expect(reopened.body.data.application.applicationCode).toBe(created.body.data.applicationCode);
  const applicationCode = created.body.data.applicationCode;
  const statusChallenge = await request(app).post('/api/v1/application-status/challenges').set(base).send({ applicationCode }).expect(202);
  const statusCode = sent.at(-1).code;
  expect(mailSent.at(-1).text).toContain('APPLICATION_STATUS');
  expect(mailSent.at(-1).text).toContain(statusCode);
  await request(app).post('/api/v1/application-status/verify').set(base).send({ applicationCode,
    challengeId: statusChallenge.body.data.challengeId, code: statusCode }).expect(200).expect(res => expect(res.body.data.state).toBe('PENDING'));
  const admin = await userModel(connection).create({ displayName: 'Synthetic Admin', roles: ['ADMIN'], state: 'ACTIVE', authEpoch: 0, version: 0, synthetic: false });
  const sessions = createSessionService({ connection, clock: () => clockNow, tokenSecret: env.SESSION_TOKEN_SECRET, csrfSecret: env.SESSION_CSRF_SECRET });
  let adminSession;
  await connection.transaction(async mongoSession => { adminSession = await sessions.issueInTransaction(admin, mongoSession); });
  const adminHeaders = { ...base, Cookie: `pwc_session=${adminSession.token}`, 'X-CSRF-Token': adminSession.csrfToken };
  await request(app).get(`/api/v1/applications/${created.body.data.id}`).set(adminHeaders).expect(200)
    .expect(res => expect(res.body.data.employmentType).toBe('FULL_TIME'));
  await request(app).get(`/api/v1/applications/${created.body.data.id}/documents/${documentId}`).set(adminHeaders).expect(200)
    .expect(res => { expect(res.headers.location).toBeUndefined(); expect(res.body.equals(png)).toBe(true); });
  await request(app).post(`/api/v1/applications/${created.body.data.id}/decisions`).set({ ...adminHeaders, 'Idempotency-Key': 'synthetic-premature-decision' })
    .send({ action: 'APPROVE', expectedVersion: 0, reason: 'Synthetic premature decision' }).expect(409)
    .expect(res => expect(res.body.error.code).toBe('APPLICATION_STAGE_REQUIRED'));
  for (const [stage, expectedVersion] of [['review', 0], ['interview', 1]]) {
    if (stage === 'interview') await request(app).patch(`/api/v1/applications/${created.body.data.id}/assessment`).set(adminHeaders)
      .set('Idempotency-Key', 'synthetic-review-assessment').send(assessmentInput(1, 0)).expect(200);
    await request(app).post(`/api/v1/applications/${created.body.data.id}/${stage}`).set(adminHeaders)
      .set('Idempotency-Key', `synthetic-stage-${stage}`).send({ expectedVersion }).expect(200);
  }
  const contractRoot=`/api/v1/applications/${created.body.data.id}/employment-contract`, signedOn=new Date(clockNow+7*3600000).toISOString().slice(0,10);
  const defaults=await request(app).get(contractRoot).set(adminHeaders).expect(200);
  expect(defaults.headers['cache-control']).toContain('no-store');
  expect(defaults.body.data.prefill.terms).toMatchObject({identityNumber:body.identityNumber,dateOfBirth:body.dateOfBirth,
    gender:body.gender,residence:body.residence,identityIssuedOn:body.identityIssuedOn,identityIssuedBy:body.identityIssuedBy,employeeEmail:owner.email});
  await owner.agent.get(contractRoot).expect(403);
  await request(app).get(contractRoot).expect(401);

  const effectiveOn=new Date(clockNow+86400000+7*3600000).toISOString().slice(0,10);
  const invalidGender=await request(app).post(contractRoot).set({...adminHeaders,'Idempotency-Key':'synthetic-intake-contract'}).send({applicationVersion:2,expectedRevision:0,
    terms:employmentTerms({gender:'Name',identityNumber:'TEST12345678',plannedSigningOn:signedOn,effectiveOn})}).expect(422);
  expect(invalidGender.body.error).toMatchObject({code:'VALIDATION_FAILED',fields:{gender:'INVALID_GENDER'}});
  expect((await request(app).get(contractRoot).set(adminHeaders).expect(200)).body.data.current).toBeNull();
  const contract=(await request(app).post(contractRoot).set({...adminHeaders,'Idempotency-Key':'synthetic-intake-contract'}).send({applicationVersion:2,expectedRevision:0,
    terms:employmentTerms({employeeName:'Ứng viên kiểm thử',identityNumber:'TEST12345678',plannedSigningOn:signedOn,effectiveOn})}).expect(201)).body.data;
  await request(app).post(`${contractRoot}/${contract.id}/decisions`).set({...adminHeaders,'Idempotency-Key':'synthetic-intake-issue'}).send({action:'ISSUE',termsHash:contract.termsHash}).expect(200);
  await request(app).post(`${contractRoot}/${contract.id}/decisions`).set({...adminHeaders,'Idempotency-Key':'synthetic-intake-sign'}).send({action:'SIGN',termsHash:contract.termsHash,signedOn,archiveReference:'Synthetic physical archive',bothPartiesSigned:true}).expect(200);
  await request(app).patch(`/api/v1/applications/${created.body.data.id}/assessment`).set(adminHeaders)
    .set('Idempotency-Key', 'synthetic-passed-interview').send(assessmentInput(2, 1, {
      callAt: new Date(clockNow).toISOString(), outcome: 'PASSED'
    })).expect(200);
  await request(app).post(`/api/v1/applications/${created.body.data.id}/decisions`).set({ ...adminHeaders, 'Idempotency-Key': 'synthetic-approve-0001' })
    .send({ action: 'APPROVE', expectedVersion: 2, reason: 'Synthetic review completed' }).expect(200)
    .expect(res => expect(res.body.data.userId).toBe(owner.id));
  const reviewed = await request(app).get(`/api/v1/applications/${created.body.data.id}`).set(adminHeaders).expect(200);
  expect(reviewed.body.data.timeline.map(row => row.state)).toEqual(['PENDING', 'UNDER_REVIEW', 'INTERVIEW', 'APPROVED']);
  expect(reviewed.body.data.emailNotifications.map(row => row.state)).toEqual(['PENDING', 'UNDER_REVIEW', 'INTERVIEW', 'APPROVED']);
  expect(reviewed.body.data.emailNotifications.every(row => row.deliveryState === 'PENDING')).toBe(true);
  expect(JSON.stringify(reviewed.body.data.emailNotifications)).not.toMatch(/contactCiphertext|operationId|@/);
  expect(await userModel(connection).countDocuments()).toBe(2);
  await owner.agent.get('/api/v1/me').expect(401);
  clockNow += 61000; // Respect the real resend cooldown before the new login.
  const challenge = await owner.agent.post('/api/v1/otp-challenges').set(base).send({ channel: 'EMAIL', contact: owner.email, purpose: 'LOGIN' }).expect(202);
  await owner.agent.post('/api/v1/sessions').set(base).send({ channel: 'EMAIL', contact: owner.email, purpose: 'LOGIN', challengeId: challenge.body.data.challengeId, code: sent.at(-1).code }).expect(200)
    .expect(res => { expect(res.body.data.user.id).toBe(owner.id); expect(res.body.data.user.roles).toEqual(['PET_SITTER']); });
});

test('guest/CSRF/contact/foreign-file/underage/tampered-file checks prevent submission', async () => {
  await request(app).get('/api/v1/applications/intake').expect(401);
  await request(app).post('/api/v1/applications').set(base).send({}).expect(401);
  const owner = await register();
  await owner.agent.post('/api/v1/applications').set(base).send({}).expect(403);
  const documentId = await upload(owner);
  await submit(owner, application(owner, documentId)).set('Origin', 'https://untrusted.example.test').expect(403);
  await submit(owner, { ...application(owner, documentId), dateOfBirth: '2020-01-01' }).expect(422);
  await submit(owner, { ...application(owner, documentId), contactValue: 'unverified@example.test' }).expect(403);
  const other = await register('other@example.test');
  await submit(other, application(other, documentId), 'synthetic-other-application-01').expect(403);
  await owner.agent.post('/api/v1/applicant-documents').set({ ...base, 'X-CSRF-Token': owner.csrf,
    'Idempotency-Key': 'synthetic-bad-image-0001', 'Content-Type': 'image/png' }).send(Buffer.from('not an image')).expect(422);
  expect(await sitterApplicationModels(connection).SitterApplication.countDocuments()).toBe(0);
});

test('provider failure keeps the durable upload key retryable and never creates an application', async () => {
  const owner = await register();
  unavailable = true;
  const headers = { ...base, 'X-CSRF-Token': owner.csrf, 'Idempotency-Key': 'synthetic-image-retry-01', 'Content-Type': 'image/png' };
  await owner.agent.post('/api/v1/applicant-documents').set(headers).send(png).expect(503);
  expect(await sitterApplicationModels(connection).SitterApplication.countDocuments()).toBe(0);
  unavailable = false;
  const response = await owner.agent.post('/api/v1/applicant-documents').set(headers).send(png).expect(201);
  expect(response.body.data.state).toBe('READY');
});


test('missing or unapproved policy consent blocks application persistence', async () => {
  const owner = await register();
  const documentId = await upload(owner);
  await submit(owner, { ...application(owner, documentId), policyVersions: undefined }).expect(409);
  await submit(owner, { ...application(owner, documentId), policyVersions: { terms: 'unapproved', privacy: 'synthetic-v1' } }).expect(409);
  expect(await sitterApplicationModels(connection).SitterApplication.countDocuments()).toBe(0);
});


async function anotherVerifiedEmail(owner, email) {
  const crypto = createContactCrypto({ lookupSecret: env.CONTACT_LOOKUP_SECRET, encryptionKey: env.CONTACT_ENCRYPTION_KEY });
  const canonical = crypto.lookup('EMAIL', email);
  await identityModels(connection).Contact.create({ userId: owner.id, channel: 'EMAIL', state: 'VERIFIED',
    verifiedAt: new Date(clockNow), lookupKey: canonical.lookupKey, canonicalCiphertext: crypto.encrypt(canonical.canonicalValue) });
  return { ...owner, email };
}

test('verified applicant gets pending details only for an application they own', async () => {
  const owner = await register();
  const original = application(owner, await upload(owner));
  await submit(owner, original).expect(201);
  const ownConflict = await submit(owner, original, 'synthetic-pending-owned').expect(409);
  expect(ownConflict.body.error).toMatchObject({ code: 'APPLICATION_ALREADY_PENDING', conflictField: 'email' });

  const other = await register('different-applicant@example.test');
  const otherBody = application(other, await upload(other));
  const foreignConflict = await submit(other, otherBody, 'synthetic-pending-foreign').expect(409);
  expect(foreignConflict.body.error).toEqual({
    code: 'APPLICATION_SUBMISSION_UNAVAILABLE', message: 'An application cannot be submitted at this time'
  });
});

test('owner cooldown survives verified email and identity changes after rejection', async () => {
  const owner = await register();
  const documentId = await upload(owner);
  const created = await submit(owner, application(owner, documentId)).expect(201);
  const admin = await userModel(connection).create({ displayName: 'Synthetic Admin', roles: ['ADMIN'], state: 'ACTIVE', authEpoch: 0, version: 0, synthetic: false });
  const sessions = createSessionService({ connection, clock: () => clockNow, tokenSecret: env.SESSION_TOKEN_SECRET, csrfSecret: env.SESSION_CSRF_SECRET });
  let issued;
  await connection.transaction(async session => { issued = await sessions.issueInTransaction(admin, session); });
  const adminHeaders = { ...base, Cookie: `pwc_session=${issued.token}`, 'X-CSRF-Token': issued.csrfToken };
  for (const [stage, expectedVersion] of [['review', 0], ['interview', 1]]) {
    if (stage === 'interview') await request(app).patch(`/api/v1/applications/${created.body.data.id}/assessment`).set(adminHeaders)
      .set('Idempotency-Key', 'synthetic-owner-assessment').send(assessmentInput(1, 0)).expect(200);
    await request(app).post(`/api/v1/applications/${created.body.data.id}/${stage}`).set(adminHeaders)
      .set('Idempotency-Key', `synthetic-stage-${stage}`).send({ expectedVersion }).expect(200);
  }
  await request(app).post(`/api/v1/applications/${created.body.data.id}/decisions`).set({ ...base, Cookie: `pwc_session=${issued.token}`,
    'X-CSRF-Token': issued.csrfToken, 'Idempotency-Key': 'synthetic-reject-owner-01' }).send({ action: 'REJECT', expectedVersion: 2, reason: 'Synthetic rejected application' }).expect(200);
  const changed = await anotherVerifiedEmail(owner, 'changed@example.test');
  await identityModels(connection).Contact.updateOne({ userId: owner.id, channel: 'EMAIL', lookupKey: createContactCrypto({
    lookupSecret: env.CONTACT_LOOKUP_SECRET, encryptionKey: env.CONTACT_ENCRYPTION_KEY }).lookup('EMAIL', owner.email).lookupKey }, { $set: { state: 'REPLACED' } });
  await submit(changed, { ...application(changed, documentId), identityNumber: 'DIFFERENT12345' }, 'synthetic-reapply-owner-01').expect(409)
    .expect(res => expect(res.body.error).toMatchObject({
      code: 'REAPPLY_NOT_AVAILABLE', reapplyAt: new Date(clockNow + 30 * 86400000).toISOString()
    }));
  expect(await sitterApplicationModels(connection).SitterApplication.countDocuments()).toBe(1);
});

test('a transient failure after application writes retries without losing the submission or duplicating mail', async () => {
  const owner = await register();
  const documentId = await upload(owner);
  const transaction = connection.transaction.bind(connection);
  let attempts = 0;
  const retry = jest.spyOn(connection, 'transaction').mockImplementation((callback, options) =>
    transaction(async session => {
      const result = await callback(session);
      if (++attempts === 1) {
        const error = new mongoose.mongo.MongoServerError({ message: 'Synthetic transaction retry', code: 112 });
        error.addErrorLabel('TransientTransactionError');
        throw error;
      }
      return result;
    }, options));
  try { await submit(owner, application(owner, documentId)).expect(201); }
  finally { retry.mockRestore(); }
  expect(attempts).toBe(2);
  const { SitterApplication, SitterApplicationAudit, ApplicationMail } = sitterApplicationModels(connection);
  expect(await SitterApplication.countDocuments()).toBe(1);
  expect(await SitterApplicationAudit.countDocuments({ action: 'APPLICATION_SUBMITTED' })).toBe(1);
  expect(await ApplicationMail.countDocuments()).toBe(1);
});

test('concurrent commands with distinct verified emails and identities create at most one pending application per owner', async () => {
  const owner = await register();
  const second = await anotherVerifiedEmail(owner, 'second@example.test');
  const documentId = await upload(owner);
  const failures = [];
  const transaction = connection.transaction.bind(connection);
  const capture = jest.spyOn(connection, 'transaction').mockImplementation(async (...args) => {
    try { return await transaction(...args); }
    catch (error) { failures.push({ name: error.name, code: error.code, message: error.message }); throw error; }
  });
  let results;
  try {
    results = await Promise.all([submit(owner, application(owner, documentId), 'concurrent-owner-command-01'),
      submit(second, { ...application(second, documentId), identityNumber: 'SECOND12345678' }, 'concurrent-owner-command-02')]);
  } finally { capture.mockRestore(); }
  const statuses = results.map(result => result.status).sort();
  expect(statuses.includes(500) ? { statuses, failures } : statuses).toEqual([201, 409]);
  expect(await sitterApplicationModels(connection).SitterApplication.countDocuments()).toBe(1);
});

test('owned photo IDs cannot be submitted as applicant documents', async () => {
  const owner = await register();
  const id = 'e'.repeat(64);
  await privateImageModels(connection).PrivateImage.create({ _id: id, ownerId: owner.id, state: 'READY', inputDigest: 'f'.repeat(64), storageRef: `private-images/${id}` });
  await submit(owner, application(owner, id)).expect(403);
  expect(await applicantDocumentModels(connection).PrivateImage.countDocuments()).toBe(0);
});

test('photo R2 enabled with document flag off does not expose upload or enable intake', async () => {
  const owner = await register();
  const envWithoutDocuments = { ...env, SITTER_DOCUMENTS_ENABLED: 'false' };
  const disabled = createApp({ config: loadConfig(envWithoutDocuments), connection, lifecycle: { draining: false }, env: envWithoutDocuments, clock: () => clockNow });
  await request(disabled).get('/api/v1/applications/intake').set({ ...base, Cookie: owner.cookie }).expect(200)
    .expect(res => expect(res.body.data.uploadsAvailable).toBe(false));
  await request(disabled).post('/api/v1/applicant-documents').set({ ...base, Cookie: owner.cookie }).send({}).expect(404);
});

test('owner intake exposes rejection and server cooldown boundary, excludes internal notes and other owners', async () => {
  const owner = await register();
  const other = await register('unrelated@example.test');
  const documentId = await upload(owner);
  const created = await submit(owner, application(owner, documentId)).expect(201);
  const { SitterApplication } = sitterApplicationModels(connection);
  const reapplyAt = new Date(clockNow + 60000);
  await SitterApplication.updateOne({ _id: created.body.data.id }, { $set: { state: 'REJECTED',
    rejectedAt: new Date(clockNow - 30 * 86400000 + 60000), reapplyAt,
    decisionReason: 'Cần bổ sung kinh nghiệm.', interviewNote: 'Synthetic private internal note' },
    $unset: { activePendingOwnerUserId: 1, activePendingContactKey: 1, activePendingIdentityKey: 1 } });
  const read = () => owner.agent.get('/api/v1/applications/intake').set(base).expect(200);
  const before = await read();
  expect(before.headers['cache-control']).toContain('no-store');
  expect(before.body.data.application).toMatchObject({ state: 'REJECTED', canReapply: false,
    rejectionReason: 'Cần bổ sung kinh nghiệm.', reapplyAt: reapplyAt.toISOString(), applicationCode: created.body.data.applicationCode });
  expect(JSON.stringify(before.body)).not.toMatch(/interviewNote|Synthetic private|TEST12345678|1998-04-12|storageRef/);
  await other.agent.get('/api/v1/applications/intake').expect(200)
    .expect(res => expect(res.body.data.application).toBeNull());
  clockNow = reapplyAt.getTime();
  expect((await read()).body.data.application.canReapply).toBe(true);
  const resubmitted = await submit(owner, application(owner, documentId), 'synthetic-after-cooldown-01').expect(201);
  expect(resubmitted.body.data.applicationCode).not.toBe(created.body.data.applicationCode);
  const latest = (await read()).body.data.application;
  expect(latest).toMatchObject({ state: 'PENDING', canReapply: false, rejectionReason: null,
    applicationCode: resubmitted.body.data.applicationCode });
});

test('an applicant can save a pending application with a blank or omitted residence', async () => {
  const owner = await register();
  const body = application(owner, await upload(owner));
  body.residence = '';
  const created = await submit(owner, body).expect(201);
  const update = { ...body, applicationId: created.body.data.id, expectedVersion: 0, employmentType: 'PART_TIME' };
  delete update.contactChannel;
  delete update.contactValue;
  delete update.policyVersions;
  const save = input => owner.agent.post('/api/v1/applications/me/updates')
    .set({ ...base, 'X-CSRF-Token': owner.csrf, 'Idempotency-Key': 'edit-residence-' + input.expectedVersion }).send(input);
  await save({ ...update, residence: 'Hà\nNội' }).expect(422);
  await save(update).expect(200);
  await save({ ...update, expectedVersion: 1, residence: 'Hà Nội' }).expect(200);
  delete update.residence;
  await save({ ...update, expectedVersion: 2 }).expect(200);
  const mine = await owner.agent.get('/api/v1/applications/me').expect(200);
  expect(mine.body.data.application).toMatchObject({ state: 'PENDING', version: 3, residence: '' });
});

test('signed-in applicants read directly, edit pending information once and cannot cross ownership or race a reviewer',async()=>{
  const owner=await register('owner-self@example.test'),other=await register('other-self@example.test');
  const doc=await upload(owner),body=application(owner,doc);body.employmentType='PART_TIME';
  delete body.displayName; body.familyAndMiddleName='Nguyễn Văn'; body.givenName='An';
  const created=await submit(owner,body).expect(201),id=created.body.data.id;
  const mine=await owner.agent.get('/api/v1/applications/me').expect(200);
  expect(mine.headers['cache-control']).toContain('no-store');expect(mine.body.data.application).toMatchObject({id,state:'PENDING',canEdit:true,dateOfBirth:body.dateOfBirth,identityNumber:body.identityNumber});
  expect(JSON.stringify(mine.body)).not.toMatch(/storageRef|interviewNote|LookupKey|Ciphertext/);
  expect((await other.agent.get('/api/v1/applications/me').expect(200)).body.data.application).toBeNull();
  await connection.collection('sitterapplications').updateOne({_id:new mongoose.Types.ObjectId(id)},{$set:{ownerUserId:null}});
  expect((await owner.agent.get('/api/v1/applications/me').expect(200)).body.data.application.id).toBe(id);
  expect((await other.agent.get('/api/v1/applications/me').expect(200)).body.data.application).toBeNull();
  await connection.collection('sitterapplications').updateOne({_id:new mongoose.Types.ObjectId(id)},{$set:{ownerUserId:new mongoose.Types.ObjectId(owner.id),interviewNote:'Synthetic internal note'}});
  expect(JSON.stringify((await owner.agent.get('/api/v1/applications/me')).body)).not.toContain('Synthetic internal note');

  await request(app).get('/api/v1/applications/me').expect(401);
  const update={applicationId:id,expectedVersion:0,displayName:'Ứng viên đã cập nhật',dateOfBirth:body.dateOfBirth,gender:body.gender,
    residence:'Ba Đình, Hà Nội',identityNumber:body.identityNumber,identityIssuedOn:body.identityIssuedOn,identityIssuedBy:body.identityIssuedBy,
    employmentType:'FULL_TIME',experience:'Kinh nghiệm đã được cập nhật đầy đủ.',requestedServices:['Chăm sóc tổng hợp'],workAreas:['Khu vực tổng hợp'],documents:body.documents};
  const save=(account,value,key='synthetic-owned-update')=>account.agent.post('/api/v1/applications/me/updates').set({...base,'X-CSRF-Token':account.csrf,'Idempotency-Key':key}).send(value);
  await save(other,update).expect(404);
  await owner.agent.post('/api/v1/applications/me/updates').set(base).send(update).expect(403);
  const foreign=await upload(other);
  await save(owner,{...update,documents:application(other,foreign).documents},'foreign-owned-document').expect(403);
  await save(owner,update).expect(200).expect(r=>expect(r.body.data.version).toBe(1));
  await save(owner,update).expect(200).expect(r=>expect(r.body.data.replayed).toBe(true));
  await save(owner,{...update,displayName:'Different'},'synthetic-owned-update').expect(409);
  await save(owner,update,'stale-owner-update').expect(409);
  const fresh=await owner.agent.get('/api/v1/applications/me').expect(200);expect(fresh.body.data.application).toMatchObject({displayName:update.displayName,familyAndMiddleName:null,givenName:null,version:1,employmentType:'FULL_TIME'});
  // Use an actual Admin session fixture from the test runtime, as in the full onboarding test.
  const admin=await userModel(connection).create({displayName:'Synthetic reviewing admin',roles:['ADMIN'],state:'ACTIVE',synthetic:false,authEpoch:0,version:0});
  const sessions=createSessionService({connection,tokenSecret:env.SESSION_TOKEN_SECRET,csrfSecret:env.SESSION_CSRF_SECRET,clock:()=>clockNow});
  let issued;await connection.transaction(async session=>{issued=await sessions.issueInTransaction(admin,session);});
  const review=request(app).post(`/api/v1/applications/${id}/review`).set({...base,Cookie:`pwc_session=${issued.token}`,'X-CSRF-Token':issued.csrfToken,'Idempotency-Key':'synthetic-owner-review-race'}).send({expectedVersion:1});
  const edit=save(owner,{...update,expectedVersion:1},'synthetic-owner-race-edit');
  const results=await Promise.all([review,edit]);expect(results.map(r=>r.status).sort()).toEqual([200,409]);
  let latest=(await owner.agent.get('/api/v1/applications/me')).body.data.application;
  if(latest.state==='PENDING')await request(app).post(`/api/v1/applications/${id}/review`).set({...base,Cookie:`pwc_session=${issued.token}`,'X-CSRF-Token':issued.csrfToken,'Idempotency-Key':'synthetic-owner-review-after'}).send({expectedVersion:latest.version}).expect(200);
  latest=(await owner.agent.get('/api/v1/applications/me')).body.data.application;expect(latest.canEdit).toBe(false);
  await save(owner,{...update,expectedVersion:latest.version},'synthetic-owner-closed').expect(409);
  await save(owner,update).expect(200); // original acknowledgement remains replayable after review
  expect(await sitterApplicationModels(connection).SitterApplication.countDocuments()).toBe(1);
  expect(await connection.collection('employmentdocuments').countDocuments()).toBe(0);
});
