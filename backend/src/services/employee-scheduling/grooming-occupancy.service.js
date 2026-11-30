import { Types } from 'mongoose';
import { fail } from '../../validators/pet-care.validator.js';

// Native reads do not register/provision optional Grooming models when disabled.
export async function groomingOccupancy({ connection, sitterIds, from, to, session }) {
  const selected = new Set(sitterIds.map(String));
  const sitterObjectIds = sitterIds.map(id => new Types.ObjectId(String(id)));
  // An already reassigned late check-in can start AFTER its original slot has
  // ended. Include these documents before resolving each pet's effective time.
  const originalWindow = { 'slot.endAt': { $gt: from }, ...(to ? { 'slot.startAt': { $lt: to } } : {}) };
  const reassignedWindow = { pets: { $elemMatch: {
    reservedSitterId: { $in: sitterObjectIds }, status: { $ne: 'CANCELLED_NO_CHARGE' },
    'assignmentWindow.endAt': { $gt: from },
    ...(to ? { 'assignmentWindow.startAt': { $lt: to } } : {})
  } } };
  const rows = await connection.db.collection('groomingappointments').find({
    status: { $in: ['BOOKED', 'CHECKED_IN'] }, $or: [originalWindow, reassignedWindow],
    pets: { $elemMatch: { reservedSitterId: { $in: sitterObjectIds }, status: { $ne: 'CANCELLED_NO_CHARGE' } } }
  }, { session, projection: { slot: 1, 'shop.address': 1, 'pets._id': 1, 'pets.reservedSitterId': 1, 'pets.status': 1,
    'pets.durationMinutes': 1, 'pets.petSnapshot': 1, 'pets.services.serviceId': 1,
    'pets.assignmentWindow': 1 }, maxTimeMS: 5000 }).limit(201).toArray();
  if (rows.length > 200) fail('SHIFT_REVIEW_REQUIRED', 'Shop occupancy exceeds schedule review budget', 409);
  return rows.flatMap(row => row.pets.filter(pet => pet.reservedSitterId && pet.status !== 'CANCELLED_NO_CHARGE'
    && selected.has(String(pet.reservedSitterId))).map(pet => {
    const startAt = pet.assignmentWindow?.startAt ?? row.slot.startAt;
    const endAt = pet.assignmentWindow?.endAt ?? new Date(+startAt + pet.durationMinutes * 60000);
    if (!(startAt instanceof Date) || !(endAt instanceof Date) || !Number.isFinite(+startAt)
      || !Number.isFinite(+endAt) || endAt <= startAt
      || (pet.assignmentWindow && (!pet.assignmentWindow.startAt || !pet.assignmentWindow.endAt)))
      fail('SHIFT_REVIEW_REQUIRED', 'Malformed grooming assignment interval requires staff review', 409);
    return { _id: pet._id, groomingAppointmentId: row._id,
      sitterId: pet.reservedSitterId, workLocation: 'SHOP', state: 'ASSIGNED', startAt, endAt,
      snapshots: { serviceAddress: row.shop?.address, pets: [pet.petSnapshot],
        serviceIds: pet.services?.map(row => String(row.serviceId)) ?? [] } };
  }))
    .filter(row => row.endAt > from && (!to || row.startAt < to));
}
