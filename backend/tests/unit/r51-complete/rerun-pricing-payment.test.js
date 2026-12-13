import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { Types } from 'mongoose';
import { startMemoryMongo } from './support/memory-mongo.js';
import { calculateQuote } from '../../../src/services/pricing/pricing-calculation.service.js';
import { createPricingService } from '../../../src/services/pricing/pricing.service.js';
import { createPayosPaymentWebhookService } from '../../../src/services/providers/payos/payment-webhook.service.js';
import { createMongoPaymentWebhookRepository } from '../../../src/services/providers/payos/mongo-payment-webhook.repository.js';
import { createBookingPaymentExpiryService } from '../../../src/services/booking-proposals/booking-payment-expiry.service.js';
import { createBookingFinanceSourceService } from '../../../src/services/settlements/booking-finance-source.service.js';
import { provisionFinanceSources } from '../../../src/services/settlements/source-provisioning.js';

// R51 · Report 5.1 Round 2 of cases whose repository test no longer has the inputs written in the workbook.
// Same case codes and expected results as the workbook: one pet per booking (GBR-20), a payment made in time (GBR-18, JOB-03).
const policy = (over = {}) => ({ version: 1, billingMode: 'PER_VISIT', unitMinutes: 60, maxPets: 1, extraPetBps: 0, maxSurchargeBps: 50000,
  orderStepVnd: 1000000, orderStepBps: 0, maxOrderTierBps: 50000, comboPerVisitBps: 0, comboMaxBps: 0, rules: [], ...over });
const dog = (id, weightKg = 4) => ({ _id: id, version: 1, species: 'DOG', breedCode: 'mixed', weightKg, traits: [] });
const travel = { code: 'TRAVEL', label: 'Di chuyển', explanation: 'Dữ liệu giả lập', scope: 'VISIT', bps: 0, flatVnd: 15000, when: {} };
const size = { code: 'DOG_SIZE', label: 'Cân nặng', explanation: 'Dữ liệu giả lập', scope: 'PET', bps: 0, flatVnd: 20000, when: { species: 'DOG', minWeightKg: 5, maxWeightKg: 10 } };

describe('PRICE-CALC-02 calculateQuote: one pet for each booking', () => {
  it.each([
    ['PRICE-CALC-02-UTCID08', 'two pets with extra-pet surcharge', { pets: [dog('a'), dog('b')], rules: [], extraPetBps: 2000 }],
    ['PRICE-CALC-02-UTCID09', 'three pets with extra-pet surcharge', { pets: [dog('a'), dog('b'), dog('c')], rules: [], extraPetBps: 2000 }],
    ['PRICE-CALC-02-UTCID10', 'two pets with travel surcharge', { pets: [dog('a'), dog('b')], rules: [travel] }],
    ['PRICE-CALC-02-UTCID11', 'two pets with weight and travel surcharges', { pets: [dog('a', 8), dog('b')], rules: [size, travel], extraPetBps: 2000 }],
    ['PRICE-CALC-02-UTCID12', 'two pets across three visits', { pets: [dog('a', 8), dog('b')], rules: [size, travel], extraPetBps: 2000, visitCount: 3 }]
  ])('%s %s is rejected without returning a quote', (_code, _title, { pets, visitCount = 1, ...rules }) => {
    expect(() => calculateQuote({ baseAmountVnd: 100000, priceVersion: 1, policy: policy(rules), pets, durationMinutes: 60, visitCount }))
      .toThrow(expect.objectContaining({ code: 'PET_LIMIT' }));
  });
});

describe('QUOTE-01 quote, QUOTE-02 basket: one pet for each booking', () => {
  const OWNER = '1'.repeat(24), PETS = ['c'.repeat(24), 'd'.repeat(24)];
  const line = { serviceId: 'a'.repeat(24), petIds: PETS, durationMinutes: 60, visitCount: 1 };
  const subject = () => {
    const create = jest.fn(async ([row]) => [{ ...row, _id: 'e'.repeat(24) }]);
    const repository = { models: { DecisionSnapshot: { create } }, readTier: async () => ({ tierCode: 'MEMBER', tierPolicyVersion: null, discountBps: 0 }),
      context: async () => ({ price: { amountVnd: 100000, version: 1 }, version: { version: 1 }, servicePolicy: { version: 1, title: 'Chính sách', body: 'Giả lập' }, pets: PETS.map(id => dog(id)), policy: policy() }) };
    return { create, service: createPricingService({ repository, clock: () => Date.parse('2026-12-12T03:00:00Z') }) };
  };
  it('QUOTE-01-UTCID02 two pets in one booking are rejected without saving quote', async () => {
    const { service, create } = subject();
    await expect(service.quote(OWNER, line)).rejects.toMatchObject({ status: 422 });
    expect(create).not.toHaveBeenCalled();
  });
  it('QUOTE-02-UTCID02 basket line with two pets is rejected without saving quote', async () => {
    const { service, create } = subject();
    await expect(service.basket(OWNER, { items: [line] })).rejects.toMatchObject({ status: 422 });
    expect(create).not.toHaveBeenCalled();
  });
});

