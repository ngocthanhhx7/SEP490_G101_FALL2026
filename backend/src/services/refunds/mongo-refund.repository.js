import { createHash, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { AppError } from '../../utils/app-error.js';
import { hasRole } from '../../utils/roles.js';
import { financeSourceModels } from '../../models/finance-source.model.js';
import { createUnitOfWork } from '../unit-of-work.service.js';
import {
  hasSimulatedPaymentData,
  isFixtureAccount,
  isFixtureKey,
  isSimulatedReference
} from '../fixture-isolation.service.js';
import { createRefundService, REFUND_STATUS } from './refund.service.js';

const HEX24 = /^[a-f0-9]{24}$/i;
const SERVICE_STATUSES = new Set(Object.values(REFUND_STATUS));
const SETTLEABLE_STATES = new Set(['RECORDED', 'APPROVED', 'TRANSFER_PENDING']);
const RELEASABLE_STATES = new Set(['RECORDED', 'APPROVED']);

const sha = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function queryIds(id) {
  return HEX24.test(id) ? [id, new Types.ObjectId(id)] : [id];
}

function normalizeStatus(row) {
  if (typeof row.status === 'string' && SERVICE_STATUSES.has(row.status)) return row.status;
  if (typeof row.state === 'string' && SERVICE_STATUSES.has(row.state)) return row.state;
  if (row.state === 'RECORDED' || !row.state) return REFUND_STATUS.APPROVED;
  return row.state;
}

function normalizeRefund(row) {
  if (!row) return null;
  const createdAtRaw = row.createdAt ?? row.recordedAt ?? new Date(0);
  const createdAt = createdAtRaw instanceof Date ? createdAtRaw.toISOString() : String(createdAtRaw);
  return {
    id: String(row._id),
    _rawId: row._id,
    sourceRef: row.sourceRef ?? {
      type: 'CANCELLATION',
      id: String(row.bookingId ?? row._id)
    },
    amountVnd: row.amountVnd,
    reason: typeof row.reason === 'string' && row.reason.trim()
      ? row.reason.trim()
      : (row.sourceType ?? 'Hoàn tiền lịch đặt'),
    status: normalizeStatus(row),
    version: Number.isSafeInteger(row.version) ? row.version : 0,
    createdAt,
    decision: row.decision ?? null,
    transfer: row.transfer ?? null,
    bookingId: row.bookingId ? String(row.bookingId) : null,
    customerId: row.customerId ? String(row.customerId) : null,
    fixtureKey: row.fixtureKey ?? null,
    simulated: Boolean(row.simulated)
  };
}

/**
 * Create the transactional MongoDB-backed refund service reusing `refunds`, `financesourcecommands`, and `financesourceevents`.
 */
export function createMongoRefundService({ connection, clock = () => new Date() } = {}) {
  if (!connection?.db) throw new TypeError('Database connection is required');
  const { FinanceSourceCommand: commands, FinanceSourceEvent: events } = financeSourceModels(connection);
  const unitOfWork = createUnitOfWork(connection);
  const col = (name) => connection.db.collection(name);
  const currentTime = () => {
    const value = clock();
    return value instanceof Date ? value : new Date(value);
  };

  async function resolveIsFixtureRefund(refund, session) {
    if (!refund) return false;
    if (refund.simulated === true || isFixtureKey(refund.fixtureKey)) return true;
    if (refund.customerId && await isFixtureAccount(connection, refund.customerId, { session })) {
      return true;
    }
    if (refund.bookingId && HEX24.test(refund.bookingId)) {
      const booking = await col('bookings').findOne(
        { _id: new Types.ObjectId(refund.bookingId) },
        {
          session,
          projection: {
            fixtureKey: 1,
            customerId: 1,
            payment: 1,
            providerReference: 1,
            providerTransactionReference: 1,
            providerEventId: 1
          },
          maxTimeMS: 3000
        }
      );
      if (booking) {
        if (hasSimulatedPaymentData(booking)) return true;
        if (booking.customerId && await isFixtureAccount(connection, booking.customerId, { session })) {
          return true;
        }
      }
    }
    return false;
  }

  async function recordEvent(id, type, bookingId, actorId, at, session) {
    await events.create([{
      _id: id,
      type,
      bookingId: bookingId ? String(bookingId) : undefined,
      actorId: actorId ? String(actorId) : undefined,
      resourceId: undefined,
      at
    }], { session });
  }

  const refundsRepo = {
    async findCommand({ actorId, operation, key }, session) {
      return commands.findById(`refund-cmd:${sha({ actorId, operation, key })}`).session(session).lean();
    },

    async saveCommand({ actorId, operation, key, fingerprint, result }, session) {
      await commands.create([{
        _id: `refund-cmd:${sha({ actorId, operation, key })}`,
        fingerprint,
        result,
        createdAt: currentTime()
      }], { session });
    },

    async create(record, session) {
      const _id = new Types.ObjectId();
      const doc = {
        _id,
        ...record,
        state: record.status,
        recordedAt: currentTime()
      };
      await col('refunds').insertOne(doc, { session });
      return normalizeRefund(doc);
    },

    async getById(id, session) {
      const doc = await col('refunds').findOne({ _id: { $in: queryIds(id) } }, { session });
      return normalizeRefund(doc);
    },

    async compareAndSet(id, expectedVersion, patch, session) {
      const existing = await col('refunds').findOne(
        { _id: { $in: queryIds(id) } },
        { session, projection: { _id: 1, customerId: 1, bookingId: 1, fixtureKey: 1, simulated: 1 } }
      );
      if (!existing) return null;
      const versionMatch = expectedVersion === 0
        ? { $or: [{ version: 0 }, { version: { $exists: false } }] }
        : { version: expectedVersion };
      const fixtureFlag = await resolveIsFixtureRefund({
        simulated: Boolean(existing.simulated),
        fixtureKey: existing.fixtureKey ?? null,
        customerId: existing.customerId ? String(existing.customerId) : null,
        bookingId: existing.bookingId ? String(existing.bookingId) : null
      }, session);
      const result = await col('refunds').findOneAndUpdate(
        { _id: existing._id, ...versionMatch },
        {
          $set: {
            ...patch,
            ...(patch.status ? { state: patch.status } : {}),
            ...(fixtureFlag ? { simulated: true } : {}),
            updatedAt: currentTime()
          }
        },
        { session, returnDocument: 'after' }
      );
      const updatedDoc = result && Object.hasOwn(result, 'value') ? result.value : result;
      return normalizeRefund(updatedDoc);
    },

    async reserveRefundableAmount({ refundId, amountVnd }, session) {
      const doc = await col('refunds').findOne(
        { _id: { $in: queryIds(refundId) } },
        { session, projection: { amountVnd: 1 } }
      );
      return Boolean(doc && Number.isSafeInteger(amountVnd) && doc.amountVnd === amountVnd);
    },

    async settleRefundReservation({ refundId, amountVnd }, session) {
      const doc = await col('refunds').findOne(
        { _id: { $in: queryIds(refundId) } },
        { session, projection: { amountVnd: 1, state: 1, status: 1 } }
      );
      if (!doc || doc.amountVnd !== amountVnd) return false;
      const active = doc.status ?? doc.state ?? 'RECORDED';
      return SETTLEABLE_STATES.has(active);
    },

    async releaseRefundReservation({ refundId, amountVnd }, session) {
      const doc = await col('refunds').findOne(
        { _id: { $in: queryIds(refundId) } },
        { session, projection: { amountVnd: 1, state: 1, status: 1 } }
      );
      if (!doc || doc.amountVnd !== amountVnd) return false;
      const active = doc.status ?? doc.state ?? 'RECORDED';
      return RELEASABLE_STATES.has(active);
    },

    async appendEvent(event, session) {
      await events.create([{
        _id: `refund-ev:${randomUUID()}`,
        type: event.type,
        actorId: event.actorId ? String(event.actorId) : undefined,
        resourceId: String(event.refundId),
        at: event.occurredAt ? new Date(event.occurredAt) : currentTime()
      }], { session });
    }
  };

  return createRefundService({
    unitOfWork,
    refunds: refundsRepo,
    ledger: {
      async append(entry, session) {
        await recordEvent(
          `refund-ledger:${entry.operationId}`,
          entry.entryType,
          entry.sourceRef?.id,
          entry.actorId,
          entry.occurredAt ? new Date(entry.occurredAt) : currentTime(),
          session
        );
      }
    },
    capacity: {
      async resolve() {
        return { ready: true, bucket: 'REFUNDABLE_AVAILABLE', decisionIds: [], availableRefundableVnd: Number.MAX_SAFE_INTEGER };
      }
    },
    authorizeSource: async ({ actor, action }) => {
      if (action === 'PROPOSE_REFUND') return hasRole(actor?.roles, 'STAFF');
      return Array.isArray(actor?.roles) && actor.roles.includes('ADMIN');
    },
    validateTransfer: async ({ refund, outcome, transferReference, evidenceReference, transaction }) => {
      const isFixtureRefund = await resolveIsFixtureRefund(refund, transaction);
      const hasSimRef = isSimulatedReference(transferReference) || isSimulatedReference(evidenceReference);
      if (hasSimRef && !isFixtureRefund) {
        throw new AppError(
          403,
          'SIMULATED_REFUND_FIXTURE_ONLY',
          'Simulated refund references are restricted to fixture bookings'
        );
      }
      if (isFixtureRefund && outcome === 'CONFIRMED' && !isSimulatedReference(transferReference)) {
        throw new AppError(
          422,
          'SIMULATED_TRANSFER_REFERENCE_REQUIRED',
          'Fixture refunds must use a COURSEWORK_SIMULATION_ONLY: transfer reference'
        );
      }
    },
    clock: currentTime
  });
}
