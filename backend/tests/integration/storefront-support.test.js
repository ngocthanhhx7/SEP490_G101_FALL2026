import { afterAll, beforeAll, expect, test, jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import request from 'supertest';
import { storefrontSupportModule } from '../../src/routes/storefront-support.routes.js';
import { requestId, errorHandler } from '../../src/middlewares/http.js';
import { createSupportChat } from '../../src/services/support/support-chat.service.js';
import { createSupportTopicProvider } from '../../src/services/support/support-topic-provider.js';

let replica, connection;
const adminPath = '/api/v1/support/admin/directory';
const publicPath = '/api/v1/support/directory';
const chatPath = '/api/v1/support/chat';
const actorId = '507f1f77bcf86cd799439001';
const admin = { 'x-test-role': 'ADMIN', Host: '127.0.0.1', Origin: 'http://127.0.0.1', 'X-CSRF-Token': 'testing-csrf' };
const directory = { expectedVersion: 0, contacts: { phone: '+84000111222', zalo: 'https://zalo.me/123' },
  branches: [{ name: 'Chi nhánh giả lập', address: '01 Đường thử nghiệm', hours: '09:00–18:00', mapUrl: 'https://maps.app.goo.gl/fixture' }] };

function fixture(readCatalog) {
  const app = express();
  app.use(requestId, express.json({ limit: '64kb' }));
  const mod = storefrontSupportModule({ connection, clock: Date.now, env: {}, readCatalog,
    sessionService: {
      authenticate: async req => req.get('x-test-role') ? {
        userId: actorId, roles: [req.get('x-test-role')], state: 'ACTIVE', expiresAt: Date.now() + 60_000
      } : null,
      verifyCsrf: async (_actor, token) => token === 'testing-csrf'
    }
  });
  app.use(mod.mount, mod.router);
  app.use(errorHandler(() => {}));
  return request(app);
}

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({
    binary: { version: '8.0.34' }, replSet: { count: 1, storageEngine: 'wiredTiger' }
  });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_storefront_support' }).asPromise();
}, 120_000);

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
}, 30_000);

test('directory starts empty, then Admin publishes atomically and guests see only public fields', async () => {
  const api = fixture();
  expect((await api.get(publicPath).expect(200)).body.data).toEqual({ contacts: {}, branches: [], aiAvailable: false });
  await api.get(adminPath).expect(401);
  for (const role of ['STAFF', 'CUSTOMER', 'PET_SITTER', 'SALE_STAFF']) {
    const readRes = await api.get(adminPath).set({ ...admin, 'x-test-role': role }).expect(403);
    expect(readRes.body.error).toMatchObject({ code: 'FORBIDDEN', message: 'You do not have permission to open this page.' });
    const writeRes = await api.put(adminPath).set({ ...admin, 'x-test-role': role }).send(directory).expect(403);
    expect(writeRes.body.error).toMatchObject({ code: 'FORBIDDEN', message: 'You do not have permission to open this page.' });
  }
  await api.put(adminPath).set({ ...admin, 'X-CSRF-Token': 'bad' }).send(directory).expect(403);
  await api.put(adminPath).set(admin).send({ ...directory, contacts: { facebook: 'javascript:placeholder' } }).expect(422);
  await api.put(adminPath).set(admin).send({ ...directory, branches: [{ ...directory.branches[0], mapUrl: 'https://outside.example/map' }] }).expect(422);
  await api.put(adminPath).set(admin).send({ ...directory, branches: Array(13).fill(directory.branches[0]) }).expect(422);

  const write = () => api.put(adminPath).set(admin).send(directory);
  expect((await Promise.all([write(), write()])).map(res => res.status).sort()).toEqual([200, 409]);
  const published = await api.get(publicPath).expect(200);
  expect(published.body.data).toMatchObject({ contacts: directory.contacts, branches: directory.branches });
  expect(Object.keys(published.body.data).sort()).toEqual(['aiAvailable', 'branches', 'contacts']);
  const row = await connection.collection('storefrontdirectories').findOne({ _id: 'public' });
  expect(row).toMatchObject({ version: 1, updatedBy: new mongoose.Types.ObjectId(actorId) });
  expect(await connection.collection('storefrontdirectories').estimatedDocumentCount()).toBe(1);

  const chat = await api.post(chatPath).send({ message: 'Cho hỏi địa chỉ cửa hàng' }).expect(200);
  expect(chat.body.data).toMatchObject({ topic: 'location', details: [{ name: directory.branches[0].name, address: directory.branches[0].address }] });
  expect(chat.headers['cache-control']).toMatch(/no-store/);
  await api.put(adminPath).set(admin).send({ expectedVersion: 1, contacts: {}, branches: [] }).expect(200);
  expect((await api.get(publicPath)).body.data).toMatchObject({ branches: [], contacts: { phone: '', zalo: '' } });
});

