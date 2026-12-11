import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/environment.js';
import { serviceCatalogModule } from '../../src/routes/service-catalog.routes.js';

let replica;
let connection;
let app;
let catalog;
let serviceId;
let visible = false;
const actors = {
  ADMIN: '507f1f77bcf86cd799439001',
  STAFF: '507f1f77bcf86cd799439002',
  CUSTOMER: '507f1f77bcf86cd799439003'
};
const priceVersions = new Map();
const at = minutes => new Date(Date.now() + minutes * 60_000).toISOString();

function headers(role, csrf = 'valid-token') {
  return {
    'x-test-role': role, Host: '127.0.0.1', Origin: 'http://127.0.0.1',
    'X-CSRF-Token': csrf
  };
}

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({
    binary: { version: '8.0.34' }, replSet: { count: 1, storageEngine: 'wiredTiger' }
  });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'pwc_p17_service_test' }).asPromise();
  const config = loadConfig({
    NODE_ENV: 'test', MONGO_URI: replica.getUri(), MONGO_DB: 'pwc_p17_service_test', AUTH_ENABLED: 'true',
    OTP_HMAC_SECRET: 'p17-service-otp-secret-more-than-32-bytes',
    SESSION_TOKEN_SECRET: 'p17-service-session-token-secret-more-than-32-bytes',
    SESSION_CSRF_SECRET: 'p17-service-session-csrf-secret-more-than-32-bytes',
    CONTACT_LOOKUP_SECRET: 'p17-service-contact-lookup-secret-more-than-32-bytes',
    CONTACT_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef'
  });
  const sessionService = {
    authenticate: async req => {
      const role = req.get('x-test-role');
      if (!actors[role]) return null;
      return { userId: actors[role], roles: [role], state: 'ACTIVE', expiresAt: Date.now() + 60_000 };
    },
    verifyCsrf: async (_auth, token) => token === 'valid-token'
  };
  const priceProvider = {
    getActivePrice: async (id, effectiveAt) => {
      const versions = priceVersions.get(id) ?? [];
      return versions.filter(price => new Date(price.effectiveAt) <= effectiveAt)
        .sort((left, right) => new Date(right.effectiveAt) - new Date(left.effectiveAt))[0] ?? null;
    }
  };
  const module = serviceCatalogModule({
    config, connection, sessionService, priceProvider,
    catalogSettings: { isEnabledAt: async () => visible }
  });
  catalog = module.catalog;
  app = createApp({
    config, connection, lifecycle: { draining: false },
    moduleFactories: [() => module]
  });
  await Promise.all([
    connection.model('Service').init(), connection.model('ServiceVersion').init(),
    connection.model('ServicePolicyVersion').init()
  ]);
}, 600000);

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
}, 30000);

