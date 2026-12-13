import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Types } from 'mongoose';
import { startMemoryMongo } from './support/memory-mongo.js';
import { createProjectionReader, filters, openOverThreeDaysRows } from '../../../src/services/dashboards/read-projection.js';
import { createCustomerDashboardService } from '../../../src/services/dashboards/customer-dashboard.service.js';
import { createMongoOperationalDashboardRepository } from '../../../src/services/dashboards/mongo-operational-dashboard.repository.js';

// R51 · UC-77 View Customer Dashboard and the shared dashboard reader (UC-54, UC-81).
// Expected results come from Report 3 (II UC-77, III.7, GBR-26). Synthetic data only.
const NOW = Date.parse('2026-12-12T03:00:00Z');
const oid = () => new Types.ObjectId();
const actorOf = role => ({ userId: String(oid()), roles: [role], state: 'ACTIVE', expiresAt: Date.now() + 3600000 });
const customer = actorOf('CUSTOMER'), ownerId = new Types.ObjectId(customer.userId);

describe('DASH-OPER-01 readSnapshot', () => {
  let db, service, bookingId;
  const visit = (startAt, over = {}) => db.col('visits').insertOne({ bookingId, state: 'ASSIGNED', sitterId: oid(), startAt: new Date(startAt), endAt: new Date(Date.parse(startAt) + 3600000), ...over });
  const booking = over => db.col('bookings').insertOne({ customerId: ownerId, state: 'AWAITING_PAYMENT', paymentState: 'UNPAID', paymentDeadlineAt: new Date(NOW + 1), createdAt: new Date(NOW), ...over });
  const read = query => service.read({ actor: customer, query });
  const metric = async key => (await read({})).data.metrics.find(row => row.key === key).value;
  beforeAll(async () => {
    db = await startMemoryMongo('synthetic_r51_dashboards');
    for (const name of ['visits', 'bookings', 'users']) await db.connection.db.createCollection(name);
    service = createCustomerDashboardService({ repository: createMongoOperationalDashboardRepository({ connection: db.connection, cursorSecret: 'synthetic-r51-dashboard-cursor-secret', clock: () => NOW }) });
  }, 600000);
  afterAll(async () => { await db?.stop(); }, 30000);
  beforeEach(async () => { await db.clear(); bookingId = oid(); await db.col('bookings').insertOne({ _id: bookingId, customerId: ownerId, state: 'CONFIRMED', paymentState: 'PAID' }); });

  it('DASH-OPER-01-UTCID01 sorts upcoming visits by start time with service, sitter, and pet names', async () => {
    const sitterId = oid(); await db.col('users').insertOne({ _id: sitterId, displayName: 'Người chăm sóc giả lập' });
    await visit('2026-12-14T03:00:00Z'); await visit('2026-12-13T03:00:00Z', { sitterId, snapshots: { serviceName: 'Dắt đi dạo', pets: [{ name: 'Mực' }] } });
    const { data } = await read({ group: 'upcoming' });
    expect(data.items.map(row => row.startsAt)).toEqual(['2026-12-13T03:00:00.000Z', '2026-12-14T03:00:00.000Z']);
    expect(data.items[0]).toMatchObject({ serviceName: 'Dắt đi dạo', sitterName: 'Người chăm sóc giả lập', petNames: ['Mực'], state: 'ASSIGNED' });
  });
  it('DASH-OPER-01-UTCID02 lists and counts only visits belonging to the authenticated customer', async () => {
    const foreign = oid(); await db.col('bookings').insertOne({ _id: foreign, customerId: oid() });
    await visit('2026-12-13T03:00:00Z'); await visit('2026-12-13T04:00:00Z', { bookingId: foreign });
    const { data } = await read({});
    expect(data.items).toHaveLength(1);
    expect(data.metrics.find(row => row.key === 'upcomingVisits').value).toBe(1);
  });
  it('DASH-OPER-01-UTCID03 counts awaiting-payment booking 1 ms before deadline and excludes expired at now', async () => {
    await booking({}); await booking({ paymentDeadlineAt: new Date(NOW) }); await booking({ paymentState: 'PAID' });
    expect(await metric('awaitingPaymentBookings')).toBe(1);
  });
  it('DASH-OPER-01-UTCID04 shows in-progress visit ahead of upcoming visit in next group', async () => {
    await visit('2026-12-12T05:00:00Z'); await visit('2026-12-12T02:00:00Z', { state: 'IN_PROGRESS' });
    expect((await read({ group: 'next', limit: '1' })).data.items.map(row => row.state)).toEqual(['IN_PROGRESS']);
  });
  it('DASH-OPER-01-UTCID05 rejects unsupported keyword search parameter', async () => {
    await expect(read({ search: 'Mực' })).rejects.toMatchObject({ status: 422 });
  });
});