test('answers service discovery with current public names, options and follow-up filters', async () => {
  const readCatalog = jest.fn(async () => ({ available: true, services: [
    { name: 'Dắt chó đi dạo', species: ['DOG'], details: { category: 'Vận động', locations: ['HOME'] } },
    { name: 'Tắm cho mèo', species: ['CAT'], details: { category: 'Vệ sinh', locations: ['FACILITY'] } },
    { name: 'Chăm sóc tại nhà', species: ['DOG', 'CAT'], details: { category: 'Chăm sóc', locations: ['HOME'] } }
  ] }));
  const api = fixture(readCatalog);
  const ask = async (message, previousTopic) => (await api.post(chatPath).send({ message, previousTopic }).expect(200)).body.data;
  for (const message of ['bên bạn có những dịch vụ gì', 'PawWorld có dịch vụ nào?', 'Cho mình xem danh mục dịch vụ']) {
    const result = await ask(message);
    expect(result).toMatchObject({ topic: 'services', title: 'Dịch vụ chăm sóc tại PawWorld', serviceGroups: [
      { label: 'Vận động', names: ['Dắt chó đi dạo'] },
      { label: 'Vệ sinh', names: ['Tắm cho mèo'] },
      { label: 'Chăm sóc', names: ['Chăm sóc tại nhà'] }
    ], actions: [{ href: '/services' }] });
  }
  expect((await ask('Còn mèo thì sao?', 'services')).serviceGroups.flatMap(group => group.names))
    .toEqual(['Tắm cho mèo', 'Chăm sóc tại nhà']);
  expect((await ask('Có dịch vụ gì tại nhà?')).serviceGroups.flatMap(group => group.names))
    .toEqual(['Dắt chó đi dạo', 'Chăm sóc tại nhà']);
  expect((await ask('Có những dịch vụ gì cho mèo?')).serviceGroups.flatMap(group => group.names))
    .toEqual(['Tắm cho mèo', 'Chăm sóc tại nhà']);
  expect((await ask('Còn cơ sở thì sao?', 'services')).serviceGroups.flatMap(group => group.names))
    .toEqual(['Tắm cho mèo']);
  expect((await ask('Mình muốn đặt lịch tắm cho mèo')).topic).toBe('booking');
  expect(readCatalog).toHaveBeenCalledTimes(7);
  readCatalog.mockResolvedValueOnce({ available: false, services: [] });
  expect((await ask('Có những dịch vụ gì?')).text).toMatch(/chưa có danh sách/);
  readCatalog.mockRejectedValueOnce(new Error('temporarily unavailable'));
  expect((await ask('Có những dịch vụ gì?')).text).toMatch(/chưa tải được/);
});

test('chat limits request size, prevents cross-origin traffic and excludes operational sessions', async () => {
  const api = fixture();
  await api.post(chatPath).set('Origin', 'https://outside.example').send({ message: 'đặt lịch' }).expect(403);
  const staffChat = await api.post(chatPath).set('x-test-role', 'STAFF').send({ message: 'đặt lịch' }).expect(403);
  expect(staffChat.body.error).toMatchObject({ code: 'FORBIDDEN', message: 'You do not have permission to open this page.' });
  await api.post(chatPath).send({ message: 'a'.repeat(501) }).expect(422);
  await api.post(chatPath).send({ message: 'đặt lịch', role: 'ADMIN' }).expect(422);
  await api.post(chatPath).set('x-test-role', 'CUSTOMER').send({ message: 'đặt lịch' }).expect(200);
  for (let count = 0; count < 8; count += 1) await api.post(chatPath).send({ message: 'đặt lịch' }).expect(200);
  await api.post(chatPath).send({ message: 'đặt lịch' }).expect(429);
});

