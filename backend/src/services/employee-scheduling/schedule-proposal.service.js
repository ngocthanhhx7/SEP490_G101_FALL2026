import { Types } from 'mongoose';
import { createDirectedSitterProposalService } from '../directed-proposal.service.js';
import { exact, id, instant, number, fail, digest } from '../../validators/pet-care.validator.js';
import { schedulingKey } from '../../validators/employee-scheduling.validator.js';
import { assertEmployeeSchedulingStorage } from './scheduling-storage.service.js';
import { createSchedulingNotifications } from '../notifications/scheduling-notifications.service.js';
import { findOverlappingGroomingPet, findOverlappingPetVisit } from '../pet-schedule-occupancy.service.js';

const oid = value => new Types.ObjectId(value);
const view = row => row && ({ ...row, id: String(row._id), expiresAt: row.expiresAt.toISOString() });
export function createEmployeeScheduleProposalService({ repository, dispatch, clock = Date.now }) {
  const { models, col, uow, eligible, employeeGuard } = repository;
  const notifications = createSchedulingNotifications({ col, clock });
  const commandId = (customerId, proposalId, key) => digest([customerId, 'CONFIRM_SCHEDULE_PROPOSAL', proposalId, key]);
  const fingerprint = input => digest({ expectedVersion: input.expectedVersion, selectedSlot: input.selectedSlot });
  async function transact(work) {
    await assertEmployeeSchedulingStorage(models.EmployeeScheduleProposal.db);
    for (let attempt = 0; ; attempt++) {
      try { return await uow.run(work); } catch (error) { if (error.code !== 11000 || attempt >= 3) throw error; }
    }
  }
  async function proposalFor(customerId, proposalId, session) {
    id(proposalId);
    const proposal = await models.EmployeeScheduleProposal.findOne({ _id: proposalId, customerId }).session(session ?? null).lean();
    if (proposal && await col('bookings').findOne({ _id: oid(proposal.bookingId), counterProfileHidden: true },
      { session, projection: { _id: 1 } })) fail('RESOURCE_NOT_FOUND', 'Schedule proposal unavailable', 404);
    return proposal;
  }
  async function pending(input, createdBy, session) {
    const visit = await dispatch.readContext(input.visitId, session);
    if (visit.requestedSitterId && String(visit.requestedSitterId) !== input.sitterId && !visit.dispatchReview)
      fail('DIRECTED_SITTER_MISMATCH', 'Replacement proposals require staff escalation', 409);
    if (input.sitterId === String(visit.withdrawalDispatch?.sitterId)) fail('SITTER_WITHDREW', 'Employee withdrew from this visit', 409);
    if (visit.snapshots.boarding) fail('STAY_CHANGE_REQUIRES_REVIEW', 'Boarding stay changes require a whole-stay review', 409);
    const areaCode = input.areaCode ?? visit.areaCode;
    const area = (await (repository.getCoverageAreas?.({ session }) ?? Promise.resolve(repository.coverageAreas))).find(row => row.code === areaCode);
    if (!area || areaCode !== visit.areaCode && (visit.location !== 'HOME' || area.parentCode !== visit.areaCode))
      fail('VALIDATION_FAILED', 'Only a more precise area at the same home address can be proposed');
    const booking = await col('bookings').findOne({ _id: visit.bookingId }, { session });
    await employeeGuard(input.sitterId, session);
    const record = await repository.find(input.sitterId, session);
    const slots = [];
    for (const slot of input.slots) {
      const startAt = new Date(slot.startAt), endAt = new Date(slot.endAt);
      if (endAt - startAt !== visit.endAt - visit.startAt) fail('VALIDATION_FAILED', 'A schedule proposal cannot change service duration');
      await eligible(input.sitterId, { ...visit, areaCode, startAt, endAt }, session, { requireOrigin: !visit.requestedSitterId }); slots.push({ startAt: startAt.toISOString(), endAt: endAt.toISOString() });
    }
    return { customerId: String(booking.customerId), bookingId: String(booking._id), visitId: String(visit._id), sitterId: input.sitterId,
      previousSitterId: visit.requestedSitterId ? String(visit.requestedSitterId) : undefined,
      areaCode, previousAreaCode: visit.areaCode, areaLabel: area.label,
      visitVersion: visit.version, availabilityVersion: record.version, slots, state: 'PENDING_CUSTOMER_CONFIRMATION', version: 0,
      expiresAt: new Date(clock() + 24 * 3600000), createdBy, createdAt: new Date(clock()),
      paymentState: booking.paymentState, paymentRequired: booking.paymentMode === 'PREPAY',
      priceSnapshot: { amountVnd: booking.paymentSnapshot.amountVnd, currency: 'VND', serviceName: visit.snapshots.serviceName }, petSnapshots: visit.snapshots.pets };
  }
  const proposalRepository = {
    async findByIdempotency() { return null; },
    async createPending(input) {
      return transact(async session => {
        const record = await pending(input, input.customerId, session);
        const [saved] = await models.EmployeeScheduleProposal.create([record], { session }); return view(saved.toObject());
      });
    },
    async findOwned({ customerId, proposalId }) {
      const proposal = await proposalFor(customerId, proposalId);
      if (!proposal) return null;
      const sitter = await col('users').findOne({ _id: oid(proposal.sitterId) }, { projection: { displayName: 1 } });
      const previous = proposal.previousSitterId && proposal.previousSitterId !== proposal.sitterId
        ? await col('users').findOne({ _id: oid(proposal.previousSitterId) }, { projection: { displayName: 1 } }) : null;
      return { ...view(proposal), ...(previous ? { previousSitter: { displayName: previous.displayName } } : {}), ...(typeof sitter?.displayName === 'string' ? { sitter: { displayName: sitter.displayName } } : {}) };
    },
    async findConfirmationByIdempotency(input) {
      await proposalFor(input.customerId, input.proposalId);
      const prior = await models.EmployeeScheduleCommand.findById(commandId(input.customerId, input.proposalId, input.idempotencyKey)).lean();
      if (!prior) return null;
      if (prior.fingerprint !== fingerprint(input)) fail('IDEMPOTENCY_CONFLICT', 'Confirmation key reused for another slot', 409);
      return prior.result;
    },
    confirmAndCreateOffer: input => transact(async session => {
      const command = commandId(input.customerId, input.proposalId, input.idempotencyKey), hash = fingerprint(input);
      const user = await col('users').findOneAndUpdate({ _id: oid(input.customerId), state: 'ACTIVE', roles: 'CUSTOMER', synthetic: { $ne: true },
        ...(input.authEpoch !== undefined ? { authEpoch: input.authEpoch } : {}) },
        { $inc: { schedulingGuardVersion: 1 } }, { session, returnDocument: 'after' });
      if (!user) fail('FORBIDDEN', 'Active customer required', 403);
      const proposal = await proposalFor(input.customerId, input.proposalId, session);
      const prior = await models.EmployeeScheduleCommand.findById(command).session(session).lean();
      if (prior) { if (prior.fingerprint !== hash) fail('IDEMPOTENCY_CONFLICT', 'Confirmation key reused', 409); return prior.result; }
      if (!proposal || proposal.version !== input.expectedVersion || proposal.state !== 'PENDING_CUSTOMER_CONFIRMATION' || proposal.expiresAt <= new Date(clock()))
        fail('PROPOSAL_NOT_CONFIRMABLE', 'Schedule proposal expired or changed', 409);
      if (!proposal.slots.some(row => row.startAt === input.selectedSlot.startAt && row.endAt === input.selectedSlot.endAt))
        fail('SLOT_NOT_PROPOSED', 'Choose a proposed time', 409);
      const visit = await dispatch.readContext(proposal.visitId, session), sitterId = proposal.sitterId;
      const booking = await col('bookings').findOne({ _id: visit.bookingId, customerId: oid(input.customerId) }, { session });
      if (!booking || (visit.requestedSitterId && String(visit.requestedSitterId) !== (proposal.previousSitterId ?? sitterId)) || visit.version !== proposal.visitVersion) fail('VERSION_CONFLICT', 'Visit changed since proposal', 409);
      for (const petId of [...new Set((visit.petIds ?? []).map(String))].sort()) {
        const guarded = await col('pets').updateOne({ _id: oid(petId), ownerId: user._id, state: 'ACTIVE' },
          { $inc: { bookingGuard: 1 } }, { session });
        if (!guarded.matchedCount) fail('VERSION_CONFLICT', 'Pet profile changed since proposal', 409);
      }
      await employeeGuard(sitterId, session);
      const revised = { ...visit, areaCode: proposal.areaCode ?? visit.areaCode, startAt: new Date(input.selectedSlot.startAt), endAt: new Date(input.selectedSlot.endAt) };
      await eligible(sitterId, revised, session, { requireOrigin: !visit.requestedSitterId });
      const interval = { petIds: visit.petIds ?? [], startAt: revised.startAt, endAt: revised.endAt, session };
      if (await findOverlappingPetVisit(col, { ...interval, excludeVisitIds: [visit._id] })
        || await findOverlappingGroomingPet(col, interval))
        fail('VISIT_SCHEDULE_OVERLAP', 'The pet already has a service at this time', 409);
      await models.EmployeeVisitOffer.updateMany({ visitId: visit._id, state: 'PENDING' }, { $set: { state: 'REVOKED' }, $inc: { version: 1 } }, { session });
      const timeChanged = visit.startAt instanceof Date && visit.endAt instanceof Date
        && (revised.startAt.getTime() !== visit.startAt.getTime() || revised.endAt.getTime() !== visit.endAt.getTime());
      const changed = await col('visits').updateOne({ _id: visit._id, state: 'SCHEDULED', version: proposal.visitVersion },
        { $set: { startAt: revised.startAt, endAt: revised.endAt, areaCode: revised.areaCode,
          requestedSitterId: oid(sitterId), customerScheduleConsent: proposal._id,
          ...(timeChanged ? { previousStartAt: visit.startAt, previousEndAt: visit.endAt } : {}) },
        $unset: { dispatchReview: 1 }, $inc: { version: 1 } }, { session });
      if (!changed.matchedCount) fail('VERSION_CONFLICT', 'Visit changed', 409);
      await col('bookings').updateOne({ _id: booking._id, version: booking.version }, { $inc: { version: 1, financeGuardVersion: 1 } }, { session });
      const at = new Date(clock());
      const [offer] = await models.EmployeeVisitOffer.create([{ visitId: visit._id, sitterId, state: 'PENDING', version: 0, offeredAt: at,
        deadline: new Date(Math.min(clock() + 15 * 60000, revised.startAt.getTime())), startAt: revised.startAt, endAt: revised.endAt,
        originRouteRequired: !visit.requestedSitterId,
        serviceName: visit.snapshots.serviceName, areaCode: revised.areaCode, pets: visit.snapshots.pets }], { session });
      const saved = await models.EmployeeScheduleProposal.findOneAndUpdate({ _id: proposal._id, version: proposal.version },
        { $set: { state: 'CONFIRMED', confirmedAt: at, selectedSlot: input.selectedSlot }, $inc: { version: 1 } }, { session, returnDocument: 'after' }).lean();
      const result = { proposal: view(saved), offer: { id: String(offer._id), visitId: proposal.visitId, sitterId, state: 'PENDING', deadline: offer.deadline.toISOString(), dispatchSequence: 0 } };
      await models.EmployeeScheduleCommand.create([{ _id: command, fingerprint: hash, result, createdAt: at }], { session });
      await models.EmployeeScheduleEvent.create([{ type: 'CustomerScheduleConfirmed', actorId: input.customerId, sitterId,
        visitId: proposal.visitId, offerId: String(offer._id), at, detail: { proposalId: input.proposalId, startAt: revised.startAt, endAt: revised.endAt } }], { session });
      await notifications.publish({ type: 'CustomerScheduleConfirmed', sitterId, visitId: proposal.visitId, offerId: String(offer._id) }, session);
      return result;
    })
  };
  const directed = createDirectedSitterProposalService({ clock, proposalRepository,
    availabilityRepository: { async findAvailableSlots({ sitterId, visitId, slots }) {
      const visit = await dispatch.readContext(visitId), record = await repository.find(sitterId), available = [];
      for (const slot of slots ?? []) {
        try { await eligible(sitterId, { ...visit, startAt: new Date(slot.startAt), endAt: new Date(slot.endAt) }); available.push(slot); }
        catch (error) { if (error.status !== 409) throw error; }
      }
      return { availabilityVersion: record?.version ?? 0, slots: available };
    } } });
  return {
    getProposal: directed.getProposal,
    confirmProposal: directed.confirmProposal,
    async propose(actor, visitId, body, key) {
      id(visitId); exact(body, ['expectedVersion', 'startAt', 'sitterId', 'areaCode'], ['expectedVersion', 'startAt']); number(body.expectedVersion, 0, 1000000, true);
      if (body.sitterId !== undefined) id(body.sitterId);
      const startAt = new Date(instant(body.startAt)); schedulingKey(key);
      if (actor?.state !== 'ACTIVE' || !actor.roles?.some(role => ['STAFF', 'ADMIN'].includes(role))) fail('FORBIDDEN', 'Staff required', 403);
      const command = digest([actor.userId, 'STAFF_SCHEDULE_PROPOSAL', visitId, key]), hash = digest(body);
      return transact(async session => {
        const user = await col('users').findOneAndUpdate({ _id: oid(actor.userId), state: 'ACTIVE', roles: { $in: ['STAFF', 'ADMIN'] },
          ...(actor.authEpoch !== undefined ? { authEpoch: actor.authEpoch } : {}) }, { $inc: { schedulingGuardVersion: 1 } }, { session, returnDocument: 'after' });
        if (!user) fail('FORBIDDEN', 'Current staff account required', 403);
        const previous = await models.EmployeeScheduleCommand.findById(command).session(session).lean();
        if (previous) { if (previous.fingerprint !== hash) fail('IDEMPOTENCY_CONFLICT', 'Proposal key reused', 409); return previous.result; }
        const visit = await dispatch.readContext(visitId, session);
        if (visit.version !== body.expectedVersion) fail('VERSION_CONFLICT', 'Visit changed', 409);
        if (!visit.dispatchReview) fail('SYSTEM_DISPATCH_IN_PROGRESS', 'Staff proposals require dispatch escalation', 409);
        const sitterId = body.sitterId ?? (visit.requestedSitterId && String(visit.requestedSitterId));
        id(sitterId);
        const record = await pending({ visitId, sitterId, areaCode: body.areaCode, slots: [{ startAt: startAt.toISOString(),
          endAt: new Date(startAt.getTime() + (visit.endAt.getTime() - visit.startAt.getTime())).toISOString() }] }, actor.userId, session);
        const [saved] = await models.EmployeeScheduleProposal.create([record], { session }), result = view(saved.toObject());
        await models.EmployeeScheduleCommand.create([{ _id: command, fingerprint: hash, result, createdAt: new Date(clock()) }], { session });
        await models.EmployeeScheduleEvent.create([{ type: 'ScheduleProposed', actorId: actor.userId, sitterId: record.sitterId,
          visitId, at: new Date(clock()), detail: { proposalId: result.id } }], { session });
        await notifications.publish({ type: 'ScheduleProposed', sitterId: record.sitterId, visitId, detail: { proposalId: result.id } }, session);
        return result;
      });
    }
  };
}
