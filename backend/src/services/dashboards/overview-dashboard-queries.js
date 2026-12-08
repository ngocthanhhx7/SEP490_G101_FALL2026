import { Types } from 'mongoose';
import { AppError } from '../../utils/app-error.js';
import { displayBookingCode, displayOrderCode } from '../../utils/booking-code.js';
import { complaintState } from '../complaints/complaint-lifecycle.js';
import { complaintCode, incidentCode } from '../complaints/complaint-projection.js';
import { bookingChangeNeedsCountStages, visitNeedsCountStages } from '../employee-scheduling/visit-board-query.service.js';
import { reportSources } from './operational-report-sources.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const LATE_VISIT_MS = 15 * 60 * 1000;
const OVER_THREE_DAYS_MS = 3 * DAY_MS;
const MAX_OVER_THREE_DAYS_ROWS = 50;
const QUERY_TIMEOUT_MS = 5000;
const LOOKUP_TIMEOUT_MS = 2000;
const OBJECT_ID_PATTERN = /^[a-f0-9]{24}$/i;

export const OPEN_INCIDENT_STATES = Object.freeze(['OPEN', 'UNDER_REVIEW']);
export const OPEN_COMPLAINT_STATES = Object.freeze(['OPEN', 'UNDER_REVIEW', 'ESCALATED']);

const failInvalid = () => {
  throw new AppError(503, 'INVALID_PROJECTION', 'Invalid operational source');
};

function safeInt(value) {
  if (!Number.isSafeInteger(value)) failInvalid();
  return value;
}

function safeNonNegativeInt(value) {
  if (!Number.isSafeInteger(value) || value < 0) failInvalid();
  return value;
}

function vietnamLocalDate(at) {
  return new Date(+at + 7 * HOUR_MS).toISOString().slice(0, 10);
}

export function vietnamDayBounds(asOf) {
  const localDay = vietnamLocalDate(asOf);
  const start = new Date(`${localDay}T00:00:00+07:00`);
  return { localDay, start, end: new Date(+start + DAY_MS) };
}

export function vietnamMonthBounds(asOf) {
  const localDay = vietnamLocalDate(asOf);
  const start = new Date(`${localDay.slice(0, 7)}-01T00:00:00+07:00`);
  return { start, end: new Date(+asOf + 1) };
}

function toObjectIds(values) {
  return [...new Set(values.filter(Boolean).map(String))]
    .filter(value => OBJECT_ID_PATTERN.test(value))
    .map(value => new Types.ObjectId(value));
}

