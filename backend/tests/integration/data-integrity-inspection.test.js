import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import { inspectDataIntegrity } from '../../src/services/data-integrity-inspection.service.js';
import { CHECKOUT_POLICY_VERSION } from '../../src/services/booking-proposals/checkout-snapshot.service.js';
import { rawOperationalCollectionOptions } from '../../src/models/raw-operational.storage.js';

const time = hour => new Date(Date.UTC(2026, 11, 3, hour));
const id = () => new mongoose.Types.ObjectId();
const privateMarker = 'synthetic-value-excluded-from-audit';
let replica;
let connection;
let db;

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'phase2_integrity_audit',
    autoCreate: false, autoIndex: false }).asPromise();
  db = connection.db;
  await seedDrift();
});

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
});

async function seedDrift() {
  const user = id(), stranger = id(), booking = id(), otherBooking = id(), service = id(), intent = id(), pet = id();
  const first = id(), overlap = id(), boundary = id(), missing = id(), orphan = id(), superseded = id();
  await db.collection('users').insertOne({ _id: user, state: 'DEACTIVATED', name: privateMarker });
  await db.collection('pets').insertMany([{ _id: pet, ownerId: user, state: 'ARCHIVED' }, { ownerId: stranger }]);
  await db.collection('services').insertOne({ _id: service, active: false });
  await db.collection('bookings').insertMany([
    { _id: booking, customerId: user, visitIds: [first, boundary, missing, missing] },
    { _id: otherBooking, customerId: stranger, visitIds: [overlap] }
  ]);
  const visit = { bookingId: booking, customerId: user, serviceId: service, petIds: [String(pet)], sitterId: user, state: 'ASSIGNED' };
  await db.collection('visits').insertMany([
    { ...visit, _id: first, startAt: time(9), endAt: time(10) },
    { ...visit, _id: boundary, startAt: time(10), endAt: time(11) },
    { ...visit, _id: overlap, customerId: stranger, startAt: time(9), endAt: time(10) },
    { ...visit, _id: orphan, bookingId: id(), petIds: [id()], startAt: time(11), endAt: time(10) },
    { ...visit, _id: superseded, state: 'SUPERSEDED', startAt: time(9), endAt: time(10) }
  ]);
  const allocationVersion = 'PWC-BOARDING-SHIFT-2026-10-30-v1';
  const goodQuote = { baseVnd: 100000, surchargeVnd: 5000, discountVnd: 10000, subtotalVnd: 95000,
    tierDiscountVnd: 3000, pickupFeeVnd: 4000, totalVnd: 96000 };
  for (const [net, totalVnd] of [[92000, 96000], [91000, 100000]]) {
    const sourceVisit = id(), shift = id(), boardingBooking = id();
    await db.collection('bookings').insertOne({ _id: boardingBooking, customerId: user, visitIds: [shift],
      checkoutSnapshot: { policyVersion: CHECKOUT_POLICY_VERSION, quote: { ...goodQuote, totalVnd },
        customerVisits: [{ _id: sourceVisit, snapshots: { boarding: true, employeeServiceNetVnd: 92000 } }] },
      carePlanSnapshot: { allocationVersion } });
    await db.collection('visits').insertOne({ ...visit, _id: shift, bookingId: boardingBooking, state: 'COMPLETED',
      startAt: time(5), endAt: time(6), customerVisitId: String(sourceVisit),
      snapshots: { allocationVersion, employeeServiceNetVnd: net } });
  }
  const shop = { status: 'BOOKED', slot: { startAt: time(9), endAt: time(11) } };
  const groomingPet = { petId: pet, status: 'BOOKED', durationMinutes: 60 };
  await db.collection('groomingappointments').insertMany([
    { ...shop, pets: [groomingPet] },
    { ...shop, pets: [{ ...groomingPet, status: 'CANCELLED_NO_CHARGE' }] },
    { ...shop, pets: [{ ...groomingPet, assignmentWindow: { startAt: time(11), endAt: time(12) } }] },
    { ...shop, status: 'CANCELLED', pets: [] }
  ]);
  await db.collection('paymentintents').insertOne({ _id: intent });
  // Fresh schemas would reject the duplicate or versioned-invalid records.
  const receipt = { provider: 'PAYOS', state: 'VERIFIED', providerEventId: privateMarker,
    providerTransactionReference: privateMarker, bookingId: booking, intentId: intent,
    receivedAt: time(7), verifiedAt: time(7), receiptMoney: { amountVnd: 90000, currency: 'VND' }, version: 1 };
  await db.collection('payments').insertMany([
    { ...receipt, storageContractVersion: 1 },
    { ...receipt, storageContractVersion: 1, intentId: id(), receiptMoney: { amountVnd: '90000', currency: 'VND' } },
    { provider: 'PAYOS', state: 'VERIFIED', bookingId: otherBooking }
  ]);
  const available = id(), purchase = id(), overRefund = id();
  const order = { status: 'PLACED', customerId: user, subtotal: 100000, shippingFee: 0,
    total: 100000, idempotencyKey: privateMarker, paid: true };
  await db.collection('productorders').insertMany([
    { ...order, _id: purchase, lines: [{ productId: available, quantity: 1 }] },
    { ...order, status: 'CANCELLED', total: 90000, refundMarked: true, refundAmountVnd: 100000,
      lines: [{ productId: available, quantity: 20 }] },
    { ...order, status: 'AWAITING_PAYMENT', channel: 'COUNTER', counterCreatedBy: user, lines: [{ productId: available, quantity: 1 }] },
    { ...order, status: 'AWAITING_PAYMENT', channel: 'COUNTER', counterCreatedBy: user, lines: [{ productId: available, quantity: 1 }] },
    { ...order, _id: overRefund, status: 'DELIVERED', idempotencyKey: 'synthetic-unrelated-order' }
  ]);
  const claim = { status: 'REFUND_APPROVED', unitPriceVnd: 100000, unitDiscountVnd: 10000,
    quantity: 1, refundAmountVnd: 90000, compensationAmountVnd: 10000 };
  await db.collection('faultyproductclaims').insertMany([
    { ...claim, orderId: purchase }, { ...claim, refundAmountVnd: 100000, compensationAmountVnd: 0 },
    { ...claim, orderId: overRefund },
    { status: 'REFUND_APPROVED', unitPriceVnd: 100000, quantity: 1, refundAmountVnd: 100000 }
  ]);
  await db.collection('cases').insertMany([
    { orderId: purchase, kind: 'COMPLAINT', moneyDecision: { amountVnd: 10000 } },
    { orderId: overRefund, kind: 'COMPLAINT', moneyDecision: { amountVnd: 20000 } }
  ]);
  await db.collection('products').insertMany([
    { name: privateMarker, stockOnHand: 3, quantityHeld: 2, deletedAt: time(6) },
    { stockOnHand: 0, quantityHeld: 1 },
    { _id: available, stockOnHand: 5, quantityHeld: 3 },
    { stockOnHand: mongoose.Types.Decimal128.fromString('2'), quantityHeld: 0 }
  ]);
  await db.collection('caremediabindings').insertMany([
    { visitId: String(first), ownerId: String(user) }, { visitId: String(id()) }
  ]);
  const credit = id(), creditOnlyVoided = id();
  await db.collection('payrollservicecredits').insertMany([{ _id: credit, visitId: first }, { visitId: first }, { visitId: id() }]);
  await db.collection('payrollstatements').insertMany([
    { status: 'PREPARED', creditIds: [credit, creditOnlyVoided, creditOnlyVoided] },
    { status: 'PAID', creditIds: [credit] },
    { status: 'VOIDED', creditIds: [creditOnlyVoided] }
  ]);
  await db.collection('authsessions').insertMany([{ expiresAt: time(6) }, { expiresAt: time(13) }]);
}

