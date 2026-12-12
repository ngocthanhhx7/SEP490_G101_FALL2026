import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose, { Types } from 'mongoose';
import { createGroomingHandBack } from '../../../src/services/grooming/grooming-hand-back.service.js';
import { groomingUnpaidMongoFilter } from '../../../src/services/grooming/grooming-unpaid.service.js';
import { provisionFinanceSources } from '../../../src/services/settlements/source-provisioning.js';

// R51 · UC-60 Hand Back Pet and Take Payment. Expected results come from Report 3
// (II.14.3, III.22.2.2, GBR-11/31/40/42/51/53). In-memory MongoDB and a payOS double only.
const NOW = Date.parse('2026-12-12T03:00:00Z');
const MINUTE = 60000;
const oid = () => new Types.ObjectId();
const staffId = oid();
const staff = { userId: String(staffId), roles: ['STAFF'], state: 'ACTIVE' };
const customer = { userId: String(oid()), roles: ['CUSTOMER'], state: 'ACTIVE' };
let replica, connection, service, payos, clockMs;
const col = name => connection.db.collection(name);

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_r51_uc60' }).asPromise();
  for (const name of ['users', 'groomingappointments', 'notifications']) await connection.db.createCollection(name);
  await provisionFinanceSources(connection);
}, 600000);
afterAll(async () => { await connection?.close(); await replica?.stop(); }, 30000);
beforeEach(async () => {
  for (const { name } of await connection.db.listCollections({}, { nameOnly: true }).toArray()) await col(name).deleteMany({});
  await col('users').insertOne({ _id: staffId, roles: ['STAFF'], state: 'ACTIVE' });
  clockMs = NOW;
  payos = {
    createPaymentLink: jest.fn(async ({ orderCode }) => ({ paymentLinkId: `link-${orderCode}`, qrCode: 'synthetic-qr' })),
    getPaymentLink: jest.fn(),
    cancelPaymentLink: jest.fn()
  };
  service = createGroomingHandBack({ connection, clock: () => clockMs, payos });
});

const pet = (over = {}) => ({ _id: oid(), petId: oid(), status: 'READY', finalPriceVnd: 100000,
  petSnapshot: { name: 'Milo' }, handedBack: true, ...over });
async function seed(over = {}) {
  const doc = { _id: oid(), customerId: oid(), code: 'GR-R51', status: 'CHECKED_IN', version: 0, createdChannel: 'ONLINE',
    pricing: { totalVnd: 100000, pickupFeeVnd: 0 }, pets: [pet()], shopPayments: [], tips: [], ...over };
  await col('groomingappointments').insertOne(doc);
  return { ...doc, id: String(doc._id) };
}
const counterPaid = (over = {}) => seed({ createdChannel: 'COUNTER', prepaid: { amountVnd: 100000 }, payment: { amountVnd: 100000 }, ...over });
const read = doc => col('groomingappointments').findOne({ _id: doc._id });
const intentOf = doc => col('paymentintents').findOne({ groomingAppointmentId: doc._id }, { sort: { createdAt: -1, _id: -1 } });
const cash = (doc, body = {}, actor = staff) => service.recordCashPayment(actor, doc.id, { expectedVersion: 0, cashGivenVnd: 100000, ...body });
const qr = (doc, body = {}, key = `r51-uc60-${String(oid())}`) => service.createVietQrPayment(staff, doc.id, { expectedVersion: 0, ...body }, key);
const remote = (intent, over = {}) => ({ orderCode: Number(intent.providerReference), amount: intent.amountVnd, amountPaid: 0, providerStatus: 'PENDING', ...over });
async function pay(doc, { reference = 'bank-r51-1', eventId = 'event-r51-1', amountVnd, atMs = NOW + MINUTE, failed = false } = {}) {
  const intent = await intentOf(doc);
  return service.recordVietQrWebhook({
    eventId,
    receipt: { receivedAt: new Date(atMs).toISOString(), providerCode: failed ? '01' : '00', currency: 'VND', amountVnd: amountVnd ?? intent.amountVnd,
      providerOrderCode: intent.providerReference, providerPaymentLinkId: intent.paymentLinkId, providerTransactionReference: reference },
    decision: failed ? { type: 'MARK_FAILED', intentId: String(intent._id) }
      : { type: 'MARK_PAID', intentId: String(intent._id), expectedIntentVersion: intent.version }
  });
}

