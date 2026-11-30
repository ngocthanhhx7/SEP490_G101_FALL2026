import { Types } from 'mongoose';
import { ACCESS_NOTE_VIEWED, VISIT_CHANGE_AUDIT_TYPES } from '../../constants/access-note-audit.js';
import { AppError } from '../../utils/app-error.js';
import { accessNoteAuditQuery } from '../../validators/access-note-audit.validator.js';

function readById(col, name, values, projection) {
  const ids = [...new Set(values.filter(Boolean).map(String))]
    .filter(value => /^[a-f0-9]{24}$/i.test(value)).map(value => new Types.ObjectId(value));
  return ids.length
    ? col(name).find({ _id: { $in: ids } }, { projection, maxTimeMS: 2000 }).limit(ids.length).toArray()
    : Promise.resolve([]);
}

export function createAccessNoteAuditService({ repository }) {
  const { col, models: { EmployeeScheduleEvent } } = repository;

  return {
    async list(actor, query) {
      if (actor?.state !== 'ACTIVE' || actor.synthetic || !actor.roles?.includes('ADMIN')) {
        throw new AppError(403, 'FORBIDDEN', 'Admin role required');
      }
      const { visitId, cursor, limit, kind } = accessNoteAuditQuery(query);
      const rows = await EmployeeScheduleEvent.find({
        type: kind === 'visitChanges' ? { $in: VISIT_CHANGE_AUDIT_TYPES } : ACCESS_NOTE_VIEWED,
        ...(visitId && { visitId }),
        ...(cursor && { _id: { $lt: new Types.ObjectId(cursor) } })
      }).select('_id type visitId actorId at').sort({ _id: -1 }).limit(limit + 1).maxTimeMS(3000).lean();

      const page = rows.slice(0, limit);
      const [users, visits] = await Promise.all([
        readById(col, 'users', page.map(row => row.actorId), { displayName: 1 }),
        readById(col, 'visits', page.map(row => row.visitId), {
          bookingId: 1, startAt: 1, endAt: 1, 'snapshots.serviceName': 1, 'snapshots.pets.name': 1
        })
      ]);
      const bookings = await readById(col, 'bookings', visits.map(row => row.bookingId), { bookingCode: 1, code: 1 });
      const names = new Map(users.map(row => [String(row._id), row.displayName]));
      const visitsById = new Map(visits.map(row => [String(row._id), row]));
      const bookingsById = new Map(bookings.map(row => [String(row._id), row]));

      return {
        items: page.map(row => {
          const visit = visitsById.get(row.visitId);
          const booking = visit && bookingsById.get(String(visit.bookingId));
          const pets = Array.isArray(visit?.snapshots?.pets) ? visit.snapshots.pets : [];
          return {
            id: String(row._id), visitId: row.visitId, actorId: row.actorId,
            actorName: names.get(row.actorId) ?? null, openedAt: row.at,
            ...(kind === 'visitChanges' && { type: row.type }),
            visit: visit ? {
              serviceName: visit.snapshots?.serviceName ?? null,
              petNames: pets.map(pet => pet?.name).filter(name => typeof name === 'string' && name),
              startAt: visit.startAt ?? null, endAt: visit.endAt ?? null
            } : null,
            booking: booking ? { id: String(booking._id), code: booking.bookingCode ?? booking.code ?? null } : null
          };
        }),
        nextCursor: rows.length > limit ? String(page.at(-1)._id) : null
      };
    }
  };
}
