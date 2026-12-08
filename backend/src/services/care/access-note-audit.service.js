import { Types } from 'mongoose';
import { ACCESS_NOTE_VIEWED, VISIT_CHANGE_AUDIT_TYPES } from '../../constants/access-note-audit.js';
import { AppError } from '../../utils/app-error.js';
import { displayBookingCode, mongoDisplayBookingCodeExpr, stripBookingCodePrefix } from '../../utils/booking-code.js';
import { accessNoteAuditQuery } from '../../validators/access-note-audit.validator.js';

const OBJECT_ID_PATTERN = /^[a-f0-9]{24}$/i;

function readById(col, name, values, projection) {
  const ids = [...new Set(values.filter(Boolean).map(String))]
    .filter(value => OBJECT_ID_PATTERN.test(value))
    .map(value => new Types.ObjectId(value));
  return ids.length
    ? col(name).find({ _id: { $in: ids } }, { projection, maxTimeMS: 2000 }).limit(ids.length).toArray()
    : Promise.resolve([]);
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toObjectIdExpr(input) {
  return { $convert: { input, to: 'objectId', onError: null, onNull: null } };
}

function formatAuditRow({ row, visit, booking, actorName, customerName, kind }) {
  const customerId = booking?.customerId ? String(booking.customerId) : null;
  const pets = Array.isArray(visit?.snapshots?.pets) ? visit.snapshots.pets : [];
  return {
    id: String(row._id),
    visitId: row.visitId,
    actorId: row.actorId,
    actorName: actorName ?? null,
    openedAt: row.at,
    ...(kind === 'visitChanges'
      ? { type: row.type }
      : { actorRole: row.actorRole ?? 'PET_SITTER' }),
    visit: visit ? {
      serviceName: visit.snapshots?.serviceName ?? null,
      petNames: pets.map(pet => pet?.name).filter(name => typeof name === 'string' && name),
      startAt: visit.startAt ?? null,
      endAt: visit.endAt ?? null
    } : null,
    booking: booking ? { id: String(booking._id), code: displayBookingCode(booking) } : null,
    customer: customerId ? { id: customerId, displayName: customerName ?? null } : null
  };
}

export function createAccessNoteAuditService({ repository }) {
  const { col, models: { EmployeeScheduleEvent } } = repository;

  return {
    async list(actor, query) {
      if (actor?.state !== 'ACTIVE' || actor.synthetic || !actor.roles?.includes('ADMIN')) {
        throw new AppError(403, 'FORBIDDEN', 'Admin role required');
      }
      const { visitId, cursor, limit, kind, search, fromAt, toAt, role } = accessNoteAuditQuery(query);

      const conditions = [
        { type: kind === 'visitChanges' ? { $in: VISIT_CHANGE_AUDIT_TYPES } : ACCESS_NOTE_VIEWED }
      ];
      if (visitId) conditions.push({ visitId });
      if (fromAt || toAt) {
        conditions.push({
          at: {
            ...(fromAt && { $gte: fromAt }),
            ...(toAt && { $lte: toAt })
          }
        });
      }
      if (role === 'PET_SITTER') {
        conditions.push({
          $or: [
            { actorRole: 'PET_SITTER' },
            { actorRole: { $exists: false } },
            { actorRole: null }
          ]
        });
      } else if (role === 'STAFF') {
        conditions.push({ actorRole: 'STAFF' });
      }
      if (cursor) {
        const cursorOid = new Types.ObjectId(cursor);
        const cursorDoc = await EmployeeScheduleEvent.findById(cursorOid)
          .select('_id at')
          .maxTimeMS(2000)
          .lean();
        if (cursorDoc?.at) {
          conditions.push({
            $or: [
              { at: { $lt: cursorDoc.at } },
              { at: cursorDoc.at, _id: { $lt: cursorDoc._id } }
            ]
          });
        } else {
          conditions.push({ _id: { $lt: cursorOid } });
        }
      }

      const filter = conditions.length === 1 ? conditions[0] : { $and: conditions };

      if (search) {
        const escaped = escapeRegex(search);
        const stripped = stripBookingCodePrefix(search);
        const escapedStripped = stripped ? escapeRegex(stripped) : '';
        const searchOr = [
          { displayBookingCode: { $regex: escaped, $options: 'i' } },
          { 'joinedBooking.bookingCode': { $regex: escaped, $options: 'i' } },
          { 'joinedBooking.code': { $regex: escaped, $options: 'i' } },
          { 'joinedCustomer.displayName': { $regex: escaped, $options: 'i' } },
          { 'joinedActor.displayName': { $regex: escaped, $options: 'i' } }
        ];
        if (escapedStripped && escapedStripped !== escaped) {
          searchOr.push({ displayBookingCode: { $regex: escapedStripped, $options: 'i' } });
        }
        if (OBJECT_ID_PATTERN.test(stripped)) {
          searchOr.push({ 'joinedBooking._id': new Types.ObjectId(stripped) });
        }

        const rows = await EmployeeScheduleEvent.aggregate([
          { $match: filter },
          { $sort: { at: -1, _id: -1 } },
          {
            $lookup: {
              from: 'visits',
              let: { visitOid: toObjectIdExpr('$visitId') },
              pipeline: [
                { $match: { $expr: { $and: [{ $ne: ['$$visitOid', null] }, { $eq: ['$_id', '$$visitOid'] }] } } },
                { $limit: 1 },
                { $project: { bookingId: 1, startAt: 1, endAt: 1, 'snapshots.serviceName': 1, 'snapshots.pets.name': 1 } }
              ],
              as: 'visitRows'
            }
          },
          { $set: { joinedVisit: { $first: '$visitRows' } } },
          {
            $lookup: {
              from: 'bookings',
              let: { bookingOid: toObjectIdExpr('$joinedVisit.bookingId') },
              pipeline: [
                { $match: { $expr: { $and: [{ $ne: ['$$bookingOid', null] }, { $eq: ['$_id', '$$bookingOid'] }] } } },
                { $limit: 1 },
                { $project: { bookingCode: 1, code: 1, customerId: 1 } }
              ],
              as: 'bookingRows'
            }
          },
          { $set: { joinedBooking: { $first: '$bookingRows' } } },
          {
            $lookup: {
              from: 'users',
              let: { actorOid: toObjectIdExpr('$actorId') },
              pipeline: [
                { $match: { $expr: { $and: [{ $ne: ['$$actorOid', null] }, { $eq: ['$_id', '$$actorOid'] }] } } },
                { $limit: 1 },
                { $project: { displayName: 1 } }
              ],
              as: 'actorRows'
            }
          },
          {
            $lookup: {
              from: 'users',
              let: { customerOid: toObjectIdExpr('$joinedBooking.customerId') },
              pipeline: [
                { $match: { $expr: { $and: [{ $ne: ['$$customerOid', null] }, { $eq: ['$_id', '$$customerOid'] }] } } },
                { $limit: 1 },
                { $project: { displayName: 1 } }
              ],
              as: 'customerRows'
            }
          },
          {
            $set: {
              joinedActor: { $first: '$actorRows' },
              joinedCustomer: { $first: '$customerRows' },
              displayBookingCode: mongoDisplayBookingCodeExpr('$joinedBooking')
            }
          },
          { $match: { $or: searchOr } },
          { $limit: limit + 1 },
          {
            $project: {
              _id: 1,
              type: 1,
              visitId: 1,
              actorId: 1,
              actorRole: 1,
              at: 1,
              joinedVisit: 1,
              joinedBooking: 1,
              joinedActor: 1,
              joinedCustomer: 1
            }
          }
        ]).option({ maxTimeMS: 5000, allowDiskUse: false });

        const page = rows.slice(0, limit);
        return {
          items: page.map(row => formatAuditRow({
            row,
            visit: row.joinedVisit ?? null,
            booking: row.joinedBooking ?? null,
            actorName: row.joinedActor?.displayName ?? null,
            customerName: row.joinedCustomer?.displayName ?? null,
            kind
          })),
          nextCursor: rows.length > limit ? String(page.at(-1)._id) : null
        };
      }

      const rows = await EmployeeScheduleEvent.find(filter)
        .select('_id type visitId actorId actorRole at')
        .sort({ at: -1, _id: -1 })
        .limit(limit + 1)
        .maxTimeMS(3000)
        .lean();

      const page = rows.slice(0, limit);
      const visits = await readById(col, 'visits', page.map(row => row.visitId), {
        bookingId: 1, startAt: 1, endAt: 1, 'snapshots.serviceName': 1, 'snapshots.pets.name': 1
      });
      const bookings = await readById(col, 'bookings', visits.map(row => row.bookingId), {
        bookingCode: 1, code: 1, customerId: 1
      });
      const users = await readById(
        col,
        'users',
        [...page.map(row => row.actorId), ...bookings.map(booking => booking.customerId)],
        { displayName: 1 }
      );
      const names = new Map(users.map(row => [String(row._id), row.displayName ?? null]));
      const visitsById = new Map(visits.map(row => [String(row._id), row]));
      const bookingsById = new Map(bookings.map(row => [String(row._id), row]));

      return {
        items: page.map(row => {
          const visit = visitsById.get(row.visitId) ?? null;
          const booking = visit ? (bookingsById.get(String(visit.bookingId)) ?? null) : null;
          const customerId = booking?.customerId ? String(booking.customerId) : null;
          return formatAuditRow({
            row,
            visit,
            booking,
            actorName: names.get(row.actorId) ?? null,
            customerName: customerId ? (names.get(customerId) ?? null) : null,
            kind
          });
        }),
        nextCursor: rows.length > limit ? String(page.at(-1)._id) : null
      };
    }
  };
}
