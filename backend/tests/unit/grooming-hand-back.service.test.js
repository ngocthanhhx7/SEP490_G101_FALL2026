import { afterAll, beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose, { Types } from 'mongoose';
import { createGroomingHandBack } from '../../src/services/grooming/grooming-hand-back.service.js';
import { provisionFinanceSources } from '../../src/services/settlements/source-provisioning.js';
import { hasUnpaidGrooming } from '../../src/services/grooming/grooming-unpaid.service.js';
import { calculateGroomingPayable } from '../../src/services/grooming/grooming-payable.service.js';
import { createBillingDocumentsService } from '../../src/services/billing/billing-documents.service.js';
import { reportSources } from '../../src/services/dashboards/operational-report-sources.js';

const nowMs = Date.parse('2026-12-11T03:00:00Z');
const oid = () => new Types.ObjectId();
const staffId = oid();
const actor = { userId: String(staffId), roles: ['STAFF'], state: 'ACTIVE' };
let replica, connection, service, payos;
const col = name => connection.db.collection(name);

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_uc60_hand_back' }).asPromise();
  for (const name of ['users', 'groomingappointments', 'notifications']) await connection.db.createCollection(name);
  await provisionFinanceSources(connection);
}, 600000);
afterAll(async () => { await connection?.close(); await replica?.stop(); }, 30000);
beforeEach(async () => {
  for (const { name } of await connection.db.listCollections({}, { nameOnly: true }).toArray()) await col(name).deleteMany({});
  await col('users').insertOne({ _id: staffId, roles: ['STAFF'], state: 'ACTIVE' });
  payos = {
    createPaymentLink: jest.fn(async ({ orderCode }) => ({ paymentLinkId: `link-${orderCode}`, qrCode: 'synthetic-qr' })),
    getPaymentLink: jest.fn(async orderCode => ({ orderCode, amount: 50000, amountPaid: 0, providerStatus: 'PENDING' })),
    cancelPaymentLink: jest.fn(async orderCode => ({ orderCode, amount: 50000, amountPaid: 0, providerStatus: 'CANCELLED' }))
  };
  service = createGroomingHandBack({ connection, clock: () => nowMs, payos });
});


async function seed({ prepaid = false, status = 'CHECKED_IN', petStatus = 'READY' } = {}) {
  const doc = {
    _id: oid(), customerId: oid(), code: 'GR-UC60', status, version: 0,
    createdChannel: prepaid ? 'COUNTER' : 'ONLINE',
    pricing: { totalVnd: 100000, pickupFeeVnd: 0 },
    pets: [{ _id: oid(), petId: oid(), status: petStatus, finalPriceVnd: 100000,
      petSnapshot: { name: 'Milo' }, handedBack: true }],
    shopPayments: [], tips: [],
    ...(prepaid ? { prepaid: { amountVnd: 100000 }, payment: { amountVnd: 100000 } } : {})
  };
  await col('groomingappointments').insertOne(doc);
  return { ...doc, id: String(doc._id) };
}
const cash = (doc, body = {}) => service.recordCashPayment(actor, doc.id, { expectedVersion: 0, cashGivenVnd: 150000, ...body });
const qr = (doc, body = {}, key = `unit-uc60-${String(oid())}`) => service.createVietQrPayment(actor, doc.id, { expectedVersion: 0, ...body }, key);
const read = doc => col('groomingappointments').findOne({ _id: doc._id });
async function webhook(intentView, { eventId = `event-${String(oid())}`, reference = `bank-${String(oid())}` } = {}) {
  const intent = await col('paymentintents').findOne({ _id: new Types.ObjectId(intentView.intentId) });
  const input = {
    eventId,
    receipt: { receivedAt: new Date(nowMs).toISOString(), providerCode: '00', currency: 'VND',
      amountVnd: intent.amountVnd, providerOrderCode: intent.providerReference,
      providerPaymentLinkId: intent.paymentLinkId, providerTransactionReference: reference },
    decision: { type: 'MARK_PAID', intentId: String(intent._id), expectedIntentVersion: intent.version }
  };
  return { input, result: await service.recordVietQrWebhook(input) };
}

