import { handoverPending } from '../care/visit-handover-policy.service.js';
import { Types } from 'mongoose';
import { createUnitOfWork } from '../unit-of-work.service.js';
import { createBookingFinancialHolds } from '../settlements/booking-financial-holds.service.js';
import { createEmployeeBookingHolds } from '../payroll/employee-booking-hold.service.js';
import { workflowHash } from '../care/workflow-snapshot.service.js';
import { AppError } from '../../utils/app-error.js';

const fail = (code, status = 409) => {
  throw new AppError(status, code, code);
};
const oid = (value) =>
  typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value)
    ? new Types.ObjectId(value)
    : fail('VALIDATION_FAILED', 422);
const incidentCode = (value) => {
  const clean = String(value ?? '').replaceAll('-', '').toUpperCase();
  return 'SC-' + (clean.length > 12 ? clean.slice(-12) : clean);
};
const INCIDENT_CATEGORY_LABELS = Object.freeze({
  HEALTH_OBSERVATION: 'Thú cưng ốm hoặc bị thương',
  ACCESS: 'Không vào được nhà',
  PROPERTY: 'Hư hỏng đồ đạc',
  MISSING_PET: 'Thú cưng bị lạc',
  SAFETY: 'An toàn',
  BEHAVIOUR: 'Hành vi thú cưng',
  OTHER: 'Khác'
});
const DAY_MS = 24 * 60 * 60 * 1000;
const HEX24 = /^[a-f0-9]{24}$/i;
const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
function encodeIncidentCursor(row) {
  const payload = JSON.stringify({
    r: ['RESOLVED', 'CLOSED'].includes(row.state) ? 1 : 0,
    t: String(row.createdAt ?? row.openedAt ?? ''),
    i: String(row._id)
  });
  return Buffer.from(payload, 'utf8').toString('base64url');
}
function decodeIncidentCursor(cursor) {
  if (HEX24.test(cursor)) return { legacyId: oid(cursor) };
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (
      !parsed ||
      ![0, 1].includes(parsed.r) ||
      typeof parsed.t !== 'string' ||
      !HEX24.test(parsed.i ?? '')
    ) {
      fail('VALIDATION_FAILED', 422);
    }
    return { r: parsed.r, t: parsed.t, i: oid(parsed.i) };
  } catch (error) {
    if (error instanceof AppError) throw error;
    fail('VALIDATION_FAILED', 422);
  }
}
const view = (row) =>
  row && {
    ...row,
    id: String(row._id),
    visitId: String(row.visitId),
    customerId: String(row.customerId),
    sitterId: row.sitterId ? String(row.sitterId) : null,
    financialHold: row.financialHold ? { state: 'PENDING_REVIEW', reference: String(row._id) } : null
  };
