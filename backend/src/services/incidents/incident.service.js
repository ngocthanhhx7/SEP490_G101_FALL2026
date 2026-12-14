import { createHash, randomUUID } from 'node:crypto';
import { hasRole } from '../../utils/roles.js';
import { AppError } from '../../utils/app-error.js';
import { workflowTasks } from '../care/workflow-snapshot.service.js';
import { visitInitialNetVnd } from '../booking-proposals/booking-cancellation.service.js';
import { eligibleStaffCancelReasons } from '../../validators/booking-cancellation.validator.js';

export const INCIDENT_STATES = Object.freeze([
  'OPEN',
  'UNDER_REVIEW',
  'RESOLVED',
  'CLOSED'
]);
export const INCIDENT_SEVERITIES = Object.freeze([
  'LOW',
  'MEDIUM',
  'HIGH',
  'CRITICAL'
]);
export const INCIDENT_URGENCIES = Object.freeze([
  'ROUTINE',
  'URGENT',
  'EMERGENCY'
]);
export const INCIDENT_CATEGORIES = Object.freeze([
  'SAFETY',
  'HEALTH_OBSERVATION',
  'MISSING_PET',
  'ACCESS',
  'PROPERTY',
  'BEHAVIOUR',
  'OTHER'
]);
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,128}$/;
const MAX_TEXT = 4000;
const MAX_NOTES = 8000;
const MAX_EVIDENCE = 20;
const MAX_TIMELINE = 100;
const MEDIA_ID = /^[a-f0-9]{64}$/;
const INTERNAL_TIMELINE_TYPES = new Set([
  'STAFF_ACTION',
  'SUSPENSION_PROPOSED',
  'INCIDENT_REFUND_PROPOSED',
  'INCIDENT_REFUND_DECIDED'
]);
const incidentCode = id => {
  const clean = String(id ?? '').replaceAll('-', '').toUpperCase();
  return 'SC-' + (clean.length > 12 ? clean.slice(-12) : clean);
};
const fail = (status, code, message, details = {}) => {
  throw new AppError(status, code, message, details);
};
const invalid = (field, message = 'Incident request is invalid', messageCode) =>
  fail(
    422,
    'VALIDATION_FAILED',
    message,
    {
      ...(field ? { fieldErrors: { [field]: message } } : {}),
      ...(messageCode ? { messageCode } : {})
    }
  );

function nowValue(clock) {
  const value = clock();
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime()))
    throw new TypeError('clock must return a valid date');
  return date.getTime();
}
function active(actor, clock) {
  if (
    !actor ||
    actor.state !== 'ACTIVE' ||
    actor.synthetic === true ||
    typeof actor.userId !== 'string' ||
    !ID.test(actor.userId) ||
    !Array.isArray(actor.roles) ||
    actor.roles.length === 0 ||
    actor.roles.some(
      (role) => !['CUSTOMER', 'PET_SITTER', 'STAFF', 'ADMIN'].includes(role)
    ) ||
    !Number.isFinite(actor.expiresAt) ||
    actor.expiresAt <= nowValue(clock)
  ) {
    fail(401, 'UNAUTHENTICATED', 'Authentication required');
  }
}
function operational(actor) {
  return hasRole(actor?.roles, 'STAFF');
}
function identifier(value, field = 'id') {
  if (typeof value !== 'string' || !ID.test(value))
    invalid(field, `${field} is invalid`);
  return value;
}
function version(value) {
  if (!Number.isSafeInteger(value) || value < 0)
    invalid('expectedVersion', 'A nonnegative version is required');
  return value;
}
function idempotency(value) {
  if (typeof value !== 'string' || !IDEMPOTENCY_KEY.test(value))
    invalid('idempotencyKey', 'An idempotency key is required');
  return value;
}
function text(value, field, max = MAX_TEXT, optional = false) {
  if ((value === undefined || value === null) && optional) return null;
  if (
    typeof value !== 'string' ||
    value.length > max ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value)
  )
    invalid(field, `${field} is invalid`);
  const normalized = value.trim();
  if (!normalized && !optional) invalid(field, 'This field is required.', 'MSG01');
  return normalized || null;
}
function enumValue(value, values, field, fallback) {
  const result =
    value === undefined || value === null || value === '' ? fallback : value;
  if (result === null && fallback === null) return null;
  if (!values.includes(result)) invalid(field, `${field} is invalid`);
  return result;
}
function instant(value, field, { optional = false, now } = {}) {
  if (value === undefined || value === null || value === '') {
    if (optional) return null;
    invalid(field, `${field} is required`);
  }
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)))
    invalid(field, `${field} is invalid`);
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) invalid(field, `${field} is invalid`);
  if (now !== undefined && date.getTime() > now + 5 * 60 * 1000)
    invalid(field, `${field} cannot be in the future`);
  return date.toISOString();
}
function payloadHash(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
function idOf(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') return value;
  if (typeof value.toHexString === 'function') return value.toHexString();
  return value.id ?? value._id?.toString?.() ?? value._id ?? null;
}
function visitIdOf(value) {
  return idOf(value?.visitId ?? value?.visit?.id ?? value?.visit?._id);
}
function customerIdOf(value) {
  return idOf(
    value?.customerId ?? value?.booking?.customerId ?? value?.visit?.customerId
  );
}
function sitterIdOf(value) {
  return idOf(
    value?.sitterId ?? value?.assignment?.sitterId ?? value?.visit?.sitterId
  );
}
function state(value) {
  return INCIDENT_STATES.includes(value) ? value : null;
}
function safeId(value, field) {
  const id = idOf(value);
  return id && ID.test(id) ? id : field ? null : undefined;
}
function normalizeEvidence(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_EVIDENCE)
    invalid('evidenceRefs', 'At most 20 evidence references are allowed');
  return value.map((item, index) => {
    if (typeof item === 'string')
      return { mediaId: identifier(item, `evidenceRefs.${index}`) };
    if (!item || typeof item !== 'object' || Array.isArray(item))
      invalid(`evidenceRefs.${index}`);
    const mediaId = identifier(
      item.mediaId ?? item.id,
      `evidenceRefs.${index}.mediaId`
    );
    const kind =
      item.kind === undefined
        ? 'INCIDENT'
        : text(item.kind, `evidenceRefs.${index}.kind`, 40);
    const caption = text(
      item.caption,
      `evidenceRefs.${index}.caption`,
      500,
      true
    );
    return { mediaId, kind, caption };
  });
}
function normalizeTimeline(value, clock) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_TIMELINE) invalid('timeline');
  const now = nowValue(clock);
  return value.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item))
      invalid(`timeline.${index}`);
    return {
      type: text(item.type, `timeline.${index}.type`, 80),
      note: text(item.note ?? item.description, `timeline.${index}.note`, 1000),
      occurredAt: instant(item.occurredAt, `timeline.${index}.occurredAt`, {
        now
      })
    };
  });
}
function normalizeIncident(input = {}, clock) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    invalid('incident');
  const severity = enumValue(
    input.severity,
    INCIDENT_SEVERITIES,
    'severity',
    null
  );
  const urgency = enumValue(input.urgency, INCIDENT_URGENCIES, 'urgency', null);
  if (!severity && !urgency)
    invalid('urgency', 'severity or urgency is required');
  const description = text(
    input.description ?? input.summary ?? input.details,
    'description'
  );
  return {
    category: enumValue(
      input.category ?? input.type,
      INCIDENT_CATEGORIES,
      'category',
      'OTHER'
    ),
    severity:
      severity ||
      (urgency === 'EMERGENCY'
        ? 'CRITICAL'
        : urgency === 'URGENT'
          ? 'HIGH'
          : 'MEDIUM'),
    urgency:
      urgency ||
      (severity === 'CRITICAL'
        ? 'EMERGENCY'
        : severity === 'HIGH'
          ? 'URGENT'
          : 'ROUTINE'),
    description,
    observedAt: instant(input.observedAt, 'observedAt', {
      optional: true,
      now: nowValue(clock)
    }),
    immediateAction: text(input.immediateAction, 'immediateAction', 2000, true),
    contactPreference: enumValue(
      input.contactPreference,
      ['STAFF_REVIEW', 'CALL_CUSTOMER', 'CONTACT_VET', 'EMERGENCY_SERVICES'],
      'contactPreference',
      'STAFF_REVIEW'
    ),
    evidenceRefs: normalizeEvidence(input.evidenceRefs ?? input.photoRefs),
    timeline: normalizeTimeline(input.timeline, clock),
    petId:
      input.petId === undefined || input.petId === null || input.petId === ''
        ? null
        : identifier(input.petId, 'petId')
  };
}
function normalizeProposalEvidence(value = []) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_EVIDENCE) {
    invalid('evidenceRefs', 'At most 20 evidence references are allowed');
  }
  const seen = new Set();
  return value.map(item => {
    const mediaId = typeof item === 'string' ? item : item?.mediaId ?? item?.id;
    if (typeof mediaId !== 'string' || !MEDIA_ID.test(mediaId) || seen.has(mediaId)) {
      invalid('evidenceRefs', 'Evidence ID is invalid or duplicated');
    }
    seen.add(mediaId);
    return { mediaId, kind: 'INCIDENT_PROPOSAL', caption: null };
  });
}