describe('UC-60 service guards X1-X4', () => {
  test('X1 debt rejects tip-only cash and VietQR without writing or calling payOS', async () => {
    const doc = await seed();
    for (const collect of [cash, qr]) {
      await expect(collect(doc, { amountVnd: 0, tipVnd: 50000 }))
        .rejects.toMatchObject({ status: 422, code: 'VALIDATION_FAILED', details: { field: 'amountVnd' } });
    }
    expect(await read(doc)).toMatchObject({ version: 0, shopPayments: [], tips: [] });
    expect(await col('paymentintents').countDocuments()).toBe(0);
    expect(payos.createPaymentLink).not.toHaveBeenCalled();
  });

  test('X1 positive service payment includes tip once; prepaid ready appointment permits zero service with tip', async () => {
    const debt = await seed();
    await cash(debt, { amountVnd: 50000, tipVnd: 20000 });
    expect(await read(debt)).toMatchObject({ shopPayments: [{ amountVnd: 50000, tipVnd: 20000 }], tips: [{ amountVnd: 20000 }] });
    const prepaid = await seed({ prepaid: true });
    const result = await cash(prepaid, { amountVnd: 0, tipVnd: 50000, cashGivenVnd: 50000 });
    expect(result).toMatchObject({ amountVnd: 0, tipVnd: 50000, status: 'CHECKED_IN', payable: { remainingDueVnd: 0 } });
    const stored = await read(prepaid);
    expect(stored.shopPayments).toHaveLength(1);
    expect(stored.tips).toHaveLength(1);
    expect(stored.tips[0]).not.toHaveProperty('sitterId');
  });

  test.each(['completeHandBack', 'handBackUnpaid'])('X2 %s cancels all pending intents atomically and leaves them pending on version conflict', async method => {
    const doc = await seed({ prepaid: method === 'completeHandBack' });
    const intent = await qr(doc, { ...(method === 'completeHandBack' ? { amountVnd: 0 } : {}), tipVnd: 50000 });
    const body = { expectedVersion: 99, ...(method === 'handBackUnpaid' ? { reason: 'Khách trả sau' } : {}) };
    await expect(service[method](actor, doc.id, body)).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
    expect(await col('paymentintents').findOne({ _id: new Types.ObjectId(intent.intentId) })).toMatchObject({ state: 'PENDING', version: 1 });
    expect((await read(doc)).status).toBe('CHECKED_IN');
    await service[method](actor, doc.id, { ...body, expectedVersion: (await read(doc)).version });
    expect(await col('paymentintents').findOne({ _id: new Types.ObjectId(intent.intentId) }))
      .toMatchObject({ state: 'CANCELLED', cancelReason: 'APPOINTMENT_CLOSED', cancelledAt: new Date(nowMs), version: 2 });
    expect((await read(doc)).status).toBe(method === 'completeHandBack' ? 'HANDED_BACK_PAID' : 'NOT_PAID');
  });

  test.each(['completeHandBack', 'handBackUnpaid'])('X3 late paid webhook after %s is refunded fully once for event and bank-reference replays', async method => {
    const doc = await seed({ prepaid: method === 'completeHandBack' });
    const intent = await qr(doc, { tipVnd: 50000 });
    await service[method](actor, doc.id, { expectedVersion: (await read(doc)).version, ...(method === 'handBackUnpaid' ? { reason: 'Khách trả sau' } : {}) });
    const before = await read(doc);
    const { input, result } = await webhook(intent);
    expect(result).toMatchObject({ status: 'RECONCILIATION_REQUIRED', reason: 'APPOINTMENT_CLOSED' });
    expect(await service.recordVietQrWebhook(input)).toMatchObject({ status: 'DUPLICATE' });
    expect(await service.recordVietQrWebhook({ ...input, eventId: `${input.eventId}-retry` })).toMatchObject({ status: 'DUPLICATE' });
    expect(await read(doc)).toEqual(before);
    expect(await col('payments').countDocuments()).toBe(1);
    const refund = await col('refunds').findOne({ sourceType: 'PAYOS_LATE_PAYMENT' });
    expect(refund).toMatchObject({ amountVnd: intent.amountVnd, state: 'RECORDED' });
    expect(refund.reason).toContain('đã đóng');
    expect(await col('refunds').countDocuments()).toBe(1);
    if (method === 'handBackUnpaid') {
      const newQr = await qr(doc, { expectedVersion: (await read(doc)).version, tipVnd: 30000 });
      expect((await webhook(newQr)).result.status).toBe('APPLIED');
      expect(await read(doc)).toMatchObject({ status: 'HANDED_BACK_PAID', outstandingAmountVnd: 0,
        shopPayments: [{ amountVnd: 100000, tipVnd: 30000 }] });
    }
  });

  test.each(['completeHandBack', 'handBackUnpaid'])('X2 %s rolls back intent cancellation if the following appointment write fails', async method => {
    const doc = await seed({ prepaid: method === 'completeHandBack' });
    const intent = await qr(doc, { tipVnd: 50000 });
    const current = await read(doc);
    const originalCollection = connection.db.collection.bind(connection.db);
    let cancellationWritten = false;
    const collectionSpy = jest.spyOn(connection.db, 'collection').mockImplementation(name => {
      const collection = originalCollection(name);
      if (name === 'paymentintents') {
        const originalUpdate = collection.updateMany.bind(collection);
        collection.updateMany = async (...args) => {
          const result = await originalUpdate(...args);
          cancellationWritten = true;
          return result;
        };
      }
      if (name === 'groomingappointments') collection.updateOne = async () => { throw new Error('Synthetic appointment write failed'); };
      return collection;
    });
    try {
      await expect(service[method](actor, doc.id, { expectedVersion: current.version,
        ...(method === 'handBackUnpaid' ? { reason: 'Khách trả sau' } : {}) })).rejects.toThrow('Synthetic appointment write failed');
    } finally { collectionSpy.mockRestore(); }
    expect(cancellationWritten).toBe(true);
    expect(await read(doc)).toEqual(current);
    expect(await col('paymentintents').findOne({ _id: new Types.ObjectId(intent.intentId) })).toMatchObject({ state: 'PENDING', version: 1 });
  });

  test('Leader 1 QR reserved before payOS survives closing during provider creation and refunds a late transfer exactly once', async () => {
    const doc = await seed({ prepaid: true });
    let orderCode;
    payos.createPaymentLink.mockImplementationOnce(async () => {
      const reserved = await col('paymentintents').findOne({ groomingAppointmentId: doc._id });
      orderCode = reserved.providerReference;
      expect(reserved).toMatchObject({ state: 'PENDING', linkState: 'CREATING', amountVnd: 50000, billAmountVnd: 0,
        linkRequestedAt: new Date(nowMs) });
      expect(reserved).not.toHaveProperty('qrCode');
      await service.completeHandBack(actor, doc.id, { expectedVersion: (await read(doc)).version });
      return { paymentLinkId: 'link-after-close', qrCode: 'synthetic' };
    });
    await expect(qr(doc, { expectedVersion: undefined, tipVnd: 50000 })).rejects.toMatchObject({ status: 409, code: 'GROOMING_HAND_BACK_NOT_READY' });
    const reserved = await col('paymentintents').findOne({ groomingAppointmentId: doc._id });
    expect(reserved).toMatchObject({ providerReference: orderCode, state: 'CANCELLED', cancelReason: 'APPOINTMENT_CLOSED' });
    expect(reserved).not.toHaveProperty('qrCode');
    expect(payos.cancelPaymentLink).toHaveBeenCalledWith(Number(orderCode), expect.any(String));
    const closed = await read(doc);
    expect(closed.status).toBe('HANDED_BACK_PAID');
    const { input, result } = await webhook({ intentId: String(reserved._id) });
    expect(result).toMatchObject({ status: 'RECONCILIATION_REQUIRED', reason: 'APPOINTMENT_CLOSED' });
    expect(await service.recordVietQrWebhook(input)).toMatchObject({ status: 'DUPLICATE' });
    expect(await service.recordVietQrWebhook({ ...input, eventId: `${input.eventId}-new` })).toMatchObject({ status: 'DUPLICATE' });
    expect(await read(doc)).toEqual(closed);
    expect(await col('refunds').findOne({ sourceType: 'PAYOS_LATE_PAYMENT' })).toMatchObject({ amountVnd: 50000 });
    expect(await col('refunds').countDocuments()).toBe(1);
  });

  test('legacy intent recipient is preserved in storage while summary omits recipient fields', async () => {
    const doc = await seed();
    const intent = await qr(doc, { tipVnd: 50000 });
    const sitterId = oid();
    await col('paymentintents').updateOne({ _id: new Types.ObjectId(intent.intentId) }, { $set: { tipSitterId: sitterId } });
    await webhook(intent);
    const stored = await read(doc);
    expect(stored.tips[0].sitterId).toEqual(sitterId);
    const summary = await service.getSummary(actor, doc.id);
    expect(summary.tips[0]).toMatchObject({ amountVnd: 50000, paymentId: stored.shopPayments[0].paymentId });
    expect(summary.tips[0]).not.toHaveProperty('sitterId');
    expect(summary.activeVietQr).not.toHaveProperty('tipSitterId');
  });

  test('X2 QR transaction conflicts with another Staff closing after its fresh appointment read', async () => {
    const doc = await seed({ prepaid: true });
    const otherStaffId = oid();
    const otherActor = { ...actor, userId: String(otherStaffId) };
    await col('users').insertOne({ _id: otherStaffId, state: 'ACTIVE', roles: ['STAFF'] });
    let releaseQr, signalRead;
    const paused = new Promise(resolve => { signalRead = resolve; });
    const resume = new Promise(resolve => { releaseQr = resolve; });
    const originalCollection = connection.db.collection.bind(connection.db);
    let intercepted = false;
    const collectionSpy = jest.spyOn(connection.db, 'collection').mockImplementation(name => {
      const collection = originalCollection(name);
      if (name === 'groomingappointments') {
        const originalFind = collection.findOne.bind(collection);
        collection.findOne = async (filter, options) => {
          const result = await originalFind(filter, options);
          if (options?.session && !intercepted) {
            intercepted = true;
            signalRead();
            await resume;
          }
          return result;
        };
      }
      return collection;
    });
    const creating = qr(doc, { tipVnd: 50000 }).then(value => ({ value }), error => ({ error }));
    try {
      await paused;
      await service.completeHandBack(otherActor, doc.id, { expectedVersion: 0 });
    } finally {
      releaseQr();
      collectionSpy.mockRestore();
    }
    expect((await creating).error).toMatchObject({ status: 409 });
    expect((await read(doc)).status).toBe('HANDED_BACK_PAID');
    expect(await col('paymentintents').countDocuments({ state: 'PENDING' })).toBe(0);
  });

  test.each(['HANDED_BACK_PAID', 'CLOSED_NO_CHARGE'])('X3 pending intent for already closed %s goes to reconciliation', async status => {
    const doc = await seed({ prepaid: true });
    const intent = await qr(doc, { tipVnd: 50000 });
    await col('groomingappointments').updateOne({ _id: doc._id }, { $set: { status } });
    expect((await webhook(intent)).result).toMatchObject({ status: 'RECONCILIATION_REQUIRED', reason: 'APPOINTMENT_CLOSED' });
    expect(await read(doc)).toMatchObject({ status, shopPayments: [], tips: [] });
    expect(await col('refunds').findOne({ sourceType: 'PAYOS_LATE_PAYMENT' })).toMatchObject({ amountVnd: 50000 });
  });

  test('X4 cash service requires expectedVersion and rejects a second call with the same version', async () => {
    const doc = await seed();
    await expect(service.recordCashPayment(actor, doc.id, { cashGivenVnd: 150000 }))
      .rejects.toMatchObject({ status: 422, code: 'VALIDATION_FAILED', details: { field: 'expectedVersion' } });
    await cash(doc, { amountVnd: 50000, tipVnd: 20000 });
    await expect(cash(doc, { amountVnd: 50000, tipVnd: 20000 })).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
    expect((await read(doc)).shopPayments).toHaveLength(1);
  });

  test('tip-only VietQR charges the tip and records one tip without recipient on duplicate callbacks', async () => {
    const doc = await seed({ prepaid: true });
    const intent = await qr(doc, { amountVnd: 0, tipVnd: 50000 });
    expect(payos.createPaymentLink).toHaveBeenCalledWith(expect.objectContaining({ amount: 50000 }));
    expect(await col('paymentintents').findOne({ _id: new Types.ObjectId(intent.intentId) })).not.toHaveProperty('tipSitterId');
    const { input } = await webhook(intent);
    await service.recordVietQrWebhook(input);
    const stored = await read(doc);
    expect(stored.shopPayments).toHaveLength(1);
    expect(stored.shopPayments[0]).toMatchObject({ amountVnd: 0, tipVnd: 50000 });
    expect(stored.tips).toHaveLength(1);
    expect(stored.tips[0]).not.toHaveProperty('sitterId');
  });
});

