import { oid, integer, geo, registerModels, Schema, sub } from './model-definitions.js';
import { concurrencyGuardField } from './concurrency-guard.field.js';
import { referenceCatalogModels } from './reference-catalog.model.js';
import { selectReferenceCatalogSource } from './reference-catalog-source.js';
const careField = sub({
  status: { type: String, enum: ['KNOWN', 'UNKNOWN', 'NOT_PROVIDED'], required: true },
  value: { type: String, maxlength: 2000 }
});
const groomingNote = sub({
  text: { type: String, required: true, maxlength: 1000 },
  kind: { type: String, enum: ['NOTE', 'SAFETY_STOP'], required: true },
  appointmentId: { type: oid, required: true },
  appointmentCode: { type: String, maxlength: 40 },
  clientNoteId: { type: String, maxlength: 200 },
  createdBy: { type: oid, required: true },
  createdByName: { type: String, maxlength: 120 },
  createdAt: { type: Date, required: true }
});
export function petCareModels(connection, { referenceCatalog } = {}) {
  referenceCatalog = selectReferenceCatalogSource(connection, referenceCatalog);
  const models = registerModels(connection, {
    Pet: {
      fields: {
        bookingGuard: concurrencyGuardField(),
        counterCart: { type: sub({ draftId: String, createdBy: String, receiptId: String }), select: false },
        ownerId: { type: oid, required: true, index: true },
        name: { type: String, required: true, maxlength: 100 },
        species: { type: String, enum: ['DOG', 'CAT'], required: true },
        breedCode: { type: String, required: true, maxlength: 80 },
        weightKg: { type: Number, required: true, min: 0.1, max: 150 },
        traits: { type: [String], default: [] },
        careNeedsConfirmed: { type: Boolean, default: false },
        ageMonths: { type: Number, min: 0, max: 600 },
        sex: { type: String, enum: ['MALE', 'FEMALE', 'UNKNOWN'], default: 'UNKNOWN' },
        vaccinationStatus: { type: String, enum: ['UNKNOWN', 'COMPLETE', 'NOT_COMPLETE'], default: 'UNKNOWN' },
        lastVaccinationDate: { type: String, match: /^\d{4}-\d{2}-\d{2}$/, default: null },
        careProfile: { type: Map, of: careField, default: {} },
        groomingNotes: { type: [groomingNote], default: [], select: false },
        state: {
          type: String,
          enum: ['ACTIVE', 'ARCHIVED'],
          default: 'ACTIVE'
        },
        version: { ...integer(), default: 0 }
      },
      indexes: [[{ ownerId: 1, state: 1, _id: 1 }, {}]]
    },
    CustomerAddress: {
      fields: {
        bookingGuard: concurrencyGuardField(),
        counterCart: { type: sub({ draftId: String, createdBy: String, receiptId: String }), select: false },
        ownerId: { type: oid, required: true, index: true },
        label: { type: String, required: true, maxlength: 100 },
        location: {
          type: String,
          required: true,
          maxlength: 500,
          select: false
        },
        point: { type: geo, required: true, select: false },
        areaCode: { type: String, required: true, index: true },
        pointConfirmedAt: { type: Date, required: true },
        createdChannel: { type: String, enum: ['COUNTER'] },
        profileHidden: { type: Boolean, default: false },
        createdBy: { type: oid },
        privateAccessNotes: { type: String, maxlength: 1000, select: false, default: '' },
        contactName: { type: String, maxlength: 100, select: false, default: '' },
        contactPhone: { type: String, maxlength: 20, select: false, default: '' },
        state: {
          type: String,
          enum: ['ACTIVE', 'ARCHIVED'],
          default: 'ACTIVE'
        },
        version: { ...integer(), default: 0 }
      },
      indexes: [[{ point: '2dsphere' }, {}]]
    },
    PetCareCommand: {
      fields: {
        _id: { type: String, required: true },
        fingerprint: { type: String, required: true },
        result: { type: Schema.Types.Mixed, required: true }
      },
      indexes: []
    },
    ...(referenceCatalog === 'legacy' ? {
      PetTrait: {
        fields: {
          code: { type: String, required: true },
          label: { type: String, required: true, maxlength: 160 },
          species: { type: [String], required: true },
          explanation: { type: String, required: true, maxlength: 1000 },
          active: { type: Boolean, default: true }
        },
        indexes: [[{ code: 1 }, { unique: true }]]
      },
      PetBreed: {
        fields: {
          code: { type: String, required: true },
          name: { type: String, required: true, maxlength: 100 },
          species: { type: String, enum: ['DOG', 'CAT'], required: true },
          active: { type: Boolean, default: true },
          source: { type: String, required: true, maxlength: 500 }
        },
        indexes: [[{ code: 1 }, { unique: true }]]
      }
    } : {})
  });
  if (referenceCatalog === 'legacy') return models;
  const { PetBreed, PetTrait } = referenceCatalogModels(connection);
  return { ...models, PetBreed, PetTrait };
}