describe('P17 service catalog module on isolated MongoDB', () => {
  test('server role gates let Staff read and reserve service and policy changes for Admin', async () => {
    await request(app).get('/api/v1/services/admin').expect(401);
    await request(app).get('/api/v1/services/admin').set(headers('CUSTOMER')).expect(403);
    await request(app).get('/api/v1/services/admin').set(headers('STAFF')).expect(200)
      .expect(({ body }) => expect(body.data).toEqual([]));
    await request(app).post('/api/v1/services/admin').set(headers('STAFF')).send({}).expect(403);
    await request(app).post('/api/v1/services/admin').set(headers('ADMIN', 'wrong-token')).send({}).expect(403);
    await request(app).post('/api/v1/services/admin').set(headers('ADMIN')).send({
      code: 'dog-walk', name: 'Dắt chó đi dạo', description: 'Chăm sóc ngoài trời',
      scope: 'Dắt chó theo lịch đã xác nhận.', species: ['DOG'], state: 'ACTIVE',
      effectiveAt: '2026-02-30T00:00:00Z', reason: 'Tạo dịch vụ đã duyệt'
    }).expect(422);

    const result = await request(app).post('/api/v1/services/admin').set(headers('ADMIN')).send({
      code: 'dog-walk', name: 'Dắt chó đi dạo', description: 'Chăm sóc ngoài trời',
      scope: 'Dắt chó theo lịch đã xác nhận.', species: ['DOG'], state: 'ACTIVE',
      effectiveAt: at(-2), reason: 'Tạo dịch vụ đã duyệt'
    }).expect(201);
    serviceId = result.body.data.id;
    expect(serviceId).toMatch(/^[0-9a-f]{24}$/i);
    expect(JSON.stringify(result.body)).not.toContain('changeAudit');
    expect(connection.models.ServiceAudit).toBeUndefined();

    await request(app).post('/api/v1/services/admin/' + serviceId + '/policies')
      .set(headers('STAFF')).send({}).expect(403);
    await request(app).post('/api/v1/services/admin/' + serviceId + '/policies')
      .set(headers('ADMIN')).send({
        expectedVersion: 0, state: 'PUBLISHED', title: 'Chính sách đã duyệt',
        body: 'Nội dung được Admin phê duyệt.', effectiveAt: at(-1), reason: 'Xuất bản chính sách'
      }).expect(201);

    const staffList = await request(app).get('/api/v1/services/admin').set(headers('STAFF')).expect(200);
    expect(staffList.body.data[0]).toMatchObject({
      id: serviceId, name: 'Dắt chó đi dạo', latestPolicyVersion: 1,
      policy: { state: 'PUBLISHED', body: 'Nội dung được Admin phê duyệt.' }
    });
  });

  test('public catalog requires visibility, published policy and a current VND price', async () => {
    const hidden = await request(app).get('/api/v1/services').expect(200);
    expect(hidden.body.data).toEqual({ available: false, services: [] });

    visible = true;
    priceVersions.set(serviceId, [{
      version: 1, amountVnd: 50000, currency: 'VND', unitLabel: 'mỗi lượt', effectiveAt: at(-1)
    }]);
    const result = await request(app).get('/api/v1/services').expect(200);
    expect(result.body.data).toMatchObject({
      available: true,
      services: [{
        id: serviceId, price: { amountVnd: 50000, currency: 'VND', unitLabel: 'mỗi lượt' },
        policy: { version: 1, title: 'Chính sách đã duyệt' }
      }]
    });

    const original = await catalog.bookableSnapshot(serviceId);
    await catalog.setPolicy({ serviceId, actor: { userId: actors.ADMIN }, body: {
      expectedVersion: 1, state: 'PUBLISHED', title: 'Chính sách phiên bản hai',
      body: 'Nội dung áp dụng sau thời điểm đã hẹn.', effectiveAt: at(2), reason: 'Cập nhật tương lai'
    } });
    priceVersions.get(serviceId).push({
      version: 2, amountVnd: 80000, currency: 'VND', unitLabel: 'mỗi lượt', effectiveAt: at(2)
    });
    const future = await catalog.bookableSnapshot(serviceId, new Date(at(3)));
    expect(original.price.amountVnd).toBe(50000);
    expect(original.policy.version).toBe(1);
    expect(Object.isFrozen(original)).toBe(true);
    expect(Object.isFrozen(original.service.species)).toBe(true);
    expect(future.price.amountVnd).toBe(80000);
    expect(future.policy.version).toBe(2);

    visible = false;
    await expect(catalog.bookableSnapshot(serviceId)).rejects.toMatchObject({ status: 409, code: 'SERVICE_UNAVAILABLE' });
  });

  test('concurrent Admin edits with the same expected version do not overwrite silently', async () => {
    const update = name => request(app).put('/api/v1/services/admin/' + serviceId)
      .set(headers('ADMIN')).send({
        expectedVersion: 1, name, description: 'Chăm sóc ngoài trời',
        scope: 'Dắt chó theo lịch đã xác nhận.', species: ['DOG'], state: 'ACTIVE',
        effectiveAt: at(5), reason: 'Cập nhật cạnh tranh'
      });
    const results = await Promise.all([update('Dắt chó lượt một'), update('Dắt chó lượt hai')]);
    expect(results.map(response => response.status).sort()).toEqual([200, 409]);
    expect(JSON.stringify(results.map(response => response.body))).not.toContain('changeAudit');
    expect(await connection.model('ServiceVersion').countDocuments({ serviceId, version: 2 })).toBe(1);
    expect(await connection.model('ServiceVersion').countDocuments({
      serviceId, version: 2, 'changeAudit.action': 'SERVICE_VERSIONED', 'changeAudit.eventId': { $type: 'objectId' }
    })).toBe(1);
  });
});

