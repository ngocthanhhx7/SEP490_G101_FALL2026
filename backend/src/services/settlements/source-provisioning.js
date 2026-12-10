import { complaintCounterModel, financeSourceModels } from '../../models/finance-source.model.js';
import { AppError } from '../../utils/app-error.js';
import { rawOperationalCollectionOptions } from '../../models/raw-operational.storage.js';

const primaryIndexes = [
  ['payments', { provider: 1, providerEventId: 1 }, { name: 'verified_provider_event', unique: true }],
  ['payments', { bookingId: 1 }, { name: 'one_verified_booking_receipt', unique: true, partialFilterExpression: { state: 'VERIFIED' } }],
  ['payments', { provider: 1, providerTransactionReference: 1 }, { name: 'one_verified_bank_reference', unique: true,
    partialFilterExpression: { state: 'VERIFIED', providerTransactionReference: { $type: 'string' } } }],
  ['taxassessments', { bookingId: 1 }, { name: 'one_confirmed_booking_assessment', unique: true, partialFilterExpression: { state: 'CONFIRMED' } }],
  ['paymentintents', { providerReference: 1 }, { name: 'payment_intent_provider_reference', unique: true }],
  ['cases', { kind: 1, code: 1 }, { name: 'unique_complaint_code', unique: true,
    partialFilterExpression: { kind: 'COMPLAINT', code: { $type: 'string' } } }]
];
const lookupIndexes = [
  ...['cases', 'refunds', 'visits'].map(name => [name, { bookingId: 1 }, { name: 'booking_source_lookup' }]),
  ['payments', { bookingId: 1, state: 1 }, { name: 'booking_receipt_state' }],
  ['paymentintents', { bookingId: 1, provider: 1, state: 1 }, { name: 'booking_payment_intent_state' }]
];
const counterRefundIndex = ['refunds', { counterReceiptId: 1, providerTransactionReference: 1 }, {
  name: 'one_counter_vietqr_refund_per_transfer', unique: true,
  partialFilterExpression: { sourceType: 'PAYOS_LATE_PAYMENT', counterReceiptId: { $type: 'string' },
    providerTransactionReference: { $type: 'string' } }
}];
// Shared with the read-only metadata inspector; provisioning remains explicit.
export const financeSourceIndexes = [...primaryIndexes, ...lookupIndexes, counterRefundIndex,
  ['visits', { petIds: 1, endAt: 1 }, { name: 'pet_schedule_overlap' }],
  ['visits', { customerId: 1, state: 1 }, { name: 'visit_customer_state' }]];

export async function provisionFinanceSources(connection, { legacyTasks = false } = {}) {
  for (const model of [...Object.values(financeSourceModels(connection, { legacyTasks })), complaintCounterModel(connection)]) {
    await model.createCollection(); await model.createIndexes();
  }
  for (const name of ['bookings', 'visits', 'payments', 'taxassessments', 'paymentintents', 'cases', 'refunds']) {
    if (!(await connection.db.listCollections({ name }, { nameOnly: true }).toArray()).length) {
      await connection.db.createCollection(name, rawOperationalCollectionOptions(name));
    }
  }
  for (const [name, keys, options] of financeSourceIndexes) await connection.db.collection(name).createIndex(keys, options);
}

export async function assertFinanceSourceStorage(connection, { legacyTasks = false } = {}) {
  try {
    for (const [name, keys, options] of [...primaryIndexes, counterRefundIndex]) {
      const indexes = await connection.db.collection(name).listIndexes().toArray();
      const index = indexes.find(row => row.name === options.name);
      if (!matchesUniqueIndex(index, keys, options.partialFilterExpression)) throw new Error('Missing source index');
    }
    for (const [name, keys, options] of lookupIndexes) {
      const index = (await connection.db.collection(name).listIndexes().toArray()).find(row => row.name === options.name);
      if (!index || index.unique || index.sparse || index.partialFilterExpression || index.hidden || index.expireAfterSeconds !== undefined
        || JSON.stringify(index.key) !== JSON.stringify(keys)) throw new Error('Missing source lookup index');
    }
    for (const model of Object.values(financeSourceModels(connection, { legacyTasks }))) {
      const indexes = await model.collection.listIndexes().toArray();
      if (!indexes.some(row => row.name === '_id_' && row.key._id === 1)) throw new Error('Missing source collection');
      if (model.modelName === 'CareMediaBinding'
        && !indexes.some(row => matchesUniqueIndex(row, { visitId: 1, kind: 1 }))) throw new Error('Missing media binding index');
    }
    const counterIndexes = await connection.db.collection('complaintcounters').listIndexes().toArray();
    if (!counterIndexes.some(row => row.name === '_id_' && row.key._id === 1)) throw new Error('Missing complaint counter collection');
  } catch { throw new AppError(503, 'FINANCE_SOURCE_STORAGE_NOT_READY', 'Finance source storage is not provisioned'); }
}

function matchesUniqueIndex(index, keys, partialFilterExpression) {
  return index?.unique === true && !index.hidden && !index.sparse && index.expireAfterSeconds === undefined
    && (!index.collation || index.collation.locale === 'simple')
    && JSON.stringify(index.key) === JSON.stringify(keys)
    && JSON.stringify(index.partialFilterExpression) === JSON.stringify(partialFilterExpression);
}
