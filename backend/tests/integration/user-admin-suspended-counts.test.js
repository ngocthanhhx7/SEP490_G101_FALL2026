import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import { createContactCrypto } from '../../src/services/contact-crypto.service.js';
import { createUserAdminService } from '../../src/services/user-admin.service.js';
import { userModel } from '../../src/models/user.model.js';
import { identityModels } from '../../src/models/identity.model.js';
import { userAdminAuditModel } from '../../src/models/user-admin-audit.model.js';
import { sitterApplicationModels } from '../../src/models/sitter-application.model.js';

let replica;
let connection;
let User;
let Contact;
let SitterStatus;
let service;

const NOW = new Date('2026-12-13T10:00:00.000Z');

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({
    binary: { version: '8.0.34' },
    replSet: { count: 1, storageEngine: 'wiredTiger' }
  });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'pwc_user_admin_suspended_test' }).asPromise();
  User = userModel(connection);
  ({ Contact } = identityModels(connection));
  ({ SitterStatus } = sitterApplicationModels(connection));
  const Audit = userAdminAuditModel(connection);
  const contactCrypto = createContactCrypto({
    lookupSecret: 'suspended-test-lookup-secret-more-than-32-bytes',
    encryptionKey: '0123456789abcdef0123456789abcdef'
  });
  service = createUserAdminService({
    connection,
    User,
    Contact,
    Audit,
    SitterStatus,
    sessionService: { revokeUserSessions: async () => {} },
    contactCrypto,
    cursorSecret: 'suspended-test-cursor-secret-more-than-32-bytes',
    clock: () => NOW.getTime()
  });
}, 120000);

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Contact.deleteMany({}),
    SitterStatus.deleteMany({})
  ]);
});

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
}, 30000);

describe('User Admin suspended sitter filter, counts and pagination', () => {
  test('treats sitters with SitterStatus SUSPENDED as SUSPENDED (excluded from ACTIVE), returns scoped counts and paginates 20 per page without duplicates', async () => {
    const docs = [];
    for (let i = 0; i < 22; i += 1) {
      docs.push({
        displayName: `Khách Hàng ${String(i + 1).padStart(2, '0')}`,
        roles: ['CUSTOMER'],
        state: 'ACTIVE',
        createdAt: new Date(NOW.getTime() - (i + 10) * 60_000),
        updatedAt: NOW
      });
    }
    docs.push(
      { displayName: 'Khách Đã Khóa', roles: ['CUSTOMER'], state: 'LOCKED', createdAt: new Date(NOW.getTime() - 5 * 60_000), updatedAt: NOW },
      { displayName: 'Sitter Đang Hoạt Động', roles: ['PET_SITTER'], state: 'ACTIVE', createdAt: new Date(NOW.getTime() - 4 * 60_000), updatedAt: NOW },
      { displayName: 'Sitter Tạm Ngưng', roles: ['PET_SITTER'], state: 'ACTIVE', createdAt: new Date(NOW.getTime() - 3 * 60_000), updatedAt: NOW },
      { displayName: 'Nhân Viên Active', roles: ['STAFF'], state: 'ACTIVE', createdAt: new Date(NOW.getTime() - 2 * 60_000), updatedAt: NOW }
    );
    const created = await User.insertMany(docs);
    const activeSitter = created.find(u => u.displayName === 'Sitter Đang Hoạt Động');
    const suspendedSitter = created.find(u => u.displayName === 'Sitter Tạm Ngưng');

    await SitterStatus.insertMany([
      { userId: activeSitter._id, status: 'ACTIVE', changedAt: NOW, version: 0 },
      { userId: suspendedSitter._id, status: 'SUSPENDED', statusReason: 'Tạm ngưng kiểm tra', changedAt: NOW, version: 1 }
    ]);

    const allFirst = await service.list({ limit: '20' });
    expect(allFirst.users).toHaveLength(20);
    expect(allFirst.nextCursor).toBeTruthy();
    expect(allFirst.counts).toEqual({ all: 26, active: 24, locked: 1, suspended: 1 });
    expect(allFirst.users.find(u => u.id === String(suspendedSitter._id))?.state).toBe('SUSPENDED');

    const allSecond = await service.list({ limit: '20', cursor: allFirst.nextCursor });
    expect(allSecond.users).toHaveLength(6);
    expect(allSecond.nextCursor).toBeNull();
    const combinedIds = [...allFirst.users.map(u => u.id), ...allSecond.users.map(u => u.id)];
    expect(new Set(combinedIds).size).toBe(26);

    const suspendedOnly = await service.list({ state: 'SUSPENDED' });
    expect(suspendedOnly.users.map(u => u.id)).toEqual([String(suspendedSitter._id)]);
    expect(suspendedOnly.users[0].state).toBe('SUSPENDED');
    expect(suspendedOnly.counts).toEqual({ all: 26, active: 24, locked: 1, suspended: 1 });

    const activeSitters = await service.list({ role: 'PET_SITTER', state: 'ACTIVE' });
    expect(activeSitters.users.map(u => u.id)).toEqual([String(activeSitter._id)]);
    expect(activeSitters.counts).toEqual({ all: 2, active: 1, locked: 0, suspended: 1 });

    const suspendedSitters = await service.list({ role: 'PET_SITTER', state: 'SUSPENDED' });
    expect(suspendedSitters.users.map(u => u.id)).toEqual([String(suspendedSitter._id)]);
    expect(suspendedSitters.counts).toEqual({ all: 2, active: 1, locked: 0, suspended: 1 });

    const lockedSitters = await service.list({ role: 'PET_SITTER', state: 'LOCKED' });
    expect(lockedSitters.users).toEqual([]);
    expect(lockedSitters.counts).toEqual({ all: 2, active: 1, locked: 0, suspended: 1 });

    const detail = await service.getById(String(suspendedSitter._id));
    expect(detail.state).toBe('SUSPENDED');
  });
});