describe('UC-60 legacy handed-back debt regression', () => {
  async function seedHandedBackDebt(paidVnd = 20000) {
    const doc = await seed({ status: 'HANDED_BACK_PAID' });
    const paidAt = new Date(nowMs - 60000);
    await col('groomingappointments').updateOne({ _id: doc._id }, { $set: {
      handedBackAt: paidAt,
      closedAt: paidAt,
      outstandingAmountVnd: 100000 - paidVnd,
      shopPayments: [{ paymentId: 'legacy-underpaid-cash', method: 'CASH', amountVnd: paidVnd, tipVnd: 0, paidAt }],
      payment: { method: 'CASH', amountVnd: paidVnd, tipVnd: 0, paidAt }
    } });
    return doc;
  }

  test('HANDED_BACK_PAID with remaining service debt permits partial and full cash collection and lifts the booking hold', async () => {
    const doc = await seedHandedBackDebt();
    const summary = await service.getSummary(actor, doc.id);
    expect(summary).toMatchObject({ status: 'HANDED_BACK_PAID', canTakePayment: true, canTakeTipOnly: false,
      payable: { remainingDueVnd: 80000 } });
    expect(await hasUnpaidGrooming(connection, doc.customerId)).toBe(true);
    const partial = await cash(doc, { amountVnd: 30000, cashGivenVnd: 30000 });
    expect(partial).toMatchObject({ amountVnd: 30000, tipVnd: 0, status: 'HANDED_BACK_PAID', payable: { remainingDueVnd: 50000 } });
    expect((await read(doc)).outstandingAmountVnd).toBe(50000);
    expect(await hasUnpaidGrooming(connection, doc.customerId)).toBe(true);
    const full = await cash(doc, { expectedVersion: partial.version, cashGivenVnd: 50000 });
    expect(full).toMatchObject({ amountVnd: 50000, tipVnd: 0, status: 'HANDED_BACK_PAID', payable: { remainingDueVnd: 0 } });
    expect((await read(doc)).outstandingAmountVnd).toBe(0);
    expect((await read(doc)).shopPayments.map(payment => payment.amountVnd)).toEqual([20000, 30000, 50000]);
    expect((await read(doc)).tips).toEqual([]);
    expect(await hasUnpaidGrooming(connection, doc.customerId)).toBe(false);
    expect((await service.getSummary(actor, doc.id)).canTakePayment).toBe(false);
  });

  test.each([['cash', cash], ['VietQR', qr]])('HANDED_BACK_PAID debt rejects %s with a tip before recording money', async (_method, collect) => {
    const doc = await seedHandedBackDebt();
    const before = await read(doc);
    await expect(collect(doc, { amountVnd: 30000, tipVnd: 10000 }))
      .rejects.toMatchObject({ status: 422, code: 'VALIDATION_FAILED', details: { field: 'tipVnd' } });
    expect(await read(doc)).toEqual(before);
    expect(await col('paymentintents').countDocuments()).toBe(0);
    expect(payos.createPaymentLink).not.toHaveBeenCalled();
  });

  test.each([['cash', cash], ['VietQR', qr]])('HANDED_BACK_PAID debt rejects a zero-service %s collection', async (_method, collect) => {
    const doc = await seedHandedBackDebt();
    const before = await read(doc);
    await expect(collect(doc, { amountVnd: 0, tipVnd: 0 }))
      .rejects.toMatchObject({ status: 422, code: 'VALIDATION_FAILED', details: { field: 'amountVnd' } });
    expect(await read(doc)).toEqual(before);
    expect(await col('paymentintents').countDocuments()).toBe(0);
  });

  test('fully paid HANDED_BACK_PAID still rejects cash and VietQR with 409', async () => {
    const doc = await seedHandedBackDebt(100000);
    for (const collect of [cash, qr]) {
      for (const tipVnd of [0, 10000]) await expect(collect(doc, { tipVnd })).rejects.toMatchObject({ status: 409 });
    }
    expect((await read(doc)).shopPayments).toHaveLength(1);
    expect(await col('paymentintents').countDocuments()).toBe(0);
    expect(await hasUnpaidGrooming(connection, doc.customerId)).toBe(false);
  });

  test('HANDED_BACK_PAID service-debt VietQR settles once for repeated events and bank references', async () => {
    const doc = await seedHandedBackDebt();
    expect(await hasUnpaidGrooming(connection, doc.customerId)).toBe(true);
    const intent = await qr(doc, { amountVnd: 80000, tipVnd: 0 });
    expect(payos.createPaymentLink).toHaveBeenCalledWith(expect.objectContaining({ amount: 80000 }));
    const { input, result } = await webhook(intent);
    expect(result.status).toBe('APPLIED');
    expect(await service.recordVietQrWebhook(input)).toMatchObject({ status: 'DUPLICATE' });
    expect(await service.recordVietQrWebhook({ ...input, eventId: `${input.eventId}-new-event` })).toMatchObject({ status: 'DUPLICATE' });
    const stored = await read(doc);
    expect(stored).toMatchObject({ status: 'HANDED_BACK_PAID', tips: [], outstandingAmountVnd: 0 });
    expect(stored.shopPayments).toHaveLength(2);
    expect(stored.shopPayments[1]).toMatchObject({ amountVnd: 80000, tipVnd: 0, method: 'VIETQR' });
    expect(await hasUnpaidGrooming(connection, doc.customerId)).toBe(false);
    expect(await col('refunds').countDocuments()).toBe(0);
  });

  test('HANDED_BACK_PAID debt with a pending tip intent reconciles and refunds the full transfer once without changing the appointment', async () => {
    const doc = await seedHandedBackDebt();
    const intentId = oid();
    await col('paymentintents').insertOne({ _id: intentId, kind: 'GROOMING_PAYMENT', provider: 'PAYOS',
      groomingAppointmentId: doc._id, customerId: doc.customerId, staffId,
      providerReference: 'legacy-closed-tip-123', paymentLinkId: 'legacy-closed-tip-link',
      amountVnd: 100000, billAmountVnd: 80000, tipVnd: 20000, currency: 'VND', state: 'PENDING', version: 0,
      createdAt: new Date(nowMs - 60000), expiresAt: new Date(nowMs + 60000) });
    const before = await read(doc);
    const { input, result } = await webhook({ intentId: String(intentId) });
    expect(result.status).toBe('RECONCILIATION_REQUIRED');
    expect(await service.recordVietQrWebhook(input)).toMatchObject({ status: 'DUPLICATE' });
    expect(await service.recordVietQrWebhook({ ...input, eventId: `${input.eventId}-new-event` })).toMatchObject({ status: 'DUPLICATE' });
    expect(await read(doc)).toEqual(before);
    expect(await col('payments').countDocuments({ groomingAppointmentId: doc._id, state: 'RECONCILIATION_REQUIRED' })).toBe(1);
    const refunds = await col('refunds').find({ appointmentId: doc._id, sourceType: 'PAYOS_LATE_PAYMENT' }).toArray();
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({ amountVnd: 100000, state: 'RECORDED' });
    expect(await hasUnpaidGrooming(connection, doc.customerId)).toBe(true);
  });
});

