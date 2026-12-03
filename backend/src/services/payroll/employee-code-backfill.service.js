import { employmentDocumentModels } from '../../models/employment-document.model.js';
import { payrollModels } from '../../models/payroll.model.js';
import {
  EMPLOYEE_CODE_COUNTER_ID,
  EMPLOYEE_CODE_PATTERN,
  cleanEmployeeCode,
  findExistingEmployeeCodeWithSource,
  formatEmployeeCode,
  nextEmploymentNumber
} from './employee-code.service.js';

const MISSING_EMPLOYEE_CODE_FILTER = {
  $or: [
    { employeeCode: { $exists: false } },
    { employeeCode: null },
    { employeeCode: { $not: { $type: 'string' } } },
    { employeeCode: /^\s*$/ }
  ]
};

function maxSequenceFromRows(rows) {
  let max = 0;
  for (const row of rows) {
    const code = cleanEmployeeCode(row?.employeeCode);
    const match = code ? EMPLOYEE_CODE_PATTERN.exec(code) : null;
    if (!match) continue;
    const num = Number(match[2]);
    if (Number.isSafeInteger(num) && num > max) max = num;
  }
  return max;
}

async function readMaxExistingSequence({ connection, session = null }) {
  const { EmploymentContract } = payrollModels(connection);
  const { EmploymentDocument } = employmentDocumentModels(connection);
  const [contracts, documents] = await Promise.all([
    EmploymentContract.find({ employeeCode: { $type: 'string' } }).select('employeeCode').session(session).lean(),
    EmploymentDocument.find({ employeeCode: { $type: 'string' } }).select('employeeCode').session(session).lean()
  ]);
  return Math.max(maxSequenceFromRows(contracts), maxSequenceFromRows(documents));
}

function groupByEmployee(contracts) {
  const groups = new Map();
  for (const row of contracts) {
    const key = String(row.employeeId);
    if (!groups.has(key)) groups.set(key, { employeeId: row.employeeId, employeeIdString: key, contractIds: [] });
    groups.get(key).contractIds.push(row._id);
  }
  return [...groups.values()];
}

export async function backfillEmployeeCodes({ connection, apply = false, clock = Date.now }) {
  const { EmploymentContract } = payrollModels(connection);
  const { EmploymentDocumentCounter: Counter } = employmentDocumentModels(connection);
  const database = connection.name ?? connection.db?.databaseName ?? null;

  if (!apply) {
    const missing = await EmploymentContract.find(MISSING_EMPLOYEE_CODE_FILTER)
      .sort({ employeeId: 1, version: 1, _id: 1 }).select('_id employeeId').lean();
    if (!missing.length) {
      return { state: 'DRY_RUN', apply: false, database, contractsMissing: 0, contractsUpdated: 0, sittersAffected: 0, assignments: [] };
    }
    const groups = groupByEmployee(missing);
    const [counterDoc, maxExisting] = await Promise.all([
      Counter.findById(EMPLOYEE_CODE_COUNTER_ID).lean(),
      readMaxExistingSequence({ connection })
    ]);
    let previewSequence = Math.max(Number.isSafeInteger(counterDoc?.value) ? counterDoc.value : 0, maxExisting);
    const year = new Date(clock()).getUTCFullYear();
    const assignments = [];
    for (const group of groups) {
      const existing = await findExistingEmployeeCodeWithSource({ connection, employeeId: group.employeeId });
      let employeeCode = existing.code;
      let source = existing.source;
      if (!employeeCode) {
        previewSequence += 1;
        employeeCode = formatEmployeeCode(year, previewSequence);
        source = 'GENERATED';
      }
      assignments.push({
        employeeId: group.employeeIdString,
        employeeCode,
        source,
        contractCount: group.contractIds.length,
        contractIds: group.contractIds.map(String)
      });
    }
    return {
      state: 'DRY_RUN',
      apply: false,
      database,
      contractsMissing: missing.length,
      contractsUpdated: 0,
      sittersAffected: groups.length,
      assignments
    };
  }

  return connection.transaction(async session => {
    const missing = await EmploymentContract.find(MISSING_EMPLOYEE_CODE_FILTER)
      .sort({ employeeId: 1, version: 1, _id: 1 }).select('_id employeeId').session(session).lean();
    if (!missing.length) {
      return { state: 'APPLIED', apply: true, database, contractsMissing: 0, contractsUpdated: 0, sittersAffected: 0, assignments: [] };
    }
    const groups = groupByEmployee(missing);
    const resolved = [];
    let needsGeneration = false;
    for (const group of groups) {
      const existing = await findExistingEmployeeCodeWithSource({ connection, employeeId: group.employeeId, session });
      if (!existing.code) needsGeneration = true;
      resolved.push({ group, existing });
    }
    if (needsGeneration) {
      const maxExisting = await readMaxExistingSequence({ connection, session });
      if (maxExisting > 0) {
        await Counter.updateOne(
          { _id: EMPLOYEE_CODE_COUNTER_ID },
          { $max: { value: maxExisting } },
          { upsert: true, session }
        );
      }
    }
    let contractsUpdated = 0;
    const assignments = [];
    for (const { group, existing } of resolved) {
      let employeeCode = existing.code;
      let source = existing.source;
      if (!employeeCode) {
        const issued = await nextEmploymentNumber({ connection, clock, session });
        employeeCode = issued.employeeCode;
        source = 'GENERATED';
      }
      const update = await EmploymentContract.updateMany(
        { _id: { $in: group.contractIds }, ...MISSING_EMPLOYEE_CODE_FILTER },
        { $set: { employeeCode } },
        { session }
      );
      contractsUpdated += update.modifiedCount ?? 0;
      assignments.push({
        employeeId: group.employeeIdString,
        employeeCode,
        source,
        contractCount: group.contractIds.length,
        contractIds: group.contractIds.map(String)
      });
    }
    return {
      state: 'APPLIED',
      apply: true,
      database,
      contractsMissing: missing.length,
      contractsUpdated,
      sittersAffected: groups.length,
      assignments
    };
  }, {
    readPreference: 'primary',
    readConcern: { level: 'snapshot' },
    writeConcern: { w: 'majority' }
  });
}