describe('DASH-READ-01 filters', () => {
  it('DASH-READ-01-UTCID01 accepts date range, group, and limit using Vietnam time zone', () => {
    expect(filters({ from: '2026-12-01', to: '2026-12-31', group: 'upcoming', limit: '10' }, true)).toEqual({ from: '2026-12-01', to: '2026-12-31', group: 'upcoming', limit: 10, timeZone: 'Asia/Ho_Chi_Minh' });
  });
  it('DASH-READ-01-UTCID02 rejects invalid calendar date, inverted date range, or unknown parameter', () => {
    for (const query of [{ from: '2026-02-30' }, { from: '2026-12-02', to: '2026-12-01' }, { customerId: 'x' }]) expect(() => filters(query, true)).toThrow(expect.objectContaining({ status: 422 }));
  });
  it('DASH-READ-01-UTCID03 accepts limit 1 and 50 and rejects 0 and 51', () => {
    expect([filters({ limit: '1' }).limit, filters({ limit: '50' }).limit]).toEqual([1, 50]);
    for (const limit of ['0', '51']) expect(() => filters({ limit })).toThrow(expect.objectContaining({ status: 422 }));
  });
});

describe('DASH-READ-02 read', () => {
  const setup = (patch = {}) => {
    const repository = { readSnapshot: jest.fn(async ({ scope }) => ({ ready: true, scope, sourceVersion: 'v1', asOf: '2026-12-12T03:00:00Z', metrics: { upcomingVisits: 1, awaitingPaymentBookings: 0 }, items: [], nextCursor: null, ...patch })) };
    return { repository, service: createCustomerDashboardService({ repository }) };
  };
  it('DASH-READ-02-UTCID01 reads dashboard metrics scoped to authenticated actor', async () => {
    const { service, repository } = setup();
    await expect(service.read({ actor: customer, query: {} })).resolves.toMatchObject({ data: { kind: 'customer-dashboard', asOf: '2026-12-12T03:00:00.000Z', metrics: [{ value: 1 }, { value: 0 }] } });
    expect(repository.readSnapshot.mock.calls[0][0].scope).toEqual({ kind: 'customer-dashboard', userId: customer.userId, targetId: customer.userId });
  });
  it('DASH-READ-02-UTCID02 rejects wrong role or expired session before reading repository', async () => {
    const { service, repository } = setup();
    await expect(service.read({ actor: actorOf('STAFF') })).rejects.toMatchObject({ status: 403 });
    await expect(service.read({ actor: { ...customer, expiresAt: Date.now() - 1 } })).rejects.toMatchObject({ status: 401 });
    expect(repository.readSnapshot).not.toHaveBeenCalled();
  });
  it('DASH-READ-02-UTCID03 fails with 503 if repository returns snapshot scoped to another user', async () => {
    const { service } = setup({ scope: { kind: 'customer-dashboard', userId: String(oid()), targetId: String(oid()) } });
    await expect(service.read({ actor: customer })).rejects.toMatchObject({ status: 503, code: 'INVALID_PROJECTION' });
  });
  it('DASH-READ-02-UTCID04 returns pending state instead of fabricating numbers when repository is absent', async () => {
    await expect(createProjectionReader({ kind: 'customer-dashboard', roles: ['CUSTOMER'], project: () => ({}) }).read({ actor: customer })).resolves.toEqual({ pending: true, kind: 'customer-dashboard' });
  });
});

describe('DASH-READ-03 openOverThreeDaysRows', () => {
  const row = (over = {}) => ({ id: String(oid()), kind: 'COMPLAINT', code: 'KN-0001', customerName: 'Khách giả lập', bookingId: String(oid()), orderId: null, referenceCode: null, openDays: 4, openedAt: '2026-12-08T03:00:00Z', state: 'OPEN', ...over });
  it('DASH-READ-03-UTCID01 returns complaints and incidents open over 3 days with customer, reference, and age', () => {
    expect(openOverThreeDaysRows([row(), row({ kind: 'INCIDENT', code: 'SC-0001' })])).toMatchObject([{ kind: 'COMPLAINT', customerName: 'Khách giả lập', openDays: 4 }, { kind: 'INCIDENT', code: 'SC-0001' }]);
  });
  it('DASH-READ-03-UTCID02 throws 503 on duplicate row or unknown kind', () => {
    const duplicate = row();
    for (const rows of [[duplicate, duplicate], [row({ kind: 'KHAC' })]]) expect(() => openOverThreeDaysRows(rows)).toThrow(expect.objectContaining({ status: 503 }));
  });
  it('DASH-READ-03-UTCID03 rejects case open only 2 days and enforces max 50 rows', () => {
    expect(() => openOverThreeDaysRows([row({ openDays: 2 })])).toThrow(expect.objectContaining({ status: 503 }));
    expect(openOverThreeDaysRows(Array.from({ length: 50 }, () => row()))).toHaveLength(50);
    expect(() => openOverThreeDaysRows(Array.from({ length: 51 }, () => row()))).toThrow(expect.objectContaining({ status: 503 }));
  });
});
