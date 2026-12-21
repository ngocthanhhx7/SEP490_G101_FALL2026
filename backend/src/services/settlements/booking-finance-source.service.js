import { readVerifiedBookingReceipts } from './verified-booking-receipts.js';
import { automaticWithdrawalDecision, hasPendingWithdrawal, publishAutomaticWithdrawalRejection } from '../employee-scheduling/visit-withdrawal.service.js';
import { createHash } from 'node:crypto';
import { visitServiceDisplayName } from '../employee-scheduling/dispatch-visit-presentation.js';
import { clearDogWalkLocation, isDogWalkService, isDogWalkWindowOpen } from '../employee-scheduling/dog-walk-location.service.js';
import { additionalCareChecklist } from '../care/visit-care-instructions.service.js';
import { handoverPending } from '../care/visit-handover-policy.service.js';
import { assertWorkflowGate, workflowProjection } from '../care/workflow-snapshot.service.js';
import { createVisitWorkflowService } from '../care/visit-workflow.service.js';
import { Types } from 'mongoose';
import { AppError } from '../../utils/app-error.js';
import { financeSourceModels } from '../../models/finance-source.model.js';
import { serviceAreaModels } from '../../models/service-area.model.js';
import { sitterApplicationModels } from '../../models/sitter-application.model.js';
import { createUnitOfWork } from '../unit-of-work.service.js';
import { createMongoEarningSources } from './mongo-earning-sources.repository.js';
import { createEarningAccrualService } from './earning-accrual.service.js';
import { assertFinanceSourceStorage } from './source-provisioning.js';
import { recordEmployeeServiceCompletion } from '../payroll/completion-payroll-source.service.js';
import { assertPayrollStorage } from '../payroll/payroll-storage.service.js';
import { createDomainNotifications } from '../notifications/domain-notifications.service.js';
import { finalizeExceptionalBooking } from '../employee-scheduling/booking-terminal.service.js';

const CHECK_IN_EARLY_MS = 30 * 60 * 1000, CHECK_OUT_GRACE_MS = 2 * 60 * 60 * 1000;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail = (status, code) => { throw new AppError(status, code, code); };
const oid = value => typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value)
  ? new Types.ObjectId(value) : fail(422, 'VALIDATION_FAILED');

function visitChecklistRequirements(visit) {
  if (visit.snapshots?.workflow) {
    const items = additionalCareChecklist(visit);
    return { items, required: items.filter(item => item.required).map(item => item.itemId) };
  }
  return { items: visit.snapshots?.checklistItems, required: visit.snapshots?.checklistItemIds ?? null };
}

function isChecklistSaved(checklist, required) {
  return Array.isArray(checklist) && checklist.length > 0 && Array.isArray(required)
    && required.every(id => checklist.some(item => item?.itemId === id && (item.status === 'DONE'
      || (item.status === 'SKIPPED' && typeof item.reason === 'string' && item.reason.trim()))));
}

function hasRequiredChecklistEvidence(visit, checklist = visit.checklist) {
  // Older snapshots stored only required IDs. An empty photo list cannot require evidence for undefined tasks.
  const items = visit.snapshots?.checklistItems;
  if (items === undefined || items === null || (Array.isArray(items) && items.length === 0)) return true;
  return Boolean(visit.snapshots?.workflow) || !Array.isArray(visit.checklistPhotoIds) || visit.checklistPhotoIds.length > 0
    || (visit.evidenceRefs ?? []).some(row => row.kind === 'CHECKLIST')
    || (checklist ?? []).some(row => row.photoSkipReason?.trim() || row.reason?.trim());
}

function isVisitChecklistReady(visit, required = visitChecklistRequirements(visit).required) {
  return isChecklistSaved(visit.checklist, required) && hasRequiredChecklistEvidence(visit);
}

