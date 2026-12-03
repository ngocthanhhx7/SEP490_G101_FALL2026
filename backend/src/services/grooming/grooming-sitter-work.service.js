import { Types } from 'mongoose';
import { AppError } from '../../utils/app-error.js';
import { GROOMING_FINISHED_PET_STATUSES } from '../../constants/grooming.js';
import { groomingLocalDate, groomingLocalTime, isGroomingDate } from '../../utils/grooming-slot-time.js';
import {
  groomingPetNoteInput, groomingSitterActionInput, groomingStopPetInput
} from '../../validators/grooming-staff.validator.js';
import { digest } from '../../validators/pet-care.validator.js';
import { createUnitOfWork } from '../unit-of-work.service.js';
import { employeeSchedulingModels } from '../../models/employee-scheduling.model.js';
import { recordCounterGroomingRefunds } from './grooming-refund.service.js';

const oid = value => new Types.ObjectId(String(value));
const validId = value => typeof value === 'string' && /^[0-9a-f]{24}$/i.test(value);
const fail = (code, message, status = 409) => { throw new AppError(status, code, message); };
const FINISHED_STATUSES = new Set(GROOMING_FINISHED_PET_STATUSES);
const VISIBLE_PET_STATUSES = new Set(['CHECKED_IN', 'IN_PROGRESS', 'READY', 'STOPPED']);

function weekdayOf(localDate) {
  return new Date(`${localDate}T12:00:00Z`).getUTCDay() || 7;
}

function hmToMinutes(hm) {
  if (typeof hm !== 'string' || !/^\d{2}:\d{2}$/.test(hm)) return NaN;
  return Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
}