function normalizeResolutionProposal(input, chargeVisit) {
  if (input.proposal === undefined || input.proposal === null) {
    if (chargeVisit === false) {
      invalid('reason', 'This field is required.', 'MSG01');
    }
    return null;
  }
  const raw = input.proposal;
  if (typeof raw !== 'object' || Array.isArray(raw)
    || Object.keys(raw).some(key => !['amountVnd', 'reason', 'evidenceRefs'].includes(key))) {
    invalid('proposal');
  }
  let extraAmountVnd = 0;
  if (raw.amountVnd !== undefined && raw.amountVnd !== null) {
    if (!Number.isSafeInteger(raw.amountVnd) || raw.amountVnd < 0) {
      invalid('amountVnd', 'Amount must be a whole number of VND');
    }
    extraAmountVnd = raw.amountVnd;
  }
  if (chargeVisit !== false && extraAmountVnd < 1) {
    invalid('amountVnd', 'Amount must be a whole number of VND');
  }
  const reason = text(raw.reason, 'reason', MAX_TEXT, false);
  const evidenceRefs = normalizeProposalEvidence(raw.evidenceRefs);
  return { extraAmountVnd, reason, evidenceRefs };
}

function normalizeResolution(input = {}, actor, clock) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    invalid('resolution');
  const targetState = enumValue(
    input.targetState ?? input.state,
    ['UNDER_REVIEW', 'RESOLVED', 'CLOSED'],
    'targetState',
    'RESOLVED'
  );
  let chargeVisit = null;
  if (input.chargeVisit !== undefined && input.chargeVisit !== null) {
    if (typeof input.chargeVisit !== 'boolean') invalid('chargeVisit');
    chargeVisit = input.chargeVisit;
  }
  const proposal = normalizeResolutionProposal(input, chargeVisit);
  return {
    targetState,
    summary: text(input.customerResult ?? input.summary ?? input.resolution, 'summary'),
    actionsTaken: text(input.actionsTaken, 'actionsTaken', 4000, true),
    customerContacted:
      input.customerContacted === undefined ? false : input.customerContacted,
    veterinaryContacted:
      input.veterinaryContacted === undefined
        ? false
        : input.veterinaryContacted,
    followUp: text(input.followUp, 'followUp', 2000, true),
    staffNotes: operational(actor)
      ? text(input.staffNotes, 'staffNotes', MAX_NOTES, true)
      : null,
    chargeVisit,
    proposal,
    financialDecision:
      input.financialDecision === undefined || input.financialDecision === null
        ? null
        : normalizeFinancialDecision(input.financialDecision),
    recordedAt: new Date(nowValue(clock)).toISOString()
  };
}
function normalizeFinancialDecision(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    invalid('financialDecision');
  const decision = enumValue(
    value.decision,
    ['HOLD_REVIEW', 'RELEASE_HOLD', 'ADJUSTMENT_REVIEW', 'NO_FINANCIAL_ACTION'],
    'financialDecision.decision',
    null
  );
  const reason = text(value.reason, 'financialDecision.reason', 2000);
  return {
    decision,
    reason,
    reference:
      value.reference === undefined
        ? null
        : identifier(value.reference, 'financialDecision.reference')
  };
}
function safeEvidence(value, allowReadUrl = false) {
  if (!value || typeof value !== 'object') return null;
  const mediaId = safeId(value.mediaId ?? value.id, 'mediaId');
  if (!mediaId) return null;
  const result = {
    mediaId,
    kind: value.kind || 'INCIDENT',
    caption:
      typeof value.caption === 'string' ? value.caption.slice(0, 500) : null,
    recordedAt: value.recordedAt || value.createdAt || null
  };
  if (allowReadUrl && typeof value.readUrl === 'string') {
    result.readUrl = value.readUrl;
    result.readUrlExpiresAt = value.readUrlExpiresAt || value.expiresAt || null;
  }
  return result;
}
function safeTimeline(value, { operationalActor = false, resolvedVisible = false } = {}) {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, MAX_TIMELINE)
    .filter((item) => {
      if (!item || typeof item !== 'object') return false;
      if (operationalActor) return true;
      const type = typeof item.type === 'string' ? item.type : 'INCIDENT_UPDATE';
      if (INTERNAL_TIMELINE_TYPES.has(type)) return false;
      if (type === 'INCIDENT_RESOLVED' && !resolvedVisible) return false;
      return true;
    })
    .map((item) => ({
      type: typeof item.type === 'string' ? item.type : 'INCIDENT_UPDATE',
      note:
        typeof item.note === 'string'
          ? item.note.slice(0, 1000)
          : typeof item.description === 'string'
            ? item.description.slice(0, 1000)
            : '',
      occurredAt: item.occurredAt || item.recordedAt || null,
      actorRole: ['CUSTOMER', 'PET_SITTER', 'STAFF', 'ADMIN'].includes(
        item.actorRole
      )
        ? item.actorRole
        : undefined
    }));
}
function workflowPhoto(visit, mediaId) {
  const result = visit.workflowResults?.find(row => row.evidence?.some(ref => ref.mediaId === mediaId));
  if (!result) return null;
  const task = workflowTasks(visit.snapshots?.workflow, visit.snapshots?.pets, visit.location)
    .find(row => row.taskKey === result.taskKey);
  return { photo: result.evidence.find(ref => ref.mediaId === mediaId), task };
}
function customerMaySeeEvidence(visit, ref) {
  const workflow = workflowPhoto(visit, ref.mediaId);
  return !workflow || workflow.task?.step.customerVisible === true;
}
function safeCase(record, actor, visit, extras = {}) {
  if (!record || typeof record !== 'object') return null;
  const id = safeId(record.id ?? record._id, 'id');
  const isOp = operational(actor);
  const isCustomer = !isOp && (visit ? customerIdOf(visit) === actor.userId : hasRole(actor.roles, 'CUSTOMER'));
  const proposalPending = record.proposal?.status === 'PENDING';
  const resolvedVisible = ['RESOLVED', 'CLOSED'].includes(record.state) && !proposalPending;
  const deliveredResult = record.customerResult ?? record.resolution?.summary ?? null;
  const approvedAmountVnd = (isOp || isCustomer)
    && resolvedVisible
    && record.moneyDecision?.outcome !== 'REJECT'
    && Number.isSafeInteger(record.moneyDecision?.amountVnd)
    ? record.moneyDecision.amountVnd
    : null;
  const publicResolution = resolvedVisible && (deliveredResult || record.resolution)
    ? {
        targetState: state(record.state),
        summary: typeof deliveredResult === 'string' ? deliveredResult : '',
        recordedAt: record.resolvedAt || record.resolution?.recordedAt || null,
        final: record.resolution?.final === true
      }
    : null;
  const result = {
    id,
    code: record.code ?? (id ? incidentCode(id) : null),
    visitId: safeId(record.visitId ?? record.visit?._id, 'visitId'),
    kind: record.kind === 'INCIDENT' ? 'INCIDENT' : null,
    state: state(record.state),
    version: Number.isSafeInteger(record.version) ? record.version : 0,
    category: INCIDENT_CATEGORIES.includes(record.category ?? record.type)
      ? (record.category ?? record.type)
      : 'OTHER',
    severity: INCIDENT_SEVERITIES.includes(record.severity)
      ? record.severity
      : null,
    urgency: INCIDENT_URGENCIES.includes(record.urgency)
      ? record.urgency
      : null,
    petId: safeId(record.petId, 'petId'),
    description:
      typeof record.description === 'string' ? record.description : '',
    immediateAction:
      typeof record.immediateAction === 'string'
        ? record.immediateAction
        : null,
    contactPreference: record.contactPreference || 'STAFF_REVIEW',
    evidenceRefs: Array.isArray(record.evidenceRefs)
      ? record.evidenceRefs
          .filter(ref => isOp || !isCustomer
            || (visit && ref && customerMaySeeEvidence(visit, ref)))
          .map((item) => safeEvidence(item, false))
          .filter(Boolean)
      : [],
    timeline: safeTimeline(record.timeline, { operationalActor: isOp, resolvedVisible }),
    createdAt: record.createdAt || record.openedAt || null,
    updatedAt: record.updatedAt || null,
    customerResult: isOp
      ? (deliveredResult ?? record.proposal?.customerResult ?? null)
      : (resolvedVisible ? deliveredResult : null),
    approvedAmountVnd,
    resolution: isOp
      ? (record.resolution
          ? {
              targetState:
                record.resolution.targetState || record.resolution.state || null,
              summary:
                typeof record.resolution.summary === 'string'
                  ? record.resolution.summary
                  : '',
              actionsTaken:
                typeof record.resolution.actionsTaken === 'string'
                  ? record.resolution.actionsTaken
                  : null,
              followUp:
                typeof record.resolution.followUp === 'string'
                  ? record.resolution.followUp
                  : null,
              customerContacted: record.resolution.customerContacted === true,
              veterinaryContacted: record.resolution.veterinaryContacted === true,
              recordedAt: record.resolution.recordedAt || null,
              final: record.resolution.final === true
            }
          : null)
      : publicResolution,
    financialHold:
      isOp && record.financialHold
        ? {
            state: record.financialHold.state || 'PENDING_REVIEW',
            reference: safeId(record.financialHold.reference)
          }
        : null
  };
  if (extras.reporter !== undefined) result.reporter = extras.reporter;
  else if (record.reporter !== undefined) result.reporter = record.reporter;
  if (operational(actor)) {
    result.involvedActorRefs = Array.isArray(record.involvedActorRefs)
      ? record.involvedActorRefs.map(safeId).filter(Boolean)
      : [];
    result.staffNotes =
      typeof record.privateStaffNotes === 'string'
        ? record.privateStaffNotes
        : typeof record.staffNotes === 'string'
          ? record.staffNotes
          : null;
    if (record.suspensionProposal) {
      result.suspensionProposal = {
        sitterId: safeId(record.suspensionProposal.sitterId, 'sitterId'),
        sitterName: record.suspensionProposal.sitterName ?? null,
        applicationId: safeId(record.suspensionProposal.applicationId, 'applicationId'),
        proposedBy: safeId(record.suspensionProposal.proposedBy, 'proposedBy'),
        proposedAt: record.suspensionProposal.proposedAt ?? null,
        reason: record.suspensionProposal.reason ?? null
      };
    } else {
      result.suspensionProposal = null;
    }
    if (record.proposal) {
      result.proposal = {
        status: record.proposal.status ?? 'PENDING',
        amountVnd: record.proposal.amountVnd ?? 0,
        waiveVisitCharge: record.proposal.waiveVisitCharge === true,
        waivedVisitAmountVnd: record.proposal.waivedVisitAmountVnd ?? 0,
        extraAmountVnd: record.proposal.extraAmountVnd ?? 0,
        reason: record.proposal.reason ?? null,
        customerResult: record.proposal.customerResult ?? null,
        createdAt: record.proposal.createdAt ?? null,
        createdBy: safeId(record.proposal.createdBy, 'createdBy'),
        ...(extras.proposerName !== undefined ? { createdByName: extras.proposerName } : {}),
        evidenceRefs: Array.isArray(record.proposal.evidenceRefs)
          ? record.proposal.evidenceRefs.map(item => safeEvidence(item, false)).filter(Boolean)
          : []
      };
    } else {
      result.proposal = null;
    }
    if (record.moneyDecision) {
      result.moneyDecision = { ...record.moneyDecision };
    } else {
      result.moneyDecision = null;
    }
    if (extras.sitter !== undefined) result.sitter = extras.sitter;
    else if (record.sitter !== undefined) result.sitter = record.sitter;
    if (extras.customer !== undefined) result.customer = extras.customer;
    else if (record.customer !== undefined) result.customer = record.customer;
    if (extras.booking !== undefined) result.booking = extras.booking;
    else if (record.booking !== undefined) result.booking = record.booking;
    if (extras.visit !== undefined) result.visit = extras.visit;
    else if (record.visit !== undefined) result.visit = record.visit;
    if (Number.isSafeInteger(extras.openDays)) result.openDays = extras.openDays;
    else if (Number.isSafeInteger(record.openDays)) result.openDays = record.openDays;
    if (typeof extras.overdueOver3Days === 'boolean') result.overdueOver3Days = extras.overdueOver3Days;
    else if (typeof record.overdueOver3Days === 'boolean') result.overdueOver3Days = record.overdueOver3Days;
    if (extras.canCancelVisit !== undefined) result.canCancelVisit = extras.canCancelVisit;
    if (extras.visitCancelled !== undefined) result.visitCancelled = extras.visitCancelled;
    if (extras.billing !== undefined) result.billing = extras.billing;
    if (extras.visitBilling !== undefined) result.visitBilling = extras.visitBilling;
    if (hasRole(actor.roles, 'ADMIN') && record.financialDecision)
      result.financialDecision = { ...record.financialDecision };
  }
  return result;
}