test('catalog budget rejects oversized parent sets instead of truncating public or Admin results', async () => {
  const previous = visible;
  visible = true;
  const Service = connection.model('Service');
  const rows = Array.from({ length: 1001 }, (_, i) => ({ code: `budget-fixture-${i}`, createdBy: new mongoose.Types.ObjectId(actors.ADMIN), createdAt: new Date(0) }));
  try {
    await Service.insertMany(rows);
    await request(app).get('/api/v1/services').expect(503)
      .expect(({ body }) => expect(body.error.code).toBe('CATALOG_SOURCE_LIMIT'));
    await request(app).get('/api/v1/services/admin').set(headers('ADMIN')).expect(503)
      .expect(({ body }) => expect(body.error.code).toBe('CATALOG_SOURCE_LIMIT'));
  } finally {
    await Service.deleteMany({ code: /^budget-fixture-/ });
    visible = previous;
  }
});

const taskServiceBody = () => ({
  code: 'visit-tasks', name: 'Chăm sóc có danh sách việc', description: '',
  scope: 'Cho ăn và vệ sinh', species: ['DOG'], state: 'ACTIVE',
  effectiveAt: at(-10), reason: 'Cấu hình việc trong mỗi buổi'
});

test.each([
  ['nhãn rỗng', [{ label: '  ', required: true }], 'VALIDATION_FAILED'],
  ['nhãn quá dài', [{ label: 'a'.repeat(201), required: true }], 'VALIDATION_FAILED'],
  ['quá 15 việc', Array.from({ length: 16 }, () => ({ label: 'Chải lông', required: false })), 'VALIDATION_FAILED'],
  ['không phải mảng', {}, 'VALIDATION_FAILED'],
  ['cờ không phải boolean', [{ label: 'Chải lông', required: 'false' }], 'VALIDATION_FAILED'],
  ['thiếu cờ bắt buộc', [{ label: 'Chải lông' }], 'VALIDATION_FAILED'],
  ['mã tự đặt', [{ taskId: 'service-task-99', label: 'Chải lông', required: true }], 'VALIDATION_FAILED'],
  ['cho dùng thuốc', [{ label: 'Cho uống thuốc sau ăn', required: false }], 'MEDICATION_TASK_NOT_ALLOWED'],
  ['thuốc không dấu', [{ label: 'Boi thuoc vao chan', required: false }], 'MEDICATION_TASK_NOT_ALLOWED']
])('UC-44 từ chối tạo dịch vụ với %s', async (_name, tasks, code) => {
  await request(app).post('/api/v1/services/admin').set(headers('ADMIN'))
    .send({ ...taskServiceBody(), tasks }).expect(422)
    .expect(({ body }) => expect(body.error.code).toBe(code));
  expect(await connection.model('Service').countDocuments({ code: 'visit-tasks' })).toBe(0);
});

test('UC-44 danh sách việc được trim, sinh mã, xuất công khai và tạo phiên bản mới khi sửa', async () => {
  const tasks = [{ label: '  Chải lông  ', required: true }, { label: 'Chơi bóng', required: false }];
  const created = await request(app).post('/api/v1/services/admin').set(headers('ADMIN'))
    .send({ ...taskServiceBody(), tasks }).expect(201);
  const id = created.body.data.id;
  const expected = [{ taskId: 'service-task-1', label: 'Chải lông', required: true },
    { taskId: 'service-task-2', label: 'Chơi bóng', required: false }];
  expect(created.body.data.tasks).toEqual(expected);
  const initial = await connection.model('ServiceVersion').findOne({ serviceId: id, version: 1 }).lean();
  expect(initial.tasks).toEqual(expected);
  await catalog.setPolicy({ serviceId: id, actor: { userId: actors.ADMIN }, body: {
    expectedVersion: 0, state: 'PUBLISHED', title: 'Chính sách việc chăm sóc', body: 'Nội dung đã duyệt.',
    effectiveAt: at(-9), reason: 'Xuất bản chính sách thử nghiệm'
  } });
  visible = true;
  priceVersions.set(id, [{ version: 1, amountVnd: 50000, currency: 'VND', unitLabel: 'mỗi buổi', effectiveAt: at(-9) }]);
  const published = await request(app).get('/api/v1/services').expect(200);
  expect(published.body.data.services.find(row => row.id === id).tasks).toEqual(
    expected.map(({ label, required }) => ({ label, required }))
  );
  expect((await catalog.bookableSnapshot(id)).service.tasks).toEqual(expected);
  const update = taskServiceBody();
  delete update.code;
  for (const invalidTasks of [
    [{ label: '', required: true }], [{ label: 'Cho uống thuốc', required: true }],
    Array.from({ length: 16 }, () => ({ label: 'Chải lông', required: false }))
  ]) {
    await request(app).put(`/api/v1/services/admin/${id}`).set(headers('ADMIN'))
      .send({ ...update, expectedVersion: 1, effectiveAt: at(-8), tasks: invalidTasks }).expect(422);
  }
  const changed = await request(app).put(`/api/v1/services/admin/${id}`).set(headers('ADMIN'))
    .send({ ...update, expectedVersion: 1, effectiveAt: at(-8), tasks: [{ label: 'Lau chân', required: false }] }).expect(200);
  expect(changed.body.data.tasks).toEqual([{ taskId: 'service-task-1', label: 'Lau chân', required: false }]);
  expect(await connection.model('ServiceVersion').countDocuments({ serviceId: id })).toBe(2);
  expect(await connection.model('ServiceVersion').findOne({ _id: initial._id }).lean()).toEqual(initial);
});