// Pet Sitter Grooming Work service (UC-91, screen 22.3.1, GBR-43):
//  - lists the signed-in sitter's shop shifts and only pets currently assigned to that sitter;
//  - transitions: CHECKED_IN -> IN_PROGRESS (Start) -> READY (Done, Ready) or STOPPED (Stop for safety);
//  - notifies customer to pick up EXACTLY ONCE when every pet in the appointment has finished;
//  - saves safety stop reasons and free-text observations into Pet.groomingNotes (hidden from customers).
export function createGroomingSitterWork({ connection, clock = Date.now }) {
  const col = name => connection.db.collection(name);
  const unit = createUnitOfWork(connection);
  const { EmployeeAvailability, EmployeeAvailabilityRevision } = employeeSchedulingModels(connection);
  const now = () => new Date(clock());

  function requireSitterRole(actor) {
    if (!validId(actor?.userId) || actor.state !== 'ACTIVE' || actor.synthetic || !actor.roles?.includes('PET_SITTER')) {
      fail('FORBIDDEN', 'Active Pet Sitter required', 403);
    }
    return actor.userId;
  }

  async function authorizeSitter(actor, session) {
    const sitterId = requireSitterRole(actor);
    const user = await col('users').findOne(
      { _id: oid(sitterId), state: 'ACTIVE', roles: 'PET_SITTER', synthetic: { $ne: true } },
      { session, projection: { _id: 1, displayName: 1 }, maxTimeMS: 2000 }
    );
    if (!user) fail('FORBIDDEN', 'Active Pet Sitter required', 403);
    return { sitterId, sitterOid: user._id, displayName: user.displayName ?? 'Pet Sitter' };
  }

  async function loadAppointment(appointmentId, session) {
    if (!validId(appointmentId)) fail('VALIDATION_FAILED', 'Invalid grooming appointment ID', 422);
    const doc = await col('groomingappointments').findOne({ _id: oid(appointmentId) }, { session });
    if (!doc) fail('RESOURCE_NOT_FOUND', 'Grooming appointment not found', 404);
    return doc;
  }

  function findAssignedPet(doc, petId, sitterId) {
    if (!validId(petId)) fail('VALIDATION_FAILED', 'Invalid grooming pet ID', 422);
    const index = (doc.pets ?? []).findIndex(pet => String(pet._id) === petId);
    if (index < 0) fail('RESOURCE_NOT_FOUND', 'Pet not found in this appointment', 404);
    const pet = doc.pets[index];
    if (!pet.assignedSitterId || String(pet.assignedSitterId) !== sitterId) {
      fail('FORBIDDEN', 'Thú cưng này không được giao cho bạn.', 403);
    }
    return { index, pet };
  }

  async function maybeNotifyCustomerAllFinished(doc, finishedIndex, at, session) {
    const allFinished = (doc.pets ?? []).every((pet, idx) =>
      idx === finishedIndex ? true : FINISHED_STATUSES.has(pet.status)
    );
    if (!allFinished || !doc.customerId) return { allFinished, customerNotified: false };
    const appointmentId = String(doc._id);
    const recipientId = String(doc.customerId);
    const eventId = `grooming-ready-for-pickup:${appointmentId}`;
    const message = doc.pickup
      ? `Lịch spa ${doc.code} đã hoàn tất cho tất cả thú cưng. Cửa hàng sẽ liên hệ đưa bé về nhà.`
      : `Lịch spa ${doc.code} đã hoàn tất cho tất cả thú cưng. Vui lòng đến cửa hàng đón bé.`;
    const result = await col('notifications').updateOne(
      { _id: digest([eventId, recipientId, 'CUSTOMER']) },
      {
        $setOnInsert: {
          eventId,
          eventType: 'GroomingReadyForPickup',
          recipientId,
          role: 'CUSTOMER',
          title: 'Thú cưng đã sẵn sàng đón',
          message,
          channel: 'IN_APP',
          deepLink: '/account/bookings',
          metadata: { appointmentId, code: doc.code },
          createdAt: at,
          readAt: null
        }
      },
      { session, upsert: true }
    );
    return { allFinished: true, customerNotified: result.upsertedCount > 0 };
  }

  async function listWork(actor, query = {}) {
    const sitterId = requireSitterRole(actor);
    const allowed = ['date'];
    if (Object.keys(query).some(key => !allowed.includes(key))) {
      fail('VALIDATION_FAILED', 'Unknown grooming work filter', 422);
    }
    const currentNow = now();
    const todayDate = groomingLocalDate(currentNow);
    let selectedDate = todayDate;
    if (query.date !== undefined && query.date !== '') {
      if (!isGroomingDate(query.date)) fail('VALIDATION_FAILED', 'Invalid grooming work date', 422);
      selectedDate = query.date;
    }

    const sitterOid = oid(sitterId);
    const weekday = weekdayOf(selectedDate);
    const [availability, capability, revision, appointments] = await Promise.all([
      EmployeeAvailability.findById(sitterId).select('dayOffDates state').maxTimeMS(5000).lean(),
      col('aisitterprofiles').findOne({ userId: sitterOid }, { projection: { dayOffDates: 1 }, maxTimeMS: 5000 }),
      EmployeeAvailabilityRevision.findOne({ sitterId, effectiveFrom: { $lte: selectedDate } })
        .sort({ effectiveFrom: -1, version: -1 })
        .select('workingWindows')
        .maxTimeMS(5000)
        .lean(),
      col('groomingappointments').find({
        counterProfileHidden: { $ne: true },
        'slot.localDate': selectedDate,
        status: { $in: ['CHECKED_IN', 'HANDED_BACK_PAID', 'CLOSED_NO_CHARGE'] },
        pets: { $elemMatch: { assignedSitterId: sitterOid, status: { $in: [...VISIBLE_PET_STATUSES] } } }
      }, { maxTimeMS: 5000 }).sort({ 'slot.startAt': 1, _id: 1 }).limit(100).toArray()
    ]);

    const offDates = new Set([...(availability?.dayOffDates ?? []), ...(capability?.dayOffDates ?? [])]);
    const shopWindows = offDates.has(selectedDate)
      ? []
      : (revision?.workingWindows ?? [])
        .filter(win => win.weekday === weekday && win.workLocation === 'SHOP')
        .sort((a, b) => String(a.startLocalTime).localeCompare(String(b.startLocalTime)));

    const customerIds = [...new Set(appointments.map(doc => doc.customerId).filter(Boolean).map(String))].filter(validId);
    const assignedPairs = [];
    for (const doc of appointments) {
      for (const pet of doc.pets ?? []) {
        if (pet.assignedSitterId && String(pet.assignedSitterId) === sitterId && VISIBLE_PET_STATUSES.has(pet.status)) {
          assignedPairs.push({ doc, pet });
        }
      }
    }
    const breedCodes = [...new Set(assignedPairs.map(({ pet }) => pet.petSnapshot?.breedCode).filter(Boolean))];
    const petRecordIds = [...new Set(assignedPairs.map(({ pet }) => pet.petId).filter(Boolean).map(String))].filter(validId);

    const [customers, breeds, petRecords] = await Promise.all([
      customerIds.length
        ? col('users').find({ _id: { $in: customerIds.map(oid) } }, { projection: { displayName: 1 }, maxTimeMS: 2000 }).toArray()
        : [],
      breedCodes.length
        ? col('reference_catalog').find({ kind: 'BREED', code: { $in: breedCodes } }, { projection: { code: 1, name: 1 }, maxTimeMS: 2000 }).toArray()
        : [],
      petRecordIds.length
        ? col('pets').find({ _id: { $in: petRecordIds.map(oid) } }, { projection: { groomingNotes: 1 }, maxTimeMS: 2000 }).toArray()
        : []
    ]);

    const customerNames = new Map(customers.map(row => [String(row._id), row.displayName ?? 'Khách hàng']));
    const breedNames = new Map(breeds.map(row => [row.code, row.name]));
    const notesByPet = new Map(petRecords.map(row => [
      String(row._id),
      (Array.isArray(row.groomingNotes) ? row.groomingNotes : [])
        .map(note => ({
          text: note.text,
          kind: note.kind ?? 'NOTE',
          appointmentCode: note.appointmentCode ?? null,
          createdByName: note.createdByName ?? null,
          createdAt: note.createdAt instanceof Date ? note.createdAt.toISOString() : (note.createdAt ?? null)
        }))
        .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
    ]));

    const items = assignedPairs.map(({ doc, pet }) => {
      const effectiveStart = pet.assignmentWindow?.startAt ?? doc.slot.startAt;
      const effectiveStartHm = groomingLocalTime(effectiveStart);
      const breedCode = pet.petSnapshot?.breedCode ?? null;
      const petRecordId = pet.petId ? String(pet.petId) : null;
      return {
        appointmentId: String(doc._id),
        appointmentCode: doc.code,
        version: doc.version ?? 0,
        localDate: doc.slot.localDate,
        startAt: doc.slot.startAt,
        startLocalTime: doc.slot.startLocalTime,
        effectiveStartAt: effectiveStart,
        effectiveStartLocalTime: effectiveStartHm,
        checkInAt: doc.checkIn?.at ?? null,
        customerName: doc.customerId ? (customerNames.get(String(doc.customerId)) ?? 'Khách hàng') : 'Khách hàng',
        hasPickup: Boolean(doc.pickup),
        petId: String(pet._id),
        petRecordId,
        petName: pet.petSnapshot?.name ?? 'Thú cưng',
        species: pet.petSnapshot?.species ?? null,
        breedCode,
        breedName: breedCode ? (breedNames.get(breedCode) ?? null) : null,
        weightKg: Number.isFinite(pet.petSnapshot?.weightKg) ? pet.petSnapshot.weightKg : null,
        services: (pet.services ?? []).map(service => ({
          name: service.name,
          durationMinutes: service.durationMinutes
        })),
        status: pet.status,
        answers: pet.answers ? {
          biteOrScratch: pet.answers.biteOrScratch ?? null,
          skinCondition: pet.answers.skinCondition ?? null
        } : null,
        checkInCondition: pet.checkInCondition ?? null,
        startedAt: pet.startedAt ?? null,
        readyAt: pet.readyAt ?? null,
        stoppedAt: pet.stoppedAt ?? null,
        stopReason: pet.stopReason ?? null,
        groomingNotes: petRecordId ? (notesByPet.get(petRecordId) ?? []) : []
      };
    });

    const shifts = shopWindows.map(win => {
      const winStart = hmToMinutes(win.startLocalTime);
      const winEnd = hmToMinutes(win.endLocalTime);
      const assignedPetCount = items.filter(item => {
        const startMin = hmToMinutes(item.effectiveStartLocalTime);
        return Number.isFinite(startMin) && startMin >= winStart && startMin < winEnd;
      }).length;
      return {
        date: selectedDate,
        startLocalTime: win.startLocalTime,
        endLocalTime: win.endLocalTime,
        assignedPetCount
      };
    });

    return {
      date: selectedDate,
      today: todayDate,
      shifts,
      totalAssignedPets: items.length,
      items,
      serverNow: currentNow.toISOString()
    };
  }

  async function startPet(actor, appointmentId, petId, body) {
    const input = groomingSitterActionInput(body);
    return unit.run(async session => {
      const { sitterId, sitterOid } = await authorizeSitter(actor, session);
      const doc = await loadAppointment(appointmentId, session);
      const { index, pet } = findAssignedPet(doc, petId, sitterId);
      if (doc.status !== 'CHECKED_IN' || pet.status !== 'CHECKED_IN') {
        fail('GROOMING_INVALID_PET_STATE', 'Chỉ có thể bắt đầu khi bé đang ở trạng thái Chờ làm.', 409);
      }
      if (input.expectedVersion !== undefined && (doc.version ?? 0) !== input.expectedVersion) {
        fail('VERSION_CONFLICT', 'Grooming appointment changed', 409);
      }
      const at = now();
      const changed = await col('groomingappointments').updateOne({
        _id: doc._id,
        status: 'CHECKED_IN',
        version: doc.version ?? 0,
        [`pets.${index}.status`]: 'CHECKED_IN',
        [`pets.${index}.assignedSitterId`]: sitterOid
      }, {
        $set: { [`pets.${index}.status`]: 'IN_PROGRESS', [`pets.${index}.startedAt`]: at },
        $inc: { version: 1 }
      }, { session });
      if (!changed.matchedCount) fail('VERSION_CONFLICT', 'Grooming appointment changed', 409);
      return {
        appointmentId,
        petId,
        status: 'IN_PROGRESS',
        startedAt: at.toISOString(),
        version: (doc.version ?? 0) + 1
      };
    });
  }

  async function markReady(actor, appointmentId, petId, body) {
    const input = groomingSitterActionInput(body);
    return unit.run(async session => {
      const { sitterId, sitterOid } = await authorizeSitter(actor, session);
      const doc = await loadAppointment(appointmentId, session);
      const { index, pet } = findAssignedPet(doc, petId, sitterId);
      if (doc.status !== 'CHECKED_IN' || pet.status !== 'IN_PROGRESS') {
        fail('GROOMING_INVALID_PET_STATE', 'Chỉ có thể hoàn tất khi bé đang ở trạng thái Đang làm.', 409);
      }
      if (input.expectedVersion !== undefined && (doc.version ?? 0) !== input.expectedVersion) {
        fail('VERSION_CONFLICT', 'Grooming appointment changed', 409);
      }
      const at = now();
      const changed = await col('groomingappointments').updateOne({
        _id: doc._id,
        status: 'CHECKED_IN',
        version: doc.version ?? 0,
        [`pets.${index}.status`]: 'IN_PROGRESS',
        [`pets.${index}.assignedSitterId`]: sitterOid
      }, {
        $set: { [`pets.${index}.status`]: 'READY', [`pets.${index}.readyAt`]: at },
        $inc: { version: 1 }
      }, { session });
      if (!changed.matchedCount) fail('VERSION_CONFLICT', 'Grooming appointment changed', 409);
      const { allFinished, customerNotified } = await maybeNotifyCustomerAllFinished(doc, index, at, session);
      const petName = pet.petSnapshot?.name ?? 'Thú cưng';
      return {
        appointmentId,
        petId,
        petName,
        status: 'READY',
        readyAt: at.toISOString(),
        allPetsFinished: allFinished,
        customerNotified,
        version: (doc.version ?? 0) + 1,
        messageCode: 'MSG144',
        message: `${petName} đã sẵn sàng. Khách sẽ được báo khi mọi bé của lịch đã xong.`
      };
    });
  }

  async function stopPet(actor, appointmentId, petId, body) {
    const input = groomingStopPetInput(body);
    return unit.run(async session => {
      const { sitterId, sitterOid, displayName } = await authorizeSitter(actor, session);
      const doc = await loadAppointment(appointmentId, session);
      const { index, pet } = findAssignedPet(doc, petId, sitterId);
      if (doc.status !== 'CHECKED_IN' || !['CHECKED_IN', 'IN_PROGRESS'].includes(pet.status)) {
        fail('GROOMING_INVALID_PET_STATE', 'Không thể dừng dịch vụ cho thú cưng ở trạng thái hiện tại.', 409);
      }
      if (input.expectedVersion !== undefined && (doc.version ?? 0) !== input.expectedVersion) {
        fail('VERSION_CONFLICT', 'Grooming appointment changed', 409);
      }
      const at = now();
      const changed = await col('groomingappointments').updateOne({
        _id: doc._id,
        status: 'CHECKED_IN',
        version: doc.version ?? 0,
        [`pets.${index}.status`]: pet.status,
        [`pets.${index}.assignedSitterId`]: sitterOid
      }, {
        $set: {
          [`pets.${index}.status`]: 'STOPPED',
          [`pets.${index}.stoppedAt`]: at,
          [`pets.${index}.stopReason`]: input.reason
        },
        $inc: { version: 1 }
      }, { session });
      if (!changed.matchedCount) fail('VERSION_CONFLICT', 'Grooming appointment changed', 409);

      const noteDoc = {
        text: input.reason,
        kind: 'SAFETY_STOP',
        appointmentId: doc._id,
        appointmentCode: doc.code,
        createdBy: sitterOid,
        createdByName: displayName,
        createdAt: at
      };
      if (pet.petId) {
        await col('pets').updateOne(
          { _id: oid(pet.petId) },
          { $push: { groomingNotes: noteDoc } },
          { session }
        );
      }
      // UC-60 step 3.1 & GBR-53: if a prepaid counter pet is stopped for safety, immediately record an
      // outside-PWC accounting refund for this pet while retaining any pickup fee (already checked in).
      const refundResult = await recordCounterGroomingRefunds({
        db: connection.db,
        doc,
        petIndices: [index],
        refundPickupFee: false,
        sourceType: 'GROOMING_SAFETY_STOP',
        idPrefix: 'grooming-safety-stop',
        reason: input.reason,
        decidedBy: actor.userId,
        at,
        session
      });
      // Never send a separate stop notification; only notify customer to pick up if every pet has now finished.
      const { allFinished, customerNotified } = await maybeNotifyCustomerAllFinished(doc, index, at, session);
      const petName = pet.petSnapshot?.name ?? 'Thú cưng';
      return {
        appointmentId,
        petId,
        petName,
        status: 'STOPPED',
        stoppedAt: at.toISOString(),
        stopReason: input.reason,
        allPetsFinished: allFinished,
        customerNotified,
        refundRecordedVnd: refundResult.refundRecordedVnd,
        ...(refundResult.refundIds.length ? { refundIds: refundResult.refundIds, transferMethod: 'OUTSIDE_PWC' } : {}),
        version: (doc.version ?? 0) + 1,
        messageCode: 'MSG145',
        message: `${petName} đã được dừng. Lý do đã được ghi vào hồ sơ thú cưng.`
      };
    });
  }

  async function addPetNote(actor, appointmentId, petId, body) {
    const input = groomingPetNoteInput(body);
    return unit.run(async session => {
      const { sitterId, sitterOid, displayName } = await authorizeSitter(actor, session);
      const doc = await loadAppointment(appointmentId, session);
      const { pet } = findAssignedPet(doc, petId, sitterId);
      if (['CANCELLED', 'NO_SHOW'].includes(doc.status) || pet.status === 'CANCELLED_NO_CHARGE') {
        fail('GROOMING_INVALID_PET_STATE', 'Không thể thêm ghi chú cho lịch đã huỷ.', 409);
      }
      if (!pet.petId) fail('RESOURCE_NOT_FOUND', 'Pet profile not found', 404);
      const at = now();
      const noteDoc = {
        text: input.note,
        kind: 'NOTE',
        appointmentId: doc._id,
        appointmentCode: doc.code,
        createdBy: sitterOid,
        createdByName: displayName,
        createdAt: at
      };
      const updated = await col('pets').updateOne(
        { _id: oid(pet.petId) },
        { $push: { groomingNotes: noteDoc } },
        { session }
      );
      if (!updated.matchedCount) fail('RESOURCE_NOT_FOUND', 'Pet profile not found', 404);
      return {
        appointmentId,
        petId,
        petRecordId: String(pet.petId),
        note: {
          text: noteDoc.text,
          kind: noteDoc.kind,
          appointmentCode: noteDoc.appointmentCode,
          createdByName: noteDoc.createdByName,
          createdAt: at.toISOString()
        },
        messageCode: 'MSG51'
      };
    });
  }

  return Object.freeze({ listWork, startPet, markReady, stopPet, addPetNote });
}
