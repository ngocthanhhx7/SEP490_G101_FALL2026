import { Types } from 'mongoose';
import { visitServiceDisplayName } from '../employee-scheduling/dispatch-visit-presentation.js';
import { avatarModel } from '../../models/avatar.model.js';
import { financeSourceModels } from '../../models/finance-source.model.js';
import { AppError } from '../../utils/app-error.js';
import { vietnamDate } from '../../utils/vietnam-date.js';
import { createReferenceCatalogFacade } from '../reference-catalog.service.js';
import { resolveAreaLabels } from '../service-area-labels.service.js';
import { createUnitOfWork } from '../unit-of-work.service.js';
import { isVisitReportReady, visitReportCheckoutAt } from '../care/visit-care-report.service.js';
import { isAssignedVisitLate } from '../care/visit-late-notice.service.js';
import { workflowProjection } from '../care/workflow-snapshot.service.js';
import { isVisitTravelWindowOpen } from '../employee-scheduling/visit-travel.service.js';
import { isDogWalkWindowOpen, parseDogWalkCheckInAt, TRAVEL_BOOKING_STATES } from '../employee-scheduling/dog-walk-location.service.js';

const validId = value => typeof value === 'string' && /^[0-9a-f]{24}$/i.test(value);
const notFound = () => { throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Không tìm thấy buổi chăm sóc.'); };
const milestoneKeys = ['ASSIGNED', 'ARRIVED', 'IN_PROGRESS', 'FINISHED', 'REPORT_READY'];
const currentDate = (value, asOf) => value instanceof Date && Number.isFinite(+value) && value <= asOf ? value : null;
const currentCheckInDate = (value, asOf) => {
  const parsed = parseDogWalkCheckInAt(value);
  return parsed && parsed <= asOf ? parsed : null;
};
const timeLimit = { maxTimeMS: 2000 };
const INCIDENT_GRACE_MS = 2 * 3600000;

function isTrackerIncidentWindowOpen(visit, asOf) {
  const start = new Date(visit.startAt ?? NaN);
  if (!Number.isFinite(+start) || visit.state === 'CANCELLED') return false;
  const startOfDay = new Date(`${vietnamDate(start)}T00:00:00+07:00`);
  if (asOf < startOfDay) return false;
  const staffClosed = ['STAFF_CLOSED', 'CLOSED'].includes(visit.state);
  const endedAt = visitReportCheckoutAt(staffClosed
    ? (visit.closure?.at ?? visit.closedAt ?? visit.staffClosedAt)
    : visit.checkOutAt, asOf);
  return endedAt ? asOf - endedAt <= INCIDENT_GRACE_MS : !(staffClosed || visit.state === 'COMPLETED');
}

function trackerServiceLabel(visit) {
  const serviceDisplayName = visitServiceDisplayName({ ...visit.snapshots, location: visit.location });
  return { serviceName: visit.snapshots?.serviceName ?? null, ...(serviceDisplayName && { serviceDisplayName }) };
}

function projectProgress(booking, visit, checklistAt, asOf) {
  const assignedAt = visit.sitterId ? currentDate(visit.assignedAt, asOf) : null;
  const checkInAt = currentCheckInDate(visit.checkInAt, asOf);
  const checkOutAt = visitReportCheckoutAt(visit.checkOutAt, asOf);
  const checklistSaved = Boolean(checkInAt && (checklistAt || visit.checklist?.length));
  const finished = visit.state === 'COMPLETED' && (!visit.checkOutAt || Boolean(checkOutAt));
  const reportReady = isVisitReportReady(visit, checkOutAt);
  const assigned = Boolean(visit.sitterId) && ['ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'ARRIVED'].includes(visit.state);
  const cancelled = visit.state === 'CANCELLED' || booking.state === 'CANCELLED';
  const blocked = ['AWAITING_PAYMENT', 'PAYMENT_EXPIRED', 'CARE_PLAN_PENDING'].includes(booking.state);
  const closed = ['STAFF_CLOSED', 'CLOSED'].includes(visit.state);
  const reached = [assigned || Boolean(checkInAt) || finished, Boolean(checkInAt), checklistSaved, finished, reportReady];
  const times = [assignedAt, checkInAt, checklistAt, checkOutAt, reportReady ? checkOutAt : null];
  const milestoneIndex = reached.lastIndexOf(true);
  const legacyStatus = milestoneKeys[milestoneIndex];
  const currentStatus = legacyStatus === 'ARRIVED' ? 'IN_PROGRESS' : legacyStatus;
  const status = cancelled ? 'CANCELLED' : closed ? 'CLOSED' : blocked ? booking.state
    : currentStatus ?? (visit.sitterId ? 'PENDING' : 'FINDING_SITTER');
  const showProgress = !cancelled && !closed && !blocked && milestoneIndex >= 0;
  const milestones = milestoneKeys.map((key, index) => ({
    key, at: showProgress && reached[index] ? times[index] : null, reached: showProgress && reached[index]
  }));
  // The legacy checklist milestone stays in milestones but never sets the start time for progress.
  const [assignment, arrival, , completion, report] = milestones;
  const progress = [assignment, { ...arrival, key: 'IN_PROGRESS' }, completion, report];
  const updates = milestones.filter(row => row.at && !(reportReady && row.key === 'FINISHED'))
    .sort((a, b) => b.at - a.at || milestoneKeys.indexOf(b.key) - milestoneKeys.indexOf(a.key))
    .map(({ key, at }) => ({ key, at }));
  return { status, showProgress, milestones, progress, updates, reportReady: showProgress && reportReady,
    inCare: showProgress && visit.state === 'IN_PROGRESS' && Boolean(checkInAt) && !visit.checkOutAt };
}

function buildCareSummary(workflow, asOf) {
  if (!workflow) return null;
  const tasks = workflow.tasks.map(task => {
    const recordedAt = currentDate(task.updatedAt, asOf);
    const status = recordedAt ? task.status : 'PENDING';
    const fields = recordedAt
      ? Object.entries(task.values ?? {}).map(([fieldId, value]) => ({
        label: task.step.fields?.find(field => field.fieldId === fieldId)?.label ?? fieldId,
        value: String(value)
      }))
      : [];
    const photos = recordedAt
      ? (task.evidence ?? []).map(photo => ({
        mediaId: photo.mediaId,
        label: task.step.photoSlots?.find(slot => slot.photoSlotId === photo.photoSlotId)?.title ?? 'Ảnh nhiệm vụ'
      }))
      : [];
    return {
      taskKey: task.taskKey,
      phase: task.step.phase,
      title: task.step.title,
      petName: task.petName,
      status,
      at: recordedAt,
      note: recordedAt && typeof task.note === 'string' && task.note.trim() ? task.note : null,
      skipReason: recordedAt && status === 'SKIPPED' && typeof task.skipReason === 'string' && task.skipReason.trim() ? task.skipReason : null,
      fields,
      photos
    };
  });
  const completedCount = tasks.filter(task => task.status === 'COMPLETED').length;
  const skippedCount = tasks.filter(task => task.status === 'SKIPPED').length;
  const inProgressCount = tasks.filter(task => task.status === 'IN_PROGRESS').length;
  const latestActivityAt = tasks.reduce((latest, task) => !latest || (task.at && task.at > latest) ? task.at : latest, null);
  return {
    title: workflow.title ?? null,
    revision: workflow.revision ?? null,
    totalVisibleTasks: tasks.length,
    completedCount,
    skippedCount,
    inProgressCount,
    handledCount: completedCount + skippedCount,
    latestActivityAt,
    tasks
  };
}

export function createVisitTrackerService({ connection, clock = Date.now, travelEnabled = false, incidentEnabled = false }) {
  const col = name => connection.db.collection(name);
  const avatarCollection = () => (typeof connection?.model === 'function' ? avatarModel(connection).collection : col('profileavatars'));
  const uow = createUnitOfWork(connection);

  async function firstChecklist(booking, visit, asOf, session) {
    const from = currentDate(visit.checkInAt, asOf);
    if (!from || !visit.sitterId || !Array.isArray(visit.checklist)) return null;
    const until = visitReportCheckoutAt(visit.checkOutAt, asOf) ?? asOf;
    const { FinanceSourceEvent } = financeSourceModels(connection);
    const event = await FinanceSourceEvent.collection.findOne({
      type: 'VisitCHECKLIST', bookingId: String(booking._id), actorId: String(visit.sitterId),
      resourceId: new RegExp('^' + visit._id + ':[0-9]+$'), at: { $type: 'date', $gte: from, $lte: until }
    }, { session, ...timeLimit, sort: { at: 1 }, projection: { at: 1, _id: 0 } });
    return event?.at ?? null;
  }

  async function visitPets(visit, customerId, session) {
    const saved = (visit.snapshots?.pets ?? []).filter(pet => typeof pet?.name === 'string' && pet.name);
    const ids = saved.map(pet => pet.id).filter(validId).map(id => new Types.ObjectId(id));
    if (!ids.length) return saved.map(({ name }) => ({ name, breed: null }));
    const rows = await col('pets').find({ _id: { $in: ids }, ownerId: customerId },
      { session, ...timeLimit, projection: { breedCode: 1, species: 1 } }).toArray();
    const codes = [...new Set(rows.map(pet => pet.breedCode).filter(Boolean))];
    const breeds = codes.length ? await createReferenceCatalogFacade({ connection }).models.PetBreed
      .find({ code: { $in: codes } }).select('code species name').session(session).maxTimeMS(timeLimit.maxTimeMS).lean() : [];
    return saved.map(({ id, name }) => {
      const pet = rows.find(row => String(row._id) === id);
      const breed = pet && breeds.find(row => row.code === pet.breedCode && row.species === pet.species);
      return { name, breed: breed?.name ?? null };
    });
  }

  async function visitSitter(sitterId, session, showProfile) {
    if (!validId(String(sitterId ?? ''))) return null;
    const id = new Types.ObjectId(String(sitterId));
    const sitter = await col('users').findOne({ _id: id },
      { session, ...timeLimit, projection: { displayName: 1, state: 1, roles: 1, synthetic: 1 } });
    if (!sitter?.displayName) return null;
    const [result] = await col('reviews').aggregate([
      { $match: { sitterId: { $in: [id, String(id)] }, state: 'PUBLISHED',
        direction: 'CUSTOMER_TO_SITTER', rating: { $in: [1, 2, 3, 4, 5] } } },
      { $group: { _id: null, rating: { $avg: '$rating' }, reviewCount: { $sum: 1 } } }
    ], { session, ...timeLimit }).toArray();
    const visitsCol = col('visits');
    const completedVisitsCount = typeof visitsCol?.countDocuments === 'function'
      ? await visitsCol.countDocuments(
        { sitterId: { $in: [id, String(id)] }, state: 'COMPLETED' },
        { session, ...timeLimit }
      )
      : 0;
    const avatarsCol = avatarCollection();
    const avatarRow = typeof avatarsCol?.findOne === 'function'
      ? await avatarsCol.findOne(
        { _id: `user:${id}`, present: true },
        { session, ...timeLimit, projection: { _id: 1, version: 1 } }
      )
      : null;
    const avatarPresent = Boolean(avatarRow);
    const avatarVersion = Number.isSafeInteger(avatarRow?.version) ? avatarRow.version : null;
    let profile;
    if (showProfile && sitter.state === 'ACTIVE' && sitter.roles?.includes('PET_SITTER') && sitter.synthetic !== true
      && await col('sitterstatuses').findOne({ userId: id, status: 'ACTIVE' }, { session, ...timeLimit, projection: { _id: 1 } })) {
      profile = await col('sitterpublicprofiles').findOne({ userId: id, state: 'APPROVED' },
        { session, ...timeLimit, projection: { _id: 0, bio: 1, areas: 1, experience: 1 } });
      if (profile?.bio) {
        if (Array.isArray(profile.areas)) {
          profile.areas = await resolveAreaLabels(connection, profile.areas, session);
        }
        const recent = await col('reviews').find({
          sitterId: { $in: [id, String(id)] }, state: 'PUBLISHED', direction: 'CUSTOMER_TO_SITTER',
          visibility: 'ROLE_SCOPED', rating: { $in: [1, 2, 3, 4, 5] }, createdAt: { $type: 'date', $lte: new Date(clock()) }
        }, { session, ...timeLimit, projection: { _id: 0, rating: 1, createdAt: 1, comment: 1 } })
          .sort({ createdAt: -1, _id: -1 }).limit(10).toArray();
        profile.recentRatings = recent.map(row => ({ rating: row.rating, createdAt: row.createdAt,
          comment: typeof row.comment === 'string' ? row.comment : '' }));
      }
    }
    return {
      name: sitter.displayName,
      rating: result?.rating ?? null,
      reviewCount: result?.reviewCount ?? 0,
      completedVisitsCount,
      hasAvatar: avatarPresent,
      avatarVersion,
      ...(profile?.bio && { profile })
    };
  }

  return {
    async readSitterAvatar(actor, { bookingId, visitId }) {
      if (!actor?.roles?.includes('CUSTOMER') || ![actor.userId, bookingId, visitId].every(validId)) notFound();
      const customerId = new Types.ObjectId(actor.userId);
      return uow.run(async session => {
        const booking = await col('bookings').findOne({ _id: new Types.ObjectId(bookingId), customerId, counterProfileHidden: { $ne: true } },
          { session, ...timeLimit, projection: { visitIds: 1 } });
        if (!booking) notFound();
        const visit = await col('visits').findOne({
          _id: new Types.ObjectId(visitId),
          bookingId: booking._id,
          state: { $in: ['ASSIGNED', 'ARRIVED', 'IN_PROGRESS', 'COMPLETED', 'STAFF_CLOSED'] }
        }, { session, ...timeLimit, projection: { _id: 1, sitterId: 1 } });
        const ids = booking.visitIds?.length ? booking.visitIds.map(String) : (await col('visits').find({
          bookingId: booking._id, state: { $ne: 'SUPERSEDED' }
        }, { session, ...timeLimit, projection: { _id: 1 } }).sort({ sequence: 1, _id: 1 }).limit(60).toArray()).map(row => String(row._id));
        if (!visit || !ids.includes(visitId.toLowerCase()) || !validId(String(visit.sitterId ?? ''))) notFound();
        const sitterOid = new Types.ObjectId(String(visit.sitterId));
        const avatar = await avatarCollection().findOne(
          { _id: `user:${sitterOid}`, present: true },
          { session, ...timeLimit, projection: { body: 1 } }
        );
        if (!avatar?.body?.length) notFound();
        return Buffer.isBuffer(avatar.body) ? avatar.body : Buffer.from(avatar.body.buffer);
      });
    },
    async read(actor, { bookingId, visitId }) {
      if (!actor?.roles?.includes('CUSTOMER') || ![actor.userId, bookingId, visitId].every(validId)) notFound();
      const customerId = new Types.ObjectId(actor.userId);
      return uow.run(async session => {
        const asOf = new Date(clock());
        const booking = await col('bookings').findOne({ _id: new Types.ObjectId(bookingId), customerId, counterProfileHidden: { $ne: true } },
          { session, ...timeLimit, projection: { state: 1, visitIds: 1, bookingCode: 1, code: 1 } });
        if (!booking) notFound();
        const visit = await col('visits').findOne({
          _id: new Types.ObjectId(visitId), bookingId: booking._id, state: { $ne: 'SUPERSEDED' }
        }, { session, ...timeLimit, projection: {
          state: 1, sequence: 1, serviceId: 1, sitterId: 1, startAt: 1, endAt: 1, assignedAt: 1, checkInAt: 1, checkOutAt: 1,
          location: 1, checklist: 1, evidenceRefs: 1, customerNote: 1, workflowResults: 1, 'snapshots.workflow': 1,
          closedAt: 1, staffClosedAt: 1, 'closure.at': 1,
          'snapshots.serviceName': 1, 'snapshots.serviceScope': 1, 'snapshots.serviceAddress': 1, 'snapshots.careMinutes': 1, 'snapshots.pets': 1
        } });
        const ids = booking.visitIds?.length ? booking.visitIds.map(String) : (await col('visits').find({
          bookingId: booking._id, state: { $ne: 'SUPERSEDED' }
        }, { session, ...timeLimit, projection: { _id: 1 } }).sort({ sequence: 1, _id: 1 }).limit(60).toArray()).map(row => String(row._id));
        const index = ids.indexOf(visitId.toLowerCase());
        if (!visit || index < 0) notFound();
        const workflow = visit.snapshots?.workflow && ['IN_PROGRESS', 'COMPLETED'].includes(visit.state)
          ? workflowProjection(visit, { customer: true }) : null;
        const recorded = workflow?.tasks.filter(task => currentDate(task.updatedAt, asOf)) ?? [];
        const workflowAt = recorded.filter(task => task.step.phase === 'EXECUTION')
          .reduce((first, task) => !first || task.updatedAt < first ? task.updatedAt : first, null);
        const checklistAt = workflow ? workflowAt : await firstChecklist(booking, visit, asOf, session);
        const { status, showProgress, milestones, progress, updates, reportReady, inCare } = projectProgress(booking, visit, checklistAt, asOf);
        const service = inCare && visit.serviceId ? await col('services').findOne({ _id: visit.serviceId },
          { session, ...timeLimit, projection: { code: 1 } }) : null;
        const walkEligible = inCare && service?.code === 'dog-walking';
        const activeBooking = TRAVEL_BOOKING_STATES.includes(booking.state);
        const walkAvailable = Boolean(travelEnabled && walkEligible && activeBooking && isDogWalkWindowOpen(visit, +asOf));
        const canReportIncident = incidentEnabled && !['CANCELLED', 'EXPIRED', 'PAYMENT_EXPIRED'].includes(booking.state)
          && isTrackerIncidentWindowOpen(visit, asOf)
          && Boolean(booking.visitIds?.some(id => id instanceof Types.ObjectId && id.equals(visit._id)));
        const pets = await visitPets(visit, customerId, session);
        const sitter = await visitSitter(visit.sitterId, session, ['ASSIGNED', 'ARRIVED', 'IN_PROGRESS', 'COMPLETED', 'STAFF_CLOSED'].includes(visit.state));
        const checkInVisible = Boolean(currentCheckInDate(visit.checkInAt, asOf));
        const checkOutVisible = visit.state === 'COMPLETED' && (!visit.checkOutAt || Boolean(visitReportCheckoutAt(visit.checkOutAt, asOf)));
        const allowedEvidenceKinds = ['IN_PROGRESS', 'COMPLETED'].includes(visit.state)
          ? [...(checkInVisible ? ['CHECK_IN'] : []), ...(checkOutVisible ? ['CHECK_OUT'] : [])]
          : [];
        const evidence = allowedEvidenceKinds.length
          ? (visit.evidenceRefs ?? [])
            .filter(item => allowedEvidenceKinds.includes(item?.kind) && /^[a-f0-9]{64}$/i.test(item?.mediaId ?? ''))
            .slice(0, 2)
            .map(({ kind, mediaId }) => ({ kind, mediaId }))
          : [];
        const customerNote = (visit.state === 'IN_PROGRESS' && checkInVisible || checkOutVisible)
          && typeof visit.customerNote === 'string' && visit.customerNote.trim()
          ? visit.customerNote
          : null;
        return {
          asOf,
          booking: { id: String(booking._id), code: booking.bookingCode ?? booking.code ?? null, visitNumber: index + 1, visitCount: ids.length },
          visit: { id: String(visit._id), status, showProgress,
            late: status === 'ASSIGNED' && isAssignedVisitLate(visit, asOf), startAt: visit.startAt ?? null, endAt: visit.endAt ?? null,
            ...trackerServiceLabel(visit), durationMinutes: visit.snapshots?.careMinutes ?? null,
            address: visit.snapshots?.serviceAddress ?? null, pets },
          milestones, progress, updates, sitter,
          evidence,
          customerNote,
          careSummary: buildCareSummary(workflow, asOf),
          careUpdates: inCare && workflow ? recorded.map(task => ({
            taskKey: task.taskKey, petName: task.petName, title: task.step.title, status: task.status, at: task.updatedAt,
            photos: task.evidence.map(photo => ({ mediaId: photo.mediaId,
              label: task.step.photoSlots.find(slot => slot.photoSlotId === photo.photoSlotId)?.title ?? 'Ảnh nhiệm vụ' }))
          })) : null,
          actions: { profile: Boolean(sitter?.profile), walkLocation: { eligible: walkEligible, available: walkAvailable },
            ...(travelEnabled && activeBooking && isVisitTravelWindowOpen(visit, +asOf) ? { travel: true } : {}),
            incident: canReportIncident, careReport: reportReady }
        };
      });
    }
  };
}