describe('GRM-HB-01 recordCashPayment', () => {
  it('GRM-HB-01-UTCID01 records cash payment and tip once, returns change and MSG139', async () => {
    const doc = await seed();
    await expect(cash(doc, { tipVnd: 20000, cashGivenVnd: 150000 })).resolves.toMatchObject({
      method: 'CASH', amountVnd: 100000, tipVnd: 20000, changeVnd: 30000, messageCode: 'MSG139', payable: { remainingDueVnd: 0 } });
    const stored = await read(doc);
    expect(stored.shopPayments).toHaveLength(1);
    expect(stored.tips).toEqual([expect.objectContaining({ amountVnd: 20000, method: 'CASH' })]);
  });
  it('GRM-HB-01-UTCID02 collecting full balance on NOT_PAID appointment marks HANDED_BACK_PAID with MSG209', async () => {
    const doc = await seed({ status: 'NOT_PAID', handedBackAt: new Date(NOW - 60 * MINUTE), outstandingAmountVnd: 100000 });
    await expect(cash(doc)).resolves.toMatchObject({ status: 'HANDED_BACK_PAID', messageCode: 'MSG209' });
    expect(await read(doc)).toMatchObject({ status: 'HANDED_BACK_PAID', outstandingAmountVnd: 0 });
  });
  it('GRM-HB-01-UTCID03 exact cash payment yields 0 change', async () => {
    await expect(cash(await seed(), { cashGivenVnd: 100000 })).resolves.toMatchObject({ changeVnd: 0 });
  });
  it('GRM-HB-01-UTCID04 rejects cash short by 1 VND without saving', async () => {
    const doc = await seed();
    await expect(cash(doc, { cashGivenVnd: 99999 })).rejects.toMatchObject({ status: 422, details: { field: 'cashGivenVnd' } });
    expect(await read(doc)).toMatchObject({ version: 0, shopPayments: [] });
  });
  it('GRM-HB-01-UTCID05 rejects payment while any pet is still in progress', async () => {
    const doc = await seed({ pets: [pet(), pet({ status: 'IN_PROGRESS' })] });
    await expect(cash(doc)).rejects.toMatchObject({ status: 409, code: 'GROOMING_HAND_BACK_NOT_READY' });
  });
  it('GRM-HB-01-UTCID06 customer cannot record cash payment', async () => {
    const doc = await seed();
    await expect(cash(doc, {}, customer)).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    expect((await read(doc)).shopPayments).toEqual([]);
  });
  it('GRM-HB-01-UTCID07 counter-prepaid appointment collects only consented surcharge and tip', async () => {
    const doc = await counterPaid({ pets: [pet({ surchargeVnd: 30000, surchargeConsent: true })] });
    await expect(cash(doc, { tipVnd: 10000, cashGivenVnd: 40000 })).resolves.toMatchObject({ amountVnd: 30000, tipVnd: 10000, changeVnd: 0 });
  });
});

