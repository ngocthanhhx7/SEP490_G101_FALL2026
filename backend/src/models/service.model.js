import { Schema } from 'mongoose';
import { servicePresentationFields } from './service-presentation.model.js';
import { SERVICE_PHOTO_LIMITS, SERVICE_PHOTO_ROLES } from '../constants/service-photos.js';

export function serviceModel(connection) {
  const presentationFields = servicePresentationFields();
  // Admin-entered metadata is traced by serviceversions, without a provisioning run.
  presentationFields.provisioningRunId = { type: Schema.Types.ObjectId };
  // Operational metadata stays bounded. Oversized legacy records remain in the
  // fallback store until explicitly resolved; migration never truncates them.
  for (const field of ['preparation', 'exclusions', 'faq', 'locations']) {
    presentationFields[field] = { type: presentationFields[field], default: undefined, validate: values => values.length <= 50 };
  }
  const photoEntry = new Schema({
    url: { type: String, required: true, maxlength: 200 },
    alt: { type: String, maxlength: 200 },
    role: { type: String, required: true, enum: SERVICE_PHOTO_ROLES },
    position: { type: String, maxlength: 32 }
  }, { _id: false, versionKey: false, strict: 'throw' });
  const schema = new Schema({
    workflowCheckoutGuard: { type: Number, min: 0 }, workflowRevision: { type: Number, min: 0 }, workflowDraft: Schema.Types.Mixed, workflowPublished: Schema.Types.Mixed,
    photosVersion: { type: Number, min: 0 },
    photos: {
      type: [photoEntry],
      default: undefined,
      validate: values => values.length <= SERVICE_PHOTO_LIMITS.maxPhotos
    },
    code: { type: String, required: true, minlength: 2, maxlength: 48, match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/ },
    createdBy: { type: Schema.Types.ObjectId, required: true },
    createdAt: { type: Date, required: true },
    presentation: { type: new Schema(presentationFields, { _id: false, versionKey: false, strict: 'throw' }), default: undefined }
  }, { versionKey: false, strict: 'throw', bufferCommands: false });
  schema.index({ code: 1 }, { unique: true });
  return connection.models.Service ?? connection.model('Service', schema);
}