describe('UC-60 Leader 1 durable VietQR reservation', () => {
  test('successful creation publishes READY after reserving the reference and summary blocks closing', async () => {
    const doc = await seed({ prepaid: true });
    payos.createPaymentLink.mockImplementationOnce(async ({ orderCode }) => {
      const reserved = await col('paymentintents').findOne({ providerReference: String(orderCode) });
      expect(reserved).toMatchObject({ state: 'PENDING', linkState: 'CREATING', version: 0 });
      expect((await read(doc)).version).toBe(1);
      const summary = await service.getSummary(actor, doc.id);
      expect(summary).toMatchObject({ hasPendingVietQr: true, activeVietQr: { linkState: 'CREATING', qrCode: null } });
      return { paymentLinkId: 'ready-link', qrCode: 'ready-qr', checkoutUrl: 'https://pay.payos.vn/web/ready-link' };
    });
    const intent = await qr(doc, { amountVnd: 0, tipVnd: 50000 });
    expect(intent).toMatchObject({ state: 'PENDING', linkState: 'READY', qrCode: 'ready-qr' });
    expect(await col('paymentintents').findOne({ _id: new Types.ObjectId(intent.intentId) }))
      .toMatchObject({ linkState: 'READY', version: 1, paymentLinkId: 'ready-link', qrCode: 'ready-qr' });
    expect(await service.getSummary(actor, doc.id)).toMatchObject({ hasPendingVietQr: true, activeVietQr: { linkState: 'READY' } });
  });

  test('provider timeout keeps a cancelled reference for reconciliation and the same key returns MSG32 without another provider call', async () => {
    const doc = await seed({ prepaid: true });
    payos.createPaymentLink.mockRejectedValueOnce(new Error('Synthetic provider timeout'));
    const key = 'leader-1-provider-timeout';
    await expect(qr(doc, { tipVnd: 50000 }, key)).rejects.toMatchObject({ status: 502, code: 'GROOMING_VIETQR_UNAVAILABLE', details: { messageCode: 'MSG32' } });
    const reserved = await col('paymentintents').findOne({ groomingAppointmentId: doc._id });
    expect(reserved).toMatchObject({ state: 'CANCELLED', linkState: 'FAILED', cancelReason: 'PROVIDER_LINK_FAILED', amountVnd: 50000 });
    expect(reserved.providerReference).toBe(String(payos.createPaymentLink.mock.calls[0][0].orderCode));
    expect(reserved).not.toHaveProperty('qrCode');
    await expect(qr(doc, { tipVnd: 50000 }, key)).rejects.toMatchObject({ status: 502, code: 'GROOMING_VIETQR_UNAVAILABLE', details: { messageCode: 'MSG32' } });
    expect(payos.createPaymentLink).toHaveBeenCalledTimes(1);
    const before = await read(doc);
    const { input, result } = await webhook({ intentId: String(reserved._id) });
    expect(result.status).toBe('RECONCILIATION_REQUIRED');
    expect(await service.recordVietQrWebhook(input)).toMatchObject({ status: 'DUPLICATE' });
    expect(await read(doc)).toEqual(before);
    const refunds = await col('refunds').find({ sourceType: 'PAYOS_LATE_PAYMENT' }).toArray();
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({ amountVnd: 50000 });
    expect(refunds[0].reason).not.toContain('đã thay');
  });

  test('same idempotency key while CREATING reports COMMAND_PENDING and never creates a second provider link', async () => {
    const doc = await seed({ prepaid: true });
    let signal, finish;
    const started = new Promise(resolve => { signal = resolve; });
    const providerResult = new Promise(resolve => { finish = resolve; });
    payos.createPaymentLink.mockImplementationOnce(() => { signal(); return providerResult; });
    const key = 'leader-1-creating-replay';
    const first = qr(doc, { tipVnd: 50000 }, key);
    try {
      await started;
      await expect(qr(doc, { tipVnd: 50000 }, key)).rejects.toMatchObject({ status: 409, code: 'COMMAND_PENDING',
        message: 'Mã VietQR đang được tạo, vui lòng thử lại sau giây lát.' });
      expect(payos.createPaymentLink).toHaveBeenCalledTimes(1);
      expect(await col('paymentintents').countDocuments({ groomingAppointmentId: doc._id })).toBe(1);
    } finally {
      finish({ paymentLinkId: 'resumed-link', qrCode: 'resumed-qr' });
      await first;
    }
  });
});

