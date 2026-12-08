import { Schema } from 'mongoose';
export function employmentDocumentModels(connection) {
  const options = { strict: 'throw', versionKey: false, bufferCommands: false };
  const document = new Schema({ applicationId: { type: Schema.Types.ObjectId, required: true }, applicationVersion: Number,
    revision: Number, reference: String, employeeCode: String, templateVersion: String,
    state: { type: String, enum: ['DRAFT', 'ISSUED', 'SIGNED', 'ACTIVATED'], required: true },
    encryptedTerms: { type: String, required: true, select: false }, termsHash: String,
    createdBy: Schema.Types.ObjectId, createdAt: Date, issuedAt: Date, signedAt: Date,
    verifiedBy: Schema.Types.ObjectId, verifiedAt: Date, archiveReference: { type: String, select: false }, employeeId: Schema.Types.ObjectId,
    // Replacement contracts (UC-21) share this collection: one document per signing, edited in place until recorded.
    // Absent `kind` means the onboarding contract of the application (legacy shape, unchanged).
    kind: { type: String, enum: ['RENEWAL'] }, targetVersion: Number, replacesReference: String, contractId: Schema.Types.ObjectId }, options);
  document.index({ applicationId: 1, revision: 1 }, { unique: true });
  document.index({ reference: 1 }, { unique: true });
  const counter = new Schema({ _id: String, value: Number }, options);
  // `snapshot` keeps the stored document exactly as the command left it, so a retry replays that result even after
  // later edits of the same document (terms stay encrypted). Older commands have no snapshot.
  const command = new Schema({ _id: String, fingerprint: String, documentId: Schema.Types.ObjectId, snapshot: Schema.Types.Mixed }, options);
  return { EmploymentDocument: connection.models.EmploymentDocument ?? connection.model('EmploymentDocument', document),
    EmploymentDocumentCounter: connection.models.EmploymentDocumentCounter ?? connection.model('EmploymentDocumentCounter', counter),
    EmploymentDocumentCommand: connection.models.EmploymentDocumentCommand ?? connection.model('EmploymentDocumentCommand', command) };
}