export function createMongoIncidentRepository({
  connection,
  finance,
  clock = Date.now,
  compensationModel = 'EMPLOYEE'
}) {
  if (!['EMPLOYEE', 'LEGACY_PARTNER'].includes(compensationModel)) throw new TypeError('Invalid compensation model');
  const col = (name) => connection.db.collection(name),
    uow = createUnitOfWork(connection),
    holds =
      compensationModel === 'EMPLOYEE'
        ? createEmployeeBookingHolds({ connection, finance })
        : createBookingFinancialHolds({ connection, finance });
  async function loadVisit(actor, visitId, session) {
    const row = await col('visits').findOne({ _id: oid(visitId) }, { session, maxTimeMS: 2000 });
    const booking =
      row && (await col('bookings').findOne({ _id: row.bookingId, visitIds: row._id }, { session, maxTimeMS: 2000 }));
    const staff = actor.roles.some((role) => ['STAFF', 'ADMIN'].includes(role));
    if (
      !row ||
      !booking ||
      (!staff && String(booking.customerId) !== actor.userId && String(row.sitterId) !== actor.userId)
    )
      fail('RESOURCE_NOT_FOUND', 404);
    if (actor.roles.includes('PET_SITTER') && handoverPending(row)) fail('HANDOVER_REQUIRED');
    return {
      ...row,
      id: visitId,
      customerId: String(booking.customerId),
      sitterId: row.sitterId ? String(row.sitterId) : null,
      booking
    };
  }
  async function guard(actor, session) {
    const user = await col('users').updateOne(
      { _id: oid(actor.userId), state: 'ACTIVE', roles: actor.roles[0], synthetic: { $ne: true } },
      { $inc: { incidentGuardVersion: 1 } },
      { session }
    );
    if (!user.matchedCount) fail('FORBIDDEN', 403);
    if (actor.roles[0] === 'PET_SITTER') {
      const status = await col('sitterstatuses').updateOne(
        { userId: oid(actor.userId), status: 'ACTIVE' },
        { $inc: { schedulingGuardVersion: 1 } },
        { session }
      );
      if (!status.matchedCount) fail('SITTER_NOT_ACTIVE', 403);
    }
  }
  async function run({ actor }, work) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await uow.run(async (session) => {
          const tx = {
            session,
            getVisit: (visitId) => loadVisit(actor, visitId, session),
            getCase: async (caseId) =>
              view(await col('cases').findOne({ _id: oid(caseId), kind: 'INCIDENT' }, { session, maxTimeMS: 2000 })),
            getUserName: async (userId) => {
              if (!userId || !/^[a-f0-9]{24}$/i.test(String(userId))) return null;
              const user = await col('users').findOne({ _id: oid(String(userId)) }, { session, projection: { displayName: 1 }, maxTimeMS: 2000 });
              return user?.displayName ?? null;
            },
            isVisitAlreadyWaived: async ({ visit }) => {
              if (visit.state === 'CANCELLED') return true;
              const cancelRefund = await col('refunds').findOne(
                { bookingId: visit.bookingId, visitId: visit._id, sourceType: 'BOOKING_CANCELLATION' },
                { session, projection: { _id: 1 }, maxTimeMS: 2000 }
              );
              if (cancelRefund) return true;
              const waivedIncident = await col('cases').findOne(
                {
                  bookingId: visit.bookingId,
                  visitId: String(visit._id),
                  kind: 'INCIDENT',
                  'proposal.waiveVisitCharge': true,
                  'proposal.status': { $in: ['PENDING', 'APPROVED', 'REDUCED'] }
                },
                { session, projection: { _id: 1 }, maxTimeMS: 2000 }
              );
              return Boolean(waivedIncident);
            },
            assertStaffEvidence: async (refs, ownerId) => {
              if (!refs.length) return;
              const count = await col('privateimages').countDocuments(
                { _id: { $in: refs.map(item => item.mediaId) }, state: 'READY', ownerId: oid(ownerId), contentType: { $in: ['image/jpeg', 'image/png'] } },
                { session }
              );
              if (count !== refs.length) fail('EVIDENCE_NOT_READY');
            },
            getIdempotencyResult: (identity) =>
              col('employeeschedulecommands').findOne({ _id: workflowHash(['INCIDENT', identity]) }, { session }),
            saveIdempotencyResult: ({ identity, payloadHash, result }) =>
              col('employeeschedulecommands').insertOne(
                {
                  _id: workflowHash(['INCIDENT', identity]),
                  fingerprint: payloadHash,
                  result,
                  createdAt: new Date(clock())
                },
                { session }
              ),
            async createIncident(record) {
              await guard(actor, session);
              const visit = await loadVisit(actor, record.visitId, session);
              if (
                ['CANCELLED', 'SUPERSEDED'].includes(visit.state) ||
                ['CANCELLED', 'EXPIRED'].includes(visit.booking.state)
              )
                fail('VISIT_NOT_ELIGIBLE');
              if (record.petId && !visit.petIds?.some((pet) => String(pet) === record.petId))
                fail('VALIDATION_FAILED', 422);
              const existing = await col('cases').countDocuments(
                { bookingId: visit.bookingId, visitId: record.visitId, kind: 'INCIDENT' },
                { session, maxTimeMS: 2000 }
              );
              if (existing >= 100) fail('INCIDENT_REVIEW_BUDGET_EXCEEDED');
              for (const photo of record.evidenceRefs) {
                if (!/^[a-f0-9]{64}$/.test(photo.mediaId)) fail('EVIDENCE_NOT_READY');
                const onVisit =
                  (visit.evidenceRefs ?? []).some((ref) => ref.mediaId === photo.mediaId) ||
                  (visit.workflowResults ?? []).some((result) =>
                    result.evidence?.some((ref) => ref.mediaId === photo.mediaId)
                  );
                if (!onVisit) {
                  const uploaded = await col('privateimages').findOne(
                    { _id: photo.mediaId, ownerId: oid(actor.userId), state: 'READY' },
                    { session, projection: { contentDigest: 1, byteLength: 1, careVisitId: 1, transferEvidenceRequestId: 1, uploadVisitId: 1 } }
                  );
                  if (
                    !uploaded ||
                    uploaded.careVisitId ||
                    uploaded.transferEvidenceRequestId ||
                    (uploaded.uploadVisitId !== undefined && uploaded.uploadVisitId !== record.visitId) ||
                    !/^[a-f0-9]{64}$/.test(uploaded.contentDigest ?? '') ||
                    !Number.isSafeInteger(uploaded.byteLength) ||
                    uploaded.byteLength < 1 ||
                    uploaded.byteLength > 5 * 1024 * 1024
                  )
                    fail('EVIDENCE_NOT_READY');
                  if (uploaded.uploadVisitId === undefined) {
                    // Generic uploads keep their existing quota. Bind the image when
                    // the first incident is saved, in the same transaction as the case.
                    const bound = await col('privateimages').updateOne(
                      { _id: photo.mediaId, ownerId: oid(actor.userId), state: 'READY',
                        uploadVisitId: { $exists: false }, careVisitId: { $exists: false },
                        transferEvidenceRequestId: { $exists: false } },
                      { $set: { uploadVisitId: record.visitId } },
                      { session }
                    );
                    if (!bound.matchedCount) fail('EVIDENCE_NOT_READY');
                  }
                }
              }
              const _id = new Types.ObjectId(),
                row = {
                  ...record,
                  _id,
                  id: String(_id),
                  code: incidentCode(String(_id)),
                  bookingId: visit.bookingId,
                  // Existing case holds remain pending until an explicit Admin no-impact closure.
                  financialHold: true,
                  workflowIncidentVersion: 1
                };
              delete row.actorId;
              delete row.idempotencyKey;
              await holds.change({
                booking: visit.booking,
                actorId: actor.userId,
                reference: String(_id),
                lockType: 'CASE',
                session
              });
              const guarded = await col('visits').updateOne(
                { _id: visit._id, version: visit.version, state: visit.state },
                { $inc: { version: 1 }, $set: { incidentOpen: true } },
                { session }
              );
              if (!guarded.matchedCount) fail('VERSION_CONFLICT');
              await col('cases').insertOne(row, { session });
              return view(row);
            },
            async addIncidentAction({ caseId, expectedVersion, nextState, note, actorId, actorRole, recordedAt }) {
              await guard(actor, session);
              const current = await col('cases').findOne(
                { _id: oid(caseId), kind: 'INCIDENT', version: expectedVersion },
                { session }
              );
              if (!current || (current.timeline ?? []).length >= 100) fail('VERSION_CONFLICT');
              const row = await col('cases').findOneAndUpdate(
                { _id: current._id, version: expectedVersion },
                {
                  $set: { state: nextState, updatedAt: recordedAt },
                  $inc: { version: 1 },
                  $push: {
                    timeline: {
                      type: 'STAFF_ACTION',
                      note,
                      occurredAt: recordedAt,
                      actorId,
                      actorRole
                    }
                  }
                },
                { session, returnDocument: 'after' }
              );
              if (!row) fail('VERSION_CONFLICT');
              return view(row);
            },
            async proposeSitterSuspension({ caseId, code, visit, sitterId, expectedVersion, nextState, reason, actorId, actorRole, recordedAt }) {
              await guard(actor, session);
              const current = await col('cases').findOne(
                { _id: oid(caseId), kind: 'INCIDENT', version: expectedVersion },
                { session }
              );
              if (!current || (current.timeline ?? []).length >= 100) fail('VERSION_CONFLICT');
              if (current.suspensionProposal) fail('SUSPENSION_ALREADY_PROPOSED');
              const sitter = /^[a-f0-9]{24}$/i.test(sitterId)
                ? await col('users').findOne({ _id: oid(sitterId) }, { session, projection: { displayName: 1 }, maxTimeMS: 2000 })
                : null;
              const application = /^[a-f0-9]{24}$/i.test(sitterId)
                ? await col('sitterapplications').findOne(
                    { provisionedUserId: oid(sitterId), state: 'APPROVED' },
                    { session, sort: { updatedAt: -1, _id: -1 }, projection: { _id: 1 }, maxTimeMS: 2000 }
                  )
                : null;
              const sitterName = sitter?.displayName ?? null;
              const applicationId = application ? String(application._id) : null;
              const suspensionProposal = {
                sitterId,
                sitterName,
                applicationId,
                proposedBy: actorId,
                proposedAt: recordedAt,
                ...(reason ? { reason } : {})
              };
              const timelineNote = `Đề xuất Admin tạm ngưng người chăm sóc ${sitterName || sitterId}${reason ? `: ${reason}` : ''}.`;
              const row = await col('cases').findOneAndUpdate(
                { _id: current._id, version: expectedVersion },
                {
                  $set: { state: nextState, suspensionProposal, updatedAt: recordedAt },
                  $inc: { version: 1 },
                  $push: {
                    timeline: {
                      type: 'SUSPENSION_PROPOSED',
                      note: timelineNote,
                      occurredAt: recordedAt,
                      actorId,
                      actorRole
                    }
                  }
                },
                { session, returnDocument: 'after' }
              );
              if (!row) fail('VERSION_CONFLICT');
              await col('employeescheduleevents').insertOne(
                {
                  type: 'IncidentSuspensionProposed',
                  actorId,
                  visitId: String(visit._id),
                  at: new Date(clock()),
                  detail: { caseId, code, sitterId, sitterName, applicationId, ...(reason ? { reason } : {}) }
                },
                { session }
              );
              const admins = await col('users')
                .find(
                  { state: 'ACTIVE', roles: 'ADMIN', synthetic: { $ne: true } },
                  { session, projection: { _id: 1 }, maxTimeMS: 2000 }
                )
                .limit(101)
                .toArray();
              const deepLink = applicationId ? `/admin/sitter-applications/${applicationId}` : '/admin/sitter-applications';
              const adminMsg = `Nhân viên đề xuất tạm ngưng người chăm sóc ${sitterName || sitterId} từ sự cố ${code}.${reason ? ' Lý do: ' + reason : ''}`;
              for (const admin of admins) {
                await col('notifications').updateOne(
                  { _id: workflowHash(['INCIDENT_SUSPENSION_PROPOSED', caseId, String(admin._id)]) },
                  {
                    $setOnInsert: {
                      recipientId: String(admin._id),
                      role: 'ADMIN',
                      eventType: 'IncidentSuspensionProposed',
                      title: 'Đề xuất tạm ngưng người chăm sóc',
                      message: adminMsg,
                      deepLink,
                      createdAt: new Date(clock()),
                      readAt: null
                    }
                  },
                  { upsert: true, session }
                );
              }
              return view(row);
            },
            async proposeIncidentRefund({ caseId, code, incident, resolution, proposal, expectedVersion, actorId }) {
              await guard(actor, session);
              const visit = await loadVisit(actor, incident.visitId, session);
              await holds.change({
                booking: visit.booking,
                actorId,
                reference: caseId,
                release: false,
                lockType: 'CASE',
                session
              });
              const current = await col('cases').findOne(
                { _id: oid(caseId), kind: 'INCIDENT', version: expectedVersion },
                { session }
              );
              if (!current || (current.timeline ?? []).length >= 100) fail('VERSION_CONFLICT');
              const amountLabel = `${new Intl.NumberFormat('vi-VN').format(proposal.amountVnd)} đ`;
              const row = await col('cases').findOneAndUpdate(
                { _id: current._id, version: expectedVersion },
                {
                  $set: {
                    code: current.code ?? code,
                    state: 'UNDER_REVIEW',
                    version: expectedVersion + 1,
                    resolution,
                    proposal,
                    financialHold: true,
                    privateStaffNotes: resolution.staffNotes,
                    updatedAt: resolution.recordedAt
                  },
                  $push: {
                    timeline: {
                      type: 'INCIDENT_REFUND_PROPOSED',
                      note: `Đề xuất hoàn ${amountLabel} gửi Admin duyệt. Lý do: ${proposal.reason}`,
                      occurredAt: resolution.recordedAt,
                      actorId,
                      actorRole: actor.roles[0]
                    }
                  }
                },
                { session, returnDocument: 'after' }
              );
              if (!row) fail('VERSION_CONFLICT');
              await col('employeescheduleevents').insertOne(
                {
                  type: 'IncidentRefundProposed',
                  actorId,
                  visitId: incident.visitId,
                  at: new Date(clock()),
                  detail: { caseId, code, amountVnd: proposal.amountVnd }
                },
                { session }
              );
              const admins = await col('users')
                .find(
                  { state: 'ACTIVE', roles: 'ADMIN', synthetic: { $ne: true } },
                  { session, projection: { _id: 1 }, maxTimeMS: 2000 }
                )
                .limit(101)
                .toArray();
              for (const admin of admins) {
                await col('notifications').updateOne(
                  { _id: workflowHash(['INCIDENT_REFUND_PROPOSED', caseId, expectedVersion + 1, String(admin._id)]) },
                  {
                    $setOnInsert: {
                      recipientId: String(admin._id),
                      role: 'ADMIN',
                      eventType: 'IncidentRefundProposed',
                      title: 'Có khoản đề xuất cần duyệt',
                      message: `Sự cố ${code} có đề xuất hoàn ${amountLabel} đang chờ quản trị viên quyết định.`,
                      deepLink: `/admin/refunds?complaint=${encodeURIComponent(caseId)}`,
                      createdAt: new Date(clock()),
                      readAt: null
                    }
                  },
                  { upsert: true, session }
                );
              }
              return view(row);
            },
            async resolveIncident({ caseId, incident, resolution, expectedVersion }) {
              await guard(actor, session);
              const visit = await loadVisit(actor, incident.visitId, session);
              if (resolution.financialDecision && resolution.financialDecision.decision !== 'NO_FINANCIAL_ACTION')
                fail('FINANCIAL_REVIEW_REQUIRED');
              if (
                resolution.state === 'CLOSED' &&
                (actor.roles[0] !== 'ADMIN' || resolution.financialDecision?.decision !== 'NO_FINANCIAL_ACTION')
              )
                fail('FINANCIAL_REVIEW_REQUIRED');
              await holds.change({
                booking: visit.booking,
                actorId: actor.userId,
                reference: caseId,
                release: resolution.state === 'CLOSED',
                lockType: 'CASE',
                session
              });
              const current = await col('cases').findOne(
                { _id: oid(caseId), kind: 'INCIDENT', version: expectedVersion },
                { session }
              );
              if (!current || (current.timeline ?? []).length >= 100) fail('VERSION_CONFLICT');
              const row = await col('cases').findOneAndUpdate(
                { _id: current._id, version: expectedVersion },
                {
                  $set: {
                    state: resolution.state,
                    version: resolution.version,
                    resolution,
                    financialHold: resolution.state !== 'CLOSED',
                    privateStaffNotes: resolution.staffNotes,
                    updatedAt: resolution.recordedAt,
                    ...(resolution.state === 'RESOLVED' ? { customerResult: resolution.summary, resultDeliveredAt: new Date(resolution.recordedAt) } : {}),
                    ...(resolution.resolvedAt ? { resolvedAt: resolution.resolvedAt } : {}),
                    ...(resolution.closedAt ? { closedAt: resolution.closedAt } : {})
                  },
                  $push: {
                    timeline: {
                      type: 'INCIDENT_RESOLVED',
                      note: resolution.summary,
                      occurredAt: resolution.recordedAt,
                      actorRole: actor.roles[0]
                    }
                  }
                },
                { session, returnDocument: 'after' }
              );
              const open = await col('cases').findOne(
                {
                  bookingId: visit.bookingId,
                  visitId: incident.visitId,
                  kind: 'INCIDENT',
                  state: { $in: ['OPEN', 'UNDER_REVIEW'] }
                },
                { session, projection: { _id: 1 }, maxTimeMS: 2000 }
              );
              const guarded = await col('visits').updateOne(
                { _id: visit._id, version: visit.version },
                { $inc: { version: 1 }, $set: { incidentOpen: !!open } },
                { session }
              );
              if (!guarded.matchedCount) fail('VERSION_CONFLICT');
              return view(row);
            },
            async appendAuditAndOutbox(event) {
              await col('employeescheduleevents').insertOne(
                {
                  type: event.type,
                  actorId: actor.userId,
                  visitId: event.visitId,
                  at: new Date(clock()),
                  detail: event
                },
                { session }
              );
              const users = await col('users')
                .find(
                  { state: 'ACTIVE', roles: { $in: ['STAFF', 'ADMIN'] }, synthetic: { $ne: true } },
                  { session, projection: { _id: 1, roles: 1 }, maxTimeMS: 2000 }
                )
                .limit(101)
                .toArray();
              if (users.length > 100) fail('INCIDENT_UNAVAILABLE', 503);
              const codeText = event.code || incidentCode(event.caseId);
              const typeLabel = INCIDENT_CATEGORY_LABELS[event.category] || 'Khác';
              const eventId = `incident:${event.caseId}:${event.type}`;
              const noticeMeta = {
                caseId: event.caseId,
                code: codeText,
                category: event.category ?? null,
                visitId: event.visitId ?? null
              };
              const staffTitle = event.type === 'IncidentReported'
                ? 'Có báo cáo sự cố mới'
                : event.type === 'IncidentResolved'
                  ? 'Sự cố đã được giải quyết'
                  : 'Cập nhật sự cố chăm sóc';
              const staffMessage = event.type === 'IncidentReported'
                ? `Sự cố ${codeText} (${typeLabel}) vừa được báo cáo. Mở chi tiết để kiểm tra và xử lý.`
                : event.type === 'IncidentResolved'
                  ? `Sự cố ${codeText} đã được cập nhật trạng thái xử lý.`
                  : `Sự cố ${codeText} vừa có cập nhật mới.`;
              for (const user of users)
                await col('notifications').updateOne(
                  { _id: workflowHash(['INCIDENT_EVENT', event, String(user._id)]) },
                  {
                    $setOnInsert: {
                      eventId,
                      recipientId: String(user._id),
                      role: user.roles[0],
                      eventType: event.type,
                      title: staffTitle,
                      message: staffMessage,
                      channel: 'IN_APP',
                      deepLink: `/cases/${event.caseId}`,
                      metadata: noticeMeta,
                      createdAt: new Date(clock()),
                      readAt: null
                    }
                  },
                  { upsert: true, session }
                );
              if (
                (event.type === 'IncidentReported' || (event.type === 'IncidentResolved' && event.state === 'RESOLVED')) &&
                event.visitId &&
                /^[a-f0-9]{24}$/i.test(event.visitId)
              ) {
                const visitDoc = await col('visits').findOne(
                  { _id: oid(event.visitId) },
                  { session, projection: { bookingId: 1, sitterId: 1 } }
                );
                const bookingDoc =
                  visitDoc &&
                  (await col('bookings').findOne(
                    { _id: visitDoc.bookingId },
                    { session, projection: { customerId: 1 } }
                  ));
                const otherRecipients = [];
                if (event.type === 'IncidentReported') {
                  if (bookingDoc?.customerId && String(bookingDoc.customerId) !== actor.userId) {
                    otherRecipients.push({
                      id: String(bookingDoc.customerId),
                      role: 'CUSTOMER',
                      title: 'Có báo cáo sự cố trong buổi chăm sóc',
                      message: `Người chăm sóc vừa báo cáo sự cố ${codeText} (${typeLabel}) cho buổi chăm sóc của thú cưng. Vui lòng xem chi tiết.`
                    });
                  }
                  if (visitDoc?.sitterId && String(visitDoc.sitterId) !== actor.userId) {
                    otherRecipients.push({
                      id: String(visitDoc.sitterId),
                      role: 'PET_SITTER',
                      title: 'Có báo cáo sự cố trong buổi chăm sóc',
                      message: `Khách hàng vừa báo cáo sự cố ${codeText} (${typeLabel}) cho buổi chăm sóc của bạn. Vui lòng xem chi tiết.`
                    });
                  }
                } else {
                  const codeLabel = codeText ? ` ${codeText}` : '';
                  if (bookingDoc?.customerId) {
                    otherRecipients.push({
                      id: String(bookingDoc.customerId),
                      role: 'CUSTOMER',
                      title: 'Sự cố đã được giải quyết',
                      message: `Sự cố${codeLabel} đã được xử lý xong. Vui lòng xem kết quả trong chi tiết sự cố.`
                    });
                  }
                  if (visitDoc?.sitterId) {
                    otherRecipients.push({
                      id: String(visitDoc.sitterId),
                      role: 'PET_SITTER',
                      title: 'Sự cố đã được giải quyết',
                      message: `Sự cố${codeLabel} đã được xử lý xong. Vui lòng xem kết quả trong chi tiết sự cố.`
                    });
                  }
                }
                for (const recipient of otherRecipients) {
                  await col('notifications').updateOne(
                    { _id: workflowHash(['INCIDENT_EVENT', event, recipient.id, recipient.role]) },
                    {
                      $setOnInsert: {
                        eventId,
                        recipientId: recipient.id,
                        role: recipient.role,
                        eventType: event.type,
                        title: recipient.title,
                        message: recipient.message,
                        channel: 'IN_APP',
                        deepLink: `/cases/${event.caseId}`,
                        metadata: noticeMeta,
                        createdAt: new Date(clock()),
                        readAt: null
                      }
                    },
                    { upsert: true, session }
                  );
                }
              }
            }
          };
          return work(tx);
        });
      } catch (error) {
        if (error.code !== 11000 || attempt >= 2) throw error;
      }
    }
  }
  return {
    runIncidentTransaction: run,
    async listIncidents({ actor, filter, limit, cursor }) {
      const staff = actor.roles.some((role) => ['ADMIN', 'STAFF'].includes(role));
      const baseScopeQuery = { kind: 'INCIDENT' };
      const query = {
        kind: 'INCIDENT',
        ...Object.fromEntries(
          ['state', 'category', 'severity', 'urgency'].filter((key) => filter[key]).map((key) => [key, filter[key]])
        )
      };
      if (!filter.state && filter.tab && filter.tab !== 'ALL') {
        query.state = filter.tab === 'RESOLVED' ? { $in: ['RESOLVED', 'CLOSED'] } : filter.tab;
      }
      if (filter.visitId) {
        const visit = await loadVisit(actor, filter.visitId);
        query.bookingId = visit.bookingId;
        query.visitId = filter.visitId;
      }
      const scope = staff
        ? []
        : [
            {
              $lookup: {
                from: 'visits',
                let: { id: { $convert: { input: '$visitId', to: 'objectId', onError: null, onNull: null } } },
                pipeline: [
                  { $match: { $expr: { $eq: ['$_id', '$$id'] } } },
                  { $project: { sitterId: 1, bookingId: 1 } }
                ],
                as: '__visit'
              }
            },
            {
              $lookup: {
                from: 'bookings',
                localField: 'bookingId',
                foreignField: '_id',
                pipeline: [{ $project: { customerId: 1, visitIds: 1 } }],
                as: '__booking'
              }
            },
            {
              $match: {
                $expr: {
                  $and: [
                    { $in: [{ $first: '$__visit._id' }, { $ifNull: [{ $first: '$__booking.visitIds' }, []] }] },
                    {
                      $eq: [
                        actor.roles[0] === 'CUSTOMER'
                          ? { $first: '$__booking.customerId' }
                          : { $first: '$__visit.sitterId' },
                        oid(actor.userId)
                      ]
                    }
                  ]
                }
              }
            },
            { $unset: ['__visit', '__booking'] }
          ];

      const searchStages = [];
      if (filter.search) {
        const expression = { $regex: escapeRegex(filter.search), $options: 'i' };
        const matches = [
          { code: expression },
          { '__searchBooking.bookingCode': expression },
          { '__searchBooking.code': expression },
          { '__searchCustomer.displayName': expression },
          { '__searchSitter.displayName': expression }
        ];
        if (/^[a-f0-9]{4,24}$/iu.test(filter.search)) {
          matches.push({ __bookingIdStr: { $regex: escapeRegex(filter.search) + '$', $options: 'i' } });
          matches.push({ __idStr: { $regex: escapeRegex(filter.search) + '$', $options: 'i' } });
        }
        searchStages.push(
          {
            $lookup: {
              from: 'bookings',
              localField: 'bookingId',
              foreignField: '_id',
              pipeline: [{ $project: { bookingCode: 1, code: 1, customerId: 1 } }],
              as: '__searchBooking'
            }
          },
          {
            $set: {
              __searchCustomerOid: {
                $ifNull: [
                  { $first: '$__searchBooking.customerId' },
                  { $convert: { input: '$customerId', to: 'objectId', onError: null, onNull: null } }
                ]
              },
              __searchSitterOid: { $convert: { input: '$sitterId', to: 'objectId', onError: null, onNull: null } },
              __bookingIdStr: { $convert: { input: '$bookingId', to: 'string', onError: null, onNull: null } },
              __idStr: { $convert: { input: '$_id', to: 'string', onError: null, onNull: null } }
            }
          },
          {
            $lookup: {
              from: 'users',
              localField: '__searchCustomerOid',
              foreignField: '_id',
              pipeline: [{ $project: { displayName: 1 } }],
              as: '__searchCustomer'
            }
          },
          {
            $lookup: {
              from: 'users',
              localField: '__searchSitterOid',
              foreignField: '_id',
              pipeline: [{ $project: { displayName: 1 } }],
              as: '__searchSitter'
            }
          },
          { $match: { $or: matches } },
          {
            $unset: [
              '__searchBooking',
              '__searchCustomerOid',
              '__searchSitterOid',
              '__searchCustomer',
              '__searchSitter',
              '__bookingIdStr',
              '__idStr'
            ]
          }
        );
      }

      const decodedCursor = cursor ? decodeIncidentCursor(cursor) : null;
      const sortAndCursorStages = [
        {
          $set: {
            __resolvedRank: { $cond: [{ $in: ['$state', ['RESOLVED', 'CLOSED']] }, 1, 0] },
            __reportedAt: { $ifNull: ['$createdAt', '$openedAt'] }
          }
        }
      ];
      if (decodedCursor?.legacyId) {
        sortAndCursorStages.push({ $match: { _id: { $lt: decodedCursor.legacyId } } });
      } else if (decodedCursor) {
        sortAndCursorStages.push({
          $match: {
            $or: [
              { __resolvedRank: { $gt: decodedCursor.r } },
              { __resolvedRank: decodedCursor.r, __reportedAt: { $gt: decodedCursor.t } },
              { __resolvedRank: decodedCursor.r, __reportedAt: decodedCursor.t, _id: { $gt: decodedCursor.i } }
            ]
          }
        });
      }
      sortAndCursorStages.push(
        { $sort: { __resolvedRank: 1, __reportedAt: 1, _id: 1 } },
        { $limit: limit + 1 },
        { $unset: ['__resolvedRank', '__reportedAt'] }
      );

      const [rows, countRows] = await Promise.all([
        col('cases')
          .aggregate([{ $match: query }, ...scope, ...searchStages, ...sortAndCursorStages], { maxTimeMS: 5000 })
          .toArray(),
        col('cases')
          .aggregate(
            [{ $match: baseScopeQuery }, ...scope, { $group: { _id: '$state', count: { $sum: 1 } } }],
            { maxTimeMS: 5000 }
          )
          .toArray()
      ]);

      const countMap = new Map(countRows.map(entry => [entry._id, entry.count]));
      const openCount = countMap.get('OPEN') ?? 0;
      const underReviewCount = countMap.get('UNDER_REVIEW') ?? 0;
      const resolvedCount = (countMap.get('RESOLVED') ?? 0) + (countMap.get('CLOSED') ?? 0);
      const counts = {
        open: openCount,
        underReview: underReviewCount,
        resolved: resolvedCount,
        all: openCount + underReviewCount + resolvedCount
      };

      const page = rows.slice(0, limit);
      const visitOids = [...new Set(page.map(r => String(r.visitId ?? '')).filter(v => HEX24.test(v)))].map(oid);
      const bookingOids = [...new Set(page.map(r => (r.bookingId ? String(r.bookingId) : '')).filter(v => HEX24.test(v)))].map(oid);
      const [visits, bookings] = await Promise.all([
        visitOids.length
          ? col('visits').find(
              { _id: { $in: visitOids } },
              { projection: { startAt: 1, endAt: 1, bookingId: 1, sitterId: 1, 'snapshots.serviceName': 1 }, maxTimeMS: 3000 }
            ).toArray()
          : [],
        bookingOids.length
          ? col('bookings').find(
              { _id: { $in: bookingOids } },
              { projection: { bookingCode: 1, code: 1, customerId: 1 }, maxTimeMS: 3000 }
            ).toArray()
          : []
      ]);
      const visitMap = new Map(visits.map(v => [String(v._id), v]));
      const bookingMap = new Map(bookings.map(b => [String(b._id), b]));

      const userIdSet = new Set();
      for (const row of page) {
        const visitDoc = visitMap.get(String(row.visitId ?? ''));
        const bookingDoc = bookingMap.get(String(row.bookingId ?? visitDoc?.bookingId ?? ''));
        const cId = String(row.customerId ?? bookingDoc?.customerId ?? '');
        const sId = String(row.sitterId ?? visitDoc?.sitterId ?? '');
        const reportedEvent = Array.isArray(row.timeline)
          ? row.timeline.find(entry => entry?.type === 'INCIDENT_REPORTED')
          : null;
        const rId = String(reportedEvent?.actorId ?? '');
        for (const uid of [cId, sId, rId]) {
          if (HEX24.test(uid)) userIdSet.add(uid);
        }
      }
      const userRows = userIdSet.size
        ? await col('users').find(
            { _id: { $in: [...userIdSet].map(oid) } },
            { projection: { displayName: 1, roles: 1 }, maxTimeMS: 3000 }
          ).toArray()
        : [];
      const userMap = new Map(userRows.map(u => [String(u._id), u]));
      const nowMs = clock();

      const items = page.map(row => {
        const base = view(row);
        const visitDoc = visitMap.get(String(row.visitId ?? ''));
        const bookingIdStr = String(row.bookingId ?? visitDoc?.bookingId ?? '');
        const bookingDoc = bookingMap.get(bookingIdStr);
        const cId = String(row.customerId ?? bookingDoc?.customerId ?? '');
        const sId = String(row.sitterId ?? visitDoc?.sitterId ?? '');
        const reportedEvent = Array.isArray(row.timeline)
          ? row.timeline.find(entry => entry?.type === 'INCIDENT_REPORTED')
          : null;
        const rId = String(reportedEvent?.actorId ?? '');
        const reporterUser = userMap.get(rId);
        const reporterRole = reportedEvent?.actorRole ?? reporterUser?.roles?.[0] ?? null;
        const createdMs = Date.parse(row.createdAt ?? row.openedAt ?? '');
        const isUnresolved = !['RESOLVED', 'CLOSED'].includes(row.state);
        const elapsedMs = Number.isFinite(createdMs) ? Math.max(0, nowMs - createdMs) : 0;
        const openDays = isUnresolved && Number.isFinite(createdMs) ? Math.floor(elapsedMs / DAY_MS) : 0;
        const overdueOver3Days = isUnresolved && Number.isFinite(createdMs) && elapsedMs > 3 * DAY_MS;

        return {
          ...base,
          code: row.code ?? incidentCode(String(row._id)),
          booking: bookingDoc
            ? { id: String(bookingDoc._id), code: bookingDoc.bookingCode ?? bookingDoc.code ?? null }
            : (bookingIdStr ? { id: bookingIdStr, code: null } : null),
          visit: visitDoc
            ? {
                id: String(visitDoc._id),
                startAt: visitDoc.startAt instanceof Date ? visitDoc.startAt.toISOString() : (visitDoc.startAt ?? null),
                endAt: visitDoc.endAt instanceof Date ? visitDoc.endAt.toISOString() : (visitDoc.endAt ?? null),
                serviceName: visitDoc.snapshots?.serviceName ?? null
              }
            : null,
          customer: cId ? { id: cId, displayName: userMap.get(cId)?.displayName ?? null } : null,
          sitter: sId ? { id: sId, displayName: userMap.get(sId)?.displayName ?? null } : null,
          reporter: rId || reporterRole
            ? { id: rId || null, displayName: reporterUser?.displayName ?? null, role: reporterRole }
            : null,
          openDays,
          overdueOver3Days
        };
      });

      return {
        items,
        nextCursor: rows.length > limit ? encodeIncidentCursor(page[limit - 1]) : null,
        counts
      };
    }
  };
}
