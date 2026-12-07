import { afterAll, beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose, { Types } from 'mongoose';
import { userModel } from '../../src/models/user.model.js';
import { identityModels } from '../../src/models/identity.model.js';
import { userAdminAuditModel } from '../../src/models/user-admin-audit.model.js';
import { createContactCrypto } from '../../src/services/contact-crypto.service.js';
import { createSessionService } from '../../src/services/session.service.js';
import { createUserAdminService } from '../../src/services/user-admin.service.js';
import { createOtpService } from '../../src/services/otp-verification.service.js';
import { createApplicationMailService } from '../../src/services/applications/application-mail.service.js';
import { renderApplicationMail } from '../../src/services/applications/application-mail-template.service.js';

let replica;
let connection;
let User;
let Contact;
let Audit;
let crypto;
let sessionService;
let userAdmin;
let otpService;
let sentOtps;
let adminActor;
let now;

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_group2_admin_staff_mails' }).asPromise();

  User = userModel(connection);
  const idModels = identityModels(connection);
  Contact = idModels.Contact;
  Audit = userAdminAuditModel(connection);

  for (const model of Object.values(connection.models)) {
    await model.createCollection();
    await model.createIndexes();
  }

  crypto = createContactCrypto({ lookupSecret: 'l'.repeat(32), encryptionKey: 'e'.repeat(32) });
  sessionService = createSessionService({
    connection,
    clock: () => now,
    tokenSecret: 't'.repeat(32),
    csrfSecret: 'c'.repeat(32)
  });
}, 600000);

beforeEach(async () => {
  now = Date.parse('2026-12-06T12:00:00.000Z');
  sentOtps = [];
  await Promise.all(Object.values(connection.models).map(model => model.deleteMany({})));

  const [adminUser] = await User.create([{
    displayName: 'Quản trị hệ thống',
    roles: ['ADMIN'],
    state: 'ACTIVE',
    authEpoch: 0,
    version: 0
  }]);
  adminActor = { userId: String(adminUser._id), roles: ['ADMIN'], state: 'ACTIVE' };

  userAdmin = createUserAdminService({
    connection,
    User,
    Contact,
    Audit,
    sessionService,
    contactCrypto: crypto,
    cursorSecret: 's'.repeat(32),
    clock: () => now
  });

  otpService = createOtpService({
    connection,
    User,
    contactDelivery: {
      send: async (cmd) => {
        sentOtps.push(cmd);
        return { status: 'ACCEPTED', code: 'STUB_ACCEPTED' };
      }
    },
    sessionService,
    contactCrypto: crypto,
    otpSecret: 'o'.repeat(32),
    clock: () => now
  });
});

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
}, 30000);

