import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import { createWorkspaceAnalytics } from '../../src/services/dashboards/workspace-analytics.service.js';
import { userModel } from '../../src/models/user.model.js';
import { sitterApplicationModels } from '../../src/models/sitter-application.model.js';

let replica;
let connection;
let User;
let SitterStatus;

const NOW = new Date('2026-12-13T10:00:00.000Z');
const ADMIN_ACTOR = {
  userId: 'a'.repeat(24),
  state: 'ACTIVE',
  roles: ['ADMIN'],
  expiresAt: Date.now() + 3600_000
};

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({
    binary: { version: '8.0.34' },
    replSet: { count: 1, storageEngine: 'wiredTiger' }
  });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'pwc_workspace_analytics_users_test' }).asPromise();
  User = userModel(connection);
  ({ SitterStatus } = sitterApplicationModels(connection));
  await User.createCollection();
  await SitterStatus.createCollection();
}, 120000);

beforeEach(async () => {
  await User.deleteMany({});
  const cols = await connection.db.listCollections({ name: 'sitterstatuses' }, { nameOnly: true }).toArray();
  if (!cols.length) await SitterStatus.createCollection();
  await SitterStatus.deleteMany({});
});

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
}, 30000);

describe('Workspace analytics (users): suspended sitter card counts', () => {
  test('counts suspended pet sitter under Tạm ngưng instead of Đang hoạt động and preserves other metrics', async () => {
    const created = await User.insertMany([
      { displayName: 'Admin Active', roles: ['ADMIN'], state: 'ACTIVE', createdAt: NOW, updatedAt: NOW },
      { displayName: 'Customer Active', roles: ['CUSTOMER'], state: 'ACTIVE', createdAt: NOW, updatedAt: NOW },
      { displayName: 'Customer Locked', roles: ['CUSTOMER'], state: 'LOCKED', createdAt: NOW, updatedAt: NOW },
      { displayName: 'Sitter Active', roles: ['PET_SITTER'], state: 'ACTIVE', createdAt: NOW, updatedAt: NOW },
      { displayName: 'Sitter Suspended', roles: ['PET_SITTER'], state: 'ACTIVE', createdAt: NOW, updatedAt: NOW }
    ]);

    const activeSitter = created.find(u => u.displayName === 'Sitter Active');
    const suspendedSitter = created.find(u => u.displayName === 'Sitter Suspended');

    await SitterStatus.insertMany([
      { userId: activeSitter._id, status: 'ACTIVE', changedAt: NOW, version: 0 },
      { userId: suspendedSitter._id, status: 'SUSPENDED', statusReason: 'Tạm ngưng thử nghiệm', changedAt: NOW, version: 1 }
    ]);

    const analytics = createWorkspaceAnalytics({ connection, clock: () => NOW.getTime() });
    const result = await analytics.read({ actor: ADMIN_ACTOR, kind: 'users', query: { days: '7' } });

    expect(result.metrics).toEqual([
      { label: 'Tổng tài khoản', value: 5 },
      { label: 'Đang hoạt động', value: 3 },
      { label: 'Tạm ngưng', value: 1 },
      { label: 'Đã khóa', value: 1 },
      { label: 'Đăng ký trong kỳ', value: 5 }
    ]);

    const roleMap = new Map(result.distribution.map(row => [row.key, row.value]));
    expect(roleMap.get('ADMIN')).toBe(1);
    expect(roleMap.get('CUSTOMER')).toBe(2);
    expect(roleMap.get('PET_SITTER')).toBe(2);
  });

  test('combines User state SUSPENDED with active PET_SITTER having SitterStatus SUSPENDED, while LOCKED stays under Đã khóa', async () => {
    const created = await User.insertMany([
      { displayName: 'User State Suspended', roles: ['CUSTOMER'], state: 'SUSPENDED', createdAt: NOW, updatedAt: NOW },
      { displayName: 'Sitter Suspended', roles: ['PET_SITTER'], state: 'ACTIVE', createdAt: NOW, updatedAt: NOW },
      { displayName: 'Sitter Locked And Suspended', roles: ['PET_SITTER'], state: 'LOCKED', createdAt: NOW, updatedAt: NOW },
      { displayName: 'Synthetic Hidden User', roles: ['CUSTOMER'], state: 'ACTIVE', synthetic: true, createdAt: NOW, updatedAt: NOW }
    ]);

    const suspendedSitter = created.find(u => u.displayName === 'Sitter Suspended');
    const lockedSitter = created.find(u => u.displayName === 'Sitter Locked And Suspended');

    await SitterStatus.insertMany([
      { userId: suspendedSitter._id, status: 'SUSPENDED', changedAt: NOW, version: 1 },
      { userId: lockedSitter._id, status: 'SUSPENDED', changedAt: NOW, version: 1 }
    ]);

    const analytics = createWorkspaceAnalytics({ connection, clock: () => NOW.getTime() });
    const result = await analytics.read({ actor: ADMIN_ACTOR, kind: 'users', query: { days: '7' } });

    expect(result.metrics).toEqual([
      { label: 'Tổng tài khoản', value: 3 },
      { label: 'Đang hoạt động', value: 0 },
      { label: 'Tạm ngưng', value: 2 },
      { label: 'Đã khóa', value: 1 },
      { label: 'Đăng ký trong kỳ', value: 3 }
    ]);
  });

  test('works without errors when sitterstatuses collection has not been provisioned yet', async () => {
    await connection.db.collection('sitterstatuses').drop();
    await User.insertMany([
      { displayName: 'Customer Active', roles: ['CUSTOMER'], state: 'ACTIVE', createdAt: NOW, updatedAt: NOW },
      { displayName: 'Customer Suspended', roles: ['CUSTOMER'], state: 'SUSPENDED', createdAt: NOW, updatedAt: NOW }
    ]);

    const analytics = createWorkspaceAnalytics({ connection, clock: () => NOW.getTime() });
    const result = await analytics.read({ actor: ADMIN_ACTOR, kind: 'users', query: { days: '7' } });

    expect(result.metrics).toEqual([
      { label: 'Tổng tài khoản', value: 2 },
      { label: 'Đang hoạt động', value: 1 },
      { label: 'Tạm ngưng', value: 1 },
      { label: 'Đã khóa', value: 0 },
      { label: 'Đăng ký trong kỳ', value: 2 }
    ]);
  });
});