describe('UC-60 Leader 2 legacy collection ledger preservation', () => {
  const oldDate = new Date('2026-12-02T03:00:00Z');
  const legacySitter = oid();
  const variants = ['CASH', 'VIETQR'].flatMap(method => [false, true].flatMap(emptyShop =>
    [false, true].map(emptyTips => [method, emptyShop, emptyTips])));

  async function legacy({ emptyShop = true, emptyTips = true, counter = false, partial = false, directReference = false } = {}) {
    const doc = await seed();
    const oldAmount = partial ? 40000 : counter ? 130000 : 100000;
    const oldPayment = { method: 'VIETQR', amountVnd: oldAmount, tipVnd: 20000, paidAt: oldDate,
      receivedBy: staffId, cashGivenVnd: 150000, changeVnd: 30000,
      payosOrderCode: `legacy-${doc.id}`, tipSitterId: legacySitter,
      ...(directReference ? { providerTransactionReference: `old-bank-${doc.id}` } : {}) };
    await col('groomingappointments').updateOne({ _id: doc._id }, {
      $set: { payment: oldPayment, createdAt: new Date(+oldDate - 86400000), updatedAt: oldDate,
        ...(emptyShop ? { shopPayments: [] } : {}), ...(emptyTips ? { tips: [] } : {}),
        ...(counter ? { createdChannel: 'COUNTER', prepaid: { amountVnd: 100000, paidAt: new Date(+oldDate - 86400000), method: 'COUNTER_CASH' },
          'pets.0.surchargeConsent': true, 'pets.0.surchargeVnd': 30000 } : {}),
        ...(partial ? { status: 'NOT_PAID', handedBackAt: oldDate, outstandingAmountVnd: 60000 } : {}) },
      ...(!emptyShop || !emptyTips ? { $unset: { ...(!emptyShop ? { shopPayments: '' } : {}), ...(!emptyTips ? { tips: '' } : {}) } } : {})
    });
    await col('payments').insertOne({ _id: oid(), provider: 'PAYOS', state: 'VERIFIED',
      groomingAppointmentId: doc._id, providerEventId: `old-event-${doc.id}`,
      providerTransactionReference: `old-bank-${doc.id}`, payosOrderCode: oldPayment.payosOrderCode,
      receivedAt: oldDate, receiptMoney: { amountVnd: oldAmount + 20000, currency: 'VND' } });
    return doc;
  }

  async function collect(method, doc, body) {
    if (method === 'CASH') return cash(doc, { cashGivenVnd: (body.amountVnd ?? 0) + (body.tipVnd ?? 0), ...body });
    const intent = await qr(doc, body);
    expect((await webhook(intent)).result.status).toBe('APPLIED');
    return service.getSummary(actor, doc.id);
  }

  async function paymentReportRows(bounds) {
    const rows = [];
    for (const source of reportSources(bounds).filter(source => source.tab === 'payments')) {
      rows.push(...await col(source.collection).aggregate(source.pipeline).toArray());
    }
    return rows;
  }

  test.each(variants)('preserves old receipt and tip for %s with empty shop=%s and empty tips=%s', async (method, emptyShop, emptyTips) => {
    const doc = await legacy({ emptyShop, emptyTips });
    expect(calculateGroomingPayable(await read(doc))).toMatchObject({ paidVnd: 100000, remainingDueVnd: 0, tipVnd: 20000 });
    await collect(method, doc, { amountVnd: 0, tipVnd: 50000 });
    const stored = await read(doc);
    expect(calculateGroomingPayable(stored)).toMatchObject({ paidVnd: 100000, remainingDueVnd: 0, tipVnd: 70000 });
    expect(stored.shopPayments).toHaveLength(2);
    expect(stored.shopPayments[0]).toMatchObject({ paymentId: `legacy:${doc.id}`, amountVnd: 100000, tipVnd: 20000,
      method: 'VIETQR', paidAt: oldDate, receivedBy: staffId, cashGivenVnd: 150000, changeVnd: 30000,
      payosOrderCode: `legacy-${doc.id}`, providerTransactionReference: `old-bank-${doc.id}` });
    expect(stored.shopPayments[1]).toMatchObject({ amountVnd: 0, tipVnd: 50000 });
    expect(stored.tips).toHaveLength(2);
    expect(stored.tips[0]).toMatchObject({ tipId: `legacy-tip:${doc.id}`, amountVnd: 20000,
      paidAt: oldDate, method: 'VIETQR', sitterId: legacySitter, paymentId: `legacy:${doc.id}` });
    const receipt = await createBillingDocumentsService({ connection, clock: () => nowMs }).read(actor, 'GROOMING', doc.id);
    expect(receipt.payments).toHaveLength(2);
    expect(receipt.payments[0]).toMatchObject({
      paymentId: `legacy:${doc.id}`, amountVnd: 100000, tipVnd: 20000,
      paidAt: oldDate.toISOString(), transactionReference: `old-bank-${doc.id}`
    });
    expect(receipt.payments[1]).toMatchObject({ amountVnd: 0, tipVnd: 50000, paidAt: new Date(nowMs).toISOString() });
    expect(receipt.payments.reduce((sum, item) => sum + item.tipVnd, 0)).toBe(70000);
    expect(receipt.summary).toMatchObject({ totalCollectedVnd: 100000, remainingDueVnd: 0, tipVnd: 70000 });
    const rows = await paymentReportRows({ $gte: new Date('2026-12-01T00:00:00Z'), $lt: new Date('2027-01-01T00:00:00Z') });
    expect(rows).toHaveLength(2);
    expect(rows.filter(row => +row.at === +oldDate)).toEqual([expect.objectContaining({ amountVnd: 120000, tipVnd: 20000 })]);
    expect(rows.filter(row => +row.at === nowMs)).toEqual([expect.objectContaining({ amountVnd: 50000, tipVnd: 50000 })]);
    expect(rows.reduce((sum, row) => sum + row.amountVnd, 0)).toBe(170000);
    expect(rows.reduce((sum, row) => sum + row.tipVnd, 0)).toBe(70000);
    const oldDayRows = await paymentReportRows({ $gte: new Date('2026-12-02T00:00:00Z'), $lt: new Date('2026-12-03T00:00:00Z') });
    expect(oldDayRows).toEqual([expect.objectContaining({ amountVnd: 120000, tipVnd: 20000 })]);
    const newDayRows = await paymentReportRows({ $gte: new Date('2026-12-11T00:00:00Z'), $lt: new Date('2026-12-12T00:00:00Z') });
    expect(newDayRows).toEqual([expect.objectContaining({ amountVnd: 50000, tipVnd: 50000 })]);
  });

  test.each(['CASH', 'VIETQR'])('counter legacy %s keeps only shop additional amount outside prepaid', async method => {
    const doc = await legacy({ counter: true });
    expect(calculateGroomingPayable(await read(doc))).toMatchObject({ paidVnd: 30000, prepaidAppliedVnd: 100000, remainingDueVnd: 0 });
    await collect(method, doc, { amountVnd: 0, tipVnd: 50000 });
    const stored = await read(doc);
    expect(stored.shopPayments[0]).toMatchObject({ amountVnd: 30000, tipVnd: 20000, paidAt: oldDate });
    expect(calculateGroomingPayable(stored)).toMatchObject({ paidVnd: 30000, remainingDueVnd: 0, tipVnd: 70000 });
    expect(stored.payment.amountVnd).toBe(130000);
    const receipt = await createBillingDocumentsService({ connection, clock: () => nowMs }).read(actor, 'GROOMING', doc.id);
    expect(receipt.payments).toHaveLength(3);
    expect(receipt.payments[0]).toMatchObject({ amountVnd: 100000, tipVnd: 0 });
    expect(receipt.payments[1]).toMatchObject({ paymentId: `legacy:${doc.id}`, amountVnd: 30000, tipVnd: 20000, paidAt: oldDate.toISOString() });
    expect(receipt.payments[2]).toMatchObject({ amountVnd: 0, tipVnd: 50000, paidAt: new Date(nowMs).toISOString() });
    expect(receipt.summary).toMatchObject({ totalCollectedVnd: 130000, remainingDueVnd: 0, tipVnd: 70000 });
    const rows = await paymentReportRows({ $gte: new Date('2026-12-01T00:00:00Z'), $lt: new Date('2027-01-01T00:00:00Z') });
    expect(rows).toHaveLength(2);
    expect(rows.filter(row => +row.at === +oldDate)).toEqual([expect.objectContaining({ amountVnd: 50000, tipVnd: 20000 })]);
    expect(rows.filter(row => +row.at === nowMs)).toEqual([expect.objectContaining({ amountVnd: 50000, tipVnd: 50000 })]);
    expect(rows.reduce((sum, row) => sum + row.tipVnd, 0)).toBe(70000);
  });

  test.each(['CASH', 'VIETQR'])('NOT_PAID legacy %s settles debt without dropping the earlier partial collection', async method => {
    const doc = await legacy({ partial: true });
    await collect(method, doc, { amountVnd: 60000, tipVnd: 30000 });
    const stored = await read(doc);
    expect(stored).toMatchObject({ status: 'HANDED_BACK_PAID', outstandingAmountVnd: 0 });
    expect(stored.shopPayments.map(row => row.amountVnd)).toEqual([40000, 60000]);
    expect(stored.shopPayments[0].paidAt).toEqual(oldDate);
    expect(calculateGroomingPayable(stored)).toMatchObject({ paidVnd: 100000, remainingDueVnd: 0, tipVnd: 50000 });
    expect(await hasUnpaidGrooming(connection, doc.customerId)).toBe(false);
  });

  test.each(['handedBackAt', 'updatedAt', 'createdAt'])('legacy paidAt falls back to historical %s instead of collection time', async fallback => {
    const doc = await legacy({ directReference: true });
    const update = { $unset: { 'payment.paidAt': '', ...(fallback === 'createdAt' ? { updatedAt: '' } : {}) },
      $set: { [fallback]: oldDate } };
    await col('groomingappointments').updateOne({ _id: doc._id }, update);
    await cash(doc, { amountVnd: 0, tipVnd: 50000, cashGivenVnd: 50000 });
    const stored = await read(doc);
    expect(stored.shopPayments[0]).toMatchObject({ paidAt: oldDate, providerTransactionReference: `old-bank-${doc.id}` });
    expect(stored.tips[0].paidAt).toEqual(oldDate);
  });

  test.each(['providerOrderCode', 'intentId', 'intentIdWithoutAppointmentField'])('legacy bank reference is recovered through the verified receipt %s', async field => {
    const doc = await legacy();
    const intentId = oid();
    if (field === 'intentId' || field === 'intentIdWithoutAppointmentField') {
      await col('paymentintents').insertOne({ _id: intentId, provider: 'PAYOS', providerReference: `legacy-${doc.id}`,
        groomingAppointmentId: doc._id, state: 'PAID' });
    }
    await col('payments').updateOne({ groomingAppointmentId: doc._id }, {
      $unset: { payosOrderCode: '', ...(field === 'intentIdWithoutAppointmentField' ? { groomingAppointmentId: '' } : {}) },
      $set: { [field === 'providerOrderCode' ? 'providerOrderCode' : 'intentId']: field === 'providerOrderCode' ? `legacy-${doc.id}` : intentId }
    });
    await cash(doc, { amountVnd: 0, tipVnd: 50000, cashGivenVnd: 50000 });
    expect((await read(doc)).shopPayments[0].providerTransactionReference).toBe(`old-bank-${doc.id}`);
  });

  test.each(['CASH', 'VIETQR'])('legacy CASH receipt plus new %s collection shows each row once in billing documents and operational payment reports without double-counting old tip', async method => {
    const doc = await legacy();
    await col('payments').deleteMany({ groomingAppointmentId: doc._id });
    await col('groomingappointments').updateOne({ _id: doc._id }, {
      $set: { 'payment.method': 'CASH', 'payment.paidAt': oldDate.toISOString() },
      $unset: { 'payment.payosOrderCode': '', 'payment.providerTransactionReference': '' }
    });
    await collect(method, doc, { amountVnd: 0, tipVnd: 50000 });
    const stored = await read(doc);
    expect(stored.shopPayments[0].paidAt).toBeInstanceOf(Date);
    expect(stored.shopPayments[0].paidAt).toEqual(oldDate);
    const receipt = await createBillingDocumentsService({ connection, clock: () => nowMs }).read(actor, 'GROOMING', doc.id);
    expect(receipt.payments).toHaveLength(2);
    expect(receipt.payments[0]).toMatchObject({ paymentId: `legacy:${doc.id}`, method: 'CASH', amountVnd: 100000, tipVnd: 20000, paidAt: oldDate.toISOString() });
    expect(receipt.payments[1]).toMatchObject({ method, amountVnd: 0, tipVnd: 50000, paidAt: new Date(nowMs).toISOString() });
    expect(receipt.payments.reduce((sum, item) => sum + item.tipVnd, 0)).toBe(70000);
    expect(receipt.summary).toMatchObject({ totalCollectedVnd: 100000, remainingDueVnd: 0, tipVnd: 70000 });
    const rows = await paymentReportRows({ $gte: new Date('2026-12-01T00:00:00Z'), $lt: new Date('2027-01-01T00:00:00Z') });
    expect(rows).toHaveLength(2);
    expect(rows.filter(row => +row.at === +oldDate)).toEqual([expect.objectContaining({ method: 'CASH', amountVnd: 120000, tipVnd: 20000 })]);
    expect(rows.filter(row => +row.at === nowMs)).toEqual([expect.objectContaining({ method, amountVnd: 50000, tipVnd: 50000 })]);
    expect(rows.reduce((sum, row) => sum + row.tipVnd, 0)).toBe(70000);
  });

  test.each(['missing', 'ambiguous'])('legacy %s bank reference is left absent instead of guessed', async mode => {
    const doc = await legacy();
    if (mode === 'missing') await col('payments').deleteMany({ groomingAppointmentId: doc._id });
    else {
      await col('payments').insertOne({ _id: oid(), bookingId: oid(), groomingAppointmentId: doc._id,
        provider: 'PAYOS', state: 'VERIFIED', providerEventId: `ambiguous-${doc.id}`,
        payosOrderCode: `legacy-${doc.id}`, providerTransactionReference: `other-bank-${doc.id}`, receivedAt: oldDate });
    }
    await cash(doc, { amountVnd: 0, tipVnd: 50000, cashGivenVnd: 50000 });
    const stored = await read(doc);
    expect(stored.shopPayments[0]).not.toHaveProperty('providerTransactionReference');
    expect(calculateGroomingPayable(stored)).toMatchObject({ paidVnd: 100000, remainingDueVnd: 0, tipVnd: 70000 });
  });

  test('nonempty prior tip entries are preserved and remain authoritative when the legacy shop receipt is materialized', async () => {
    const doc = await legacy();
    const priorTip = { tipId: 'prior-tip-entry', amountVnd: 15000, method: 'CASH', paidAt: oldDate, sitterId: legacySitter };
    await col('groomingappointments').updateOne({ _id: doc._id }, { $set: { tips: [priorTip] } });
    await cash(doc, { amountVnd: 0, tipVnd: 50000, cashGivenVnd: 50000 });
    const stored = await read(doc);
    expect(stored.tips[0]).toEqual(priorTip);
    expect(stored.tips).toHaveLength(2);
    expect(stored.shopPayments[0]).toMatchObject({ amountVnd: 100000, tipVnd: 15000, paidAt: oldDate });
    expect(calculateGroomingPayable(stored)).toMatchObject({ paidVnd: 100000, tipVnd: 65000 });
  });

  test('a legacy receipt with no historical timestamp requires review and never fabricates the current payment date', async () => {
    const doc = await legacy();
    await col('groomingappointments').updateOne({ _id: doc._id }, {
      $unset: { 'payment.paidAt': '', handedBackAt: '', updatedAt: '', createdAt: '' }
    });
    const before = await read(doc);
    await expect(cash(doc, { amountVnd: 0, tipVnd: 50000, cashGivenVnd: 50000 }))
      .rejects.toMatchObject({ status: 409, code: 'GROOMING_PAYMENT_REVIEW_REQUIRED' });
    expect(await read(doc)).toEqual(before);
  });
});

