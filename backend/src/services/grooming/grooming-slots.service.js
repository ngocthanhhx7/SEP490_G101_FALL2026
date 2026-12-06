import { Types } from 'mongoose';
import { groomingModels } from '../../models/grooming-appointment.model.js';
import { petCareModels } from '../../models/pet-care.model.js';
import {
  GROOMING_MIN_LEAD_MINUTES, GROOMING_RELEASED_PET_STATUS
} from '../../constants/grooming.js';
import {
  groomingCoveredSlots, groomingLocalTime, groomingSlotKey, groomingSlotStarts, groomingWindow
} from '../../utils/grooming-slot-time.js';
import { fail } from '../../validators/pet-care.validator.js';
import { reserveGroomingEmployees } from './grooming-reservation.service.js';
import { readBusyGroomingAppointments } from './grooming-pet-occupancy.service.js';

export function createGroomingSlots({ connection, clock = Date.now, shopServices, shiftSource }) {
  const { Pet } = petCareModels(connection);
  const { GroomingAppointment } = groomingModels(connection);
  return { async list(customerId, input, { counter = false } = {}) {
    const now = clock();
    const targetDay = new Date(input.date + 'T00:00:00+07:00').getTime();
    if (counter ? (!Number.isFinite(targetDay) || targetDay < new Date(groomingWindow(now).firstDate + 'T00:00:00+07:00').getTime()
      || targetDay > now + 30 * 86400000) : !groomingWindow(now).dates.includes(input.date))
      fail('VALIDATION_FAILED', 'Date is outside the booking window');
    const petObjectIds = input.pets.map(row => new Types.ObjectId(row.petId));
    const owned = await Pet.find({ _id: { $in: petObjectIds }, ownerId: customerId, state: 'ACTIVE' }).lean();
    if (owned.length !== input.pets.length) fail('RESOURCE_NOT_FOUND', 'Owned pet unavailable', 404);
    const serviceIds = [...new Set(input.pets.flatMap(row => row.serviceIds))], shop = await shopServices.resolve(serviceIds);
    const pets = input.pets.map(row => ({ petId: row.petId, petSnapshot: owned.find(pet => String(pet._id) === row.petId),
      services: row.serviceIds.map(serviceId => ({ serviceId })), durationMinutes: row.serviceIds.reduce((sum, id) => sum + shop.get(id).durationMinutes, 0) }));
    const starts = groomingSlotStarts(input.date), longest = Math.max(...pets.map(pet => pet.durationMinutes));
    const roster = await shiftSource.openRoster({ serviceIds: [], from: starts[0], to: new Date(+starts.at(-1) + longest * 60000) });
    const eligibleStarts = starts.filter(start => +start >= now + (counter ? 120 : GROOMING_MIN_LEAD_MINUTES) * 60000
      && (!counter || +start <= now + 30 * 86400000)
      && pets.every(pet => roster.sittersFor(start, new Date(+start + Math.min(60, pet.durationMinutes) * 60000), {
        serviceIds: pet.services.map(row => row.serviceId), pet: pet.petSnapshot, ignoreReservations: true
      }).length));
    const allSlotKeys = [...new Set(eligibleStarts.flatMap(start =>
      pets.flatMap(pet => groomingCoveredSlots(start, pet.durationMinutes).map(groomingSlotKey))
    ))];
    const busyAppointments = await readBusyGroomingAppointments(GroomingAppointment, petObjectIds, allSlotKeys);
    const bookedKeysByPet = new Map();
    for (const doc of busyAppointments) {
      for (const row of doc.pets ?? []) {
        if (row.status === GROOMING_RELEASED_PET_STATUS) continue;
        const id = String(row.petId);
        const set = bookedKeysByPet.get(id) ?? new Set();
        for (const key of row.slotKeys ?? []) set.add(key);
        bookedKeysByPet.set(id, set);
      }
    }
    const slots = eligibleStarts.map(start => {
      const conflictPet = pets.find(pet => {
        const booked = bookedKeysByPet.get(pet.petId);
        if (!booked?.size) return false;
        return groomingCoveredSlots(start, pet.durationMinutes).some(slot => booked.has(groomingSlotKey(slot)));
      });
      if (conflictPet) {
        return {
          startAt: start.toISOString(),
          time: groomingLocalTime(start),
          state: 'PET_ALREADY_BOOKED',
          conflictPetName: conflictPet.petSnapshot.name
        };
      }
      return {
        startAt: start.toISOString(),
        time: groomingLocalTime(start),
        state: reserveGroomingEmployees(roster, pets, start) ? 'AVAILABLE' : 'FULL'
      };
    });
    return { date: input.date, slots };
  } };
}
