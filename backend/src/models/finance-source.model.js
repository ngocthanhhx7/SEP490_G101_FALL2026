import { Schema } from 'mongoose';

const modelOptions = { strict: 'throw', versionKey: false, bufferCommands: false, autoIndex: false };

export function complaintCounterModel(connection) {
  const complaintCounter = new Schema({
    _id: String,
    value: { type: Number, required: true, min: 0, validate: Number.isSafeInteger }
  }, modelOptions);
  return connection.models.ComplaintCounter ?? connection.model('ComplaintCounter', complaintCounter);
}

export function financeSourceModels(connection, { legacyTasks = false } = {}) {
  if (typeof legacyTasks !== 'boolean') throw new TypeError('Invalid legacy task storage option');
  const options = modelOptions;
  const command = new Schema({ _id: String, fingerprint: { type: String, required: true },
    result: { type: Schema.Types.Mixed, required: true }, createdAt: { type: Date, required: true } }, options);
  const event = new Schema({ _id: String, type: { type: String, required: true }, bookingId: String,
    actorId: String, resourceId: String, at: { type: Date, required: true } }, options);
  const task = new Schema({ _id: String, bookingId: { type: String, required: true },
    sitterId: { type: String, required: true }, state: { type: String, enum: ['PENDING', 'DONE'], required: true },
    revision: { type: Number, required: true }, nextAttemptAt: { type: Date, required: true },
    lastCode: String, updatedAt: { type: Date, required: true } }, options);
  task.index({ state: 1, nextAttemptAt: 1 });
  const binding = new Schema({ _id: String, visitId: { type: String, required: true },
    kind: { type: String, required: true, validate: value => ['CHECK_IN', 'CHECK_OUT'].includes(value) || /^WF:[a-z][a-z0-9-]{0,39}:(visit|[a-f0-9]{24}):[a-z][a-z0-9-]{0,39}:[0-2]$/.test(value) }, ownerId: String,
    contentDigest: String, createdAt: { type: Date, required: true } }, options);
  binding.index({ visitId: 1, kind: 1 }, { unique: true });
  return {
    FinanceSourceCommand: connection.models.FinanceSourceCommand ?? connection.model('FinanceSourceCommand', command),
    FinanceSourceEvent: connection.models.FinanceSourceEvent ?? connection.model('FinanceSourceEvent', event),
    ...(legacyTasks ? { EarningAccrualTask: connection.models.EarningAccrualTask ?? connection.model('EarningAccrualTask', task) } : {}),
    CareMediaBinding: connection.models.CareMediaBinding ?? connection.model('CareMediaBinding', binding)
  };
}