async function readOpenCasesOverview({ connection, asOf, session, existing }) {
  if (!existing.has('cases')) {
    return {
      openIncidents: 0,
      openComplaints: 0,
      openIncidentsOver3Days: 0,
      openComplaintsOver3Days: 0,
      openOverThreeDays: []
    };
  }
  const cutoff = new Date(+asOf - OVER_THREE_DAYS_MS);
  const options = { session, maxTimeMS: QUERY_TIMEOUT_MS, allowDiskUse: false };
  const [result] = await connection.db.collection('cases').aggregate([
    {
      $match: {
        $or: [
          { kind: 'INCIDENT', state: { $in: OPEN_INCIDENT_STATES } },
          { kind: 'COMPLAINT', state: { $in: OPEN_COMPLAINT_STATES } }
        ]
      }
    },
    {
      $set: {
        effectiveOpenedAt: {
          $convert: {
            input: { $ifNull: ['$openedAt', '$createdAt'] },
            to: 'date',
            onError: null,
            onNull: null
          }
        }
      }
    },
    {
      $facet: {
        counts: [
          {
            $group: {
              _id: '$kind',
              total: { $sum: 1 },
              overThreeDays: {
                $sum: {
                  $cond: [
                    { $and: [{ $ne: ['$effectiveOpenedAt', null] }, { $lt: ['$effectiveOpenedAt', cutoff] }] },
                    1,
                    0
                  ]
                }
              }
            }
          }
        ],
        overThreeDays: [
          { $match: { effectiveOpenedAt: { $ne: null, $lt: cutoff } } },
          { $sort: { effectiveOpenedAt: 1, _id: 1 } },
          { $limit: MAX_OVER_THREE_DAYS_ROWS },
          {
            $project: {
              _id: 1,
              kind: 1,
              code: 1,
              state: 1,
              customerId: 1,
              bookingId: 1,
              orderId: 1,
              visitId: 1,
              effectiveOpenedAt: 1,
              'latestObjection.reason': 1
            }
          }
        ]
      }
    }
  ], options).toArray();

  const countsByKind = new Map((result?.counts ?? []).map(row => [row._id, row]));
  const rawRows = result?.overThreeDays ?? [];

  const lookupOptions = { session, maxTimeMS: LOOKUP_TIMEOUT_MS };
  const visitIds = toObjectIds(rawRows.filter(row => !row.bookingId || !row.customerId).map(row => row.visitId));
  const visits = visitIds.length && existing.has('visits')
    ? await connection.db.collection('visits')
      .find({ _id: { $in: visitIds } }, { ...lookupOptions, projection: { bookingId: 1, customerId: 1 } })
      .limit(visitIds.length)
      .toArray()
    : [];
  const visitsById = new Map(visits.map(row => [String(row._id), row]));

  const bookingIds = toObjectIds(rawRows.map(row => row.bookingId ?? visitsById.get(String(row.visitId))?.bookingId));
  const bookings = bookingIds.length && existing.has('bookings')
    ? await connection.db.collection('bookings')
      .find({ _id: { $in: bookingIds } }, { ...lookupOptions, projection: { bookingCode: 1, code: 1, customerId: 1 } })
      .limit(bookingIds.length)
      .toArray()
    : [];
  const bookingsById = new Map(bookings.map(row => [String(row._id), row]));

  const orderIds = toObjectIds(rawRows.map(row => row.orderId));
  const orders = orderIds.length && existing.has('productorders')
    ? await connection.db.collection('productorders')
      .find({ _id: { $in: orderIds } }, { ...lookupOptions, projection: { code: 1, orderCode: 1, customerId: 1 } })
      .limit(orderIds.length)
      .toArray()
    : [];
  const ordersById = new Map(orders.map(row => [String(row._id), row]));

  const customerIds = toObjectIds(rawRows.map(row => {
    const visit = visitsById.get(String(row.visitId));
    const resolvedBookingId = row.bookingId ?? visit?.bookingId;
    const booking = resolvedBookingId ? bookingsById.get(String(resolvedBookingId)) : null;
    const order = row.orderId ? ordersById.get(String(row.orderId)) : null;
    return row.customerId ?? booking?.customerId ?? order?.customerId ?? visit?.customerId;
  }));
  const users = customerIds.length && existing.has('users')
    ? await connection.db.collection('users')
      .find({ _id: { $in: customerIds } }, { ...lookupOptions, projection: { displayName: 1 } })
      .limit(customerIds.length)
      .toArray()
    : [];
  const namesById = new Map(users.map(row => [String(row._id), typeof row.displayName === 'string' ? row.displayName.slice(0, 160) : null]));

  const openOverThreeDays = rawRows.map(row => {
    const id = String(row._id);
    const kind = row.kind === 'INCIDENT' ? 'INCIDENT' : 'COMPLAINT';
    const visit = visitsById.get(String(row.visitId));
    const resolvedBookingId = row.bookingId ?? visit?.bookingId ?? null;
    const booking = resolvedBookingId ? bookingsById.get(String(resolvedBookingId)) : null;
    const order = row.orderId ? ordersById.get(String(row.orderId)) : null;
    const resolvedCustomerId = row.customerId ?? booking?.customerId ?? order?.customerId ?? visit?.customerId ?? null;
    const code = typeof row.code === 'string' && row.code.trim()
      ? row.code.trim().slice(0, 64)
      : (kind === 'INCIDENT' ? incidentCode(id) : complaintCode(id));
    const referenceCode = displayBookingCode(booking) ?? displayOrderCode(order) ?? null;
    const openedAt = row.effectiveOpenedAt;
    const openDays = Math.max(3, Math.floor((+asOf - +openedAt) / DAY_MS));
    return {
      id,
      kind,
      code,
      customerName: resolvedCustomerId ? (namesById.get(String(resolvedCustomerId)) ?? null) : null,
      bookingId: resolvedBookingId ? String(resolvedBookingId) : null,
      orderId: row.orderId ? String(row.orderId) : null,
      referenceCode: typeof referenceCode === 'string' && referenceCode.trim() ? referenceCode.trim().slice(0, 64) : null,
      openDays,
      openedAt: openedAt.toISOString(),
      state: kind === 'COMPLAINT' ? complaintState(row) : row.state
    };
  });

  return {
    openIncidents: safeNonNegativeInt(countsByKind.get('INCIDENT')?.total ?? 0),
    openComplaints: safeNonNegativeInt(countsByKind.get('COMPLAINT')?.total ?? 0),
    openIncidentsOver3Days: safeNonNegativeInt(countsByKind.get('INCIDENT')?.overThreeDays ?? 0),
    openComplaintsOver3Days: safeNonNegativeInt(countsByKind.get('COMPLAINT')?.overThreeDays ?? 0),
    openOverThreeDays
  };
}