describe('GRM-HB-02 createVietQrPayment', () => {
  it('GRM-HB-02-UTCID01 creates payOS QR for remaining bill plus tip', async () => {
    const doc = await seed();
    await expect(qr(doc, { tipVnd: 20000 })).resolves.toMatchObject({ state: 'PENDING', amountVnd: 120000, billAmountVnd: 100000, tipVnd: 20000, qrCode: 'synthetic-qr' });
    expect(payos.createPaymentLink).toHaveBeenCalledWith(expect.objectContaining({ amount: 120000 }));
    expect((await read(doc)).shopPayments).toEqual([]);
  });
  it('GRM-HB-02-UTCID02 reuses existing QR intent for duplicate idempotency key', async () => {
    const doc = await seed();
    const first = await qr(doc, {}, 'r51-same-key-0001');
    await expect(qr(doc, {}, 'r51-same-key-0001')).resolves.toMatchObject({ intentId: first.intentId });
    expect(payos.createPaymentLink).toHaveBeenCalledTimes(1);
  });
  it('GRM-HB-02-UTCID03 payOS failure returns MSG32 without recording payment', async () => {
    payos.createPaymentLink.mockRejectedValue(new Error('synthetic timeout'));
    const doc = await seed();
    await expect(qr(doc)).rejects.toMatchObject({ code: 'GROOMING_VIETQR_UNAVAILABLE', details: { messageCode: 'MSG32' } });
    expect(await read(doc)).toMatchObject({ shopPayments: [] });
    expect(await intentOf(doc)).toMatchObject({ state: 'CANCELLED' });
  });
  it('GRM-HB-02-UTCID04 rejects QR creation when fully paid with no tip', async () => {
    await expect(qr(await counterPaid())).rejects.toMatchObject({ status: 409, code: 'GROOMING_ALREADY_PAID' });
    expect(payos.createPaymentLink).not.toHaveBeenCalled();
  });
  it('GRM-HB-02-UTCID05 rejects amount exceeding remaining balance by 1 VND', async () => {
    await expect(qr(await seed(), { amountVnd: 100001 })).rejects.toMatchObject({ status: 422, details: { field: 'amountVnd' } });
  });
  it('GRM-HB-02-UTCID06 creates 1 VND QR for tip-only payment on prepaid appointment', async () => {
    await expect(qr(await counterPaid(), { tipVnd: 1 })).resolves.toMatchObject({ amountVnd: 1, billAmountVnd: 0, tipVnd: 1 });
  });
});

describe('GRM-HB-03 cancelVietQrPayment', () => {
  it('GRM-HB-03-UTCID01 cancels pending QR when payOS confirms unpaid', async () => {
    const doc = await seed(); await qr(doc);
    const intent = await intentOf(doc);
    payos.getPaymentLink.mockResolvedValue(remote(intent));
    payos.cancelPaymentLink.mockResolvedValue(remote(intent, { providerStatus: 'CANCELLED' }));
    await expect(service.cancelVietQrPayment(staff, doc.id, { expectedVersion: 1 })).resolves.toMatchObject({ state: 'CANCELLED', version: 2 });
    expect(await intentOf(doc)).toMatchObject({ state: 'CANCELLED', cancelReason: 'STAFF_CANCELLED' });
  });
  it('GRM-HB-03-UTCID02 rejects cancellation when payOS reports already paid', async () => {
    const doc = await seed(); await qr(doc);
    const intent = await intentOf(doc);
    payos.getPaymentLink.mockResolvedValue(remote(intent, { providerStatus: 'PAID', amountPaid: intent.amountVnd }));
    await expect(service.cancelVietQrPayment(staff, doc.id, { expectedVersion: 1 })).rejects.toMatchObject({ status: 409, code: 'GROOMING_VIETQR_ALREADY_PAID' });
    expect((await intentOf(doc)).state).toBe('PENDING');
  });
  it('GRM-HB-03-UTCID03 rejects cancellation when no pending QR exists', async () => {
    await expect(service.cancelVietQrPayment(staff, (await seed()).id, { expectedVersion: 0 })).rejects.toMatchObject({ status: 409 });
    expect(payos.getPaymentLink).not.toHaveBeenCalled();
  });
  it('GRM-HB-03-UTCID04 rejects cancellation when payOS reports partial 1 VND received', async () => {
    const doc = await seed(); await qr(doc);
    const intent = await intentOf(doc);
    payos.getPaymentLink.mockResolvedValue(remote(intent, { amountPaid: 1 }));
    await expect(service.cancelVietQrPayment(staff, doc.id, { expectedVersion: 1 })).rejects.toMatchObject({ code: 'GROOMING_VIETQR_ALREADY_PAID' });
    expect(payos.cancelPaymentLink).not.toHaveBeenCalled();
  });
});

