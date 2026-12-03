import { afterAll, beforeAll, expect, test } from '@jest/globals';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { provisionGroomingStorage } from '../../src/services/grooming/grooming-storage.service.js';
import { assertNoUnpaidGrooming, hasUnpaidGrooming } from '../../src/services/grooming/grooming-unpaid.service.js';

let replica;
let connection;
beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), {
    dbName: 'synthetic_grooming_payment_history', autoCreate: false, autoIndex: false
  }).asPromise();
  await provisionGroomingStorage(connection);
});

afterAll(async () => {
  await connection?.close();
  await replica?.stop();
});

test('GBR-11 holds only for an actual outstanding or invalid handed-back appointment, regardless of history length', async () => {
  const appointments = connection.db.collection('groomingappointments');
  const customerId = new mongoose.Types.ObjectId();
  const otherCustomerId = new mongoose.Types.ObjectId();
  const handedBackAt = new Date('2026-11-02T08:00:00.000Z');
  const paid = {
    customerId, handedBackAt, status: 'HANDED_BACK_PAID', pricing: { totalVnd: 100000 },
    payment: { amountVnd: 100000 }, slot: { startAt: handedBackAt }
  };
  const record = (key, changes = {}) => ({
    ...paid, code: key, requestReceipt: { key }, ...changes
  });
  await appointments.insertMany(Array.from({ length: 201 }, (_, index) => record(`PAID-${index}`)));
  await appointments.insertMany([
    record('OTHER-CUSTOMER', { customerId: otherCustomerId, payment: { amountVnd: 0 } }),
    record('CANCELLED', { status: 'CANCELLED', payment: { amountVnd: 0 } })
  ]);
  await expect(assertNoUnpaidGrooming(connection, customerId)).resolves.toBeUndefined();

  await appointments.insertMany(Array.from({ length: 799 }, (_, index) => record(`PAID-LATER-${index}`)));
  await expect(hasUnpaidGrooming(connection, customerId)).resolves.toBe(false);

  const previousSlot = new Date('2026-10-31T08:00:00.000Z');
  const overdue = await appointments.insertOne(record('COUNTER-OLDER', {
    status: 'CHECKED_IN', createdChannel: 'COUNTER', prepaid: { amountVnd: 100000 }, payment: {},
    pets: [{ surchargeConsent: true, surchargeVnd: 20000 }], slot: { startAt: previousSlot }
  }));
  const session = await connection.startSession();
  try {
    await session.withTransaction(async () => {
      await expect(assertNoUnpaidGrooming(connection, customerId, session))
        .rejects.toMatchObject({ code: 'GROOMING_PAYMENT_OUTSTANDING', status: 409 });
      await appointments.updateOne({ _id: overdue.insertedId }, { $set: { 'payment.amountVnd': 120000 } }, { session });
      await expect(hasUnpaidGrooming(connection, customerId, session)).resolves.toBe(false);
    });
  } finally {
    await session.endSession();
  }
  await appointments.insertOne(record('MALFORMED', {
    payment: { amountVnd: '100000' }, slot: { startAt: previousSlot }
  }));
  await expect(hasUnpaidGrooming(connection, customerId)).resolves.toBe(true);
  await appointments.updateOne({ code: 'MALFORMED' }, { $set: {
    'payment.amountVnd': mongoose.Types.Decimal128.fromString('100000')
  } });
  await expect(hasUnpaidGrooming(connection, customerId)).resolves.toBe(true);
});