async function readMonthlyServiceRevenue({ connection, asOf, session, existing }) {
  const { start, end } = vietnamMonthBounds(asOf);
  const options = { session, maxTimeMS: QUERY_TIMEOUT_MS, allowDiskUse: false };
  let receivedVnd = 0;
  let refundsVnd = 0;

  for (const source of reportSources({ $gte: start, $lt: end })) {
    if (!['payments', 'refunds'].includes(source.tab) || !existing.has(source.collection)) continue;
    const sumCondition = source.tab === 'payments' ? { $eq: ['$state', 'PAID'] } : { $literal: true };
    const [summary] = await connection.db.collection(source.collection).aggregate([
      ...source.pipeline,
      {
        $group: {
          _id: null,
          amount: { $sum: { $cond: [sumCondition, '$amountVnd', 0] } },
          invalid: { $sum: { $cond: [{ $and: [sumCondition, { $eq: ['$amountVnd', null] }] }, 1, 0] } }
        }
      }
    ], options).toArray();
    if (!summary) continue;
    if (summary.invalid) failInvalid();
    const total = safeNonNegativeInt(summary.amount);
    if (source.tab === 'payments') receivedVnd = safeNonNegativeInt(receivedVnd + total);
    else refundsVnd = safeNonNegativeInt(refundsVnd + total);
  }

  return safeInt(receivedVnd - refundsVnd);
}

async function readMonthlyProductSales({ connection, asOf, session, existing }) {
  if (!existing.has('productorders')) return { vnd: 0, units: 0 };
  const { start, end } = vietnamMonthBounds(asOf);
  const options = { session, maxTimeMS: QUERY_TIMEOUT_MS, allowDiskUse: false };
  const [summary] = await connection.db.collection('productorders').aggregate([
    {
      $match: {
        status: { $nin: ['CANCELLED', 'RETURNED'] },
        $or: [
          { channel: 'COUNTER', status: { $in: ['PAID', 'COMPLETED'] }, paid: true },
          { channel: { $ne: 'COUNTER' }, status: { $in: ['DELIVERED', 'PICKED_UP'] } },
          { channel: { $ne: 'COUNTER' }, paid: true }
        ]
      }
    },
    {
      $set: {
        saleAt: {
          $convert: {
            input: {
              $ifNull: [
                '$completedAt',
                {
                  $ifNull: [
                    '$deliveredAt',
                    {
                      $ifNull: [
                        '$cashPayment.receivedAt',
                        { $ifNull: ['$payment.paidAt', '$createdAt'] }
                      ]
                    }
                  ]
                }
              ]
            },
            to: 'date',
            onError: null,
            onNull: null
          }
        },
        orderRefundVnd: {
          $cond: [
            { $and: [{ $eq: ['$refundMarked', true] }, { $isNumber: '$refundAmountVnd' }] },
            '$refundAmountVnd',
            0
          ]
        },
        orderUnits: {
          $sum: {
            $map: {
              input: { $ifNull: ['$lines', []] },
              as: 'line',
              in: { $ifNull: ['$$line.quantity', 0] }
            }
          }
        }
      }
    },
    { $match: { saleAt: { $gte: start, $lt: end } } },
    {
      $group: {
        _id: null,
        vnd: { $sum: { $max: [0, { $subtract: [{ $ifNull: ['$total', 0] }, '$orderRefundVnd'] }] } },
        units: { $sum: '$orderUnits' }
      }
    }
  ], options).toArray();

  return {
    vnd: safeNonNegativeInt(summary?.vnd ?? 0),
    units: safeNonNegativeInt(summary?.units ?? 0)
  };
}

