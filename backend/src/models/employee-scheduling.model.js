import { Schema } from 'mongoose';
import { ACCESS_NOTE_VIEWED, VISIT_CHANGE_AUDIT_TYPES } from '../constants/access-note-audit.js';

export const dailyTravelIndexes = [
  { key: { dueAt: 1 }, name: 'dueAt_1', partialFilterExpression: { dueAt: { $exists: true } } },
  { key: { expiresAt: 1 }, name: 'expiresAt_1', expireAfterSeconds: 0 }
];

export function employeeSchedulingModels(connection) {
  const options = { strict: 'throw', bufferCommands: false, versionKey: false };
  const availability = new Schema({ _id: String, zone: String, workingWindows: [Schema.Types.Mixed],
    areas: [String], dayOffDates: [String], state: String, version: Number, effectiveFrom: String }, options);
  const revision = new Schema({ sitterId: String, effectiveFrom: String, version: Number,
    workingWindows: [Schema.Types.Mixed] }, options);
  revision.index({ sitterId: 1, effectiveFrom: -1, version: -1 }, { unique: true });
  const command = new Schema({ _id: String, fingerprint: String, result: Schema.Types.Mixed, createdAt: Date }, options);
  const offer = new Schema({ visitId: Schema.Types.ObjectId, sitterId: String, state: String, version: Number,
    offeredAt: Date, deadline: Date, startAt: Date, endAt: Date, serviceName: String, areaCode: String,
    pets: [Schema.Types.Mixed], decidedAt: Date, declineReasonCode: String, declineNote: String,
    originRouteRequired: Boolean, manualOutsideHoursAllowed: Boolean, staffInvitation: Boolean, dispatchRoundKey: String,
    featureSnapshot: { type: Schema.Types.Mixed, select: false } }, options);
  offer.index({ sitterId: 1, _id: -1 });
  offer.index({ visitId: 1, state: 1, deadline: 1 });
  const event = new Schema({ type: String, actorId: String,
    actorRole: { type: String, enum: ['PET_SITTER', 'STAFF', 'ADMIN'] },
    sitterId: String, visitId: String,
    offerId: String, at: Date, detail: Schema.Types.Mixed }, options);
  event.index({ type: 1, sitterId: 1, at: -1 });
  event.index({ type: 1, _id: -1 }, {
    name: 'access_note_audit_page',
    partialFilterExpression: { type: ACCESS_NOTE_VIEWED }
  });
  event.index({ type: 1, _id: -1 }, {
    name: 'visit_change_audit_page',
    partialFilterExpression: { type: { $in: VISIT_CHANGE_AUDIT_TYPES } }
  });
  const proposal = new Schema({ customerId: String, bookingId: String, visitId: String, sitterId: String, previousSitterId: String,
    areaCode: String, previousAreaCode: String, areaLabel: String,
    slots: [Schema.Types.Mixed], availabilityVersion: Number, visitVersion: Number, state: String, version: Number,
    expiresAt: Date, priceSnapshot: Schema.Types.Mixed, petSnapshots: [Schema.Types.Mixed], paymentState: String,
    paymentRequired: Boolean, createdBy: String, createdAt: Date, confirmedAt: Date, selectedSlot: Schema.Types.Mixed }, options);
  proposal.index({ customerId: 1, createdAt: -1, _id: -1 });
  const travel = new Schema({ _id: String, sitterId: String, state: String, sharing: Boolean,
    sessionId: String, version: Number, updatedAt: Date, observedAt: Date,
    coordinates: [Number], accuracyMeters: Number, expiresAt: Date }, options);
  travel.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  const dayOff = new Schema({
    sitterId: { type: String, required: true }, requestedBy: { type: String, required: true },
    startDate: { type: String, required: true }, endDate: { type: String, required: true },
    reason: { type: String, required: true, maxlength: 1000 },
    state: { type: String, required: true, enum: ['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN'] },
    sentAt: { type: Date, required: true }, decidedAt: Date, decidedBy: String,
    staffNote: { type: String, maxlength: 1000 }, version: { type: Number, default: 0 },
    affectedVisitCount: Number, affectedGroomingCount: Number,
    visitImpact: { type: [new Schema({ visitId: { type: String, required: true },
      startAt: Date, endAt: Date, serviceName: String, version: Number }, { _id: false, strict: 'throw' })], default: undefined },
    groomingImpact: [new Schema({ appointmentId: { type: String, required: true },
      petIds: { type: [String], required: true } }, { _id: false, strict: 'throw' })]
  }, options);
  dayOff.index({ sitterId: 1, sentAt: -1, _id: -1 });
  dayOff.index({ state: 1, startDate: 1, _id: 1 });
  dayOff.index({ sitterId: 1, state: 1, startDate: 1, endDate: 1 });
  const plan = new Schema({
    _id: String, token: String, sitterId: Schema.Types.ObjectId, start: Date,
    dueAt: Date, expiresAt: Date, calculatedAt: Date, fingerprint: String,
    stops: { type: [new Schema({ visitId: String, minutes: Number }, { _id: false })], default: undefined }
  }, options);
  for (const { key, ...settings } of dailyTravelIndexes) plan.index(key, settings);
  const definitions = { SitterDayPlan: plan, EmployeeAvailability: availability, EmployeeAvailabilityRevision: revision,
    EmployeeScheduleCommand: command, EmployeeVisitOffer: offer, EmployeeScheduleEvent: event, EmployeeScheduleProposal: proposal,
    EmployeeVisitTravel: travel, EmployeeDayOffRequest: dayOff };
  return Object.fromEntries(Object.entries(definitions).map(([name, schema]) => [name,
    connection.models[name] ?? connection.model(name, schema)]));
}