describe('UC-60 Leader 3 explicit VietQR cancellation', () => {
  const cancel = async doc => service.cancelVietQrPayment(actor, doc.id, { expectedVersion: (await read(doc)).version });

  test('pending provider cancellation releases summary and hand-back; later money is refunded exactly once', async () => {
    const doc = await seed({ prepaid: true });
    const intent = await qr(doc, { amountVnd: 0, tipVnd: 50000 });
    const result = await cancel(doc);
    expect(result).toMatchObject({ state: 'CANCELLED' });
    expect(payos.getPaymentLink).toHaveBeenCalledWith(Number(intent.orderCode));
    expect(payos.cancelPaymentLink).toHaveBeenCalledWith(Number(intent.orderCode), expect.any(String));
    expect(await col('paymentintents').findOne({ _id: new Types.ObjectId(intent.intentId) }))
      .toMatchObject({ state: 'CANCELLED', cancelReason: 'STAFF_CANCELLED' });
    expect(await service.getSummary(actor, doc.id)).toMatchObject({ hasPendingVietQr: false });
    await service.completeHandBack(actor, doc.id, { expectedVersion: (await read(doc)).version });
    const closed = await read(doc);
    const { input, result: lateResult } = await webhook(intent);
    expect(lateResult.status).toBe('RECONCILIATION_REQUIRED');
    await service.recordVietQrWebhook(input);
    await service.recordVietQrWebhook({ ...input, eventId: `${input.eventId}-new` });
    expect(await read(doc)).toEqual(closed);
    expect(await col('refunds').countDocuments({ sourceType: 'PAYOS_LATE_PAYMENT', amountVnd: 50000 })).toBe(1);
  });

  test('a PAID provider link refuses cancellation with a check-payment notice and preserves the pending intent', async () => {
    const doc = await seed({ prepaid: true });
    const intent = await qr(doc, { tipVnd: 50000 });
    payos.getPaymentLink.mockResolvedValueOnce({ providerStatus: 'PAID', amountPaid: 50000, amount: 50000, orderCode: Number(intent.orderCode) });
    await expect(cancel(doc)).rejects.toMatchObject({ status: 409, message: 'Khách đã thanh toán mã này. Bấm Kiểm tra thanh toán.' });
    expect(await col('paymentintents').findOne({ _id: new Types.ObjectId(intent.intentId) })).toMatchObject({ state: 'PENDING' });
    expect(payos.cancelPaymentLink).not.toHaveBeenCalled();
  });

  test.each(['lookup', 'cancel'])('provider %s timeout returns MSG32 and never cancels the intent in the database', async operation => {
    const doc = await seed({ prepaid: true });
    const intent = await qr(doc, { tipVnd: 50000 });
    const before = await col('paymentintents').findOne({ _id: new Types.ObjectId(intent.intentId) });
    (operation === 'lookup' ? payos.getPaymentLink : payos.cancelPaymentLink).mockRejectedValueOnce(new Error('Synthetic timeout'));
    await expect(cancel(doc)).rejects.toMatchObject({ status: 502, code: 'GROOMING_VIETQR_UNAVAILABLE', details: { messageCode: 'MSG32' } });
    expect(await col('paymentintents').findOne({ _id: before._id })).toEqual(before);
    if (operation === 'lookup') expect(payos.cancelPaymentLink).not.toHaveBeenCalled();
  });

  test('a CREATING link confirmed absent at payOS may be cancelled locally while preserving the correlation reference', async () => {
    const doc = await seed({ prepaid: true });
    const intent = await qr(doc, { tipVnd: 50000 });
    await col('paymentintents').updateOne({ _id: new Types.ObjectId(intent.intentId) }, {
      $set: { linkState: 'CREATING', linkRequestedAt: new Date(nowMs - 61_000) },
      $unset: { paymentLinkId: '', qrCode: '', checkoutUrl: '' }
    });
    payos.getPaymentLink.mockRejectedValueOnce(Object.assign(new Error('Synthetic missing link'), { code: 'PAYOS_LINK_NOT_FOUND' }));
    await cancel(doc);
    expect(await col('paymentintents').findOne({ _id: new Types.ObjectId(intent.intentId) }))
      .toMatchObject({ state: 'CANCELLED', cancelReason: 'STAFF_CANCELLED', providerReference: intent.orderCode });
    expect(payos.cancelPaymentLink).not.toHaveBeenCalled();
  });

  test('a CREATING link younger than 60 seconds returns COMMAND_PENDING without cancelling in the database', async () => {
    const doc = await seed({ prepaid: true });
    const intent = await qr(doc, { tipVnd: 50000 });
    await col('paymentintents').updateOne({ _id: new Types.ObjectId(intent.intentId) }, {
      $set: { linkState: 'CREATING', linkRequestedAt: new Date(nowMs - 10_000) },
      $unset: { paymentLinkId: '', qrCode: '', checkoutUrl: '' }
    });
    const before = await col('paymentintents').findOne({ _id: new Types.ObjectId(intent.intentId) });
    payos.getPaymentLink.mockRejectedValueOnce(Object.assign(new Error('Synthetic missing link'), { code: 'PAYOS_LINK_NOT_FOUND' }));
    await expect(cancel(doc)).rejects.toMatchObject({
      status: 409,
      code: 'COMMAND_PENDING',
      message: 'Mã VietQR đang được tạo, vui lòng thử lại sau giây lát.'
    });
    expect(await col('paymentintents').findOne({ _id: before._id })).toEqual(before);
    expect(payos.cancelPaymentLink).not.toHaveBeenCalled();
  });

  test('cancelling while createPaymentLink is still in flight returns COMMAND_PENDING even past 60 seconds and lets creation finish READY', async () => {
    const doc = await seed({ prepaid: true });
    let currentMs = nowMs;
    const liveService = createGroomingHandBack({ connection, clock: () => currentMs, payos });
    let signal, finish;
    const started = new Promise(resolve => { signal = resolve; });
    const providerResult = new Promise(resolve => { finish = resolve; });
    payos.createPaymentLink.mockImplementationOnce(() => { signal(); return providerResult; });
    const creating = liveService.createVietQrPayment(actor, doc.id, { expectedVersion: 0, amountVnd: 0, tipVnd: 50000 }, 'cancel-inflight-key');
    try {
      await started;
      currentMs = nowMs + 65_000;
      await expect(liveService.cancelVietQrPayment(actor, doc.id, { expectedVersion: (await read(doc)).version }))
        .rejects.toMatchObject({
          status: 409,
          code: 'COMMAND_PENDING',
          message: 'Mã VietQR đang được tạo, vui lòng thử lại sau giây lát.'
        });
      expect(payos.cancelPaymentLink).not.toHaveBeenCalled();
    } finally {
      finish({ paymentLinkId: 'inflight-link', qrCode: 'inflight-qr', checkoutUrl: 'https://pay.payos.vn/web/inflight-link' });
    }
    const created = await creating;
    expect(created).toMatchObject({ state: 'PENDING', linkState: 'READY', qrCode: 'inflight-qr' });
    expect(await col('paymentintents').findOne({ _id: new Types.ObjectId(created.intentId) }))
      .toMatchObject({ state: 'PENDING', linkState: 'READY', qrCode: 'inflight-qr', paymentLinkId: 'inflight-link' });
  });

  test('cancellation requires expectedVersion and refuses an obsolete appointment version before contacting payOS', async () => {
    const doc = await seed({ prepaid: true });
    await qr(doc, { tipVnd: 50000 });
    await expect(service.cancelVietQrPayment(actor, doc.id, {}))
      .rejects.toMatchObject({ status: 422, code: 'VALIDATION_FAILED', details: { field: 'expectedVersion' } });
    await expect(service.cancelVietQrPayment(actor, doc.id, { expectedVersion: 0 }))
      .rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
    expect(payos.getPaymentLink).not.toHaveBeenCalled();
  });
});