const byId = report => Object.fromEntries(report.checks.map(row => [row.id, row]));

describe('Phase 3.1 audit rule controls', () => {
  const ownerId = id(), bookingId = id(), intentId = id(), serviceId = id(), visitId = id();
  const visit = { _id: visitId, bookingId, customerId: ownerId, serviceId, sitterId: ownerId,
    state: 'COMPLETED', startAt: time(5), endAt: time(6) };
  const receipt = { bookingId, intentId, provider: 'PAYOS', state: 'VERIFIED', storageContractVersion: 1,
    providerEventId: 'synthetic-event', providerTransactionReference: 'synthetic-reference',
    receivedAt: time(7), verifiedAt: time(7), receiptMoney: { amountVnd: 90000, currency: 'VND' }, version: 1 };
  const order = { subtotal: 90000, shippingFee: 0, total: 90000 };

  test.each([
    ['visit_service_missing', 'visits', [
      { ...visit, serviceId: null }, { ...visit, serviceId: undefined }
    ], [{ ...visit, serviceId: id() }]],
    ['visit_employee_missing', 'visits', [
      { ...visit, sitterId: null }, { ...visit, sitterId: undefined }
    ], [{ ...visit, sitterId: id() }]],
    ['payment_booking_missing', 'payments', [
      receipt, { provider: 'PAYOS', state: 'VERIFIED', bookingId: id() },
      { ...receipt, providerEventId: 'reconcile-event', state: 'RECONCILIATION_REQUIRED', bookingId: null }
    ], [{ ...receipt, bookingId: id(), providerEventId: 'orphan-event', providerTransactionReference: 'other-reference' }]],
    ['care_media_owner_missing', 'caremediabindings', [
      { visitId, ownerId }, { visitId: String(visitId), ownerId: String(ownerId) },
      { visitId, ownerId: null }, { visitId }
    ], [{ visitId: String(visitId), ownerId: String(id()) }]],
    ['order_invalid_status', 'productorders', [
      { ...order, status: 'PLACED' }, { ...order, channel: 'COUNTER', status: 'PAID' }
    ], [{ ...order, channel: 'COUNTER', status: 'PLACED' }, { ...order, status: 'PAID' },
      { ...order, status: null }, { ...order }]]
  ])('%s distinguishes controls from its own findings and never changes storage', async (ruleId, source, controls, invalid) => {
    const fixture = connection.getClient().db('synthetic_audit_' + ruleId);
    await fixture.collection('users').insertOne({ _id: ownerId, state: 'DEACTIVATED' });
    await fixture.collection('bookings').insertOne({ _id: bookingId, customerId: ownerId, visitIds: [visitId] });
    await fixture.collection('services').insertOne({ _id: serviceId, active: false });
    await fixture.collection('paymentintents').insertOne({ _id: intentId, bookingId });
    await fixture.createCollection('payments', rawOperationalCollectionOptions('payments'));
    await fixture.collection('payments').createIndex({ bookingId: 1 });
    const sourceRows = fixture.collection(source);
    await fixture.collection('visits').insertOne(visit);
    // Preserve the difference between missing and BSON null for optional fields.
    await sourceRows.insertMany(controls.map(row => ({ ...row, _id: id() })), { ignoreUndefined: true });
    if (source === 'visits') {
      await fixture.collection('bookings').updateOne({ _id: bookingId },
        { $set: { visitIds: await sourceRows.distinct('_id') } });
    }
    const audit = async () => (await inspectDataIntegrity(fixture, { asOf: time(8), maxRows: 20 })).checks;
    const findings = rows => rows.filter(row => row.status === 'CHECKED' && row.affected > 0).map(row => row.id);
    const controlChecks = await audit();
    expect(controlChecks.find(row => row.id === ruleId)).toMatchObject({ status: 'CHECKED', affected: 0 });
    expect(findings(controlChecks)).toEqual([]);

    const { insertedIds } = await sourceRows.insertMany(invalid.map(row => ({ ...row, _id: id() })));
    if (source === 'visits') {
      await fixture.collection('bookings').updateOne({ _id: bookingId }, { $push: { visitIds: { $each: Object.values(insertedIds) } } });
    }
    const snapshot = async () => {
      const stores = await fixture.listCollections().toArray();
      const data = {};
      for (const { name, options } of stores) {
        const collection = fixture.collection(name);
        data[name] = { options, indexes: await collection.indexes(),
          rows: await collection.find({}, { promoteValues: false }).sort({ _id: 1 }).toArray() };
      }
      return mongoose.mongo.BSON.serialize(data);
    };
    const before = await snapshot();
    const checks = await audit();
    expect(checks.find(row => row.id === ruleId)).toMatchObject({ status: 'CHECKED', affected: invalid.length });
    expect(findings(checks)).toEqual([ruleId]);
    await expect(snapshot()).resolves.toEqual(before);
  });
});