export async function readStaffOverview({ connection, asOf, session, existing }) {
  const { start: dayStart, end: dayEnd } = vietnamDayBounds(asOf);
  const options = { session, maxTimeMS: QUERY_TIMEOUT_MS, allowDiskUse: false };
  const countOptions = { session, maxTimeMS: QUERY_TIMEOUT_MS };

  const visitsToday = await connection.db.collection('visits').countDocuments(
    { state: { $ne: 'SUPERSEDED' }, startAt: { $gte: dayStart, $lt: dayEnd } },
    countOptions
  );
  const shopAppointmentsToday = existing.has('groomingappointments')
    ? await connection.db.collection('groomingappointments').countDocuments(
      { counterProfileHidden: { $ne: true }, 'slot.startAt': { $gte: dayStart, $lt: dayEnd } },
      countOptions
    )
    : 0;
  const lateVisits = await connection.db.collection('visits').countDocuments(
    {
      state: 'ASSIGNED',
      sitterId: { $ne: null },
      checkInAt: null,
      startAt: { $type: 'date', $lte: new Date(+asOf - LATE_VISIT_MS) }
    },
    countOptions
  );
  const visitNeedsRows = await connection.db.collection('visits').aggregate(visitNeedsCountStages(+asOf), options).toArray();
  const bookingChangeNeedsRows = existing.has('bookingchangerequests')
    ? await connection.db.collection('bookingchangerequests').aggregate(bookingChangeNeedsCountStages(+asOf), options).toArray()
    : [];
  const needsAction = safeNonNegativeInt((visitNeedsRows[0]?.total ?? 0) + (bookingChangeNeedsRows[0]?.total ?? 0));
  const cases = await readOpenCasesOverview({ connection, asOf, session, existing });

  return {
    overview: {
      visitsToday: safeNonNegativeInt(visitsToday),
      shopAppointmentsToday: safeNonNegativeInt(shopAppointmentsToday),
      needsAction,
      lateVisits: safeNonNegativeInt(lateVisits),
      openIncidents: cases.openIncidents,
      openComplaints: cases.openComplaints,
      openIncidentsOver3Days: cases.openIncidentsOver3Days,
      openComplaintsOver3Days: cases.openComplaintsOver3Days
    },
    openOverThreeDays: cases.openOverThreeDays
  };
}

export async function readAdminOverview({ connection, asOf, session, existing }) {
  const { start: dayStart, end: dayEnd } = vietnamDayBounds(asOf);
  const countOptions = { session, maxTimeMS: QUERY_TIMEOUT_MS };

  const visitsToday = await connection.db.collection('visits').countDocuments(
    { state: { $ne: 'SUPERSEDED' }, startAt: { $gte: dayStart, $lt: dayEnd } },
    countOptions
  );
  const shopAppointmentsToday = existing.has('groomingappointments')
    ? await connection.db.collection('groomingappointments').countDocuments(
      { counterProfileHidden: { $ne: true }, 'slot.startAt': { $gte: dayStart, $lt: dayEnd } },
      countOptions
    )
    : 0;
  const unassignedVisits = await connection.db.collection('visits').countDocuments(
    { state: 'SCHEDULED', sitterId: null },
    countOptions
  );
  const cases = await readOpenCasesOverview({ connection, asOf, session, existing });
  const serviceRevenueMonthVnd = await readMonthlyServiceRevenue({ connection, asOf, session, existing });
  const productSales = await readMonthlyProductSales({ connection, asOf, session, existing });

  return {
    overview: {
      visitsToday: safeNonNegativeInt(visitsToday),
      shopAppointmentsToday: safeNonNegativeInt(shopAppointmentsToday),
      unassignedVisits: safeNonNegativeInt(unassignedVisits),
      openIncidents: cases.openIncidents,
      openComplaints: cases.openComplaints,
      openIncidentsOver3Days: cases.openIncidentsOver3Days,
      openComplaintsOver3Days: cases.openComplaintsOver3Days,
      serviceRevenueMonthVnd,
      productSalesMonthVnd: productSales.vnd,
      productSalesMonthUnits: productSales.units
    },
    openOverThreeDays: cases.openOverThreeDays
  };
}
