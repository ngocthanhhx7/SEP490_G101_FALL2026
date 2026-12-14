import { Types } from 'mongoose';
import { createScopedCursor } from '../../utils/scoped-cursor.js';
import { AppError } from '../../utils/app-error.js';
import { isAssignedVisitLate } from '../care/visit-late-notice.service.js';
import { handoverPending } from '../care/visit-handover-policy.service.js';
import { bookingChangeActiveStages, visitReasonStages, VISIT_BOARD_FIELDS } from './visit-board-query.service.js';

const forbidden = () => { throw new AppError(403, 'FORBIDDEN', 'You do not have permission to open this page.'); };
const context = (actor, visitId) => ({ user: actor.userId, session: actor.sessionId, visitId: String(visitId) });
const eligible = (visit, now) => visit.__codes?.length > 0
  || isAssignedVisitLate(visit, now)
  || (visit.state === 'ASSIGNED' && !visit.checkInAt && handoverPending(visit))
  || (visit.state === 'SCHEDULED' && handoverPending(visit));

// Board and Assign responses carry a short-lived proof of the handling session, never the note.
// A copied URL or a proof from a different visit/session cannot authorize a read.
export function createVisitNoteAccess({ repository: { col }, secret, clock = Date.now }) {
  const proof = typeof secret === 'string' && Buffer.byteLength(secret) >= 32 && createScopedCursor({ secret, clock, namespace: 'visit-note-access' });
  async function pendingChanges(ids, now, session) {
    if (!ids.length) return new Set();
    const changes = await col('bookingchangerequests').aggregate([
      { $match: { pendingVisitIds: { $in: ids } } }, ...bookingChangeActiveStages(now),
      { $project: { visitIds: '$__liveItems.visitId' } }
    ], { session, maxTimeMS: 3000 }).toArray();
    return new Set(changes.flatMap(row => row.visitIds));
  }

  async function permissions(actor, visits, session) {
    const allowed = new Map();
    if (!proof || actor?.state !== 'ACTIVE' || actor.synthetic || !actor.roles?.some(role => ['STAFF', 'ADMIN'].includes(role))) return allowed;
    const now = clock();
    const otherIds = visits.filter(row => !eligible(row, now) && row.startAt > now).map(row => String(row._id));
    const changes = await pendingChanges(otherIds, now, session);
    for (const visit of visits) {
      const id = String(visit._id);
      if (eligible(visit, now) || changes.has(id)) {
        allowed.set(id, { accessNoteToken: proof.encode({ version: visit.version }, context(actor, id)) });
      }
    }
    return allowed;
  }

  async function lookup(visitId, session) {
    const rows = await col('visits').aggregate([
      { $match: { _id: new Types.ObjectId(visitId) } },
      { $project: VISIT_BOARD_FIELDS }, ...visitReasonStages(clock()),
      { $project: { version: 1, state: 1, sitterId: 1, startAt: 1, checkInAt: 1, handoverRequired: 1, handoverAccepted: 1, __codes: 1 } }
    ], { session, maxTimeMS: 3000 }).toArray();
    return rows[0];
  }

  return {
    permissions,
    async dispatch(actor, visitId) {
      const visit = await lookup(visitId);
      return visit && (await permissions(actor, [visit])).get(visitId);
    },
    async read(actor, visitId, token, session) {
      let position;
      try { position = proof.decode(token, context(actor, visitId)); }
      catch { forbidden(); }
      const visit = await lookup(visitId, session);
      if (!visit || visit.version !== position.version || !(await permissions(actor, [visit], session)).has(visitId)) forbidden();
      const row = await col('visits').findOne({ _id: visit._id, version: visit.version }, {
        session, projection: { 'careInstructions.homeAccessNote': 1, 'snapshots.care.privateAccessNotes': 1 }
      });
      if (!row) forbidden();
      return row;
    }
  };
}