test.each([
  ['giữ việc khi thiếu khoá tasks', 'preserve', {}],
  ['xoá việc khi gửi tasks rỗng', 'clear', { tasks: [] }]
])('UC-44 cập nhật dịch vụ %s', async (_name, suffix, taskInput) => {
  const initialTasks = [{ label: 'Chải lông', required: true }];
  const latestTasks = [{ label: 'Lau chân', required: false }, { label: 'Cho ăn', required: true }];
  const created = await request(app).post('/api/v1/services/admin').set(headers('ADMIN'))
    .send({ ...taskServiceBody(), code: `visit-tasks-${suffix}`, tasks: initialTasks }).expect(201);
  const id = created.body.data.id;
  const update = taskServiceBody();
  delete update.code;
  // Phiên bản mới nhất chưa có hiệu lực vẫn là nguồn giữ lại danh sách việc.
  const latest = await request(app).put(`/api/v1/services/admin/${id}`).set(headers('ADMIN'))
    .send({ ...update, expectedVersion: 1, effectiveAt: at(10), tasks: latestTasks }).expect(200);
  const before = await connection.model('ServiceVersion').find({ serviceId: id }).sort({ version: 1 }).lean();
  const changed = await request(app).put(`/api/v1/services/admin/${id}`).set(headers('ADMIN'))
    .send({ ...update, expectedVersion: 2, effectiveAt: at(20), name: 'Đổi tên dịch vụ', ...taskInput }).expect(200);
  const expectedTasks = suffix === 'preserve' ? latest.body.data.tasks : [];
  expect(changed.body.data.tasks).toEqual(expectedTasks);
  const versions = await connection.model('ServiceVersion').find({ serviceId: id }).sort({ version: 1 }).lean();
  expect(versions).toHaveLength(3);
  expect(versions[2].tasks).toEqual(expectedTasks);
  expect(versions.slice(0, 2)).toEqual(before);
});

test.each(['push', 'splice', 'replace'])('UC-44 không lưu được việc vào phiên bản cũ bằng %s', async operation => {
  const service = await connection.model('Service').findOne({ code: 'visit-tasks' }).lean();
  const version = await connection.model('ServiceVersion').findOne({ serviceId: service._id, version: 1 });
  const before = version.tasks.map(task => task.toObject());
  if (operation === 'push') version.tasks.push({ taskId: 'service-task-3', label: 'Lau chân', required: true });
  if (operation === 'splice') version.tasks.splice(0, 1);
  if (operation === 'replace') version.tasks[0] = { taskId: 'service-task-1', label: 'Nhãn bị thay', required: false };
  // Hook bất biến vẫn phải chặn khi writer bỏ qua bước validation của Mongoose.
  await expect(version.save({ validateBeforeSave: false })).rejects.toThrow('Không được sửa việc trong phiên bản dịch vụ đã lưu.');
  expect((await connection.model('ServiceVersion').findById(version._id).lean()).tasks).toEqual(before);
});
