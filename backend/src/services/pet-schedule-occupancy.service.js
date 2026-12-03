import { Types } from 'mongoose';
import {
  GROOMING_BLOCKING_APPOINTMENT_STATUSES, GROOMING_RELEASED_PET_STATUS
} from '../constants/grooming.js';

const MAX_TIME_MS = 2000;
const idForms = ids => [...new Set(ids.map(String))].flatMap(id =>
  Types.ObjectId.isValid(id) ? [new Types.ObjectId(id), id] : [id]);

export function findOverlappingPetVisit(col, { petIds, startAt, endAt, excludeVisitIds = [], session }) {
  if (!petIds.length) return null;
  return col('visits').findOne({
    ...(excludeVisitIds.length ? { _id: { $nin: idForms(excludeVisitIds) } } : {}),
    petIds: { $in: idForms(petIds) },
    state: { $nin: ['CANCELLED', 'SUPERSEDED'] },
    startAt: { $lt: endAt },
    endAt: { $gt: startAt }
  }, { session, projection: { petIds: 1 }, maxTimeMS: MAX_TIME_MS });
}

export async function findOverlappingGroomingPet(col, { petIds, startAt, endAt, excludeAppointmentId, session }) {
  if (!petIds.length) return null;
  const ids = idForms(petIds);
  // The indexed pet/start match narrows candidates before the exact per-pet
  // check. A short service does not occupy the parent appointment's full slot.
  const row = await col('groomingappointments').aggregate([
    { $match: {
      ...(excludeAppointmentId ? { _id: { $nin: idForms([excludeAppointmentId]) } } : {}),
      status: { $in: GROOMING_BLOCKING_APPOINTMENT_STATUSES },
      'slot.startAt': { $lt: endAt },
      $or: [{ 'slot.endAt': { $gt: startAt } }, { 'pets.assignmentWindow.endAt': { $gt: startAt } }],
      pets: { $elemMatch: { petId: { $in: ids }, status: { $ne: GROOMING_RELEASED_PET_STATUS } } }
    } },
    { $project: {
      _id: 0,
      conflicts: { $filter: { input: '$pets', as: 'pet', limit: 1, cond: { $and: [
        { $in: ['$$pet.petId', ids] },
        { $ne: ['$$pet.status', GROOMING_RELEASED_PET_STATUS] },
        { $lt: [{ $ifNull: ['$$pet.assignmentWindow.startAt', '$slot.startAt'] }, endAt] },
        { $gt: [{ $ifNull: ['$$pet.assignmentWindow.endAt', { $cond: {
          if: { $and: [{ $isNumber: '$$pet.durationMinutes' }, { $gt: ['$$pet.durationMinutes', 0] }] },
          then: { $add: ['$slot.startAt', { $multiply: ['$$pet.durationMinutes', 60000] }] },
          else: '$slot.endAt'
        } }] }, startAt] }
      ] } } }
    } },
    { $match: { 'conflicts.0': { $exists: true } } },
    { $limit: 1 },
    { $project: { 'conflicts.petId': 1 } }
  ], { session, maxTimeMS: MAX_TIME_MS }).next();
  return row ? String(row.conflicts[0].petId) : null;
}
