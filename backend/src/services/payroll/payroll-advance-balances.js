import { fail } from '../../validators/pet-care.validator.js';

// Include allocations reserved by unpaid statements, but not voided ones.
export async function dueAdvanceBalances(models, employeeId, month, session = null) {
  const advances = await models.SalaryAdvance.find({ employeeId, status: 'PAID', settlementPeriod: { $lte: month } })
    .select('+settlementConsentReference').sort({ settlementPeriod: 1, _id: 1 }).limit(101).maxTimeMS(5000).session(session).lean();
  if (advances.length > 100) fail('ADVANCE_RECONCILIATION_REQUIRED', 'Too many advances for bounded review', 409);
  if (!advances.length) return [];
  const ids = new Set(advances.map(row => String(row._id)));
  const statements = await models.PayrollStatement.find({ employeeId, advanceIds: { $in: advances.map(row => row._id) },
    status: { $ne: 'VOIDED' } }).select('advanceIds breakdown.advanceAllocations').limit(1001).maxTimeMS(5000).session(session).lean();
  if (statements.length > 1000) fail('ADVANCE_RECONCILIATION_REQUIRED', 'Too many existing allocations', 409);
  const allocated = new Map();
  for (const statement of statements) {
    if (!Array.isArray(statement.breakdown?.advanceAllocations) || statement.breakdown.advanceAllocations.length > 12 ||
      new Set(statement.breakdown.advanceAllocations.map(row => String(row.advanceId))).size !== statement.breakdown.advanceAllocations.length)
      fail('ADVANCE_RECONCILIATION_REQUIRED', 'Legacy allocation requires review', 409);
    for (const id of statement.advanceIds ?? []) {
      if (ids.has(String(id)) && !statement.breakdown.advanceAllocations.some(row => String(row.advanceId) === String(id)))
        fail('ADVANCE_RECONCILIATION_REQUIRED', 'Missing allocation evidence', 409);
    }
    for (const row of statement.breakdown.advanceAllocations) {
      const id = String(row.advanceId);
      if (!ids.has(id)) continue;
      if (!(statement.advanceIds ?? []).some(advanceId => String(advanceId) === id))
        fail('ADVANCE_RECONCILIATION_REQUIRED', 'Allocation source mismatch', 409);
      const sum = (allocated.get(id) ?? 0) + row.amountVnd;
      if (!Number.isSafeInteger(row.amountVnd) || row.amountVnd < 1 || !Number.isSafeInteger(sum))
        fail('ADVANCE_RECONCILIATION_REQUIRED', 'Invalid stored allocation', 409);
      allocated.set(id, sum);
    }
  }
  return advances.map(row => {
    const allocatedVnd = allocated.get(String(row._id)) ?? 0;
    if (!Number.isSafeInteger(row.amountVnd) || allocatedVnd > row.amountVnd)
      fail('ADVANCE_RECONCILIATION_REQUIRED', 'Invalid advance balance', 409);
    return { id: String(row._id), amountVnd: row.amountVnd, allocatedVnd, remainingVnd: row.amountVnd - allocatedVnd,
      settlementPeriod: row.settlementPeriod, monthKey: row.monthKey,
      agreementReference: row.consentAccepted === true ? row.settlementConsentReference ?? null : null };
  });
}