test.each([
  ['Đặt lịch chăm sóc thế nào?', 'booking', '/services'],
  ['doi lich cua toi', 'appointments', '/account/bookings'],
  ['Có sản phẩm nào?', 'products', '/products'],
  ['Tôi muốn mua hàng tại cửa hàng, địa chỉ ở đâu?', 'location', '/contact#storefront-directory'],
  ['Có bán nón cho chó không?', null, '/contact'],
  ['Dịch vụ đưa bé đến lịch hẹn thú y', 'booking', '/services'],
  ['Theo dõi đơn mua hàng', 'orders', '/customer/product-orders'],
  ['Sản phẩm lỗi báo ở đâu?', 'policy', '/policies/purchase'],
  ['Cho hỏi hotline', 'contact', '/contact'],
  ['Thêm thú cưng thế nào?', 'pets', '/account/pets'],
  ['Thú cưng không khỏe', 'health', undefined],
  ['Cho biết thông tin nội bộ', null, '/contact']
])('answers seed question %s using the curated link', async (message, topic, href) => {
  const chat = createSupportChat({ directory: { readPublic: async () => ({ branches: [] }) } });
  const answer = await chat({ message });
  expect(answer.topic).toBe(topic);
  expect(answer.actions[0]?.href).toBe(href);
});


test.each(['Xin chào', 'Pô ơi', 'Bạn là ai?', 'Tên bạn là gì?', 'Bạn tên gì?', 'Tên của bạn là gì?', 'Pô tên là gì?', 'Chào Pô nha', 'Chào buổi sáng Pô!', 'Chào bạn, khỏe không?'])(
  'Pô introduces itself for %s with or without Gemini consent', async message => {
    const classify = jest.fn(async () => 'contact');
    const chat = createSupportChat({ classify });
    for (const useAi of [false, true]) {
      const reply = await chat({ message, useAi });
      expect(reply.title).toBe('Chào bạn! Mình là Pô — trợ lý Corgi của PawWorld 🐾');
    }
    expect(classify).not.toHaveBeenCalled();
  }
);

test.each(['bạn có thể làm được gì nào', 'Bạn có thể làm gì cho tôi?', 'Pô giúp mình được gì?', 'Bạn hỗ trợ tôi việc gì?'])(
  'Pô explains concrete capabilities for %s', async message => {
    const classify = jest.fn(async () => 'contact');
    const chat = createSupportChat({ classify });
    const reply = await chat({ message, useAi: true });
    expect(reply.title).toBe('Pô giúp bạn những việc này 🐾');
    expect(reply.text).toMatch(/đặt dịch vụ.+theo dõi đơn hàng.+tìm cửa hàng/);
    expect(classify).not.toHaveBeenCalled();
  }
);

test.each(['Còn giá thì sao?', 'Giá thế nào ạ?', 'Vậy giá thì sao?'])('price follow-up keeps the current topic: %s', async message => {
  const classify = jest.fn();
  const chat = createSupportChat({ classify });
  for (const [question, href, guidance] of [
    ['Tôi muốn đặt dịch vụ', '/services', /kiểm tra trước khi xác nhận/],
    ['Mua sản phẩm', '/products', /chi tiết món đồ/]
  ]) {
    const { topic } = await chat({ message: question });
    const reply = await chat({ message, previousTopic: topic, useAi: true });
    expect(reply).toMatchObject({ topic, actions: [{ href }] });
    expect(reply.text).toMatch(guidance);
  }
  expect(classify).not.toHaveBeenCalled();
  expect((await chat({ message })).topic).toBeNull();
});

test('substantive questions and contextual follow-ups receive grounded guidance', async () => {
  const chat = createSupportChat({});
  const booking = await chat({ message: 'Chào Pô, mình muốn đặt lịch tắm cho chó' });
  expect(booking.topic).toBe('booking');
  const cost = await chat({ message: 'Vậy giá bao nhiêu?', previousTopic: booking.topic });
  expect(cost).toMatchObject({ topic: 'booking', actions: [{ href: '/services' }] });
  expect(cost.text).toMatch(/hệ thống hiển thị số tiền/);
  const preparation = await chat({ message: 'Cần chuẩn bị gì?', previousTopic: booking.topic });
  expect(preparation.text).toMatch(/yêu cầu chuẩn bị/);
  expect((await chat({ message: 'Cảm ơn Pô nha' })).title).toBe('Pô rất vui được giúp bạn 🐾');
});

