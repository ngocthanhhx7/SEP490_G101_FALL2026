import { vietnamDate } from '../../utils/vietnam-date.js';

export const CONTRACT_TIMELINE_ORDER = { effectiveAt: 1, version: 1 };
export const NEXT_CONTRACT_START = { $shift: { output: '$effectiveAt', by: 1, default: null } };

export function contractDisplayEndDate(contract, nextEffectiveAt) {
  if (nextEffectiveAt && (!contract.endsAt || nextEffectiveAt <= contract.endsAt)) {
    // Replacement begins at the exclusive cutoff. Show the previous Vietnam calendar day.
    return vietnamDate(new Date(nextEffectiveAt.getTime() - 86400000));
  }
  return contract.endsOn ?? (contract.endsAt ? vietnamDate(contract.endsAt) : null);
}

export async function readNextContractStarts(connection, employeeId, contracts, asOf, session) {
  if (!contracts.length) return new Map();
  const rows = await connection.db.collection('employmentcontracts').aggregate([
    { $match: { employeeId, supersededAt: null, signedAt: { $lte: asOf } } },
    { $project: { effectiveAt: 1, version: 1 } },
    { $setWindowFields: { sortBy: CONTRACT_TIMELINE_ORDER, output: { nextEffectiveAt: NEXT_CONTRACT_START } } },
    { $match: { _id: { $in: contracts.map(contract => contract._id) } } },
    { $project: { nextEffectiveAt: 1 } }
  ], { session, maxTimeMS: 5000 }).toArray();
  return new Map(rows.map(row => [String(row._id), row.nextEffectiveAt]));
}
