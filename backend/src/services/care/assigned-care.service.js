import { handoverPending } from './visit-handover-policy.service.js';
import { extractVisitCareInstructions } from './visit-care-instructions.service.js';
import { ACCESS_NOTE_VIEWED } from '../../constants/access-note-audit.js';
import { Types } from 'mongoose';
import { petCareModels } from '../../models/pet-care.model.js';
import { id, fail, exact, digest } from '../../validators/pet-care.validator.js';
import { schedulingKey } from '../../validators/employee-scheduling.validator.js';
import { createReferenceCatalogFacade } from '../reference-catalog.service.js';

const oid = value => new Types.ObjectId(value);
const validObjectId = value => /^[a-f0-9]{24}$/i.test(String(value));
export function createAssignedCareService({ connection, repository, clock = Date.now }) {
  const { col, uow, models } = repository;
  const reference = createReferenceCatalogFacade({ connection });
  const { Pet } = petCareModels(connection, { referenceCatalog: reference.source });
  const { PetBreed } = reference.models;
  async function load(actor, visitId, session) {
    id(visitId); id(actor?.userId);
    if (actor.state !== 'ACTIVE' || actor.synthetic || !actor.roles?.includes('PET_SITTER')) fail('FORBIDDEN', 'Assigned employee required', 403);
    const visit = await col('visits').findOne({ _id: oid(visitId), sitterId: oid(actor.userId), state: { $in: ['ASSIGNED', 'IN_PROGRESS'] } }, { session });
    const booking = visit && await col('bookings').findOne({ _id: visit.bookingId, state: { $in: ['DISPATCH_PENDING', 'ASSIGNED', 'IN_PROGRESS'] } }, { session });
    if (!visit || !booking) fail('RESOURCE_NOT_FOUND', 'Assigned care unavailable', 404);
    if (handoverPending(visit)) fail('HANDOVER_REQUIRED', 'Confirmed handover required', 403);
    if (visit.snapshots?.care?.schemaVersion !== 1) fail('CARE_SNAPSHOT_UNAVAILABLE', 'Legacy visit requires an authorized care snapshot', 503);
    return { visit, booking };
  }
  const fingerprint = visit => digest(visit.snapshots.care);
  const instructionPendingAck = visit =>
    Number.isInteger(visit.currentInstructionVersion)
    && (visit.acknowledgedInstructionVersion ?? 0) < visit.currentInstructionVersion;
  return {
    async get(actor, visitId) {
      return uow.run(async session => {
        const { visit, booking } = await load(actor, visitId, session), care = visit.snapshots.care;
        const rawPets = Array.isArray(care.pets) ? care.pets : [];
        const traitCodes = [...new Set(rawPets.flatMap(pet => pet.traits ?? []))];
        const traitCatalog = await reference.findTraitLabels({ codes: traitCodes, session });
        const petIds = rawPets.map(pet => pet?.id).filter(validObjectId).map(oid);
        const ownerFilter = booking.customerId ? { ownerId: booking.customerId } : {};
        const petRows = petIds.length
          ? await Pet.find({ _id: { $in: petIds }, ...ownerFilter }).select('breedCode').session(session).maxTimeMS(2000).lean()
          : [];
        const breedCodes = [...new Set(petRows.map(pet => pet.breedCode).filter(Boolean))];
        const breedRows = breedCodes.length
          ? await PetBreed.find({ code: { $in: breedCodes } }).select('code name -_id').session(session).maxTimeMS(2000).lean()
          : [];
        const breedNames = new Map(breedRows.map(breed => [breed.code, breed.name]));
        const breedByPet = new Map(petRows.map(pet => [String(pet._id), breedNames.get(pet.breedCode) ?? null]));
        const pets = rawPets.map(pet => ({ ...pet, breedName: breedByPet.get(String(pet?.id)) ?? null }));
        const instructions = extractVisitCareInstructions(visit, booking.checkoutSnapshot?.consentAt ?? null);
        const version = fingerprint(visit);
        const digestAcked = visit.careAcknowledgement?.sitterId === actor.userId && visit.careAcknowledgement.version === version;
        const pendingAck = instructionPendingAck(visit);
        return { visitId, version, source: visit.careInstructions ? 'CUSTOMER_CONFIRMED_VERSION' : 'OWNER_DECLARED_AT_CHECKOUT',
          capturedAt: care.capturedAt,
          pets,
          traitCatalog,
          acknowledged: digestAcked && !pendingAck,
          careInstructions: {
            version: instructions.version,
            confirmedAt: instructions.confirmedAt,
            acknowledgedAt: pendingAck ? null : (instructions.acknowledgedAt ?? (digestAcked ? visit.careAcknowledgement?.acknowledgedAt : null) ?? null),
            updatedAfterAssigned: instructions.updatedAfterAssigned,
            requiresAcknowledgement: pendingAck,
            pets: instructions.pets,
            tasks: instructions.tasks,
            customerInstructions: care.customerInstructions ?? ''
          },
          accessOpensAt: new Date(visit.startAt.getTime() - 3600000), accessExpiresAt: null };
      });
    },
    async acknowledge(actor, visitId, body, key) {
      exact(body, ['version'], ['version']); schedulingKey(key);
      if (typeof body.version !== 'string' || !/^[a-f0-9]{64}$/.test(body.version)) fail('VALIDATION_FAILED', 'Snapshot version required');
      return uow.run(async session => {
        const { visit } = await load(actor, visitId, session);
        await repository.employeeGuard(actor.userId, session, actor.authEpoch);
        if (body.version !== fingerprint(visit)) fail('VERSION_CONFLICT', 'Care snapshot changed', 409);
        const commandId = digest([actor.userId, 'CARE_ACK', visitId, key]), hash = digest(body);
        const previous = await models.EmployeeScheduleCommand.findById(commandId).session(session).lean();
        if (previous) {
          if (previous.fingerprint !== hash) fail('IDEMPOTENCY_CONFLICT', 'Operation key reused', 409);
          return previous.result;
        }
        const acknowledgedAt = new Date(clock());
        const setFields = {
          careAcknowledgement: { sitterId: actor.userId, version: body.version, acknowledgedAt },
          ...(Number.isInteger(visit.currentInstructionVersion)
            ? {
              acknowledgedInstructionVersion: visit.currentInstructionVersion,
              ...(visit.careInstructions ? {
                'careInstructions.acknowledgedBySitterId': actor.userId,
                'careInstructions.acknowledgedAt': acknowledgedAt
              } : {})
            }
            : {})
        };
        const saved = await col('visits').updateOne({ _id: visit._id, sitterId: visit.sitterId, version: visit.version, state: visit.state },
          { $set: setFields }, { session });
        if (!saved.matchedCount) fail('VERSION_CONFLICT', 'Assignment changed', 409);
        const result = {
          acknowledged: true,
          version: body.version,
          acknowledgedAt,
          ...(Number.isInteger(visit.currentInstructionVersion) ? { instructionVersion: visit.currentInstructionVersion } : {})
        };
        await models.EmployeeScheduleCommand.create([{ _id: commandId, fingerprint: hash, result, createdAt: acknowledgedAt }], { session });
        await models.EmployeeScheduleEvent.create([{ type: 'CareSnapshotAcknowledged', actorId: actor.userId, visitId, at: acknowledgedAt }], { session });
        return result;
      });
    },
    async accessNotes(actor, visitId) {
      return uow.run(async session => {
        const { visit } = await load(actor, visitId, session);
        const at = new Date(clock());
        if (visit.checkOutAt !== null && visit.checkOutAt !== undefined) fail('ACCESS_WINDOW_CLOSED', 'Access note window closed', 403);
        if (at.getTime() < visit.startAt.getTime() - 3600000) fail('ACCESS_WINDOW_CLOSED', 'Access note window closed', 403);
        if (instructionPendingAck(visit) || visit.careAcknowledgement?.sitterId !== actor.userId || visit.careAcknowledgement.version !== fingerprint(visit))
          fail('CARE_INSTRUCTIONS_NOT_ACKNOWLEDGED', 'Acknowledge current care snapshot', 403);
        const privateAccessNotes = visit.careInstructions?.homeAccessNote !== undefined
          ? visit.careInstructions.homeAccessNote
          : (visit.snapshots.care.privateAccessNotes ?? '');
        if (typeof privateAccessNotes === 'string' && privateAccessNotes.trim()) {
          await models.EmployeeScheduleEvent.create([{
            type: ACCESS_NOTE_VIEWED, actorId: actor.userId, actorRole: 'PET_SITTER', visitId: String(visit._id), at
          }], { session });
        }
        return { visitId, privateAccessNotes, expiresAt: null };
      });
    }
  };
}