describe('GRM-HB-04 recordVietQrWebhook', () => {
  it('GRM-HB-04-UTCID01 successful payOS webhook records payment and tip with MSG139', async () => {
    const doc = await seed(); await qr(doc, { tipVnd: 20000 });
    await expect(pay(doc)).resolves.toEqual({ status: 'APPLIED', messageCode: 'MSG139' });
    expect(await read(doc)).toMatchObject({ shopPayments: [{ method: 'VIETQR', amountVnd: 100000, tipVnd: 20000 }], tips: [{ amountVnd: 20000 }] });
  });
  it('GRM-HB-04-UTCID02 duplicate transaction webhook is ignored without double recording', async () => {
    const doc = await seed(); await qr(doc);
    await pay(doc);
    await expect(pay(doc, { eventId: 'event-r51-2' })).resolves.toEqual({ status: 'DUPLICATE' });
    expect((await read(doc)).shopPayments).toHaveLength(1);
  });
  it('GRM-HB-04-UTCID03 failed webhook returns MSG32 without recording payment', async () => {
    const doc = await seed(); await qr(doc);
    await expect(pay(doc, { failed: true })).resolves.toEqual({ status: 'APPLIED', messageCode: 'MSG32' });
    expect((await read(doc)).shopPayments).toEqual([]);
    expect((await intentOf(doc)).state).toBe('FAILED');
  });
  it('GRM-HB-04-UTCID04 payment arriving after appointment closed records full refund without adding to appointment', async () => {
    const doc = await counterPaid(); await qr(doc, { tipVnd: 50000 });
    await service.completeHandBack(staff, doc.id, { expectedVersion: 1 });
    await expect(pay(doc)).resolves.toEqual({ status: 'RECONCILIATION_REQUIRED', reason: 'APPOINTMENT_CLOSED' });
    expect((await read(doc)).tips).toEqual([]);
    expect(await col('refunds').find().toArray()).toEqual([expect.objectContaining({ amountVnd: 50000, state: 'RECORDED' })]);
  });
  it('GRM-HB-04-UTCID05 payment received 1 ms before 15-minute expiry is still recorded', async () => {
    const doc = await seed(); await qr(doc);
    await expect(pay(doc, { atMs: NOW + 15 * MINUTE - 1 })).resolves.toMatchObject({ status: 'APPLIED' });
  });
  it('GRM-HB-04-UTCID06 amount short by 1 VND routes to reconciliation without marking paid', async () => {
    const doc = await seed(); await qr(doc);
    await expect(pay(doc, { amountVnd: 99999 })).resolves.toMatchObject({ status: 'RECONCILIATION_REQUIRED' });
    expect((await read(doc)).shopPayments).toEqual([]);
  });
  it('GRM-HB-04-UTCID07 settling NOT_PAID appointment via VietQR closes balance with MSG209', async () => {
    const doc = await seed({ status: 'NOT_PAID', handedBackAt: new Date(NOW - 60 * MINUTE) }); await qr(doc);
    await expect(pay(doc)).resolves.toEqual({ status: 'APPLIED', messageCode: 'MSG209' });
    expect((await read(doc)).status).toBe('HANDED_BACK_PAID');
  });
});

describe('GRM-HB-05 markPetHandedBack', () => {
  const mark = (doc, petId, body) => service.markPetHandedBack(staff, doc.id, petId, body);
  it('GRM-HB-05-UTCID01 marks a pet as handed back', async () => {
    const doc = await seed({ pets: [pet({ handedBack: false })] });
    await expect(mark(doc, String(doc.pets[0]._id), { expectedVersion: 0 })).resolves.toMatchObject({ handedBack: true, version: 1 });
    expect((await read(doc)).pets[0]).toMatchObject({ handedBack: true, handedBackAt: new Date(NOW) });
  });
  it('GRM-HB-05-UTCID02 allows unmarking handed back while appointment is still open', async () => {
    const doc = await seed();
    await expect(mark(doc, String(doc.pets[0]._id), { handedBack: false, expectedVersion: 0 })).resolves.toMatchObject({ handedBack: false, handedBackAt: null });
  });
  it('GRM-HB-05-UTCID03 blocks marking hand-back while another pet is still in progress', async () => {
    const doc = await seed({ pets: [pet({ handedBack: false }), pet({ status: 'IN_PROGRESS' })] });
    await expect(mark(doc, String(doc.pets[0]._id), { expectedVersion: 0 })).rejects.toMatchObject({ status: 409, code: 'GROOMING_HAND_BACK_NOT_READY' });
  });
  it('GRM-HB-05-UTCID04 allows handing back a stopped pet', async () => {
    const doc = await seed({ pets: [pet(), pet({ status: 'STOPPED', handedBack: false })] });
    await expect(mark(doc, String(doc.pets[1]._id), { expectedVersion: 0 })).resolves.toMatchObject({ handedBack: true });
  });
  it('GRM-HB-05-UTCID05 rejects pet not belonging to the appointment', async () => {
    await expect(mark(await seed(), String(oid()), { expectedVersion: 0 })).rejects.toMatchObject({ status: 404 });
  });
});