describe('UC-60 Report 3 (12/12) MSG209 debt payment messages', () => {
  async function seedNotPaid() {
    const doc = await seed({ status: 'NOT_PAID' });
    const closedAt = new Date(nowMs - 60_000);
    await col('groomingappointments').updateOne({ _id: doc._id }, {
      $set: { handedBackAt: closedAt, closedAt, outstandingAmountVnd: 100000, unpaidReason: 'Khách hẹn trả sau' }
    });
    return doc;
  }

  test('cash payment in CHECKED_IN hand-back window returns MSG139 with hand-back copy', async () => {
    const doc = await seed();
    const res = await cash(doc, { amountVnd: 100000, cashGivenVnd: 110000, tipVnd: 10000 });
    expect(res).toMatchObject({ messageCode: 'MSG139' });
    expect(res.message).toContain('Có thể trả thú');
  });

  test('NOT_PAID cash partial and full settlement both return MSG209 without hand-back copy and close debt on full payment', async () => {
    const doc = await seedNotPaid();
    const partial = await cash(doc, { amountVnd: 40000, tipVnd: 10000, cashGivenVnd: 50000 });
    expect(partial).toMatchObject({ status: 'NOT_PAID', messageCode: 'MSG209' });
    expect(partial.message).not.toContain('Có thể trả thú');
    expect(partial.message).toContain('50');

    const full = await cash(doc, { expectedVersion: partial.version, amountVnd: 60000, tipVnd: 0, cashGivenVnd: 60000 });
    expect(full).toMatchObject({ status: 'HANDED_BACK_PAID', messageCode: 'MSG209' });
    expect(full.message).not.toContain('Có thể trả thú');
    expect(full.message).toContain('60');
  });

  test('legacy HANDED_BACK_PAID appointment with remaining debt returns MSG209 on cash settlement', async () => {
    const doc = await seed({ status: 'HANDED_BACK_PAID' });
    const paidAt = new Date(nowMs - 60_000);
    await col('groomingappointments').updateOne({ _id: doc._id }, {
      $set: {
        handedBackAt: paidAt, closedAt: paidAt, outstandingAmountVnd: 80000,
        shopPayments: [{ paymentId: 'legacy-paid-20k', method: 'CASH', amountVnd: 20000, tipVnd: 0, paidAt }],
        payment: { method: 'CASH', amountVnd: 20000, tipVnd: 0, paidAt }
      }
    });
    const res = await cash(doc, { amountVnd: 80000, cashGivenVnd: 80000, tipVnd: 0 });
    expect(res).toMatchObject({ status: 'HANDED_BACK_PAID', messageCode: 'MSG209' });
    expect(res.message).not.toContain('Có thể trả thú');
  });

  test('VietQR webhook returns MSG209 for NOT_PAID debt and MSG139 in the CHECKED_IN hand-back window', async () => {
    const checkedIn = await seed();
    const checkedInQr = await qr(checkedIn, { amountVnd: 100000, tipVnd: 0 });
    expect((await webhook(checkedInQr)).result).toEqual({ status: 'APPLIED', messageCode: 'MSG139' });

    const notPaid = await seedNotPaid();
    const notPaidQr = await qr(notPaid, { amountVnd: 100000, tipVnd: 20000 });
    expect((await webhook(notPaidQr)).result).toEqual({ status: 'APPLIED', messageCode: 'MSG209' });
    expect((await read(notPaid)).status).toBe('HANDED_BACK_PAID');
  });
});

