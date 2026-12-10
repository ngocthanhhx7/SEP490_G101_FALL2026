import { Schema } from 'mongoose';
import { SERVICE_TASK_LIMITS } from '../constants/service-tasks.js';
import { catalogChangeAuditField, immutableCatalogVersion } from './catalog-change-provenance.model.js';

const SPECIES = ['DOG', 'CAT'];
const STATES = ['DRAFT', 'ACTIVE', 'INACTIVE', 'ARCHIVED'];
const taskSchema = new Schema({
  taskId: { type: String, required: true, match: /^service-task-[1-9]\d*$/ },
  label: { type: String, required: true, trim: true, minlength: 1, maxlength: SERVICE_TASK_LIMITS.labelMax },
  required: { type: Boolean, required: true }
}, { _id: false, versionKey: false, strict: 'throw' });
immutableCatalogVersion(taskSchema);

export function serviceVersionModel(connection) {
  const schema = new Schema({
    changeAudit: catalogChangeAuditField('service'),
    serviceId: { type: Schema.Types.ObjectId, required: true },
    version: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
    description: { type: String, default: '', trim: true, maxlength: 2000 },
    scope: { type: String, required: true, trim: true, minlength: 3, maxlength: 2000 },
    tasks: { type: [taskSchema], default: [], validate: value => value.length <= SERVICE_TASK_LIMITS.maxTasks
      && new Set(value.map(task => task.taskId)).size === value.length },
    species: { type: [{ type: String, enum: SPECIES }], required: true, validate: value => value.length > 0 },
    state: { type: String, enum: STATES, required: true },
    effectiveAt: { type: Date, required: true },
    changedBy: { type: Schema.Types.ObjectId, required: true },
    reason: { type: String, required: true, trim: true, minlength: 3, maxlength: 500 },
    recordedAt: { type: Date, required: true }
  }, { versionKey: false, strict: 'throw', bufferCommands: false });
  immutableCatalogVersion(schema);
  // immutable không chặn push/splice hay thay phần tử trực tiếp trên document array.
  schema.pre('save', function () {
    if (!this.isNew && this.isModified('tasks')) {
      throw new Error('Không được sửa việc trong phiên bản dịch vụ đã lưu.');
    }
  });
  schema.index({ serviceId: 1, version: 1 }, { unique: true });
  schema.index({ serviceId: 1, effectiveAt: 1 }, { unique: true });
  schema.index({ state: 1, effectiveAt: 1, serviceId: 1 });
  return connection.models.ServiceVersion ?? connection.model('ServiceVersion', schema);
}