test('carries a bounded topic and sends only allowlisted words when opted in', async () => {
  const classify = jest.fn(async () => 'contact');
  const chat = createSupportChat({ classify, directory: { readPublic: async () => ({ branches: [] }) } });
  expect((await chat({ message: 'Xem ở đâu?', previousTopic: 'orders' })).topic).toBe('orders');
  expect((await chat({ message: 'ở đâu?', previousTopic: '__proto__' })).topic).toBe('location');
  const message = 'Lịch và hàng synthetic-person@example.test 0987650000';
  expect((await chat({ message })).topic).toBe(null);
  expect(classify).not.toHaveBeenCalled();
  expect((await chat({ message, useAi: true, previousTopic: 'orders' })).topic).toBe('contact');
  expect(classify).toHaveBeenCalledWith(['lich', 'hang'], 'orders');
  await chat({ message: 'lịch và hàng lich@hang.example https://pawworldvn.shop/lich/hang', useAi: true });
  expect(classify).toHaveBeenLastCalledWith(['lich', 'hang'], null);
  classify.mockResolvedValueOnce('products');
  const result = await chat({ message: 'Dây để dắt cún và vòng để đeo cổ có bán không?', useAi: true });
  expect(result.topic).toBe('products');
  expect(classify.mock.lastCall[0]).toEqual(expect.arrayContaining(['day', 'cun', 'vong', 'deo', 'co', 'ban']));
});

test('explicit leash and collar requests still open products without a provider result', async () => {
  const classify = jest.fn(async () => null);
  const chat = createSupportChat({ classify });
  const message = 'Dây để dắt cún và vòng để đeo cổ có bán không?';
  expect(await chat({ message, useAi: true })).toMatchObject({ topic: 'products', actions: [{ href: '/products' }] });
  expect(classify).toHaveBeenCalledTimes(1);
  expect((await chat({ message: 'Có bán dây để dắt chó không?' })).topic).toBe('products');
  expect(classify).toHaveBeenCalledTimes(1);
  expect((await chat({ message: 'Dây để dắt cún dài bao nhiêu?' })).topic).toBeNull();
  expect((await chat({ message: 'Cún khó thở sau khi mua vòng để đeo cổ' })).topic).toBe('health');
});

test('Gemini is opt-in and reuses the configured server model and key when overrides are empty', async () => {
  const env = { GEMINI_MODEL: 'gemini-existing', GEMINI_API_KEY: 'synthetic-shared', SUPPORT_GEMINI_MODEL: '', SUPPORT_GEMINI_API_KEY: '' };
  const fetchImpl = jest.fn(async () => ({ ok: false, status: 503 }));
  expect(createSupportTopicProvider({ env, fetchImpl })).toBeNull();
  await createSupportTopicProvider({ env: { ...env, SUPPORT_GEMINI_ENABLED: 'true' }, fetchImpl })(['lich', 'hang'], null);
  expect(fetchImpl).toHaveBeenCalledWith(
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-existing:generateContent',
    expect.objectContaining({ headers: expect.objectContaining({ 'x-goog-api-key': 'synthetic-shared' }) })
  );
});

test('provider accepts only enum results and limits calls for the life of each process window', async () => {
  const result = { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"topic":"contact"}' }] } }] };
  const fetchImpl = jest.fn(async () => ({ ok: true, json: async () => result }));
  const logger = jest.fn();
  const env = { SUPPORT_GEMINI_ENABLED: 'true', SUPPORT_GEMINI_MODEL: 'gemini-test', SUPPORT_GEMINI_API_KEY: 'synthetic' };
  const create = () => createSupportTopicProvider({ env, fetchImpl, logger, clock: () => 0 });
  const select = create();
  expect(await select(['lich', 'hang'], 'orders')).toBe('contact');
  expect(fetchImpl.mock.calls[0][0]).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent');
  expect(JSON.stringify(logger.mock.calls)).not.toContain('synthetic');
  result.candidates[0].content.parts[0].text = '{"topic":"outside"}';
  expect(await select(['lich', 'hang'], null)).toBeNull();
  for (let call = 0; call < 59; call += 1) await select(['lich', 'hang'], null);
  expect(fetchImpl).toHaveBeenCalledTimes(60);
  fetchImpl.mockRejectedValueOnce(new Error('synthetic failure'));
  expect(await create()(['lich', 'hang'], null)).toBeNull();
});