describe('UC-60 atomic single-pet close with handedBackPetIds', () => {
  async function seedUnmarked({ prepaid = false } = {}) {
    const doc = await seed({ prepaid });
    await col('groomingappointments').updateOne({ _id: doc._id }, {
      $set: { 'pets.0.handedBack': false },
      $unset: { 'pets.0.handedBackAt': '' }
    });
    return doc;
  }

  test('completeHandBack with handedBackPetIds marks pet handed back and closes HANDED_BACK_PAID atomically with version +1', async () => {
    const doc = await seedUnmarked({ prepaid: true });
    const petId = String(doc.pets[0]._id);
    const res = await service.completeHandBack(actor, doc.id, {
      expectedVersion: 0,
      handedBackPetIds: [petId]
    });
    expect(res).toMatchObject({ status: 'HANDED_BACK_PAID', version: 1, messageCode: 'MSG140' });
    const stored = await read(doc);
    expect(stored).toMatchObject({ status: 'HANDED_BACK_PAID', version: 1 });
    expect(stored.pets[0]).toMatchObject({ handedBack: true, handedBackAt: new Date(nowMs) });
  });

  test('handBackUnpaid with handedBackPetIds marks pet handed back and closes NOT_PAID atomically with version +1', async () => {
    const doc = await seedUnmarked();
    const petId = String(doc.pets[0]._id);
    const res = await service.handBackUnpaid(actor, doc.id, {
      reason: 'Khách hẹn trả sau',
      expectedVersion: 0,
      handedBackPetIds: [petId]
    });
    expect(res).toMatchObject({ status: 'NOT_PAID', version: 1, messageCode: 'MSG161' });
    const stored = await read(doc);
    expect(stored).toMatchObject({ status: 'NOT_PAID', version: 1 });
    expect(stored.pets[0]).toMatchObject({ handedBack: true, handedBackAt: new Date(nowMs) });
  });

  test('VERSION_CONFLICT on completeHandBack or handBackUnpaid leaves pet handedBack untouched', async () => {
    const paidDoc = await seedUnmarked({ prepaid: true });
    await expect(service.completeHandBack(actor, paidDoc.id, {
      expectedVersion: 99,
      handedBackPetIds: [String(paidDoc.pets[0]._id)]
    })).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
    expect((await read(paidDoc)).pets[0].handedBack).toBe(false);
    expect((await read(paidDoc)).version).toBe(0);

    const unpaidDoc = await seedUnmarked();
    await expect(service.handBackUnpaid(actor, unpaidDoc.id, {
      reason: 'Khách hẹn trả sau',
      expectedVersion: 99,
      handedBackPetIds: [String(unpaidDoc.pets[0]._id)]
    })).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
    expect((await read(unpaidDoc)).pets[0].handedBack).toBe(false);
    expect((await read(unpaidDoc)).version).toBe(0);
  });

  test('completeHandBack does not overwrite existing handedBackAt when pet is already handed back', async () => {
    const doc = await seed({ prepaid: true });
    const originalAt = new Date(nowMs - 120_000);
    await col('groomingappointments').updateOne({ _id: doc._id }, {
      $set: { 'pets.0.handedBack': true, 'pets.0.handedBackAt': originalAt }
    });
    await service.completeHandBack(actor, doc.id, {
      expectedVersion: 0,
      handedBackPetIds: [String(doc.pets[0]._id)]
    });
    expect((await read(doc)).pets[0].handedBackAt).toEqual(originalAt);
  });

  test('ST-GRM-21: creates and settles a second VietQR code for the remaining balance without duplicating webhook payments', async () => {
    const doc = await seed();
    await col('groomingappointments').updateOne({ _id: doc._id }, {
      $set: { 'pricing.totalVnd': 110000, 'pets.0.finalPriceVnd': 110000 }
    });

    const firstQr = await qr(doc, { expectedVersion: 0, amountVnd: 50000, tipVnd: 0 });
    expect(firstQr).toMatchObject({ state: 'PENDING', amountVnd: 50000, billAmountVnd: 50000, tipVnd: 0 });
    const firstHook = await webhook(firstQr);
    expect(firstHook.result).toMatchObject({ status: 'APPLIED', messageCode: 'MSG139' });
    expect(await service.recordVietQrWebhook(firstHook.input)).toMatchObject({ status: 'DUPLICATE' });
    expect(await service.recordVietQrWebhook({ ...firstHook.input, eventId: `${firstHook.input.eventId}-replay` }))
      .toMatchObject({ status: 'DUPLICATE' });

    const afterFirst = await service.getSummary(actor, doc.id);
    expect(afterFirst).toMatchObject({
      canTakePayment: true,
      hasPendingVietQr: false,
      payable: { paidVnd: 50000, remainingDueVnd: 60000 },
      activeVietQr: { intentId: firstQr.intentId, state: 'PAID', amountVnd: 50000 }
    });
    expect(afterFirst.shopPayments).toHaveLength(1);

    const secondQr = await qr(doc, { expectedVersion: afterFirst.version, amountVnd: 60000, tipVnd: 0 });
    expect(secondQr).toMatchObject({ state: 'PENDING', amountVnd: 60000, billAmountVnd: 60000, tipVnd: 0 });
    expect(secondQr.intentId).not.toBe(firstQr.intentId);
    const secondHook = await webhook(secondQr);
    expect(secondHook.result).toMatchObject({ status: 'APPLIED', messageCode: 'MSG139' });
    expect(await service.recordVietQrWebhook(secondHook.input)).toMatchObject({ status: 'DUPLICATE' });

    const afterSecond = await service.getSummary(actor, doc.id);
    expect(afterSecond).toMatchObject({
      canTakePayment: false,
      hasPendingVietQr: false,
      payable: { paidVnd: 110000, remainingDueVnd: 0 },
      activeVietQr: { intentId: secondQr.intentId, state: 'PAID', amountVnd: 60000 }
    });
    expect(afterSecond.shopPayments.map(item => item.amountVnd)).toEqual([50000, 60000]);

    const closed = await service.completeHandBack(actor, doc.id, { expectedVersion: afterSecond.version });
    expect(closed).toMatchObject({ status: 'HANDED_BACK_PAID', messageCode: 'MSG140' });
    expect(await col('refunds').countDocuments()).toBe(0);
  });
});