async function callFirst(tx, methods, ...args) {
  const method = methods.find((name) => typeof tx?.[name] === 'function');
  return method ? tx[method](...args) : undefined;
}
async function existingOperation(tx, identity, hash) {
  const previous =
    typeof tx.getIdempotencyResult === 'function'
      ? await tx.getIdempotencyResult(identity)
      : typeof tx.findOperation === 'function'
        ? await tx.findOperation(identity)
        : null;
  if (!previous) return null;
  const oldHash = previous.payloadHash ?? previous.fingerprint;
  if (oldHash && oldHash !== hash)
    fail(
      409,
      'IDEMPOTENCY_CONFLICT',
      'This idempotency key was used for a different request'
    );
  return previous.result ?? previous;
}
async function saveOperation(tx, identity, hash, result) {
  if (typeof tx.saveIdempotencyResult === 'function')
    await tx.saveIdempotencyResult({ identity, payloadHash: hash, result });
  else if (typeof tx.recordOperation === 'function')
    await tx.recordOperation({
      ...identity,
      idempotencyKey: identity.key,
      fingerprint: hash,
      result
    });
}
function transitions(current, target) {
  return (
    (current === 'OPEN' && target === 'UNDER_REVIEW') ||
    (current === 'OPEN' && target === 'RESOLVED') ||
    (current === 'UNDER_REVIEW' && target === 'UNDER_REVIEW') ||
    (current === 'UNDER_REVIEW' && target === 'RESOLVED') ||
    (current === 'RESOLVED' && target === 'CLOSED') ||
    (current === 'RESOLVED' && target === 'UNDER_REVIEW')
  );
}
function runner(repository, actor, resourceId, work, resourceKind = 'visit') {
  if (resourceKind === 'case' && typeof repository.runForCase === 'function')
    return repository.runForCase(actor, resourceId, work);
  if (
    resourceKind === 'visit' &&
    typeof repository.runForVisitActor === 'function'
  )
    return repository.runForVisitActor(actor, resourceId, work);
  if (typeof repository.runForVisitActor === 'function')
    return repository.runForVisitActor(actor, resourceId, work);
  if (typeof repository.runForCase === 'function')
    return repository.runForCase(actor, resourceId, work);
  if (typeof repository.runIncidentTransaction === 'function')
    return repository.runIncidentTransaction({ actor, resourceId }, work);
  if (typeof repository.runTransaction === 'function')
    return repository.runTransaction({ actor, resourceId }, work);
  throw new TypeError('Incident repository transaction port is required');
}

