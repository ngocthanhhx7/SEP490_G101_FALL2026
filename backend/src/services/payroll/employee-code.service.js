import { Types } from 'mongoose';
import { employmentDocumentModels } from '../../models/employment-document.model.js';
import { payrollModels } from '../../models/payroll.model.js';
import { sitterApplicationModels } from '../../models/sitter-application.model.js';

export const EMPLOYEE_CODE_COUNTER_ID = 'employment';
export const EMPLOYEE_CODE_PATTERN = /^NV-(\d{4})-(\d{6,})$/;

export function cleanEmployeeCode(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed || null;
}

export function formatEmploymentSequence(value) {
  return String(value).padStart(6, '0');
}

export function formatEmployeeCode(year, sequence) {
  return `NV-${year}-${formatEmploymentSequence(sequence)}`;
}

export function formatEmploymentReference(year, sequence) {
  return `HDLD-${year}-${formatEmploymentSequence(sequence)}`;
}

function toObjectId(value) {
  if (value instanceof Types.ObjectId) return value;
  if (typeof value === 'string' && Types.ObjectId.isValid(value)) return new Types.ObjectId(value);
  return null;
}

export async function nextEmploymentNumber({ connection, clock = Date.now, session = null }) {
  const { EmploymentDocumentCounter: Counter } = employmentDocumentModels(connection);
  const options = { upsert: true, returnDocument: 'after', ...(session ? { session } : {}) };
  let counter;
  for (let attempt = 0; ; attempt++) {
    try {
      counter = await Counter.findOneAndUpdate(
        { _id: EMPLOYEE_CODE_COUNTER_ID },
        { $inc: { value: 1 } },
        options
      ).lean();
      break;
    } catch (error) {
      if (session || error?.code !== 11000 || attempt >= 5) throw error;
    }
  }
  const sequence = formatEmploymentSequence(counter.value);
  const year = new Date(clock()).getUTCFullYear();
  return {
    value: counter.value,
    sequence,
    year,
    employeeCode: `NV-${year}-${sequence}`,
    reference: `HDLD-${year}-${sequence}`
  };
}

export async function findExistingEmployeeCodeWithSource({ connection, employeeId, session = null }) {
  const targetId = toObjectId(employeeId);
  if (!targetId) return { code: null, source: null };
  const { EmploymentContract } = payrollModels(connection);
  const { EmploymentDocument } = employmentDocumentModels(connection);
  const { SitterApplication } = sitterApplicationModels(connection);

  const contractRows = await EmploymentContract.find({
    employeeId: targetId,
    employeeCode: { $type: 'string' }
  }).sort({ version: -1, _id: -1 }).select('employeeCode').session(session).lean();
  for (const row of contractRows) {
    const code = cleanEmployeeCode(row.employeeCode);
    if (code) return { code, source: 'EXISTING_CONTRACT' };
  }

  const applications = await SitterApplication.find({ provisionedUserId: targetId })
    .select('_id').session(session).lean();
  const applicationIds = applications.map(row => row._id);
  const documentFilter = {
    $or: [
      { employeeId: targetId },
      ...(applicationIds.length ? [{ applicationId: { $in: applicationIds } }] : [])
    ],
    employeeCode: { $type: 'string' }
  };
  const documentRows = await EmploymentDocument.find(documentFilter)
    .sort({ createdAt: -1, revision: -1, _id: -1 }).select('employeeCode').session(session).lean();
  for (const row of documentRows) {
    const code = cleanEmployeeCode(row.employeeCode);
    if (code) return { code, source: 'EMPLOYMENT_DOCUMENT' };
  }
  return { code: null, source: null };
}

export async function findExistingEmployeeCode({ connection, employeeId, session = null }) {
  const { code } = await findExistingEmployeeCodeWithSource({ connection, employeeId, session });
  return code;
}

export async function resolveOrCreateEmployeeCode({ connection, employeeId, clock = Date.now, session = null }) {
  const existing = await findExistingEmployeeCode({ connection, employeeId, session });
  if (existing) return existing;
  const { employeeCode } = await nextEmploymentNumber({ connection, clock, session });
  return employeeCode;
}

export async function findActiveEmployeeCodes({ connection, employeeIds, asOf, session = null }) {
  const uniqueIds = [];
  const seen = new Set();
  for (const value of employeeIds ?? []) {
    const oid = toObjectId(value);
    if (!oid) continue;
    const key = String(oid);
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueIds.push(oid);
  }
  if (!uniqueIds.length) return new Map();
  const { EmploymentContract } = payrollModels(connection);
  const rows = await EmploymentContract.aggregate([
    { $match: { employeeId: { $in: uniqueIds }, supersededAt: null, effectiveAt: { $lte: asOf } } },
    { $sort: { employeeId: 1, effectiveAt: -1, version: -1 } },
    { $group: { _id: '$employeeId', contract: { $first: '$$ROOT' } } },
    { $match: {
      'contract.signedAt': { $lte: asOf },
      $or: [
        { 'contract.endsAt': { $exists: false } },
        { 'contract.endsAt': null },
        { 'contract.endsAt': { $gt: asOf } }
      ]
    } },
    { $project: { employeeCode: '$contract.employeeCode' } }
  ]).option({ maxTimeMS: 5000, ...(session ? { session } : {}) });
  const codes = new Map();
  for (const row of rows) {
    const code = cleanEmployeeCode(row.employeeCode);
    if (code) codes.set(String(row._id), code);
  }
  return codes;
}