// Only canonical primary rows are read here. No command accepts an earning,
// fee, completion instant, eligibility flag or payment amount from a browser.
export function createBookingFinanceSourceService({ connection, clock = () => new Date(), compensationModel = 'EMPLOYEE', walkTrackingEnabled = false }) {
  if (!['EMPLOYEE', 'LEGACY_PARTNER'].includes(compensationModel)) throw new TypeError('Invalid compensation model');
  const storage = financeSourceModels(connection, { legacyTasks: compensationModel === 'LEGACY_PARTNER' });
  const unitOfWork = createUnitOfWork(connection);
  const workflow = createVisitWorkflowService({ connection, clock: () => +now() });
  // Register legacy earning/settlement storage only for its explicit producer.
  // Deployment provisions every registered model, even when no rows are written.
  const accrual = compensationModel === 'LEGACY_PARTNER'
    ? createEarningAccrualService({ connection, unitOfWork, sources: createMongoEarningSources({ connection }), clock })
    : null;
  const statuses = sitterApplicationModels(connection).SitterStatus;
  const ServiceArea = connection?.models ? serviceAreaModels(connection).ServiceArea : null;
  const col = name => connection.db.collection(name);
  const now = () => { const value = new Date(clock()); if (!Number.isFinite(value.getTime())) throw new TypeError('Invalid source clock'); return value; };

  async function retry(work) {
    for (let attempt = 0; ; attempt++) {
      try { return await unitOfWork.run(work); }
      catch (error) { if (error.code !== 11000 || attempt >= 3) throw error; }
    }
  }
  async function enqueue(booking, session) {
    if (compensationModel === 'EMPLOYEE') return;
    const visits = await col('visits').find({ bookingId: booking._id, _id: { $in: booking.visitIds } }, { session }).limit(61).toArray();
    for (const sitterId of [...new Set(visits.filter(row => row.sitterId).map(row => String(row.sitterId)))].sort()) {
      const at = now();
      await storage.EarningAccrualTask.updateOne({ _id: digest([String(booking._id), sitterId]) },
        { $set: { bookingId: String(booking._id), sitterId, state: 'PENDING', nextAttemptAt: at, updatedAt: at },
          $inc: { revision: 1 } }, { upsert: true, session });
    }
  }
  async function event(type, booking, actorId, resourceId, session) {
    const at = now();
    await storage.FinanceSourceEvent.create([{ _id: digest([type, resourceId]), type,
      bookingId: String(booking._id), actorId, resourceId, at }], { session });
  }
  async function touch(booking, session, fields = {}) {
    if (!Number.isSafeInteger(booking.version) || booking.version < 0) fail(409, 'SOURCE_RECONCILIATION_REQUIRED');
    const result = await col('bookings').findOneAndUpdate({ _id: booking._id, version: booking.version },
      { $inc: { version: 1, financeGuardVersion: 1 }, $set: fields }, { session, returnDocument: 'after' });
    if (!result) fail(409, 'VERSION_CONFLICT');
    return result;
  }
  function actor(actor, role) {
    if (actor?.state !== 'ACTIVE' || !Array.isArray(actor.roles) || actor.synthetic === true
      || (actor.expiresAt !== undefined && actor.expiresAt <= now().getTime())) fail(401, 'UNAUTHENTICATED');
    oid(actor.userId);
    if (!actor.roles.includes(role)) fail(403, 'FORBIDDEN');
  }
  async function command({ actor: current, operation, resourceId, expectedVersion, idempotencyKey, payload, authorize, work }) {
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0
      || typeof idempotencyKey !== 'string' || !/^[A-Za-z0-9_:-]{8,128}$/.test(idempotencyKey)) fail(422, 'VALIDATION_FAILED');
    const key = digest([current.userId, operation, resourceId, idempotencyKey]);
    const fingerprint = digest({ expectedVersion, payload });
    await assertFinanceSourceStorage(connection, { legacyTasks: compensationModel === 'LEGACY_PARTNER' });
    if (compensationModel === 'EMPLOYEE') await assertPayrollStorage(connection);
    return retry(async session => {
      const context = await authorize(session);
      const previous = await storage.FinanceSourceCommand.findById(key).session(session).lean();
      if (previous) {
        if (previous.fingerprint !== fingerprint) fail(409, 'IDEMPOTENCY_KEY_REUSED');
        return previous.result;
      }
      const result = await work(context, session);
      await storage.FinanceSourceCommand.create([{ _id: key, fingerprint, result, createdAt: now() }], { session });
      return result;
    });
  }
  async function visitContext(current, visitId, session, { operation = 'READ', allowCompletedSuspendedRead = false } = {}) {
    const visit = await col('visits').findOne({ _id: oid(visitId), sitterId: oid(current.userId) }, { session });
    if (!visit) fail(404, 'RESOURCE_NOT_FOUND');
    const activeStatus = await statuses.findOne({ userId: oid(current.userId), status: 'ACTIVE' }).session(session).lean();
    if (!activeStatus) {
      const canFinishInProgress = (operation === 'CHECK_OUT' || operation === 'CHECKLIST')
        && visit.state === 'IN_PROGRESS' && visit.checkInAt instanceof Date;
      const canReadOwnActiveOrPast = operation === 'READ'
        && ['IN_PROGRESS', 'COMPLETED', 'STAFF_CLOSED', 'CLOSED', 'CANCELLED'].includes(visit.state);
      const suspendedStatus = (canFinishInProgress || canReadOwnActiveOrPast)
        ? await statuses.findOne({ userId: oid(current.userId), status: 'SUSPENDED' }).session(session).lean()
        : null;
      const completedSuspendedRead = allowCompletedSuspendedRead && visit.state === 'COMPLETED';
      if (!suspendedStatus && !completedSuspendedRead) fail(403, 'SITTER_NOT_ACTIVE');
    }
    const booking = await col('bookings').findOne({ _id: visit.bookingId }, { session });
    const careVisitCount = compensationModel === 'EMPLOYEE' && booking?.checkoutSnapshot?.policyVersion === 'PWC-CHECKOUT-2026-10-30-v1' ? booking.careVisitCount : booking?.originalVisitCount;
    if (!booking || !Array.isArray(booking.visitIds) || booking.visitIds.length !== careVisitCount
      || booking.visitIds.length < 1 || booking.visitIds.length > 60
      || new Set(booking.visitIds.map(String)).size !== booking.visitIds.length
      || !booking.visitIds.some(id => String(id) === visitId)
      || !['ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED', ...(booking?.checkoutSnapshot?.policyVersion === 'PWC-CHECKOUT-2026-10-30-v1' ? ['DISPATCH_PENDING'] : [])].includes(booking.state)) fail(409, 'INVALID_STATE');
    if (booking.originalVisitCount > 1 && booking.paymentMode !== 'PREPAY') fail(409, 'PREPAYMENT_REQUIRED');
    return { visit, booking, activeSitter: Boolean(activeStatus) };
  }
  async function addressContact(visit, booking, session, at) {
    if (!['HOME', 'OUTDOOR'].includes(visit.location) || !visit.addressId || !visit.customerId
      || String(visit.customerId) !== String(booking.customerId) || handoverPending(visit)
      || visit.checkOutAt || !(at >= +visit.startAt - CHECK_IN_EARLY_MS && at <= visit.endAt)
      || !visit.snapshots?.serviceAddress) return null;
    const address = await col('customeraddresses').findOne({
      _id: visit.addressId, ownerId: visit.customerId, state: 'ACTIVE', location: visit.snapshots.serviceAddress
    }, { projection: { _id: 0, contactName: 1, contactPhone: 1 }, session, maxTimeMS: 2000 });
    const phone = typeof address?.contactPhone === 'string' ? address.contactPhone.trim() : '';
    if (!/^(?:0|\+84)[35789]\d{8}$/u.test(phone)) return null;
    return { name: typeof address.contactName === 'string' ? address.contactName.trim() : '', phone };
  }
  async function bindMedia(mediaId, visit, current, kind, session) {
    if (typeof mediaId !== 'string' || !/^[a-f0-9]{64}$/.test(mediaId)) fail(422, 'VALIDATION_FAILED');
    const image = await col('privateimages').findOne({ _id: mediaId, ownerId: oid(current.userId), state: 'READY' }, { session });
    if (!image || (image.uploadVisitId !== undefined && image.uploadVisitId !== String(visit._id))
      || !/^[a-f0-9]{64}$/.test(image.contentDigest ?? '') || !Number.isSafeInteger(image.byteLength)
      || image.byteLength < 1 || image.byteLength > 5 * 1024 * 1024) fail(409, 'EVIDENCE_NOT_READY');
    if (await storage.CareMediaBinding.exists({ _id: mediaId }).session(session)) fail(409, 'EVIDENCE_ALREADY_USED');
    await storage.CareMediaBinding.create([{ _id: mediaId, visitId: String(visit._id), kind,
      ownerId: current.userId, contentDigest: image.contentDigest, createdAt: now() }], { session });
    // Media consumers serialize on the same image row as other attachment writers.
    const bound = await col('privateimages').updateOne({ _id: mediaId, state: 'READY', careVisitId: { $exists: false },
      transferEvidenceRequestId: { $exists: false } }, { $set: { careVisitId: String(visit._id), careKind: kind } }, { session });
    if (!bound.matchedCount) fail(409, 'EVIDENCE_ALREADY_USED');
  }
  async function completeWholeBooking(booking, session) {
    const visits = await col('visits').find({ bookingId: booking._id, _id: { $in: booking.visitIds } }, { session }).limit(61).toArray();
    const count = compensationModel === 'EMPLOYEE' && booking.checkoutSnapshot?.policyVersion === 'PWC-CHECKOUT-2026-10-30-v1' ? booking.careVisitCount : booking.originalVisitCount;
    if (visits.length !== count) return;
    if (visits.some(row => row.state !== 'COMPLETED')) {
      if (compensationModel === 'EMPLOYEE' && visits.every(row => ['COMPLETED', 'CANCELLED', 'STAFF_CLOSED'].includes(row.state)))
        await finalizeExceptionalBooking({ connection, col, bookingId: booking._id, session, at: now() });
      return;
    }
    const completed = await touch(booking, session, { state: 'COMPLETED', completedAt: now() });
    if (compensationModel === 'EMPLOYEE') {
      await recordEmployeeServiceCompletion({ connection, visits, session });
      await event('BookingCompleted', completed, null, String(booking._id), session);
      return;
    }
    for (const sitterId of [...new Set(visits.map(row => String(row.sitterId)))].sort()) {
      await accrual.recognizeCompletion({ bookingId: String(booking._id), sitterId, session });
    }
    await enqueue(completed, session);
    await event('BookingCompleted', completed, null, String(booking._id), session);
  }
  async function executeVisit({ actor: current, visitId, expectedVersion, idempotencyKey, operation, mediaId, items, customerNote }) {
    actor(current, 'PET_SITTER'); oid(visitId);
    const noteOnly = operation === 'CHECKLIST' && customerNote !== undefined && items === undefined;
    return command({ actor: current, operation, resourceId: visitId, expectedVersion, idempotencyKey,
      payload: { mediaId, items, ...(customerNote !== undefined ? { customerNote } : {}) },
      authorize: session => visitContext(current, visitId, session, { operation }),
      work: async ({ visit, booking }, session) => {
        if (operation === 'CHECKLIST' && !noteOnly
          && (visit.checklistFinalizedAt instanceof Date || isVisitChecklistReady(visit))) fail(409, 'CHECKLIST_ALREADY_SAVED');
        if (!['ASSIGNED', 'IN_PROGRESS', ...(booking.checkoutSnapshot?.policyVersion === 'PWC-CHECKOUT-2026-10-30-v1' ? ['DISPATCH_PENDING'] : [])].includes(booking.state)) fail(409, 'INVALID_STATE');
        if (visit.version !== expectedVersion) fail(409, 'VERSION_CONFLICT');
        const at = now();
        let fields;
        if (operation === 'CHECK_IN') {
          if (visit.state !== 'ASSIGNED' || visit.checkInAt) fail(409, 'INVALID_STATE');
          if (!(visit.startAt instanceof Date) || !(visit.endAt instanceof Date)
            || visit.endAt <= visit.startAt) fail(409, 'SOURCE_RECONCILIATION_REQUIRED');
          if (at.getTime() < visit.startAt.getTime() - CHECK_IN_EARLY_MS) fail(409, 'CHECK_IN_TOO_EARLY');
          if (at > visit.endAt) fail(409, 'INVALID_STATE');
          if (handoverPending(visit)) fail(409, 'HANDOVER_REQUIRED');
          if (Number.isInteger(visit.currentInstructionVersion)
            && (visit.acknowledgedInstructionVersion ?? 0) < visit.currentInstructionVersion) {
            fail(409, 'CARE_INSTRUCTIONS_NOT_ACKNOWLEDGED');
          }
          if (booking.originalVisitCount > 1 || booking.paymentMode === 'PREPAY') {
            const receipt = await readVerifiedBookingReceipts(col('payments'), booking, { session });
            if (receipt.length !== 1) fail(409, 'PREPAYMENT_REQUIRED');
            const priceVisits = await col('visits').find({ bookingId: booking._id, _id: { $in: booking.visitIds } }, { session }).limit(61).toArray();
            const count = compensationModel === 'EMPLOYEE' && booking.checkoutSnapshot?.policyVersion === 'PWC-CHECKOUT-2026-10-30-v1'
              ? booking.careVisitCount : booking.originalVisitCount;
            if (priceVisits.length !== count || (compensationModel === 'LEGACY_PARTNER' &&
              priceVisits.some(row => !Number.isSafeInteger(row.snapshots?.serviceBasisVnd) || row.snapshots.serviceBasisVnd < 0))) fail(409, 'SOURCE_RECONCILIATION_REQUIRED');
            const paid = receipt[0];
            const paymentSnapshot = booking.paymentSnapshot;
            if (compensationModel === 'EMPLOYEE' && (paymentSnapshot?.currency !== 'VND' ||
              !Number.isSafeInteger(paymentSnapshot?.amountVnd) || paymentSnapshot.amountVnd < 0)) fail(409, 'SOURCE_RECONCILIATION_REQUIRED');
            const expected = compensationModel === 'EMPLOYEE' ? BigInt(paymentSnapshot.amountVnd)
              : priceVisits.reduce((sum, row) => sum + BigInt(row.snapshots.serviceBasisVnd), 0n);
            if (paid.receiptMoney?.currency !== 'VND' || !Number.isSafeInteger(paid.receiptMoney?.amountVnd)
              || BigInt(paid.receiptMoney.amountVnd) !== expected || !(paid.verifiedAt instanceof Date)) fail(409, 'PREPAYMENT_REQUIRED');
          }
          assertWorkflowGate(visit, ['CHECK_IN']);
          await workflow.verifyEvidence(visit, session);
          await bindMedia(mediaId, visit, current, operation, session);
          fields = { state: 'IN_PROGRESS', checkInAt: at };
        } else {
          if (visit.state !== 'IN_PROGRESS' || !(visit.checkInAt instanceof Date)) fail(409, 'INVALID_STATE');
          if (operation === 'CHECKLIST') {
            const hasNote = customerNote !== undefined;
            if (hasNote && (!(visit.endAt instanceof Date)
              || at.getTime() > visit.endAt.getTime() + CHECK_OUT_GRACE_MS || at < visit.checkInAt)) {
              fail(409, 'WORKFLOW_WINDOW_CLOSED');
            }
            if (hasNote && (typeof customerNote !== 'string' || customerNote.length > 2000
              || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(customerNote))) fail(422, 'CHECKLIST_INVALID');
            fields = hasNote ? { customerNote: customerNote.trim() } : {};
            if (!noteOnly) {
              const { items: checklistItems, required } = visitChecklistRequirements(visit);
              if (visit.snapshots?.workflow && !checklistItems.length) fail(409, 'WORKFLOW_TASKS_REQUIRED');
              const allowedIds = checklistItems?.length
                ? [...new Set([...(Array.isArray(required) ? required : []), ...checklistItems.map(row => row?.itemId).filter(Boolean)])]
                : required;
              if (!Array.isArray(required) || required.length > 100 || new Set(required).size !== required.length
                || !Array.isArray(allowedIds) || allowedIds.length > 100
                || !Array.isArray(items) || items.length < 1 || items.length > allowedIds.length
                || new Set(items.map(row => row?.itemId)).size !== items.length
                || !isChecklistSaved(items, required)
                || items.some(row => !allowedIds.includes(row?.itemId) || !['DONE', 'SKIPPED'].includes(row.status)
                  || (row.status === 'SKIPPED' && (typeof row.reason !== 'string' || !row.reason.trim() || row.reason.length > 1000)))) {
                fail(422, 'CHECKLIST_INVALID');
              }
              const checklist = items.map(row => ({ itemId: row.itemId, status: row.status,
                ...(row.status === 'SKIPPED' ? { reason: row.reason.trim() } : {}) }));
              if (!hasRequiredChecklistEvidence(visit, checklist)) fail(409, 'CHECKLIST_PHOTO_REQUIRED');
              fields = { ...fields, checklist, checklistFinalizedAt: at };
            }
          } else {
            if (!(visit.endAt instanceof Date) || at.getTime() > visit.endAt.getTime() + CHECK_OUT_GRACE_MS
              || at < visit.checkInAt) fail(409, 'CHECK_OUT_DEADLINE_PASSED');
            const versioned = Boolean(visit.snapshots?.workflow);
            const { required } = visitChecklistRequirements(visit);
            assertWorkflowGate(visit, ['CHECK_IN', 'EXECUTION', 'CHECK_OUT']);
            await workflow.verifyEvidence(visit, session);
            if ((!versioned || required.length > 0) && !isChecklistSaved(visit.checklist, required)) fail(409, 'CHECKLIST_REQUIRED');
            if (!hasRequiredChecklistEvidence(visit)) fail(409, 'CHECKLIST_PHOTO_REQUIRED');
            if (customerNote !== undefined && (typeof customerNote !== 'string' || customerNote.length > 2000
              || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(customerNote))) {
              throw new AppError(422, 'VALIDATION_FAILED', 'Customer note is invalid', {
                fieldErrors: { customerNote: 'Ghi chú cho khách không hợp lệ.' }
              });
            }
            const effectiveNote = (customerNote !== undefined ? customerNote : (visit.customerNote ?? '')).trim();
            if (!effectiveNote) {
              throw new AppError(422, 'VALIDATION_FAILED', 'Customer note is required', {
                messageCode: 'MSG01',
                fieldErrors: { customerNote: 'Trường này là bắt buộc.' }
              });
            }
            await bindMedia(mediaId, visit, current, operation, session);
            fields = {
              state: 'COMPLETED',
              checkOutAt: at,
              completedAt: at,
              ...(customerNote !== undefined ? { customerNote: effectiveNote } : {})
            };
          }
        }
        const rejectWithdrawal = operation === 'CHECK_IN' && hasPendingWithdrawal(visit);
        if (rejectWithdrawal) fields.withdrawalDecision = automaticWithdrawalDecision(at);
        const update = { $set: fields, $inc: { version: 1 } };
        if (rejectWithdrawal) update.$unset = { withdrawalRequest: '' };
        if (operation !== 'CHECKLIST') update.$push = { evidenceRefs: { kind: operation, mediaId } };
        const saved = await col('visits').findOneAndUpdate({ _id: visit._id, version: expectedVersion, sitterId: visit.sitterId },
          update, { session, returnDocument: 'after' });
        if (!saved) fail(409, 'VERSION_CONFLICT');
        if (rejectWithdrawal) await publishAutomaticWithdrawalRejection({ connection, visit: saved, at, session });
        const updatedBooking = await touch(booking, session, { state: 'IN_PROGRESS' });
        if (operation === 'CHECK_OUT') {
          await clearDogWalkLocation(connection, visitId, session);
          await completeWholeBooking(updatedBooking, session);
        }
        if (!noteOnly) {
          await event(`Visit${operation}`, updatedBooking, current.userId, `${visitId}:${saved.version}`, session);
          await createDomainNotifications({ connection, clock: () => now().getTime() }).visit({ visitId, version: saved.version,
            customerId: booking.customerId, bookingId: String(booking._id), operation }, session);
        }
        return { visitId, state: saved.state, version: saved.version };
      } });
  }
  async function confirmAssessment({ actor: current, bookingId, expectedVersion, idempotencyKey, totalTaxVnd, evidenceReference }) {
    actor(current, 'ADMIN'); oid(bookingId);
    if (!Number.isSafeInteger(totalTaxVnd) || totalTaxVnd < 0 || typeof evidenceReference !== 'string'
      || !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,159}$/.test(evidenceReference)) fail(422, 'VALIDATION_FAILED');
    return command({ actor: current, operation: 'CONFIRM_TAX', resourceId: bookingId, expectedVersion, idempotencyKey,
      payload: { totalTaxVnd, evidenceReference }, authorize: async session => {
        const booking = await col('bookings').findOne({ _id: oid(bookingId) }, { session });
        if (!booking) fail(404, 'RESOURCE_NOT_FOUND'); return booking;
      }, work: async (booking, session) => {
        if (booking.version !== expectedVersion) fail(409, 'VERSION_CONFLICT');
        if (!['ASSIGNED', 'IN_PROGRESS', 'COMPLETED'].includes(booking.state)) fail(409, 'INVALID_STATE');
        if (await col('taxassessments').findOne({ bookingId: booking._id }, { session })) fail(409, 'ASSESSMENT_ALREADY_CONFIRMED');
        const at = now(), id = new Types.ObjectId();
        await col('taxassessments').insertOne({ _id: id, bookingId: booking._id, state: 'CONFIRMED', totalTaxVnd,
          confirmedBy: oid(current.userId), confirmedAt: at, evidenceReference, version: 0, storageContractVersion: 1 }, { session });
        const updated = await touch(booking, session);
        await enqueue(updated, session);
        await event('TaxAssessmentConfirmed', booking, current.userId, String(id), session);
        return { bookingId, assessmentId: String(id), totalTaxVnd, state: 'CONFIRMED', bookingVersion: updated.version };
      } });
  }
  async function drain({ limit = 25 } = {}) {
    if (compensationModel === 'EMPLOYEE') return [];
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new TypeError('Bounded accrual batch required');
    await assertFinanceSourceStorage(connection, { legacyTasks: true });
    const tasks = await storage.EarningAccrualTask.find({ state: 'PENDING', nextAttemptAt: { $lte: now() } })
      .sort({ nextAttemptAt: 1, _id: 1 }).limit(limit).lean();
    const results = [];
    for (const task of tasks) {
      let fields;
      try {
        await accrual.accrue({ bookingId: task.bookingId, sitterId: task.sitterId });
        fields = { state: 'DONE', lastCode: 'ACCRUED' };
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        fields = { lastCode: error.code, nextAttemptAt: new Date(now().getTime() + 60000) };
      }
      await storage.EarningAccrualTask.updateOne({ _id: task._id, revision: task.revision }, { $set: { ...fields, updatedAt: now() } });
      results.push({ bookingId: task.bookingId, sitterId: task.sitterId, code: fields.lastCode });
    }
    return results;
  }
  return Object.freeze({
    async readAssignedVisitSummary(current, visitId) {
      actor(current, 'PET_SITTER');
      return unitOfWork.run(async session => {
        const { visit, booking, activeSitter } = await visitContext(current, visitId, session);
        const isActiveVisit = ['ASSIGNED', 'IN_PROGRESS'].includes(visit.state);
        const address = visit.snapshots?.serviceAddress;
        const canSeeAddress = isActiveVisit && typeof address === 'string';
        let customerDisplayName = null;
        let serviceAreaLabel = null;
        if (isActiveVisit) {
          const customerRef = visit.customerId ?? booking?.customerId ?? null;
          const customerFilterId = customerRef && typeof customerRef === 'string' && /^[a-f0-9]{24}$/i.test(customerRef)
            ? oid(customerRef) : customerRef;
          if (customerFilterId) {
            const customerUser = await col('users').findOne(
              { _id: customerFilterId },
              { projection: { displayName: 1, _id: 0 }, session, maxTimeMS: 2000 }
            );
            if (typeof customerUser?.displayName === 'string' && customerUser.displayName.trim()) {
              customerDisplayName = customerUser.displayName.trim();
            }
          }
          if (typeof visit.areaCode === 'string' && visit.areaCode.trim()) {
            const area = ServiceArea
              ? await ServiceArea.findOne({ _id: visit.areaCode }).select('label -_id').session(session).maxTimeMS(2000).lean()
              : await col('serviceareas').findOne({ _id: visit.areaCode }, { projection: { label: 1, _id: 0 }, session, maxTimeMS: 2000 });
            if (typeof area?.label === 'string' && area.label.trim()) {
              serviceAreaLabel = area.label.trim();
            }
          }
        }
        const serverNow = now();
        const contact = isActiveVisit && activeSitter ? await addressContact(visit, booking, session, serverNow) : null;
        const serviceDisplayName = visitServiceDisplayName({ ...visit.snapshots, location: visit.location });
        return { visitId, state: visit.state, startAt: visit.startAt, endAt: visit.endAt,
          ...(visit.state === 'ASSIGNED' && !visit.checkInAt && handoverPending(visit) && { handoverPending: true }),
          ...(visit.state === 'ASSIGNED' && hasPendingWithdrawal(visit) && { withdrawalPending: true }),
          ...(serviceDisplayName && { serviceDisplayName }),
          ...(visit.location && { location: visit.location }),
          ...(isActiveVisit && visit.addressId && ['HOME', 'OUTDOOR'].includes(visit.location) && {
            serverNow, checkInOpensAt: new Date(+visit.startAt - CHECK_IN_EARLY_MS),
            ...(contact && { addressContact: contact })
          }),
          customerDisplayName,
          serviceAreaLabel,
          serviceName: visit.snapshots?.serviceName ?? null, serviceAddress: canSeeAddress ? address.slice(0, 500) : null };
      });
    },
    async readVisit(current, visitId) {
      actor(current, 'PET_SITTER');
      return unitOfWork.run(async session => {
        const { visit } = await visitContext(current, visitId, session, { allowCompletedSuspendedRead: true });
        if (visit.snapshots?.workflow && handoverPending(visit)) fail(409, 'HANDOVER_REQUIRED');
        const { items: checklistItems, required: checklistItemIds } = visitChecklistRequirements(visit);
        const requiredSet = new Set(checklistItemIds ?? []);
        const snapshotItems = Array.isArray(checklistItems) && checklistItems.length > 0
          ? checklistItems.slice(0, 100).map(item => ({
            itemId: item.itemId,
            label: typeof item.label === 'string' ? item.label : item.itemId,
            required: item.required !== undefined ? item.required === true : requiredSet.has(item.itemId)
          }))
          : (checklistItemIds ?? []).slice(0, 100).map(itemId => ({
            itemId,
            label: itemId,
            required: true
          }));
        const walkLocationAvailable = Boolean(walkTrackingEnabled && isDogWalkWindowOpen(visit, +now())
          && await isDogWalkService(col, visit, session));
        const hasInstructionVersion = Number.isInteger(visit.currentInstructionVersion);
        const careInstructionsPendingAck = hasInstructionVersion
          && (visit.acknowledgedInstructionVersion ?? 0) < visit.currentInstructionVersion;
        return { visitId, state: visit.state, version: visit.version, startAt: visit.startAt, endAt: visit.endAt,
          workflow: workflowProjection(visit),
          ...(walkLocationAvailable && { walkLocationAvailable }),
          serviceName: visit.snapshots?.serviceName ?? null, completionAttention: visit.completionAttention?.code ?? null,
          closureOutcome: visit.closureVerification?.outcome ?? null,
          ...(hasInstructionVersion ? {
            careInstructionsPendingAck,
            currentInstructionVersion: visit.currentInstructionVersion,
            acknowledgedInstructionVersion: Number.isInteger(visit.acknowledgedInstructionVersion) ? visit.acknowledgedInstructionVersion : null
          } : {}),
          serverNow: now(), checkInOpensAt: new Date(+visit.startAt - CHECK_IN_EARLY_MS),
          checkInClosesAt: visit.endAt, checkOutClosesAt: new Date(+visit.endAt + CHECK_OUT_GRACE_MS),
          checklistItems: snapshotItems,
          checklistSaved: isVisitChecklistReady(visit, checklistItemIds),
          evidence: (visit.evidenceRefs ?? []).filter(item => ['CHECK_IN', 'CHECK_OUT'].includes(item.kind) && /^[a-f0-9]{64}$/i.test(item.mediaId)).slice(0, 2)
            .map(({ kind, mediaId }) => ({ kind, mediaId })),
          checkInAt: visit.checkInAt ?? null, checkOutAt: visit.checkOutAt ?? null,
          checklistItemIds,
          ...(visit.customerNote ? { customerNote: visit.customerNote } : {}),
          checklist: (visit.checklist ?? []).map(({ itemId, status, reason }) => ({ itemId, status, ...(reason ? { reason } : {}) })) };
      });
    },
    checkIn: input => executeVisit({ ...input, operation: 'CHECK_IN' }),
    updateChecklist: input => executeVisit({ ...input, operation: 'CHECKLIST' }),
    checkOut: input => executeVisit({ ...input, operation: 'CHECK_OUT' }),
    confirmAssessment, drain, enqueue, touch
  });
}
