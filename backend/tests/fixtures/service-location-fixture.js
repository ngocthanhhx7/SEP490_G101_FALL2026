import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { serviceCatalogModule } from '../../src/routes/service-catalog.routes.js';
import { requestId, errorHandler } from '../../src/middlewares/http.js';
export const locationActors = { ADMIN: '507f1f77bcf86cd799439001', STAFF: '507f1f77bcf86cd799439002', CUSTOMER: '507f1f77bcf86cd799439003' };
export async function createServiceLocationFixture() {
  const replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  const connection = await mongoose.createConnection(replica.getUri(), { dbName: 'service_locations_isolated' }).asPromise();
  const sessionService = {
    authenticate: async req => {
      const role = req.get('x-test-role');
      return locationActors[role] ? { userId: locationActors[role], roles: [role], state: 'ACTIVE', expiresAt: Date.now() + 60000 } : null;
    },
    verifyCsrf: async (_actor, token) => token === 'fixture-csrf'
  };
  const module = serviceCatalogModule({ connection, config: { auth: { enabled: true } }, sessionService,
    priceProvider: { getActivePrice: async () => ({ amountVnd: 100000, currency: 'VND', unitLabel: 'buổi', version: 1, effectiveAt: new Date(0).toISOString() }) },
    catalogSettings: { isEnabledAt: async () => true } });
  await Promise.all(Object.values(connection.models).map(model => model.init()));
  const app = express(); app.use(express.json(), requestId); app.use(module.mount, module.router);
  app.use(errorHandler(() => {}));
  let index = 0;
  async function createService() {
    const actor = { userId: locationActors.ADMIN };
    const row = await module.catalog.create({ actor, body: { code: 'fixture-' + (++index), name: 'Dịch vụ mẫu ' + index,
      description: 'Dữ liệu tổng hợp kiểm thử', scope: 'Chăm sóc theo hướng dẫn', species: ['DOG'], state: 'ACTIVE',
      effectiveAt: new Date(Date.now() - 1000).toISOString(), reason: 'Tạo dịch vụ tổng hợp' } });
    await module.catalog.setPolicy({ actor, serviceId: row.id, body: { expectedVersion: 0, state: 'PUBLISHED', title: 'Chính sách mẫu',
      body: 'Nội dung chính sách tổng hợp', effectiveAt: new Date(Date.now() - 1000).toISOString(), reason: 'Chính sách tổng hợp' } });
    return row.id;
  }
  return { app, connection, catalog: module.catalog, createService, close: async () => { await connection.close(); await replica.stop(); } };
}
