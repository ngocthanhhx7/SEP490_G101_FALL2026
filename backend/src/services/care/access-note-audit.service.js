import { Types } from 'mongoose';
import { ACCESS_NOTE_VIEWED } from '../../constants/access-note-audit.js';
import { AppError } from '../../utils/app-error.js';
import { accessNoteAuditQuery } from '../../validators/access-note-audit.validator.js';

export function createAccessNoteAuditService({ repository }) {
  const { col, models: { EmployeeScheduleEvent } } = repository;

  return {
    async list(actor, query) {
      if (actor?.state !== 'ACTIVE' || actor.synthetic || !actor.roles?.includes('ADMIN')) {
        throw new AppError(403, 'FORBIDDEN', 'Admin role required');
      }
      const { visitId, cursor, limit } = accessNoteAuditQuery(query);
      const rows = await EmployeeScheduleEvent.find({
        type: ACCESS_NOTE_VIEWED,
        ...(visitId && { visitId }),
        ...(cursor && { _id: { $lt: new Types.ObjectId(cursor) } })
      }).select('_id visitId actorId at').sort({ _id: -1 }).limit(limit + 1).maxTimeMS(3000).lean();

      const page = rows.slice(0, limit);
      const actorIds = [...new Set(page.map(row => row.actorId))].map(id => new Types.ObjectId(id));
      const users = actorIds.length
        ? await col('users').find({ _id: { $in: actorIds } },
          { projection: { displayName: 1 }, maxTimeMS: 2000 }).limit(actorIds.length).toArray()
        : [];
      const names = new Map(users.map(row => [String(row._id), row.displayName]));

      return {
        items: page.map(row => ({
          id: String(row._id), visitId: row.visitId, actorId: row.actorId,
          actorName: names.get(row.actorId) ?? null, openedAt: row.at
        })),
        nextCursor: rows.length > limit ? String(page.at(-1)._id) : null
      };
    }
  };
}