describe('PAY-WH-01 handleWebhook with JOB-03', () => {
  // Paid 03:55Z, deadline 04:00Z, payOS calls back 04:02Z; JOB-03 runs the next minute.
  const DEADLINE = new Date('2026-11-12T04:00:00Z'), ids = Object.fromEntries(['booking', 'visit', 'customer', 'intent'].map(key => [key, new Types.ObjectId()]));
  let db, time, webhook, worker;
  beforeAll(async () => {
    db = await startMemoryMongo('synthetic_r51_rerun_webhook');
    await provisionFinanceSources(db.connection); await db.connection.db.createCollection('notifications');
    const finance = createBookingFinanceSourceService({ connection: db.connection, clock: () => new Date(time) });
    const repository = createMongoPaymentWebhookRepository({ connection: db.connection, finance });
    webhook = createPayosPaymentWebhookService({ repository, clock: () => new Date(time), provider: { verifyWebhook: async body => body.data } });
    worker = createBookingPaymentExpiryService({ connection: db.connection, clock: () => time, settlePaidBooking: repository.settlePaidBooking, provider: {
      getPaymentLink: async orderCode => ({ orderCode, amount: 100000, amountPaid: 100000, amountRemaining: 0, providerStatus: 'PAID', paymentLinkId: 'lien-ket-r51', paidTransaction: { reference: 'FT-R51', amountVnd: 100000 } }) } });
    await db.ready(); await db.clear();
    await db.col('users').insertOne({ _id: ids.customer, displayName: 'Khách giả lập', roles: ['CUSTOMER'], state: 'ACTIVE' });
    await db.col('bookings').insertOne({ _id: ids.booking, customerId: ids.customer, state: 'AWAITING_PAYMENT', paymentState: 'UNPAID', paymentMode: 'PREPAY', version: 0, financeGuardVersion: 0, visitIds: [ids.visit], originalVisitCount: 1,
      paymentSnapshot: { amountVnd: 100000, currency: 'VND' }, checkoutSnapshot: { policyVersion: 'PWC-CHECKOUT-2026-10-30-v1' }, paymentDeadlineAt: DEADLINE });
    await db.col('visits').insertOne({ _id: ids.visit, bookingId: ids.booking, customerId: ids.customer, state: 'SCHEDULED', version: 0, startAt: new Date('2026-11-13T03:00:00Z'), endAt: new Date('2026-11-13T04:00:00Z') });
    await db.col('paymentintents').insertOne({ _id: ids.intent, bookingId: ids.booking, customerId: ids.customer, provider: 'PAYOS', providerReference: '900900', amountVnd: 100000, currency: 'VND', state: 'PENDING', linkState: 'READY', linkRequestedAt: new Date('2026-11-12T03:46:00Z'), paymentLinkId: 'lien-ket-r51', version: 0, expiresAt: DEADLINE });
  }, 600000);
  afterAll(async () => { await db?.stop(); }, 30000);

  it('PAY-WH-01-UTCID04 paid on time with delayed payOS webhook: recorded once and booking confirmed', async () => {
    const body = { data: { orderCode: 900900, amount: 100000, currency: 'VND', code: '00', desc: 'success', reference: 'FT-R51', paymentLinkId: 'lien-ket-r51', transactionDateTime: '2026-11-12 10:55:00', description: 'R51' } };
    time = Date.parse('2026-11-12T04:02:00Z');
    await webhook.handleWebhook(body);
    expect(await db.col('bookings').findOne({ _id: ids.booking })).not.toMatchObject({ state: 'PAYMENT_EXPIRED' });
    time += 60000; await worker.runBatch(); await worker.runBatch(); await webhook.handleWebhook(body);
    expect(await db.col('bookings').findOne({ _id: ids.booking })).toMatchObject({ state: 'DISPATCH_PENDING', paymentState: 'PAID' });
    expect(await db.col('payments').find({ bookingId: ids.booking }).toArray()).toEqual([expect.objectContaining({ state: 'VERIFIED', receiptMoney: { amountVnd: 100000, currency: 'VND' } })]);
    expect(await db.col('refunds').countDocuments()).toBe(0);
  });
});