describe('Group 2 regressions: IT-N22, ST3-01, ST3-40', () => {
  test('IT-N22: Admin creates STAFF and SALE_STAFF with UNVERIFIED email & phone, checks per-field duplicates across all accounts, and allows role change', async () => {
    // Existing customer with verified email/phone
    const [customer] = await User.create([{ displayName: 'Khách cũ', roles: ['CUSTOMER'], state: 'ACTIVE', authEpoch: 0, version: 0 }]);
    const custEmail = crypto.lookup('EMAIL', 'khachcu@example.test');
    const custPhone = crypto.lookup('PHONE', '+84911111111');
    await Contact.create([
      { userId: customer._id, channel: 'EMAIL', lookupKey: custEmail.lookupKey, canonicalCiphertext: crypto.encrypt(custEmail.canonicalValue), state: 'VERIFIED', verifiedAt: new Date(now) },
      { userId: customer._id, channel: 'PHONE', lookupKey: custPhone.lookupKey, canonicalCiphertext: crypto.encrypt(custPhone.canonicalValue), state: 'VERIFIED', verifiedAt: new Date(now) }
    ]);

    const staff = await userAdmin.createStaff({
      actor: adminActor,
      body: {
        fullName: 'Nguyễn Minh Quân',
        email: 'quan.staff@example.test',
        phone: '0912345678',
        role: 'STAFF'
      }
    });
    expect(staff).toMatchObject({
      displayName: 'Nguyễn Minh Quân',
      roles: ['STAFF'],
      state: 'ACTIVE'
    });
    expect(staff.roleImmutable).toBeUndefined();

    // Both contacts MUST be UNVERIFIED (GBR-27)
    const contacts = await Contact.find({ userId: new Types.ObjectId(staff.id) }).lean();
    expect(contacts).toHaveLength(2);
    expect(contacts.map(c => c.channel).sort()).toEqual(['EMAIL', 'PHONE']);
    expect(contacts.every(c => c.state === 'UNVERIFIED' && !c.verifiedAt)).toBe(true);

    // Duplicate against existing verified customer email -> per-field MSG05 on email
    await expect(userAdmin.createStaff({
      actor: adminActor,
      body: { fullName: 'Trần Thu Hà', email: 'khachcu@example.test', phone: '0922222222', role: 'SALE_STAFF' }
    })).rejects.toMatchObject({
      status: 409,
      code: 'CONTACT_ALREADY_LINKED',
      details: {
        fieldErrors: {
          email: 'Email này đã được tài khoản khác sử dụng.'
        }
      }
    });

    // Duplicate against existing verified customer phone -> per-field MSG05 on phone
    await expect(userAdmin.createStaff({
      actor: adminActor,
      body: { fullName: 'Trần Thu Hà', email: 'ha.sale@example.test', phone: '0911111111', role: 'SALE_STAFF' }
    })).rejects.toMatchObject({
      status: 409,
      code: 'CONTACT_ALREADY_LINKED',
      details: {
        fieldErrors: {
          phone: 'Số điện thoại này đã được tài khoản khác sử dụng.'
        }
      }
    });

    // Duplicate against UNVERIFIED staff email & phone simultaneously -> both per-field MSG05 messages
    await expect(userAdmin.createStaff({
      actor: adminActor,
      body: { fullName: 'Trần Thu Hà', email: 'quan.staff@example.test', phone: '0912345678', role: 'SALE_STAFF' }
    })).rejects.toMatchObject({
      status: 409,
      code: 'CONTACT_ALREADY_LINKED',
      details: {
        fieldErrors: {
          email: 'Email này đã được tài khoản khác sử dụng.',
          phone: 'Số điện thoại này đã được tài khoản khác sử dụng.'
        }
      }
    });

    // Creating SALE_STAFF works cleanly
    const sale = await userAdmin.createStaff({
      actor: adminActor,
      body: { fullName: 'Trần Thu Hà', email: 'ha.sale@example.test', phone: '0922222222', role: 'SALE_STAFF' }
    });
    expect(sale.roles).toEqual(['SALE_STAFF']);

    // Role CAN be changed by another Admin with reason -> revokes sessions and records audit
    const roleChanged = await userAdmin.changeRoles({
      userId: staff.id,
      actor: adminActor,
      body: { roles: ['SALE_STAFF'], reason: 'Điều chuyển sang bộ phận bán hàng', expectedVersion: staff.version }
    });
    expect(roleChanged).toMatchObject({
      userId: staff.id,
      roles: ['SALE_STAFF'],
      version: staff.version + 1
    });
    const roleAudit = await Audit.findOne({ resourceId: new Types.ObjectId(staff.id), action: 'USER_ROLES_CHANGED' }).lean();
    expect(roleAudit).toMatchObject({
      previousRoles: ['STAFF'],
      roles: ['SALE_STAFF'],
      reason: 'Điều chuyển sang bộ phận bán hàng'
    });
  });

  test('IT-N22 (GBR-27): each UNVERIFIED staff contact verifies independently on first OTP login, and locked staff cannot log in', async () => {
    const staff = await userAdmin.createStaff({
      actor: adminActor,
      body: {
        fullName: 'Lê Bảo Ngọc',
        email: 'ngoc.staff@example.test',
        phone: '0933333333',
        role: 'STAFF'
      }
    });

    // First login by EMAIL verifies ONLY email; phone stays UNVERIFIED
    const emailChallenge = await otpService.begin({ channel: 'EMAIL', contact: 'ngoc.staff@example.test', purpose: 'LOGIN' });
    const emailCode = sentOtps.at(-1).code;
    const emailVerify = await otpService.verify({
      challengeId: emailChallenge.challengeId,
      channel: 'EMAIL',
      contact: 'ngoc.staff@example.test',
      purpose: 'LOGIN',
      code: emailCode
    });
    expect(emailVerify.authenticated).toBe(true);

    let contacts = await Contact.find({ userId: new Types.ObjectId(staff.id) }).lean();
    expect(contacts.find(c => c.channel === 'EMAIL').state).toBe('VERIFIED');
    expect(contacts.find(c => c.channel === 'PHONE').state).toBe('UNVERIFIED');

    // First login by PHONE verifies phone as well
    const phoneChallenge = await otpService.begin({ channel: 'PHONE', contact: '+84933333333', purpose: 'LOGIN' });
    const phoneCode = sentOtps.at(-1).code;
    const phoneVerify = await otpService.verify({
      challengeId: phoneChallenge.challengeId,
      channel: 'PHONE',
      contact: '+84933333333',
      purpose: 'LOGIN',
      code: phoneCode
    });
    expect(phoneVerify.authenticated).toBe(true);

    contacts = await Contact.find({ userId: new Types.ObjectId(staff.id) }).lean();
    expect(contacts.find(c => c.channel === 'PHONE').state).toBe('VERIFIED');

    // Locked staff with UNVERIFIED contact is rejected with 403 ACCOUNT_LOCKED
    const lockedStaff = await userAdmin.createStaff({
      actor: adminActor,
      body: { fullName: 'Phạm Gia Huy', email: 'huy.sale@example.test', phone: '0944444444', role: 'SALE_STAFF' }
    });
    await userAdmin.decide({
      userId: lockedStaff.id,
      actor: adminActor,
      body: { action: 'LOCK', reason: 'Tạm khóa kiểm thử', expectedVersion: lockedStaff.version }
    });
    await expect(otpService.begin({
      channel: 'EMAIL',
      contact: 'huy.sale@example.test',
      purpose: 'LOGIN'
    })).rejects.toMatchObject({ status: 403, code: 'ACCOUNT_LOCKED' });
  });

  test('ST3-40 & ST3-01: application mail passes applicationCode and renders MSG36 for PENDING and welcome copy for APPROVED', async () => {
    const delivery = { send: jest.fn(async () => ({ status: 'ACCEPTED' })) };
    const mailService = createApplicationMailService({ connection, contactCrypto: crypto, delivery, clock: () => now });
    const applicantEmail = 'ungvien.stub@example.test';
    const appId = new Types.ObjectId();

    await connection.transaction(session => mailService.enqueue({
      _id: appId,
      ownerUserId: null,
      contactChannel: 'EMAIL',
      contactCiphertext: crypto.encrypt(applicantEmail),
      state: 'PENDING',
      version: 0,
      applicationCode: 'HS-2026-0009'
    }, session));

    const batch = await mailService.runBatch();
    expect(batch).toMatchObject({ processed: 1, accepted: 1 });
    expect(delivery.send).toHaveBeenCalledWith(expect.objectContaining({
      template: 'SITTER_APPLICATION_STATUS',
      applicationState: 'PENDING',
      applicationCode: 'HS-2026-0009',
      to: applicantEmail
    }));

    const pendingRendered = renderApplicationMail({
      to: applicantEmail,
      operationId: '00000000-0000-4000-8000-000000000001',
      applicationState: 'PENDING',
      applicationCode: 'HS-2026-0009',
      webOrigin: 'https://pawworldvn.shop'
    });
    expect(pendingRendered.text).toContain('Cảm ơn bạn! Đơn ứng tuyển HS-2026-0009 của bạn đã được tiếp nhận. Paw World sẽ gọi cho bạn để hẹn phỏng vấn.');
    expect(pendingRendered.html).toContain('HS-2026-0009');

    const approvedRendered = renderApplicationMail({
      to: applicantEmail,
      operationId: '00000000-0000-4000-8000-000000000002',
      applicationState: 'APPROVED',
      webOrigin: 'https://pawworldvn.shop'
    });
    expect(approvedRendered.subject).toContain('Chúc mừng');
    expect(approvedRendered.text).toContain('Đơn ứng tuyển của bạn đã được duyệt. Tài khoản người chăm sóc đã sẵn sàng.');
    expect(approvedRendered.text).not.toContain('đăng nhập lại để cập nhật quyền');
  });
});
