import { Types } from 'mongoose';
import { ACCESS_NOTE_VIEWED, VISIT_CHANGE_AUDIT_TYPES } from '../../constants/access-note-audit.js';
import { AppError } from '../../utils/app-error.js';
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

async function resolveSearchClauses(col, search) {
  const pattern = new RegExp(escapeRegex(search), 'i');
  const matchedUsers = await col('users')
    .find({ displayName: pattern }, { projection: { _id: 1 }, maxTimeMS: 2000 })
    .limit(500)
    .toArray();
  const matchedUserObjectIds = matchedUsers.map(user => user._id);
  const matchedUserIdStrings = matchedUsers.map(user => String(user._id));

  const bookingOr = [{ bookingCode: pattern }, { code: pattern }];
  if (matchedUsers.length) {
    bookingOr.push({ customerId: { $in: [...matchedUserObjectIds, ...matchedUserIdStrings] } });
  }
  const matchedBookings = await col('bookings')
    .find({ $or: bookingOr }, { projection: { _id: 1 }, maxTimeMS: 2000 })
    .limit(500)
    .toArray();

  let matchedVisitIds = [];
  if (matchedBookings.length) {
    const bookingIds = matchedBookings.map(booking => booking._id);
    const bookingIdStrings = matchedBookings.map(booking => String(booking._id));
    const matchedVisits = await col('visits')
      .find({ bookingId: { $in: [...bookingIds, ...bookingIdStrings] } }, { projection: { _id: 1 }, maxTimeMS: 2000 })
      .limit(1000)
      .toArray();
    matchedVisitIds = matchedVisits.map(visit => String(visit._id));
  }

  const clauses = [];
  if (matchedUserIdStrings.length) clauses.push({ actorId: { $in: matchedUserIdStrings } });
  if (matchedVisitIds.length) clauses.push({ visitId: { $in: matchedVisitIds } });
  return clauses;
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
      if (search) {
        const searchClauses = await resolveSearchClauses(col, search);
        if (!searchClauses.length) return { items: [], nextCursor: null };
        conditions.push({ $or: searchClauses });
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
          const visit = visitsById.get(row.visitId);
          const booking = visit && bookingsById.get(String(visit.bookingId));
          const customerId = booking?.customerId ? String(booking.customerId) : null;
          const pets = Array.isArray(visit?.snapshots?.pets) ? visit.snapshots.pets : [];
          return {
            id: String(row._id),
            visitId: row.visitId,
            actorId: row.actorId,
            actorName: names.get(row.actorId) ?? null,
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
            booking: booking ? { id: String(booking._id), code: booking.bookingCode ?? booking.code ?? null } : null,
            customer: customerId ? { id: customerId, displayName: names.get(customerId) ?? null } : null
          };
        }),
        nextCursor: rows.length > limit ? String(page.at(-1)._id) : null
      };
    }
  };
}
