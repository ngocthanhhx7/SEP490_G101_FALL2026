import { Types } from 'mongoose';
import { authorize, fail, integer } from './read-projection.js';
import { createScopedCursor } from '../../utils/scoped-cursor.js';
import { REPORT_TABS, reportFilters } from '../../validators/operational-report.validator.js';
import { reportSources } from './operational-report-sources.js';
import { isFixtureUserDoc, isSimulatedReference } from '../fixture-isolation.service.js';

const required = ['bookings', 'visits', 'groomingappointments', 'payments', 'paymentintents', 'refunds', 'users'];
const add = (a, b) => integer(integer(a) + integer(b));
const validDate = value => value instanceof Date && Number.isFinite(+value);
const compare = (a, b) => +b.at - +a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
const clean = (value, max = 200) => typeof value === 'string' && value.trim() ? value.slice(0, max) : null;
const needsMoney = tab => ['payments', 'refunds'].includes(tab);

export function createOperationalReportService({ connection, cursorSecret, clock = Date.now }) {
  const codec = typeof cursorSecret === 'string' && Buffer.byteLength(cursorSecret) >= 32
    ? createScopedCursor({ secret: cursorSecret, namespace: 'admin-operational-reports-v1', clock, maxTokenLength: 1024 })
    : null;
  return { async read({ actor, query } = {}) {
    authorize(actor, ['ADMIN']);
    const { from, to, start, end, tab, limit, cursor } = reportFilters(query, clock);
    // Incomplete runtime composition must not prevent unrelated readers from
    // mounting, nor expose unsigned cursors or fabricate report totals.
    if (!codec || !connection?.db || typeof connection.transaction !== 'function')
      return { pending: true, kind: 'operational-reports' };
    const context = { userId: actor.userId, from, to, tab, limit };
    const position = cursor ? codec.decode(cursor, context) : null;
    if (position && (!Number.isFinite(Date.parse(position.at)) || typeof position.id !== 'string' || position.id.length > 200))
      fail(422, 'VALIDATION_FAILED');
    const existing = await connection.db.listCollections({ name: { $in: required } }, { nameOnly: true }).toArray();
    if (required.some(name => !existing.some(row => row.name === name))) fail(503, 'REPORT_SOURCE_UNAVAILABLE');

    return connection.transaction(async session => {
      const options = { session, maxTimeMS: 5000, allowDiskUse: false };
      const counts = Object.fromEntries(REPORT_TABS.map(key => [key, 0]));
      const totals = {
        newBookings: 0, visits: { total: 0, done: 0, cancelled: 0, notStarted: 0, inProgress: 0, other: 0 },
        appointments: { total: 0, done: 0, cancelled: 0, noShow: 0, other: 0 },
        receivedVnd: 0, tipVnd: 0, refundsVnd: 0, reconciliationCount: 0, failedCount: 0
      };
      const candidates = [];
      for (const source of reportSources({ $gte: start, $lt: end })) {
        const { tab: kind, collection, pipeline } = source;
        const financial = needsMoney(kind);
        const sumMoney = kind === 'payments' ? { $eq: ['$state', 'PAID'] } : { $literal: true };
        const page = [
          ...(position ? [{ $match: { $or: [{ at: { $lt: new Date(position.at) } },
            { at: new Date(position.at), id: { $lt: position.id } }] } }] : []),
          { $sort: { at: -1, id: -1 } }, { $limit: limit + 1 }
        ];
        const [result] = await connection.db.collection(collection).aggregate([...pipeline, { $facet: {
          summary: [{ $group: { _id: { state: '$state', category: '$category' }, count: { $sum: 1 },
            ...(financial ? {
              amount: { $sum: { $cond: [sumMoney, '$amountVnd', 0] } },
              tip: { $sum: { $cond: [sumMoney, '$tipVnd', 0] } },
              invalid: { $sum: { $cond: [{ $and: [sumMoney, { $or: [
                { $eq: ['$amountVnd', null] }, ...(kind === 'payments' ? [{ $eq: ['$tipVnd', null] }] : [])
              ] }] }, 1, 0] } },
              reconcile: { $sum: { $cond: [{ $eq: ['$reconciliation', true] }, 1, 0] } }
            } : {})
          } }],
          ...(kind === tab ? { page } : {})
        } }], options).toArray();
        for (const group of result.summary) {
          const n = integer(group.count);
          if (kind !== 'appointments') counts[kind] = add(counts[kind], n);
          if (kind === 'bookings') totals.newBookings = add(totals.newBookings, n);
          if (kind === 'visits' || kind === 'appointments') {
            const bucket = totals[kind], category = group._id.category;
            if (!Object.hasOwn(bucket, category) || category === 'total') fail(503, 'INVALID_PROJECTION');
            bucket.total = add(bucket.total, n);
            bucket[category] = add(bucket[category], n);
          }
          if (financial && group.invalid) fail(503, 'INVALID_REPORT_MONEY');
          if (kind === 'payments') {
            totals.receivedVnd = add(totals.receivedVnd, group.amount);
            totals.tipVnd = add(totals.tipVnd, group.tip);
            totals.reconciliationCount = add(totals.reconciliationCount, group.reconcile);
            if (group._id.state === 'FAILED') totals.failedCount = add(totals.failedCount, n);
          }
          if (kind === 'refunds') totals.refundsVnd = add(totals.refundsVnd, group.amount);
        }
        if (result.page) candidates.push(...result.page);
      }
      candidates.sort(compare);
      const rows = candidates.slice(0, limit);
      if (rows.some(row => !validDate(row.at) || typeof row.id !== 'string' || row.id.length > 200
        || typeof row.state !== 'string') || new Set(rows.map(row => row.id)).size !== rows.length)
        fail(503, 'INVALID_PROJECTION');
      const userIds = [...new Set(rows.flatMap(row => [row.customerId, row.sitterId]).filter(value => /^[a-f0-9]{24}$/i.test(value ?? '')))];
      const userRows = await connection.db.collection('users').find({
        _id: { $in: userIds.map(value => new Types.ObjectId(value)) }
      }, { ...options, projection: { displayName: 1, fixtureKey: 1, synthetic: 1 } }).toArray();
      const names = new Map(userRows.map(row => [String(row._id), clean(row.displayName, 160)]));
      const fixtureUserIds = new Set(userRows.filter(isFixtureUserDoc).map(row => String(row._id)));
      const simulatedPaymentInPeriod = tab === 'payments' && Boolean(await connection.db.collection('payments').findOne({
        $and: [
          { $or: [{ verifiedAt: { $gte: start, $lt: end } }, { receivedAt: { $gte: start, $lt: end } }] },
          { $or: [{ providerTransactionReference: /^COURSEWORK_SIMULATION_ONLY:/u }, { providerEventId: /^COURSEWORK_SIMULATION_ONLY:/u }] }
        ]
      }, { ...options, projection: { _id: 1 } }));
      const items = rows.map(row => {
        const simulatedDemo = fixtureUserIds.has(row.customerId) || fixtureUserIds.has(row.sitterId) || isSimulatedReference(row.reference);
        return {
          id: row.id, at: row.at.toISOString(), state: row.state, reference: clean(row.reference),
          customerName: names.get(row.customerId) ?? null, sitterName: names.get(row.sitterId) ?? null,
          serviceName: clean(row.serviceName, 250), amountVnd: Number.isSafeInteger(row.amountVnd) && row.amountVnd >= 0 ? row.amountVnd : null,
          tipVnd: Number.isSafeInteger(row.tipVnd) && row.tipVnd >= 0 ? row.tipVnd : null,
          method: clean(row.method, 40), counter: row.counter === true,
          reconciliation: row.reconciliation === true, reason: clean(row.reason, 1000), sourceType: clean(row.sourceType, 80),
          closureOutcome: clean(row.closureOutcome, 40), endAt: validDate(row.endAt) ? row.endAt.toISOString() : null,
          ...(simulatedDemo ? { simulatedDemo: true } : {})
        };
      });
      const hasSimulatedDemo = (tab === 'payments' && simulatedPaymentInPeriod) || items.some(item => item.simulatedDemo === true);
      const last = rows.at(-1);
      const asOf = new Date(clock()).toISOString();
      return { data: { from, to, tab, asOf, sourceVersion: 'operational-reports/v1', counts, totals,
        ...(hasSimulatedDemo ? { hasSimulatedDemo: true } : {}),
        items,
        nextCursor: candidates.length > limit ? codec.encode({ at: last.at.toISOString(), id: last.id }, context) : null
      } };
    }, { readConcern: { level: 'snapshot' }, readPreference: 'primary' });
  } };
}