describe('GRM-HB-06 completeHandBack', () => {
  const close = (doc, body = { expectedVersion: 0 }) => service.completeHandBack(staff, doc.id, body);
  it('GRM-HB-06-UTCID01 closes appointment as HANDED_BACK_PAID with MSG140 when all pets returned and paid', async () => {
    const doc = await counterPaid();
    await expect(close(doc)).resolves.toMatchObject({ status: 'HANDED_BACK_PAID', messageCode: 'MSG140' });
    expect(await read(doc)).toMatchObject({ status: 'HANDED_BACK_PAID', outstandingAmountVnd: 0, closedAt: new Date(NOW) });
  });
  it('GRM-HB-06-UTCID02 closes as CLOSED_NO_CHARGE when no pet finished ready', async () => {
    const doc = await seed({ pets: [pet({ status: 'STOPPED' }), pet({ status: 'CANCELLED_NO_CHARGE' })] });
    await expect(close(doc)).resolves.toMatchObject({ status: 'CLOSED_NO_CHARGE', payable: { remainingDueVnd: 0 } });
  });
  it('GRM-HB-06-UTCID03 rejects closing as paid when 1 VND remains due', async () => {
    const doc = await seed({ shopPayments: [{ paymentId: 'p1', method: 'CASH', amountVnd: 99999, tipVnd: 0, paidAt: new Date(NOW) }] });
    await expect(close(doc)).rejects.toMatchObject({ status: 409, code: 'GROOMING_PAYMENT_REQUIRED' });
    expect((await read(doc)).status).toBe('CHECKED_IN');
  });
  it('GRM-HB-06-UTCID04 rejects closing while any pet is not marked handed back', async () => {
    const doc = await counterPaid({ pets: [pet(), pet({ status: 'STOPPED', handedBack: false })] });
    await expect(close(doc)).rejects.toMatchObject({ status: 409, code: 'GROOMING_PETS_NOT_HANDED_BACK' });
  });
  it('GRM-HB-06-UTCID05 single-pet appointment marks hand-back and closes in one call', async () => {
    const doc = await counterPaid({ pets: [pet({ handedBack: false })] });
    await expect(close(doc, { expectedVersion: 0, handedBackPetIds: [String(doc.pets[0]._id)] })).resolves.toMatchObject({ status: 'HANDED_BACK_PAID' });
    expect((await read(doc)).pets[0].handedBack).toBe(true);
  });
});

describe('GRM-HB-07 handBackUnpaid', () => {
  const debt = (doc, body = {}) => service.handBackUnpaid(staff, doc.id, { expectedVersion: 0, reason: 'Khách quên ví', ...body });
  it('GRM-HB-07-UTCID01 hands back unpaid and records outstanding balance and reason with MSG161', async () => {
    const doc = await seed({ shopPayments: [{ paymentId: 'p1', method: 'CASH', amountVnd: 40000, tipVnd: 0, paidAt: new Date(NOW) }] });
    await expect(debt(doc)).resolves.toMatchObject({ status: 'NOT_PAID', outstandingAmountVnd: 60000, messageCode: 'MSG161' });
    expect(await read(doc)).toMatchObject({ status: 'NOT_PAID', unpaidReason: 'Khách quên ví', outstandingAmountVnd: 60000 });
  });
  it('GRM-HB-07-UTCID02 rejects hand-back unpaid when reason is blank', async () => {
    const doc = await seed();
    await expect(debt(doc, { reason: '   ' })).rejects.toMatchObject({ status: 422 });
    expect((await read(doc)).status).toBe('CHECKED_IN');
  });
  it('GRM-HB-07-UTCID03 records NOT_PAID when exactly 1 VND remains unpaid', async () => {
    const doc = await seed({ shopPayments: [{ paymentId: 'p1', method: 'CASH', amountVnd: 99999, tipVnd: 0, paidAt: new Date(NOW) }] });
    await expect(debt(doc)).resolves.toMatchObject({ status: 'NOT_PAID', outstandingAmountVnd: 1 });
  });
  it('GRM-HB-07-UTCID04 rejects recording debt when balance is already fully paid', async () => {
    await expect(debt(await counterPaid())).rejects.toMatchObject({ status: 409, code: 'GROOMING_NO_OUTSTANDING_BALANCE' });
  });
  it('GRM-HB-07-UTCID05 rejects recording debt before all pets are handed back', async () => {
    await expect(debt(await seed({ pets: [pet({ handedBack: false })] }))).rejects.toMatchObject({ code: 'GROOMING_PETS_NOT_HANDED_BACK' });
  });
});