export function createIncidentService({
  repository,
  billing = null,
  clock = () => new Date(),
  hotline = null,
  readImage
} = {}) {
  if (
    !repository ||
    ![
      'runForVisitActor',
      'runForCase',
      'runIncidentTransaction',
      'runTransaction'
    ].some((name) => typeof repository[name] === 'function')
  ) {
    throw new TypeError('Incident repository transaction port is required');
  }
  if (typeof clock !== 'function')
    throw new TypeError('clock must be a function');
  async function transaction(actor, resourceId, work, resourceKind = 'visit') {
    active(actor, clock);
    identifier(resourceId, 'resourceId');
    try {
      return await runner(repository, actor, resourceId, work, resourceKind);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(
        503,
        'INCIDENT_UNAVAILABLE',
        'Incident service is temporarily unavailable'
      );
    }
  }
  async function getVisit(tx, visitId) {
    const visit = await callFirst(tx, ['getVisit', 'findVisit'], visitId);
    if (
      !visit ||
      (idOf(visit.id ?? visit._id) && idOf(visit.id ?? visit._id) !== visitId)
    )
      fail(404, 'RESOURCE_NOT_FOUND', 'Visit not found');
    return visit;
  }
  function authorizeVisit(actor, visit) {
    const customer = customerIdOf(visit),
      sitter = sitterIdOf(visit);
    if (
      operational(actor) ||
      customer === actor.userId ||
      (hasRole(actor.roles, 'PET_SITTER') && sitter === actor.userId)
    )
      return;
    fail(404, 'RESOURCE_NOT_FOUND', 'Visit not found');
  }
  function authorizeReport(actor, visit) {
    authorizeVisit(actor, visit);
    if (!operational(actor) && !customerIdOf(visit) && !sitterIdOf(visit))
      fail(404, 'RESOURCE_NOT_FOUND', 'Visit not found');
    if (
      hasRole(actor.roles, 'PET_SITTER') &&
      !operational(actor) &&
      sitterIdOf(visit) !== actor.userId
    )
      fail(404, 'RESOURCE_NOT_FOUND', 'Visit not found');
    if (
      hasRole(actor.roles, 'CUSTOMER') &&
      !operational(actor) &&
      customerIdOf(visit) !== actor.userId
    )
      fail(404, 'RESOURCE_NOT_FOUND', 'Visit not found');
  }
  async function report({
    actor,
    visitId,
    idempotencyKey: suppliedKey,
    expectedVersion: suppliedVersion,
    ...input
  } = {}) {
    const key = idempotency(suppliedKey);
    const normalized = normalizeIncident(input, clock);
    const expected =
      suppliedVersion === undefined ? null : version(suppliedVersion);
    const hash = payloadHash({
      visitId,
      expectedVersion: expected,
      incident: normalized
    });
    return transaction(actor, visitId, async (tx) => {
      const visit = await getVisit(tx, visitId);
      authorizeReport(actor, visit);
      const identity = {
        actorRef: actor.userId,
        resourceRef: visitId,
        operation: 'INCIDENT_REPORT',
        key
      };
      const previous = await existingOperation(tx, identity, hash);
      if (previous) return previous;
      if (expected !== null && visit.version !== expected)
        fail(409, 'VERSION_CONFLICT', 'Visit changed; reload before reporting');
      if (visit.state === 'CANCELLED')
        fail(
          409,
          'VISIT_NOT_ELIGIBLE',
          'A cancelled visit cannot receive an incident report'
        );
      const now = new Date(nowValue(clock)).toISOString();
      const record = {
        id: randomUUID(),
        kind: 'INCIDENT',
        visitId,
        customerId: customerIdOf(visit),
        sitterId: sitterIdOf(visit),
        involvedActorRefs: [
          customerIdOf(visit),
          sitterIdOf(visit),
          actor.userId
        ].filter(Boolean),
        ...normalized,
        state: 'OPEN',
        version: 0,
        createdAt: now,
        openedAt: now,
        timeline: [
          {
            type: 'INCIDENT_REPORTED',
            note: normalized.description,
            occurredAt: normalized.observedAt || now,
            actorId: actor.userId,
            actorRole: actor.roles?.[0]
          }
        ],
        // Financial impact is a decision gate. Reporting never creates a charge or releases money.
        financialHold:
          normalized.urgency === 'EMERGENCY' ||
          normalized.severity === 'CRITICAL'
            ? { state: 'PENDING_REVIEW' }
            : null
      };
      const saved = await callFirst(
        tx,
        ['createIncident', 'createCase', 'saveIncident'],
        { ...record, actorId: actor.userId, idempotencyKey: key }
      );
      if (!saved)
        fail(
          503,
          'INCIDENT_UNAVAILABLE',
          'Incident was not acknowledged by the server'
        );
      const savedRecord = {
        ...record,
        ...saved,
        state: saved.state ?? record.state,
        kind: 'INCIDENT',
        visitId,
        version: Number.isSafeInteger(saved.version)
          ? saved.version
          : record.version
      };
      const incident = safeCase(savedRecord, actor, visit);
      const result = {
        id: incident?.id,
        caseId: incident?.id,
        visitId,
        state: incident?.state,
        version: incident?.version,
        incident,
        case: incident
      };
      if (
        !result.incident?.id ||
        result.incident.kind !== 'INCIDENT' ||
        result.incident.visitId !== visitId
      )
        fail(503, 'INCIDENT_UNAVAILABLE', 'Incident response is invalid');
      await callFirst(tx, ['appendAuditAndOutbox'], {
        type: 'IncidentReported',
        actorId: actor.userId,
        caseId: result.incident.id,
        code: result.incident.code,
        category: result.incident.category,
        visitId,
        at: now,
        urgency: normalized.urgency
      });
      await saveOperation(tx, identity, hash, result);
      return result;
    });
  }
  async function list({ actor, query = {} } = {}) {
    active(actor, clock);
    if (!query || typeof query !== 'object' || Array.isArray(query)) invalid();
    const allowed = new Set([
      'visitId',
      'state',
      'tab',
      'category',
      'severity',
      'urgency',
      'search',
      'limit',
      'cursor'
    ]);
    if (Object.keys(query).some((key) => !allowed.has(key))) invalid();
    const visitId =
      query.visitId === undefined ? null : identifier(query.visitId, 'visitId');
    if (!operational(actor) && !visitId) {
      fail(403, 'FORBIDDEN', 'You do not have permission to open this page.');
    }
    const wantedState =
      query.state === undefined
        ? null
        : enumValue(query.state, INCIDENT_STATES, 'state', null);
    const wantedTab =
      query.tab === undefined
        ? null
        : enumValue(query.tab, ['OPEN', 'UNDER_REVIEW', 'RESOLVED', 'ALL'], 'tab', null);
    const category =
      query.category === undefined
        ? null
        : enumValue(query.category, INCIDENT_CATEGORIES, 'category', null);
    const severity =
      query.severity === undefined
        ? null
        : enumValue(query.severity, INCIDENT_SEVERITIES, 'severity', null);
    const urgency =
      query.urgency === undefined
        ? null
        : enumValue(query.urgency, INCIDENT_URGENCIES, 'urgency', null);
    const search =
      query.search === undefined ? null : text(query.search, 'search', 100, true);
    const limit = query.limit === undefined ? 20 : Number(query.limit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      invalid('limit');
    if (
      query.cursor !== undefined &&
      (typeof query.cursor !== 'string' ||
        !/^[A-Za-z0-9_-]{1,512}$/.test(query.cursor))
    )
      invalid('cursor');
    const filter = { visitId, state: wantedState, tab: wantedTab, category, severity, urgency, search };
    let result;
    try {
      result = await (typeof repository.listIncidents === 'function'
        ? repository.listIncidents({
            actor,
            filter,
            limit,
            cursor: query.cursor ?? null,
            projection: 'CASE_SAFE_V1'
          })
        : typeof repository.listCases === 'function'
          ? repository.listCases({
              actor,
              kind: 'INCIDENT',
              filter,
              limit,
              cursor: query.cursor ?? null,
              projection: 'CASE_SAFE_V1'
            })
          : typeof repository.list === 'function'
            ? repository.list({
                actor,
                kind: 'INCIDENT',
                filter,
                limit,
                cursor: query.cursor ?? null
              })
            : null);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(
        503,
        'INCIDENT_UNAVAILABLE',
        'Incident list is temporarily unavailable'
      );
    }
    if (!result)
      fail(
        503,
        'INCIDENT_UNAVAILABLE',
        'Incident list is temporarily unavailable'
      );
    const rows = Array.isArray(result) ? result : result.items;
    if (!Array.isArray(rows) || rows.length > limit)
      fail(503, 'INCIDENT_UNAVAILABLE', 'Incident list response is invalid');
    const items = rows.map((row) => {
      const item = safeCase({ ...row, kind: 'INCIDENT' }, actor);
      const tabMismatch =
        (wantedTab === 'OPEN' && item?.state !== 'OPEN') ||
        (wantedTab === 'UNDER_REVIEW' && item?.state !== 'UNDER_REVIEW') ||
        (wantedTab === 'RESOLVED' && !['RESOLVED', 'CLOSED'].includes(item?.state));
      if (
        !item ||
        item.kind !== 'INCIDENT' ||
        !item.id ||
        !item.visitId ||
        !item.state ||
        (wantedState && item.state !== wantedState) ||
        tabMismatch ||
        (category && item.category !== category) ||
        (severity && item.severity !== severity) ||
        (urgency && item.urgency !== urgency)
      )
        fail(503, 'INCIDENT_UNAVAILABLE', 'Incident list response is invalid');
      if (!operational(actor)) {
        if (row.booking !== undefined) item.booking = row.booking;
        if (row.visit !== undefined) item.visit = row.visit;
        if (row.customer !== undefined) item.customer = row.customer;
        if (row.sitter !== undefined) item.sitter = row.sitter;
        if (row.reporter !== undefined) item.reporter = row.reporter;
        if (Number.isSafeInteger(row.openDays)) item.openDays = row.openDays;
        if (typeof row.overdueOver3Days === 'boolean') item.overdueOver3Days = row.overdueOver3Days;
      }
      return item;
    });
    const nextCursor = result.nextCursor ?? null;
    if (
      nextCursor !== null &&
      (typeof nextCursor !== 'string' ||
        !/^[A-Za-z0-9_-]{1,512}$/.test(nextCursor))
    )
      fail(503, 'INCIDENT_UNAVAILABLE', 'Incident cursor is invalid');
    return {
      items,
      nextCursor,
      ...(result.counts ? { counts: result.counts } : {})
    };
  }
  async function withAuthorizedCase({ actor, caseId, incidentId }, project) {
    const id = identifier(caseId ?? incidentId, 'caseId');
    return transaction(
      actor,
      id,
      async (tx) => {
        const record = await callFirst(
          tx,
          ['getCase', 'getIncident', 'findCase', 'findIncident'],
          id
        );
        if (
          !record ||
          (safeId(record.id ?? record._id) &&
            safeId(record.id ?? record._id) !== id) ||
          record.kind !== 'INCIDENT'
        )
          fail(404, 'RESOURCE_NOT_FOUND', 'Incident not found');
        const visitId = visitIdOf(record);
        if (!visitId)
          fail(503, 'INCIDENT_UNAVAILABLE', 'Incident visit is unavailable');
        const visit = await getVisit(tx, visitId);
        authorizeVisit(actor, visit);
        return project(record, visit, visitId, tx);
      },
      'case'
    );
  }

  async function readBillingSummary(tx, bookingId) {
    if (!billing || !bookingId) return { status: 'UNAVAILABLE', code: 'BILLING_SOURCE_UNAVAILABLE' };
    const basis = await billing.read({ bookingId: String(bookingId), session: tx?.session });
    if (!basis || !['ISSUED', 'EXPECTED'].includes(basis.basis)
      || !Number.isSafeInteger(basis.basisAmountVnd) || basis.basisAmountVnd < 0
      || !Number.isSafeInteger(basis.approvedTotalVnd) || basis.approvedTotalVnd < 0) {
      return { status: 'UNAVAILABLE', code: 'BILLING_SOURCE_UNAVAILABLE' };
    }
    return {
      status: 'AVAILABLE',
      basis: basis.basis,
      basisAmountVnd: basis.basisAmountVnd,
      approvedTotalVnd: basis.approvedTotalVnd,
      remainingVnd: Math.max(0, basis.basisAmountVnd - basis.approvedTotalVnd),
      paidInFull: basis.paidInFull === true
    };
  }

  async function detail(input = {}) {
    return withAuthorizedCase(input, async (record, visit, _visitId, tx) => {
      const extras = {};
      if (operational(input.actor)) {
        const bookingId = idOf(visit.booking?._id ?? visit.bookingId ?? record.bookingId);
        extras.booking = bookingId ? {
          id: bookingId,
          code: visit.booking?.bookingCode ?? visit.booking?.code ?? null
        } : null;
        extras.billing = await readBillingSummary(tx, bookingId);
        const paidPriceVnd = visitInitialNetVnd(visit);
        const alreadyWaived = typeof tx.isVisitAlreadyWaived === 'function'
          ? await tx.isVisitAlreadyWaived({ visit, caseId: idOf(record.id ?? record._id) })
          : visit.state === 'CANCELLED';
        extras.visitBilling = {
          paidPriceVnd,
          alreadyWaived,
          canWaive: !alreadyWaived && paidPriceVnd > 0
        };
        const sitterId = sitterIdOf(visit) ?? safeId(record.sitterId, 'sitterId');
        if (sitterId) {
          const sitterName = typeof tx.getUserName === 'function' ? await tx.getUserName(sitterId) : null;
          extras.sitter = { id: sitterId, displayName: sitterName };
        } else {
          extras.sitter = null;
        }
        const customerId = customerIdOf(visit) ?? safeId(record.customerId, 'customerId');
        if (customerId) {
          const customerName = typeof tx.getUserName === 'function' ? await tx.getUserName(customerId) : null;
          extras.customer = { id: customerId, displayName: customerName };
        } else {
          extras.customer = null;
        }
        extras.visit = {
          id: idOf(visit.id ?? visit._id),
          version: Number.isSafeInteger(visit.version) ? visit.version : 0,
          state: visit.state ?? null,
          startAt: visit.startAt instanceof Date ? visit.startAt.toISOString() : (visit.startAt ?? null),
          endAt: visit.endAt instanceof Date ? visit.endAt.toISOString() : (visit.endAt ?? null),
          checkInAt: visit.checkInAt instanceof Date ? visit.checkInAt.toISOString() : (visit.checkInAt ?? null),
          serviceName: visit.snapshots?.serviceName ?? null
        };
        extras.visitCancelled = visit.state === 'CANCELLED';
        extras.canCancelVisit = eligibleStaffCancelReasons({
          visit,
          booking: visit.booking ?? null,
          incident: record,
          now: nowValue(clock)
        }).length > 0;
        if (record.proposal?.createdBy && typeof tx.getUserName === 'function') {
          extras.proposerName = await tx.getUserName(record.proposal.createdBy);
        }
      }
      const reportedEvent = Array.isArray(record.timeline)
        ? record.timeline.find(entry => entry?.type === 'INCIDENT_REPORTED')
        : null;
      const reporterId = safeId(reportedEvent?.actorId, 'reporterId');
      const reporterRole = ['CUSTOMER', 'PET_SITTER', 'STAFF', 'ADMIN'].includes(reportedEvent?.actorRole)
        ? reportedEvent.actorRole
        : (reporterId && reporterId === sitterIdOf(visit)
            ? 'PET_SITTER'
            : reporterId && reporterId === customerIdOf(visit)
              ? 'CUSTOMER'
              : null);
      if (reporterId || reporterRole) {
        let reporterName = null;
        if (reporterId) {
          if (extras.sitter?.id === reporterId) reporterName = extras.sitter.displayName ?? null;
          else if (extras.customer?.id === reporterId) reporterName = extras.customer.displayName ?? null;
          else if (typeof tx.getUserName === 'function') reporterName = await tx.getUserName(reporterId);
        }
        extras.reporter = {
          id: reporterId || null,
          displayName: reporterName,
          role: reporterRole
        };
      }
      return safeCase(record, input.actor, visit, extras);
    });
  }

  async function evidence({ actor, caseId, mediaId } = {}) {
    if (!/^[a-f0-9]{64}$/.test(mediaId ?? ''))
      fail(404, 'RESOURCE_NOT_FOUND', 'Incident image not found');
    const authorize = await withAuthorizedCase({ actor, caseId }, (record, visit, visitId) => {
      const inReport = record.evidenceRefs?.some(ref => ref.mediaId === mediaId);
      const inProposal = operational(actor) && record.proposal?.evidenceRefs?.some(ref => ref.mediaId === mediaId);
      if (!inReport && !inProposal)
        fail(404, 'RESOURCE_NOT_FOUND', 'Incident image not found');
      if (inProposal) {
        const proposerId = record.proposal?.createdBy;
        return image => Boolean(proposerId && String(image.ownerId) === String(proposerId) && image.state === 'READY');
      }
      const reporter = record.timeline?.find(event => event.type === 'INCIDENT_REPORTED')?.actorId;
      const legacy = visit.evidenceRefs?.find(ref => ref.mediaId === mediaId);
      const { photo, task } = workflowPhoto(visit, mediaId) ?? {};
      return image => {
        if (photo) {
          return Boolean(task && image.careVisitId === visitId && image.careKind === photo.kind
            && String(image.ownerId) === photo.uploadedBy && image.contentDigest === photo.contentDigest
            && (operational(actor) || customerIdOf(visit) !== actor.userId || task.step.customerVisible === true));
        }
        if (legacy) {
          return image.careVisitId === visitId && image.careKind === legacy.kind
            && (!legacy.contentDigest || image.contentDigest === legacy.contentDigest);
        }
        return Boolean(reporter && String(image.ownerId) === String(reporter) && !image.careVisitId
          && !image.transferEvidenceRequestId && (!image.uploadVisitId || image.uploadVisitId === visitId));
      };
    });
    if (!readImage) fail(503, 'PROVIDER_UNAVAILABLE', 'Private media is unavailable');
    return readImage({ actor, id: mediaId, authorize });
  }

  async function addAction({
    actor,
    caseId,
    incidentId,
    expectedVersion: suppliedVersion,
    idempotencyKey: suppliedKey,
    note: rawNote
  } = {}) {
    active(actor, clock);
    if (!operational(actor)) fail(403, 'FORBIDDEN', 'Operational access required');
    const id = identifier(caseId ?? incidentId, 'caseId');
    const expected = version(suppliedVersion);
    const key = idempotency(suppliedKey);
    const note = text(rawNote, 'note', MAX_TEXT, false);
    const hash = payloadHash({ caseId: id, expectedVersion: expected, note });
    return transaction(actor, id, async tx => {
      const current = await callFirst(tx, ['getCase', 'getIncident', 'findCase', 'findIncident'], id);
      if (!current || current.kind !== 'INCIDENT') fail(404, 'RESOURCE_NOT_FOUND', 'Incident not found');
      const visitId = visitIdOf(current);
      const visit = await getVisit(tx, visitId);
      authorizeVisit(actor, visit);
      const identity = { actorRef: actor.userId, resourceRef: id, operation: 'INCIDENT_ACTION', key };
      const previous = await existingOperation(tx, identity, hash);
      if (previous) return previous;
      if (current.version !== expected) fail(409, 'VERSION_CONFLICT', 'Incident changed; reload before continuing');
      if (['RESOLVED', 'CLOSED'].includes(current.state)) {
        fail(409, 'INVALID_STATE', 'Incident is already resolved');
      }
      const now = new Date(nowValue(clock)).toISOString();
      const nextState = current.state === 'OPEN' ? 'UNDER_REVIEW' : current.state;
      const saved = await callFirst(tx, ['addIncidentAction'], {
        caseId: id,
        expectedVersion: expected,
        nextState,
        note,
        actorId: actor.userId,
        actorRole: actor.roles[0],
        recordedAt: now
      });
      if (!saved || saved.version !== expected + 1) {
        fail(503, 'INCIDENT_UNAVAILABLE', 'Action was not acknowledged by the server');
      }
      const result = { ...safeCase(saved, actor, visit), messageCode: 'MSG51' };
      await saveOperation(tx, identity, hash, result);
      return result;
    }, 'case');
  }

  async function proposeSuspension({
    actor,
    caseId,
    incidentId,
    expectedVersion: suppliedVersion,
    idempotencyKey: suppliedKey,
    reason: rawReason
  } = {}) {
    active(actor, clock);
    if (!operational(actor)) fail(403, 'FORBIDDEN', 'Operational access required');
    const id = identifier(caseId ?? incidentId, 'caseId');
    const expected = version(suppliedVersion);
    const key = idempotency(suppliedKey);
    const reason = text(rawReason, 'reason', 1000, true);
    const hash = payloadHash({ caseId: id, expectedVersion: expected, reason });
    return transaction(actor, id, async tx => {
      const current = await callFirst(tx, ['getCase', 'getIncident', 'findCase', 'findIncident'], id);
      if (!current || current.kind !== 'INCIDENT') fail(404, 'RESOURCE_NOT_FOUND', 'Incident not found');
      const visitId = visitIdOf(current);
      const visit = await getVisit(tx, visitId);
      authorizeVisit(actor, visit);
      const identity = { actorRef: actor.userId, resourceRef: id, operation: 'INCIDENT_SUSPENSION_PROPOSAL', key };
      const previous = await existingOperation(tx, identity, hash);
      if (previous) return previous;
      if (current.version !== expected) fail(409, 'VERSION_CONFLICT', 'Incident changed; reload before continuing');
      if (['RESOLVED', 'CLOSED'].includes(current.state)) {
        fail(409, 'INVALID_STATE', 'Resolved incidents cannot propose sitter suspension');
      }
      if (current.suspensionProposal) {
        fail(409, 'SUSPENSION_ALREADY_PROPOSED', 'A suspension proposal has already been sent for this incident');
      }
      const sitterId = sitterIdOf(visit) ?? safeId(current.sitterId, 'sitterId');
      if (!sitterId) fail(409, 'SITTER_NOT_ASSIGNED', 'No pet sitter is assigned to this visit');
      const now = new Date(nowValue(clock)).toISOString();
      const nextState = current.state === 'OPEN' ? 'UNDER_REVIEW' : current.state;
      const saved = await callFirst(tx, ['proposeSitterSuspension'], {
        caseId: id,
        code: current.code ?? incidentCode(id),
        visit,
        sitterId,
        expectedVersion: expected,
        nextState,
        reason,
        actorId: actor.userId,
        actorRole: actor.roles[0],
        recordedAt: now
      });
      if (!saved || saved.version !== expected + 1) {
        fail(503, 'INCIDENT_UNAVAILABLE', 'Suspension proposal was not acknowledged by the server');
      }
      const result = safeCase(saved, actor, visit);
      await saveOperation(tx, identity, hash, result);
      return result;
    }, 'case');
  }
  async function resolve({
    actor,
    caseId,
    incidentId,
    expectedVersion: suppliedVersion,
    idempotencyKey: suppliedKey,
    ...input
  } = {}) {
    active(actor, clock);
    if (!operational(actor))
      fail(403, 'FORBIDDEN', 'Operational access required');
    const id = identifier(caseId ?? incidentId, 'caseId');
    const expected = version(suppliedVersion);
    const key = idempotency(suppliedKey);
    const resolution = normalizeResolution(input, actor, clock);
    if (
      resolution.customerContacted !== true &&
      typeof resolution.customerContacted !== 'boolean'
    )
      invalid('customerContacted');
    if (
      resolution.veterinaryContacted !== true &&
      typeof resolution.veterinaryContacted !== 'boolean'
    )
      invalid('veterinaryContacted');
    if (resolution.financialDecision && !hasRole(actor.roles, 'ADMIN'))
      fail(
        403,
        'FORBIDDEN',
        'Admin approval is required for financial decisions'
      );
    const hash = payloadHash({
      caseId: id,
      expectedVersion: expected,
      // Server receipt time is not client intent; retries must keep the same hash.
      resolution: Object.fromEntries(Object.entries(resolution).filter(([key]) => key !== 'recordedAt'))
    });
    return transaction(
      actor,
      id,
      async (tx) => {
        const current = await callFirst(
          tx,
          ['getCase', 'getIncident', 'findCase', 'findIncident'],
          id
        );
        if (!current || current.kind !== 'INCIDENT')
          fail(404, 'RESOURCE_NOT_FOUND', 'Incident not found');
        const visitId = visitIdOf(current);
        const visit = await getVisit(tx, visitId);
        authorizeVisit(actor, visit);
        const identity = {
          actorRef: actor.userId,
          resourceRef: id,
          operation: 'INCIDENT_RESOLUTION',
          key
        };
        const previous = await existingOperation(tx, identity, hash);
        if (previous) return previous;
        if (current.version !== expected)
          fail(
            409,
            'VERSION_CONFLICT',
            'Incident changed; reload before resolving'
          );
        if (current.proposal?.status === 'PENDING') {
          fail(409, 'INVALID_STATE', 'A refund proposal is already waiting for Admin review');
        }
        const hasMoneyProposal = resolution.chargeVisit === false || Boolean(resolution.proposal);
        if (hasMoneyProposal && (['RESOLVED', 'CLOSED'].includes(current.state) || Boolean(current.moneyDecision))) {
          fail(409, 'INVALID_STATE', 'Resolved incidents cannot accept new refund proposals');
        }
        if (hasMoneyProposal && resolution.targetState === 'CLOSED') {
          fail(409, 'INVALID_STATE', 'Cannot close an incident while proposing a refund');
        }
        if (!transitions(current.state, hasMoneyProposal ? 'UNDER_REVIEW' : resolution.targetState))
          fail(409, 'INVALID_STATE', 'Incident cannot make that transition');
        if (
          !hasMoneyProposal &&
          resolution.targetState === 'CLOSED' &&
          !hasRole(actor.roles, 'ADMIN')
        )
          fail(
            403,
            'FORBIDDEN',
            'Admin final decision is required to close an incident'
          );
        const now = resolution.recordedAt;
        if (hasMoneyProposal) {
          let waivedVisitAmountVnd = 0;
          if (resolution.chargeVisit === false) {
            const alreadyWaived = typeof tx.isVisitAlreadyWaived === 'function'
              ? await tx.isVisitAlreadyWaived({ visit, caseId: id })
              : visit.state === 'CANCELLED';
            if (alreadyWaived) {
              fail(409, 'VISIT_ALREADY_WAIVED', 'This visit price has already been waived or refunded');
            }
            waivedVisitAmountVnd = visitInitialNetVnd(visit);
          }
          const extraAmountVnd = resolution.proposal?.extraAmountVnd ?? 0;
          const totalProposedVnd = waivedVisitAmountVnd + extraAmountVnd;
          if (!Number.isSafeInteger(totalProposedVnd) || totalProposedVnd < 1) {
            invalid('amountVnd', 'Amount must be a whole number of VND');
          }
          const bookingId = idOf(visit.booking?._id ?? visit.bookingId ?? current.bookingId);
          const basis = await readBillingSummary(tx, bookingId);
          if (basis.status !== 'AVAILABLE') {
            fail(503, 'BILLING_SOURCE_UNAVAILABLE', 'An authoritative booking bill source is unavailable');
          }
          if (totalProposedVnd > basis.remainingVnd) {
            fail(422, 'REFUND_CAP_EXCEEDED', 'Amount exceeds the remaining booking bill', {
              messageCode: 'MSG44',
              remainingVnd: basis.remainingVnd
            });
          }
          if (resolution.proposal.evidenceRefs.length && typeof tx.assertStaffEvidence === 'function') {
            await tx.assertStaffEvidence(resolution.proposal.evidenceRefs, actor.userId);
          }
          const proposalDoc = {
            status: 'PENDING',
            amountVnd: totalProposedVnd,
            waiveVisitCharge: resolution.chargeVisit === false,
            waivedVisitAmountVnd,
            extraAmountVnd,
            reason: resolution.proposal.reason,
            evidenceRefs: resolution.proposal.evidenceRefs,
            customerResult: resolution.summary,
            createdAt: new Date(now),
            createdBy: actor.userId
          };
          const record = {
            ...resolution,
            state: 'UNDER_REVIEW',
            targetState: 'UNDER_REVIEW',
            final: false,
            actorId: actor.userId,
            version: expected + 1,
            proposal: proposalDoc
          };
          const saved = await callFirst(
            tx,
            ['proposeIncidentRefund', 'resolveIncident'],
            {
              caseId: id,
              code: current.code ?? incidentCode(id),
              incident: current,
              resolution: record,
              proposal: proposalDoc,
              expectedVersion: expected,
              actorId: actor.userId,
              idempotencyKey: key
            }
          );
          if (!saved || saved.version !== expected + 1) {
            fail(503, 'INCIDENT_UNAVAILABLE', 'Refund proposal was not acknowledged by the server');
          }
          const result = {
            ...safeCase({ ...current, ...saved, id, kind: 'INCIDENT', visitId }, actor, visit),
            messageCode: 'MSG95'
          };
          await saveOperation(tx, identity, hash, result);
          return result;
        }
        const final =
          hasRole(actor.roles, 'ADMIN') && resolution.targetState === 'CLOSED';
        const record = {
          ...resolution,
          state: resolution.targetState,
          final,
          actorId: actor.userId,
          version: expected + 1,
          resolvedAt:
            resolution.targetState === 'RESOLVED' ? now : current.resolvedAt,
          closedAt: resolution.targetState === 'CLOSED' ? now : current.closedAt
        };
        const saved = await callFirst(
          tx,
          ['resolveIncident', 'updateCase', 'saveIncidentResolution'],
          {
            caseId: id,
            incident: current,
            resolution: record,
            expectedVersion: expected,
            actorId: actor.userId,
            idempotencyKey: key
          }
        );
        if (
          !saved ||
          saved.version !== expected + 1 ||
          !state(saved.state || record.state)
        )
          fail(
            503,
            'INCIDENT_UNAVAILABLE',
            'Resolution was not acknowledged by the server'
          );
        const result = {
          ...safeCase(
            {
              ...current,
              ...saved,
              id,
              kind: 'INCIDENT',
              visitId,
              version: saved.version,
              state: saved.state ?? record.state,
              resolution: { ...record, ...(saved.resolution || {}) }
            },
            actor,
            visit
          ),
          ...(record.state === 'RESOLVED' ? { messageCode: 'MSG96' } : {})
        };
        if (!result.id)
          fail(503, 'INCIDENT_UNAVAILABLE', 'Resolution response is invalid');
        await callFirst(tx, ['appendAuditAndOutbox'], {
          type: 'IncidentResolved',
          actorId: actor.userId,
          caseId: id,
          code: current.code ?? incidentCode(id),
          visitId,
          state: result.state,
          at: now,
          final
        });
        await saveOperation(tx, identity, hash, result);
        return result;
      },
      'case'
    );
  }
  function config({ actor } = {}) {
    active(actor, clock);
    return {
      hotline: typeof hotline === 'string' && hotline.trim() ? hotline.trim() : null
    };
  }
  return Object.freeze({
    config,
    report,
    create: report,
    list,
    listIncidents: list,
    detail,
    get: detail,
    evidence,
    addAction,
    proposeSuspension,
    resolve,
    resolveIncident: resolve
  });
}

export { normalizeIncident, safeCase };
