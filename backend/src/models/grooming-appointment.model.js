import { Schema } from 'mongoose';
import {
  GROOMING_APPOINTMENT_STATUSES, GROOMING_BITE_ANSWERS, GROOMING_CANCELLATION_ROLES, GROOMING_DISCOUNT_BLOCK_REASONS, GROOMING_PET_STATUSES,
  GROOMING_SKIN_ANSWERS
} from '../constants/grooming.js';

const oid = Schema.Types.ObjectId;
const money = { type: Number, min: 0, validate: Number.isSafeInteger };
const count = { type: Number, min: 0, validate: Number.isSafeInteger };
const embedded = { _id: false, strict: 'throw' };
const options = { strict: 'throw', bufferCommands: false, versionKey: false };

// Collection names are explicit: renaming a model must never create an empty replacement collection.
export const GROOMING_COLLECTIONS = Object.freeze({
  appointments: 'groomingappointments', counters: 'groomingcounters'
});

// One document per appointment; Grooming Pet (I.3) is embedded so one pet can change through arrayFilters
// while the whole appointment stays one atomic unit.
// Grooming Booking writes: code, customerId, slot, tier, pricing, shop, bookedAt and each pet up to
// finalPriceVnd, slotKeys and status. Check-in, work and payment fields are reserved for later use cases.
function appointmentSchema() {
  const service = new Schema({
    serviceId: { type: oid, required: true }, serviceVersion: count, name: { type: String, required: true, maxlength: 160 },
    durationMinutes: { ...count, required: true }, sizeLabel: { type: String, maxlength: 120 },
    priceVnd: { ...money, required: true }, priceVersion: count, policyVersion: count
  }, embedded);
  const snapshot = new Schema({
    name: { type: String, required: true, maxlength: 100 }, species: { type: String, enum: ['DOG', 'CAT'], required: true },
    breedCode: { type: String, maxlength: 80 }, weightKg: { type: Number, min: 0 }, petVersion: count, traits: [String]
  }, embedded);
  // Counter staff may record a risky answer; online pricing still rejects it.
  const answers = new Schema({
    biteOrScratch: { type: String, enum: GROOMING_BITE_ANSWERS, required: true },
    skinCondition: { type: String, enum: GROOMING_SKIN_ANSWERS, required: true }
  }, embedded);
  const pet = new Schema({
    petId: { type: oid, required: true }, petSnapshot: { type: snapshot, required: true },
    services: { type: [service], required: true }, answers: { type: answers, required: true },
    careNote: { type: String, maxlength: 500 },
    finalPriceVnd: { ...money, required: true }, durationMinutes: { ...count, required: true },
    slotKeys: { type: [String], required: true },
    reservedSitterId: { type: oid, required: true },
    status: { type: String, enum: GROOMING_PET_STATUSES, default: 'BOOKED', required: true },
    surchargeRuleCode: { type: String, maxlength: 80 },
    surchargeRuleCodes: { type: [String], default: undefined },
    surchargeLabel: { type: String, maxlength: 240 },
    surchargeVnd: money, surchargeConsent: Boolean,
    surchargePolicyVersion: count,
    surchargePriceVersion: count,
    surchargeBeforeVnd: money,
    surchargeAfterVnd: money,
    surchargeReason: { type: String, maxlength: 1000 },
    surchargeConsentMethod: { type: String, enum: ['COUNTER_IN_PERSON', 'COUNTER_PAPER', 'PHONE_VERIFIED', 'CUSTOMER_ONLINE'] },
    surchargeConsentAt: Date,
    surchargeConsentRecordedBy: oid,
    checkInPhotos: [new Schema({ storageRef: { type: String, maxlength: 300 } }, embedded)],
    checkInCondition: { type: String, maxlength: 2000 }, confirmedDifficulty: { type: String, maxlength: 40 },
    assignedSitterId: oid, dayOffOriginalSitterId: oid, dayOffReassignedAt: Date, dayOffReassignedBy: oid,
    // The effective interval of a late staff reassignment. The original booked
    // slot is immutable; occupancy must use this interval once it exists.
    assignmentWindow: new Schema({
      startAt: { type: Date, required: true }, endAt: { type: Date, required: true }
    }, embedded),
    startedAt: Date, readyAt: Date, stoppedAt: Date, stopReason: { type: String, maxlength: 1000 },
    handedBack: Boolean, handedBackAt: Date,
    cancellation: new Schema({ at: Date, byStaffId: oid, reason: { type: String, maxlength: 1000 } }, embedded)
  }, { strict: 'throw' });
  const slot = new Schema({
    startAt: { type: Date, required: true }, endAt: { type: Date, required: true },
    localDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ }, startLocalTime: { type: String, required: true, match: /^\d{2}:\d{2}$/ }
  }, embedded);
  const tier = new Schema({
    code: { type: String, enum: ['MEMBER', 'SILVER', 'GOLD', null] }, discountBps: { ...count, max: 10000 }, policyVersion: count,
    discountBlockedReason: { type: String, enum: [...GROOMING_DISCOUNT_BLOCK_REASONS, null] }
  }, embedded);
  const pricing = new Schema({
    subtotalVnd: { ...money, required: true }, tierDiscountVnd: { ...money, required: true }, totalVnd: { ...money, required: true },
    pickupFeeVnd: money,
    currency: { type: String, enum: ['VND'], required: true }
  }, embedded);
  const schema = new Schema({
    code: { type: String, required: true, match: /^GR-\d{4,}$/ },
    customerId: { type: oid, required: true },
    createdChannel: { type: String, enum: ['COUNTER'] },
    createdBy: oid,
    counterCheckoutId: { type: String, maxlength: 80 },
    counterProfileHidden: { type: Boolean, select: false },
    counterPaymentState: { type: String, enum: ['AWAITING_PAYMENT', 'PAID', 'CANCELLED'] },
    counterPaymentDeadlineAt: Date,
    prepaid: new Schema({
      receiptId: { type: String, required: true },
      amountVnd: { ...money, required: true },
      method: { type: String, enum: ['COUNTER_CASH', 'COUNTER_VIETQR'], required: true },
      receivedBy: { type: oid, required: true }, paidAt: { type: Date, required: true }
    }, embedded),
    slot: { type: slot, required: true },
    status: { type: String, enum: GROOMING_APPOINTMENT_STATUSES, default: 'BOOKED', required: true },
    pets: { type: [pet], required: true, validate: value => value.length >= 1 && value.length <= 10 },
    tier: { type: tier, required: true }, pricing: { type: pricing, required: true },
    pickup: new Schema({
      addressId: { type: oid, required: true }, addressLabel: { type: String, maxlength: 120 },
      addressText: { type: String, required: true, maxlength: 500 },
      distanceMeters: { type: Number, min: 0, required: true },
      tier: { type: new Schema({ fromKm: { type: Number, min: 0, required: true }, toKm: { type: Number, min: 0, required: true } }, embedded), required: true },
      feeVnd: { ...money, required: true }, policyVersion: { ...count, min: 1, required: true },
      dispatchedAt: Date, pickedUpAt: Date, deliveredAt: Date, deliveredBy: oid
    }, embedded),
    pickupTransportDecision: new Schema({ at: Date, byStaffId: oid,
      state: { type: String, enum: ['DEPARTED', 'NOT_DEPARTED'] } }, embedded),
    shop: { type: new Schema({ address: { type: String, required: true, maxlength: 500 } }, embedded), required: true },
    responsibilityConsent: new Schema({
      versionId: { type: String, required: true, maxlength: 80 },
      contentHash: { type: String, required: true, maxlength: 128 },
      effectiveAt: { type: Date, required: true },
      consentedAt: { type: Date, required: true }
    }, embedded),
    bookedAt: { type: Date, required: true },
    requestReceipt: { type: new Schema({ key: { type: String, required: true }, fingerprint: { type: String, required: true },
      result: { type: Schema.Types.Mixed, required: true } }, embedded), required: true, select: false },
    version: { ...count, default: 0 },
    checkIn: new Schema({ at: Date, byStaffId: oid }, embedded),
    noShow: new Schema({ at: Date, byStaffId: oid }, embedded),
    cancellation: new Schema({
      at: { type: Date, required: true },
      byRole: { type: String, enum: GROOMING_CANCELLATION_ROLES, required: true },
      byUserId: { type: oid, required() { return this.byRole !== 'SYSTEM'; } },
      reason: { type: String, maxlength: 1000 }
    }, embedded),
    payment: new Schema({
      method: { type: String, enum: ['CASH', 'VIETQR'] }, paidAt: Date, amountVnd: money, tipVnd: money, cashGivenVnd: money,
      changeVnd: money, payosOrderCode: { type: String, maxlength: 80 }, receivedBy: oid
    }, embedded),
    shopPayments: {
      type: [new Schema({
        paymentId: { type: String, required: true, maxlength: 120 },
        method: { type: String, enum: ['CASH', 'VIETQR'], required: true },
        amountVnd: { ...money, required: true },
        tipVnd: money,
        cashGivenVnd: money,
        changeVnd: money,
        paidAt: { type: Date, required: true },
        receivedBy: oid,
        payosOrderCode: { type: String, maxlength: 80 },
        providerTransactionReference: { type: String, maxlength: 160 }
      }, embedded)],
      default: undefined
    },
    tips: {
      type: [new Schema({
        tipId: { type: String, required: true, maxlength: 120 },
        sitterId: { type: oid, required: true },
        amountVnd: { ...money, required: true },
        method: { type: String, enum: ['CASH', 'VIETQR'], required: true },
        paidAt: { type: Date, required: true },
        receivedBy: oid,
        paymentId: { type: String, maxlength: 120 }
      }, embedded)],
      default: undefined
    },
    unpaidReason: { type: String, maxlength: 1000 },
    outstandingAmountVnd: money,
    closedAt: Date, handedBackAt: Date
  }, options);
  schema.pre('validate', function () {
    if (this.createdChannel !== 'COUNTER' && this.pets.some(pet => pet.answers?.biteOrScratch === 'YES')) {
      this.invalidate('pets', 'Online grooming does not accept a very risky bite answer');
    }
  });
  schema.index({ code: 1 }, { unique: true });
  schema.index({ 'requestReceipt.key': 1 }, { unique: true });
  schema.index({ 'pets.reservedSitterId': 1, status: 1, 'slot.endAt': 1 });
  schema.index({ 'pets.reservedSitterId': 1, status: 1, 'pets.assignmentWindow.endAt': 1 });
  schema.index({ 'pets.assignedSitterId': 1, status: 1, 'slot.localDate': 1 });
  schema.index({ customerId: 1, 'slot.startAt': -1 });
  schema.index({ customerId: 1, status: 1, 'noShow.at': -1 });
  schema.index({ counterPaymentState: 1, counterPaymentDeadlineAt: 1 });
  schema.index({ 'slot.localDate': 1, status: 1, 'slot.startAt': 1 });
  schema.index({ status: 1, 'slot.startAt': 1 });
  schema.index({ 'pets.petId': 1, 'slot.startAt': 1 });
  schema.index({ 'tips.sitterId': 1, 'tips.paidAt': -1 });
  return schema;
}

export function groomingModels(connection) {
  const define = (name, schema, collection) => connection.models[name] ?? connection.model(name, schema, collection);
  return {
    GroomingAppointment: define('GroomingAppointment', appointmentSchema(), GROOMING_COLLECTIONS.appointments),
    GroomingCounter: define('GroomingCounter', new Schema({ _id: String, value: { ...count, required: true } }, options), GROOMING_COLLECTIONS.counters)
  };
}