describe('GRM-HB-08 markDelivered', () => {
  const deliver = doc => service.markDelivered(staff, doc.id, { expectedVersion: 0 });
  const pickup = { addressText: 'Địa chỉ giả lập', feeVnd: 40000, pickedUpAt: new Date(NOW - 120 * MINUTE) };
  it('GRM-HB-08-UTCID01 records home delivery timestamp with MSG175 for pickup appointment', async () => {
    const doc = await seed({ pickup });
    await expect(deliver(doc)).resolves.toMatchObject({ messageCode: 'MSG175', petNames: 'Milo', deliveredAt: new Date(NOW).toISOString() });
    expect((await read(doc)).pickup.deliveredAt).toEqual(new Date(NOW));
  });
  it('GRM-HB-08-UTCID02 rejects markDelivered when appointment has no pickup service', async () => {
    await expect(deliver(await seed())).rejects.toMatchObject({ status: 409, code: 'GROOMING_NO_PICKUP' });
  });
  it('GRM-HB-08-UTCID03 records delivery only once and rejects duplicate calls', async () => {
    const doc = await seed({ pickup: { ...pickup, deliveredAt: new Date(NOW - MINUTE) } });
    await expect(deliver(doc)).rejects.toMatchObject({ status: 409, code: 'GROOMING_ALREADY_DELIVERED' });
    expect((await read(doc)).pickup.deliveredAt).toEqual(new Date(NOW - MINUTE));
  });
  it('GRM-HB-08-UTCID04 rejects markDelivered while any pet is still in progress', async () => {
    await expect(deliver(await seed({ pickup, pets: [pet(), pet({ status: 'IN_PROGRESS' })] }))).rejects.toMatchObject({ code: 'GROOMING_HAND_BACK_NOT_READY' });
  });
});

describe('GRM-PAY-02 groomingUnpaidMongoFilter', () => {
  const unpaid = async () => (await col('groomingappointments').find(groomingUnpaidMongoFilter()).toArray()).map(row => String(row._id));
  const closed = { status: 'NOT_PAID', handedBackAt: new Date(NOW) };
  it('GRM-PAY-02-UTCID01 matches NOT_PAID appointment with outstanding balance', async () => {
    const doc = await seed(closed);
    await expect(unpaid()).resolves.toEqual([doc.id]);
  });
  it('GRM-PAY-02-UTCID02 excludes fully paid appointments; tips do not count as debt', async () => {
    await seed({ status: 'HANDED_BACK_PAID', handedBackAt: new Date(NOW), tips: [{ amountVnd: 50000 }],
      shopPayments: [{ amountVnd: 100000, tipVnd: 50000 }] });
    await expect(unpaid()).resolves.toEqual([]);
  });
  it('GRM-PAY-02-UTCID03 matches appointment still owing 1 VND', async () => {
    const doc = await seed({ ...closed, shopPayments: [{ amountVnd: 99999 }] });
    await expect(unpaid()).resolves.toEqual([doc.id]);
  });
  it('GRM-PAY-02-UTCID04 excludes NO_SHOW and CLOSED_NO_CHARGE appointments', async () => {
    await seed({ status: 'NO_SHOW' }); await seed({ status: 'CLOSED_NO_CHARGE', handedBackAt: new Date(NOW) });
    await expect(unpaid()).resolves.toEqual([]);
  });
});