describe('Phase 2 read-only data integrity diagnostics', () => {
  test('reports aggregate drift, excludes permitted legacy and historical shapes and preserves data', async () => {
    const collect = async () => {
      const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map(row => row.name).sort();
      const out = {};
      for (const name of names) out[name] = (await db.collection(name).find({}).sort({ _id: 1 }).toArray());
      return mongoose.mongo.BSON.serialize(out);
    };
    const before = await collect();
    const report = await inspectDataIntegrity(db, { asOf: time(8) });
    await expect(collect()).resolves.toEqual(before);
    expect(report.checks.filter(row => row.status !== 'CHECKED')).toEqual([]);
    const checks = byId(report);
    for (const [name, count] of Object.entries({
      pet_owner_missing: 1, booking_customer_missing: 1, visit_booking_missing: 1, visit_service_missing: 0,
      visit_employee_missing: 0, visit_pet_missing: 1, visit_booking_customer_mismatch: 1, visit_missing_from_booking: 1,
      booking_invalid_visit_link: 2, booking_quote_money_mismatch: 1, boarding_shift_net_mismatch: 1, payment_booking_missing: 0,
      payment_intent_missing: 1,
      payroll_credit_visit_missing: 1, payroll_credit_visit_not_completed: 2, payroll_credit_reused_across_statements: 1,
      care_media_visit_missing: 1, care_media_owner_missing: 0,
      payment_duplicate_provider_event: 1, payment_duplicate_verified_reference: 1, order_duplicate_online_command: 1,
      order_duplicate_counter_command: 1, payroll_duplicate_visit_credit: 1, booking_duplicate_visit_link: 1,
      payment_versioned_schema: 1, order_invalid_status: 0, order_money_mismatch: 1, order_refund_exceeds_paid_total: 1,
      order_total_refund_exceeds_paid_total: 2, faulty_claim_split_mismatch: 1, product_invalid_stock_balance: 2, product_hold_mismatch_with_open_orders: 2,
      grooming_pet_count_outside_contract: 1,
      sessions_expired_observation: 1, visit_invalid_interval: 1, home_pet_overlap: 2, home_employee_overlap: 2,
      grooming_home_pet_overlap: 1
    })) expect({ id: name, affected: checks[name].affected }).toEqual({ id: name, affected: count });
    expect(JSON.stringify(report)).not.toContain(privateMarker);
    expect(checks.sessions_expired_observation.severity).toBe('observation');
    expect(checks.order_duplicate_counter_command.unit).toBe('duplicate_groups');

    const limited = byId(await inspectDataIntegrity(db, { maxRows: 1, asOf: time(8) }));
    expect(limited.payment_duplicate_provider_event).toMatchObject({ status: 'TRUNCATED', sampled: 1, affected: 0 });
    await expect(inspectDataIntegrity(db, { maxRows: 10001 })).rejects.toThrow('Invalid audit limits');
  });

  test('existing audit CLI emits only the integrity report in opt-in mode', async () => {
    const { stdout } = await promisify(execFile)(process.execPath, ['scripts/database/audit-layout.js', '--integrity'], {
      env: { MONGO_URI: replica.getUri(), MONGO_DB: db.databaseName, NODE_ENV: 'test',
        ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) },
      timeout: 15000
    });
    expect(stdout).not.toContain(privateMarker);
    const report = JSON.parse(stdout);
    expect(report).toMatchObject({ readOnly: true, snapshot: true, maxRows: 1000 });
    expect(byId(report).product_invalid_stock_balance).toMatchObject({ status: 'CHECKED', affected: 2 });
  });

  test('reports absent storage and reads a consistent cut while another session writes', async () => {
    const empty = connection.getClient().db('phase2_integrity_snapshot');
    const owner = id();
    await empty.createCollection('users');
    await empty.collection('pets').insertOne({ ownerId: owner });
    await empty.collection('bookings').insertOne({ customerId: owner });
    // Inject a write through the normal client after the first snapshot read,
    // before the second rule checks the same owner. The writer uses a different session.
    let inserted = false;
    const observed = {
      client: empty.client,
      listCollections: (...args) => empty.listCollections(...args),
      collection(name) {
        const actual = empty.collection(name);
        if (inserted || name !== 'pets') return actual;
        return {
          aggregate(...args) {
            expect(args[1]).toMatchObject({ maxTimeMS: 1500, timeoutMS: 1500, allowDiskUse: false });
            return { async toArray() {
              const rows = await actual.aggregate(...args).toArray();
              await empty.collection('users').insertOne({ _id: owner });
              inserted = true;
              return rows;
            } };
          }
        };
      }
    };
    const snapshot = byId(await inspectDataIntegrity(observed));
    expect(snapshot.pet_owner_missing.affected).toBe(1);
    expect(snapshot.booking_customer_missing.affected).toBe(1);
    expect(snapshot.visit_booking_missing).toMatchObject({ status: 'NOT_AVAILABLE', missingCollections: ['visits'] });
    const retry = byId(await inspectDataIntegrity(empty));
    expect(retry.pet_owner_missing.affected).toBe(0);
    expect(retry.booking_customer_missing.affected).toBe(0);
  });
});

test('large owner audit reports only capped source rows and excludes archived ownership from findings', async () => {
  const database = connection.getClient().db('phase3_large_integrity_fixture');
  const ownerId = id();
  await database.collection('users').insertOne({ _id: ownerId, state: 'DEACTIVATED' });
  await database.collection('pets').insertMany(Array.from({ length: 12000 }, (_, index) => ({
    _id: index,
    ownerId: index === 500 || index === 11000 ? id() : ownerId,
    state: 'ARCHIVED'
  })));
  const report = byId(await inspectDataIntegrity(database, { maxRows: 1000 }));
  expect(report.pet_owner_missing).toMatchObject({ status: 'TRUNCATED', sampled: 1000, affected: 1 });
  expect(report.booking_customer_missing).toMatchObject({ status: 'NOT_AVAILABLE' });
  const expanded = byId(await inspectDataIntegrity(database, { maxRows: 10000 }));
  expect(expanded.pet_owner_missing).toMatchObject({ status: 'TRUNCATED', sampled: 10000, affected: 1 });
  expect(await database.collection('pets').countDocuments()).toBe(12000);
});
